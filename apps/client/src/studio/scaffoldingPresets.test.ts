import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  DEFAULT_STUDIO_LAYOUT_PREFERENCES,
  sanitizeStudioLayoutPreferences,
} from "./layoutPreferences.ts";
import {
  isScaffoldingPresetId,
  resolveEffectiveShowHands,
  SCAFFOLDING_PRESET_ORDER,
  SCAFFOLDING_PRESETS,
  SHEET_HAND_HINT_DELAY_MS,
  type ScaffoldingPresetId,
} from "./scaffoldingPresets.ts";
import { PianoScene } from "../render/pianoScene";
import { PianoScene3D } from "../render3d/pianoScene3d";
import { normalizeStageAppearance } from "../settings/stageAppearance";

describe("scaffoldingPresets", () => {
  it("exports the expected 4-level sight-reading ladder order and hint delay", () => {
    expect(SCAFFOLDING_PRESET_ORDER).toEqual(["guided", "bridge", "sheet", "sight_read"]);
    expect(SHEET_HAND_HINT_DELAY_MS).toBe(3000);
  });

  it("defines exact configuration for each scaffolding preset", () => {
    expect(SCAFFOLDING_PRESETS.guided).toEqual({
      id: "guided",
      staffLayout: "split",
      staffShowFallingNotesInSplit: true,
      staffFingeringMode: "all",
      showNoteNames: true,
      handsPolicy: "always",
      preferKeyboardFocus: false,
    });
    expect(SCAFFOLDING_PRESETS.bridge).toEqual({
      id: "bridge",
      staffLayout: "split",
      staffShowFallingNotesInSplit: false,
      staffFingeringMode: "key",
      showNoteNames: false,
      handsPolicy: "always",
      preferKeyboardFocus: true,
    });
    expect(SCAFFOLDING_PRESETS.sheet).toEqual({
      id: "sheet",
      staffLayout: "split",
      staffShowFallingNotesInSplit: false,
      staffFingeringMode: "key",
      showNoteNames: false,
      handsPolicy: "hint_only",
      preferKeyboardFocus: true,
    });
    expect(SCAFFOLDING_PRESETS.sight_read).toEqual({
      id: "sight_read",
      staffLayout: "sheet",
      staffShowFallingNotesInSplit: false,
      staffFingeringMode: "off",
      showNoteNames: false,
      handsPolicy: "hidden",
      preferKeyboardFocus: false,
    });
  });

  it("validates preset IDs with isScaffoldingPresetId", () => {
    for (const id of SCAFFOLDING_PRESET_ORDER) {
      expect(isScaffoldingPresetId(id)).toBe(true);
    }
    for (const invalid of ["", "custom", "GUIDED", "sight-read", null, undefined, 0, true, {}, []]) {
      expect(isScaffoldingPresetId(invalid)).toBe(false);
    }
  });

  it("resolves effective hand visibility across presets and hint states", () => {
    expect(resolveEffectiveShowHands(null, false)).toBe(true);
    expect(resolveEffectiveShowHands(null, true)).toBe(true);

    expect(resolveEffectiveShowHands("guided", false)).toBe(true);
    expect(resolveEffectiveShowHands("guided", true)).toBe(true);

    expect(resolveEffectiveShowHands("bridge", false)).toBe(true);
    expect(resolveEffectiveShowHands("bridge", true)).toBe(true);

    expect(resolveEffectiveShowHands("sheet", false)).toBe(false);
    expect(resolveEffectiveShowHands("sheet", true)).toBe(true);

    expect(resolveEffectiveShowHands("sight_read", false)).toBe(false);
    expect(resolveEffectiveShowHands("sight_read", true)).toBe(true);
  });

  it("preserves backward compatibility in sanitizeStudioLayoutPreferences", () => {
    expect(DEFAULT_STUDIO_LAYOUT_PREFERENCES.scaffoldingPreset).toBeNull();

    // Legacy record without scaffoldingPreset defaults to null
    expect(sanitizeStudioLayoutPreferences({
      staffLayout: "split",
      staffFingeringMode: "key",
    }).scaffoldingPreset).toBeNull();

    // Explicit null stays null
    expect(sanitizeStudioLayoutPreferences({
      scaffoldingPreset: null,
    }).scaffoldingPreset).toBeNull();

    // Invalid values fall back to null
    for (const bad of ["unknown", "sight-read", 42, true, {}, ["guided"]]) {
      expect(sanitizeStudioLayoutPreferences({
        scaffoldingPreset: bad,
      }).scaffoldingPreset).toBeNull();
    }

    // Valid preset IDs are preserved
    for (const preset of SCAFFOLDING_PRESET_ORDER) {
      expect(sanitizeStudioLayoutPreferences({
        scaffoldingPreset: preset,
      }).scaffoldingPreset).toBe<ScaffoldingPresetId>(preset);
    }
  });
});

describe("non-destructive showHands visibility in PianoScene", () => {
  function createSceneHarness() {
    const handsView = {
      visible: true,
      setShowFingerLabels: vi.fn(),
      getSkinSettings: vi.fn(() => ({ style: "cartoon", shadow: true })),
      setSkinSettings: vi.fn(),
      update: vi.fn(),
      getMotionBuffer: vi.fn(() => null),
    };
    const fallingNotesView = {
      visible: true,
      alpha: 1,
      setDisplaySettings: vi.fn(),
      setFingeringPlan: vi.fn(),
      setPerformancePlan: vi.fn(),
      setSelectedNoteIds: vi.fn(),
      setSelectionMarquee: vi.fn(),
      getRenderedNoteTimings: vi.fn(() => []),
      update: vi.fn(),
    };
    const keyboardView = {
      setShowFingerLabels: vi.fn(),
      setPressedKeys: vi.fn(),
      getTargetKeys: vi.fn(() => new Map()),
    };
    const scene3D = {
      setDisplaySettings: vi.fn(),
      setVisible: vi.fn(),
      setKeyboardFocus: vi.fn(),
      update: vi.fn(),
    };
    const scene = Object.assign(Object.create(PianoScene.prototype), {
      isDestroyed: false,
      mode3D: false,
      scene3D,
      app: {
        ticker: { maxFPS: 60, started: true, stop: vi.fn(), start: vi.fn() },
        canvas: { style: { visibility: "visible" } },
      },
      keyboardView,
      fallingNotesView,
      handsView,
      notes: [],
      performancePlan: null,
      fingeringEditor: {
        active: false,
        playing: false,
        plan: null,
        selectedNoteIds: new Set<string>(),
      },
      editorViewTime: null,
      currentTransportTime: 1.5,
      lastActiveNotes: undefined,
      pointerSelection: null,
      livePhysicalPitches: new Set<number>(),
      playAlongMode: false,
      keyboardFocusRequested: false,
      displaySettings: {
        stageAppearance: normalizeStageAppearance(undefined),
        showFingerLabels: false,
        showNoteNames: false,
        showFallingNotes: true,
        fallingNotesOpacity: 1,
        showHands: true,
        skinStyle: "cartoon",
        showHandShadow: true,
        renderCapFps: 60,
        handModel: "rigged-experimental",
        testingHandMaterial: "original",
        testingThumbStrength: 0,
        testingKeyContact: true,
        testingShowBindAlignment: false,
      },
      resize: vi.fn(),
    }) as unknown as PianoScene;

    return { scene, handsView, scene3D };
  }

  it("toggles handsView.visible without pausing handsView.update and forwards showHands to 3D", () => {
    const { scene, handsView, scene3D } = createSceneHarness();

    scene.setDisplaySettings({ showHands: false });
    expect(handsView.visible).toBe(false);
    expect(scene3D.setDisplaySettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ showHands: false }),
    );

    // Pose updates continue running silently while hidden
    scene.update(2.25);
    expect(handsView.update).toHaveBeenCalledWith(2.25);
    expect(handsView.visible).toBe(false);

    // Toggling back on restores visibility immediately
    scene.setDisplaySettings({ showHands: true });
    expect(handsView.visible).toBe(true);
    expect(scene3D.setDisplaySettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ showHands: true }),
    );
  });

  it("forces hands visible while fingering editor is active and restores hidden state on exit", () => {
    const { scene, handsView } = createSceneHarness();

    scene.setDisplaySettings({ showHands: false });
    expect(handsView.visible).toBe(false);

    scene.setFingeringEditor({
      active: true,
      playing: false,
      plan: null,
      selectedNoteIds: new Set(),
    });
    expect(handsView.visible).toBe(true);

    // Display setting update while editor is active still keeps hands visible
    scene.setDisplaySettings({ showHands: false });
    expect(handsView.visible).toBe(true);

    scene.setFingeringEditor({
      active: false,
      playing: false,
      plan: null,
      selectedNoteIds: new Set(),
    });
    expect(handsView.visible).toBe(false);
  });
});

describe("non-destructive showHands visibility in PianoScene3D", () => {
  function createScene3DHarness() {
    const handsRoot = new THREE.Group();
    const leftGroup = new THREE.Group();
    const rightGroup = new THREE.Group();
    handsRoot.add(leftGroup, rightGroup);

    const leftHand3D = {
      group: leftGroup,
      setHandModel: vi.fn(),
      setLeadInStartPose: vi.fn(),
      updateFromPose: vi.fn(() => {
        // Mirrors Hand3DMeshGroup.updateFromPose resetting its own group visible each frame.
        leftGroup.visible = true;
      }),
      clear: vi.fn(() => {
        leftGroup.visible = false;
      }),
      restoreAnimatedPose: vi.fn(),
      setPoseEditMode: vi.fn(),
      getHandModelDiagnostics: vi.fn(() => ({
        requestedModel: "rigged-experimental",
        loadedModel: "rigged-experimental",
        state: "ready",
        requestedLod: null,
        loadedLod: null,
        error: null,
      })),
      waitForHandModelReady: vi.fn().mockResolvedValue(undefined),
      getRiggedExperimentalHand: vi.fn(() => null),
      getEditableHandGroup: vi.fn(() => leftGroup),
    };
    const rightHand3D = {
      group: rightGroup,
      setHandModel: vi.fn(),
      setLeadInStartPose: vi.fn(),
      updateFromPose: vi.fn(() => {
        rightGroup.visible = true;
      }),
      clear: vi.fn(() => {
        rightGroup.visible = false;
      }),
      restoreAnimatedPose: vi.fn(),
      setPoseEditMode: vi.fn(),
      getHandModelDiagnostics: vi.fn(() => ({
        requestedModel: "rigged-experimental",
        loadedModel: "rigged-experimental",
        state: "ready",
        requestedLod: null,
        loadedLod: null,
        error: null,
      })),
      waitForHandModelReady: vi.fn().mockResolvedValue(undefined),
      getRiggedExperimentalHand: vi.fn(() => null),
      getEditableHandGroup: vi.fn(() => rightGroup),
    };

    const pose = {
      hand: "left" as const,
      transportTimeSeconds: 0,
      layerOrder: 0,
      bones: [{ a: [0, 0, 0] as [number, number, number], b: [1, 0, 0] as [number, number, number], kind: "forearm" as const }],
      joints: [{ point: [0, 0, 0] as [number, number, number], kind: "wrist" as const }],
    };

    const scene = Object.assign(Object.create(PianoScene3D.prototype), {
      isDestroyed: false,
      canvas: { style: { display: "block" } },
      handsRoot,
      leftHand3D,
      rightHand3D,
      showHands: true,
      poseEditActive: false,
      poseEditSide: "right",
      poseEditBoneName: null,
      poseEditTimepoint: {
        id: "sample:0",
        kind: "sampled",
        displayedTransportTimeSeconds: 0,
        sourcePoseTimeSeconds: 0,
      },
      poseEditUndoStack: [],
      poseMarkers: new Map(),
      poseTransformControls: null,
      requestedHandModel: "rigged-experimental",
      bundledLeadInPoseRequest: 0,
      bundledLeadInPosePending: false,
      bundledLeadInPoseApplied: false,
      bundledLeadInPoseFailed: false,
      fallingNotes3D: {
        update: vi.fn(),
        setBlocksDisplay: vi.fn(),
        getRenderedNoteTimings: vi.fn(() => []),
      },
      keyboard3D: {
        setSustainPedal: vi.fn(),
        setSoftPedal: vi.fn(),
        setSostenutoPedal: vi.fn(),
        setActiveKeys: vi.fn(),
      },
      notes: [],
      performancePlan: null,
      sustainEvents: [],
      softPedalEvents: [],
      sostenutoEvents: [],
      motionPlan: { poses: [pose, { ...pose, hand: "right" as const }] },
      leftPoses: [pose],
      rightPoses: [{ ...pose, hand: "right" as const }],
      motionBuffer: null,
      skinSettings: {},
      showFingerLabels: false,
      showFallingNotes: true,
      fallingNotesOpacity: 1,
      testingKeyContact: true,
      currentTransportTime: 0,
      leadInDurationSeconds: 2,
      lastActiveNotes: undefined,
      playAlongMode: false,
      livePhysicalPitches: new Set<number>(),
      activePointerPitches: new Map<number, number>(),
      leftHandContactTargets: [],
      rightHandContactTargets: [],
      handUpdateTimes: new Float64Array(16),
      handUpdateDurations: new Float32Array(16),
      handUpdateSampleCount: 0,
      handUpdateSampleCursor: 0,
      handUpdateFramesTotal: 0,
      lastHandUpdateTimeSeconds: null,
      songEndReachedAtMs: null,
      fixedViewport: undefined,
      renderFrame: vi.fn(),
      syncPoseMarkers: vi.fn(),
      hidePoseMarkers: vi.fn(),
      ensureBundledLeadInPose: vi.fn(),
      sampleKeySurfaceY: vi.fn(() => null),
      enrichContactTargetsWithKeyBounds: vi.fn(),
    }) as unknown as PianoScene3D;

    return { scene, handsRoot, leftHand3D, rightHand3D };
  }

  it("keeps 3D hands hidden across pose updates and hand model switches without interrupting pose updates", () => {
    const { scene, handsRoot, leftHand3D, rightHand3D } = createScene3DHarness();

    scene.setDisplaySettings({ showHands: false });
    expect(handsRoot.visible).toBe(false);
    expect(leftHand3D.updateFromPose).toHaveBeenCalledTimes(1);
    expect(rightHand3D.updateFromPose).toHaveBeenCalledTimes(1);

    // Subsequent frame updates keep animating poses silently without re-showing handsRoot
    scene.update(0.5);
    expect(leftHand3D.updateFromPose).toHaveBeenCalledTimes(2);
    expect(rightHand3D.updateFromPose).toHaveBeenCalledTimes(2);
    expect(handsRoot.visible).toBe(false);

    // Switching hand models (webxr, anatomical, rigged-experimental) keeps hands hidden
    for (const handModel of ["webxr", "anatomical", "rigged-experimental"] as const) {
      scene.setDisplaySettings({ handModel });
      expect(handsRoot.visible).toBe(false);
    }

    // Re-enabling showHands immediately reveals handsRoot
    scene.setDisplaySettings({ showHands: true });
    expect(handsRoot.visible).toBe(true);
  });

  it("forces 3D hands visible while poseEditActive is true and restores hidden state on exit", async () => {
    const { scene, handsRoot } = createScene3DHarness();

    scene.setDisplaySettings({ showHands: false });
    expect(handsRoot.visible).toBe(false);

    await scene.setPoseEditMode(true);
    expect(handsRoot.visible).toBe(true);

    await scene.setPoseEditMode(false);
    expect(handsRoot.visible).toBe(false);
  });
});
