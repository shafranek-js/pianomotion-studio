import type { M1KeyStyle } from "@handthesia/contracts";
import { PianoScene } from "../render";
import type { MotionBuffer } from "../render/motionBuffer";
import { PianoScene3D } from "../render3d";
import { isDetailedHandModel, RIGGED_EXPERIMENTAL_HAND_MODEL_ID } from "../render3d/improvedHandRuntime";
import { materializeImprovedHandExportDocument } from "./improvedHandExportDocument";
import type { FrozenVideoExportSnapshot } from "./videoExportSnapshot";
import {
  computeExportCompositeLayout,
  createExportChordRenderer,
  createExportStaffRenderer,
  type ExportOverlayRenderer,
} from "./videoExportViewportOverlays";

export interface VideoFrameScene {
  renderAt(songTime: number): void;
  destroy(): void;
}

async function createPianoRenderer(
  targetCanvas: HTMLCanvasElement,
  snapshot: FrozenVideoExportSnapshot,
  motionBuffer: MotionBuffer,
  keyStyle: M1KeyStyle,
): Promise<VideoFrameScene> {
  const fixedViewport = { width: targetCanvas.width, height: targetCanvas.height, resolution: 1 as const };
  const leadInDurationSeconds = Math.abs(snapshot.settings.leadInSeconds ?? -2);
  const displaySettings = {
    stageAppearance: snapshot.settings.stageAppearance,
    showFingerLabels: snapshot.settings.showFingerLabels,
    showNoteNames: snapshot.settings.showNoteNames,
    showFallingNotes: snapshot.viewport?.showFallingNotes ?? true,
    showHands: snapshot.viewport?.showHands ?? true,
    skinStyle: snapshot.settings.skinStyle,
    showHandShadow: snapshot.settings.showHandShadow,
    renderCapFps: 0,
    handModel: snapshot.settings.handModel,
  };
  const sceneDocument = isDetailedHandModel(snapshot.settings.handModel) || snapshot.settings.handModel === RIGGED_EXPERIMENTAL_HAND_MODEL_ID
    ? materializeImprovedHandExportDocument(snapshot.document, snapshot.sourceIdentity.fingeringPlan)
    : snapshot.document;

  if (snapshot.sceneView.dimension === "3d") {
    const scene = new PianoScene3D(targetCanvas, {
      canvas: targetCanvas,
      fixedViewport,
      initialHandModel: snapshot.settings.handModel,
      leadInDurationSeconds,
    });
    try {
      scene.setNotes(sceneDocument.notes);
      scene.setMotionPlan(snapshot.motionPlan ?? null);
      scene.setMotionBuffer(motionBuffer);
      scene.setPerformancePlan(snapshot.performancePlan);
      scene.setDisplaySettings(displaySettings);
      scene.setPixelsPerSecond(180);
      scene.setCameraPreset(snapshot.sceneView.cameraPreset);
      if (snapshot.sceneView.camera) {
        scene.setCustomCameraView(snapshot.sceneView.camera);
      }
      await scene.waitForHandModelReady?.();
    } catch (error) {
      scene.destroy();
      throw error;
    }
    return { renderAt: (time) => scene.update(time), destroy: () => scene.destroy() };
  }

  const scene = await PianoScene.create({
    target: targetCanvas,
    fixedViewport,
    song: sceneDocument,
    performancePlan: snapshot.performancePlan,
    motionPlan: snapshot.motionPlan ?? null,
    motionBuffer,
    keyStyle,
    displaySettings,
    pixelsPerSecond: 180,
    leadInDurationSeconds,
  });
  try {
    await scene.waitForHandModelReady?.();
  } catch (error) {
    scene.destroy();
    throw error;
  }
  return {
    renderAt(time) {
      scene.update(time);
      scene.getApp().renderer.render(scene.getApp().stage);
    },
    destroy: () => scene.destroy(),
  };
}

/** Owns an isolated, fixed-size renderer (plus optional sheet/chord overlays). The live scene never supplies video pixels. */
export async function createVideoFrameScene(
  canvas: HTMLCanvasElement,
  snapshot: FrozenVideoExportSnapshot,
  motionBuffer: MotionBuffer,
  keyStyle: M1KeyStyle,
): Promise<VideoFrameScene> {
  const layout = computeExportCompositeLayout(canvas.width, canvas.height, snapshot.viewport);

  if (!layout.needsCompositing) {
    return createPianoRenderer(canvas, snapshot, motionBuffer, keyStyle);
  }

  const outputCtx = canvas.getContext("2d");
  if (!outputCtx) {
    // Fallback if a headless/mocked canvas cannot provide a 2D compositing context.
    return createPianoRenderer(canvas, snapshot, motionBuffer, keyStyle);
  }

  let chordOverlay: ExportOverlayRenderer | null = null;
  let staffOverlay: ExportOverlayRenderer | null = null;
  let pianoScene: VideoFrameScene | null = null;
  let sceneCanvas: HTMLCanvasElement | null = null;

  try {
    if (layout.chordRect && snapshot.viewport?.chordRibbon?.enabled) {
      chordOverlay = createExportChordRenderer({
        songDocument: snapshot.document,
        originalMidiBytes: snapshot.sourceIdentity.originalMidiBytes,
        timeSignatureOverride: snapshot.viewport.staff?.timeSignatureOverride,
        rect: layout.chordRect,
      });
    }

    if (layout.staffRect && snapshot.viewport?.staff?.enabled) {
      staffOverlay = await createExportStaffRenderer({
        songDocument: snapshot.document,
        fingeringPlan: snapshot.sourceIdentity.fingeringPlan,
        originalMidiBytes: snapshot.sourceIdentity.originalMidiBytes,
        staff: snapshot.viewport.staff,
        rect: layout.staffRect,
        hasSceneBelow: layout.sceneRect !== null,
      });
    }

    if (layout.sceneRect) {
      sceneCanvas = document.createElement("canvas");
      sceneCanvas.width = layout.sceneRect.width;
      sceneCanvas.height = layout.sceneRect.height;
      pianoScene = await createPianoRenderer(sceneCanvas, snapshot, motionBuffer, keyStyle);
    }
  } catch (error) {
    pianoScene?.destroy();
    staffOverlay?.destroy();
    chordOverlay?.destroy();
    if (sceneCanvas) {
      sceneCanvas.width = 0;
      sceneCanvas.height = 0;
    }
    throw error;
  }

  const sceneRect = layout.sceneRect;
  return {
    renderAt(time) {
      outputCtx.clearRect(0, 0, canvas.width, canvas.height);
      chordOverlay?.renderAt(outputCtx, time);
      staffOverlay?.renderAt(outputCtx, time);
      if (pianoScene && sceneCanvas && sceneRect) {
        pianoScene.renderAt(time);
        outputCtx.drawImage(
          sceneCanvas,
          sceneRect.x,
          sceneRect.y,
          sceneRect.width,
          sceneRect.height,
        );
      }
    },
    destroy() {
      pianoScene?.destroy();
      staffOverlay?.destroy();
      chordOverlay?.destroy();
      if (sceneCanvas) {
        sceneCanvas.width = 0;
        sceneCanvas.height = 0;
      }
    },
  };
}
