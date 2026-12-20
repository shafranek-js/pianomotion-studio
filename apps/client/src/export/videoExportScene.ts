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
  releaseContextOnDestroy = false,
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
      releaseContextOnDestroy,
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
    let activeScene: PianoScene3D | null = scene;
    return {
      renderAt(time) {
        activeScene?.update(time);
      },
      destroy() {
        const sceneToDestroy = activeScene;
        activeScene = null;
        sceneToDestroy?.destroy();
      },
    };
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
  let activeScene: PianoScene | null = scene;
  return {
    renderAt(time) {
      if (!activeScene) return;
      activeScene.update(time);
      activeScene.getApp().renderer.render(activeScene.getApp().stage);
    },
    destroy() {
      const sceneToDestroy = activeScene;
      activeScene = null;
      sceneToDestroy?.destroy();
    },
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
  const releaseContextOnDestroy = snapshot.sceneView.dimension === "3d";

  if (!layout.needsCompositing) {
    return createPianoRenderer(canvas, snapshot, motionBuffer, keyStyle, releaseContextOnDestroy);
  }

  const outputCtx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!outputCtx) {
    // Fallback if a headless/mocked canvas cannot provide a 2D compositing context.
    return createPianoRenderer(canvas, snapshot, motionBuffer, keyStyle, releaseContextOnDestroy);
  }

  let chordOverlay: ExportOverlayRenderer | null = null;
  let staffOverlay: ExportOverlayRenderer | null = null;
  let pianoScene: VideoFrameScene | null = null;
  let sceneCanvas: HTMLCanvasElement | null = null;
  let outputCanvas: HTMLCanvasElement | null = canvas;
  let outputContext: CanvasRenderingContext2D | null = outputCtx;
  const sceneRect = layout.sceneRect;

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

    if (sceneRect) {
      sceneCanvas = document.createElement("canvas");
      sceneCanvas.width = sceneRect.width;
      sceneCanvas.height = sceneRect.height;
      pianoScene = await createPianoRenderer(
        sceneCanvas,
        snapshot,
        motionBuffer,
        keyStyle,
        releaseContextOnDestroy,
      );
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

  let destroyed = false;
  return {
    renderAt(time) {
      const output = outputCanvas;
      const context = outputContext;
      if (!output || !context || destroyed) return;
      context.clearRect(0, 0, output.width, output.height);
      chordOverlay?.renderAt(context, time);
      staffOverlay?.renderAt(context, time);
      if (pianoScene && sceneRect) {
        pianoScene.renderAt(time);
        if (sceneCanvas) context.drawImage(
          sceneCanvas,
          sceneRect.x,
          sceneRect.y,
          sceneRect.width,
          sceneRect.height,
        );
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      const sceneToDestroy = pianoScene;
      const staffToDestroy = staffOverlay;
      const chordToDestroy = chordOverlay;
      const canvasToClear = sceneCanvas;
      pianoScene = null;
      staffOverlay = null;
      chordOverlay = null;
      sceneCanvas = null;
      outputCanvas = null;
      outputContext = null;

      let cleanupError: unknown;
      for (const cleanup of [
        () => sceneToDestroy?.destroy(),
        () => staffToDestroy?.destroy(),
        () => chordToDestroy?.destroy(),
        () => {
          if (!canvasToClear) return;
          canvasToClear.width = 0;
          canvasToClear.height = 0;
        },
      ]) {
        try {
          cleanup();
        } catch (error) {
          cleanupError ??= error;
        }
      }
      if (cleanupError) throw cleanupError;
    },
  };
}
