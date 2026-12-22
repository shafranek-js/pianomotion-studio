import {
  M1AnalyzeMidiResultSchema,
  M1ExportMidiRequestSchema,
  M1ExportMidiResultSchema,
  M1ReplanDocumentRequestSchema,
  validateM1ReplanDocumentResultForRequest,
  type FingeringPlan,
  type M1AnalyzeMidiResult,
  type M1KeyStyle,
  type PianistProfile,
  type ProjectSourceContext,
  type SongDocument,
  PracticeLoopSchema,
  validatePracticeStateForProject,
  type PracticeLoop,
  type PracticeState,
} from "@handthesia/contracts";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ComponentProps, type ReactNode } from "react";
import { debugGlobalsEnabled } from "../debugGlobals";
import {
  Transport,
  decodeAudioRecording,
  getAudioContext,
  resumeAudioContext,
  getMasterGain,
  SyncedAudioSource,
  parseSf2Async,
  prepareSoundFontPerformanceOutput,
  loadSoundFontAsset,
  computeSha256Hex,
  WebMidiPerformanceOutput,
  type DecodedAudioRecording,
  extractAccompanimentPlan,
} from "../audio";
import { BUILTIN_SOUNDFONT_ID, BUILTIN_SOUNDFONT_NAME } from "../audio/soundfont/builtinSoundfont.ts";
import { loadParsedBuiltinSoundFont } from "../audio/soundfont/parsedBuiltinSoundfont.ts";
import { createBackingPreparationWithBuiltinFallback } from "../audio/soundfont/backingPreparation.ts";
import { HallMix } from "../audio/hallMix";
import { getLuneStatus, loadLuneBank, LunePerformanceOutput, releaseLuneBank, subscribeLune } from "../audio/lune";
import { SoundFontAccompanimentSampler } from "../audio/soundfont/soundfontAccompaniment.ts";
import type { Sf2SoundFont } from "../audio/soundfont/types.ts";
import { WebMidiOutputManager, getSharedWebMidiOutputManager } from "../midi/webMidiOutput";
import {
  FingeringEditor,
  materializeEditedDocument,
  WaveformCanvas,
  type FingeringEditorDiagnosticsReport,
  type FingeringEditorSceneBridge,
} from "../editor";
import { postM1ExportMidiRequest, postM1ReplanDocumentRequest, createM1AnalysisWorker, getM1AnalysisWorkerEngine } from "../m1WorkerClient";
import { recordDiagnostic } from "../diagnostics/eventLog";
import { subscribeProfileEvents, type ProfileStoreEvent } from "../profiles/profileStore";
import { PianoScene, MotionBuffer, type Camera3DPreset, type Camera3DViewState } from "../render";
import {
  type RiggedPoseEditFingerFilter,
  type RiggedPoseEditPair,
  type RiggedPoseEditSampleSource,
  type RiggedPoseEditSide,
  type RiggedPoseEditTimepoint,
  type RiggedPoseEditTransformMode,
} from "../render3d/pianoScene3d";
import { RIGGED_EXPERIMENTAL_HAND_MODEL_ID } from "../render3d/improvedHandRuntime";
import {
  createRiggedHandPosePreset,
  deleteRiggedHandPosePreset,
  exportRiggedHandPosePresetJson,
  importRiggedHandPosePresetJson,
  listRiggedHandPosePresets,
  loadRiggedHandPosePreset,
  replaceRiggedHandPosePreset,
  saveRiggedHandPosePreset,
  RiggedHandPosePresetError,
  RIGGED_HAND_POSE_PRESET_MAX_JSON_LENGTH,
  type RiggedHandPoseEditorProvenance,
  type RiggedHandPosePreset,
  type RiggedHandPoseSourceHashes,
} from "../render3d/riggedHandPosePreset";
import {
  downloadFile,
  exportProjectPackageJson,
  ProjectPackageSizeError,
  saveProject,
  type AutosaveService,
  type SavedProject,
  type SessionSnapshot,
} from "../storage";
import {
  resolveEffectiveMicLatencyMs,
  resolvePlaybackSettings,
  type AppSettings,
  type PlaybackOverrides,
  type CalculationEngine,
  type MicEngineSetting,
  type SkinStyleSetting,
} from "../settings/types";
import { normalizeStageAppearance, type StageAppearance } from "../settings/stageAppearance";
import {
  createCustomCameraViewId,
  DEFAULT_LEARN_CAMERA_VIEW,
  MAX_CUSTOM_CAMERA_VIEWS,
  normalizeCustomCameraName,
  type CustomCameraView,
} from "../settings/customCameraViews";
import {
  getSettings,
  subscribeSettings,
  updateSettingsPersisted,
} from "../settings/settingsStore";
import { ProjectsPanel } from "../studio/ProjectsPanel";
import { StudioInspector } from "../studio/StudioInspector";
import type { RiggedPoseEditorPanelProps } from "../studio/RiggedPoseEditorPanel";
import { StudioReleaseDetails, StudioShell } from "../studio/StudioShell";
import {
  DEFAULT_STUDIO_LAYOUT_PREFERENCES,
  loadStudioLayoutPreferences,
  patchStudioLayoutPreferences,
} from "../studio/layoutPreferences";
import { StudioTransport } from "../studio/StudioTransport";
import {
  type InspectorTab,
  type StaffFingeringMode,
  type StaffLayoutMode,
  type StaffThemeMode,
  type StaffZoomSetting,
  type StudioLayoutPreferences,
  type StudioStatus,
  type StudioView,
  normalizeStudioView,
} from "../studio/types";
import { StudioWorkspace } from "../studio/StudioWorkspace";
import { StaffActions } from "../notation/StaffActions";
import type { StaffStudyMaskMode } from "../notation/studyMasks";
import { buildPrePlayBrief } from "../notation/prePlayBrief";
import { useNoteAudition } from "../notation/useNoteAudition";
import {
  SCAFFOLDING_PRESETS,
  SHEET_HAND_HINT_DELAY_MS,
  resolveEffectiveShowHands,
  type ScaffoldingPresetId,
} from "../studio/scaffoldingPresets";
import { useI18n } from "../i18n";
import { runWorkerJob } from "./workerJob";
import type { SaveResult, SaveSession } from "./saveResult";
import { MotionStreamController, type MotionStreamFlight } from "./motionStreamController";
import { motionPlaybackWindow, MOTION_REQUEST_SECONDS, MOTION_RETENTION_AHEAD_SECONDS } from "./motionPlaybackPolicy";
import type { ExportSceneDataSource } from "../export/types";
import { withPedalDepth } from "../audio/performancePlan";
import { getSharedWebMidiInputManager, type WebMidiInputStatus } from "../midi";
import { MicrophonePitchInput, type MicInputStatus } from "../audio/micPitchInput";
import { PlayAlongEngine, type PlayAlongHandMode, type PlayAlongState, type PlayAlongStep } from "./playAlongEngine";
import { PlayAlongTransport } from "../studio/PlayAlongTransport";
import { PracticeSummaryCard } from "../studio/PracticeSummaryCard";
import type { RealtimePracticeEngine } from "./realtimePracticeEngine";
import type { PlayAlongPracticeMode, WeakMeasureRange } from "./practiceScoring";
import {
  loadFsrsCards,
  recordMeasureHeatmapToFsrs,
  removeFsrsCard,
  type FsrsMeasureCard,
} from "./fsrsReviewStore";
import { useRealtimePractice } from "./useRealtimePractice";
import { TempoTimeline } from "../notation/tempoTimeline";
import { applyFingeringOverlayToMusicXml } from "../notation/musicXmlFingeringOverlay";
import { PracticePanel } from "../studio/PracticePanel";
import type { KeyPressInfo } from "../render/keyboardView";
import { buildRecoverySnapshot } from "./recoverySnapshot";
import { fingeredMidiExportStatus } from "./exportStatus";
import { ExportOperationScope, runScopedExport } from "./exportScope";
import { playbackBlocker, type PlaybackBlocker } from "./playbackReadiness";
import { analyzePieceHarmony } from "../harmony/harmonyAnalyzer";
import { ChordRibbon } from "../harmony/ChordRibbon";
import { buildStaffNotation, serializeStaffMusicXml, type StaffQuantizationMode } from "../notation/staffNotationBuilder";
import {
  extractMidiTimeSignature,
  formatTimeSignature,
  quarterNotesPerBar,
  resolveEffectiveTimeSignature,
  type StaffTimeSignatureOverride,
} from "../notation/midiTimeSignature";
import type { SparseFingeringNote } from "../notation/sparseFingering";
import type { StaffWrongNoteEvent } from "../notation/StaffRibbon";

const LazyStaffRibbon = lazy(() =>
  import("../notation/StaffRibbon").then((mod) => ({ default: mod.StaffRibbon })),
);
const LazyPrePlayBriefModal = lazy(() =>
  import("../studio/PrePlayBriefModal").then((mod) => ({ default: mod.PrePlayBriefModal })),
);
const LazyProjectPackageExportDialog = lazy(() =>
  import("../studio/ProjectPackageExportDialog").then((mod) => ({ default: mod.ProjectPackageExportDialog })),
);
const LazyVideoExportModal = lazy(() =>
  import("../export/VideoExportModal").then((mod) => ({ default: mod.VideoExportModal })),
);
const LazyScoreEditorPane = lazy(() =>
  import("../scoreEditor/ScoreEditorPane").then((mod) => ({ default: mod.ScoreEditorPane })),
);
import type { CompiledScoreResult } from "../scoreEditor/scoreBridge";
import { LessonHud } from "../learn/LessonHud";
import { createLessonShortcuts } from "../learn/MidiShortcuts";
import { sendLearnAction } from "../learn/bridge";
import { playLessonFeedback } from "../audio/lessonFeedback";
import { computeEffectiveMetronomeVolume, playMetronomeClick, type MetronomeTimbre } from "../audio/metronomeAudio";
import { canUsePlaybackInput, isPlaybackToggleKey, PLAYBACK_CONTROL_SELECTOR, PLAYBACK_DIALOG_SELECTOR, shouldStartFromMidi } from "./playbackInput";
import { createPlaybackClock, usePlaybackTime, type PlaybackClock } from "./playbackClock";
import { emitLearnPass, emitLearnPosition, emitLearnStatus, LEARN_ACTION_EVENT, LEARN_RESTORE_EVENT, type LearnActionDetail, type LearnRestoreRequest, type LearnStatusDetail } from "../learn/bridge";
import { scoreLessonRun } from "./lessonScoring";
import { LessonPassTracker } from "./lessonPassTracker";

function LiveChordRibbon({
  clock,
  ...props
}: Omit<ComponentProps<typeof ChordRibbon>, "currentTime"> & { clock: PlaybackClock }) {
  const currentTime = usePlaybackTime(clock);
  return <ChordRibbon {...props} currentTime={currentTime} />;
}

function LiveWaveformCanvas({
  clock,
  ...props
}: Omit<ComponentProps<typeof WaveformCanvas>, "currentTime"> & { clock: PlaybackClock }) {
  const currentTime = usePlaybackTime(clock);
  return <WaveformCanvas {...props} currentTime={currentTime} />;
}

function LiveStudioTransport({
  clock,
  barDurationSeconds,
  totalBars,
  ...props
}: Omit<ComponentProps<typeof StudioTransport>, "currentTime" | "currentBar"> & {
  clock: PlaybackClock;
  barDurationSeconds: number;
}) {
  const currentTime = usePlaybackTime(clock);
  const currentBar = Math.max(
    1,
    Math.min(totalBars || 1, Math.floor(Math.max(0, currentTime) / barDurationSeconds) + 1),
  );
  return <StudioTransport {...props} totalBars={totalBars} currentTime={currentTime} currentBar={currentBar} />;
}

function LivePlayAlongTransport({
  clock,
  ...props
}: Omit<ComponentProps<typeof PlayAlongTransport>, "currentTime"> & { clock: PlaybackClock }) {
  const currentTime = usePlaybackTime(clock);
  return <PlayAlongTransport {...props} currentTime={currentTime} />;
}

function LivePracticePanel({
  clock,
  ...props
}: Omit<ComponentProps<typeof PracticePanel>, "currentTimeSeconds"> & { clock: PlaybackClock }) {
  const currentTimeSeconds = usePlaybackTime(clock);
  return <PracticePanel {...props} currentTimeSeconds={currentTimeSeconds} />;
}

export interface PianoPlayerProps {
  result: M1AnalyzeMidiResult;
  projectName: string;
  rawMidiBytes: ArrayBuffer | null;
  sourceContext: ProjectSourceContext;
  sourceMusicXml?: string;
  engineVersion: string;
  initialSession?: SessionSnapshot | null;
  initialViewMode?: StudioView;
  isDirty?: boolean;
  status: StudioStatus;
  busy?: boolean;
  autosaveService: AutosaveService;
  developerTools?: ReactNode;
  dialogs?: ReactNode;
  onViewModeChange(view: StudioView): void;
  onStatusChange(status: StudioStatus): void;
  onDirtyChange(dirty: boolean): void;
  onOpenMidi(): void;
  onOpenBuiltinMelodies?(): void;
  onApplyEditedScore?(compiled: CompiledScoreResult, options: { asNewProject: boolean }): Promise<void> | void;
  libraryOpen?: boolean;
  onOpenPackage(): void;
  onOpenPreferences(): void;
  onOpenPianist(): void;
  onOpenProject(projectId: string): void;
  onDeleteProject?(projectId: string): void;
  onRegisterSaveHandler(handler: SaveSession | null): void;
  /** Reports when transport can actually start playback, after audio and plan preparation. */
  onPlaybackReadinessChange?(requestId: string, blocker: PlaybackBlocker | null): void;
  onProjectSaved?(projectId: string, saveEpoch: number): void;
  onBeginProjectSave?(projectId: string): number;
  onProfileStateChange?(profile: PianistProfile): void;
  analysisWorker?: Worker;
  footerAddon?: ReactNode;
  /** Keeps this player mounted while another session is shown. */
  suspended?: boolean;
  /** Temporary lesson players must not write project recovery or saves. */
  persistSession?: boolean;
  /** Publishes lesson progress through the Learn bridge. */
  lessonMode?: boolean;
  lessonHand?: PlayAlongHandMode;
}

/** Returns the profile changes that should affect this project session. */
export function profileFromStoreEvent(
  event: ProfileStoreEvent,
  currentProfile: PianistProfile,
): PianistProfile | null {
  if (event.type === "active-selection") {
    return event.profile.profileId === currentProfile.profileId &&
      event.profile.revision === currentProfile.revision
      ? null
      : event.profile;
  }
  if (event.type === "profile-updated" &&
      event.profile.profileId === currentProfile.profileId &&
      event.profile.revision !== currentProfile.revision) {
    return event.profile;
  }
  return null;
}

interface MotionBufferPauseSnapshot {
  time: number;
  guardEnd: number;
  left: ReturnType<MotionBuffer["getHandCoverageIntervals"]>;
  right: ReturnType<MotionBuffer["getHandCoverageIntervals"]>;
  inFlight: MotionStreamFlight | null;
}

interface RiggedPoseEditDraft {
  hands: RiggedPoseEditPair;
  sourceHashes: Readonly<{ left: string | null; right: string | null }>;
  editorProvenance: RiggedHandPoseEditorProvenance;
}

type StaffPreferenceFields = Pick<
  StudioLayoutPreferences,
  | "staffLayout"
  | "staffTheme"
  | "staffSplitRatio"
  | "staffZoom"
  | "staffFingeringMode"
  | "staffQuantization"
  | "staffShowFallingNotesInSplit"
  | "scaffoldingPreset"
>;

declare global {
  interface Window {
    __playerSnapshot?: {
      result: M1AnalyzeMidiResult;
      draftPlan: FingeringPlan;
      keyStyle: M1KeyStyle;
      pending: boolean;
      profile: PianistProfile;
      viewMode: StudioView;
      scene?: ReturnType<PianoScene["getGeometrySnapshot"]>;
      editorSelectedNoteIds?: string[];
      editorViewTime?: number | null;
      practiceState?: PracticeState;
      currentTimeSeconds?: number;
      motionStreaming?: { buffering: boolean; pauseCount: number; requestCount: number; roundTripMs: number; lastPause: MotionBufferPauseSnapshot | null };
    };
  }
}

/** Display-only assignments; the editable/source document stays unchanged. */
function sceneDocument(document: SongDocument, plan: FingeringPlan): SongDocument {
  const assignments = new Map(plan.assignments.map(assignment => [assignment.noteId, assignment]));
  return {...document, notes:document.notes.map(note => {
    const assignment = assignments.get(note.noteId);
    return assignment ? {...note, hand:assignment.hand, finger:assignment.finger} : note;
  })};
}

function formatPoseEditorTime(seconds: number): string {
  const sign = seconds < 0 ? "−" : "";
  const absolute = Math.abs(seconds);
  const minutes = Math.floor(absolute / 60);
  const remainder = absolute - minutes * 60;
  return `${sign}${minutes}:${remainder.toFixed(2).padStart(5, "0")}`;
}

function poseEditorPositionLabel(timepoint: RiggedPoseEditTimepoint, zeroBasedIndex: number, total: number): string {
  return timepoint.kind === "lead-in-held"
    ? `Lead-in / ${formatPoseEditorTime(timepoint.displayedTransportTimeSeconds)} (first pose held)`
    : `Sampled pose ${zeroBasedIndex + 1} of ${total}`;
}

function createPoseEditDraft(
  scene: PianoScene,
  timepoint: RiggedPoseEditTimepoint,
  positionIndex: number,
  totalPositions: number,
): RiggedPoseEditDraft {
  const sourcePoseTimeSeconds: Partial<Record<RiggedPoseEditSide, number>> = {};
  for (const side of ["left", "right"] as const) {
    const source = scene.getPoseEditSampleSource(timepoint, side);
    if (source.sourcePoseTimeSeconds !== null && Number.isFinite(source.sourcePoseTimeSeconds)) {
      sourcePoseTimeSeconds[side] = source.sourcePoseTimeSeconds;
    }
  }
  return {
    hands: scene.exportPoseEditPair(),
    sourceHashes: scene.getPoseEditSourceHashes(),
    editorProvenance: {
      displayedTransportTimeSeconds: timepoint.displayedTransportTimeSeconds,
      ...(Object.keys(sourcePoseTimeSeconds).length > 0 ? { sourcePoseTimeSeconds } : {}),
      positionIndex,
      positionLabel: poseEditorPositionLabel(timepoint, positionIndex, totalPositions),
    },
  };
}

function hasVerifiedPoseSourceHashes(value: Readonly<{ left: string | null; right: string | null }>): value is RiggedHandPoseSourceHashes {
  return [value.left, value.right].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash));
}

function poseDraftMatchesSourceHashes(
  draft: RiggedPoseEditDraft,
  expected: Readonly<{ left: string | null; right: string | null }>,
): boolean {
  return draft.sourceHashes.left !== null && draft.sourceHashes.right !== null &&
    draft.sourceHashes.left.toLowerCase() === expected.left?.toLowerCase() &&
    draft.sourceHashes.right.toLowerCase() === expected.right?.toLowerCase();
}

function createPlaybackMotionBuffer(analysis: M1AnalyzeMidiResult): MotionBuffer {
  const handByNote = new Map(analysis.fingeringPlan?.assignments.map(a => [a.noteId, a.hand]) ?? []);
  const requiredAnchors = (analysis.performancePlan?.events ?? []).flatMap(event => {
    if (event.type === "pedal") return [];
    const hand = handByNote.get(event.noteId);
    return hand === "left" || hand === "right" ? [{ hand, timeSeconds: event.timeSeconds }] : [];
  });
  const buffer = new MotionBuffer({
    windowAheadSeconds: MOTION_RETENTION_AHEAD_SECONDS, windowBehindSeconds: 15,
    expectedHands: [...new Set(requiredAnchors.map(anchor => anchor.hand))], requiredAnchors,
  });
  if (analysis.motionPlan?.poses) buffer.addPoses(analysis.motionPlan.poses);
  if (analysis.initialMotionWindow) buffer.addInitialMotionWindow(analysis.initialMotionWindow);
  return buffer;
}

function createFreshPracticeState(sourceMidiSha256: string): PracticeState {
  return { schemaVersion: 1, sourceMidiSha256, loop: null, bookmarks: [] };
}

function restorePracticeState(
  initialSession: SessionSnapshot | null | undefined,
  result: M1AnalyzeMidiResult,
): { practiceState: PracticeState; discarded: boolean } {
  const fresh = createFreshPracticeState(result.resource.sha256);
  if (!initialSession || initialSession.practiceState === undefined) {
    return { practiceState: fresh, discarded: false };
  }
  try {
    if (!result.document) throw new Error("Current project document is unavailable.");
    return {
      practiceState: validatePracticeStateForProject(initialSession.practiceState, result.document, result.resource),
      discarded: false,
    };
  } catch {
    return { practiceState: fresh, discarded: true };
  }
}

function createBookmarkId(existing: readonly PracticeState["bookmarks"][number][]): string {
  let id = crypto.randomUUID();
  while (existing.some((bookmark) => bookmark.id === id)) id = crypto.randomUUID();
  return id;
}

export function PianoPlayer({
  result,
  projectName,
  rawMidiBytes,
  sourceContext: initialSourceContext,
  sourceMusicXml,
  engineVersion,
  initialSession,
  initialViewMode,
  isDirty = false,
  status,
  busy = false,
  autosaveService,
  developerTools,
  dialogs,
  onViewModeChange,
  onStatusChange,
  onDirtyChange,
  onProfileStateChange,
  analysisWorker,
  onOpenMidi,
  onOpenBuiltinMelodies,
  onApplyEditedScore,
  libraryOpen = false,
  onOpenPackage,
  onOpenPreferences,
  onOpenPianist,
  onOpenProject,
  onDeleteProject,
  onRegisterSaveHandler,
  onPlaybackReadinessChange,
  onProjectSaved,
  onBeginProjectSave,
  footerAddon,
  suspended = false,
  persistSession = true,
  lessonMode = false,
  lessonHand,
}: PianoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<PianoScene | null>(null);
  const poseEditDraftsRef = useRef(new Map<string, RiggedPoseEditDraft>());
  const poseEditSessionRef = useRef<{ timepointId: string; positionIndex: number; timepoint: RiggedPoseEditTimepoint; totalPositions: number } | null>(null);
  const stageDraftRef = useRef<StageAppearance | null>(null);
  const stageSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hallRef = useRef<HallMix | null>(null);
  const [activeLuneQuality, setActiveLuneQuality] = useState<"compact" | "full">();
  const transportRef = useRef<Transport | null>(null);
  const webMidiManagerRef = useRef<WebMidiOutputManager | null>(null);
  const motionBufferRef = useRef<MotionBuffer | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerReadyRef = useRef(false);
  const workerIdentityRef = useRef<{ projectId: string; revision: number; engineVersion: string } | null>(null);
  const editorBridgeRef = useRef<FingeringEditorSceneBridge | null>(null);
  const syncedAudioRef = useRef<SyncedAudioSource | null>(null);
  const recordingGenerationRef = useRef(0);
  const generationRef = useRef(0);
  const needsReplanRef = useRef(true);
  const motionStreamRef = useRef<MotionStreamController | null>(null);
  const motionErrorRef = useRef<string | null>(null);
  const seekEpochRef = useRef(0);
  const bufferingPausedRef = useRef(false);
  const motionRoundTripMsRef = useRef(0);
  const motionPauseCountRef = useRef(0);
  const motionLastPauseRef = useRef<MotionBufferPauseSnapshot | null>(null);
  const motionRequestCountRef = useRef(0);
  const playIntentRef = useRef(false);
  const requestMidiPlaybackRef = useRef<() => void>(() => {});
  const exportScopeRef = useRef(new ExportOperationScope());
  const [initialPractice] = useState(() => restorePracticeState(initialSession, result));
  const [practiceState, setPracticeState] = useState<PracticeState>(initialPractice.practiceState);
  const practiceStateRef = useRef(practiceState);
  const lastPracticeAutosaveRef = useRef(practiceState);
  const normalizedSourceMusicXml = useMemo(() => {
    const raw = sourceMusicXml ?? initialSession?.sourceMusicXml;
    return typeof raw === "string" && raw.length > 0 ? raw : undefined;
  }, [sourceMusicXml, initialSession?.sourceMusicXml]);
  const settingsAtStart = getSettings();
  const learnSavedCamera = lessonMode && !initialSession?.sceneView
    ? settingsAtStart.learnCameraView
    : null;
  const learnMatchedCustom = learnSavedCamera?.customCameraId
    ? settingsAtStart.customCameraViews.find((view) => view.id === learnSavedCamera.customCameraId) ?? null
    : null;
  const defaultCameraPreset: Camera3DPreset = lessonMode
    ? (learnMatchedCustom?.view.preset ?? learnSavedCamera?.preset ?? "top_down")
    : "concert";
  const latestStateRef = useRef({
    playbackOverrides: initialSession?.playbackOverrides,
    analysis: result,
    draftPlan: initialSession?.draftFingeringPlan ?? result.fingeringPlan!,
    profile: initialSession?.profile ?? result.profile,
    document: initialSession?.document ?? result.document ?? null,
    projectName,
    rawMidiBytes,
    keyStyle: initialSession?.keyStyle ?? initialSourceContext.keyStyle,
    sourceContext: initialSourceContext,
    sourceMusicXml: normalizedSourceMusicXml,
    viewMode: normalizeStudioView(initialViewMode ?? initialSession?.viewMode),
    sceneView: {
      dimension: initialSession?.sceneView?.dimension ?? "3d",
      cameraPreset: initialSession?.sceneView?.cameraPreset ?? defaultCameraPreset,
      ...(initialSession?.sceneView?.customCameraId
        ? { customCameraId: initialSession.sceneView.customCameraId }
        : learnMatchedCustom
          ? { customCameraId: learnMatchedCustom.id }
          : {}),
      ...(initialSession?.sceneView?.customCamera
        ? { customCamera: initialSession.sceneView.customCamera }
        : learnMatchedCustom
          ? { customCamera: learnMatchedCustom.view }
          : {}),
    } as {
      dimension: "2d" | "3d";
      cameraPreset: Camera3DPreset;
      customCameraId?: string;
      customCamera?: Camera3DViewState;
    },
    practiceState: initialPractice.practiceState,
  });
  const dirtyRef = useRef(isDirty);
  const editVersionRef = useRef(0);
  const sourceContextRef = useRef(initialSourceContext);
  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => { onStatusChangeRef.current = onStatusChange; }, [onStatusChange]);

  const { dict, t } = useI18n();
  const calculationEngineRef = useRef<CalculationEngine>(settingsAtStart.calculationEngine);
  const [activeCalculationEngine, setActiveCalculationEngine] = useState<CalculationEngine>(
    () => getM1AnalysisWorkerEngine(analysisWorker) ?? settingsAtStart.calculationEngine,
  );
  const [analysis, setAnalysis] = useState(result);
  const [draftPlan, setDraftPlan] = useState<FingeringPlan>(() => initialSession?.draftFingeringPlan ?? initialSession?.fingeringPlan ?? result.fingeringPlan!);
  const [activeProfile, setActiveProfile] = useState<PianistProfile>(() => initialSession?.profile ?? result.profile);
  const [settings, setSettings] = useState<AppSettings>(settingsAtStart);
  const [playbackOverrides, setPlaybackOverrides] = useState(initialSession?.playbackOverrides);
  const playbackOverridesRef = useRef(playbackOverrides);
  const { hammerVoicing: resolvedHammerVoicing, continuousPedal: resolvedContinuousPedal } =
    resolvePlaybackSettings(settings, playbackOverrides);
  const [keyStyle, setKeyStyle] = useState<M1KeyStyle>(() => initialSession?.keyStyle ?? initialSourceContext.keyStyle ?? result.rawBaseline.provenance?.keyStyle ?? settingsAtStart.keyStyle);
  const [appliedKeyStyle, setAppliedKeyStyle] = useState<M1KeyStyle>(() => initialSession?.keyStyle ?? initialSourceContext.keyStyle ?? result.rawBaseline.provenance?.keyStyle ?? settingsAtStart.keyStyle);
  const [sourceContext, setSourceContext] = useState<ProjectSourceContext>(initialSourceContext);
  const [viewMode, setViewMode] = useState<StudioView>(() => normalizeStudioView(initialViewMode ?? initialSession?.viewMode));
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [activeOutputId, setActiveOutputId] = useState<"synth" | "soundfont" | "webmidi" | "lune">("synth");
  const [activeSoundfontAssetId, setActiveSoundfontAssetId] = useState<string | null>(null);
  const [soundfontFallbackPrograms, setSoundfontFallbackPrograms] = useState<number[]>([]);
  const [soundfontBuiltinPrograms, setSoundfontBuiltinPrograms] = useState<number[]>([]);
  const [soundfontBuiltinFailure, setSoundfontBuiltinFailure] = useState<string | null>(null);
  const [activeSoundfontAssetBlob, setActiveSoundfontAssetBlob] = useState<Blob | null>(null);
  const [preparingOutput, setPreparingOutput] = useState(true);
  const [preparingSamples, setPreparingSamples] = useState(false);
  const [outputEpoch, setOutputEpoch] = useState(0);
  const playbackClock = useMemo(() => createPlaybackClock(settingsAtStart.leadInSeconds), [settingsAtStart.leadInSeconds]);
  const wakeRenderLoopRef = useRef<((animateForMs?: number) => void) | null>(null);
  const [poseEditActive, setPoseEditActive] = useState(false);
  const [poseEditBusy, setPoseEditBusy] = useState(false);
  const [poseEditTimepoints, setPoseEditTimepoints] = useState<RiggedPoseEditTimepoint[]>([]);
  const [poseEditTimepointId, setPoseEditTimepointId] = useState<string | null>(null);
  const [poseEditSide, setPoseEditSide] = useState<RiggedPoseEditSide>("right");
  const [poseEditBoneName, setPoseEditBoneName] = useState<string | null>(null);
  const [poseEditFingerFilter, setPoseEditFingerFilter] = useState<RiggedPoseEditFingerFilter>("all");
  const [poseEditTransformMode, setPoseEditTransformMode] = useState<RiggedPoseEditTransformMode>("rotate");
  const [poseEditUndoAvailable, setPoseEditUndoAvailable] = useState(false);
  const [poseEditDraftCount, setPoseEditDraftCount] = useState(0);
  const [poseEditStatus, setPoseEditStatus] = useState<string | null>(null);
  const [poseEditError, setPoseEditError] = useState<string | null>(null);
  const [poseEditPresetName, setPoseEditPresetName] = useState("");
  const [poseEditRenamePresetName, setPoseEditRenamePresetName] = useState("");
  const [poseEditPresets, setPoseEditPresets] = useState<RiggedHandPosePreset[]>([]);
  const [poseEditPresetId, setPoseEditPresetId] = useState("");
  const [poseEditPresetBusy, setPoseEditPresetBusy] = useState(false);
  const [speed, setSpeed] = useState(settingsAtStart.playbackSpeed);
  const [volume, setVolume] = useState(settingsAtStart.masterVolume);
  const [accompanimentEnabled, setAccompanimentEnabled] = useState(true);
  const [accompanimentVolume, setAccompanimentVolume] = useState(0.65);
  const accompanimentPlan = useMemo(() => extractAccompanimentPlan(rawMidiBytes), [rawMidiBytes]);
  const performanceDuration = result.document?.durationSeconds ?? 0;
  const transportDuration = useMemo(
    () => accompanimentPlan.notes.reduce((duration, note) => Math.max(duration, note.endSeconds), performanceDuration),
    [performanceDuration, accompanimentPlan.notes],
  );
  const [audioRecording, setAudioRecording] = useState<DecodedAudioRecording | null>(null);
  const [audioOffset, setAudioOffset] = useState(0);
  const [editorBridge, setEditorBridge] = useState<FingeringEditorSceneBridge | null>(null);
  const [editorReport, setEditorReport] = useState<FingeringEditorDiagnosticsReport | null>(null);
  const [editorViewTime, setEditorViewTime] = useState<number | null>(null);
  const [assignmentControlsHost, setAssignmentControlsHost] = useState<HTMLDivElement | null>(null);
  const [sceneRevision, setSceneRevision] = useState(0);
  const [poseEditScene, setPoseEditScene] = useState<PianoScene | null>(null);
  const [forceReplan, setForceReplan] = useState(() => analysisWorker ? 0 : 1);

  const refreshPoseEditTimepoints = useCallback(() => {
    const points = sceneRef.current?.getPoseEditTimepoints(-Math.abs(settings.leadInSeconds)) ?? [];
    setPoseEditTimepoints(points);
    return points;
  }, [settings.leadInSeconds]);

  const saveCurrentPoseEditDraft = useCallback(() => {
    const scene = sceneRef.current;
    const session = poseEditSessionRef.current;
    if (!scene || !session || !scene.isPoseEditMode()) return null;
    try {
      const draft = createPoseEditDraft(scene, session.timepoint, session.positionIndex, session.totalPositions);
      poseEditDraftsRef.current.set(session.timepointId, draft);
      setPoseEditDraftCount(poseEditDraftsRef.current.size);
      return draft;
    } catch (error) {
      setPoseEditError(`Could not keep the current pose draft: ${errorMessage(error)}`);
      return null;
    }
  }, []);

  useEffect(() => {
    refreshPoseEditTimepoints();
  }, [refreshPoseEditTimepoints, sceneRevision, analysis.motionPlan]);

  const playAlongEngineRef = useRef<PlayAlongEngine | null>(null);
  const suspendedRef = useRef(suspended);
  useLayoutEffect(() => { suspendedRef.current = suspended; }, [suspended]);
  useEffect(() => {
    if (!lessonMode || suspended || viewMode !== "play_along") return;
    const cues = new Map<number, number>();
    const timers = new Map<number, number>();
    const paint = () => {
      sceneRef.current?.setLessonCues(cues);
      wakeRenderLoopRef.current?.(200);
    };
    const hit = (event: Event) => {
      const { grade, pitch } = (event as CustomEvent<{ grade: string; pitch: number }>).detail;
      window.clearTimeout(timers.get(pitch));
      cues.set(pitch, grade === "exact" ? 0x00d6b1 :
        grade === "early" || grade === "late" ? 0xffae36 : 0xff293a);
      paint();
      timers.set(pitch, window.setTimeout(() => {
        timers.delete(pitch);
        cues.delete(pitch);
        paint();
      }, grade === "missed" ? 520 : 280));
    };
    const clear = () => {
      timers.forEach(id => window.clearTimeout(id));
      timers.clear();
      if (cues.size) {
        cues.clear();
        paint();
      }
    };
    window.addEventListener("lesson-hit", hit);
    window.addEventListener("lesson-clear", clear);
    return () => {
      window.removeEventListener("lesson-hit", hit);
      window.removeEventListener("lesson-clear", clear);
      clear();
    };
  }, [lessonMode, suspended, viewMode]);
  const lessonSpeed = useRef(1);
  const guidedWaitHand = useRef<PlayAlongHandMode | null>(null);
  const drillRef = useRef<{startSeconds: number; endSeconds: number} | null>(null);
  const lessonBars = useRef<readonly { measureNumber: number; startSeconds: number }[]>([]);
  const lastLessonBar = useRef({ bar: 0, total: 0 });
  const lessonBarAt = useCallback((time: number) => {
    const bars = lessonBars.current;
    let lo = 0, hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bars[mid]!.startSeconds <= time + 1e-6) lo = mid + 1;
      else hi = mid;
    }
    const bar = bars[Math.max(0, lo - 1)]?.measureNumber ?? 1;
    if ((lastLessonBar.current.bar !== bar || lastLessonBar.current.total !== bars.length) && bars.length) {
      lastLessonBar.current = { bar, total: bars.length };
      window.dispatchEvent(new CustomEvent("lesson-bar", { detail: { bar, total: bars.length } }));
    }
    return bar;
  }, []);
  const learnPassTrackerRef = useRef(new LessonPassTracker());
  const realtimeEngineRef = useRef<RealtimePracticeEngine | null>(null);
  const realtimeSeekRef = useRef<(time: number) => void>(() => {});
  const realtimeToggleRef = useRef<() => void>(() => {});
  const realtimePrefetchTimeRef = useRef(-Infinity);
  const [practiceMode, setPracticeMode] = useState<PlayAlongPracticeMode>("wait");
  const practiceModeRef = useRef<PlayAlongPracticeMode>("wait");
  const [strictMatching, setStrictMatching] = useState(false);
  const strictMatchingRef = useRef(false);
  const [extraHeldPitches, setExtraHeldPitches] = useState<ReadonlySet<number>>(() => new Set());
  const realtimeTargetsRef = useRef(new Map<number, KeyPressInfo>());
  const playPracticeInput = useCallback(
    (
      pitch: number,
      down: boolean,
      velocity = 90,
      options?: { silentPlayback?: boolean; latencyCompensationMs?: number },
    ) => {
      if (suspendedRef.current) return;
      if (practiceModeRef.current === "wait") {
        if (down) playAlongEngineRef.current?.noteOn(pitch, velocity, options);
        else playAlongEngineRef.current?.noteOff(pitch);
      } else {
        if (down) realtimeEngineRef.current?.noteOn(pitch, velocity, options);
        else realtimeEngineRef.current?.noteOff(pitch);
      }
    },
    [],
  );
  const [playAlongStep, setPlayAlongStep] = useState<PlayAlongStep | null>(null);
  const [playAlongTotalSteps, setPlayAlongTotalSteps] = useState(0);
  const [playAlongStepTimes, setPlayAlongStepTimes] = useState<number[]>([]);
  const [playAlongState, setPlayAlongState] = useState<PlayAlongState>("idle");
  const playAlongStepRef = useRef(playAlongStep);
  const playAlongStateRef = useRef(playAlongState);
  useLayoutEffect(() => {
    playAlongStepRef.current = playAlongStep;
    playAlongStateRef.current = playAlongState;
  }, [playAlongStep, playAlongState]);
  const playAlongLibrarySuspensionRef = useRef<{ stepIndex: number; state: PlayAlongState } | null>(null);
  const skipNextPlayAlongViewStartRef = useRef(false);
  const [playAlongLoopAvailable, setPlayAlongLoopAvailable] = useState(true);
  const [playAlongHandMode, setPlayAlongHandMode] = useState<PlayAlongHandMode>(lessonHand ?? "both");
  const [playAlongHeldPitches, setPlayAlongHeldPitches] = useState<ReadonlySet<number>>(new Set());
  const [playAlongCompletedPitches, setPlayAlongCompletedPitches] = useState<ReadonlySet<number>>(new Set());
  const [autoPlayOtherHand, setAutoPlayOtherHand] = useState(true);
  const wrongPitchesRef = useRef<Set<number>>(new Set());
  const [midiInputStatus, setMidiInputStatus] = useState<WebMidiInputStatus | null>(null);
  const viewModeRef = useRef<StudioView>(viewMode);
  useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);
  const libraryOpenRef = useRef(libraryOpen);
  useLayoutEffect(() => { libraryOpenRef.current = libraryOpen; }, [libraryOpen]);
  const currentTimeRef = useRef(settingsAtStart.leadInSeconds);
  const lastLearnPositionRef = useRef({ at: 0, mode: "" });
  const publishCurrentTime = useCallback((time: number, wakeMs = 0) => {
    currentTimeRef.current = time;
    playbackClock.setTime(time);
    if (lessonMode) {
      const now = performance.now();
      const mode = viewModeRef.current;
      if (mode !== lastLearnPositionRef.current.mode || now - lastLearnPositionRef.current.at >= 100) {
        lastLearnPositionRef.current = { at: now, mode };
        emitLearnPosition(time, mode);
      }
    }
    if (window.__playerSnapshot) {
      window.__playerSnapshot.currentTimeSeconds = time;
    }
    if (wakeMs > 0) {
      wakeRenderLoopRef.current?.(wakeMs);
    }
  }, [lessonMode, playbackClock]);
  const playAlongTimeRef = useRef(0);
  const playAlongProjectIdRef = useRef<string | null>(null);
  const [workerEpoch, setWorkerEpoch] = useState(0);
  const [rebuildMessage, setRebuildMessage] = useState("");
  const [isVideoExportOpen, setIsVideoExportOpen] = useState(false);
  const [scoreEditorMounted, setScoreEditorMounted] = useState(() => normalizeStudioView(initialViewMode ?? initialSession?.viewMode) === "score");
  const [scoreBlankNonce, setScoreBlankNonce] = useState(0);
  const [scoreDraftPending, setScoreDraftPending] = useState(false);
  const [capturedExportViewport, setCapturedExportViewport] = useState<{
    camera3D: Camera3DViewState | null;
    staffLiveContentWidthPx?: number;
    staffLiveContentHeightPx?: number;
    chordLiveHeightPx?: number;
    liveWorkspaceHeightPx?: number;
  } | null>(null);
  const [is3DView, setIs3DView] = useState(initialSession?.sceneView?.dimension !== "2d");
  const [camera3DPreset, setCamera3DPreset] = useState<Camera3DPreset>(initialSession?.sceneView?.cameraPreset ?? defaultCameraPreset);
  const [activeCustomCameraId, setActiveCustomCameraId] = useState<string | null>(() => {
    const savedId = initialSession?.sceneView?.customCameraId;
    if (savedId && settingsAtStart.customCameraViews.some((view) => view.id === savedId)) {
      return savedId;
    }
    return learnMatchedCustom?.id ?? null;
  });
  const is3DViewRef = useRef(is3DView);
  useEffect(() => { is3DViewRef.current = is3DView; }, [is3DView]);
  const camera3DPresetRef = useRef<Camera3DPreset>(camera3DPreset);
  useEffect(() => { camera3DPresetRef.current = camera3DPreset; }, [camera3DPreset]);
  const activeCustomCameraIdRef = useRef<string | null>(activeCustomCameraId);
  useEffect(() => { activeCustomCameraIdRef.current = activeCustomCameraId; }, [activeCustomCameraId]);
  const autoFitActiveKeysRef = useRef<boolean>(settingsAtStart.autoFitActiveKeys);
  useEffect(() => { autoFitActiveKeysRef.current = settings.autoFitActiveKeys; }, [settings.autoFitActiveKeys]);
  const initialCustomCameraViewRef = useRef<Camera3DViewState | null>(
    (() => {
      const savedId = initialSession?.sceneView?.customCameraId;
      if (savedId) {
        const matched = settingsAtStart.customCameraViews.find((view) => view.id === savedId);
        if (matched) return matched.view;
      }
      return initialSession?.sceneView?.customCamera ?? learnMatchedCustom?.view ?? null;
    })(),
  );

  const [chordsEnabled, setChordsEnabled] = useState(false);
  const [staffEnabled, setStaffEnabled] = useState(false);
  const [staffQuantization, setStaffQuantization] = useState<StaffQuantizationMode>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffQuantization,
  );
  const [staffTimeSigOverrideState, setStaffTimeSigOverrideState] = useState<{
    projectId: string;
    value: StaffTimeSignatureOverride;
  }>({ projectId: analysis.projectId, value: "auto" });
  const staffTimeSignatureOverride: StaffTimeSignatureOverride =
    staffTimeSigOverrideState.projectId === analysis.projectId
      ? staffTimeSigOverrideState.value
      : "auto";
  const handleStaffTimeSignatureChange = useCallback(
    (value: StaffTimeSignatureOverride) => {
      setStaffTimeSigOverrideState({ projectId: analysis.projectId, value });
    },
    [analysis.projectId],
  );
  const [staffShowNoteNames, setStaffShowNoteNames] = useState(false);
  const [staffHarmony, setStaffHarmony] = useState(false);
  const [staffKeyboardFocus, setStaffKeyboardFocus] = useState(true);
  const keyboardFocusActiveRef = useRef(false);
  const [staffEditingRequested, setStaffEditingRequested] = useState(false);
  const [staffSelectedNoteId, setStaffSelectedNoteId] = useState<string | null>(null);
  const [isPackageExportOpen, setIsPackageExportOpen] = useState(false);
  const handleAuditionError = useCallback(() => {
    onStatusChange({ kind: "warning", message: dict.notation.auditionFailed });
  }, [dict.notation.auditionFailed, onStatusChange]);
  const auditionNote = useNoteAudition(staffEnabled && viewMode !== "editor", handleAuditionError);
  const [staffLayout, setStaffLayout] = useState<StaffLayoutMode>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffLayout,
  );
  const [staffTheme, setStaffTheme] = useState<StaffThemeMode>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffTheme,
  );
  const [staffSplitRatio, setStaffSplitRatio] = useState<number>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffSplitRatio,
  );
  const [staffZoom, setStaffZoom] = useState<StaffZoomSetting>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffZoom,
  );
  const [staffFingeringMode, setStaffFingeringMode] = useState<StaffFingeringMode>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffFingeringMode,
  );
  const [staffShowFallingNotesInSplit, setStaffShowFallingNotesInSplit] = useState<boolean>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffShowFallingNotesInSplit,
  );
  const [scaffoldingPreset, setScaffoldingPreset] = useState<ScaffoldingPresetId | null>(
    DEFAULT_STUDIO_LAYOUT_PREFERENCES.scaffoldingPreset,
  );
  const [handHintActive, setHandHintActive] = useState(false);
  const [studyMaskMode, setStudyMaskMode] = useState<StaffStudyMaskMode>("off");
  const [showGuideNotes, setShowGuideNotes] = useState(false);
  const [showIntervalArcs, setShowIntervalArcs] = useState(false);
  const [isPrePlayBriefOpen, setIsPrePlayBriefOpen] = useState(false);
  const [fsrsCards, setFsrsCards] = useState<FsrsMeasureCard[]>([]);
  const lastRecordedSummaryAtRef = useRef<number | null>(null);
  const micInputRef = useRef<MicrophonePitchInput | null>(null);
  const [micStatus, setMicStatus] = useState<MicInputStatus>("idle");
  const [micLevel, setMicLevel] = useState(0);
  const [micCalibrating, setMicCalibrating] = useState(false);
  const [micActiveEngine, setMicActiveEngine] = useState<MicEngineSetting>(settings.micEngine ?? "dsp");
  const [micEngineLoading, setMicEngineLoading] = useState(false);
  const [micPerfDegraded, setMicPerfDegraded] = useState(false);
  const micLatencyCompRef = useRef<number>(
    resolveEffectiveMicLatencyMs(settings.micEngine ?? "dsp", settings.micLatencyOffsetMs ?? 0),
  );
  useLayoutEffect(() => {
    micLatencyCompRef.current = resolveEffectiveMicLatencyMs(
      micActiveEngine,
      settings.micLatencyOffsetMs ?? 0,
    );
  }, [micActiveEngine, settings.micLatencyOffsetMs]);
  const touchedStaffPrefsRef = useRef<Set<keyof StaffPreferenceFields>>(new Set());

  useEffect(() => {
    let cancelled = false;
    void loadStudioLayoutPreferences()
      .then((loaded) => {
        if (cancelled) return;
        const touched = touchedStaffPrefsRef.current;
        if (!touched.has("staffLayout")) setStaffLayout(loaded.staffLayout);
        if (!touched.has("staffTheme")) setStaffTheme(loaded.staffTheme);
        if (!touched.has("staffSplitRatio")) setStaffSplitRatio(loaded.staffSplitRatio);
        if (!touched.has("staffZoom")) setStaffZoom(loaded.staffZoom);
        if (!touched.has("staffFingeringMode")) setStaffFingeringMode(loaded.staffFingeringMode);
        if (!touched.has("staffQuantization")) setStaffQuantization(loaded.staffQuantization);
        if (!touched.has("staffShowFallingNotesInSplit")) {
          setStaffShowFallingNotesInSplit(loaded.staffShowFallingNotesInSplit);
        }
        if (!touched.has("scaffoldingPreset")) {
          setScaffoldingPreset(loaded.scaffoldingPreset);
        }
      })
      .catch(() => {
        // Keep defaults if persisted layout preferences cannot be read.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateStaffPreference = useCallback((patch: Partial<StaffPreferenceFields>) => {
    if (patch.staffLayout !== undefined) {
      touchedStaffPrefsRef.current.add("staffLayout");
      setStaffLayout(patch.staffLayout);
    }
    if (patch.staffTheme !== undefined) {
      touchedStaffPrefsRef.current.add("staffTheme");
      setStaffTheme(patch.staffTheme);
    }
    if (patch.staffSplitRatio !== undefined) {
      touchedStaffPrefsRef.current.add("staffSplitRatio");
      setStaffSplitRatio(patch.staffSplitRatio);
    }
    if (patch.staffZoom !== undefined) {
      touchedStaffPrefsRef.current.add("staffZoom");
      setStaffZoom(patch.staffZoom);
    }
    if (patch.staffFingeringMode !== undefined) {
      touchedStaffPrefsRef.current.add("staffFingeringMode");
      setStaffFingeringMode(patch.staffFingeringMode);
    }
    if (patch.staffQuantization !== undefined) {
      touchedStaffPrefsRef.current.add("staffQuantization");
      setStaffQuantization(patch.staffQuantization);
    }
    if (patch.staffShowFallingNotesInSplit !== undefined) {
      touchedStaffPrefsRef.current.add("staffShowFallingNotesInSplit");
      setStaffShowFallingNotesInSplit(patch.staffShowFallingNotesInSplit);
    }
    if (patch.scaffoldingPreset !== undefined) {
      touchedStaffPrefsRef.current.add("scaffoldingPreset");
      setScaffoldingPreset(patch.scaffoldingPreset);
    }
    void patchStudioLayoutPreferences(patch).catch(() => {
      // Non-fatal persistence failure; keep local UI state responsive.
    });
  }, []);

  const canToggleHandHint = scaffoldingPreset === "sheet" || scaffoldingPreset === "sight_read";
  const effectiveShowHands = resolveEffectiveShowHands(scaffoldingPreset, handHintActive);
  const effectiveShowHandsRef = useRef(effectiveShowHands);
  useLayoutEffect(() => {
    effectiveShowHandsRef.current = effectiveShowHands;
  }, [effectiveShowHands]);

  const handleScaffoldingPresetChange = useCallback((presetId: ScaffoldingPresetId) => {
    const cfg = SCAFFOLDING_PRESETS[presetId];
    setScaffoldingPreset(presetId);
    setStaffShowNoteNames(cfg.showNoteNames);
    setStaffKeyboardFocus(cfg.preferKeyboardFocus);
    setHandHintActive(false);
    updateStaffPreference({
      scaffoldingPreset: presetId,
      staffLayout: cfg.staffLayout,
      staffShowFallingNotesInSplit: cfg.staffShowFallingNotesInSplit,
      staffFingeringMode: cfg.staffFingeringMode,
    });
    if (!staffEnabled) {
      setStaffEnabled(true);
    }
  }, [staffEnabled, updateStaffPreference]);

  const playAlongStepIndex = playAlongStep?.index ?? null;
  useEffect(() => {
    if (
      scaffoldingPreset !== "sheet" ||
      viewMode !== "play_along" ||
      practiceMode !== "wait" ||
      playAlongState !== "waiting" ||
      libraryOpen ||
      playAlongStepIndex === null
    ) {
      return;
    }
    const timer = window.setTimeout(() => setHandHintActive(true), SHEET_HAND_HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [scaffoldingPreset, viewMode, practiceMode, playAlongState, playAlongStepIndex, libraryOpen]);

  useEffect(() => {
    if (suspended || !canToggleHandHint) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        libraryOpenRef.current ||
        viewModeRef.current === "play_along" ||
        e.defaultPrevented ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      ) {
        return;
      }
      if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        setHandHintActive((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [canToggleHandHint, suspended]);

  useEffect(() => {
    let live = true;
    void loadFsrsCards(analysis.projectId)
      .then((cards) => {
        if (live) setFsrsCards(cards);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [analysis.projectId]);

  const stopMicInput = useCallback(() => {
    micInputRef.current?.dispose();
    micInputRef.current = null;
    setMicStatus("idle");
    setMicLevel(0);
    setMicCalibrating(false);
    setMicEngineLoading(false);
    setMicPerfDegraded(false);
  }, []);

  useEffect(() => {
    if (!suspended) return;
    playIntentRef.current = false;
    bufferingPausedRef.current = false;
    transportRef.current?.pause();
    playAlongEngineRef.current?.stop();
    realtimeEngineRef.current?.stop();
    micInputRef.current?.dispose();
    micInputRef.current = null;
    sceneRef.current?.clearLivePhysicalPitches();
  }, [suspended]);

  const handleCalibrateMicNoise = useCallback(() => {
    if (!micInputRef.current || micStatus !== "listening") return;
    setMicCalibrating(true);
    micInputRef.current.startNoiseCalibration(1.5);
  }, [micStatus]);

  const handleToggleMicEngine = useCallback(() => {
    const next: MicEngineSetting = micActiveEngine === "ai" ? "dsp" : "ai";
    setMicPerfDegraded(false);
    void updateSettingsPersisted({ micEngine: next }).catch((error) => {
      console.warn("[mic] Failed to persist micEngine setting:", error);
    });
    if (micInputRef.current) {
      void micInputRef.current.setEngine(next);
    } else {
      setMicActiveEngine(next);
    }
  }, [micActiveEngine]);

  const handleToggleMic = useCallback(() => {
    if (suspendedRef.current) return;
    if (micInputRef.current && (micStatus === "listening" || micStatus === "requesting")) {
      stopMicInput();
      return;
    }
    if (micInputRef.current) {
      micInputRef.current.dispose();
      micInputRef.current = null;
    }
    const desiredEngine: MicEngineSetting = settings.micEngine ?? "dsp";
    const mic = new MicrophonePitchInput({
      mode: "polyphonic",
      engine: desiredEngine,
      sensitivity: settings.micSensitivity ?? "balanced",
      tuningA4Hz: settings.micTuningA4Hz ?? 440,
      onStatusChange: (status) => {
        setMicStatus(status);
        if (status !== "listening") {
          setMicLevel(0);
          setMicCalibrating(false);
          setMicEngineLoading(false);
          setMicPerfDegraded(false);
        }
      },
      onEngineChange: (engine, loading) => {
        setMicActiveEngine(engine);
        setMicEngineLoading(loading);
        if (engine === "dsp") {
          setMicPerfDegraded(false);
        }
      },
      onPolyphonicTelemetry: (telemetry) => {
        setMicLevel(Math.min(1, telemetry.rms * 6.5));
        setMicCalibrating(telemetry.isCalibrating);
        if (telemetry.activeEngine) {
          setMicActiveEngine(telemetry.activeEngine);
        }
        setMicPerfDegraded(Boolean(telemetry.performanceDegraded));
      },
      onCalibrationComplete: () => {
        setMicCalibrating(false);
      },
      onNoteOn: (pitch, velocity) => {
        if (suspendedRef.current || libraryOpenRef.current || viewModeRef.current !== "play_along") return;
        sceneRef.current?.setLivePhysicalPitch(pitch, true);
        playPracticeInput(pitch, true, velocity, {
          silentPlayback: true,
          latencyCompensationMs: micLatencyCompRef.current,
        });
      },
      onNoteOff: (pitch) => {
        sceneRef.current?.setLivePhysicalPitch(pitch, false);
        if (viewModeRef.current === "play_along") {
          playPracticeInput(pitch, false);
        }
      },
    });
    const currentStep = playAlongStepRef.current;
    if (practiceModeRef.current === "wait" && currentStep) {
      mic.setScoreContext({
        expectedPitches: Array.from(currentStep.activePitches),
        sustainedPitches: Array.from(currentStep.sustainedPitches),
      });
    }
    micInputRef.current = mic;
    void mic.start();
  }, [
    micStatus,
    playPracticeInput,
    settings.micEngine,
    settings.micSensitivity,
    settings.micTuningA4Hz,
    stopMicInput,
  ]);

  useEffect(() => {
    const desiredEngine: MicEngineSetting = settings.micEngine ?? "dsp";
    if (micInputRef.current) {
      void micInputRef.current.setEngine(desiredEngine);
    } else {
      setMicActiveEngine(desiredEngine);
    }
  }, [settings.micEngine]);

  useEffect(() => {
    micInputRef.current?.setCalibration({
      sensitivity: settings.micSensitivity ?? "balanced",
      tuningA4Hz: settings.micTuningA4Hz ?? 440,
    });
  }, [settings.micSensitivity, settings.micTuningA4Hz]);

  useEffect(() => {
    if (practiceMode !== "wait") return;
    const mic = micInputRef.current;
    if (!mic) return;
    mic.setScoreContext(
      playAlongStep
        ? {
            expectedPitches: Array.from(playAlongStep.activePitches),
            sustainedPitches: Array.from(playAlongStep.sustainedPitches),
          }
        : null,
    );
  }, [playAlongStep, practiceMode, micStatus]);

  const canUseMic = viewMode === "play_along" && !libraryOpen;
  useEffect(() => {
    if (!canUseMic) return;
    return () => {
      micInputRef.current?.dispose();
      micInputRef.current = null;
    };
  }, [canUseMic]);
  const visibleMicStatus: MicInputStatus = canUseMic ? micStatus : "idle";

  const effectiveShowFallingNotes = !(
    staffEnabled &&
    viewMode !== "editor" &&
    staffLayout === "split" &&
    !staffShowFallingNotesInSplit
  );
  const effectiveShowFallingNotesRef = useRef(effectiveShowFallingNotes);
  useLayoutEffect(() => {
    effectiveShowFallingNotesRef.current = effectiveShowFallingNotes;
  }, [effectiveShowFallingNotes]);

  const [staffWrongNote, setStaffWrongNote] = useState<StaffWrongNoteEvent | null>(null);
  const wrongNoteSeqRef = useRef(0);
  const wrongNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrongPitchTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const clearStaffWrongNote = useCallback(() => {
    if (wrongNoteTimerRef.current !== null) {
      clearTimeout(wrongNoteTimerRef.current);
      wrongNoteTimerRef.current = null;
    }
    for (const timer of wrongPitchTimersRef.current.values()) {
      clearTimeout(timer);
    }
    wrongPitchTimersRef.current.clear();
    setStaffWrongNote(null);
  }, []);
  useEffect(() => () => {
    if (wrongNoteTimerRef.current !== null) {
      clearTimeout(wrongNoteTimerRef.current);
      wrongNoteTimerRef.current = null;
    }
    for (const timer of wrongPitchTimersRef.current.values()) {
      clearTimeout(timer);
    }
    wrongPitchTimersRef.current.clear();
  }, []);

  const baseDocument = useMemo(
    () => initialSession?.result?.document ?? initialSession?.document ?? result.document ?? null,
    [initialSession, result],
  );

  const document = useMemo(() => {
    const base = baseDocument ?? analysis.document;
    if (!base) return null;
    return materializeEditedDocument({ ...base, revision: draftPlan.inputRevision }, draftPlan);
  }, [baseDocument, analysis.document, draftPlan]);
  const activePlayAlongLoop = useMemo(() => practiceState.loop?.enabled
    ? { startSeconds: practiceState.loop.startSeconds, endSeconds: practiceState.loop.endSeconds }
    : null, [practiceState.loop]);
  const needsReplan = Boolean(
    forceReplan > 0 || !document || draftPlan.inputRevision !== analysis.document?.revision ||
    activeProfile.profileId !== analysis.profile.profileId || activeProfile.revision !== analysis.profile.revision ||
    keyStyle !== appliedKeyStyle || analysis.engineVersion !== engineVersion,
  );
  const transportBlocker = playbackBlocker({ busy, needsReplan, preparingOutput, isPlaying, isBuffering });
  const poseEdit3DActive = is3DView && viewMode !== "editor" && (poseEditScene?.is3DMode() ?? false);
  const poseEditAvailabilityById = useMemo(() => {
    const scene = poseEditScene;
    if (scene && poseEdit3DActive) return scene.getPoseEditAvailabilityForTimepoints(poseEditTimepoints);
    return Object.fromEntries(poseEditTimepoints.map(timepoint => [timepoint.id, {
      available: false,
      leftAvailable: false,
      rightAvailable: false,
      reason: "no-3d-scene" as const,
    }]));
  }, [poseEditScene, poseEditTimepoints, poseEdit3DActive]);
  const poseEditSelectedIndex = poseEditTimepoints.findIndex(point => point.id === poseEditTimepointId);
  const poseEditSelectedTimepoint = poseEditSelectedIndex >= 0 ? poseEditTimepoints[poseEditSelectedIndex]! : null;
  const poseEditModelMatches = settings.handModel === RIGGED_EXPERIMENTAL_HAND_MODEL_ID;
  const poseEditCanEnter = poseEditModelMatches && poseEdit3DActive && viewMode === "performance" && !needsReplan &&
    poseEditTimepoints.some(timepoint => {
      const availability = poseEditAvailabilityById[timepoint.id];
      return Boolean(availability?.leftAvailable && availability.rightAvailable && availability.reason !== "sample-unavailable" && availability.reason !== "no-3d-scene" && availability.reason !== "model-mismatch");
    });
  const poseEditEntryMessage = !poseEditActive && poseEditModelMatches
    ? viewMode !== "performance"
      ? "Switch to Performance view before editing a hand."
      : needsReplan
        ? "Wait for the current calculation to finish before editing a hand."
        : poseEditTimepoints.length > 0 && !poseEditTimepoints.some(timepoint => poseEditAvailabilityById[timepoint.id]?.available)
          ? "No sampled time is available for both loaded hands yet. Confirm both hands are loaded and wait for motion coverage."
          : null
    : null;
  const poseEditSourceHashes = poseEditScene?.getPoseEditSourceHashes() ?? { left: null, right: null };
  const poseEditSourceHashesVerified = [poseEditSourceHashes.left, poseEditSourceHashes.right].every(value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value));
  const poseEditSampleSources: Record<RiggedPoseEditSide, RiggedPoseEditSampleSource | null> = useMemo(() => poseEditSelectedTimepoint && poseEdit3DActive
    ? {
        left: poseEditScene?.getPoseEditSampleSource(poseEditSelectedTimepoint, "left") ?? null,
        right: poseEditScene?.getPoseEditSampleSource(poseEditSelectedTimepoint, "right") ?? null,
      }
    : { left: null, right: null }, [poseEditScene, poseEditSelectedTimepoint, poseEdit3DActive]);
  useEffect(() => {
    onPlaybackReadinessChange?.(result.requestId, transportBlocker);
  }, [onPlaybackReadinessChange, result.requestId, transportBlocker]);

  useEffect(() => { needsReplanRef.current = needsReplan; }, [needsReplan]);
  useEffect(() => { dirtyRef.current = isDirty; }, [isDirty]);
  useEffect(() => { sourceContextRef.current = sourceContext; }, [sourceContext]);
  const activeCustomCamera = useMemo(
    () => (activeCustomCameraId ? settings.customCameraViews.find((view) => view.id === activeCustomCameraId) ?? null : null),
    [activeCustomCameraId, settings.customCameraViews],
  );
  const currentSceneView = useMemo(() => ({
    dimension: (is3DView ? "3d" : "2d") as "2d" | "3d",
    cameraPreset: camera3DPreset,
    ...(activeCustomCamera
      ? { customCameraId: activeCustomCamera.id, customCamera: activeCustomCamera.view }
      : {}),
  }), [is3DView, camera3DPreset, activeCustomCamera]);
  useLayoutEffect(() => {
    latestStateRef.current = {
      analysis,
      draftPlan,
      profile: activeProfile,
      document,
      projectName,
      rawMidiBytes,
      keyStyle,
      sourceContext,
      sourceMusicXml: normalizedSourceMusicXml,
      playbackOverrides,
      viewMode,
      sceneView: currentSceneView,
      practiceState,
    };
  }, [analysis, draftPlan, activeProfile, document, projectName, rawMidiBytes, keyStyle, sourceContext, normalizedSourceMusicXml, playbackOverrides, viewMode, currentSceneView, practiceState]);

  const markModified = useCallback((message = "Unsaved project changes.") => {
    editVersionRef.current += 1;
    dirtyRef.current = true;
    onDirtyChange(true);
    onStatusChange({ kind: "modified", message });
  }, [onDirtyChange, onStatusChange]);

  const handlePlaybackOverridesChange = useCallback((patch: PlaybackOverrides) => {
    const merged = { ...(playbackOverridesRef.current ?? {}), ...patch };
    for (const key of ["hammerVoicing", "continuousPedal"] as const) {
      if (merged[key] === undefined) delete merged[key];
    }
    const next = Object.keys(merged).length ? merged : undefined;
    if (JSON.stringify(next ?? {}) === JSON.stringify(playbackOverridesRef.current ?? {})) return;
    playbackOverridesRef.current = next;
    latestStateRef.current = { ...latestStateRef.current, playbackOverrides: next };
    setPlaybackOverrides(next);
    markModified("Playback overrides changed. Save to keep them with this project.");
  }, [markModified]);

  const updatePracticeState = useCallback((next: PracticeState) => {
    if (next === practiceStateRef.current) return;
    practiceStateRef.current = next;
    latestStateRef.current = { ...latestStateRef.current, practiceState: next };
    setPracticeState(next);
    markModified(dict.practice.unsavedChanges);
  }, [dict.practice.unsavedChanges, markModified]);

  useEffect(() => {
    if (initialPractice.discarded) {
      onStatusChange({ kind: "error", message: dict.practice.invalidSavedState });
    }
  }, [dict.practice.invalidSavedState, initialPractice.discarded, onStatusChange]);

  useEffect(() => {
    if (!document) return;
    const duration = Math.max(0, document.durationSeconds);
    const current = practiceStateRef.current;
    let loop = current.loop;
    let changed = false;
    if (loop && (loop.startSeconds > duration || loop.endSeconds > duration)) {
      const candidate = {
        ...loop,
        startSeconds: Math.min(duration, loop.startSeconds),
        endSeconds: Math.min(duration, loop.endSeconds),
      };
      const parsed = PracticeLoopSchema.safeParse(candidate);
      loop = parsed.success ? parsed.data : null;
      changed = true;
    }
    const bookmarks = current.bookmarks.map((bookmark) => {
      if (bookmark.timeSeconds <= duration) return bookmark;
      changed = true;
      return { ...bookmark, timeSeconds: duration };
    });
    if (changed) updatePracticeState({ ...current, loop, bookmarks });
  }, [document, updatePracticeState]);

  const practiceDuration = document?.durationSeconds ?? analysis.document?.durationSeconds ?? 0;
  const commitPracticeLoop = useCallback((loop: PracticeLoop | null) => {
    updatePracticeState({ ...practiceStateRef.current, loop });
  }, [updatePracticeState]);
  const setPracticeLoopPoint = useCallback((point: "startSeconds" | "endSeconds", requestedTime: number) => {
    if (!Number.isFinite(requestedTime)) {
      onStatusChange({ kind: "error", message: dict.practice.invalidLoopTime });
      return;
    }
    const time = Math.min(practiceDuration, Math.max(0, requestedTime));
    const current = practiceStateRef.current.loop ?? {
      startSeconds: 0,
      endSeconds: practiceDuration,
      enabled: false,
    };
    const candidate = { ...current, [point]: time };
    if (candidate.startSeconds > practiceDuration || candidate.endSeconds > practiceDuration) {
      onStatusChange({ kind: "error", message: dict.practice.loopPointOutsideDuration });
      return;
    }
    const parsed = PracticeLoopSchema.safeParse(candidate);
    if (!parsed.success) {
      const outsideDuration = candidate.startSeconds > practiceDuration || candidate.endSeconds > practiceDuration;
      onStatusChange({
        kind: "error",
        message: outsideDuration ? dict.practice.loopPointOutsideDuration : dict.practice.invalidLoopRange,
      });
      return;
    }
    commitPracticeLoop(parsed.data);
  }, [commitPracticeLoop, dict.practice.invalidLoopRange, dict.practice.invalidLoopTime,
    dict.practice.loopPointOutsideDuration, onStatusChange, practiceDuration]);
  const handleLoopEnabledChange = useCallback((enabled: boolean) => {
    const current = practiceStateRef.current.loop ?? {
      startSeconds: 0,
      endSeconds: practiceDuration,
      enabled: false,
    };
    if (current.startSeconds > practiceDuration || current.endSeconds > practiceDuration) {
      onStatusChange({ kind: "error", message: dict.practice.loopPointOutsideDuration });
      return;
    }
    const parsed = PracticeLoopSchema.safeParse({ ...current, enabled });
    if (!parsed.success) {
      onStatusChange({ kind: "error", message: dict.practice.invalidLoopRange });
      return;
    }
    commitPracticeLoop(parsed.data);
  }, [commitPracticeLoop, dict.practice.invalidLoopRange, dict.practice.loopPointOutsideDuration, onStatusChange, practiceDuration]);

  const handleTransportLoopChange = useCallback((startSeconds: number, endSeconds: number, enabled: boolean) => {
    const clampedStart = Math.max(0, Math.min(practiceDuration, startSeconds));
    const clampedEnd = Math.max(clampedStart, Math.min(practiceDuration, endSeconds));
    const parsed = PracticeLoopSchema.safeParse({
      startSeconds: clampedStart,
      endSeconds: clampedEnd,
      enabled,
    });
    if (!parsed.success) return;
    commitPracticeLoop(parsed.data);
  }, [commitPracticeLoop, practiceDuration]);

  const handleAddBookmark = useCallback((requestedName: string, requestedTime: number) => {
    const current = practiceStateRef.current;
    const name = requestedName.trim().slice(0, 120) || t("practice.defaultBookmarkName", { number: current.bookmarks.length + 1 });
    const timeSeconds = Number.isFinite(requestedTime)
      ? Math.min(practiceDuration, Math.max(0, requestedTime))
      : 0;
    const bookmark = { id: createBookmarkId(current.bookmarks), name, timeSeconds };
    updatePracticeState({ ...current, bookmarks: [...current.bookmarks, bookmark] });
  }, [practiceDuration, t, updatePracticeState]);
  const handleRenameBookmark = useCallback((id: string, requestedName: string) => {
    const name = requestedName.trim().slice(0, 120);
    if (!name) {
      onStatusChange({ kind: "error", message: dict.practice.bookmarkNameRequired });
      return;
    }
    const current = practiceStateRef.current;
    if (!current.bookmarks.some((bookmark) => bookmark.id === id)) return;
    updatePracticeState({
      ...current,
      bookmarks: current.bookmarks.map((bookmark) => bookmark.id === id ? { ...bookmark, name } : bookmark),
    });
  }, [dict.practice.bookmarkNameRequired, onStatusChange, updatePracticeState]);
  const handleDeleteBookmark = useCallback((id: string) => {
    const current = practiceStateRef.current;
    const bookmarks = current.bookmarks.filter((bookmark) => bookmark.id !== id);
    if (bookmarks.length === current.bookmarks.length) return;
    updatePracticeState({ ...current, bookmarks });
  }, [updatePracticeState]);

  const persistPracticeRecovery = useCallback(async (nextPracticeState: PracticeState) => {
    if (!persistSession) return;
    const current = latestStateRef.current;
    if (!current.document || !current.rawMidiBytes) return;
    autosaveService.schedule({
      ...buildRecoverySnapshot({
        projectName: current.projectName,
        updatedAt: Date.now(),
        document: current.document,
        draftFingeringPlan: current.draftPlan,
        result: current.analysis,
        rawMidiBytes: current.rawMidiBytes,
        profile: current.profile,
        plansState: needsReplanRef.current ? "recompute-required" : "valid",
        keyStyle: current.keyStyle,
        sourceContext: current.sourceContext,
        viewMode: current.viewMode,
        sceneView: current.sceneView,
        practiceState: nextPracticeState,
        playbackOverrides: current.playbackOverrides,
      }),
      ...(current.sourceMusicXml ? { sourceMusicXml: current.sourceMusicXml } : {}),
    });
    await autosaveService.flush({ throwOnError: true });
  }, [autosaveService, persistSession]);

  const handlePlanChange = useCallback((plan: FingeringPlan) => {
    setDraftPlan(plan);
    markModified("Fingering changes are not saved yet.");
  }, [markModified]);

  const handleKeyStyleChange = useCallback((style: M1KeyStyle) => {
    if (style === keyStyle) return;
    setKeyStyle(style);
    setSourceContext(current => ({ ...current, keyStyle: style }));
    sourceContextRef.current = { ...sourceContextRef.current, keyStyle: style };
    setDraftPlan(plan => ({ ...plan, inputRevision: plan.inputRevision + 1 }));
    setRebuildMessage("Scheduling updated performance…");
    markModified("Keyboard geometry changed. Recalculate and save the project.");
    void updateSettingsPersisted({ keyStyle: style }).catch(error => {
      onStatusChange({ kind: "error", message: `Keyboard geometry preference was not saved: ${errorMessage(error)}` });
    });
  }, [keyStyle, markModified, onStatusChange]);

  const persistedPlayback = useRef(settingsAtStart);
  const handleSettingsChanged = useCallback((next: AppSettings) => {
    // A committed older slider value must not overwrite a newer local preview.
    if (stageDraftRef.current) next = { ...next, stageAppearance: stageDraftRef.current };
    if (poseEditActive && next.handModel !== RIGGED_EXPERIMENTAL_HAND_MODEL_ID) {
      saveCurrentPoseEditDraft();
      void sceneRef.current?.setPoseEditMode(false);
      sceneRef.current?.setPoseEditSelectionListener(undefined);
      sceneRef.current?.setPoseEditChangeListener(undefined);
      poseEditSessionRef.current = null;
      setPoseEditActive(false);
      setPoseEditUndoAvailable(false);
      setPoseEditStatus("The hand model changed. The unsaved pose was kept as an in-memory draft.");
    }
    setSettings(next);
    const previous = persistedPlayback.current;
    persistedPlayback.current = next;
    if (previous.playbackSpeed !== next.playbackSpeed) {
      setSpeed(next.playbackSpeed);
      transportRef.current?.setSpeed(next.playbackSpeed);
    }
    if (previous.masterVolume !== next.masterVolume) {
      setVolume(next.masterVolume);
      transportRef.current?.setVolume(next.masterVolume);
    }
    sceneRef.current?.setDisplaySettings({
      showFingerLabels: next.showFingerLabels,
      showNoteNames: next.showNoteNames,
      showFallingNotes: effectiveShowFallingNotesRef.current,
      showHands: effectiveShowHandsRef.current,
      skinStyle: next.skinStyle,
      showHandShadow: next.showHandShadow,
      renderCapFps: next.renderCapFps,
      stageAppearance: next.stageAppearance,
      handModel: next.handModel,
      testingHandMaterial: next.testingHandMaterial,
      testingThumbStrength: next.testingThumbStrength,
      testingKeyContact: next.testingKeyContact,
      testingShowBindAlignment: next.testingShowBindAlignment,
    });
    if (previous.leadInSeconds !== next.leadInSeconds) {
      sceneRef.current?.setLeadInDurationSeconds(Math.abs(next.leadInSeconds));
      transportRef.current?.setLeadInSeconds(Math.abs(next.leadInSeconds));
    }
    if (next.keyStyle !== sourceContextRef.current.keyStyle) handleKeyStyleChange(next.keyStyle);
    if (next.calculationEngine !== calculationEngineRef.current) {
      calculationEngineRef.current = next.calculationEngine;
      setRebuildMessage(`Switching to ${next.calculationEngine === "typescript" ? "TypeScript (Native)" : "Python (Pyodide)"} calculation engine…`);
      setWorkerEpoch(value => value + 1);
      setForceReplan(value => value + 1);
    }
  }, [handleKeyStyleChange, poseEditActive, saveCurrentPoseEditDraft]);

  const handleStageAppearanceChange = useCallback((value: StageAppearance) => {
    const next = normalizeStageAppearance(value);
    stageDraftRef.current = next;
    setSettings(previous => ({ ...previous, stageAppearance: next }));
    if (stageSaveTimerRef.current) clearTimeout(stageSaveTimerRef.current);
    stageSaveTimerRef.current = setTimeout(() => {
      stageSaveTimerRef.current = null;
      void updateSettingsPersisted({ stageAppearance: next }).then(() => {
        if (stageDraftRef.current === next) stageDraftRef.current = null;
      }).catch(error => {
        if (stageDraftRef.current === next) stageDraftRef.current = null;
        onStatusChange({ kind: "error", message: `Stage preference was not saved: ${errorMessage(error)}` });
      });
    }, 160);
  }, [onStatusChange]);

  useEffect(() => () => {
    if (stageSaveTimerRef.current) clearTimeout(stageSaveTimerRef.current);
    const pending = stageDraftRef.current;
    if (pending && stageSaveTimerRef.current) {
      void updateSettingsPersisted({ stageAppearance: pending }).catch(error => {
        console.warn("Stage preference could not be saved while closing the player", error);
      });
    }
  }, []);

  const handleProfileChanged = useCallback((profile: PianistProfile) => {
    const latest = latestStateRef.current;
    const current = latest.profile;
    if (current.profileId === profile.profileId && current.revision === profile.revision) return;
    // Store events may repeat before React commits the previous update.
    latestStateRef.current = { ...latest, profile };
    setActiveProfile(profile);
    onProfileStateChange?.(profile);
    setDraftPlan(plan => ({
      ...plan,
      inputRevision: plan.inputRevision + 1,
      profileId: profile.profileId,
      profileRevision: profile.revision,
      engineVersion,
    }));
    setRebuildMessage("Scheduling updated performance…");
    markModified("Pianist profile changed. Recalculate and save the project.");
  }, [engineVersion, markModified, onProfileStateChange]);

  const onSceneBridgeChange = useCallback((bridge: FingeringEditorSceneBridge | null) => {
    editorBridgeRef.current = bridge;
    setEditorBridge(bridge);
  }, []);

  useEffect(() => subscribeSettings(handleSettingsChanged), [handleSettingsChanged]);
  useEffect(() => subscribeProfileEvents((event) => {
    const profile = profileFromStoreEvent(event, latestStateRef.current.profile);
    if (profile) handleProfileChanged(profile);
  }), [handleProfileChanged]);

  useEffect(() => {
    const hasPreparedContext = workerEpoch === 0 && Boolean(analysisWorker);
    const worker = hasPreparedContext ? analysisWorker! : createM1AnalysisWorker(settings.calculationEngine);
    workerRef.current = worker;
    workerReadyRef.current = hasPreparedContext;
    workerIdentityRef.current = hasPreparedContext ? {projectId:result.projectId, revision:result.revision, engineVersion:result.engineVersion} : null;
    const motionStream = new MotionStreamController({
      worker,
      identity: { projectId: result.projectId, revision: result.revision, engineVersion: result.engineVersion },
      onResult: (message, flight) => {
        if (needsReplanRef.current || flight.seekEpoch !== seekEpochRef.current) return false;
        const buffer = motionBufferRef.current;
        if (!buffer) return false;
        const transport = transportRef.current;
        const isPlayAlong = viewModeRef.current === "play_along";
        const curTime = Math.max(0, isPlayAlong ? playAlongTimeRef.current : (transport?.getVisualTime() ?? 0));
        const duration = latestStateRef.current.analysis.document?.durationSeconds ?? 0;
        buffer.addSampleMotionResult(message, curTime);
        const poseScene = sceneRef.current;
        if (poseScene) setPoseEditTimepoints(poseScene.getPoseEditTimepoints(-Math.abs(settingsAtStart.leadInSeconds)));
        motionRoundTripMsRef.current = Math.max(motionRoundTripMsRef.current * 0.85, Date.now() - flight.startedAt);
        const playbackWindow = motionPlaybackWindow(
          curTime,
          duration,
          isPlayAlong ? 1 : (transport?.getSpeed() ?? 1),
          motionRoundTripMsRef.current,
        );
        if (isPlayAlong) {
          sceneRef.current?.update(playAlongTimeRef.current);
        } else if (bufferingPausedRef.current && playIntentRef.current &&
            buffer.hasCoverage(playbackWindow.start, playbackWindow.resumeEnd)) {
          recordDiagnostic("motion.ready", { projectId: message.projectId, revision: message.revision,
            timeSeconds: curTime, resumeEnd: playbackWindow.resumeEnd, roundTripMs: motionRoundTripMsRef.current });
          bufferingPausedRef.current = false;
          setIsBuffering(false);
          onStatusChangeRef.current({ kind: dirtyRef.current ? "modified" : "saved", message: "Animation is ready." });
          void transport?.play().catch(error => {
            playIntentRef.current = false;
            onStatusChangeRef.current({ kind: "error", message: `Playback failed: ${errorMessage(error)}` });
          });
        }
        wakeRenderLoopRef.current?.();
        return !buffer.hasCoverage(curTime, Math.min(duration, flight.demandEndTimeSeconds));
      },
      onError: (error, _flight, retryable) => {
        if (retryable && error.code === "WORKER_BUSY") {
          onStatusChangeRef.current({ kind: "calculating", message: "Animation Worker is busy; preparing the next window…" });
          return;
        }
        motionErrorRef.current = errorMessage(error);
        bufferingPausedRef.current = false;
        playIntentRef.current = false;
        setIsBuffering(false);
        transportRef.current?.pause();
        onStatusChangeRef.current({ kind: "error", message: "Animation calculation failed. Your project is retained.", details: errorMessage(error) });
      },
    });
    motionStreamRef.current = motionStream;
    const onError = (event: ErrorEvent) => {
      if (workerRef.current !== worker) return;
      workerReadyRef.current = false;
      workerIdentityRef.current = null;
      setRebuildMessage(`Calculation Worker stopped: ${event.message || "unknown error"}. Rebuilding the source context…`);
      setWorkerEpoch(value => value + 1);
      setForceReplan(value => value + 1);
    };
    worker.addEventListener("error", onError);
    return () => {
      motionStream.dispose();
      if (motionStreamRef.current === motionStream) motionStreamRef.current = null;
      worker.removeEventListener("error", onError);
      if (workerRef.current === worker) workerRef.current = null;
      // StrictMode immediately replays setup with the leased Worker. Release
      // only if the next setup did not reacquire this exact live context.
      queueMicrotask(() => {
        if (workerRef.current !== worker) worker.terminate();
      });
    };
    // The prepared source identity is immutable for this keyed player session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerEpoch, analysisWorker]);

  useEffect(() => {
    let live = true;
    const audioContext = getAudioContext();
    const hall = new HallMix(audioContext, getMasterGain());
    hallRef.current = hall;
    const transport = new Transport({
      leadInSeconds: Math.abs(settings.leadInSeconds),
      pianoDestination: hall.piano,
      backingDestination: hall.backing,
      resetRoom: () => hall.reset(),
    });
    transportRef.current = transport;
    transport.loadPlan(withPedalDepth(result.performancePlan!, result.document!), result.document!.durationSeconds);
    transport.loadAccompanimentPlan(accompanimentPlan);
    transport.setAccompanimentEnabled(accompanimentEnabled);
    transport.setAccompanimentVolume(accompanimentVolume);
    transport.setSpeed(speed);
    transport.setVolume(volume);
    transport.getSampler().setTimbre(settings.soundTimbre);
    const unsubscribe = transport.subscribeState(state => setIsPlaying(state === "playing"));
    let wasPreparingSamples = false;
    const unsubscribePreparation = transport.subscribePreparingOutput(preparing => {
      setPreparingSamples(preparing);
      if (preparing) onStatusChangeRef.current({ kind: "loading", message: "Preparing SoundFont samples…" });
      else if (wasPreparingSamples) onStatusChangeRef.current({
        kind: dirtyRef.current ? "modified" : "idle", message: "SoundFont preparation finished.",
      });
      wasPreparingSamples = preparing;
    });
    const unsubscribeEnded = transport.subscribeEnded(() => {
      playIntentRef.current = false;
      bufferingPausedRef.current = false;
      setIsBuffering(false);
    });
    const unsubscribeOutputError = transport.subscribeOutputError(error => {
      setPlaybackError(errorMessage(error));
      playIntentRef.current = false;
      bufferingPausedRef.current = false;
      setIsBuffering(false);
      onStatusChangeRef.current({ kind: "error", message: "Audio playback stopped. Check the audio output or recording before retrying.", details: errorMessage(error) });
    });
    const target = containerRef.current;
    if (target) {
      void PianoScene.create({
        target,
        song: sceneDocument(result.document!, result.fingeringPlan!),
        motionPlan: result.motionPlan,
        performancePlan: result.performancePlan,
        leadInDurationSeconds: Math.abs(settings.leadInSeconds),
        keyStyle,
        pixelsPerSecond: 180,
        displaySettings: {
          showFingerLabels: settings.showFingerLabels,
          showNoteNames: settings.showNoteNames,
          showFallingNotes: effectiveShowFallingNotesRef.current,
          showHands: effectiveShowHandsRef.current,
          skinStyle: settings.skinStyle,
          showHandShadow: settings.showHandShadow,
          renderCapFps: settings.renderCapFps,
          stageAppearance: settings.stageAppearance,
          handModel: settings.handModel,
          testingHandMaterial: settings.testingHandMaterial,
          testingThumbStrength: settings.testingThumbStrength,
          testingKeyContact: settings.testingKeyContact,
          testingShowBindAlignment: settings.testingShowBindAlignment,
        },
        onContextLost: (error) => {
          if (live) onStatusChangeRef.current({
            kind: "error",
            message: "Graphics context was lost. Reload the page if the workspace does not recover.",
            details: errorMessage(error),
          });
        },
        onContextRestored: () => {
          if (live) onStatusChangeRef.current({ kind: "warning", message: "Graphics context restored." });
        },
      }).then(scene => {
        if (!live) { scene.destroy(); return; }
        scene.setLessonHand(lessonHand ?? "both");
        sceneRef.current = scene;
        setPoseEditScene(scene);
        const motionBuffer = createPlaybackMotionBuffer(result);
        motionBufferRef.current = motionBuffer;
        scene.setMotionBuffer(motionBuffer);
        scene.setPerformancePlan(result.performancePlan!, sceneDocument(result.document!, result.fingeringPlan!));
        scene.setMotionPlan(result.motionPlan);
        scene.setDisplaySettings({
          showFingerLabels: settings.showFingerLabels,
          showNoteNames: settings.showNoteNames,
          showFallingNotes: effectiveShowFallingNotesRef.current,
          showHands: effectiveShowHandsRef.current,
          skinStyle: settings.skinStyle,
          showHandShadow: settings.showHandShadow,
          renderCapFps: settings.renderCapFps,
          handModel: settings.handModel,
          testingHandMaterial: settings.testingHandMaterial,
          testingThumbStrength: settings.testingThumbStrength,
          testingKeyContact: settings.testingKeyContact,
          testingShowBindAlignment: settings.testingShowBindAlignment,
        });
        scene.setPianoKeyListeners(
          (pitch) => {
            if (libraryOpenRef.current || suspendedRef.current) return;
            sceneRef.current?.setLivePhysicalPitch(pitch, true);
            if (viewModeRef.current === "play_along") {
              playPracticeInput(pitch, true);
            } else {
              try {
                transportRef.current?.getOutput()?.noteOn(`mouse-${pitch}`, pitch, 90, 0);
              } catch {
                // ignore
              }
            }
          },
          (pitch) => {
            if (libraryOpenRef.current || suspendedRef.current) return;
            sceneRef.current?.setLivePhysicalPitch(pitch, false);
            if (viewModeRef.current === "play_along") {
              playPracticeInput(pitch, false);
            } else {
              try {
                transportRef.current?.getOutput()?.noteOff(`mouse-${pitch}`, pitch, 0);
              } catch {
                // ignore
              }
            }
          }
        );
        if (viewModeRef.current === "play_along" && practiceModeRef.current === "wait" && playAlongEngineRef.current) {
          const step = playAlongEngineRef.current.getCurrentStep();
          const completed = playAlongEngineRef.current.getCompletedPitchesInStep();
          const held = playAlongEngineRef.current.getHeldUserPitches();
          const targetMap = new Map<number, KeyPressInfo>();
          if (step) {
            for (const n of step.notes) {
              if (step.activePitches.has(n.pitch) && (!completed.has(n.pitch) || held.has(n.pitch))) {
                targetMap.set(n.pitch, { hand: n.hand, finger: n.finger });
              }
            }
          }
          scene.setPlayAlongState(targetMap, wrongPitchesRef.current.size > 0 ? new Set(wrongPitchesRef.current) : null);
          scene.update(playAlongTimeRef.current);
        } else {
          scene.update(transport.getVisualTime());
        }
        scene.setAutoFitActiveKeys(autoFitActiveKeysRef.current);
        if (initialCustomCameraViewRef.current) {
          scene.setCustomCamera3DView(initialCustomCameraViewRef.current);
        } else {
          scene.setCamera3DPreset(camera3DPresetRef.current);
        }
        scene.setKeyboardFocus(keyboardFocusActiveRef.current);
        try {
          scene.set3DMode(is3DViewRef.current && viewModeRef.current !== "editor");
        } catch (error) {
          is3DViewRef.current = false;
          setIs3DView(false);
          onStatusChange({ kind: "error", message: `3D is unavailable; the 2D workspace remains active. ${errorMessage(error)}` });
        }
        setSceneRevision(value => value + 1);
      }).catch(error => {
        if (live) onStatusChange({ kind: "error", message: `Piano scene could not be initialized: ${errorMessage(error)}` });
      });
    }
    return () => {
      live = false;
      unsubscribe();
      unsubscribePreparation();
      unsubscribeEnded();
      unsubscribeOutputError();
      recordingGenerationRef.current += 1;
      syncedAudioRef.current?.dispose();
      syncedAudioRef.current = null;
      webMidiManagerRef.current = null;
      transport.dispose();
      hall.dispose();
      hallRef.current = null;
      transportRef.current = null;
      sceneRef.current?.destroy();
      sceneRef.current = null;
      motionBufferRef.current = null;
    };
    // The Player owns one source. App keys it only after a candidate is fully prepared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    transportRef.current?.setHammerVoicing(resolvedHammerVoicing);
    transportRef.current?.setContinuousPedal(resolvedContinuousPedal);
  }, [resolvedHammerVoicing, resolvedContinuousPedal]);

  useEffect(() => {
    const transport = transportRef.current;
    if (!transport) return;
    // Source-scoped plan replacement also clears notes from the previous file.
    transport.loadAccompanimentPlan(accompanimentPlan);
    setSoundfontFallbackPrograms(transport.getAccompanimentFallbackPrograms());
    setSoundfontBuiltinPrograms(transport.getAccompanimentBuiltinFallbackPrograms());

    if (transport.getOutputId() !== "soundfont" && transport.getOutputId() !== "lune") return;
    const preparation = new AbortController();
    void transport.prepareActiveAccompanimentBackend(preparation.signal).then(() => {
      if (!preparation.signal.aborted && transportRef.current === transport) {
        setSoundfontFallbackPrograms(transport.getAccompanimentFallbackPrograms());
        setSoundfontBuiltinPrograms(transport.getAccompanimentBuiltinFallbackPrograms());
      }
    }).catch(() => {
      // The active output remains in place; cancellation or preparation errors
      // are surfaced by transport playback readiness and output status.
    });
    return () => preparation.abort();
  }, [accompanimentPlan]);

  useEffect(() => {
    transportRef.current?.setAccompanimentEnabled(accompanimentEnabled);
  }, [accompanimentEnabled]);

  useEffect(() => {
    transportRef.current?.setAccompanimentVolume(accompanimentVolume);
  }, [accompanimentVolume]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setPerformancePlan(analysis.performancePlan ?? null, document ? sceneDocument(document, analysis.fingeringPlan!) : undefined);
    scene.setMotionPlan(analysis.motionPlan ?? null);
    scene.setKeyStyle(keyStyle);
    const buffer = createPlaybackMotionBuffer(analysis);
    motionBufferRef.current = buffer;
    scene.setMotionBuffer(buffer);
    motionStreamRef.current?.reset({ projectId: analysis.projectId, revision: analysis.revision, engineVersion: analysis.engineVersion }, seekEpochRef.current);
    motionErrorRef.current = null;
  }, [analysis, document, keyStyle, sceneRevision]);

  useEffect(() => {
    const transport = transportRef.current;
    if (!transport) return;
    try {
      transport.setLoop(activePlayAlongLoop);
    } catch (error) {
      onStatusChange({ kind: "error", message: `${dict.practice.title}: ${errorMessage(error)}` });
    }
  }, [activePlayAlongLoop, dict.practice.title, onStatusChange]);

  useEffect(() => {
    transportRef.current?.setAudioSync(settings.audioSync, settings.webMidiDeviceId);
  }, [settings.audioSync, settings.webMidiDeviceId]);

  useEffect(() => {
    sceneRef.current?.setDisplaySettings({
      showFingerLabels: settings.showFingerLabels,
      showNoteNames: settings.showNoteNames,
      showFallingNotes: effectiveShowFallingNotesRef.current,
      showHands: effectiveShowHandsRef.current,
      skinStyle: settings.skinStyle,
      showHandShadow: settings.showHandShadow,
      renderCapFps: settings.renderCapFps,
      stageAppearance: settings.stageAppearance,
      handModel: settings.handModel,
          testingHandMaterial: settings.testingHandMaterial,
          testingThumbStrength: settings.testingThumbStrength,
          testingKeyContact: settings.testingKeyContact,
          testingShowBindAlignment: settings.testingShowBindAlignment,
    });
    transportRef.current?.setLeadInSeconds(Math.abs(settings.leadInSeconds));
    sceneRef.current?.setLeadInDurationSeconds(Math.abs(settings.leadInSeconds));
    refreshPoseEditTimepoints();
  }, [settings, refreshPoseEditTimepoints]);

  useEffect(() => {
    sceneRef.current?.setDisplaySettings({ showFallingNotes: effectiveShowFallingNotes });
  }, [effectiveShowFallingNotes, sceneRevision]);

  useEffect(() => {
    sceneRef.current?.setDisplaySettings({ showHands: effectiveShowHands });
  }, [effectiveShowHands, sceneRevision]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      sceneRef.current?.resize();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [staffEnabled, staffLayout, staffSplitRatio]);

  const { hallEnabled, pianoHall, backingHall } = settings;
  useEffect(() => {
    const controller = new AbortController();
    void hallRef.current?.configure({ hallEnabled, pianoHall, backingHall }, controller.signal).catch(error => {
      if (!controller.signal.aborted) {
        onStatusChange({ kind: "error", message: `Concert Hall unavailable. Playing dry. Toggle Hall to retry. ${errorMessage(error)}` });
      }
    });
    return () => controller.abort();
  }, [hallEnabled, pianoHall, backingHall, onStatusChange]);

  useEffect(() => {
    if (settings.soundOutput !== "webmidi") return;
    const manager = getSharedWebMidiOutputManager();
    const signature = () => {
      const state = manager.getStatus();
      return JSON.stringify([state.permission, state.activeDeviceId, state.devices.map(device => [device.id, device.state])]);
    };
    let previous = signature();
    return manager.subscribe(() => {
      const next = signature();
      if (next !== previous) { previous = next; setOutputEpoch(value => value + 1); }
    });
  }, [settings.soundOutput]);

  useEffect(() => {
    const transport = transportRef.current;
    if (!transport) return;

    let live = true;
    const outputPreparation = new AbortController();
    const hall = hallRef.current;
    if (!hall) return;
    const piano = hall.piano;
    const backingDestination = hall.backing;
    let retrySubscription: (() => void) | undefined;

    async function syncOutputEngine() {
      const activeTransport = transportRef.current;
      if (!activeTransport) return;
      setPreparingOutput(true);
      const leavingLune = activeTransport.getOutputId() === "lune";

      try {
      if (settings.soundOutput === "lune") {
        const signal = outputPreparation.signal;
        let candidate: LunePerformanceOutput | undefined;
        let backing: SoundFontAccompanimentSampler | undefined;
        try {
          const bank = await loadLuneBank(settings.luneQuality, signal);
          if (!live) return;
          const audioContext = getAudioContext();
          candidate = new LunePerformanceOutput(bank, { audioContext, destinationNode: piano });
          if (accompanimentPlan.notes.length) {
            const { soundFont } = await loadParsedBuiltinSoundFont(signal);
            if (!live) return;
            backing = new SoundFontAccompanimentSampler({ soundFont, audioContext, destinationNode: backingDestination });
            await activeTransport.prepareAccompanimentBackend(backing, signal);
          }
          if (!live || activeTransport !== transportRef.current) return;
          activeTransport.setOutput(candidate, backing);
          candidate = undefined;
          backing = undefined;
          setActiveLuneQuality(bank.quality);
          setActiveOutputId("lune");
          setActiveSoundfontAssetId(null);
          setActiveSoundfontAssetBlob(null);
          setSoundfontFallbackPrograms(activeTransport.getAccompanimentFallbackPrograms());
          setSoundfontBuiltinPrograms([]);
          setSoundfontBuiltinFailure(null);
        } catch (error) {
          if (!live) return;
          onStatusChange({ kind: "error", message: `Lune II was not activated. ${errorMessage(error)}` });
          retrySubscription = subscribeLune(() => {
            const status = getLuneStatus();
            if (live && status.status === "ready" && status.requestedQuality === settings.luneQuality) {
              setOutputEpoch(value => value + 1);
            }
          });
        } finally {
          candidate?.dispose();
          backing?.dispose();
        }
      } else if (settings.soundOutput === "soundfont") {
        try {
          if (!settings.soundfontAssetId) {
            throw new Error("No SoundFont selected. Please choose the included bank or an SF2/SF3 file in Settings.");
          }
          const included = settings.soundfontAssetId === BUILTIN_SOUNDFONT_ID
            ? await loadParsedBuiltinSoundFont(outputPreparation.signal)
            : null;
          const asset = included?.asset ?? await loadSoundFontAsset(settings.soundfontAssetId);
          if (!asset) {
            throw new Error("Selected SoundFont was not found in local storage.");
          }
          if (!live || !transportRef.current) return;

          if (!included) {
            const digest = await computeSha256Hex(asset.data, { signal: outputPreparation.signal });
            if (digest !== asset.id) throw new Error("Stored SoundFont content does not match its asset identity.");
          }
          const sf = included?.soundFont ?? await parseSf2Async(asset.data, { signal: outputPreparation.signal });
          if (sf.sampleSource) sf.sampleSource.assetId = asset.id;
          if (!live) return;
          let fallbackSoundFont: Sf2SoundFont | undefined;
          let builtinFailure: string | null = null;
          const needsIncludedFallback = !included && accompanimentPlan.notes.some(note => !sf.presets.some(preset =>
            preset.bankNumber === 0 && preset.presetNumber === note.program &&
            preset.zones.some(zone => sf.samples[zone.sampleIndex] !== undefined)));
          if (needsIncludedFallback) {
            try {
              fallbackSoundFont = (await loadParsedBuiltinSoundFont(outputPreparation.signal)).soundFont;
            } catch (error) {
              if (!live || outputPreparation.signal.aborted) return;
              builtinFailure = errorMessage(error);
            }
          }
          if (!live) return;
          const sfOutput = await prepareSoundFontPerformanceOutput(sf, {
            audioContext: getAudioContext(), destinationNode: piano,
            plan: latestStateRef.current.analysis.performancePlan ?? undefined,
            startSeconds: activeTransport.getCurrentTime(),
            signal: outputPreparation.signal,
          });
          let sfAccompaniment: SoundFontAccompanimentSampler | null = null;
          let activated = false;
          try {
            let candidateAccompaniment = new SoundFontAccompanimentSampler({
              soundFont: sf,
              fallbackSoundFont,
              audioContext: getAudioContext(),
              destinationNode: backingDestination,
            });
            sfAccompaniment = candidateAccompaniment;
            const prepareBacking = createBackingPreparationWithBuiltinFallback({
              prepare: () => activeTransport.prepareAccompanimentBackend(candidateAccompaniment, outputPreparation.signal),
              canRetry: () => Boolean(fallbackSoundFont) && live && transportRef.current === activeTransport,
              signal: outputPreparation.signal,
              dropBuiltinFallback: error => {
                candidateAccompaniment.dispose();
                candidateAccompaniment = new SoundFontAccompanimentSampler({
                  soundFont: sf,
                  audioContext: getAudioContext(),
                  destinationNode: backingDestination,
                });
                sfAccompaniment = candidateAccompaniment;
                builtinFailure = `Sample preparation failed: ${errorMessage(error)}`;
              },
            });
            await prepareBacking();
            // Playback/replan may advance while a candidate is decoded. Keep the
            // current output until both candidates cover the actual handover.
            while (live && transportRef.current) {
              const plan = latestStateRef.current.analysis.performancePlan;
              if (!plan) throw new Error("No performance plan is available for this SoundFont.");
              const position = transportRef.current.getCurrentTime();
              const accompanimentPlanAtPreparation = activeTransport.getAccompanimentPlan();
              const duration = activeTransport.getDuration();
              const accompanimentStart = Math.min(duration, Math.max(0, position));
              const accompanimentReady = !accompanimentPlanAtPreparation ||
                candidateAccompaniment.isWindowsPrepared(accompanimentPlanAtPreparation, [{
                  startSeconds: accompanimentStart,
                  endSeconds: Math.min(duration, accompanimentStart + 0.2),
                }]);
              if (sfOutput.isWindowPrepared(plan, position, position + 0.2) && accompanimentReady) break;
              if (!accompanimentReady) {
                await prepareBacking();
              }
              await sfOutput.prepareWindow(plan, position, position + 4, outputPreparation.signal);
            }
            if (!live || !transportRef.current) return;
            transportRef.current.setOutput(sfOutput, candidateAccompaniment);
            activated = true;
            setSoundfontFallbackPrograms(transportRef.current.getAccompanimentFallbackPrograms());
            setSoundfontBuiltinPrograms(transportRef.current.getAccompanimentBuiltinFallbackPrograms());
            setSoundfontBuiltinFailure(builtinFailure);
          } finally {
            if (!activated) {
              sfOutput.dispose();
              sfAccompaniment?.dispose();
            }
          }
          setActiveOutputId(transportRef.current.getOutputId());
          setActiveSoundfontAssetId(settings.soundfontAssetId);
          setActiveSoundfontAssetBlob(asset.data);
        } catch (err: unknown) {
          if (!live) return;
          onStatusChange({
            kind: "error",
            message: `SoundFont was not activated: ${errorMessage(err)}. The previous output remains active.`,
          });
        }
      } else if (settings.soundOutput === "webmidi") {
        try {
          let manager = webMidiManagerRef.current;
          if (!manager) {
            manager = getSharedWebMidiOutputManager();
            webMidiManagerRef.current = manager;
          }
          const status = await manager.init();
          if (!live || !transportRef.current) return;

          if (status.permission === "prompt") return;
          if (status.permission !== "granted" || status.devices.length === 0) {
            const reason =
              status.permission === "denied"
                ? "MIDI permission denied"
                : status.permission === "unsupported"
                  ? "Web MIDI unsupported"
                  : "no connected MIDI devices";
            throw new Error(`Web MIDI unavailable (${reason})`);
          }

          if (!manager.selectDevice(settings.webMidiDeviceId ?? status.devices[0]?.id ?? null)) {
            throw new Error("The selected MIDI output is not connected.");
          }
          const midiOutput = new WebMidiPerformanceOutput(manager, getAudioContext(), settings.webMidiChannel ?? 0);
          transportRef.current?.setOutput(midiOutput);
          setSoundfontFallbackPrograms([]);
          setSoundfontBuiltinPrograms([]);
          setSoundfontBuiltinFailure(null);
          setActiveOutputId(transportRef.current!.getOutputId());
          setActiveSoundfontAssetId(null);
          setActiveSoundfontAssetBlob(null);
        } catch (err: unknown) {
          if (!live) return;
          onStatusChange({
            kind: "error",
            message: `Web MIDI was not activated: ${errorMessage(err)}. The previous output remains active.`,
          });
        }
      } else {
        transportRef.current?.setOutput(null);
        setSoundfontFallbackPrograms([]);
        setSoundfontBuiltinPrograms([]);
        setSoundfontBuiltinFailure(null);
        transportRef.current?.getSampler().setTimbre(settings.soundTimbre);
        setActiveOutputId("synth");
        setActiveSoundfontAssetId(null);
        setActiveSoundfontAssetBlob(null);
      }
      } finally {
        if (live) {
          if (leavingLune && activeTransport.getOutputId() !== "lune") {
            releaseLuneBank();
            setActiveLuneQuality(undefined);
          }
          setPreparingOutput(false);
        }
      }
    }

    void syncOutputEngine();

    return () => {
      live = false;
      retrySubscription?.();
      outputPreparation.abort();
    };
  }, [settings.soundOutput, settings.luneQuality, settings.soundfontAssetId, settings.webMidiDeviceId, settings.webMidiChannel, settings.soundTimbre, accompanimentPlan, outputEpoch, onStatusChange]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setFingeringEditor({
      active: viewMode === "editor",
      playing: isPlaying,
      plan: editorBridge?.plan ?? draftPlan,
      selectedNoteIds: editorBridge?.selectedNoteIds ?? new Set<string>(),
      onSelectionChange: ids => editorBridgeRef.current?.setSelection(ids),
      onPauseForScroll: () => {
        playIntentRef.current = false;
        bufferingPausedRef.current = false;
        setIsBuffering(false);
        transportRef.current?.pause();
      },
      onEditorViewTimeChange: setEditorViewTime,
    });
  }, [viewMode, isPlaying, editorBridge, draftPlan, sceneRevision]);

  useEffect(() => {
    if (!rawMidiBytes || !engineVersion || !needsReplan || !document) return;
    const generation = ++generationRef.current;
    const abort = new AbortController();
    workerReadyRef.current = false;
    workerIdentityRef.current = null;
    motionStreamRef.current?.cancel();
    const timer = window.setTimeout(() => {
      setRebuildMessage("Calculating updated performance…");
      onStatusChange({ kind: "calculating", message: "Calculating the current fingering and performance…" });
      void (async () => {
        try {
          const worker = workerRef.current;
          if (!worker) {
            setWorkerEpoch(value => value + 1);
            throw new Error("Calculation Worker is restarting. Retry the update in a moment.");
          }
          const profilePlan = {
            ...draftPlan,
            engineVersion,
            profileId: activeProfile.profileId,
            profileRevision: activeProfile.revision,
          };
          const request = M1ReplanDocumentRequestSchema.parse({
            type: "replan-document",
            requestId: crypto.randomUUID(),
            projectId: document.projectId,
            revision: document.revision,
            engineVersion,
            midiBytes: rawMidiBytes,
            document,
            fingeringPlan: profilePlan,
            profile: activeProfile,
            resource: analysis.resource,
            rawBaseline: analysis.rawBaseline,
            options: { fixtureId: sourceContext.fixtureId, keyStyle, ...(lessonHand ? { lessonHand } : {}) },
          });
          const response = await runWorkerJob(
            request,
            currentWorker => postM1ReplanDocumentRequest(currentWorker, request),
            message => message.type === "replan-document-result"
              ? validateM1ReplanDocumentResultForRequest(request, message)
              : undefined,
            abort.signal,
            message => { if (generation === generationRef.current) setRebuildMessage(message); },
            { worker, terminateOnComplete: false },
          );
          if (abort.signal.aborted || generation !== generationRef.current) return;
          const { keyStyle: returnedKeyStyle, ...envelope } = response;
          const next = M1AnalyzeMidiResultSchema.parse({ ...envelope, type: "analysis-result" });
          if (returnedKeyStyle !== sourceContext.keyStyle || next.status === "invalid" ||
              !next.document || !next.fingeringPlan || !next.performancePlan) {
            throw new Error("The updated project did not produce a complete playable plan.");
          }
          transportRef.current?.updatePlan(withPedalDepth(next.performancePlan, next.document), next.document.durationSeconds);
          sceneRef.current?.setPerformancePlan(next.performancePlan, sceneDocument(next.document, next.fingeringPlan));
          sceneRef.current?.setMotionPlan(next.motionPlan);
          sceneRef.current?.setKeyStyle(returnedKeyStyle);
          const nextBuffer = createPlaybackMotionBuffer(next);
          motionBufferRef.current = nextBuffer;
          sceneRef.current?.setMotionBuffer(nextBuffer);
          motionStreamRef.current?.reset({ projectId: next.projectId, revision: next.revision, engineVersion: next.engineVersion }, seekEpochRef.current);
          motionErrorRef.current = null;
          setAnalysis(next);
          setActiveCalculationEngine(getM1AnalysisWorkerEngine(worker) ?? calculationEngineRef.current);
          setDraftPlan(next.fingeringPlan);
          setAppliedKeyStyle(returnedKeyStyle);
          setForceReplan(0);
          workerReadyRef.current = true;
          workerIdentityRef.current = { projectId: next.projectId, revision: next.revision, engineVersion: next.engineVersion };
          setRebuildMessage("");
          onStatusChange(dirtyRef.current
            ? { kind: "modified", message: "Performance recalculated. Save the project to keep these changes." }
            : { kind: "saved", message: "Project is ready." });
        } catch (error) {
          if (abort.signal.aborted || generation !== generationRef.current) return;
          const message = errorMessage(error);
          setRebuildMessage("");
          const worker = workerRef.current;
          if (worker && /crash|decode|exceeded 180 seconds/i.test(message)) {
            workerReadyRef.current = false;
            workerIdentityRef.current = null;
            setWorkerEpoch(value => value + 1);
          }
          onStatusChange({
            kind: "error",
            message: "Calculation failed. Your edits are retained.",
            details: message,
          });
        }
      })();
    }, 220);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [analysis, activeProfile, draftPlan, engineVersion, keyStyle, lessonHand, needsReplan, rawMidiBytes, document, sourceContext, workerEpoch, onStatusChange]);

  useEffect(() => {
    if (!persistSession) return;
    if (!rawMidiBytes || !document) return;
    autosaveService.schedule({
      ...buildRecoverySnapshot({
        projectName,
        updatedAt: Date.now(),
        document,
        draftFingeringPlan: draftPlan,
        result: analysis,
        rawMidiBytes,
        profile: activeProfile,
        plansState: needsReplan ? "recompute-required" : "valid",
        keyStyle,
        sourceContext,
        viewMode,
        sceneView: currentSceneView,
        practiceState,
        playbackOverrides,
      }),
      ...(normalizedSourceMusicXml ? { sourceMusicXml: normalizedSourceMusicXml } : {}),
    });
  }, [analysis, document, draftPlan, rawMidiBytes, activeProfile, keyStyle, sourceContext, normalizedSourceMusicXml, viewMode, currentSceneView, is3DView, camera3DPreset, needsReplan, autosaveService, projectName, practiceState, playbackOverrides, persistSession]);

  useEffect(() => {
    if (!persistSession) return;
    if (lastPracticeAutosaveRef.current === practiceState) return;
    lastPracticeAutosaveRef.current = practiceState;
    void persistPracticeRecovery(practiceState).catch((error) => {
      onStatusChange({ kind: "error", message: `${dict.practice.title}: ${errorMessage(error)}` });
    });
  }, [dict.practice.title, onStatusChange, persistPracticeRecovery, practiceState, persistSession]);

  useEffect(() => {
    if (suspended || libraryOpenRef.current) return;
    if (!document) return;
    const sameProject = playAlongProjectIdRef.current === analysis.projectId;
    const resumeTime = sameProject ? playAlongTimeRef.current : 0;
    if (!sameProject) playAlongTimeRef.current = 0;

    const buildStepTargetMap = (step: PlayAlongStep | null, eng: PlayAlongEngine): Map<number, KeyPressInfo> => {
      const targetMap = new Map<number, KeyPressInfo>();
      if (!step) return targetMap;
      const completed = eng.getCompletedPitchesInStep();
      const held = eng.getHeldUserPitches();
      for (const n of step.notes) {
        if (!step.activePitches.has(n.pitch)) continue;
        // If user already struck and released a note in a multi-note chord while other chord notes remain,
        // hide its target highlight so remaining unplayed chord notes stand out clearly.
        if (completed.has(n.pitch) && !held.has(n.pitch) && eng.getState() === "waiting") {
          continue;
        }
        targetMap.set(n.pitch, { hand: n.hand, finger: n.finger });
      }
      return targetMap;
    };

    let lastNotifiedStepIndex: number | null = null;

    const engine = new PlayAlongEngine({
      notes: document.notes,
      fingeringPlan: draftPlan,
      performancePlan: analysis.performancePlan,
      handMode: playAlongHandMode,
      autoPlayOtherHand,
      strictMatching: strictMatchingRef.current,
      onStepChange: (step, state) => {
        const nextStepIndex = step?.index ?? null;
        if (lessonMode) {
          const isWaitDrill = Boolean(drillRef.current && practiceModeRef.current === "wait");
          const passResult = learnPassTrackerRef.current.stepChanged(
            lastNotifiedStepIndex,
            nextStepIndex,
            state,
            isWaitDrill,
          );
          if (step) lessonBarAt(step.timeSeconds);
          if (isWaitDrill) {
            if (passResult === true) {
              queueMicrotask(() => sendLearnAction("exit-drill"));
            }
          } else if (passResult !== null && !engine.getLoopRange() && (guidedWaitHand.current ?? lessonHand ?? "both") === playAlongHandMode) {
            emitLearnPass(passResult, {
              mode: "wait",
              speed: 1,
              partial: playAlongHandMode !== (lessonHand ?? "both"),
              ...(passResult ? { notes: 100 } : {}),
            });
          }
        }
        if (nextStepIndex !== lastNotifiedStepIndex || state === "completed" || state === "idle") {
          clearStaffWrongNote();
          setHandHintActive(false);
        }
        lastNotifiedStepIndex = nextStepIndex;
        setPlayAlongStep(step);
        setPlayAlongState(state);
        setPlayAlongHeldPitches(new Set(engine.getHeldUserPitches()));
        setPlayAlongCompletedPitches(new Set(engine.getCompletedPitchesInStep()));
        setExtraHeldPitches(new Set(engine.getExtraHeldPitches()));

        if (step) {
          transportRef.current?.prefetchWindowAt(step.timeSeconds, 8);
        }

        const targetMap = buildStepTargetMap(step, engine);
        sceneRef.current?.setPlayAlongState(
          targetMap,
          wrongPitchesRef.current.size > 0 ? new Set(wrongPitchesRef.current) : null,
        );
        if (state !== "transitioning") {
          const targetTime = step?.timeSeconds ?? playAlongTimeRef.current;
          playAlongTimeRef.current = targetTime;
          publishCurrentTime(targetTime, 450);
          const buffer = motionBufferRef.current;
          const songEnd = analysis.document?.durationSeconds ?? 0;
          if (buffer && targetTime < songEnd && !buffer.hasCoverage(targetTime, Math.min(songEnd, targetTime + 0.5))) {
            seekEpochRef.current += 1;
            motionStreamRef.current?.reset(
              { projectId: analysis.projectId, revision: analysis.revision, engineVersion: analysis.engineVersion },
              seekEpochRef.current,
            );
          }
          sceneRef.current?.update(targetTime);
        }
      },
      onStateChange: (state) => {
        setPlayAlongState(state);
      },
      onTimeChange: (time) => {
        playAlongTimeRef.current = time;
        sceneRef.current?.update(time);
        publishCurrentTime(time, 450);
      },
      onPlayNote: (pitch, velocity, voiceId) => {
        if (libraryOpenRef.current || suspendedRef.current) return;
        try {
          const output = transportRef.current?.getOutput();
          output?.noteOn(voiceId ?? `playalong-${pitch}`, pitch, velocity, 0);
        } catch {
          // resilient audio playback
        }
      },
      onStopNote: (pitch, voiceId) => {
        try {
          const output = transportRef.current?.getOutput();
          output?.noteOff(voiceId ?? `playalong-${pitch}`, pitch, 0);
        } catch {
          // resilient audio playback
        }
      },
      onWrongNote: (pitch) => {
        if (lessonMode) {
          learnPassTrackerRef.current.note(engine.getCurrentStepIndex(), true);
          const target = engine.getCurrentStep();
          if (target) window.dispatchEvent(new CustomEvent("lesson-hit", { detail: {
            grade: "wrong", pitch, expected: [...target.activePitches].find(n => !engine.getCompletedPitchesInStep().has(n)),
            bar: lessonBarAt(target.timeSeconds),
          } }));
        }
        wrongPitchesRef.current.add(pitch);
        if (wrongNoteTimerRef.current !== null) {
          clearTimeout(wrongNoteTimerRef.current);
        }
        setStaffWrongNote({ pitch, id: ++wrongNoteSeqRef.current });
        wrongNoteTimerRef.current = setTimeout(() => {
          wrongNoteTimerRef.current = null;
          setStaffWrongNote(null);
        }, 650);
        const step = engine.getCurrentStep();
        const targetMap = buildStepTargetMap(step, engine);
        sceneRef.current?.setPlayAlongState(targetMap, new Set(wrongPitchesRef.current));
        setTimeout(() => {
          wrongPitchesRef.current.delete(pitch);
          if (libraryOpenRef.current || practiceModeRef.current !== "wait" ||
              playAlongEngineRef.current !== engine) return;
          const currentEngine = playAlongEngineRef.current;
          const currentStep = currentEngine?.getCurrentStep() ?? null;
          const currentTargetMap = currentEngine ? buildStepTargetMap(currentStep, currentEngine) : new Map<number, KeyPressInfo>();
          sceneRef.current?.setPlayAlongState(
            currentTargetMap,
            wrongPitchesRef.current.size > 0 ? new Set(wrongPitchesRef.current) : null,
          );
        }, 400);
      },
      onChordHit: (step) => {
        if (lessonMode) {
          learnPassTrackerRef.current.note(step.index, false);
          for (const pitch of step.activePitches) window.dispatchEvent(new CustomEvent("lesson-hit", {
            detail: { grade: "exact", pitch, bar: lessonBarAt(step.timeSeconds) },
          }));
        }
        clearStaffWrongNote();
      },
    });

    const savedLoop = practiceStateRef.current.loop;
    const initialLoop = savedLoop?.enabled
      ? { startSeconds: savedLoop.startSeconds, endSeconds: savedLoop.endSeconds }
      : null;
    learnPassTrackerRef.current.configure(engine.getSteps(), initialLoop);
    engine.setLoopRange(initialLoop);
    playAlongEngineRef.current = engine;
    setPlayAlongTotalSteps(engine.getSteps().length);
    setPlayAlongStepTimes(engine.getSteps().map((step) => step.timeSeconds));
    setPlayAlongLoopAvailable(engine.hasEligibleLoopSteps());
    if (!suspended && viewModeRef.current === "play_along" && practiceModeRef.current === "wait") {
      const suspended = playAlongLibrarySuspensionRef.current;
      if (suspended) {
        engine.seekToStep(suspended.stepIndex);
        if (suspended.state === "completed") engine.nextStep();
        playAlongLibrarySuspensionRef.current = null;
      } else {
        engine.start();
        // A replan recreates the engine; keep the play-along position instead of
        // snapping back to the first eligible step.
        if (resumeTime > 0) engine.seekToTime(resumeTime);
      }
    }
    playAlongProjectIdRef.current = analysis.projectId;
    return () => {
      clearStaffWrongNote();
      engine.dispose();
      playAlongEngineRef.current = null;
      setPlayAlongTotalSteps(0);
      setPlayAlongStepTimes([]);
    };
  }, [document, draftPlan, analysis, playAlongHandMode, autoPlayOtherHand, libraryOpen, suspended, lessonMode, lessonHand, lessonBarAt, clearStaffWrongNote, publishCurrentTime]);

  useEffect(() => {
    if (viewMode !== "play_along" || libraryOpen) return;
    return () => {
      clearStaffWrongNote();
    };
  }, [viewMode, libraryOpen, clearStaffWrongNote]);

  useEffect(() => {
    if (viewMode === "play_along") {
      if (transportRef.current?.getState() === "playing") {
        transportRef.current.pause();
      }
      if (libraryOpenRef.current) {
        playAlongEngineRef.current?.stop();
        return;
      }
      if (skipNextPlayAlongViewStartRef.current) {
        skipNextPlayAlongViewStartRef.current = false;
        return;
      }
      if (practiceMode === "wait") playAlongEngineRef.current?.start();
      else playAlongEngineRef.current?.stop();
    } else {
      playAlongEngineRef.current?.stop();
      wrongPitchesRef.current.clear();
      sceneRef.current?.clearLivePhysicalPitches();
      sceneRef.current?.setPlayAlongState(null);
    }
  }, [viewMode, libraryOpen, practiceMode]);

  useEffect(() => {
    if (suspended) return;
    const inputManager = getSharedWebMidiInputManager();
    // Do not request MIDI access on mount: browsers may prompt immediately and
    // again after a refusal. The explicit "Connect MIDI" action requests it.
    const unsubStatus = inputManager.subscribeStatus(setMidiInputStatus);
    // Settings can grant access via the output manager after the player mounted.
    // subscribe also delivers its current status immediately, initializing once.
    const unsubOutput = getSharedWebMidiOutputManager().subscribe(() => { void inputManager.init(); });
    const shortcuts = lessonMode && lessonHand && document
      ? createLessonShortcuts(document.notes.map(n => n.pitch), !!document.pedalControls.length,
          command => window.dispatchEvent(new CustomEvent("lesson-shortcut", { detail: command })))
      : null;
    const unsubPedals = inputManager.subscribePedals((controller, value) => {
      if (!libraryOpenRef.current && shortcuts?.pedal(controller, value)) return;
      if (!libraryOpenRef.current || value === 0) transportRef.current?.livePedal(controller, value);
    });
    const unsubInput = inputManager.subscribeInput((event) => {
      if (libraryOpenRef.current) return;
      const isDown = event.type === "noteOn" && event.velocity > 0;
      if (shortcuts?.note(event.pitch, isDown)) return;
      if (viewModeRef.current !== "play_along" && shouldStartFromMidi(event, playIntentRef.current || bufferingPausedRef.current || transportRef.current?.getState() === "playing")) {
        requestMidiPlaybackRef.current();
      }
      sceneRef.current?.setLivePhysicalPitch(event.pitch, isDown);

      if (viewModeRef.current === "play_along") {
        playPracticeInput(event.pitch, isDown, event.velocity);
      } else {
        const output = transportRef.current?.getOutput();
        try {
          if (isDown) {
            output?.noteOn(`live-${event.pitch}`, event.pitch, event.velocity, 0);
          } else {
            output?.noteOff(`live-${event.pitch}`, event.pitch, 0);
          }
        } catch {
          // ignore
        }
      }
    });

    return () => {
      unsubStatus();
      unsubOutput();
      unsubInput();
      unsubPedals();
      shortcuts?.dispose();
    };
  }, [playPracticeInput, suspended, lessonMode, lessonHand, document]);

  useEffect(() => {
    if (suspended || viewMode !== "play_along") return;

    const keyToPitch: Record<string, number> = {
      a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72,
      A: 60, W: 61, S: 62, E: 63, D: 64, F: 65, T: 66, G: 67, Y: 68, H: 69, U: 70, J: 71, K: 72,
    };

    const heldKeys = new Set<string>();
    const isUiControl = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(
      'input, textarea, select, button, [contenteditable="true"], [role="button"], [role="dialog"], [role="menu"], [data-testid="practice-panel"]',
    ));

    const onKeyDown = (e: KeyboardEvent) => {
      if (suspendedRef.current) return;
      if (libraryOpenRef.current) return;
      if (e.defaultPrevented || isUiControl(e.target)) return;
      if (e.repeat) return;

      if (e.key === " " || e.key === "ArrowRight") {
        if (practiceModeRef.current !== "wait") {
          if (e.key === " ") {
            e.preventDefault();
            realtimeToggleRef.current();
          }
          return;
        }
        e.preventDefault();
        if (lessonMode) learnPassTrackerRef.current.markSkipped();
        playAlongEngineRef.current?.nextStep();
        return;
      }
      if (e.key === "ArrowLeft") {
        if (practiceModeRef.current !== "wait") return;
        e.preventDefault();
        if (lessonMode) learnPassTrackerRef.current.markSkipped();
        playAlongEngineRef.current?.previousStep();
        return;
      }

      const pitch = keyToPitch[e.key];
      if (pitch !== undefined) {
        heldKeys.add(e.key);
        sceneRef.current?.setLivePhysicalPitch(pitch, true);
        playPracticeInput(pitch, true);
        e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const pitch = keyToPitch[e.key];
      if (suspendedRef.current) {
        if (pitch !== undefined) heldKeys.delete(e.key);
        return;
      }
      if (libraryOpenRef.current) {
        if (pitch !== undefined && heldKeys.delete(e.key)) {
          sceneRef.current?.setLivePhysicalPitch(pitch, false);
        }
        return;
      }
      if (pitch !== undefined && heldKeys.has(e.key)) {
        heldKeys.delete(e.key);
        sceneRef.current?.setLivePhysicalPitch(pitch, false);
        playPracticeInput(pitch, false);
        e.preventDefault();
        return;
      }
      if (e.defaultPrevented || isUiControl(e.target)) return;
    };

    const releaseAllHeldKeys = () => {
      if (heldKeys.size === 0) return;
      const keys = Array.from(heldKeys);
      heldKeys.clear();
      for (const key of keys) {
        const pitch = keyToPitch[key];
        if (pitch !== undefined) {
          sceneRef.current?.setLivePhysicalPitch(pitch, false);
          playPracticeInput(pitch, false);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseAllHeldKeys);
    return () => {
      releaseAllHeldKeys();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseAllHeldKeys);
    };
  }, [viewMode, playPracticeInput, suspended, lessonMode]);

  const renderCapFpsRef = useRef(settings.renderCapFps);
  const metronomeConfigRef = useRef<{
    isPlaying: boolean;
    enabled: boolean;
    beatSeconds: number;
    beatsPerBar: number;
    volume: number;
    metronomeVolume: number;
    metronomeTimbre: MetronomeTimbre;
  }>({
    isPlaying: false,
    enabled: false,
    beatSeconds: 0.5,
    beatsPerBar: 4,
    volume: 0.8,
    metronomeVolume: 0.65,
    metronomeTimbre: "classic",
  });
  const realtimeStateRef = useRef<string>("idle");
  useEffect(() => {
    renderCapFpsRef.current = settings.renderCapFps;
    wakeRenderLoopRef.current?.(100);
  }, [settings.renderCapFps]);

  useEffect(() => {
    let raf = 0;
    let disposed = false;
    let lastUiUpdate = 0;
    let lastSceneUpdate = 0;
    let lastRenderedTime = Number.NaN;
    let lastVisualIteration = 0;
    let forceRender = true;
    let animateUntilMs = performance.now() + 450;

    const scheduleNext = () => {
      if (disposed || raf !== 0) return;
      raf = requestAnimationFrame(render);
    };

    const wake = (animateForMs = 0) => {
      if (disposed) return;
      forceRender = true;
      if (animateForMs > 0) {
        animateUntilMs = Math.max(animateUntilMs, performance.now() + animateForMs);
      }
      scheduleNext();
    };
    wakeRenderLoopRef.current = wake;

    const render = (now: number) => {
      raf = 0;
      if (disposed) return;

      const isPlayAlong = viewModeRef.current === "play_along";
      const transport = transportRef.current;
      const transportPlaying = transport?.getState() === "playing";
      const realtimePlaying = isPlayAlong && realtimeStateRef.current === "playing";
      const activelyMoving =
        transportPlaying ||
        realtimePlaying ||
        bufferingPausedRef.current ||
        playIntentRef.current;

      const time = isPlayAlong ? playAlongTimeRef.current : (transport?.getVisualTime() ?? settings.leadInSeconds);
      // Keep the end of the current motion window until the visible loop wraps.
      // The scheduler's loop notification can arrive before or after this frame.
      const visualIteration = isPlayAlong ? 0 : (transport?.getVisualLoopIteration() ?? 0);
      if (visualIteration > lastVisualIteration) {
        seekEpochRef.current += 1;
        const buffer = createPlaybackMotionBuffer(analysis);
        motionBufferRef.current = buffer;
        sceneRef.current?.setMotionBuffer(buffer);
        motionStreamRef.current?.reset(
          { projectId: analysis.projectId, revision: analysis.revision, engineVersion: analysis.engineVersion },
          seekEpochRef.current,
        );
        forceRender = true;
        lastUiUpdate = -Infinity;
      }
      lastVisualIteration = visualIteration;
      currentTimeRef.current = time;
      if (lessonMode && lessonHand) lessonBarAt(time);

      // Trigger Performance metronome clicks directly on live transport time (avoids 70ms UI throttle jitter).
      const metro = metronomeConfigRef.current;
      const beatTime = transport?.getCurrentTime() ?? settings.leadInSeconds;
      if (!isPlayAlong && metro.isPlaying && metro.enabled && beatTime >= 0 && metro.beatSeconds > 0) {
        const beatIndex = Math.floor(beatTime / metro.beatSeconds);
        if (beatIndex !== lastMetronomeBeatRef.current) {
          lastMetronomeBeatRef.current = beatIndex;
          playMetronomeClick({
            accent: beatIndex % metro.beatsPerBar === 0,
            volume: computeEffectiveMetronomeVolume(metro.volume, metro.metronomeVolume),
            timbre: metro.metronomeTimbre,
          });
        }
      } else if (!metro.isPlaying || !metro.enabled || beatTime < 0) {
        lastMetronomeBeatRef.current = null;
      }

      const timeChanged = !Number.isFinite(lastRenderedTime) || Math.abs(time - lastRenderedTime) > 1e-6;
      const capFps = is3DViewRef.current ? renderCapFpsRef.current : 0;
      const minFrameMs = capFps > 0 ? 1000 / capFps : 0;
      const frameDue = minFrameMs <= 0 || now - lastSceneUpdate >= minFrameMs - 1;

      const didForceRender = forceRender;
      if (forceRender || (frameDue && (activelyMoving || timeChanged || now < animateUntilMs))) {
        sceneRef.current?.update(time);
        lastSceneUpdate = now;
        lastRenderedTime = time;
        forceRender = false;
      }

      const snapshot = window.__playerSnapshot;
      if (snapshot) {
        snapshot.currentTimeSeconds = time;
        snapshot.motionStreaming = {
          buffering: bufferingPausedRef.current,
          pauseCount: motionPauseCountRef.current,
          requestCount: motionRequestCountRef.current,
          roundTripMs: motionRoundTripMsRef.current,
          lastPause: motionLastPauseRef.current,
        };
        if (!snapshot.scene || didForceRender || now - lastUiUpdate >= 70) {
          snapshot.scene = sceneRef.current?.getGeometrySnapshot();
          snapshot.editorSelectedNoteIds = [...(editorBridgeRef.current?.selectedNoteIds ?? [])];
          snapshot.editorViewTime = sceneRef.current?.getEditorViewTime() ?? null;
        }
      }
      if (now - lastUiUpdate >= 66 || (timeChanged && !activelyMoving)) {
        lastUiUpdate = now;
        if (!isPlayAlong || practiceModeRef.current !== "wait") {
          playbackClock.setTime(time);
        }
      }

      const buffer = motionBufferRef.current;
      const worker = workerRef.current;
      const identity = workerIdentityRef.current;
      const songEnd = analysis.document?.durationSeconds ?? 0;
      const playbackWindow = motionPlaybackWindow(time, songEnd, transport?.getSpeed() ?? 1, motionRoundTripMsRef.current);

      if (!isPlayAlong) {
        if (bufferingPausedRef.current && playIntentRef.current && buffer &&
            buffer.hasCoverage(playbackWindow.start, playbackWindow.resumeEnd)) {
          recordDiagnostic("motion.ready", { projectId: analysis.projectId, revision: analysis.revision,
            timeSeconds: time, resumeEnd: playbackWindow.resumeEnd });
          bufferingPausedRef.current = false;
          setIsBuffering(false);
          void transport?.play().catch(error => {
            playIntentRef.current = false;
            onStatusChangeRef.current({ kind: "error", message: `Playback failed: ${errorMessage(error)}` });
          });
        }

        // Check if playback needs to pause for buffering
        if (transportPlaying && buffer && time >= 0 && time < songEnd) {
          if (!buffer.hasCoverage(playbackWindow.start, playbackWindow.guardEnd)) {
            transport.pause();
            bufferingPausedRef.current = true;
            motionPauseCountRef.current += 1;
            motionLastPauseRef.current = { time, guardEnd: playbackWindow.guardEnd,
              left: buffer.getHandCoverageIntervals("left"), right: buffer.getHandCoverageIntervals("right"),
              inFlight: motionStreamRef.current?.inFlightRequest ?? null };
            recordDiagnostic("motion.buffering", { projectId: analysis.projectId, revision: analysis.revision,
              seekEpoch: seekEpochRef.current, ...motionLastPauseRef.current }, "warning");
            setIsBuffering(true);
            onStatusChangeRef.current({
              kind: "calculating",
              message: "Buffering animation poses...",
            });
          }
        }
      }

      // Continuously prefetch motion pose windows in both normal playback and Play Along mode
      let needsPrefetch = false;
      if (worker && workerReadyRef.current && buffer && identity && !needsReplanRef.current &&
          !motionErrorRef.current && identity.projectId === analysis.projectId &&
          identity.revision === draftPlan.inputRevision && time < songEnd &&
          !buffer.hasCoverage(playbackWindow.start, playbackWindow.prefetchEnd)) {
        needsPrefetch = true;
        if (!motionStreamRef.current?.inFlightRequest) {
          const missing = buffer.getMissingWindow(playbackWindow.start);
          const start = Math.max(0, missing.start);
          const end = Math.min(songEnd, missing.end, start + MOTION_REQUEST_SECONDS);
          if (end > start && motionStreamRef.current?.requestWindow(start, end, 200)) motionRequestCountRef.current += 1;
        }
      }

      const handDiagnostics = snapshot?.scene?.handModelDiagnostics;
      const handsLoading = handDiagnostics?.left.state === "loading" || handDiagnostics?.right.state === "loading";
      if (activelyMoving || needsPrefetch || handsLoading || now < animateUntilMs) {
        scheduleNext();
      }
    };

    scheduleNext();
    return () => {
      disposed = true;
      if (wakeRenderLoopRef.current === wake) wakeRenderLoopRef.current = null;
      if (raf !== 0) cancelAnimationFrame(raf);
    };
  }, [analysis, draftPlan, settings.leadInSeconds, playbackClock, lessonMode, lessonHand, lessonBarAt]);

  useEffect(() => {
    wakeRenderLoopRef.current?.(isPlaying || isBuffering ? 450 : 120);
  }, [isPlaying, isBuffering, viewMode, is3DView, sceneRevision, playAlongStep, editorBridge, editorViewTime, settings]);

  useEffect(() => {
    if (!debugGlobalsEnabled()) return;
    window.__playerSnapshot = {
      result: analysis,
      draftPlan,
      keyStyle,
      pending: needsReplan,
      profile: activeProfile,
      viewMode,
      scene: sceneRef.current?.getGeometrySnapshot(),
      editorSelectedNoteIds: [...(editorBridge?.selectedNoteIds ?? [])],
      editorViewTime: sceneRef.current?.getEditorViewTime() ?? null,
      practiceState,
      currentTimeSeconds: currentTimeRef.current,
    };
    return () => { delete window.__playerSnapshot; };
  }, [analysis, draftPlan, keyStyle, needsReplan, activeProfile, viewMode, editorBridge, sceneRevision, practiceState, settings]);

  const handleViewModeChange = useCallback((next: StudioView) => {
    if (suspendedRef.current) return;
    const normalized = normalizeStudioView(next);
    if (poseEditActive && normalized !== "performance") {
      setPoseEditError("Cancel hand pose editing before leaving Performance view.");
      return;
    }
    recordDiagnostic("studio.mode", { projectId: analysis.projectId, view: normalized });
    // Header actions can change the workspace and dimension in the same event.
    // Keep the imperative scene in sync before React's effects run.
    viewModeRef.current = normalized;
    if (normalized === "play_along" || normalized === "score") {
      // Stop regular transport audio before switching clocks or entering the score editor.
      transportRef.current?.pause();
    }
    if (normalized === "score") {
      setScoreEditorMounted(true);
    }
    setViewMode(normalized);
    if (lessonMode) emitLearnPosition(currentTimeRef.current, normalized);
    if (normalized === "editor") {
      sceneRef.current?.set3DMode(false);
    } else {
      sceneRef.current?.setFingeringEditor({
        active: false,
        playing: isPlaying,
        plan: editorBridge?.plan ?? draftPlan,
        selectedNoteIds: new Set<string>(),
      });
      sceneRef.current?.set3DMode(is3DViewRef.current);
    }
    onViewModeChange(normalized);
  }, [onViewModeChange, analysis.projectId, isPlaying, editorBridge, draftPlan, poseEditActive, lessonMode]);

  const togglePlay = useCallback(async (forceStart = false) => {
    if (poseEditActive) {
      setPoseEditError("Cancel hand pose editing before starting playback.");
      return;
    }
    try {
      if (!forceStart && (playIntentRef.current || isPlaying || bufferingPausedRef.current)) {
        playIntentRef.current = false;
        bufferingPausedRef.current = false;
        setIsBuffering(false);
        transportRef.current?.pause();
      } else {
        if (preparingOutput) {
          onStatusChange({ kind: "calculating", message: "Preparing selected audio output…" });
          return;
        }
        if (motionErrorRef.current) throw new Error("Retry animation calculation in Diagnostics before playing.");
        playIntentRef.current = true;
        wakeRenderLoopRef.current?.(450);
        setPlaybackError(null);
        const transport = transportRef.current;
        const buffer = motionBufferRef.current;
        const window = motionPlaybackWindow(transport?.getCurrentTime() ?? 0,
          latestStateRef.current.analysis.document?.durationSeconds ?? 0, transport?.getSpeed() ?? 1, motionRoundTripMsRef.current);
        if (buffer && !buffer.hasCoverage(window.start, window.resumeEnd)) {
          bufferingPausedRef.current = true;
          setIsBuffering(true);
          onStatusChange({ kind: "calculating", message: "Preparing animation poses…" });
          return;
        }
        await transportRef.current?.play();
      }
    } catch (error) {
      playIntentRef.current = false;
      onStatusChange({ kind: "error", message: `Playback failed: ${errorMessage(error)}` });
    }
  }, [isPlaying, preparingOutput, onStatusChange, poseEditActive]);

  const previousLibraryOpenRef = useRef(false);
  useLayoutEffect(() => {
    const wasOpen = previousLibraryOpenRef.current;
    previousLibraryOpenRef.current = libraryOpen;
    if (libraryOpen && !wasOpen) {
      if (viewMode === "play_along") {
        const engine = playAlongEngineRef.current;
        playAlongLibrarySuspensionRef.current = {
          stepIndex: engine?.getCurrentStepIndex() ?? playAlongStepRef.current?.index ?? 0,
          state: engine?.getState() ?? playAlongStateRef.current,
        };
        engine?.stop();
        wrongPitchesRef.current.clear();
        sceneRef.current?.clearLivePhysicalPitches();
        sceneRef.current?.setPlayAlongState(null);
      }
    } else if (!libraryOpen && wasOpen) {
      if (viewMode === "play_along") {
        // The engine effect rebuilds while closing the library; its saved step
        // seek replaces the view-mode effect's usual first-step start.
        skipNextPlayAlongViewStartRef.current = true;
      } else {
        playAlongLibrarySuspensionRef.current = null;
        skipNextPlayAlongViewStartRef.current = false;
      }
    }
  }, [libraryOpen, viewMode]);

  const libraryResumeRef = useRef(false);
  const togglePlayForLibraryRef = useRef(togglePlay);
  useLayoutEffect(() => { togglePlayForLibraryRef.current = togglePlay; }, [togglePlay]);
  useEffect(() => {
    if (libraryOpen) {
      libraryResumeRef.current = playIntentRef.current || isPlaying || bufferingPausedRef.current;
      playIntentRef.current = false;
      bufferingPausedRef.current = false;
      // Reflect the external transport's suspension in its buffering indicator.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsBuffering(false);
      transportRef.current?.pause();
    } else if (libraryResumeRef.current) {
      libraryResumeRef.current = false;
      void togglePlayForLibraryRef.current();
    }
    // Only the library transition controls this effect; playback updates must
    // not overwrite the intent captured when the library opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryOpen]);

  const handleStop = useCallback(() => {
    if (poseEditActive) {
      setPoseEditError("Cancel hand pose editing before using Stop.");
      return;
    }
    clearStaffWrongNote();
    playIntentRef.current = false;
    bufferingPausedRef.current = false;
    setIsBuffering(false);
    seekEpochRef.current += 1;
    transportRef.current?.stop();
    const buffer = createPlaybackMotionBuffer(analysis);
    motionBufferRef.current = buffer;
    sceneRef.current?.setMotionBuffer(buffer);
    refreshPoseEditTimepoints();
    motionStreamRef.current?.reset({ projectId: analysis.projectId, revision: analysis.revision, engineVersion: analysis.engineVersion }, seekEpochRef.current);
    publishCurrentTime(transportRef.current?.getCurrentTime() ?? -Math.abs(settings.leadInSeconds), 450);
  }, [analysis, settings.leadInSeconds, poseEditActive, refreshPoseEditTimepoints, clearStaffWrongNote, publishCurrentTime]);

  const handleSeek = useCallback((time: number) => {
    if (suspendedRef.current) return;
    if (poseEditActive) {
      setPoseEditError("Use the sampled pose controls to change time while hand editing.");
      return;
    }
    if (viewModeRef.current === "play_along") {
      if (libraryOpenRef.current) return;
      if (practiceModeRef.current === "wait") {
        if (lessonMode) learnPassTrackerRef.current.markSkipped();
        playAlongEngineRef.current?.seekToTime(time);
      }
      else realtimeSeekRef.current(time);
      return;
    }
    const resumeWhenReady = bufferingPausedRef.current && playIntentRef.current;
    seekEpochRef.current += 1;
    bufferingPausedRef.current = resumeWhenReady;
    setIsBuffering(resumeWhenReady);
    transportRef.current?.seek(time);
    const buffer = createPlaybackMotionBuffer(analysis);
    motionBufferRef.current = buffer;
    sceneRef.current?.setMotionBuffer(buffer);
    refreshPoseEditTimepoints();
    motionStreamRef.current?.reset({ projectId: analysis.projectId, revision: analysis.revision, engineVersion: analysis.engineVersion }, seekEpochRef.current);
    const visualTime = transportRef.current?.getVisualTime() ?? time;
    publishCurrentTime(visualTime, 450);
    sceneRef.current?.update(visualTime);
  }, [analysis, lessonMode, poseEditActive, refreshPoseEditTimepoints, publishCurrentTime]);

  const applyLearnRestore = useCallback((request: LearnRestoreRequest) => {
    const mode = normalizeStudioView(request.mode);
    handleViewModeChange(mode);
    handleSeek(request.seconds);
  }, [handleSeek, handleViewModeChange]);
  useEffect(() => {
    if (!lessonMode) return;
    const onRestore = (event: Event) => {
      const request = (event as CustomEvent<LearnRestoreRequest>).detail;
      if (!request || !Number.isFinite(request.seconds)) return;
      if (!suspendedRef.current) applyLearnRestore(request);
    };
    window.addEventListener(LEARN_RESTORE_EVENT, onRestore);
    return () => window.removeEventListener(LEARN_RESTORE_EVENT, onRestore);
  }, [applyLearnRestore, lessonMode]);

  const refreshRiggedPosePresets = useCallback(async (hashes: RiggedHandPoseSourceHashes): Promise<boolean> => {
    setPoseEditPresetBusy(true);
    try {
      const presets = await listRiggedHandPosePresets(hashes);
      setPoseEditPresets(presets);
      const nextId = presets.some(preset => preset.presetId === poseEditPresetId)
        ? poseEditPresetId
        : presets[0]?.presetId ?? "";
      setPoseEditPresetId(nextId);
      setPoseEditRenamePresetName(presets.find(preset => preset.presetId === nextId)?.name ?? "");
      return true;
    } catch (error) {
      setPoseEditPresets([]);
      setPoseEditPresetId("");
      setPoseEditRenamePresetName("");
      setPoseEditError(`Saved pose presets could not be read: ${errorMessage(error)}`);
      return false;
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditPresetId]);

  const installRiggedPoseEditListeners = useCallback((scene: PianoScene) => {
    scene.setPoseEditSelectionListener((side, boneName) => {
      setPoseEditSide(side);
      setPoseEditBoneName(boneName);
      if (boneName !== null) setPoseEditTransformMode("rotate");
    });
    scene.setPoseEditChangeListener(() => {
      saveCurrentPoseEditDraft();
      setPoseEditUndoAvailable(scene.hasPoseEditUndo());
    });
  }, [saveCurrentPoseEditDraft]);

  const pauseTransportForPoseEdit = useCallback(() => {
    playIntentRef.current = false;
    bufferingPausedRef.current = false;
    setIsBuffering(false);
    transportRef.current?.pause();
    seekEpochRef.current += 1;
    motionStreamRef.current?.reset(
      { projectId: analysis.projectId, revision: analysis.revision, engineVersion: analysis.engineVersion },
      seekEpochRef.current,
    );
  }, [analysis.projectId, analysis.revision, analysis.engineVersion]);

  const seekToRiggedPoseTimepoint = useCallback((timepoint: RiggedPoseEditTimepoint) => {
    const transport = transportRef.current;
    if (!transport) throw new Error("The player transport is unavailable.");
    transport.seek(timepoint.displayedTransportTimeSeconds);
    const actualTime = transport.getCurrentTime();
    if (Math.abs(actualTime - timepoint.displayedTransportTimeSeconds) > 1e-4) {
      throw new Error(`Transport could not seek to the requested sampled time (${timepoint.displayedTransportTimeSeconds.toFixed(3)}s); it stopped at ${actualTime.toFixed(3)}s.`);
    }
    publishCurrentTime(actualTime, 450);
    return actualTime;
  }, [publishCurrentTime]);

  const handlePoseEditEnter = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || !scene.is3DMode()) {
      setPoseEditError("The 3D piano scene is not active.");
      return;
    }
    if (settings.handModel !== RIGGED_EXPERIMENTAL_HAND_MODEL_ID) {
      setPoseEditError("Select Rigged hands as the hand model first.");
      return;
    }
    if (viewMode !== "performance" || needsReplan) {
      setPoseEditError("Finish the current calculation and switch to Performance view before editing a hand.");
      return;
    }
    const currentTransportTime = transportRef.current?.getCurrentTime() ?? currentTimeRef.current;
    setPoseEditBusy(true);
    setPoseEditError(null);
    setPoseEditStatus(null);
    pauseTransportForPoseEdit();
    try {
      await scene.waitForHandModelReady();
      const points = scene.getPoseEditTimepoints(-Math.abs(settings.leadInSeconds));
      const availability = scene.getPoseEditAvailabilityForTimepoints(points);
      const available = points
        .map((point, index) => ({ point, index, availability: availability[point.id] }))
        .filter(entry => entry.availability?.available);
      setPoseEditTimepoints(points);
      if (available.length === 0) throw new Error(points.length === 0
        ? "No sampled poses are available. The player needs a MotionPlan or a motion buffer."
        : "No sampled time is available for both loaded hands.");
      const selected = available.reduce((best, candidate) =>
        Math.abs(candidate.point.displayedTransportTimeSeconds - currentTransportTime) <
          Math.abs(best.point.displayedTransportTimeSeconds - currentTransportTime) ? candidate : best,
      available[0]!);
      const timepoint = selected.point;
      scene.setPoseEditTarget(poseEditSide, null);
      seekToRiggedPoseTimepoint(timepoint);
      scene.updatePoseEditAtTimepoint(timepoint);
      poseEditSessionRef.current = {
        timepointId: timepoint.id,
        positionIndex: selected.index,
        timepoint,
        totalPositions: points.length,
      };
      installRiggedPoseEditListeners(scene);
      await scene.setPoseEditMode(true);
      const hashes = scene.getPoseEditSourceHashes();
      const draft = poseEditDraftsRef.current.get(timepoint.id);
      if (draft && poseDraftMatchesSourceHashes(draft, hashes)) {
        scene.applyPoseEditPair(draft.hands);
        setPoseEditStatus("Restored the in-memory draft for this sampled time.");
      } else if (draft) {
        poseEditDraftsRef.current.delete(timepoint.id);
        setPoseEditDraftCount(poseEditDraftsRef.current.size);
        setPoseEditStatus("A draft from a different GLB source was discarded and the animated sample was loaded.");
      }
      setPoseEditTimepointId(timepoint.id);
      setPoseEditUndoAvailable(scene.hasPoseEditUndo());
      setPoseEditActive(true);
      refreshPoseEditTimepoints();
      if (hasVerifiedPoseSourceHashes(hashes)) await refreshRiggedPosePresets(hashes);
    } catch (error) {
      if (scene.isPoseEditMode()) await scene.setPoseEditMode(false);
      scene.setPoseEditSelectionListener(undefined);
      scene.setPoseEditChangeListener(undefined);
      poseEditSessionRef.current = null;
      setPoseEditActive(false);
      setPoseEditError(errorMessage(error));
    } finally {
      setPoseEditBusy(false);
    }
  }, [settings.handModel, settings.leadInSeconds, viewMode, needsReplan, poseEditSide, pauseTransportForPoseEdit, seekToRiggedPoseTimepoint, installRiggedPoseEditListeners, refreshPoseEditTimepoints, refreshRiggedPosePresets]);

  const handlePoseEditSeek = useCallback(async (index: number) => {
    const scene = sceneRef.current;
    const timepoint = poseEditTimepoints[index];
    if (!scene || !poseEditActive || !timepoint) return;
    const availability = scene.getPoseEditAvailability(timepoint);
    if (!availability.available) {
      setPoseEditError(`That sampled time is unavailable: ${availability.reason ?? "sample-unavailable"}.`);
      return;
    }
    const previousSession = poseEditSessionRef.current;
    setPoseEditBusy(true);
    setPoseEditError(null);
    try {
      saveCurrentPoseEditDraft();
      pauseTransportForPoseEdit();
      await scene.setPoseEditMode(false);
      seekToRiggedPoseTimepoint(timepoint);
      scene.updatePoseEditAtTimepoint(timepoint);
      poseEditSessionRef.current = { timepointId: timepoint.id, positionIndex: index, timepoint, totalPositions: poseEditTimepoints.length };
      await scene.setPoseEditMode(true);
      const hashes = scene.getPoseEditSourceHashes();
      const draft = poseEditDraftsRef.current.get(timepoint.id);
      if (draft && poseDraftMatchesSourceHashes(draft, hashes)) {
        scene.applyPoseEditPair(draft.hands);
        setPoseEditStatus("Restored the in-memory draft for this sampled time.");
      } else if (draft) {
        poseEditDraftsRef.current.delete(timepoint.id);
        setPoseEditDraftCount(poseEditDraftsRef.current.size);
        setPoseEditStatus("A draft from a different GLB source was discarded and the animated sample was loaded.");
      } else {
        setPoseEditStatus(null);
      }
      setPoseEditTimepointId(timepoint.id);
      setPoseEditUndoAvailable(scene.hasPoseEditUndo());
      refreshPoseEditTimepoints();
    } catch (error) {
      const seekError = errorMessage(error);
      if (previousSession) {
        try {
          await scene.setPoseEditMode(false);
          seekToRiggedPoseTimepoint(previousSession.timepoint);
          scene.updatePoseEditAtTimepoint(previousSession.timepoint);
          poseEditSessionRef.current = previousSession;
          await scene.setPoseEditMode(true);
          const hashes = scene.getPoseEditSourceHashes();
          const previousDraft = poseEditDraftsRef.current.get(previousSession.timepointId);
          if (previousDraft && poseDraftMatchesSourceHashes(previousDraft, hashes)) {
            scene.applyPoseEditPair(previousDraft.hands);
          }
          setPoseEditTimepointId(previousSession.timepointId);
          setPoseEditUndoAvailable(scene.hasPoseEditUndo());
          setPoseEditStatus("The requested sample could not be loaded. The previous sampled pose and its draft were restored.");
        } catch (restoreError) {
          await scene.setPoseEditMode(false).catch(() => undefined);
          poseEditSessionRef.current = null;
          setPoseEditActive(false);
          setPoseEditTimepointId(previousSession.timepointId);
          setPoseEditUndoAvailable(false);
          setPoseEditError(`${seekError} The previous edit session could not be restored: ${errorMessage(restoreError)}`);
        }
      } else {
        await scene.setPoseEditMode(false).catch(() => undefined);
        poseEditSessionRef.current = null;
        setPoseEditActive(false);
        setPoseEditError(seekError);
      }
    } finally {
      setPoseEditBusy(false);
    }
  }, [poseEditTimepoints, poseEditActive, saveCurrentPoseEditDraft, pauseTransportForPoseEdit, seekToRiggedPoseTimepoint, refreshPoseEditTimepoints]);

  const handlePoseEditSideChange = useCallback((side: RiggedPoseEditSide) => {
    const scene = sceneRef.current;
    if (!poseEditActive || !scene) return;
    try {
      scene.setPoseEditTarget(side, null);
      setPoseEditSide(side);
      setPoseEditBoneName(null);
      setPoseEditError(null);
    } catch (error) {
      setPoseEditError(errorMessage(error));
    }
  }, [poseEditActive]);

  const handlePoseEditSelectWholeHand = useCallback(() => {
    const scene = sceneRef.current;
    if (!poseEditActive || !scene) return;
    try {
      scene.setPoseEditTarget(poseEditSide, null);
      setPoseEditBoneName(null);
      setPoseEditError(null);
    } catch (error) {
      setPoseEditError(errorMessage(error));
    }
  }, [poseEditActive, poseEditSide]);

  const handlePoseEditFilterChange = useCallback((filter: RiggedPoseEditFingerFilter) => {
    sceneRef.current?.setPoseEditFingerFilter(filter);
    setPoseEditFingerFilter(filter);
  }, []);

  const handlePoseEditTransformModeChange = useCallback((mode: RiggedPoseEditTransformMode) => {
    sceneRef.current?.setPoseEditTransformMode(mode);
    setPoseEditTransformMode(mode);
  }, []);

  const handlePoseEditUndo = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene?.undoPoseEdit()) return;
    saveCurrentPoseEditDraft();
    setPoseEditUndoAvailable(scene.hasPoseEditUndo());
  }, [saveCurrentPoseEditDraft]);

  const handlePoseEditReset = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene || !poseEditActive) return;
    try {
      scene.resetPoseEditHand(poseEditSide);
      saveCurrentPoseEditDraft();
      setPoseEditUndoAvailable(scene.hasPoseEditUndo());
      setPoseEditError(null);
      setPoseEditStatus(`Reset the ${poseEditSide} hand to its animated sample at this time.`);
    } catch (error) {
      setPoseEditError(errorMessage(error));
    }
  }, [poseEditActive, poseEditSide, saveCurrentPoseEditDraft]);

  const handlePoseEditCancel = useCallback(async () => {
    const scene = sceneRef.current;
    setPoseEditBusy(true);
    pauseTransportForPoseEdit();
    try {
      if (scene) {
        await scene.setPoseEditMode(false);
        scene.setPoseEditSelectionListener(undefined);
        scene.setPoseEditChangeListener(undefined);
      }
      poseEditDraftsRef.current.clear();
      poseEditSessionRef.current = null;
      setPoseEditDraftCount(0);
      setPoseEditActive(false);
      setPoseEditUndoAvailable(false);
      setPoseEditStatus("Canceled. Unsaved hand pose drafts were discarded; the animated sample is restored.");
      setPoseEditError(null);
    } catch (error) {
      setPoseEditError(errorMessage(error));
    } finally {
      setPoseEditBusy(false);
    }
  }, [pauseTransportForPoseEdit]);

  const handlePoseEditPresetSave = useCallback(async () => {
    const scene = sceneRef.current;
    const timepoint = scene?.getPoseEditTimepoint();
    const session = poseEditSessionRef.current;
    if (!scene || !poseEditActive || !timepoint || !session) return;
    const availability = scene.getPoseEditAvailability(timepoint);
    if (!availability.available) {
      setPoseEditError(`This pose cannot be saved because it is unavailable: ${availability.reason ?? "sample-unavailable"}.`);
      return;
    }
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before saving.");
      return;
    }
    const name = poseEditPresetName.trim();
    if (!name) {
      setPoseEditError("Enter a name for the new pose preset.");
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    try {
      const draft = createPoseEditDraft(scene, timepoint, session.positionIndex, session.totalPositions);
      const preset = createRiggedHandPosePreset({
        presetId: crypto.randomUUID(),
        name,
        createdAtUnixMs: Date.now(),
        sourceGlbSha256: hashes,
        hands: draft.hands,
        editorProvenance: draft.editorProvenance,
      });
      await saveRiggedHandPosePreset(preset);
      setPoseEditPresetName("");
      setPoseEditStatus(`Saved “${preset.name}” as a separate pose preset for the verified hand GLBs.`);
      await refreshRiggedPosePresets(hashes);
    } catch (error) {
      setPoseEditError(`Pose preset was not saved: ${errorMessage(error)}`);
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditPresetName, refreshRiggedPosePresets]);

  const handlePoseEditPresetApply = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || !poseEditActive || !poseEditPresetId) return;
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before applying a preset.");
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    try {
      const preset = await loadRiggedHandPosePreset(poseEditPresetId, hashes);
      if (!preset) throw new Error("The selected pose preset was not found.");
      scene.applyPoseEditPair({ left: preset.hands.left, right: preset.hands.right });
      saveCurrentPoseEditDraft();
      setPoseEditUndoAvailable(scene.hasPoseEditUndo());
      setPoseEditStatus(`Applied “${preset.name}” to the current sampled pose.`);
    } catch (error) {
      setPoseEditError(`Pose preset could not be applied: ${errorMessage(error)}`);
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditPresetId, saveCurrentPoseEditDraft]);

  const handlePoseEditPresetExport = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || !poseEditActive || !poseEditPresetId) return;
    if (!poseEditPresets.some(preset => preset.presetId === poseEditPresetId)) {
      setPoseEditError("The selected saved pose preset is no longer available.");
      return;
    }
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before exporting.");
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    setPoseEditStatus("Preparing the selected pose preset JSON…");
    try {
      const preset = await loadRiggedHandPosePreset(poseEditPresetId, hashes);
      if (!preset) throw new Error("The selected pose preset was not found.");
      const json = exportRiggedHandPosePresetJson(preset);
      const sanitizedName = Array.from(preset.name, character => {
        const code = character.charCodeAt(0);
        return code <= 0x1f || /[\\/:*?"<>|]/.test(character) ? "_" : character;
      }).join("")
        .replace(/[. ]+$/g, "")
        .slice(0, 100) || "rigged-hand-pose";
      const safeName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:$|\.)/i.test(sanitizedName)
        ? `_${sanitizedName}`
        : sanitizedName;
      downloadFile(`${safeName}.rigged-hand-pose.json`, json, "application/json");
      setPoseEditStatus(`Downloaded “${preset.name}” as a JSON pose preset.`);
    } catch (error) {
      setPoseEditStatus(null);
      setPoseEditError(`Pose preset could not be exported: ${errorMessage(error)}`);
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditPresetId, poseEditPresets]);

  const handlePoseEditPresetReplace = useCallback(async () => {
    const scene = sceneRef.current;
    const session = poseEditSessionRef.current;
    const selected = poseEditPresets.find(preset => preset.presetId === poseEditPresetId);
    if (!scene || !poseEditActive || !selected || !session || poseEditPresetBusy) return;
    if (session.timepointId !== poseEditTimepointId) {
      setPoseEditError("The selected pose session changed. Re-select the saved preset and try again.");
      return;
    }
    const timepoint = scene.getPoseEditTimepoint();
    if (!timepoint || timepoint.id !== session.timepointId) {
      setPoseEditError("The current sampled pose is no longer available for updating this preset.");
      return;
    }
    const availability = scene.getPoseEditAvailability(timepoint);
    if (!availability.available) {
      setPoseEditError(`The current pose cannot update this preset because it is unavailable: ${availability.reason ?? "sample-unavailable"}.`);
      return;
    }
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before updating a preset.");
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    setPoseEditStatus(`Updating “${selected.name}” (ID: ${selected.presetId}) from the current pose…`);
    try {
      const saved = await loadRiggedHandPosePreset(selected.presetId, hashes);
      if (!saved) throw new Error("The selected pose preset was not found.");
      if (saved.name !== selected.name || saved.createdAtUnixMs !== selected.createdAtUnixMs) {
        throw new Error("The selected saved preset changed in another tab. Refresh the editor and confirm the updated record before replacing it.");
      }
      const latestSession = poseEditSessionRef.current;
      const latestTimepoint = scene.getPoseEditTimepoint();
      const latestHashes = scene.getPoseEditSourceHashes();
      if (sceneRef.current !== scene || !poseEditActive || latestSession?.timepointId !== session.timepointId ||
        latestTimepoint?.id !== timepoint.id || latestHashes.left !== hashes.left || latestHashes.right !== hashes.right) {
        throw new Error("The active pose or hand GLBs changed while the preset was being prepared. No preset was replaced.");
      }
      const draft = createPoseEditDraft(scene, timepoint, session.positionIndex, session.totalPositions);
      const updated = await replaceRiggedHandPosePreset(selected.presetId, {
        ...saved,
        sourceGlbSha256: hashes,
        hands: draft.hands,
        editorProvenance: draft.editorProvenance,
      });
      const refreshed = await refreshRiggedPosePresets(hashes);
      setPoseEditStatus(refreshed
        ? `Updated “${updated.name}” (ID: ${updated.presetId}) from the current pose. Its name and ID were preserved.`
        : `Updated “${updated.name}” (ID: ${updated.presetId}); the preset list could not be refreshed.`);
    } catch (error) {
      setPoseEditStatus(null);
      setPoseEditError(`Selected preset could not be updated: ${errorMessage(error)}`);
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditPresetBusy, poseEditPresetId, poseEditPresets, poseEditTimepointId, refreshRiggedPosePresets]);

  const handlePoseEditPresetRename = useCallback(async () => {
    const scene = sceneRef.current;
    const selected = poseEditPresets.find(preset => preset.presetId === poseEditPresetId);
    if (!scene || !poseEditActive || !selected || poseEditPresetBusy) return;
    const requestedName = poseEditRenamePresetName.trim();
    if (!requestedName) {
      setPoseEditError("Enter a non-empty name for the selected preset.");
      return;
    }
    if (requestedName === selected.name) {
      setPoseEditStatus(`“${selected.name}” (ID: ${selected.presetId}) already has this name.`);
      setPoseEditError(null);
      setPoseEditRenamePresetName(selected.name);
      return;
    }
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before renaming a preset.");
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    setPoseEditStatus(`Renaming “${selected.name}” (ID: ${selected.presetId})…`);
    try {
      const saved = await loadRiggedHandPosePreset(selected.presetId, hashes);
      if (!saved) throw new Error("The selected pose preset was not found.");
      if (saved.name !== selected.name || saved.createdAtUnixMs !== selected.createdAtUnixMs) {
        throw new Error("The selected saved preset changed in another tab. Refresh the editor and retry the rename.");
      }
      const renamed = await replaceRiggedHandPosePreset(selected.presetId, {
        ...saved,
        name: requestedName,
      });
      const refreshed = await refreshRiggedPosePresets(hashes);
      setPoseEditRenamePresetName(renamed.name);
      setPoseEditStatus(refreshed
        ? `Renamed preset ID ${renamed.presetId} to “${renamed.name}”. Its saved pose and creation time were preserved.`
        : `Renamed preset ID ${renamed.presetId} to “${renamed.name}”; the preset list could not be refreshed.`);
    } catch (error) {
      setPoseEditStatus(null);
      if (error instanceof RiggedHandPosePresetError && error.code === "preset-name-conflict") {
        setPoseEditError(`A saved preset already uses that normalized name. Choose a different name; no preset was changed. ${error.message}`);
      } else {
        setPoseEditError(`Selected preset could not be renamed: ${errorMessage(error)}`);
      }
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditPresetBusy, poseEditPresetId, poseEditPresets, poseEditRenamePresetName, refreshRiggedPosePresets]);

  const handlePoseEditPresetDelete = useCallback(async () => {
    const scene = sceneRef.current;
    const selected = poseEditPresets.find(preset => preset.presetId === poseEditPresetId);
    if (!scene || !poseEditActive || !selected || poseEditPresetBusy) return;
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before deleting a preset.");
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    setPoseEditStatus(`Deleting “${selected.name}” (ID: ${selected.presetId})…`);
    try {
      const saved = await loadRiggedHandPosePreset(selected.presetId, hashes);
      if (!saved) throw new Error("The selected pose preset was not found.");
      if (saved.name !== selected.name || saved.createdAtUnixMs !== selected.createdAtUnixMs) {
        throw new Error("The selected saved preset changed in another tab. Refresh the editor and confirm the updated record before deleting it.");
      }
      await deleteRiggedHandPosePreset(selected.presetId);
      const refreshed = await refreshRiggedPosePresets(hashes);
      setPoseEditStatus(refreshed
        ? `Deleted “${saved.name}” (ID: ${saved.presetId}). Other presets were left unchanged.`
        : `Deleted “${saved.name}” (ID: ${saved.presetId}); the preset list could not be refreshed.`);
    } catch (error) {
      setPoseEditStatus(null);
      setPoseEditError(`Selected preset could not be deleted: ${errorMessage(error)}`);
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditPresetBusy, poseEditPresetId, poseEditPresets, refreshRiggedPosePresets]);

  const handlePoseEditPresetImportFile = useCallback(async (file: File) => {
    if (!poseEditActive || poseEditPresetBusy || poseEditBusy || needsReplan) return;
    const scene = sceneRef.current;
    if (!scene) {
      setPoseEditError("The 3D piano scene is not active for importing a hand pose preset.");
      return;
    }
    const hashes = scene.getPoseEditSourceHashes();
    if (!hasVerifiedPoseSourceHashes(hashes)) {
      setPoseEditError("Both loaded hand GLB files must provide verified SHA-256 values before importing.");
      return;
    }
    if (file.size > RIGGED_HAND_POSE_PRESET_MAX_JSON_LENGTH * 4) {
      setPoseEditError(`The selected JSON file exceeds the preset import size limit (${RIGGED_HAND_POSE_PRESET_MAX_JSON_LENGTH} characters).`);
      return;
    }
    setPoseEditPresetBusy(true);
    setPoseEditError(null);
    setPoseEditStatus(`Importing “${file.name || "pose preset JSON"}”…`);
    let importedPreset: RiggedHandPosePreset | null = null;
    try {
      const json = await file.text();
      importedPreset = importRiggedHandPosePresetJson(json, hashes);
      const existingPresets = await listRiggedHandPosePresets(hashes);
      const idConflict = existingPresets.some(preset => preset.presetId === importedPreset!.presetId);
      const normalizedName = importedPreset.name.normalize("NFC").trim().toLowerCase();
      const nameConflict = existingPresets.some(preset => preset.name.normalize("NFC").trim().toLowerCase() === normalizedName);
      if (idConflict || nameConflict) {
        const conflicts = [
          idConflict ? `ID “${importedPreset.presetId}”` : null,
          nameConflict ? `normalized name “${importedPreset.name}”` : null,
        ].filter((value): value is string => value !== null);
        throw new Error(`Import conflicts with an existing saved preset: ${conflicts.join(" and ")}. Change the conflicting ID and/or name in the JSON and try again. No presets were overwritten.`);
      }
      const saved = await saveRiggedHandPosePreset(importedPreset);
      const refreshed = await refreshRiggedPosePresets(hashes);
      if (refreshed) {
        setPoseEditPresetId(saved.presetId);
        setPoseEditRenamePresetName(saved.name);
        setPoseEditStatus(`Imported “${saved.name}” (ID: ${saved.presetId}) as a new saved preset.`);
      } else {
        setPoseEditStatus(`Imported “${saved.name}” (ID: ${saved.presetId}), but the preset list could not be refreshed.`);
      }
    } catch (error) {
      setPoseEditStatus(null);
      if (error instanceof RiggedHandPosePresetError && error.code === "preset-id-conflict") {
        setPoseEditError(`Preset ID “${importedPreset?.presetId ?? "from this file"}” already exists. Change the presetId in the JSON and import again; existing presets were not overwritten.`);
      } else if (error instanceof RiggedHandPosePresetError && error.code === "preset-name-conflict") {
        setPoseEditError(`A saved preset already uses the normalized name “${importedPreset?.name ?? "from this file"}”. Rename it in the JSON and import again; existing presets were not overwritten.`);
      } else {
        setPoseEditError(`Pose preset JSON could not be imported: ${errorMessage(error)}`);
      }
    } finally {
      setPoseEditPresetBusy(false);
    }
  }, [poseEditActive, poseEditBusy, poseEditPresetBusy, needsReplan, refreshRiggedPosePresets]);

  const handlePoseEditPresetChange = useCallback((presetId: string) => {
    setPoseEditPresetId(presetId);
    setPoseEditRenamePresetName(poseEditPresets.find(preset => preset.presetId === presetId)?.name ?? "");
    setPoseEditError(null);
  }, [poseEditPresets]);

  const handleJumpToBookmark = useCallback((id: string) => {
    const bookmark = practiceStateRef.current.bookmarks.find((candidate) => candidate.id === id);
    if (!bookmark) return;
    const currentLoop = practiceStateRef.current.loop;
    const outsideLoop = currentLoop?.enabled &&
      (bookmark.timeSeconds < currentLoop.startSeconds || bookmark.timeSeconds >= currentLoop.endSeconds);
    const jump = () => {
      if (viewModeRef.current === "play_along") {
        if (practiceModeRef.current !== "wait") {
          realtimeSeekRef.current(bookmark.timeSeconds);
          return;
        }
        const engine = playAlongEngineRef.current;
        const eligible = engine?.getSteps()
          .map((step, index) => ({ step, index }))
          .filter(({ step }) => {
            const loop = practiceStateRef.current.loop;
            return !loop?.enabled || (step.timeSeconds >= loop.startSeconds && step.timeSeconds < loop.endSeconds);
          }) ?? [];
        if (eligible.length > 0) {
          const nearest = eligible.reduce((best, candidate) =>
            Math.abs(candidate.step.timeSeconds - bookmark.timeSeconds) < Math.abs(best.step.timeSeconds - bookmark.timeSeconds)
              ? candidate
              : best,
          eligible[0]!);
          engine?.seekToStep(nearest.index);
        } else {
          engine?.seekToStep(0);
        }
      } else {
        handleSeek(bookmark.timeSeconds);
      }
    };
    if (!outsideLoop) {
      jump();
      return;
    }

    const next = { ...practiceStateRef.current, loop: { ...currentLoop, enabled: false } };
    updatePracticeState(next);
    transportRef.current?.setLoop(null);
    playAlongEngineRef.current?.setLoopRange(null);
    realtimeEngineRef.current?.setLoopRange(null);
    setPlayAlongLoopAvailable(true);
    void persistPracticeRecovery(next).catch((error) => {
      onStatusChange({ kind: "error", message: `${dict.practice.title}: ${errorMessage(error)}` });
    }).finally(jump);
  }, [dict.practice.title, handleSeek, onStatusChange, persistPracticeRecovery, updatePracticeState]);

  const handleSpeedChange = useCallback((value: number) => {
    setSpeed(value);
    transportRef.current?.setSpeed(value);
  }, []);

  const handleVolumeChange = useCallback((value: number) => {
    setVolume(value);
    transportRef.current?.setVolume(value);
  }, []);

  const handleAudioFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const generation = ++recordingGenerationRef.current;
    let candidate: SyncedAudioSource | null = null;
    try {
      onStatusChange({ kind: "loading", message: `Decoding ${file.name}…` });
      const context = getAudioContext();
      const decoded = await decodeAudioRecording(file, context);
      if (generation !== recordingGenerationRef.current) return;
      candidate = new SyncedAudioSource(0, 1.0);
      await candidate.attach(decoded, context, getMasterGain());
      if (generation !== recordingGenerationRef.current) { candidate.dispose(); return; }
      const previous = syncedAudioRef.current;
      syncedAudioRef.current = candidate;
      transportRef.current?.setSyncedAudio(candidate);
      previous?.dispose();
      setAudioRecording(decoded);
      setAudioOffset(0);
      onStatusChange({ kind: dirtyRef.current ? "modified" : "saved", message: `Audio recording ready: ${file.name}.` });
    } catch (error) {
      candidate?.dispose();
      if (generation === recordingGenerationRef.current) {
        onStatusChange({ kind: "error", message: `Recording was not replaced: ${errorMessage(error)}` });
      }
    } finally {
      input.value = "";
    }
  }, [onStatusChange]);

  const handleClearAudio = useCallback(() => {
    recordingGenerationRef.current += 1;
    syncedAudioRef.current?.dispose();
    syncedAudioRef.current = null;
    transportRef.current?.setSyncedAudio(null);
    setAudioRecording(null);
    setAudioOffset(0);
    onStatusChange({ kind: dirtyRef.current ? "modified" : "saved", message: "Audio recording removed." });
  }, [onStatusChange]);

  const handleAudioOffsetChange = useCallback((offset: number) => {
    if (!Number.isFinite(offset)) return;
    const bounded = Math.max(-30, Math.min(30, offset));
    setAudioOffset(bounded);
    syncedAudioRef.current?.setOffset(bounded, transportRef.current?.getCurrentTime() ?? currentTimeRef.current, speed);
  }, [speed]);

  const savedProject = useCallback((): SavedProject => {
    if (!document || !analysis.performancePlan || !rawMidiBytes) throw new Error("Project source data is not ready to save.");
    return {
      projectId: analysis.projectId,
      name: projectName,
      updatedAt: Date.now(),
      document,
      fingeringPlan: draftPlan,
      performancePlan: analysis.performancePlan,
      motionPlan: analysis.motionPlan,
      rawMidiBytes,
      profile: activeProfile,
      resources: [analysis.resource],
      sourceContext,
      practiceState,
      ...(playbackOverrides ? { playbackOverrides } : {}),
      ...(normalizedSourceMusicXml ? { sourceMusicXml: normalizedSourceMusicXml } : {}),
    };
  }, [document, analysis, rawMidiBytes, projectName, draftPlan, activeProfile, sourceContext, practiceState, playbackOverrides, normalizedSourceMusicXml]);

  const saveToDatabase = useCallback(async (): Promise<SaveResult> => {
    const identity = { projectId: analysis.projectId, revision: draftPlan.inputRevision, changeToken: editVersionRef.current };
    if (!persistSession) {
      return { status: "blocked", reason: "Temporary lesson sessions cannot be saved as projects.", identity };
    }
    if (needsReplanRef.current || !rawMidiBytes) {
      return { status: "blocked", reason: "Wait for the current calculation before saving the project.", identity };
    }
    let projectCommitted = false;
    const saveEpoch = onBeginProjectSave?.(analysis.projectId) ?? 0;
    onStatusChange({ kind: "saving", message: dict.header.file === "File" ? "Saving project to this browser…" : "Ukládání projektu do prohlížeče…" });
    try {
      const project = savedProject();
      await saveProject(project);
      projectCommitted = true;
      if (editVersionRef.current !== identity.changeToken || needsReplanRef.current ||
          latestStateRef.current.draftPlan.inputRevision !== identity.revision) {
        const reason = "The previous revision was saved, but newer changes still need to be saved.";
        onStatusChange({ kind: "modified", message: reason });
        return { status: "blocked", reason, identity };
      }
      // A restart after an update restores this exact committed session, never an older autosave.
      const current = latestStateRef.current;
      if (!current.document || !current.rawMidiBytes) {
        throw new Error("Current recovery data is not ready to save.");
      }
      autosaveService.schedule({
        ...buildRecoverySnapshot({
          projectName: current.projectName,
          updatedAt: Date.now(),
          document: current.document,
          draftFingeringPlan: current.draftPlan,
          result: current.analysis,
          rawMidiBytes: current.rawMidiBytes,
          profile: current.profile,
          plansState: "valid",
          keyStyle: current.keyStyle,
          sourceContext: current.sourceContext,
          viewMode: current.viewMode,
          sceneView: current.sceneView,
          practiceState: current.practiceState,
          playbackOverrides: current.playbackOverrides,
        }),
        ...(current.sourceMusicXml ? { sourceMusicXml: current.sourceMusicXml } : {}),
      });
      await autosaveService.flush({ throwOnError: true });
      if (editVersionRef.current !== identity.changeToken || needsReplanRef.current) {
        const reason = "New changes were made while saving. Save the latest revision before continuing.";
        onStatusChange({ kind: "modified", message: reason });
        return { status: "blocked", reason, identity };
      }
      dirtyRef.current = false;
      onDirtyChange(false);
      onProjectSaved?.(project.projectId, saveEpoch);
      onStatusChange({ kind: "saved", message: dict.header.file === "File" ? "Project saved to this browser." : "Projekt byl uložen do prohlížeče." });
      return { status: "committed", identity };
    } catch (error) {
      const reason = `${projectCommitted ? "Project saved, but recovery was not committed" : "Project was not saved"}: ${errorMessage(error)}`;
      onStatusChange({ kind: "error", message: reason });
      return { status: "failed", reason, identity };
    }
  }, [rawMidiBytes, savedProject, onDirtyChange, onProjectSaved, onBeginProjectSave, onStatusChange, analysis, draftPlan,
    autosaveService, dict, persistSession]);

  const saveToDatabaseRef = useRef(saveToDatabase);
  useEffect(() => { saveToDatabaseRef.current = saveToDatabase; }, [saveToDatabase]);
  useEffect(() => {
    if (!persistSession) {
      onRegisterSaveHandler(null);
      return;
    }
    onRegisterSaveHandler({
      save: () => saveToDatabaseRef.current(),
      getState: () => ({
        projectId: latestStateRef.current.analysis.projectId,
        revision: latestStateRef.current.draftPlan.inputRevision,
        changeToken: editVersionRef.current,
        dirty: dirtyRef.current,
        pending: needsReplanRef.current,
      }),
    });
    return () => onRegisterSaveHandler(null);
  }, [onRegisterSaveHandler, persistSession]);

  // A project/document change or unmount makes an in-flight export stale; its
  // result must not download or overwrite the current status.
  useEffect(() => () => {
    exportScopeRef.current.cancel();
  }, [analysis.projectId, analysis.revision, document?.revision, draftPlan.planId]);

  const handleExportPackage = useCallback(async (includeSourceMusicXml: boolean) => {
    if (needsReplan || !rawMidiBytes) return;
    try {
      const committed = await runScopedExport(exportScopeRef.current, async () => {
        const json = await exportProjectPackageJson(savedProject(), {
          profiles: [activeProfile],
          resources: [analysis.resource],
          sourceContext,
          includeSourceMusicXml,
          filename: `${projectName.replace(/\.mid(i)?$/i, "")}.pianomotion.json`,
        });
        const safeName = `${projectName.replace(/\.mid(i)?$/i, "")}.pianomotion.json`.replace(/[\\/:*?"<>|]/g, "_");
        return { json, safeName };
      }, ({ json, safeName }) => downloadFile(safeName, json, "application/json"));
      if (!committed) return;
      onStatusChange({ kind: dirtyRef.current ? "modified" : "saved", message: dict.notation.packageExported });
    } catch (error) {
      const message = error instanceof ProjectPackageSizeError
        ? includeSourceMusicXml ? dict.notation.packageTooLargeWithScore : dict.notation.packageTooLarge
        : dict.notation.packageExportFailed;
      onStatusChange({ kind: "error", message });
    }
  }, [needsReplan, rawMidiBytes, savedProject, activeProfile, analysis.resource, sourceContext, projectName, onStatusChange, dict]);

  const handleExportMidi = useCallback(async () => {
    if (needsReplan || !rawMidiBytes || !document || !workerReadyRef.current) return;
    const worker = workerRef.current;
    if (!worker) return;
    const scope = exportScopeRef.current;
    const { controller, isCurrent } = scope.begin();
    onStatusChange({ kind: "loading", message: dict.header.file === "File" ? "Exporting fingered MIDI…" : "Exportování MIDI s prstokladem…" });
    try {
      const request = M1ExportMidiRequestSchema.parse({
        type: "export-midi",
        requestId: crypto.randomUUID(),
        projectId: analysis.projectId,
        revision: document.revision,
        engineVersion,
        midiBytes: rawMidiBytes,
        document,
        fingeringPlan: draftPlan,
      });
      const response = await runWorkerJob(
        request,
        currentWorker => postM1ExportMidiRequest(currentWorker, request),
        message => message.type === "export-midi-result" ? M1ExportMidiResultSchema.parse(message) : undefined,
        controller.signal,
        undefined,
        { worker, terminateOnComplete: false },
      );
      if (!isCurrent()) return;
      const blob = new Blob([response.exportedBytes], { type: "audio/midi" });
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = `${projectName.replace(/\.mid(i)?$/i, "")}.fingered.mid`;
      anchor.click();
      URL.revokeObjectURL(url);
      onStatusChange(fingeredMidiExportStatus(response.markedCount, response.diagnostics, dirtyRef.current));
    } catch (error) {
      if (!isCurrent()) return;
      onStatusChange({ kind: "error", message: `Fingered MIDI export failed: ${errorMessage(error)}` });
    } finally {
      scope.finish(controller);
    }
  }, [needsReplan, rawMidiBytes, document, analysis.projectId, engineVersion, draftPlan, projectName, onStatusChange, dict]);

  const handleDiagnosticNote = useCallback((noteId: string) => {
    const note = document?.notes.find(candidate => candidate.noteId === noteId);
    if (!note) return;
    editorBridgeRef.current?.setSelection([noteId]);
    playIntentRef.current = false;
    bufferingPausedRef.current = false;
    setIsBuffering(false);
    transportRef.current?.pause();
    sceneRef.current?.setEditorViewTime(note.startSeconds);
    handleViewModeChange("editor");
  }, [document, handleViewModeChange]);

  const handleReturnToPlayhead = useCallback(() => sceneRef.current?.setEditorViewTime(null), []);
  const handleRetryCalculation = useCallback(() => {
    motionErrorRef.current = null;
    playIntentRef.current = false;
    bufferingPausedRef.current = false;
    setIsBuffering(false);
    setForceReplan(value => value + 1);
    setWorkerEpoch(value => value + 1);
    setRebuildMessage("Retrying calculation…");
    onStatusChange({ kind: "calculating", message: "Retrying the current fingering and performance…" });
  }, [onStatusChange]);

  const poseEditorPanelProps = useMemo<RiggedPoseEditorPanelProps>(() => ({
    active: poseEditActive,
    canEnter: poseEditCanEnter,
    is3DMode: poseEdit3DActive,
    modelMatches: poseEditModelMatches,
    entryMessage: poseEditEntryMessage,
    busy: poseEditBusy || poseEditPresetBusy || needsReplan,
    timepoints: poseEditTimepoints,
    availabilityById: poseEditAvailabilityById,
    selectedTimepointId: poseEditTimepointId,
    selectedSide: poseEditSide,
    selectedBoneName: poseEditBoneName,
    fingerFilter: poseEditFingerFilter,
    transformMode: poseEditTransformMode,
    undoAvailable: poseEditUndoAvailable,
    draftCount: poseEditDraftCount,
    sampleSources: poseEditSampleSources,
    sourceHashesVerified: poseEditSourceHashesVerified,
    presets: poseEditPresets,
    selectedPresetId: poseEditPresetId,
    presetName: poseEditPresetName,
    renamePresetName: poseEditRenamePresetName,
    status: poseEditStatus,
    error: poseEditError,
    onEnter: () => { void handlePoseEditEnter(); },
    onCancel: () => { void handlePoseEditCancel(); },
    onSeek: index => { void handlePoseEditSeek(index); },
    onSideChange: handlePoseEditSideChange,
    onSelectWholeHand: handlePoseEditSelectWholeHand,
    onFingerFilterChange: handlePoseEditFilterChange,
    onTransformModeChange: handlePoseEditTransformModeChange,
    onUndo: handlePoseEditUndo,
    onReset: handlePoseEditReset,
    onPresetNameChange: setPoseEditPresetName,
    onPresetChange: handlePoseEditPresetChange,
    onRenamePresetNameChange: setPoseEditRenamePresetName,
    onSavePreset: () => { void handlePoseEditPresetSave(); },
    onApplyPreset: () => { void handlePoseEditPresetApply(); },
    onExportPreset: () => { void handlePoseEditPresetExport(); },
    onImportPresetFile: handlePoseEditPresetImportFile,
    onRenamePreset: () => { void handlePoseEditPresetRename(); },
    onReplacePreset: () => { void handlePoseEditPresetReplace(); },
    onDeletePreset: () => { void handlePoseEditPresetDelete(); },
  }), [poseEditActive, poseEditCanEnter, poseEdit3DActive, poseEditModelMatches, poseEditEntryMessage, poseEditBusy, poseEditPresetBusy, needsReplan,
    poseEditTimepoints, poseEditAvailabilityById, poseEditTimepointId, poseEditSide, poseEditBoneName, poseEditFingerFilter,
    poseEditTransformMode, poseEditUndoAvailable, poseEditDraftCount, poseEditSampleSources, poseEditSourceHashesVerified,
    poseEditPresets, poseEditPresetId, poseEditPresetName, poseEditRenamePresetName, poseEditStatus, poseEditError, handlePoseEditEnter, handlePoseEditCancel,
    handlePoseEditSeek, handlePoseEditSideChange, handlePoseEditFilterChange, handlePoseEditTransformModeChange, handlePoseEditUndo,
    handlePoseEditSelectWholeHand, handlePoseEditPresetChange,
    handlePoseEditReset, handlePoseEditPresetSave, handlePoseEditPresetApply, handlePoseEditPresetExport, handlePoseEditPresetImportFile,
    handlePoseEditPresetRename, handlePoseEditPresetReplace, handlePoseEditPresetDelete]);

  const accompanimentTrackNames = (programs: number[]) => [...new Set(accompanimentPlan.tracks
    .filter(track => programs.includes(track.program)).map(track => track.name))].join(", ") ||
    `GM programs ${programs.map(program => program + 1).join(", ")}`;
  const hasGmBacking = activeOutputId === "soundfont" || activeOutputId === "lune";
  const accompanimentFallbackLabel = hasGmBacking && viewMode !== "play_along"
    ? `${soundfontBuiltinPrograms.length > 0 ? `; built-in GM: ${accompanimentTrackNames(soundfontBuiltinPrograms)} (${BUILTIN_SOUNDFONT_NAME})` : ""}${soundfontFallbackPrograms.length > 0 ? `; synth fallback: ${accompanimentTrackNames(soundfontFallbackPrograms)}` : ""}${soundfontBuiltinFailure ? `; built-in GM unavailable: ${soundfontBuiltinFailure}` : ""}`
    : "";
  const primaryAccompanimentTracks = [...new Set(accompanimentPlan.tracks
    .filter(track => !soundfontFallbackPrograms.includes(track.program) && !soundfontBuiltinPrograms.includes(track.program))
    .map(track => track.name))];
  const soundfontBackingSources = [
    ...(primaryAccompanimentTracks.length > 0
      ? [`${activeOutputId === "lune" || activeSoundfontAssetId === BUILTIN_SOUNDFONT_ID ? BUILTIN_SOUNDFONT_NAME : "Local SoundFont"} (${primaryAccompanimentTracks.join(", ")})`] : []),
    ...(soundfontBuiltinPrograms.length > 0 ? [BUILTIN_SOUNDFONT_NAME] : []),
    ...(soundfontFallbackPrograms.length > 0 ? ["built-in synth"] : []),
  ].join(" + ");
  const accompanimentOutputLabel = viewMode !== "play_along" && accompanimentPlan.tracks.length > 0
    ? `; backing: ${hasGmBacking
      ? soundfontBackingSources
      : "built-in synth"}`
    : "";

  const inspector = useCallback((tab: InspectorTab) => (
    <StudioInspector
      tab={tab}
      idPrefix={lessonMode ? "lesson-" : ""}
      result={analysis}
      profile={activeProfile}
      settings={settings}
      keyStyle={keyStyle}
      audioRecording={audioRecording}
      audioOffset={audioOffset}
      poseEditor={poseEditModelMatches ? poseEditorPanelProps : undefined}
      playbackOverrides={playbackOverrides}
      onPlaybackOverridesChange={handlePlaybackOverridesChange}
      onHallChange={patch => {
        setSettings(previous => ({ ...previous, ...patch }));
        void updateSettingsPersisted(patch).catch(error => {
          const { hallEnabled, pianoHall, backingHall } = getSettings();
          setSettings(previous => ({ ...previous, hallEnabled, pianoHall, backingHall }));
          onStatusChange({ kind: "error", message: errorMessage(error) });
        });
      }}
      audioOutputLabel={playbackError ? `Playback unavailable: ${playbackError}` : `${preparingSamples ? "Preparing SoundFont samples; currently active: " : preparingOutput ? "Preparing selected output; currently active: " : "Active output: "}${activeOutputId === "lune" ? `Lune II Live (${activeLuneQuality})` : activeOutputId === "synth" ? "Built-in synthesizer" : activeOutputId === "soundfont" ? (activeSoundfontAssetId === BUILTIN_SOUNDFONT_ID ? BUILTIN_SOUNDFONT_NAME : "Local SoundFont") : "External MIDI device"}${accompanimentOutputLabel}${accompanimentFallbackLabel}`}
      midiInputStatus={midiInputStatus}
      onConnectMidi={() => { void getSharedWebMidiInputManager().requestPermissionFromUserGesture(); }}
      onMidiInputDeviceChange={deviceId => { getSharedWebMidiInputManager().selectDevice(deviceId); }}
      sourceName={projectName}
      busy={needsReplan}
      developerTools={developerTools}
      difficultyReport={editorReport?.difficulty}
      planDiagnostics={editorReport?.diagnostics}
      calculationError={status.kind === "error" ? status.details ?? status.message : undefined}
      canRetryCalculation={status.kind === "error" && (needsReplan || Boolean(motionErrorRef.current))}
      onRetryCalculation={handleRetryCalculation}
      onSelectNote={handleDiagnosticNote}
      onKeyStyleChange={handleKeyStyleChange}
      onSkinStyleChange={(style: SkinStyleSetting) => {
        void updateSettingsPersisted({ skinStyle: style }).catch(error => {
          onStatusChange({ kind: "error", message: `Hand style preference was not saved: ${errorMessage(error)}` });
        });
      }}
      onStageAppearanceChange={handleStageAppearanceChange}
      onCalculationEngineChange={(engine: CalculationEngine) => {
        void updateSettingsPersisted({ calculationEngine: engine }).catch(error => {
          onStatusChange({ kind: "error", message: `Calculation engine preference was not saved: ${errorMessage(error)}` });
        });
      }}
      activeCalculationEngine={activeCalculationEngine}
      onOpenPianist={onOpenPianist}
      onAudioFileChange={event => void handleAudioFileChange(event)}
      onClearAudio={handleClearAudio}
      onAudioOffsetChange={handleAudioOffsetChange}
      staffQuantization={staffQuantization}
      onStaffQuantizationChange={(mode) => updateStaffPreference({ staffQuantization: mode })}
      staffShowFingers={staffFingeringMode !== "off"}
      onStaffShowFingersChange={(enabled) => updateStaffPreference({ staffFingeringMode: enabled ? "key" : "off" })}
      staffShowNoteNames={staffShowNoteNames}
      onStaffShowNoteNamesChange={setStaffShowNoteNames}
      accompanimentTracks={viewMode === "play_along" ? [] : accompanimentPlan.tracks}
      accompanimentEnabled={accompanimentEnabled}
      accompanimentVolume={accompanimentVolume}
      onToggleAccompaniment={() => setAccompanimentEnabled(value => !value)}
      onAccompanimentVolumeChange={setAccompanimentVolume}
    />
  ), [analysis, activeProfile, settings, playbackOverrides, handlePlaybackOverridesChange, keyStyle, audioRecording, audioOffset, poseEditModelMatches, poseEditorPanelProps, projectName, needsReplan, developerTools,
    editorReport, handleDiagnosticNote, handleKeyStyleChange, onOpenPianist, handleAudioFileChange, handleClearAudio,
    handleAudioOffsetChange, handleRetryCalculation, handleStageAppearanceChange, onStatusChange, status, preparingOutput, preparingSamples, activeOutputId, activeLuneQuality, activeSoundfontAssetId, activeCalculationEngine, playbackError,
    staffQuantization, staffFingeringMode, updateStaffPreference, staffShowNoteNames, accompanimentPlan.tracks, accompanimentEnabled, accompanimentVolume, viewMode,
    accompanimentFallbackLabel, accompanimentOutputLabel, midiInputStatus, lessonMode]);

  const editorState = <FingeringEditor
    document={document ?? result.document!}
    initialFingeringPlan={draftPlan}
    active={viewMode === "editor"}
    showDiagnostics={false}
    externalScene
    assignmentControlsHost={assignmentControlsHost}
    onFingeringPlanChange={handlePlanChange}
    onDiagnosticsChange={setEditorReport}
    onSceneBridgeChange={onSceneBridgeChange}
  />;
  const editActions = editorBridge ? {
    canUndo: editorBridge.canUndo,
    canRedo: editorBridge.canRedo,
    undo: editorBridge.undo,
    redo: editorBridge.redo,
  } : undefined;
  const handleToggle3DView = useCallback((enabled: boolean) => {
    if (poseEditActive && !enabled) {
      setPoseEditError("Cancel hand pose editing before switching to the 2D piano view.");
      return;
    }
    try {
      if (enabled && viewModeRef.current === "editor") {
        viewModeRef.current = "performance";
        setViewMode("performance");
        onViewModeChange("performance");
        sceneRef.current?.setFingeringEditor({
          active: false,
          playing: isPlaying,
          plan: editorBridge?.plan ?? draftPlan,
          selectedNoteIds: new Set<string>(),
        });
      }
      is3DViewRef.current = enabled;
      setIs3DView(enabled);
      sceneRef.current?.set3DMode(enabled && viewModeRef.current !== "editor");
    } catch (error) {
      is3DViewRef.current = false;
      setIs3DView(false);
      onStatusChange({ kind: "error", message: `3D is unavailable; the 2D workspace remains active. ${errorMessage(error)}` });
    }
  }, [isPlaying, editorBridge, draftPlan, onViewModeChange, onStatusChange, poseEditActive]);

  const persistLearnCamera = useCallback((preset: Camera3DPreset, customCameraId: string | null) => {
    if (!lessonMode) return;
    const learnCameraView = { preset, customCameraId };
    setSettings((previous) => ({ ...previous, learnCameraView }));
    void updateSettingsPersisted({ learnCameraView }).catch(() => {
      // Non-fatal preference persistence failure; keep active view responsive.
    });
  }, [lessonMode]);

  const handleCamera3DPresetChange = useCallback((preset: Camera3DPreset) => {
    camera3DPresetRef.current = preset;
    activeCustomCameraIdRef.current = null;
    initialCustomCameraViewRef.current = null;
    setActiveCustomCameraId(null);
    setCamera3DPreset(preset);
    sceneRef.current?.setCamera3DPreset(preset);
    persistLearnCamera(preset, null);
  }, [persistLearnCamera]);

  const handleToggleAutoFitActiveKeys = useCallback((enabled: boolean) => {
    autoFitActiveKeysRef.current = enabled;
    setSettings((previous) => ({ ...previous, autoFitActiveKeys: enabled }));
    if (enabled && activeCustomCameraIdRef.current !== null) {
      activeCustomCameraIdRef.current = null;
      initialCustomCameraViewRef.current = null;
      setActiveCustomCameraId(null);
      sceneRef.current?.setAutoFitActiveKeys(true);
      sceneRef.current?.setCamera3DPreset(camera3DPresetRef.current);
      persistLearnCamera(camera3DPresetRef.current, null);
    } else {
      sceneRef.current?.setAutoFitActiveKeys(enabled);
    }
    void updateSettingsPersisted({ autoFitActiveKeys: enabled }).catch(() => {
      // Non-fatal preference persistence failure.
    });
  }, [persistLearnCamera]);

  const handleResetLearnCamera = useCallback(() => {
    const preset = DEFAULT_LEARN_CAMERA_VIEW.preset;
    camera3DPresetRef.current = preset;
    activeCustomCameraIdRef.current = null;
    initialCustomCameraViewRef.current = null;
    setActiveCustomCameraId(null);
    setCamera3DPreset(preset);
    sceneRef.current?.setCamera3DPreset(preset);
    persistLearnCamera(preset, null);
  }, [persistLearnCamera]);

  const handleSelectCustomCameraView = useCallback((id: string) => {
    const found = settings.customCameraViews.find((view) => view.id === id);
    if (!found) return;
    camera3DPresetRef.current = found.view.preset;
    activeCustomCameraIdRef.current = found.id;
    initialCustomCameraViewRef.current = found.view;
    setCamera3DPreset(found.view.preset);
    setActiveCustomCameraId(found.id);
    sceneRef.current?.setCustomCamera3DView(found.view);
    persistLearnCamera(found.view.preset, found.id);
  }, [settings.customCameraViews, persistLearnCamera]);

  const handleSaveCustomCameraView = useCallback((rawName: string) => {
    const liveView = sceneRef.current?.getCamera3DViewState();
    if (!liveView) return;
    const existing = settings.customCameraViews;
    if (existing.length >= MAX_CUSTOM_CAMERA_VIEWS) return;
    const name = normalizeCustomCameraName(rawName) || `View ${existing.length + 1}`;
    const nextEntry: CustomCameraView = {
      id: createCustomCameraViewId(),
      name,
      view: {
        ...liveView,
        position: [liveView.position[0], liveView.position[1], liveView.position[2]],
        target: [liveView.target[0], liveView.target[1], liveView.target[2]],
      },
    };
    const nextViews = [...existing, nextEntry];
    const learnPatch = lessonMode
      ? { learnCameraView: { preset: nextEntry.view.preset, customCameraId: nextEntry.id } }
      : {};
    setSettings((previous) => ({ ...previous, customCameraViews: nextViews, ...learnPatch }));
    activeCustomCameraIdRef.current = nextEntry.id;
    initialCustomCameraViewRef.current = nextEntry.view;
    setActiveCustomCameraId(nextEntry.id);
    sceneRef.current?.setCustomCamera3DView(nextEntry.view);
    void updateSettingsPersisted({ customCameraViews: nextViews, ...learnPatch }).catch((error) => {
      onStatusChange({ kind: "warning", message: `Custom view could not be saved: ${errorMessage(error)}` });
    });
  }, [settings.customCameraViews, lessonMode, onStatusChange]);

  const handleUpdateCustomCameraView = useCallback((id: string) => {
    const liveView = sceneRef.current?.getCamera3DViewState();
    if (!liveView) return;
    const updatedView: Camera3DViewState = {
      ...liveView,
      position: [liveView.position[0], liveView.position[1], liveView.position[2]],
      target: [liveView.target[0], liveView.target[1], liveView.target[2]],
    };
    const nextViews = settings.customCameraViews.map((entry) =>
      entry.id === id ? { ...entry, view: updatedView } : entry,
    );
    const learnPatch = lessonMode
      ? { learnCameraView: { preset: updatedView.preset, customCameraId: id } }
      : {};
    setSettings((previous) => ({ ...previous, customCameraViews: nextViews, ...learnPatch }));
    camera3DPresetRef.current = updatedView.preset;
    activeCustomCameraIdRef.current = id;
    initialCustomCameraViewRef.current = updatedView;
    setCamera3DPreset(updatedView.preset);
    setActiveCustomCameraId(id);
    sceneRef.current?.setCustomCamera3DView(updatedView);
    void updateSettingsPersisted({ customCameraViews: nextViews, ...learnPatch }).catch((error) => {
      onStatusChange({ kind: "warning", message: `Custom view could not be updated: ${errorMessage(error)}` });
    });
  }, [settings.customCameraViews, lessonMode, onStatusChange]);

  const handleRenameCustomCameraView = useCallback((id: string, rawName: string) => {
    const name = normalizeCustomCameraName(rawName);
    if (!name) return;
    const nextViews = settings.customCameraViews.map((entry) =>
      entry.id === id ? { ...entry, name } : entry,
    );
    setSettings((previous) => ({ ...previous, customCameraViews: nextViews }));
    void updateSettingsPersisted({ customCameraViews: nextViews }).catch((error) => {
      onStatusChange({ kind: "warning", message: `Custom view could not be renamed: ${errorMessage(error)}` });
    });
  }, [settings.customCameraViews, onStatusChange]);

  const handleDeleteCustomCameraView = useCallback((id: string) => {
    const nextViews = settings.customCameraViews.filter((entry) => entry.id !== id);
    const clearedLearn = lessonMode && settings.learnCameraView.customCameraId === id
      ? { learnCameraView: { preset: camera3DPresetRef.current, customCameraId: null } }
      : {};
    setSettings((previous) => ({ ...previous, customCameraViews: nextViews, ...clearedLearn }));
    if (activeCustomCameraIdRef.current === id) {
      activeCustomCameraIdRef.current = null;
      initialCustomCameraViewRef.current = null;
      setActiveCustomCameraId(null);
    }
    void updateSettingsPersisted({ customCameraViews: nextViews, ...clearedLearn }).catch((error) => {
      onStatusChange({ kind: "warning", message: `Custom view could not be deleted: ${errorMessage(error)}` });
    });
  }, [settings.customCameraViews, settings.learnCameraView.customCameraId, lessonMode, onStatusChange]);

  const [countInEnabled, setCountInEnabled] = useState(false);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [countInBeat, setCountInBeat] = useState<number | null>(null);
  const countInTimerRef = useRef<number | null>(null);
  const lastMetronomeBeatRef = useRef<number | null>(null);

  const firstTempoMpqn = document?.tempoMap?.[0]?.microsecondsPerQuarterNote;
  const pieceBpm = firstTempoMpqn ? Math.max(20, Math.min(300, Math.round(60_000_000 / firstTempoMpqn))) : 120;
  const detectedMidiTimeSignature = useMemo(
    () => extractMidiTimeSignature(rawMidiBytes),
    [rawMidiBytes],
  );
  const effectiveTimeSignature = useMemo(
    () => resolveEffectiveTimeSignature(staffTimeSignatureOverride, detectedMidiTimeSignature),
    [staffTimeSignatureOverride, detectedMidiTimeSignature],
  );
  const pieceBeatsPerBar = effectiveTimeSignature.beatsPerBar;
  const pieceBeatType = effectiveTimeSignature.beatType;
  const pieceQuarterNotesPerBar = quarterNotesPerBar(effectiveTimeSignature);
  const pieceHarmony = useMemo(
    () => analyzePieceHarmony(document?.notes ?? [], { bpm: pieceBpm, beatsPerBar: pieceQuarterNotesPerBar }),
    [document?.notes, pieceBpm, pieceQuarterNotesPerBar],
  );
  const staffNotationModel = useMemo(
    () =>
      buildStaffNotation(document?.notes ?? [], {
        bpm: pieceBpm,
        beatsPerBar: pieceBeatsPerBar,
        beatType: pieceBeatType,
        key: pieceHarmony.key ? { tonic: pieceHarmony.key.tonic, mode: pieceHarmony.key.mode } : null,
        quantizationMode: staffQuantization,
        tempoMap: document?.tempoMap,
        fingeringMode: staffFingeringMode,
        fingeringAssignments: draftPlan.assignments.map((assignment) => ({
          noteId: assignment.noteId,
          hand: assignment.hand,
          finger: assignment.finger,
          isManual: assignment.fingerMode === "manual",
        })),
      }),
    [document?.notes, document?.tempoMap, pieceBpm, pieceBeatsPerBar, pieceBeatType, pieceHarmony.key, staffQuantization, staffFingeringMode, draftPlan.assignments],
  );
  const practiceTempoTimeline = useMemo(() => TempoTimeline.fromTempoMap(document?.tempoMap, pieceBpm),
    [document?.tempoMap, pieceBpm]);
  const musicXmlMeasureSpans = useMemo(() => {
    if (!normalizedSourceMusicXml) return null;
    const original = applyFingeringOverlayToMusicXml(normalizedSourceMusicXml, [], practiceTempoTimeline, "off");
    return original.ok ? original.measureSpans : null;
  }, [normalizedSourceMusicXml, practiceTempoTimeline]);
  const fallbackMeasureSpans = musicXmlMeasureSpans ? null : staffNotationModel.measureSpans;
  const practiceMeasures = useMemo(() => {
    const spans = musicXmlMeasureSpans ?? fallbackMeasureSpans ?? [];
    return spans.map(({ number, startSeconds, endSeconds }) => ({
      measureNumber: number, startSeconds, endSeconds,
    }));
  }, [musicXmlMeasureSpans, fallbackMeasureSpans]);
  const [weakPractice, setWeakPractice] = useState<{
    projectId: string;
    ranges: readonly WeakMeasureRange[];
    index: number;
  } | null>(null);
  const activeWeakPractice = weakPractice && weakPractice.projectId === analysis.projectId && viewMode === "play_along"
    ? weakPractice
    : null;
  const weakRange = activeWeakPractice?.ranges[activeWeakPractice.index] ?? null;
  const isRealtimePractice = viewMode === "play_along" && practiceMode !== "wait";
  useLayoutEffect(() => {
    lessonBars.current = practiceMeasures;
    if (lessonMode) lessonBarAt(currentTimeRef.current);
  }, [lessonMode, lessonBarAt, practiceMeasures]);
  useEffect(() => {
    if (lessonMode) sceneRef.current?.setLessonHand(viewMode === "play_along" ? playAlongHandMode : lessonHand ?? "both");
  }, [lessonMode, lessonHand, playAlongHandMode, viewMode, sceneRevision]);
  const [drill, setDrill] = useState<{startSeconds: number; endSeconds: number} | null>(null);
  const drillReturn = useRef<LearnActionDetail | null>(null);
  const realtimeLoop = (drill && practiceMode !== "wait" ? drill : null) ?? weakRange ?? activePlayAlongLoop;
  const effectiveWaitLoop = (drill && practiceMode === "wait" ? drill : null) ?? activePlayAlongLoop;
  useEffect(() => {
    const engine = playAlongEngineRef.current;
    if (!engine) return;
    learnPassTrackerRef.current.configure(engine.getSteps(), effectiveWaitLoop);
    engine.setLoopRange(effectiveWaitLoop);
    setPlayAlongLoopAvailable(engine.hasEligibleLoopSteps());
  }, [effectiveWaitLoop]);
  const realtime = useRealtimePractice(realtimeEngineRef, {
    projectId: analysis.projectId,
    enabled: !suspended && isRealtimePractice && !libraryOpen && !needsReplan,
    mode: practiceMode,
    notes: document?.notes,
    fingeringPlan: draftPlan,
    performancePlan: analysis.performancePlan,
    measures: practiceMeasures,
    handMode: playAlongHandMode,
    autoPlayOtherHand,
    bpm: pieceBpm,
    tempoTimeline: practiceTempoTimeline,
    loopRange: realtimeLoop,
    callbacks: {
      onNoteGraded: lessonMode ? grade => {
        window.dispatchEvent(new CustomEvent("lesson-hit", { detail: {
          grade: grade.grade, pitch: grade.pitch, bar: grade.measureNumber, offset: grade.offsetMs ?? undefined,
        } }));
      } : undefined,
      onLessonPassComplete: lessonMode ? (summary) => {
        if (drill) {
          if (summary.totalExpected > 0 && !summary.wrongCount && !summary.missedCount && summary.rhythmAccuracyPercent >= 80) {
            queueMicrotask(() => sendLearnAction("exit-drill"));
          }
          return;
        }
        const engine = realtimeEngineRef.current;
        if (!engine || engine.getLoopRange() ||
            !engine.isFullTempoPass(summary.totalExpected, lessonSpeed.current) ||
            engine.getHandMode() !== (lessonHand ?? "both")) return;
        const { success, notes, rhythm } = scoreLessonRun(summary);
        emitLearnPass(success, { speed: engine.getSpeed(), mode: summary.mode, notes, rhythm });
      } : undefined,
      onTimeChange: (time) => {
        playAlongTimeRef.current = time;
        const last = realtimePrefetchTimeRef.current;
        if (time < last || time - last >= 2) {
          realtimePrefetchTimeRef.current = time;
          transportRef.current?.prefetchWindowAt(time, 8);
        }
      },
      onActiveTargetsChange: (targets) => {
        micInputRef.current?.setScoreContext(
          targets.size > 0 ? { expectedPitches: Array.from(targets.keys()) } : null,
        );
        const displayTargets = practiceModeRef.current === "perform"
          ? new Map<number, KeyPressInfo>()
          : targets;
        realtimeTargetsRef.current = displayTargets;
        sceneRef.current?.setPlayAlongState(
          displayTargets,
          wrongPitchesRef.current.size > 0 ? new Set(wrongPitchesRef.current) : null,
        );
      },
      onMetronomeBeat: (accent) => {
        playMetronomeClick({
          accent,
          volume: computeEffectiveMetronomeVolume(volume, settings.metronomeVolume),
          timbre: settings.metronomeTimbre,
        });
        micInputRef.current?.notifyMetronomeClick();
      },
      onPlayNote: (pitch, velocity, id) => {
        try { transportRef.current?.getOutput()?.noteOn(id ?? `practice-${pitch}`, pitch, velocity, 0); }
        catch { /* The output can disconnect during practice. */ }
      },
      onStopNote: (pitch, id) => {
        try { transportRef.current?.getOutput()?.noteOff(id ?? `practice-${pitch}`, pitch, 0); }
        catch { /* The output can disconnect during practice. */ }
      },
      onWrongNote: (pitch, _time, bar, expected) => {
        if (lessonMode) window.dispatchEvent(new CustomEvent("lesson-hit", {
          detail: { grade: "wrong", pitch, expected, bar },
        }));
        if (wrongNoteTimerRef.current !== null) {
          clearTimeout(wrongNoteTimerRef.current);
        }
        wrongPitchesRef.current.add(pitch);
        setStaffWrongNote({ pitch, id: ++wrongNoteSeqRef.current });
        sceneRef.current?.setPlayAlongState(
          realtimeTargetsRef.current,
          new Set(wrongPitchesRef.current),
        );
        wrongNoteTimerRef.current = setTimeout(() => {
          wrongNoteTimerRef.current = null;
          setStaffWrongNote(null);
        }, 650);
        const prevPitchTimer = wrongPitchTimersRef.current.get(pitch);
        if (prevPitchTimer !== undefined) {
          clearTimeout(prevPitchTimer);
        }
        wrongPitchTimersRef.current.set(pitch, setTimeout(() => {
          wrongPitchTimersRef.current.delete(pitch);
          wrongPitchesRef.current.delete(pitch);
          if (realtimeEngineRef.current) {
            sceneRef.current?.setPlayAlongState(
              realtimeTargetsRef.current,
              wrongPitchesRef.current.size > 0 ? new Set(wrongPitchesRef.current) : null,
            );
          }
        }, 650));
      },
    },
  });
  useEffect(() => {
    realtimeStateRef.current = realtime.state;
    wakeRenderLoopRef.current?.(450);
  }, [realtime.state]);
  const clearWeakPractice = () => {
    if (!weakPractice) return;
    realtimeEngineRef.current?.stop();
    realtimeEngineRef.current?.setLoopRange(activePlayAlongLoop);
    setWeakPractice(null);
  };
  const selectPracticeMode = (mode: PlayAlongPracticeMode) => {
    if (mode === practiceMode) return;
    realtimeEngineRef.current?.stop();
    playAlongEngineRef.current?.stop();
    wrongPitchesRef.current.clear();
    clearStaffWrongNote();
    clearWeakPractice();
    realtime.clearResults();
    realtime.changeSpeed(lessonMode ? 1 : mode === "flow" ? 0.6 : 1);
    if (mode !== "wait") realtime.setMetronome(mode === "flow");
    practiceModeRef.current = mode;
    setPracticeMode(mode);
  };
  const startRealtimePractice = (time?: number) => {
    if (lessonMode) {
      if (!drillRef.current) {
        lessonSpeed.current = realtimeEngineRef.current?.getSpeed() ?? realtime.speed;
      }
      window.dispatchEvent(new Event("lesson-clear"));
    }
    realtimePrefetchTimeRef.current = -Infinity;
    void resumeAudioContext().catch(() => undefined);
    realtime.start(time);
  };
  const toggleRealtimePractice = () => {
    const engine = realtimeEngineRef.current;
    if (!engine || libraryOpenRef.current) return;
    const state = engine.getState();
    if (state === "playing") engine.pause();
    else if (state === "count_in") engine.stop();
    else if (state === "paused") engine.resume();
    else {
      const time = engine.getCurrentTime();
      const loop = engine.getLoopRange();
      const withinLoop = !loop || (time >= loop.startSeconds && time < loop.endSeconds);
      startRealtimePractice(state === "idle" && withinLoop ? time : undefined);
    }
  };
  useLayoutEffect(() => {
    realtimeSeekRef.current = realtime.seek;
    realtimeToggleRef.current = toggleRealtimePractice;
  });

  const practiceWeakRange = (ranges: readonly WeakMeasureRange[], index: number) => {
    const range = ranges[index];
    const engine = realtimeEngineRef.current;
    if (!range || !engine) return;
    const loop = PracticeLoopSchema.safeParse({
      startSeconds: range.startSeconds,
      endSeconds: Math.min(range.endSeconds, practiceDuration),
      enabled: true,
    });
    if (!loop.success) return;
    setWeakPractice({
      projectId: analysis.projectId,
      ranges: ranges.map((item, i) => i === index ? { ...item, endSeconds: loop.data.endSeconds } : item),
      index,
    });
    engine.setLoopRange(loop.data);
    startRealtimePractice(loop.data.startSeconds);
  };
  const jumpToPracticeMeasure = (measureNumber: number) => {
    const measure = practiceMeasures.find((value) => value.measureNumber === measureNumber);
    if (measure) handleSeek(measure.startSeconds);
  };
  const visiblePracticeLoop = isRealtimePractice && weakRange
    ? { startSeconds: weakRange.startSeconds, endSeconds: weakRange.endSeconds, enabled: true }
    : practiceState.loop;
  const documentNotes = document?.notes;
  const prePlayBrief = useMemo(
    () =>
      isPrePlayBriefOpen
        ? buildPrePlayBrief({
            notes: documentNotes ?? [],
            measures: practiceMeasures,
            harmony: pieceHarmony,
            fingeringPlan: draftPlan,
            bpm: pieceBpm,
            beatsPerBar: pieceBeatsPerBar,
            beatType: pieceBeatType,
            fifths: staffNotationModel.fifths,
          })
        : null,
    [
      isPrePlayBriefOpen,
      documentNotes,
      practiceMeasures,
      pieceHarmony,
      draftPlan,
      pieceBpm,
      pieceBeatsPerBar,
      pieceBeatType,
      staffNotationModel.fifths,
    ],
  );
  useEffect(() => {
    if (!realtime.summary || lastRecordedSummaryAtRef.current === realtime.summary.completedAt) {
      return;
    }
    lastRecordedSummaryAtRef.current = realtime.summary.completedAt;
    let live = true;
    void recordMeasureHeatmapToFsrs({
      projectId: analysis.projectId,
      projectName,
      measureStats: realtime.heatmap,
      nowMs: realtime.summary.completedAt,
    })
      .then(() => loadFsrsCards(analysis.projectId))
      .then((cards) => {
        if (live) setFsrsCards(cards);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [realtime.summary, realtime.heatmap, analysis.projectId, projectName]);
  const handlePracticeFsrsCard = useCallback((card: FsrsMeasureCard) => {
    const startSeconds = Math.max(0, Math.min(card.startSeconds, Math.max(0, practiceDuration - 0.1)));
    const endSeconds = Math.min(practiceDuration, Math.max(card.endSeconds, startSeconds + 0.1));
    const loop = PracticeLoopSchema.safeParse({
      startSeconds,
      endSeconds,
      enabled: true,
    });
    if (!loop.success) return;
    setWeakPractice(null);
    commitPracticeLoop(loop.data);
    if (viewMode !== "play_along") {
      handleViewModeChange("play_along");
    }
    if (practiceModeRef.current === "wait") {
      playAlongEngineRef.current?.seekToTime(loop.data.startSeconds);
    } else {
      realtimeSeekRef.current(loop.data.startSeconds);
    }
  }, [commitPracticeLoop, handleViewModeChange, practiceDuration, viewMode]);
  const handleRemoveFsrsCard = useCallback((cardId: string) => {
    void removeFsrsCard(cardId)
      .then(() => loadFsrsCards(analysis.projectId))
      .then(setFsrsCards)
      .catch(() => undefined);
  }, [analysis.projectId]);
  const studyMaskActive = isPlaying || (
    viewMode === "play_along" &&
    (practiceMode === "wait"
      ? (playAlongState === "waiting" || playAlongState === "held")
      : realtime.state === "playing")
  );
  const sparseStaffNotes = useMemo<SparseFingeringNote[]>(() => {
    const notes = documentNotes ?? [];
    if (notes.length === 0) return [];
    const assignmentById = new Map(
      draftPlan.assignments.map((assignment) => [assignment.noteId, assignment]),
    );
    return notes.map((note) => {
      const assignment = assignmentById.get(note.noteId);
      return {
        noteId: note.noteId,
        pitch: note.pitch,
        startSeconds: note.startSeconds,
        endSeconds: note.endSeconds,
        hand: assignment?.hand ?? note.hand,
        finger: assignment ? assignment.finger : note.finger,
        isManual: assignment?.fingerMode === "manual",
      };
    });
  }, [documentNotes, draftPlan.assignments]);
  const firstNoteSeconds = useMemo(() => {
    if (!documentNotes?.length) return 0;
    return Math.min(...documentNotes.map((n) => n.startSeconds));
  }, [documentNotes]);
  const barDurationSeconds = (60 / pieceBpm) * pieceQuarterNotesPerBar;

  const cancelCountIn = useCallback(() => {
    if (countInTimerRef.current !== null) {
      window.clearInterval(countInTimerRef.current);
      countInTimerRef.current = null;
    }
    setCountInBeat(null);
  }, []);

  useEffect(() => () => cancelCountIn(), [cancelCountIn]);

  const metronomeBeatSeconds = (60 / pieceBpm) * (4 / pieceBeatType);

  useEffect(() => {
    metronomeConfigRef.current = {
      isPlaying,
      enabled: metronomeEnabled,
      beatSeconds: metronomeBeatSeconds,
      beatsPerBar: pieceBeatsPerBar,
      volume,
      metronomeVolume: settings.metronomeVolume,
      metronomeTimbre: settings.metronomeTimbre,
    };
    wakeRenderLoopRef.current?.(isPlaying && metronomeEnabled ? 120 : 0);
  }, [isPlaying, metronomeEnabled, metronomeBeatSeconds, pieceBeatsPerBar, volume, settings.metronomeVolume, settings.metronomeTimbre]);

  const handleTogglePlayWithCountIn = useCallback(() => {
    if (countInTimerRef.current !== null) {
      cancelCountIn();
      return;
    }
    if (!isPlaying && !isBuffering && !playIntentRef.current && !bufferingPausedRef.current && countInEnabled) {
      const clickVol = computeEffectiveMetronomeVolume(volume, settings.metronomeVolume);
      const clickTimbre = settings.metronomeTimbre;
      let beat = 1;
      setCountInBeat(beat);
      playMetronomeClick({ accent: true, volume: clickVol, timbre: clickTimbre });
      const beatIntervalMs = Math.max(120, Math.round((metronomeBeatSeconds * 1000) / Math.max(0.25, speed)));
      countInTimerRef.current = window.setInterval(() => {
        beat += 1;
        if (beat <= pieceBeatsPerBar) {
          setCountInBeat(beat);
          playMetronomeClick({ accent: false, volume: clickVol, timbre: clickTimbre });
        } else {
          cancelCountIn();
          void togglePlay();
        }
      }, beatIntervalMs);
      return;
    }
    void togglePlay();
  }, [cancelCountIn, isPlaying, isBuffering, countInEnabled, volume, settings.metronomeVolume, settings.metronomeTimbre, metronomeBeatSeconds, speed, pieceBeatsPerBar, togglePlay]);

  const playbackInputBlocked = useCallback(() => !canUsePlaybackInput(viewModeRef.current,
    suspendedRef.current || libraryOpenRef.current || busy || needsReplan || poseEditActive || transportBlocker !== null ||
    Boolean(window.document.querySelector(PLAYBACK_DIALOG_SELECTOR))), [busy, needsReplan, poseEditActive, transportBlocker]);

  useLayoutEffect(() => {
    requestMidiPlaybackRef.current = () => {
      if (playbackInputBlocked() || countInTimerRef.current !== null || playIntentRef.current ||
        bufferingPausedRef.current || transportRef.current?.getState() === "playing") return;
      handleTogglePlayWithCountIn();
    };
  }, [playbackInputBlocked, handleTogglePlayWithCountIn]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPlaybackToggleKey(event) || playbackInputBlocked()) return;
      if (event.target instanceof Element && event.target.closest(PLAYBACK_CONTROL_SELECTOR)) return;
      event.preventDefault();
      handleTogglePlayWithCountIn();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playbackInputBlocked, handleTogglePlayWithCountIn]);

  const handleFirstNote = useCallback(() => {
    cancelCountIn();
    handleSeek(firstNoteSeconds);
  }, [cancelCountIn, handleSeek, firstNoteSeconds]);
  // Consume the request after the view and its realtime engine have committed.
  const lessonStartRef = useRef<"listen" | "assess" | "flow" | "practice" | null>(null);
  useEffect(() => {
    const action = lessonStartRef.current;
    if (!action) return;
    lessonStartRef.current = null;
    if (!lessonMode || suspended || libraryOpen) return;
    if (action === "listen" && viewMode === "performance") {
      void togglePlay(true);
    } else if (action === "practice" && viewMode === "play_along") {
      const engine = playAlongEngineRef.current;
      if (engine) {
        const targetRange = drill ?? activePlayAlongLoop;
        engine.setLoopRange(targetRange);
        learnPassTrackerRef.current.configure(engine.getSteps(), targetRange);
        if (!targetRange) engine.seekToStep(0);
        if (engine.getState() === "idle" || engine.getState() === "completed") {
          engine.start();
        }
      }
    } else if (viewMode === "play_along" && practiceMode !== "wait") {
      startRealtimePractice(drill?.startSeconds ?? 0);
    }
  });

  useEffect(() => {
    if (!lessonMode || suspended) return;

    const mode: LearnStatusDetail["mode"] = viewMode === "performance"
      ? "listen"
      : viewMode === "play_along" ? practiceMode : "other";
    const midiConnected = midiInputStatus?.permission === "granted" &&
      midiInputStatus.devices.some(device => device.state === "connected");
    const completed = !libraryOpen && !realtimeLoop && !drill && mode === practiceMode &&
      (practiceMode === "wait" ? playAlongState : realtime.state) === "completed";
    emitLearnStatus({ mode, midiConnected, completed, drilling: !!drill, speed: isRealtimePractice ? realtime.speed : 1 });
  }, [lessonMode, suspended, viewMode, practiceMode, midiInputStatus, libraryOpen,
    realtimeLoop, playAlongState, realtime.state, drill, isRealtimePractice, realtime.speed]);

  const onLearnAction = useEffectEvent((event: Event) => {
    if (suspendedRef.current || libraryOpenRef.current) return;
    let detail = (event as CustomEvent<LearnActionDetail>).detail;
    if (!detail) return;
    if (detail.action === "exit-drill") {
      if (!drillReturn.current) return;
      detail = drillReturn.current;
    }
    const { action } = detail;
    if (action === "success-cue" || action === "retry-cue") {
      playLessonFeedback(action === "success-cue", volume);
      return;
    }
    if (action === "repeat") {
      if (viewMode !== "play_along" || realtimeLoop || window.document.hidden) return;
      if (practiceMode === "wait") {
        const engine = playAlongEngineRef.current;
        if (engine?.getState() !== "completed") return;
        window.dispatchEvent(new Event("lesson-clear"));
        learnPassTrackerRef.current.reset();
        engine.seekToStep(0);
      } else if (realtimeEngineRef.current?.getState() === "completed") {
        if (detail.speed) {
          lessonSpeed.current = detail.speed;
          realtime.changeSpeed(detail.speed);
          realtimeEngineRef.current.setSpeed(detail.speed);
        }
        startRealtimePractice(0);
      }
      return;
    }
    if (action === "connect") {
      void getSharedWebMidiInputManager().requestPermissionFromUserGesture();
      return;
    }
    let range = null;
    const drillInWait = action === "drill" && practiceMode === "wait";
    if (action === "drill") {
      const index = practiceMeasures.findIndex(m => m.measureNumber === detail.measure);
      if (index < 0 || drill) return;
      const startSeconds = practiceMeasures[Math.max(0, index - 1)]!.startSeconds;
      const endSeconds = practiceMeasures[Math.min(practiceMeasures.length - 1, index + 1)]!.endSeconds;
      if (!(endSeconds > startSeconds) || !document?.notes.some(n => n.startSeconds >= startSeconds && n.startSeconds < endSeconds)) return;
      range = { startSeconds, endSeconds };
      drillReturn.current = {
        action: practiceMode === "wait" ? "practice" : practiceMode === "flow" ? "flow" : "assess",
        hand: playAlongHandMode, speed: practiceMode === "wait" ? 1 : realtime.speed,
      };
    } else {
      drillReturn.current = null;
    }
    guidedWaitHand.current = action === "practice" || drillInWait
      ? (drillInWait ? playAlongHandMode : detail.hand ?? lessonHand ?? "both")
      : null;
    drillRef.current = range;
    setDrill(range);
    lessonSpeed.current = range && !drillInWait ? Math.max(0.25, realtime.speed * 0.75) : detail.speed ?? 1;
    window.dispatchEvent(new Event("lesson-clear"));

    const alreadyWaiting = viewModeRef.current === "play_along" && practiceModeRef.current === "wait";
    lessonStartRef.current = null;
    cancelCountIn();
    realtimeEngineRef.current?.stop();
    playAlongEngineRef.current?.stop();
    handleStop();
    clearWeakPractice();
    commitPracticeLoop(null);
    playAlongEngineRef.current?.setLoopRange(null);
    realtimeEngineRef.current?.setLoopRange(null);
    realtime.clearResults();
    setPlayAlongHandMode(range ? playAlongHandMode : detail.hand ?? lessonHand ?? "both");
    setAutoPlayOtherHand(true);
    wrongPitchesRef.current.clear();
    sceneRef.current?.clearLivePhysicalPitches();
    sceneRef.current?.setPlayAlongState(null);

    if (action === "listen") {
      selectPracticeMode("wait");
      handleViewModeChange("performance");
      handleSeek(0);
      lessonStartRef.current = "listen";
    } else if (action === "practice" || drillInWait) {
      learnPassTrackerRef.current.reset();
      selectPracticeMode("wait");
      if (!range) playAlongEngineRef.current?.seekToStep(0);
      handleViewModeChange("play_along");
      if (alreadyWaiting && !range) playAlongEngineRef.current?.start();
      lessonStartRef.current = "practice";
    } else {
      const nextMode = action === "assess" ? "perform" : "flow";
      selectPracticeMode(nextMode);
      realtime.changeSpeed(lessonSpeed.current);
      handleViewModeChange("play_along");
      lessonStartRef.current = nextMode === "perform" ? "assess" : "flow";
    }
  });

  useEffect(() => {
    if (!lessonMode || suspended) return;
    const handleAction = (event: Event) => onLearnAction(event);
    window.addEventListener(LEARN_ACTION_EVENT, handleAction);
    return () => window.removeEventListener(LEARN_ACTION_EVENT, handleAction);
  }, [lessonMode, suspended]);

  const getCurrentBarNumber = useCallback(() => Math.max(
    1,
    Math.min(pieceHarmony.totalBars || 1, Math.floor(Math.max(0, currentTimeRef.current) / barDurationSeconds) + 1),
  ), [pieceHarmony.totalBars, barDurationSeconds]);

  const handlePrevBar = useCallback(() => {
    cancelCountIn();
    const targetBar = Math.max(1, getCurrentBarNumber() - 1);
    handleSeek((targetBar - 1) * barDurationSeconds);
  }, [cancelCountIn, getCurrentBarNumber, barDurationSeconds, handleSeek]);

  const handleNextBar = useCallback(() => {
    cancelCountIn();
    const targetBar = Math.min(pieceHarmony.totalBars || 1, getCurrentBarNumber() + 1);
    handleSeek((targetBar - 1) * barDurationSeconds);
  }, [cancelCountIn, pieceHarmony.totalBars, getCurrentBarNumber, barDurationSeconds, handleSeek]);

  const handleToggleQuickLoop = useCallback(() => {
    const current = practiceStateRef.current.loop;
    if (current) {
      handleLoopEnabledChange(!current.enabled);
      return;
    }
    const twoBars = Math.max(2, barDurationSeconds * 2);
    const barStart = Math.max(0, Math.min(Math.max(0, practiceDuration - twoBars), (getCurrentBarNumber() - 1) * barDurationSeconds));
    const barEnd = Math.min(practiceDuration, barStart + twoBars);
    const candidate = {
      startSeconds: Math.round(barStart * 100) / 100,
      endSeconds: Math.round(barEnd * 100) / 100,
      enabled: true,
    };
    const parsed = PracticeLoopSchema.safeParse(candidate);
    if (parsed.success) {
      commitPracticeLoop(parsed.data);
    } else {
      handleLoopEnabledChange(true);
    }
  }, [barDurationSeconds, commitPracticeLoop, getCurrentBarNumber, handleLoopEnabledChange, practiceDuration]);

  const getLiveStaffTime = useCallback(() => currentTimeRef.current, []);

  const canEditStaff = staffEnabled && viewMode === "performance" && !isPlaying &&
    !isBuffering && !busy && !poseEditActive && editorBridge !== null && countInBeat === null;
  const isEditingStaff = staffEditingRequested && canEditStaff;
  if (!canEditStaff && staffEditingRequested) {
    setStaffEditingRequested(false);
    setStaffSelectedNoteId(null);
  }
  const handleStaffEditingChange = useCallback((editing: boolean) => {
    setStaffEditingRequested(editing);
    setStaffSelectedNoteId(null);
  }, []);
  const handleStaffNoteSelect = useCallback((noteId: string | null) => {
    if (noteId !== null && (!isEditingStaff || playIntentRef.current)) return;
    editorBridgeRef.current?.setSelection(noteId === null ? [] : [noteId]);
    setStaffSelectedNoteId(noteId);
  }, [isEditingStaff]);
  const handleStaffFingerChange = useCallback((finger: number | null) => {
    if (!isEditingStaff || !staffSelectedNoteId || playIntentRef.current) return;
    editorBridgeRef.current?.assignFingerToNote(staffSelectedNoteId, finger);
  }, [isEditingStaff, staffSelectedNoteId]);
  const staffAssignment = isEditingStaff && staffSelectedNoteId
    ? draftPlan.assignments.find((assignment) => assignment.noteId === staffSelectedNoteId)
    : undefined;
  const manualStaffFingerings = useMemo(() => new Map(
    draftPlan.assignments.flatMap((assignment) =>
      assignment.fingerMode === "manual" && assignment.finger !== null
        ? [[assignment.noteId, assignment.finger] as const] : []),
  ), [draftPlan.assignments]);
  const handleWorkspaceKeyboardFocus = useCallback((active: boolean) => {
    keyboardFocusActiveRef.current = active && !poseEditActive;
    sceneRef.current?.setKeyboardFocus(keyboardFocusActiveRef.current);
  }, [poseEditActive]);

  const scoreEditorSeedXml = useMemo(() => {
    if (!scoreEditorMounted) return "";
    if (scoreBlankNonce > 0) return "";
    if (normalizedSourceMusicXml) return normalizedSourceMusicXml;
    return serializeStaffMusicXml(staffNotationModel, {
      title: projectName,
      showFingers: false,
      showNoteNames: false,
    });
  }, [scoreEditorMounted, scoreBlankNonce, normalizedSourceMusicXml, staffNotationModel, projectName]);

  const scoreAuditionSerialRef = useRef(0);
  const handleScoreAuditionNote = useCallback((pitch: number, durationSeconds: number) => {
    const output = transportRef.current?.getOutput();
    if (!output) return;
    const noteKey = `score-edit-${++scoreAuditionSerialRef.current}`;
    try {
      output.noteOn(noteKey, pitch, 84, 0);
      window.setTimeout(() => {
        try {
          output.noteOff(noteKey, pitch, 0);
        } catch {
          // Ignore output cleanup races.
        }
      }, Math.max(80, Math.round(durationSeconds * 1000)));
    } catch {
      // Ignore audio audition errors before gesture.
    }
  }, []);

  const getScorePreviewOutput = useCallback(() => transportRef.current?.getOutput(), []);

  const handleStartBlankScore = useCallback(() => {
    setScoreDraftPending(false);
    setScoreBlankNonce((n) => n + 1);
    setScoreEditorMounted(true);
    handleViewModeChange("score");
  }, [handleViewModeChange]);

  const scene = <div id="piano-canvas-container" ref={containerRef} className="piano-canvas-container" data-testid="piano-canvas" />;
  const workspace = ({ effectiveView, focusMode }: { effectiveView: StudioView; focusMode: boolean }) => (
    <StudioWorkspace
      viewMode={effectiveView}
      scene={<>{scene}{lessonMode && lessonHand && <LessonHud focus={focusMode} />}</>}
      scoreEditor={scoreEditorMounted ? (
        <Suspense fallback={null}>
          <LazyScoreEditorPane
            isActive={effectiveView === "score"}
            sourceKey={`${analysis.projectId}:${analysis.revision}:${scoreBlankNonce}`}
            initialMusicXml={scoreEditorSeedXml}
            projectTitle={projectName}
            projectBpm={pieceBpm}
            staffZoom={staffZoom}
            onStaffZoomChange={(zoom) => updateStaffPreference({ staffZoom: zoom })}
            midiInputStatus={midiInputStatus}
            onConnectMidi={() => { void getSharedWebMidiInputManager().requestPermissionFromUserGesture(); }}
            onAuditionNote={handleScoreAuditionNote}
            getPreviewOutput={getScorePreviewOutput}
            onDraftChange={setScoreDraftPending}
            onApplyEditedScore={(compiled, opts) => {
              if (onApplyEditedScore) {
                return onApplyEditedScore(compiled, {
                  asNewProject: opts.asNewProject || scoreBlankNonce > 0,
                });
              }
            }}
            busy={busy || needsReplan}
          />
        </Suspense>
      ) : undefined}
      chordRibbon={!focusMode && chordsEnabled ? (
        <LiveChordRibbon
          clock={playbackClock}
          harmony={pieceHarmony}
          onSeek={handleSeek}
        />
      ) : undefined}
      staffRibbon={staffEnabled ? (
        <Suspense fallback={null}>
        <LazyStaffRibbon
          model={staffNotationModel}
          hideToolbar={focusMode}
          showFingers={staffFingeringMode !== "off"}
          fingeringMode={staffFingeringMode}
          onFingeringModeChange={(mode) => updateStaffPreference({ staffFingeringMode: mode })}
          showNoteNames={staffShowNoteNames}
          onShowNoteNamesChange={setStaffShowNoteNames}
          layoutMode={staffLayout}
          onLayoutModeChange={(mode) => updateStaffPreference({ staffLayout: mode })}
          theme={staffTheme}
          onThemeChange={(theme) => updateStaffPreference({ staffTheme: theme })}
          zoom={staffZoom}
          onZoomChange={(zoom) => updateStaffPreference({ staffZoom: zoom })}
          showFallingNotesInSplit={staffShowFallingNotesInSplit}
          onShowFallingNotesInSplitChange={(show) => updateStaffPreference({ staffShowFallingNotesInSplit: show })}
          quantizationMode={staffQuantization}
          onQuantizationModeChange={(mode) => updateStaffPreference({ staffQuantization: mode })}
          timeSignatureOverride={staffTimeSignatureOverride}
          detectedTimeSignatureLabel={formatTimeSignature(detectedMidiTimeSignature)}
          onTimeSignatureOverrideChange={handleStaffTimeSignatureChange}
          sourceMusicXml={normalizedSourceMusicXml ?? null}
          sparseNotes={sparseStaffNotes}
          playAlongActive={viewMode === "play_along" && !isRealtimePractice}
          playAlongStep={isRealtimePractice ? null : playAlongStep}
          completedPitches={isRealtimePractice ? undefined : playAlongCompletedPitches}
          wrongNoteEvent={staffWrongNote}
          gradedNotes={isRealtimePractice ? realtime.grades : null}
          measureHeatmap={isRealtimePractice ? realtime.heatmap : null}
          countInBeat={isRealtimePractice ? realtime.beat : null}
          practiceLoop={visiblePracticeLoop}
          onLoopChange={(...args) => { clearWeakPractice(); handleTransportLoopChange(...args); }}
          onClearLoop={() => { clearWeakPractice(); commitPracticeLoop(null); }}
          currentTime={playbackClock.getTime()}
          getLiveTime={getLiveStaffTime}
          isPlaying={isPlaying || isBuffering || (isRealtimePractice && realtime.state === "playing")}
          subscribeTime={playbackClock.subscribe}
          onSeek={handleSeek}
          onNoteAudition={!isPlaying ? auditionNote : undefined}
          onNoteSelect={isEditingStaff ? handleStaffNoteSelect : undefined}
          selectedNoteId={isEditingStaff ? staffSelectedNoteId : null}
          manualFingerByNoteId={manualStaffFingerings}
          harmonyNotes={staffHarmony ? document?.notes : undefined}
          studyMaskMode={studyMaskMode}
          studyMaskActive={studyMaskActive}
          showGuideNotes={showGuideNotes}
          showIntervalArcs={showIntervalArcs}
          toolbarAddon={<StaffActions
            harmony={staffHarmony}
            onHarmonyChange={setStaffHarmony}
            keyboardFocus={staffLayout === "split" && is3DView && !staffShowFallingNotesInSplit
              ? staffKeyboardFocus : undefined}
            onKeyboardFocusChange={setStaffKeyboardFocus}
            canEdit={canEditStaff}
            editing={isEditingStaff}
            onEditChange={handleStaffEditingChange}
            hasSelection={staffAssignment !== undefined}
            manualFinger={staffAssignment?.fingerMode === "manual" ? staffAssignment.finger : null}
            onAssignFinger={handleStaffFingerChange}
            canUndo={editActions?.canUndo ?? false}
            canRedo={editActions?.canRedo ?? false}
            onUndo={() => editorBridgeRef.current?.undo()}
            onRedo={() => editorBridgeRef.current?.redo()}
            scaffoldingPreset={scaffoldingPreset}
            onScaffoldingPresetChange={handleScaffoldingPresetChange}
            canToggleHandHint={canToggleHandHint}
            handHintActive={handHintActive}
            onToggleHandHint={() => setHandHintActive((v) => !v)}
            studyMaskMode={studyMaskMode}
            onStudyMaskModeChange={setStudyMaskMode}
            showGuideNotes={showGuideNotes}
            onShowGuideNotesChange={setShowGuideNotes}
            showIntervalArcs={showIntervalArcs}
            onShowIntervalArcsChange={setShowIntervalArcs}
            onOpenPrePlayBrief={() => setIsPrePlayBriefOpen(true)}
          />}
        />
        </Suspense>
      ) : undefined}
      staffLayout={staffLayout}
      staffSplitRatio={staffSplitRatio}
      onStaffSplitRatioChange={(ratio) => updateStaffPreference({ staffSplitRatio: ratio })}
      keyboardFocus={!staffShowFallingNotesInSplit && staffKeyboardFocus}
      onKeyboardFocusChange={handleWorkspaceKeyboardFocus}
      editorState={editorState}
      editorViewTime={editorViewTime}
      transportTimeClock={playbackClock}
      onReturnToPlayhead={handleReturnToPlayhead}
      is3DView={is3DView}
      onToggle3DView={handleToggle3DView}
      camera3DPreset={camera3DPreset}
      onCamera3DPresetChange={handleCamera3DPresetChange}
      showCameraHud={false}
      waveform={!focusMode && audioRecording ? <div id="audio-waveform-container">
        <LiveWaveformCanvas
          clock={playbackClock}
          recording={audioRecording}
          offsetSeconds={audioOffset}
          songDuration={document?.durationSeconds ?? 0}
          pixelsPerSecond={180}
          scrollX={0}
          onOffsetChange={handleAudioOffsetChange}
          speed={speed}
        />
      </div> : undefined}
    />
  );

  const transport = viewMode === "play_along" ? (<>
    <LivePlayAlongTransport
      clock={playbackClock}
      currentStepIndex={playAlongStep?.index ?? 0}
      totalSteps={playAlongTotalSteps}
      step={playAlongStep}
      state={playAlongState}
      fixedHand={lessonHand === "both" ? undefined : lessonHand}
      handMode={playAlongHandMode}
      heldUserPitches={playAlongHeldPitches}
      completedPitchesInStep={playAlongCompletedPitches}
      onHandModeChange={(mode) => {
        if (lessonMode) {
          guidedWaitHand.current = null;
          lessonSpeed.current = 1;
          realtime.changeSpeed(1);
          window.dispatchEvent(new Event("lesson-manual-mode"));
        }
        setPlayAlongHandMode(mode);
      }}
      onPreviousStep={() => {
        if (libraryOpenRef.current || suspendedRef.current) return;
        if (lessonMode) learnPassTrackerRef.current.markSkipped();
        playAlongEngineRef.current?.previousStep();
      }}
      onNextStep={() => {
        if (libraryOpenRef.current || suspendedRef.current) return;
        if (lessonMode) learnPassTrackerRef.current.markSkipped();
        playAlongEngineRef.current?.nextStep();
      }}
      onRestart={() => {
        if (libraryOpenRef.current || suspendedRef.current) return;
        if (lessonMode) {
          learnPassTrackerRef.current.reset();
          window.dispatchEvent(new Event("lesson-clear"));
        }
        playAlongEngineRef.current?.seekToStep(0);
      }}
      midiConnected={midiInputStatus?.permission === "granted" && (midiInputStatus.devices.length > 0)}
      midiDeviceName={midiInputStatus?.devices.find(d => d.state === "connected")?.name ?? midiInputStatus?.devices[0]?.name}
      midiPermission={midiInputStatus?.permission}
      onConnectMidi={() => { void getSharedWebMidiInputManager().requestPermissionFromUserGesture(); }}
      autoPlayOtherHand={autoPlayOtherHand}
      onAutoPlayOtherHandChange={setAutoPlayOtherHand}
      practiceMode={practiceMode}
      onPracticeModeChange={(mode) => {
        if (lessonMode && mode !== practiceMode) {
          drillRef.current = null;
          setDrill(null);
          drillReturn.current = null;
          lessonSpeed.current = 1;
          guidedWaitHand.current = null;
          realtime.changeSpeed(1);
          window.dispatchEvent(new Event("lesson-manual-mode"));
          window.dispatchEvent(new Event("lesson-clear"));
        }
        selectPracticeMode(mode);
      }}
      strictMatching={strictMatching}
      onStrictMatchingChange={(enabled) => {
        strictMatchingRef.current = enabled;
        setStrictMatching(enabled);
        const engine = playAlongEngineRef.current;
        engine?.setStrictMatching(enabled);
        setExtraHeldPitches(new Set(engine?.getExtraHeldPitches()));
      }}
      extraHeldPitches={extraHeldPitches}
      realtimeState={realtime.state}
      realtimeSpeed={realtime.speed}
      onRealtimeSpeedChange={(nextSpeed) => {
        realtime.changeSpeed(nextSpeed);
        if (lessonMode) {
          const state = realtimeEngineRef.current?.getState();
          if (!state || state === "idle" || state === "completed") {
            lessonSpeed.current = nextSpeed;
          }
          window.dispatchEvent(new Event("lesson-manual-mode"));
        }
      }}
      onToggleRealtimePlay={toggleRealtimePractice}
      onStopRealtime={() => {
        realtimeEngineRef.current?.stop();
        realtime.seek(realtimeLoop?.startSeconds ?? 0);
        realtime.clearResults();
      }}
      countInEnabled={realtime.countIn}
      onToggleCountIn={() => realtime.setCountIn((enabled) => !enabled)}
      countInBeat={realtime.beat}
      metronomeEnabled={realtime.metronome}
      onToggleMetronome={() => realtime.setMetronome((enabled) => !enabled)}
      autoRampEnabled={realtime.rampEnabled}
      onToggleAutoRamp={realtime.toggleRamp}
      tempoRampState={realtimeLoop ? realtime.rampState : null}
      measureHeatmap={isRealtimePractice ? realtime.heatmap : undefined}
      onJumpToMeasure={jumpToPracticeMeasure}
      weakMeasureCount={realtime.weakQueue.length}
      weakQueueIndex={activeWeakPractice?.index ?? null}
      weakQueueTotal={activeWeakPractice?.ranges.length}
      activeWeakRange={weakRange}
      onStartWeakQueue={() => practiceWeakRange(realtime.weakQueue, 0)}
      onNextWeakRange={() => {
        if (activeWeakPractice && activeWeakPractice.index + 1 < activeWeakPractice.ranges.length) {
          practiceWeakRange(activeWeakPractice.ranges, activeWeakPractice.index + 1);
        } else clearWeakPractice();
      }}
      onExitWeakQueue={clearWeakPractice}
      duration={document?.durationSeconds ?? 0}
      bpm={pieceBpm}
      beatsPerBar={pieceQuarterNotesPerBar}
      onSeekTime={handleSeek}
      practiceLoop={visiblePracticeLoop}
      practiceBookmarks={practiceState.bookmarks}
      onLoopChange={(...args) => { clearWeakPractice(); handleTransportLoopChange(...args); }}
      onToggleLoop={weakRange ? clearWeakPractice : handleToggleQuickLoop}
      onJumpToBookmark={handleJumpToBookmark}
      chordsEnabled={chordsEnabled}
      onToggleChords={() => setChordsEnabled((v) => !v)}
      staffEnabled={staffEnabled}
      onToggleStaff={() => setStaffEnabled((v) => !v)}
      micStatus={visibleMicStatus}
      onToggleMic={handleToggleMic}
      micLevel={micLevel}
      micCalibrating={micCalibrating}
      onCalibrateMicNoise={handleCalibrateMicNoise}
      micEngine={micActiveEngine}
      micEngineLoading={micEngineLoading}
      micPerfDegraded={micPerfDegraded}
      onToggleMicEngine={handleToggleMicEngine}
    />
    {!lessonMode && isRealtimePractice && realtime.summary && (
      <PracticeSummaryCard
        summary={realtime.summary}
        weakMeasureQueue={realtime.weakQueue}
        onPracticeWeakMeasures={() => practiceWeakRange(realtime.weakQueue, 0)}
        onJumpToMeasure={jumpToPracticeMeasure}
        onRetry={() => startRealtimePractice()}
        onDismiss={() => realtime.setSummary(null)}
      />
    )}
  </>) : (
    <LiveStudioTransport
      clock={playbackClock}
      idPrefix={lessonMode ? "lesson-" : ""}
      barDurationSeconds={barDurationSeconds}
      playing={isPlaying || isBuffering}
      duration={transportDuration}
      leadInSeconds={settings.leadInSeconds}
      speed={speed}
      volume={volume}
      onTogglePlay={handleTogglePlayWithCountIn}
      onStop={() => { cancelCountIn(); handleStop(); }}
      onSeek={(t) => { cancelCountIn(); handleSeek(t); }}
      onSpeedChange={handleSpeedChange}
      onVolumeChange={handleVolumeChange}
      disabled={transportBlocker === "reading" || transportBlocker === "analysis" || poseEditActive}
      playDisabled={transportBlocker === "audio" || poseEditActive}
      countInBeat={countInBeat}
      onFirstNote={handleFirstNote}
      onPrevBar={handlePrevBar}
      onNextBar={handleNextBar}
      totalBars={pieceHarmony.totalBars}
      bpm={pieceBpm}
      beatsPerBar={pieceQuarterNotesPerBar}
      countInEnabled={countInEnabled}
      onToggleCountIn={() => setCountInEnabled((v) => !v)}
      metronomeEnabled={metronomeEnabled}
      onToggleMetronome={() => setMetronomeEnabled((v) => !v)}
      chordsEnabled={chordsEnabled}
      onToggleChords={() => setChordsEnabled((v) => !v)}
      staffEnabled={staffEnabled}
      onToggleStaff={() => setStaffEnabled((v) => !v)}
      practiceLoop={practiceState.loop}
      practiceBookmarks={practiceState.bookmarks}
      onLoopChange={handleTransportLoopChange}
      onToggleLoop={handleToggleQuickLoop}
      onJumpToBookmark={handleJumpToBookmark}
      accompanimentTracks={accompanimentPlan.tracks}
      accompanimentEnabled={accompanimentEnabled}
      accompanimentVolume={accompanimentVolume}
      onToggleAccompaniment={() => setAccompanimentEnabled(value => !value)}
      onAccompanimentVolumeChange={setAccompanimentVolume}
    />
  );

  const practiceLoop = practiceState.loop;
  const loopHasPlayAlongStep = practiceLoop
    ? playAlongStepTimes.some((time) => time >= practiceLoop.startSeconds && time < practiceLoop.endSeconds)
    : playAlongLoopAvailable;
  const practicePanel = <LivePracticePanel
    clock={playbackClock}
    durationSeconds={document?.durationSeconds ?? 0}
    loop={practiceState.loop}
    bookmarks={practiceState.bookmarks}
    disabled={busy || needsReplan}
    loopAvailable={viewMode !== "play_along" || isRealtimePractice || loopHasPlayAlongStep}
    onSetLoopStart={(seconds) => setPracticeLoopPoint("startSeconds", seconds)}
    onSetLoopEnd={(seconds) => setPracticeLoopPoint("endSeconds", seconds)}
    onLoopEnabledChange={handleLoopEnabledChange}
    onResetLoop={() => commitPracticeLoop(null)}
    onAddBookmark={handleAddBookmark}
    onJumpToBookmark={handleJumpToBookmark}
    onRenameBookmark={handleRenameBookmark}
    onDeleteBookmark={handleDeleteBookmark}
    onOpenPlayAlong={() => handleViewModeChange("play_along")}
    fsrsCards={fsrsCards}
    onPracticeFsrsCard={handlePracticeFsrsCard}
    onRemoveFsrsCard={handleRemoveFsrsCard}
  />;

  const handleOpenVideoExport = useCallback(() => {
    const camera3D = is3DView && viewMode !== "editor"
      ? sceneRef.current?.getCamera3DViewState() ?? null
      : null;

    let staffLiveContentWidthPx: number | undefined;
    let staffLiveContentHeightPx: number | undefined;
    let chordLiveHeightPx: number | undefined;
    let liveWorkspaceHeightPx: number | undefined;

    if (typeof window !== "undefined" && typeof window.document !== "undefined") {
      const staffScrollEl = window.document.querySelector<HTMLElement>('[data-testid="staff-ribbon-scroll"]');
      const chordEl = window.document.querySelector<HTMLElement>('[data-testid="chord-ribbon"]');
      const sceneHostEl = window.document.querySelector<HTMLElement>('[data-testid="studio-scene-host"]');

      const staffRect = staffEnabled && viewMode !== "editor" ? staffScrollEl?.getBoundingClientRect() : null;
      const chordRect = chordsEnabled && viewMode !== "editor" ? chordEl?.getBoundingClientRect() : null;
      const sceneRect = sceneHostEl?.getBoundingClientRect() ?? null;

      if (staffRect && staffRect.width > 0 && staffRect.height > 0) {
        staffLiveContentWidthPx = Math.round(staffRect.width);
        staffLiveContentHeightPx = Math.round(staffRect.height);
      }
      if (chordRect && chordRect.height > 0) {
        chordLiveHeightPx = Math.round(chordRect.height);
      }
      const combinedHeight =
        (staffLiveContentHeightPx ?? 0) +
        (chordLiveHeightPx ?? 0) +
        (sceneRect && sceneRect.height > 0 && staffLayout !== "sheet" ? Math.round(sceneRect.height) : 0);
      if (combinedHeight > 0) {
        liveWorkspaceHeightPx = combinedHeight;
      }
    }

    setCapturedExportViewport({
      camera3D,
      staffLiveContentWidthPx,
      staffLiveContentHeightPx,
      chordLiveHeightPx,
      liveWorkspaceHeightPx,
    });
    setIsVideoExportOpen(true);
  }, [is3DView, viewMode, staffEnabled, chordsEnabled, staffLayout]);

  const exportSceneDataSource = useMemo<ExportSceneDataSource | null>(() => {
    if (!document || !analysis.performancePlan || !analysis.fingeringPlan || !rawMidiBytes || needsReplan) return null;
    const export3D = is3DView && viewMode !== "editor";
    const includeStaff = staffEnabled && viewMode !== "editor";
    const includeChords = chordsEnabled && viewMode !== "editor";
    return {
      sourceIdentity: {
        projectId: analysis.projectId,
        revision: analysis.revision,
        engineVersion: analysis.engineVersion,
        originalMidiBytes: rawMidiBytes,
        fingeringPlan: analysis.fingeringPlan,
        rawBaseline: analysis.rawBaseline,
        sourceContext,
        resource: analysis.resource,
        activeOutputId,
        activeLuneQuality: activeOutputId === "lune" ? activeLuneQuality : undefined,
        soundFontAssetId: activeSoundfontAssetId,
        soundFontAssetBlob: activeSoundfontAssetBlob,
      },
      accompanimentPlan,
      accompanimentEnabled,
      accompanimentVolume,
      document,
      performancePlan: analysis.performancePlan,
      motionPlan: analysis.motionPlan ?? null,
      keyStyle,
      profile: activeProfile,
      settings: {
        ...settings,
        hammerVoicing: resolvedHammerVoicing,
        continuousPedal: resolvedContinuousPedal,
        masterVolume: volume,
        calculationEngine: activeCalculationEngine,
      },
      audioRecording: audioRecording ?? null,
      audioOffset,
      sceneView: {
        dimension: export3D ? "3d" : "2d",
        cameraPreset: camera3DPreset,
        ...(export3D && capturedExportViewport?.camera3D ? { camera: capturedExportViewport.camera3D } : {}),
      },
      viewport: {
        showFallingNotes: effectiveShowFallingNotes,
        showHands: effectiveShowHands,
        staff: includeStaff
          ? {
              enabled: true,
              layout: staffLayout,
              splitRatio: staffSplitRatio,
              ...(capturedExportViewport?.staffLiveContentWidthPx
                ? { liveContentWidthPx: capturedExportViewport.staffLiveContentWidthPx }
                : {}),
              ...(capturedExportViewport?.staffLiveContentHeightPx
                ? { liveContentHeightPx: capturedExportViewport.staffLiveContentHeightPx }
                : {}),
              ...(capturedExportViewport?.liveWorkspaceHeightPx
                ? { liveWorkspaceHeightPx: capturedExportViewport.liveWorkspaceHeightPx }
                : {}),
              theme: staffTheme,
              zoom: staffZoom,
              fingeringMode: staffFingeringMode,
              showNoteNames: staffShowNoteNames,
              quantization: staffQuantization,
              timeSignatureOverride: staffTimeSignatureOverride,
              sourceMusicXml: normalizedSourceMusicXml ?? null,
              showHarmony: staffHarmony,
              showGuideNotes,
              showIntervalArcs,
            }
          : null,
        chordRibbon: includeChords
          ? {
              enabled: true,
              ...(capturedExportViewport?.chordLiveHeightPx
                ? { liveHeightPx: capturedExportViewport.chordLiveHeightPx }
                : {}),
            }
          : null,
      },
    };
  }, [
    document,
    analysis,
    keyStyle,
    activeProfile,
    settings,
    resolvedHammerVoicing,
    resolvedContinuousPedal,
    activeCalculationEngine,
    volume,
    audioRecording,
    audioOffset,
    rawMidiBytes,
    needsReplan,
    sourceContext,
    activeOutputId,
    activeLuneQuality,
    accompanimentPlan,
    accompanimentEnabled,
    accompanimentVolume,
    activeSoundfontAssetId,
    activeSoundfontAssetBlob,
    is3DView,
    viewMode,
    camera3DPreset,
    capturedExportViewport,
    effectiveShowFallingNotes,
    effectiveShowHands,
    staffEnabled,
    staffLayout,
    staffSplitRatio,
    staffTheme,
    staffZoom,
    staffFingeringMode,
    staffShowNoteNames,
    staffQuantization,
    staffTimeSignatureOverride,
    normalizedSourceMusicXml,
    staffHarmony,
    showGuideNotes,
    showIntervalArcs,
    chordsEnabled,
  ]);

  return <StudioShell
    projectName={projectName}
    hasProject
    viewMode={viewMode}
    focusModeDisabled={poseEditActive || viewMode === "editor" || viewMode === "score"}
    focusModeDisabledReason={poseEditActive
      ? "Finish hand pose editing before entering Focus mode."
      : viewMode === "editor" || viewMode === "score" ? "Switch to Performance or Play Along before entering Focus mode." : undefined}
    onViewModeChange={handleViewModeChange}
    is3DView={is3DView}
    onToggle3DView={handleToggle3DView}
    camera3DPreset={camera3DPreset}
    onCamera3DPresetChange={handleCamera3DPresetChange}
    customCameraViews={settings.customCameraViews}
    activeCustomCameraId={activeCustomCamera?.id ?? null}
    onSelectCustomCameraView={handleSelectCustomCameraView}
    onSaveCustomCameraView={handleSaveCustomCameraView}
    onUpdateCustomCameraView={handleUpdateCustomCameraView}
    onRenameCustomCameraView={handleRenameCustomCameraView}
    onDeleteCustomCameraView={handleDeleteCustomCameraView}
    autoFitActiveKeys={settings.autoFitActiveKeys}
    onToggleAutoFitActiveKeys={handleToggleAutoFitActiveKeys}
    onResetLearnCamera={lessonMode ? handleResetLearnCamera : undefined}
    status={status.kind === "error" ? status : needsReplan && rebuildMessage ? { kind: "calculating", message: rebuildMessage } : status}
    scoreDraftPending={scoreDraftPending}
    busy={busy || needsReplan}
    onOpenMidi={onOpenMidi}
    onOpenBuiltinMelodies={onOpenBuiltinMelodies}
    onCreateBlankScore={handleStartBlankScore}
    onOpenPackage={onOpenPackage}
    onSave={() => {
      if (!persistSession) {
        onStatusChange({ kind: "warning", message: "Temporary lesson sessions cannot be saved as projects." });
      } else {
        void saveToDatabase();
      }
    }}
    onExportMidi={() => { void handleExportMidi(); }}
    onExportPackage={() => {
      if (normalizedSourceMusicXml) setIsPackageExportOpen(true);
      else void handleExportPackage(false);
    }}
    onExportVideo={handleOpenVideoExport}
    canSave={!needsReplan && Boolean(rawMidiBytes)}
    canExport={!needsReplan && Boolean(rawMidiBytes)}
    onOpenPreferences={onOpenPreferences}
    onOpenPianist={onOpenPianist}
    editActions={editActions}
    projectsPanel={<ProjectsPanel onOpenProject={onOpenProject} onDeleteProject={onDeleteProject} activeProjectId={analysis.projectId} onOpenBuiltinMelodies={onOpenBuiltinMelodies} />}
    inspector={inspector}
    practicePanel={practicePanel}
    workspace={workspace}
    transport={viewMode === "score" ? undefined : transport}
    headerAddon={<div ref={setAssignmentControlsHost} className="studio-fingering-assignment-host" />}
    footerAddon={footerAddon ?? <StudioReleaseDetails description="Realistic 3D Rigged hands with anatomical fingering, proximity V-fanning collision solver, smooth key travel, multi-format score import (MIDI, KAR, MusicXML, MuseScore, Guitar Pro), and practice tools." />}
    dialogs={<>
      {dialogs}
      {isPrePlayBriefOpen && prePlayBrief && (
        <Suspense fallback={null}>
          <LazyPrePlayBriefModal
            pieceTitle={projectName}
            brief={prePlayBrief}
            onJumpToMeasure={(measureNumber) => {
              setIsPrePlayBriefOpen(false);
              jumpToPracticeMeasure(measureNumber);
            }}
            onStartPractice={() => {
              setIsPrePlayBriefOpen(false);
              if (viewMode !== "play_along") handleViewModeChange("play_along");
            }}
            onClose={() => setIsPrePlayBriefOpen(false)}
          />
        </Suspense>
      )}
      {isPackageExportOpen && (
        <Suspense fallback={null}>
          <LazyProjectPackageExportDialog
            disabled={needsReplan || !rawMidiBytes}
            onClose={() => setIsPackageExportOpen(false)}
            onExport={(includeSourceMusicXml) => {
              setIsPackageExportOpen(false);
              void handleExportPackage(includeSourceMusicXml);
            }}
          />
        </Suspense>
      )}
      {isVideoExportOpen && (
        <Suspense fallback={null}>
          <LazyVideoExportModal
            isOpen={isVideoExportOpen}
            onClose={() => setIsVideoExportOpen(false)}
            dataSource={exportSceneDataSource}
          />
        </Suspense>
      )}
    </>}
  />;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
