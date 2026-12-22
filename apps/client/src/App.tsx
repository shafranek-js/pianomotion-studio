import { inferProjectFixtureId, type M1AnalyzeMidiResult, type M1FingeringImportMode, type M1KeyStyle, type ProjectSourceContext, type PianistProfile } from "@handthesia/contracts";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { PianoPlayer } from "./player";
import { debugGlobalsEnabled } from "./debugGlobals";
import { analyzeSavedProjectCandidate, prepareSourceCandidate } from "./player/controller";
import { StudioShell, StudioReleaseDetails } from "./studio/StudioShell";
import { StudioDialog } from "./studio/StudioDialog";
import { ProjectsPanel } from "./studio/ProjectsPanel";
import { loadBuiltinMelodies, loadBuiltinMelodyBytes, lookupBuiltinMelody, type BuiltinMelodyEntry } from "./melodies/catalog";
import type { LocalFolderEntry } from "./melodies/localFolderLibrary";
import { recordRecentMelody } from "./melodies/libraryRecents";
import { normalizeStudioView, type StudioStatus, type StudioView } from "./studio/types";
import {
  assessSessionSnapshot,
  addRecentProjectId,
  createAutosaveService,
  getProject,
  inspectLegacyProjectPackageFile,
  importProjectPackageFile,
  initializeAppPersistence,
  loadSessionSnapshot,
  projectPackageToSavedProject,
  registerAutosaveFlush,
  SCORE_FILE_INPUT_ACCEPT,
  type SavedProject,
  type SessionSnapshot,
} from "./storage";
import { importScoreFileToMidi, inspectEmbeddedFingering } from "./import";
import { getSettings } from "./settings/settingsStore";
import { ProjectDeletionRegistry } from "./storage/projectDeletionRegistry";
import { skipWaiting, releaseAssetUrl, getCurrentServiceWorkerRegistration } from "./pwa";
import type { SaveSession } from "./player/saveResult";
import { isCommittedSaveCurrent } from "./player/saveResult";
import { applyGuardedStudioUpdate } from "./studio/updateGuard";
import { recordDiagnostic } from "./diagnostics/eventLog";
import { DiagnosticLogControls } from "./diagnostics/DiagnosticLogControls";
import { useI18n } from "./i18n";
import { SessionOperationLifecycle, type SessionOperation } from "./sessionOperation";
import { MusicalLoading } from "./studio/MusicalLoading";
import { phaseFromWorkerProgress, measuredProgress, type LoadingExperienceState, type LoadingPhase } from "./studio/loadingExperience";
import type { PlaybackBlocker } from "./player/playbackReadiness";
import { clearProjectFsrsCards } from "./player/fsrsReviewStore";
import { getSharedWebMidiInputManager, type WebMidiInputStatus } from "./midi";
import type { CompiledScoreResult } from "./scoreEditor/scoreBridge";
import { LEARN_CLOSE_EVENT, LEARN_OPEN_EVENT, type LearnOpenRequest } from "./learn/bridge";

const LazyBuiltinMelodiesDialog = lazy(() =>
  import("./melodies/BuiltinMelodiesDialog").then((mod) => ({ default: mod.BuiltinMelodiesDialog })),
);
const LazyScoreEditorPane = lazy(() =>
  import("./scoreEditor/ScoreEditorPane").then((mod) => ({ default: mod.ScoreEditorPane })),
);
const LazySettingsModal = lazy(() =>
  import("./settings/SettingsModal").then((mod) => ({ default: mod.SettingsModal })),
);
const LazyProfileModal = lazy(() =>
  import("./profiles/ProfileModal").then((mod) => ({ default: mod.ProfileModal })),
);

type FixtureEntry = { fixturePath: string; fixtureSha256: string; scenarios?: string[] };
type FixtureManifest = { fixtureSources: Record<string, FixtureEntry> };
type StartupRuntime = { fixtureManifest: FixtureManifest; engineVersion: string; melodies: BuiltinMelodyEntry[] };
type ActiveSession = {
  lessonHand?: LearnOpenRequest["lessonHand"];
  result: M1AnalyzeMidiResult;
  rawMidiBytes: ArrayBuffer;
  sourceContext: ProjectSourceContext;
  session: SessionSnapshot | null;
  projectName: string;
  savedProject?: SavedProject;
  unsaved: boolean;
  analysisWorker: Worker;
  libraryMelodyId?: string;
  sourceMusicXml?: string;
};
type SaveHandler = SaveSession;

class InvalidFixtureCandidateError extends Error {
  constructor(readonly result: M1AnalyzeMidiResult) {
    super("This fixture produced an invalid MIDI analysis result.");
  }
}

const DEMO_FIXTURE_ID = "tracked-demo-song";
export const DEFAULT_BUILTIN_MELODY_TITLE = "Гімн України";

declare global {
  interface Window {
    __m1LastResult?: M1AnalyzeMidiResult | null;
    __m1LastError?: string | null;
  }
}

function setDebugResult(result: M1AnalyzeMidiResult | null): void {
  if (debugGlobalsEnabled()) window.__m1LastResult = result;
}

function setDebugError(error: string | null): void {
  if (debugGlobalsEnabled()) window.__m1LastError = error;
}

export default function App() {
  const { dict, t, language } = useI18n();
  const [fixtureManifest, setFixtureManifest] = useState<FixtureManifest | null>(null);
  const [engineVersion, setEngineVersion] = useState("");
  const [active, setActive] = useState<ActiveSession | null>(null);
  const [lessonSession, setLessonSession] = useState<ActiveSession | null>(null);
  const [lessonStatus, setLessonStatus] = useState<StudioStatus>({ kind: "loading", message: "Preparing lesson…" });
  const [sessionProfile, setSessionProfile] = useState<PianistProfile | null>(null);
  const [status, setStatus] = useState<StudioStatus>({ kind: "loading", message: "Preparing the local studio…" });
  const [busy, setBusy] = useState(false);
  const [loadingExperience, setLoadingExperience] = useState<LoadingExperienceState | null>({
    generation: 0, phase: "startup", detail: "Preparing the local studio…",
  });
  // Keep the full-screen score visible until the first actual playable session.
  const [hasPlayedReadySession, setHasPlayedReadySession] = useState(false);
  const [playbackReadiness, setPlaybackReadiness] = useState<{
    requestId: string;
    blocker: PlaybackBlocker | null;
  } | null>(null);
  const handlePlaybackReadinessChange = useCallback((requestId: string, blocker: PlaybackBlocker | null) => {
    setPlaybackReadiness(previous => previous?.requestId === requestId && previous.blocker === blocker
      ? previous : { requestId, blocker });
    if (blocker === null) setHasPlayedReadySession(true);
  }, []);
  const [builtinMelodiesOpen, setBuiltinMelodiesOpen] = useState(false);
  const [libraryTransitionPending, setLibraryTransitionPending] = useState(false);
  const openBuiltinMelodies = useCallback(() => setBuiltinMelodiesOpen(true), []);
  const explainLessonUnavailableAction = useCallback((action: string) => {
    setLessonStatus({
      kind: "warning",
      message: `${action} is unavailable during a lesson. Close the lesson to return to your project.`,
    });
  }, []);
  const [dirty, setDirty] = useState(false);
  const [pendingCandidate, setPendingCandidate] = useState<ActiveSession | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [legacyResolution, setLegacyResolution] = useState<
    | { kind: "package"; file: File; fixtureId: string }
    | { kind: "saved"; project: SavedProject; fixtureId: string }
    | null
  >(null);
  const [legacyKeyStyle, setLegacyKeyStyle] = useState<M1KeyStyle | null>(null);
  const [pendingFingeringImport, setPendingFingeringImport] = useState<{
    description: string;
    projectName: string;
    midiBytes: ArrayBuffer;
    sourceContext: ProjectSourceContext;
    sourceMusicXml?: string;
    libraryMelodyId?: string;
    fingerMarkerCount: number;
    totalNoteCount: number;
  } | null>(null);
  const [developerFixtureId, setDeveloperFixtureId] = useState(DEMO_FIXTURE_ID);
  const [viewMode, setViewMode] = useState<StudioView>("performance");
  const [emptyScoreEditorMounted, setEmptyScoreEditorMounted] = useState(false);
  const [emptyScoreBlankNonce, setEmptyScoreBlankNonce] = useState(0);
  const [emptyScoreDraftPending, setEmptyScoreDraftPending] = useState(false);
  const [manifestError, setManifestError] = useState("");
  const [startupAttempt, setStartupAttempt] = useState(0);
  const retryStartup = useCallback(() => {
    setManifestError("");
    setStatus({ kind: "loading", message: "Retrying studio startup…" });
    setStartupAttempt(attempt => attempt + 1);
  }, []);
  const [fullScreenDialog, setFullScreenDialog] = useState<"preferences" | "pianist" | null>(null);
  const midiInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const saveHandlerRef = useRef<SaveHandler | null>(null);
  const updateApplyingRef = useRef(false);
  const dirtyRef = useRef(false);
  const activeRef = useRef<ActiveSession | null>(null);
  const lessonRequestGenerationRef = useRef(0);
  const lessonRequestControllerRef = useRef<AbortController | null>(null);
  const pendingLessonReadyRef = useRef<{ generation: number; resolve(): void; reject(error: Error): void } | null>(null);
  const deletionRegistryRef = useRef(new ProjectDeletionRegistry());
  const preparedRef = useRef<ActiveSession | null>(null);
  const preparedGenerationRef = useRef<number | null>(null);
  const operationLifecycleRef = useRef(new SessionOperationLifecycle());
  const startupRuntimePromiseRef = useRef<Promise<StartupRuntime> | null>(null);
  /** Ignore late Worker progress from canceled/superseded operations. */
  const reportLoading = useCallback((generation: number, detail: string, phase?: LoadingPhase, progress?: number) => {
    setLoadingExperience(previous => previous?.generation === generation
      ? { ...previous, phase: phase ?? phaseFromWorkerProgress(detail, previous.phase), detail, progress: measuredProgress(progress) }
      : previous);
  }, []);
  const autosaveService = useMemo(() => createAutosaveService({
    delayMs: 400,
    onError: (error) => setStatus({ kind: "error", message: `Session recovery could not be saved: ${error.message}` }),
  }), []);

  useEffect(() => {
    const onOpenLesson = (event: Event) => {
      const requestEvent = event as CustomEvent<LearnOpenRequest>;
      const request = requestEvent.detail;
      if (!request?.midi || typeof request.resolve !== "function" || typeof request.reject !== "function") return;
      requestEvent.preventDefault();
      pendingLessonReadyRef.current?.reject(new Error("Lesson opening was replaced by a newer request."));
      pendingLessonReadyRef.current = null;
      lessonRequestControllerRef.current?.abort();
      const controller = new AbortController();
      lessonRequestControllerRef.current = controller;
      const generation = ++lessonRequestGenerationRef.current;
      setLessonStatus({ kind: "loading", message: `Preparing ${request.midi.name}…` });

      void (async () => {
        try {
          const imported = await importScoreFileToMidi(request.midi, request.midi.name);
          if (controller.signal.aborted) throw new DOMException("Lesson loading canceled", "AbortError");
          let sourceMusicXml = imported.sourceMusicXml;
          if (request.score) {
            const score = await importScoreFileToMidi(request.score, request.score.name);
            sourceMusicXml = score.sourceMusicXml ?? sourceMusicXml;
          }
          if (controller.signal.aborted) throw new DOMException("Lesson loading canceled", "AbortError");
          const sourceContext: ProjectSourceContext = {
            fixtureId: "imported-midi",
            keyStyle: getSettings().keyStyle,
          };
          const projectId = `learn-${crypto.randomUUID()}`;
          const prepared = await prepareSourceCandidate({
            lessonHand: request.lessonHand,
            midiBytes: imported.midiBytes,
            projectId,
            revision: 0,
            engineVersion,
            sourceContext,
            signal: controller.signal,
          });
          if (controller.signal.aborted || generation !== lessonRequestGenerationRef.current) {
            prepared.analysisWorker.terminate();
            throw new DOMException("Lesson loading canceled", "AbortError");
          }
          setLessonSession({
            lessonHand: request.lessonHand,
            result: prepared.result,
            rawMidiBytes: imported.midiBytes,
            sourceContext,
            session: null,
            projectName: request.midi.name,
            unsaved: true,
            analysisWorker: prepared.analysisWorker,
            ...(sourceMusicXml ? { sourceMusicXml } : {}),
          });
          setLessonStatus({ kind: "idle", message: "Lesson ready." });
          pendingLessonReadyRef.current = { generation, resolve: request.resolve, reject: request.reject };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (generation === lessonRequestGenerationRef.current) {
            setLessonStatus({ kind: "error", message: `Lesson could not be opened: ${message}` });
          }
          request.reject(error instanceof Error ? error : new Error(message));
        }
      })();
    };

    const onCloseLesson = () => {
      lessonRequestGenerationRef.current += 1;
      lessonRequestControllerRef.current?.abort();
      lessonRequestControllerRef.current = null;
      pendingLessonReadyRef.current?.reject(new Error("Lesson opening was canceled."));
      pendingLessonReadyRef.current = null;
      setLessonSession(null);
    };

    window.addEventListener(LEARN_OPEN_EVENT, onOpenLesson);
    window.addEventListener(LEARN_CLOSE_EVENT, onCloseLesson);
    return () => {
      window.removeEventListener(LEARN_OPEN_EVENT, onOpenLesson);
      window.removeEventListener(LEARN_CLOSE_EVENT, onCloseLesson);
      lessonRequestControllerRef.current?.abort();
    };
  }, [engineVersion]);

  useEffect(() => {
    if (!lessonSession) return;
    const pending = pendingLessonReadyRef.current;
    if (pending && pending.generation === lessonRequestGenerationRef.current) {
      pendingLessonReadyRef.current = null;
      pending.resolve();
    }
    return () => lessonSession.analysisWorker.terminate();
  }, [lessonSession]);

  useEffect(() => registerAutosaveFlush(autosaveService, window, document), [autosaveService]);

  const beginProjectSave = useCallback((projectId: string) => deletionRegistryRef.current.beginSave(projectId), []);

  const handleProjectSaved = useCallback((projectId: string, saveEpoch: number) => {
    if (deletionRegistryRef.current.canReenable(projectId, saveEpoch)) {
      autosaveService.allowProject(projectId);
    }
    addRecentProjectId(projectId);
    window.dispatchEvent(new Event("studio-projects-changed"));
    dirtyRef.current = false;
    setDirty(false);
    setStatus({ kind: "saved", message: "Project saved to this browser." });
  }, [autosaveService]);

  const handleDeleteProject = useCallback((projectId: string) => {
    deletionRegistryRef.current.markDeleted(projectId);
    void clearProjectFsrsCards(projectId).catch(() => undefined);
    void autosaveService.clearProjectRecovery(projectId).then(() => {
      if (activeRef.current?.result.projectId === projectId) {
        setStatus({
          kind: "warning",
          message: "Project deleted. Autosave recovery is disabled for this open session; save it again to recreate the project.",
        });
      }
    }).catch((error) => setStatus({
      kind: "error",
      message: `Deleted project recovery could not be cleared: ${errorMessage(error)}`,
    }));
  }, [autosaveService]);

  const [swUpdateRegistration, setSwUpdateRegistration] = useState<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    recordDiagnostic("studio.status", { kind: status.kind, message: status.message, details: status.details,
      projectId: active?.result.projectId, openedRevision: active?.result.revision }, status.kind === "error" ? "error" : "info");
  }, [status, active?.result.projectId, active?.result.revision]);

  useEffect(() => {
    const onUpdateAvailable = (e: Event) => {
      const reg = (e as CustomEvent<{ registration: ServiceWorkerRegistration }>).detail?.registration;
      if (reg) {
        setSwUpdateRegistration(reg);
      }
    };
    window.addEventListener("sw-update-available", onUpdateAvailable);
    const registration = getCurrentServiceWorkerRegistration();
    let active = true;
    queueMicrotask(() => {
      if (active && registration?.waiting) setSwUpdateRegistration(registration);
    });
    return () => {
      active = false;
      window.removeEventListener("sw-update-available", onUpdateAvailable);
    };
  }, []);

  const handleApplyUpdate = useCallback(async () => {
    if (!swUpdateRegistration?.waiting || updateApplyingRef.current) return;
    updateApplyingRef.current = true;
    try {
      if (operationLifecycleRef.current.isPending() || preparedRef.current) throw new Error("Finish opening the project before applying the update.");
      setStatus({ kind: "saving", message: "Saving project before applying studio update…" });
      await applyGuardedStudioUpdate({
        getSession: () => saveHandlerRef.current,
        hasProject: () => activeRef.current !== null,
        flushRecovery: () => autosaveService.flush({ throwOnError: true }),
        activate: () => {
          if (operationLifecycleRef.current.isPending() || preparedRef.current) throw new Error("A project is being opened. Finish or cancel it before updating.");
          if (!swUpdateRegistration.waiting) throw new Error("The prepared update is no longer available.");
          const savedSession = saveHandlerRef.current;
          const savedIdentity = savedSession?.getState();
          const projectGeneration = operationLifecycleRef.current.getGeneration();
          setStatus({ kind: "loading", message: "Activating updated studio…" });
          navigator.serviceWorker.addEventListener("controllerchange", () => {
            void (async () => {
              try {
                await autosaveService.flush({ throwOnError: true });
                if (operationLifecycleRef.current.getGeneration() !== projectGeneration || operationLifecycleRef.current.isPending() || preparedRef.current ||
                    saveHandlerRef.current !== savedSession ||
                    (savedSession && savedIdentity && !isCommittedSaveCurrent(savedSession, { status: "committed", identity: savedIdentity }))) {
                  throw new Error("The project changed during update activation. The studio was kept open; save the latest changes before reloading.");
                }
                window.location.reload();
              } catch (error) {
                setSwUpdateRegistration(null);
                setStatus({ kind: "error", message: `Update activated without reloading: ${errorMessage(error)}` });
              }
            })();
          }, { once: true });
          skipWaiting(swUpdateRegistration);
        },
      });
    } catch (error) {
      setStatus({ kind: "error", message: `Update could not be applied: ${errorMessage(error)}` });
    } finally {
      updateApplyingRef.current = false;
    }
  }, [swUpdateRegistration, autosaveService]);

  useEffect(() => { document.title = "PianoMotion Studio"; }, []);

  useEffect(() => { activeRef.current = active; }, [active]);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  useEffect(() => {
    const lifecycle = operationLifecycleRef.current;
    const operation = lifecycle.begin("bootstrap");
    const isCurrent = () => lifecycle.isCurrent(operation);
    queueMicrotask(() => { if (isCurrent()) setLoadingExperience({
      generation: operation.generation, phase: "startup", detail: "Loading local studio manifests…",
    }); });
    let disposed = false;
    const cacheBust = import.meta.env.DEV ? `?t=${Date.now()}` : "";
    const runtimePromise = Promise.all([
      fetchJson(releaseAssetUrl(`m1-fixtures/manifest.json${cacheBust}`)),
      fetchJson(releaseAssetUrl(`python-core/source_manifest.json${cacheBust}`)),
      loadBuiltinMelodies().catch(() => [] as BuiltinMelodyEntry[]),
    ]).then(async ([fixturesUnknown, coreUnknown, melodiesUnknown]) => {
      const fixtures = fixturesUnknown as FixtureManifest;
      const core = coreUnknown as { engineVersion?: unknown };
      if (!fixtures.fixtureSources || typeof core.engineVersion !== "string" || !/^[a-f0-9]{64}$/.test(core.engineVersion)) {
        throw new Error("The packaged fixture or Python core manifest is invalid.");
      }
      await initializeAppPersistence();
      const runtime = {
        fixtureManifest: fixtures,
        engineVersion: core.engineVersion,
        melodies: Array.isArray(melodiesUnknown) ? melodiesUnknown as BuiltinMelodyEntry[] : [],
      };
      if (!disposed) {
        setFixtureManifest(runtime.fixtureManifest);
        setEngineVersion(runtime.engineVersion);
      }
      return runtime;
    });
    startupRuntimePromiseRef.current = runtimePromise;
    const bootstrap = async () => {
      try {
        const { engineVersion: coreEngineVersion, melodies } = await runtimePromise;
        if (!isCurrent()) return;

        const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
        const forceEmpty = urlParams?.has("empty");

        reportLoading(operation.generation, "Checking the saved session…", "restoring");
        const snapshot = await loadSessionSnapshot();
        if (!isCurrent()) return;
        if (!snapshot) {
          if (!forceEmpty) {
            const defaultEntry = melodies.find(
              (m) => m.title === DEFAULT_BUILTIN_MELODY_TITLE ||
                     m.title.toLowerCase().includes("гімн україни") ||
                     m.fileName.toLowerCase().includes("гімн україни")
            );
            if (defaultEntry) {
              setStatus({ kind: "loading", message: `Loading ${defaultEntry.title}…` });
              reportLoading(operation.generation, `Reading ${defaultEntry.title}…`, "reading");
              const midiBytes = await loadBuiltinMelodyBytes(defaultEntry, operation.signal);
              if (!isCurrent()) return;
              const sourceContext: ProjectSourceContext = {
                fixtureId: `builtin-${defaultEntry.id}`,
                keyStyle: getSettings().keyStyle,
              };
              const { result, analysisWorker } = await prepareSourceCandidate({
                midiBytes,
                projectId: crypto.randomUUID(),
                revision: 0,
                engineVersion: coreEngineVersion,
                sourceContext,
                signal: operation.signal,
                onProgress: (msg, progress) => { if (isCurrent()) { setStatus({ kind: "calculating", message: msg, progress: measuredProgress(progress) }); reportLoading(operation.generation, msg, undefined, progress); } },
              });
              if (!isCurrent()) {
                analysisWorker.terminate();
                return;
              }
              const initialSession: ActiveSession = {
                result,
                rawMidiBytes: midiBytes,
                sourceContext,
                session: null,
                projectName: defaultEntry.title,
                unsaved: false,
                analysisWorker,
              };
              activeRef.current = initialSession;
              setActive(initialSession);
              setSessionProfile(result.profile);
              setViewMode("performance");
              dirtyRef.current = false;
              setDirty(false);
              setDebugResult(result);
              setDebugError(null);
              setStatus({ kind: "saved", message: `Loaded ${defaultEntry.title}.` });
              return;
            }
          }
          if (isCurrent()) setStatus({ kind: "idle", message: "Open a MIDI file, a saved project, or the demo song to begin." });
          return;
        }
        reportLoading(operation.generation, "Verifying saved project identity…", "restoring");
        const assessed = await assessSessionSnapshot(snapshot, coreEngineVersion);
        if (!isCurrent()) return;
        if (!snapshot.result || !snapshot.rawMidiBytes || (assessed.status !== "compatible" && assessed.status !== "recompute-required")) {
          setStatus({ kind: "error", message: `Saved session could not be restored: ${assessed.reasons.join("; ") || assessed.status}. The saved data was retained.` });
          return;
        }
        const snapshotDocument = snapshot.document ?? snapshot.result.document!;
        const restoredSourceContext = snapshot.sourceContext ?? (
          snapshot.keyStyle && inferProjectFixtureId(snapshotDocument)
            ? { fixtureId: inferProjectFixtureId(snapshotDocument)!, keyStyle: snapshot.keyStyle }
            : null
        );
        if (!restoredSourceContext) {
          setStatus({ kind: "error", message: "The saved session has no verified source namespace and keyboard geometry. It was retained; open the source again or choose geometry in the Projects panel." });
          return;
        }
        const savedProject = snapshotToSavedProject(snapshot, restoredSourceContext);
        const rebuilt = await analyzeSavedProjectCandidate(savedProject, coreEngineVersion, operation.signal,
          (msg, progress) => { if (isCurrent()) { setStatus({ kind: "calculating", message: msg, progress: measuredProgress(progress) }); reportLoading(operation.generation, msg, undefined, progress); } },
          restoredSourceContext);
        if (!isCurrent()) { rebuilt.analysisWorker.terminate(); return; }
        const restoredSourceMusicXml = rebuilt.project.sourceMusicXml ?? savedProject.sourceMusicXml ?? snapshot.sourceMusicXml;
        const restored: ActiveSession = {
          result: rebuilt.result,
          rawMidiBytes: rebuilt.session.rawMidiBytes!,
          sourceContext: rebuilt.sourceContext,
          session: {
            ...rebuilt.session,
            viewMode: normalizeStudioView(snapshot.viewMode),
            sceneView: snapshot.sceneView,
            ...(restoredSourceMusicXml ? { sourceMusicXml: restoredSourceMusicXml } : {}),
          },
          projectName: savedProject.name,
          savedProject: rebuilt.project,
          unsaved: false,
          analysisWorker: rebuilt.analysisWorker,
          ...(restoredSourceMusicXml ? { sourceMusicXml: restoredSourceMusicXml } : {}),
        };
        activeRef.current = restored;
        setActive(restored);
        setViewMode(normalizeStudioView(snapshot.viewMode));
        setSessionProfile(rebuilt.result.profile);
        dirtyRef.current = false;
        setDirty(false);
        setDebugResult(rebuilt.result);
        setDebugError(null);
        setStatus({ kind: "saved", message: assessed.status === "compatible" ? "Previous project restored and checked against its original MIDI." : "Previous edits restored; rebuilding plans with the current engine." });
      } catch (error) {
        if (isCurrent()) {
          const message = errorMessage(error);
          setManifestError(message);
          setStatus({ kind: "error", message: `Studio startup failed: ${message}` });
        }
      } finally {
        if (isCurrent()) setLoadingExperience(null);
        lifecycle.finish(operation);
      }
    };
    void bootstrap();
    return () => {
      disposed = true;
      lifecycle.cancel();
      preparedRef.current?.analysisWorker.terminate();
      preparedRef.current = null;
      preparedGenerationRef.current = null;
    };
  }, [reportLoading, startupAttempt]);

  const fixtureIds = useMemo(() => Object.keys(fixtureManifest?.fixtureSources ?? {}).sort(), [fixtureManifest]);

  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  }, []);

  const registerSaveHandler = useCallback((handler: SaveHandler | null) => {
    saveHandlerRef.current = handler;
  }, []);

  const commitCandidate = useCallback((candidate: ActiveSession) => {
    setLibraryTransitionPending(false);
    setEmptyScoreDraftPending(false);
    preparedRef.current = null;
    preparedGenerationRef.current = null;
    activeRef.current = candidate;
    setActive(candidate);
    setSessionProfile(candidate.result.profile);
    setFullScreenDialog(null);
    setViewMode(candidate.session ? normalizeStudioView(candidate.session.viewMode) : "performance");
    markDirty(candidate.unsaved);
    if (candidate.libraryMelodyId) recordRecentMelody(candidate.libraryMelodyId);
    setPendingCandidate(null);
    setConfirmReplace(false);
    setStatus({ kind: candidate.unsaved ? "modified" : "saved", message: candidate.unsaved ? "Project opened. Save it to keep this version in your project list." : `Opened ${candidate.projectName}.` });
    if (!candidate.unsaved && candidate.savedProject) {
      addRecentProjectId(candidate.savedProject.projectId);
      window.dispatchEvent(new Event("studio-projects-changed"));
    }
    setDebugResult(candidate.result);
    setDebugError(null);
  }, [markDirty]);

  const beginOpenOperation = useCallback(() => {
    const operation = operationLifecycleRef.current.begin("open");
    setBusy(operationLifecycleRef.current.isBusy());
    return operation;
  }, []);

  const finishOpenOperation = useCallback((operation: SessionOperation) => {
    const lifecycle = operationLifecycleRef.current;
    if (!lifecycle.isCurrent(operation)) return false;
    lifecycle.finish(operation);
    setBusy(lifecycle.isBusy());
    setLoadingExperience(null);
    return true;
  }, []);

  const runCandidate = useCallback(async (
    description: string,
    prepare: (signal: AbortSignal, progress: (message: string, progress?: number) => void, engineVersion: string) => Promise<ActiveSession>,
    operation: SessionOperation = beginOpenOperation(),
    options?: { replaceInPlace?: boolean },
  ) => {
    const lifecycle = operationLifecycleRef.current;
    if (!lifecycle.isCurrent(operation)) return;
    preparedRef.current?.analysisWorker.terminate();
    preparedRef.current = null;
    preparedGenerationRef.current = null;
    const { signal } = operation;
    setLoadingExperience({ generation: operation.generation,
      phase: description === "saved project" ? "restoring" : "reading",
      detail: `Opening ${description}…` });
    setPendingCandidate(null);
    setConfirmReplace(false);
    setStatus({ kind: "calculating", message: `Validating ${description}…` });
    setDebugError(null);
    try {
      const runtimePromise = startupRuntimePromiseRef.current;
      if (!runtimePromise) throw new Error("The studio startup manifest is not ready.");
      const runtime = await runtimePromise;
      if (!lifecycle.isCurrent(operation)) return;
      const candidate = await prepare(signal, (message, progress) => {
        if (lifecycle.isCurrent(operation)) {
          setStatus({ kind: "calculating", message, progress: measuredProgress(progress) });
          reportLoading(operation.generation, message, undefined, progress);
        }
      }, runtime.engineVersion);
      if (!lifecycle.isCurrent(operation)) {candidate.analysisWorker.terminate(); return;}
      if (!options?.replaceInPlace && dirtyRef.current && activeRef.current) {
        preparedRef.current = candidate;
        preparedGenerationRef.current = operation.generation;
        setPendingCandidate(candidate);
        setConfirmReplace(true);
        setStatus({ kind: "modified", message: "The new project is ready. Save or discard your unsaved changes before switching." });
      } else commitCandidate(candidate);
    } catch (error) {
      if (!lifecycle.isCurrent(operation)) return;
      if (error instanceof InvalidFixtureCandidateError) {
        setDebugResult(error.result);
        setDebugError(null);
        setPendingCandidate(null);
        setConfirmReplace(false);
        setStatus({ kind: "error", message: "Fixture analysis returned an invalid MIDI result. The open project was left unchanged." });
        return;
      }
      const message = errorMessage(error);
      setDebugError(message);
      setPendingCandidate(null);
      setConfirmReplace(false);
      setStatus({ kind: "error", message: `${description} was not opened: ${message}` });
    } finally {
      if (lifecycle.isCurrent(operation)) {
        if (!preparedRef.current) setLibraryTransitionPending(false);
        finishOpenOperation(operation);
      }
    }
  }, [commitCandidate, reportLoading, beginOpenOperation, finishOpenOperation]);

  const analyzeAndOpenImportedScore = useCallback(async (
    pending: {
      description: string;
      projectName: string;
      midiBytes: ArrayBuffer;
      sourceContext: ProjectSourceContext;
      sourceMusicXml?: string;
      libraryMelodyId?: string;
    },
    fingeringImportMode: M1FingeringImportMode,
  ) => {
    await runCandidate(pending.description, async (signal, progress, runtimeEngineVersion) => {
      const { result, analysisWorker } = await prepareSourceCandidate({
        midiBytes: pending.midiBytes,
        projectId: crypto.randomUUID(),
        revision: 0,
        engineVersion: runtimeEngineVersion,
        sourceContext: pending.sourceContext,
        fingeringImportMode,
        signal,
        onProgress: progress,
      });
      return {
        result,
        rawMidiBytes: pending.midiBytes,
        ...(pending.sourceMusicXml ? { sourceMusicXml: pending.sourceMusicXml } : {}),
        ...(pending.libraryMelodyId ? { libraryMelodyId: pending.libraryMelodyId } : {}),
        sourceContext: pending.sourceContext,
        session: null,
        projectName: pending.projectName,
        unsaved: true,
        analysisWorker,
      };
    });
  }, [runCandidate]);

  const continueFingeringImport = useCallback(async (mode: M1FingeringImportMode) => {
    const pending = pendingFingeringImport;
    if (!pending) return;
    setPendingFingeringImport(null);
    if (pending.libraryMelodyId) setLibraryTransitionPending(true);
    await analyzeAndOpenImportedScore(pending, mode);
  }, [pendingFingeringImport, analyzeAndOpenImportedScore]);

  const openMidiFile = useCallback(async (file: File) => {
    setPendingFingeringImport(null);
    let imported: Awaited<ReturnType<typeof importScoreFileToMidi>>;
    try {
      imported = await importScoreFileToMidi(file, file.name);
    } catch (error) {
      const message = errorMessage(error);
      setDebugError(message);
      setStatus({ kind: "error", message: `${file.name} was not opened: ${message}` });
      return;
    }
    const midiBytes = imported.midiBytes;
    const sourceContext: ProjectSourceContext = { fixtureId: "imported-midi", keyStyle: getSettings().keyStyle };
    const projectName = imported.title || file.name;
    const embedded = inspectEmbeddedFingering(midiBytes);
    if (embedded.fingerMarkerCount > 0) {
      setLibraryTransitionPending(false);
      setPendingFingeringImport({
        description: file.name,
        projectName,
        midiBytes,
        sourceContext,
        ...(imported.sourceMusicXml ? { sourceMusicXml: imported.sourceMusicXml } : {}),
        fingerMarkerCount: embedded.fingerMarkerCount,
        totalNoteCount: Math.max(embedded.fingerMarkerCount, embedded.totalNoteCount),
      });
      return;
    }
    await analyzeAndOpenImportedScore({
      description: file.name,
      projectName,
      midiBytes,
      sourceContext,
      ...(imported.sourceMusicXml ? { sourceMusicXml: imported.sourceMusicXml } : {}),
    }, "auto");
  }, [analyzeAndOpenImportedScore]);

  const handleApplyEditedScore = useCallback(async (
    compiled: CompiledScoreResult,
    options: { asNewProject: boolean },
  ) => {
    const current = activeRef.current;
    const inPlace = !options.asNewProject && Boolean(current);
    const projectId = inPlace && current ? current.result.projectId : crypto.randomUUID();
    const revision = inPlace && current ? current.result.revision + 1 : 0;
    const sourceContext: ProjectSourceContext =
      inPlace && current
        ? current.sourceContext
        : { fixtureId: "imported-midi", keyStyle: getSettings().keyStyle };
    const projectName = compiled.title || (inPlace && current ? current.projectName : dict.scoreEditor.newStudyTitle);

    await runCandidate(
      projectName,
      async (signal, progress, runtimeEngineVersion) => {
        const { result, analysisWorker } = await prepareSourceCandidate({
          midiBytes: compiled.midiBytes,
          projectId,
          revision,
          engineVersion: runtimeEngineVersion,
          sourceContext,
          fingeringImportMode: "auto",
          signal,
          onProgress: progress,
        });
        return {
          result,
          rawMidiBytes: compiled.midiBytes,
          sourceMusicXml: compiled.normalizedMusicXml,
          sourceContext,
          session: null,
          projectName,
          unsaved: true,
          analysisWorker,
        };
      },
      beginOpenOperation(),
      { replaceInPlace: inPlace },
    );
  }, [beginOpenOperation, dict.scoreEditor.newStudyTitle, runCandidate]);

  const openBuiltinMelody = useCallback(async (entry: BuiltinMelodyEntry) => {
    setPendingFingeringImport(null);
    setLibraryTransitionPending(true);
    setBuiltinMelodiesOpen(false);
    await runCandidate(entry.title, async (signal, progress, runtimeEngineVersion) => {
      progress(`Loading ${entry.title}…`);
      const midiBytes = await loadBuiltinMelodyBytes(entry, signal);
      const sourceContext: ProjectSourceContext = {
        fixtureId: `builtin-${entry.id}`, keyStyle: getSettings().keyStyle,
      };
      const { result, analysisWorker } = await prepareSourceCandidate({
        midiBytes, projectId: crypto.randomUUID(), revision: 0, engineVersion: runtimeEngineVersion,
        sourceContext, signal, onProgress: progress,
      });
      return { result, rawMidiBytes: midiBytes, sourceContext, session: null,
        projectName: entry.title, unsaved: true, analysisWorker, libraryMelodyId: entry.id };
    });
  }, [runCandidate]);

  const openLocalMelody = useCallback(async (
    entry: LocalFolderEntry,
    midiBytes: ArrayBuffer,
    sourceMusicXml?: string,
  ) => {
    setPendingFingeringImport(null);
    setBuiltinMelodiesOpen(false);
    const sourceContext: ProjectSourceContext = {
      fixtureId: `local-${entry.id}`, keyStyle: getSettings().keyStyle,
    };
    const embedded = inspectEmbeddedFingering(midiBytes);
    if (embedded.fingerMarkerCount > 0) {
      setLibraryTransitionPending(false);
      setPendingFingeringImport({
        description: entry.title,
        projectName: entry.title,
        midiBytes,
        sourceContext,
        ...(sourceMusicXml ? { sourceMusicXml } : {}),
        libraryMelodyId: entry.id,
        fingerMarkerCount: embedded.fingerMarkerCount,
        totalNoteCount: Math.max(embedded.fingerMarkerCount, embedded.totalNoteCount),
      });
      return;
    }
    setLibraryTransitionPending(true);
    await analyzeAndOpenImportedScore({
      description: entry.title,
      projectName: entry.title,
      midiBytes,
      sourceContext,
      ...(sourceMusicXml ? { sourceMusicXml } : {}),
      libraryMelodyId: entry.id,
    }, "auto");
  }, [analyzeAndOpenImportedScore]);

  const openFixture = useCallback(async (fixtureId: string) => {
    const operation = beginOpenOperation();
    const fixture = fixtureManifest?.fixtureSources[fixtureId];
    if (!fixture || !engineVersion) {
      setStatus({ kind: "error", message: "The selected demo fixture is not available." });
      finishOpenOperation(operation);
      return;
    }
    await runCandidate(fixtureId, async (signal, progress, runtimeEngineVersion) => {
      progress(`Loading ${fixtureId}…`);
      const response = await fetch(releaseAssetUrl(`m1-fixtures/${fixture.fixturePath}`), { signal });
      if (!response.ok) throw new Error(`Could not load demo MIDI (HTTP ${response.status}).`);
      const midiBytes = await response.arrayBuffer();
      if (await sha256(midiBytes) !== fixture.fixtureSha256) throw new Error("Demo MIDI checksum verification failed.");
      const sourceContext: ProjectSourceContext = { fixtureId, keyStyle: getSettings().keyStyle };
      const {result, analysisWorker} = await prepareSourceCandidate({
        midiBytes,
        projectId: crypto.randomUUID(),
        revision: 0,
        engineVersion: runtimeEngineVersion,
        sourceContext,
        signal,
        onProgress: progress,
        allowInvalidResult: true,
      });
      if (result.status === "invalid") {analysisWorker.terminate(); throw new InvalidFixtureCandidateError(result);}
      return { result, rawMidiBytes: midiBytes, sourceContext, session: null, projectName: fixtureId, unsaved: true, analysisWorker };
    }, operation);
  }, [engineVersion, fixtureManifest, runCandidate, beginOpenOperation, finishOpenOperation]);

  const cancelCandidate = useCallback(() => {
    setPendingFingeringImport(null);
    setLibraryTransitionPending(false);
    operationLifecycleRef.current.cancel();
    preparedRef.current?.analysisWorker.terminate();
    preparedRef.current = null;
    preparedGenerationRef.current = null;
    setBusy(operationLifecycleRef.current.isBusy());
    setLoadingExperience(null);
    setPendingCandidate(null);
    setConfirmReplace(false);
    setDebugError(null);
    setStatus({ kind: dirtyRef.current ? "modified" : activeRef.current ? "saved" : "idle", message: activeRef.current ? "Open operation canceled. The current project remains available." : "Open operation canceled." });
  }, []);

  const runSavedProject = useCallback(async (
    project: SavedProject,
    sourceContextOverride?: ProjectSourceContext,
    operation?: SessionOperation,
  ) => {
    await runCandidate("saved project", async (signal, progress, runtimeEngineVersion) => {
      progress("Loading saved project…");
      const rebuilt = await analyzeSavedProjectCandidate(project, runtimeEngineVersion, signal, progress, sourceContextOverride);
      return {
        result: rebuilt.result,
        rawMidiBytes: rebuilt.session.rawMidiBytes!,
        sourceContext: rebuilt.sourceContext,
        session: rebuilt.session,
        savedProject: rebuilt.project,
        projectName: rebuilt.project.name,
        unsaved: false,
        analysisWorker: rebuilt.analysisWorker,
        sourceMusicXml: rebuilt.project.sourceMusicXml ?? rebuilt.session.sourceMusicXml,
      };
    }, operation);
  }, [runCandidate]);

  const openSavedProject = useCallback(async (projectId: string) => {
    const operation = beginOpenOperation();
    try {
      const project = await getProject(projectId);
      if (!operationLifecycleRef.current.isCurrent(operation)) return;
      if (!project) throw new Error("That saved project no longer exists in this browser.");
      if (!project.sourceContext) {
        const fixtureId = inferProjectFixtureId(project.document);
        if (!fixtureId) throw new Error("Saved project source IDs are ambiguous; the original MIDI cannot be matched safely.");
        setLegacyResolution({ kind: "saved", project, fixtureId });
        setLegacyKeyStyle(null);
        setStatus({ kind: "modified", message: "This older project does not record keyboard geometry. Choose its original geometry to continue." });
        finishOpenOperation(operation);
        return;
      }
      await runSavedProject(project, undefined, operation);
    } catch (error) {
      if (operationLifecycleRef.current.isCurrent(operation)) {
        setLibraryTransitionPending(false);
        setStatus({ kind: "error", message: "Saved project was not opened: " + errorMessage(error) });
        finishOpenOperation(operation);
      }
    }
  }, [runSavedProject, beginOpenOperation, finishOpenOperation]);

  const runOpenPackageFile = useCallback(async (
    file: File,
    legacySourceContext?: ProjectSourceContext,
    operation?: SessionOperation,
  ) => {
    await runCandidate(file.name, async (signal, progress, runtimeEngineVersion) => {
      progress(`Validating project package ${file.name}…`);
      const pkg = await importProjectPackageFile(file, legacySourceContext);
      if (signal.aborted) throw new DOMException("Project open canceled", "AbortError");
      const project = projectPackageToSavedProject(pkg);
      const existing = await getProject(project.projectId);
      if (existing) {
        const newProjectId = crypto.randomUUID();
        const document = { ...project.document, projectId: newProjectId };
        const fingeringPlan = project.fingeringPlan ? { ...project.fingeringPlan, projectId: newProjectId } : project.fingeringPlan;
        project.projectId = newProjectId;
        project.document = document;
        project.fingeringPlan = fingeringPlan;
        project.performancePlan = project.performancePlan ? { ...project.performancePlan, projectId: newProjectId } : project.performancePlan;
        project.motionPlan = project.motionPlan ? { ...project.motionPlan, projectId: newProjectId } : project.motionPlan;
      }
      const rebuilt = await analyzeSavedProjectCandidate(project, runtimeEngineVersion, signal, progress, legacySourceContext);
      return {
        result: rebuilt.result,
        rawMidiBytes: rebuilt.session.rawMidiBytes!,
        sourceContext: rebuilt.sourceContext,
        session: rebuilt.session,
        savedProject: rebuilt.project,
        projectName: rebuilt.project.name,
        unsaved: true,
        analysisWorker: rebuilt.analysisWorker,
        sourceMusicXml: rebuilt.project.sourceMusicXml ?? rebuilt.session.sourceMusicXml,
      };
    }, operation);
  }, [runCandidate]);

  const openPackageFile = useCallback(async (file: File) => {
    const operation = beginOpenOperation();
    try {
      const fixtureId = await inspectLegacyProjectPackageFile(file);
      if (!operationLifecycleRef.current.isCurrent(operation)) return;
      if (fixtureId !== undefined) {
        if (!fixtureId) throw new Error("Legacy project source IDs are ambiguous; source context cannot be recovered safely.");
        setLegacyResolution({ kind: "package", file, fixtureId });
        setLegacyKeyStyle(null);
        setStatus({ kind: "modified", message: "This older package does not record keyboard geometry. Choose its original geometry before opening it." });
        finishOpenOperation(operation);
        return;
      }
      await runOpenPackageFile(file, undefined, operation);
    } catch (error) {
      if (operationLifecycleRef.current.isCurrent(operation)) {
        setLibraryTransitionPending(false);
        setStatus({ kind: "error", message: "Project package was not opened: " + errorMessage(error) });
        finishOpenOperation(operation);
      }
    }
  }, [runOpenPackageFile, beginOpenOperation, finishOpenOperation]);

  const continueLegacyOpen = useCallback(() => {
    const legacy = legacyResolution;
    if (!legacy || !legacyKeyStyle) return;
    const sourceContext: ProjectSourceContext = { fixtureId: legacy.fixtureId, keyStyle: legacyKeyStyle };
    setLegacyResolution(null);
    setLegacyKeyStyle(null);
    if (legacy.kind === "package") void runOpenPackageFile(legacy.file, sourceContext);
    else void runSavedProject(legacy.project, sourceContext);
  }, [legacyKeyStyle, legacyResolution, runOpenPackageFile, runSavedProject]);

  const chooseReplace = useCallback(async (choice: "save" | "discard" | "cancel") => {
    const candidate = pendingCandidate;
    const candidateGeneration = preparedGenerationRef.current;
    const lifecycle = operationLifecycleRef.current;
    if (!candidate || candidateGeneration === null || candidateGeneration !== lifecycle.getGeneration() || preparedRef.current !== candidate) return;
    if (choice === "cancel") {
      setLibraryTransitionPending(false);
      candidate.analysisWorker.terminate();
      preparedRef.current = null;
      preparedGenerationRef.current = null;
      setPendingCandidate(null);
      setConfirmReplace(false);
      setStatus({ kind: "modified", message: "The current project remains open with its unsaved changes." });
      return;
    }
    if (choice === "save") {
      const save = saveHandlerRef.current;
      if (!save) {
        setStatus({ kind: "error", message: "The current project could not be saved; it remains open." });
        return;
      }
      setStatus({ kind: "saving", message: "Saving the current project before switching…" });
      try {
        const saved = await save.save();
        if (candidateGeneration !== lifecycle.getGeneration() || preparedRef.current !== candidate) return;
        if (saveHandlerRef.current !== save || !isCommittedSaveCurrent(save, saved)) {
          setStatus({ kind: "error", message: saved.status === "committed"
            ? "New changes were made while saving. The current project remains open."
            : saved.reason });
          return;
        }
      } catch (error) {
        if (candidateGeneration !== lifecycle.getGeneration() || preparedRef.current !== candidate) return;
        setStatus({ kind: "error", message: `Save failed: ${errorMessage(error)}` });
        return;
      }
      markDirty(false);
    }
    commitCandidate(candidate);
  }, [commitCandidate, markDirty, pendingCandidate]);

  const onMidiInput = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) void openMidiFile(file);
  }, [openMidiFile]);
  const onPackageInput = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) void openPackageFile(file);
  }, [openPackageFile]);

  const developerTools = (
    <div className="studio-developer-tools">
      {manifestError && <p role="alert">{manifestError}</p>}
      <label htmlFor="fixture-select">Tracked MIDI fixture</label>
      <select id="fixture-select" value={developerFixtureId} disabled={!fixtureManifest || busy} onChange={(event) => setDeveloperFixtureId(event.currentTarget.value)}>
        {fixtureIds.map((fixtureId) => <option key={fixtureId} value={fixtureId}>{fixtureId}</option>)}
      </select>
      <button id="analyze-button" type="button" disabled={!engineVersion || busy} onClick={() => void openFixture(developerFixtureId)}>
        {busy ? "Analyzing…" : "Analyze fixture"}
      </button>
      <button id="cancel-button" type="button" disabled={!busy} onClick={cancelCandidate}>Cancel</button>
      <p>Engine hash: {engineVersion || "loading"}</p>
    </div>
  );

  const inspector = (tab: "scene" | "pianist" | "audio" | "diagnostics") => {
    if (tab === "diagnostics") return <section aria-label="Diagnostics"><h2>Diagnostics</h2><p>{status.message}</p><DiagnosticLogControls /><details><summary>Developer tools</summary>{developerTools}</details></section>;
    return <section aria-label={tab}><h2>{tab === "scene" ? "Scene" : tab === "pianist" ? "Pianist" : "Audio"}</h2><p>Open a MIDI project to edit its studio settings.</p></section>;
  };

  const dialogs = <>
    {builtinMelodiesOpen && (
      <Suspense fallback={null}>
        <LazyBuiltinMelodiesDialog open={builtinMelodiesOpen} onClose={() => setBuiltinMelodiesOpen(false)}
          onChoose={openBuiltinMelody} onChooseLocal={openLocalMelody} busy={busy || !engineVersion} />
      </Suspense>
    )}
    {pendingFingeringImport && <StudioDialog
      title={dict.dialogs.fingeringImportTitle} titleId="fingering-import-title"
      description={t("dialogs.fingeringImportDescription", {
        name: pendingFingeringImport.projectName,
        count: pendingFingeringImport.fingerMarkerCount,
        total: pendingFingeringImport.totalNoteCount,
      })}
      onClose={() => { setPendingFingeringImport(null); setLibraryTransitionPending(false); }}
    >
        <div className="studio-confirm-actions">
          <button type="button" onClick={() => void continueFingeringImport("preserve")}>{dict.dialogs.useFileFingering}</button>
          <button type="button" onClick={() => void continueFingeringImport("recalculate")}>{dict.dialogs.recalculateFingering}</button>
          <button type="button" onClick={() => { setPendingFingeringImport(null); setLibraryTransitionPending(false); }}>{dict.common.cancel}</button>
        </div>
    </StudioDialog>}
    {confirmReplace && pendingCandidate && <StudioDialog
      title={dict.dialogs.unsavedTitle} titleId="replace-project-title"
      description={t("dialogs.unsavedDescription", { name: pendingCandidate.projectName })}
      onClose={() => {void chooseReplace("cancel");}}
    >
        <div className="studio-confirm-actions">
          <button type="button" onClick={() => void chooseReplace("save")}>{dict.dialogs.saveAndOpen}</button>
          <button type="button" onClick={() => void chooseReplace("discard")}>{dict.dialogs.discardAndOpen}</button>
          <button type="button" onClick={() => void chooseReplace("cancel")}>{dict.common.cancel}</button>
        </div>
    </StudioDialog>}
    {legacyResolution && <StudioDialog
      title={dict.dialogs.legacyTitle} titleId="legacy-geometry-title"
      description={dict.dialogs.legacyDescription}
      onClose={() => {setLegacyResolution(null); setLegacyKeyStyle(null); setLibraryTransitionPending(false);}}
    >
        <fieldset>
          <legend>{dict.settings.keyStyle}</legend>
          <label><input type="radio" name="legacy-key-style" value="realistic" checked={legacyKeyStyle === "realistic"} onChange={() => setLegacyKeyStyle("realistic")} /> {dict.settings.realisticKeys}</label>
          <label><input type="radio" name="legacy-key-style" value="equal" checked={legacyKeyStyle === "equal"} onChange={() => setLegacyKeyStyle("equal")} /> {dict.settings.equalKeys}</label>
        </fieldset>
        <div className="studio-confirm-actions">
          <button type="button" disabled={!legacyKeyStyle} onClick={continueLegacyOpen}>{dict.dialogs.verifyAndOpen}</button>
          <button type="button" onClick={() => { setLegacyResolution(null); setLegacyKeyStyle(null); setLibraryTransitionPending(false); }}>{dict.common.cancel}</button>
        </div>
    </StudioDialog>}
    {fullScreenDialog === "preferences" && <StudioDialog screen title={dict.header.preferences} description={dict.settings.title} onClose={() => setFullScreenDialog(null)}>
      <Suspense fallback={null}>
        <LazySettingsModal presentation="workspace" isOpen onClose={() => setFullScreenDialog(null)} />
      </Suspense>
    </StudioDialog>}
    {fullScreenDialog === "pianist" && <StudioDialog screen title={dict.pianist.title} description={dict.pianist.subtitle} onClose={() => setFullScreenDialog(null)}>
      <Suspense fallback={null}>
        <LazyProfileModal presentation="workspace" initialProfile={active ? sessionProfile ?? active.result.profile : undefined} isOpen onClose={() => setFullScreenDialog(null)} />
      </Suspense>
    </StudioDialog>}
  </>;

  const [emptyMidiStatus, setEmptyMidiStatus] = useState<WebMidiInputStatus | null>(null);
  useEffect(() => {
    if (active || viewMode !== "score") return;
    const mgr = getSharedWebMidiInputManager();
    return mgr.subscribeStatus(setEmptyMidiStatus);
  }, [active, viewMode]);

  const handleEmptyViewModeChange = useCallback((next: StudioView) => {
    if (next === "score") setEmptyScoreEditorMounted(true);
    setViewMode(next);
  }, []);
  const handleEmptyCreateBlankScore = useCallback(() => {
    setEmptyScoreEditorMounted(true);
    setEmptyScoreDraftPending(false);
    setEmptyScoreBlankNonce((nonce) => nonce + 1);
    setViewMode("score");
  }, []);

  const emptyWorkspace = (
    <>
      {emptyScoreEditorMounted && (
        <div
          style={{ display: viewMode === "score" ? "contents" : "none" }}
          aria-hidden={viewMode !== "score"}
          data-testid="empty-score-editor-container"
        >
          <Suspense fallback={null}>
            <LazyScoreEditorPane
              key={emptyScoreBlankNonce}
              isActive={viewMode === "score"}
              sourceKey="empty-blank-score"
              initialMusicXml=""
              projectTitle={dict.scoreEditor.newStudyTitle}
              projectBpm={100}
              midiInputStatus={emptyMidiStatus}
              onConnectMidi={() => { void getSharedWebMidiInputManager().requestPermissionFromUserGesture(); }}
              onApplyEditedScore={handleApplyEditedScore}
              onDraftChange={setEmptyScoreDraftPending}
              busy={busy}
            />
          </Suspense>
        </div>
      )}
      {viewMode !== "score" && <div className="studio-welcome" data-testid="studio-welcome">
        <p className="studio-welcome__eyebrow">{dict.welcome.eyebrow}</p>
        <h1>{dict.welcome.title}</h1>
        <p>{dict.welcome.subtitle}</p>
        {manifestError && <p role="alert">{manifestError}</p>}
        <div className="studio-welcome__actions">
          <button type="button" onClick={() => midiInputRef.current?.click()}>{dict.welcome.openMidi}</button>
          <button type="button" id="welcome-new-score-btn" onClick={handleEmptyCreateBlankScore}>{dict.scoreEditor.newBlankScore}</button>
          <button type="button" onClick={openBuiltinMelodies}>{dict.welcome.browseMelodies}</button>
          <button type="button" onClick={() => projectInputRef.current?.click()}>{dict.welcome.openProject}</button>
          <button type="button" disabled={!fixtureManifest || busy} onClick={() => void openFixture(DEMO_FIXTURE_ID)}>{dict.welcome.playDemo}</button>
          {manifestError && <button type="button" onClick={retryStartup}>{dict.common.retry}</button>}
        </div>
      </div>}
    </>
  );

  // Player-local operations (such as editing/replanning or preparing audio)
  // have their own genuine StudioStatus, separate from App's source-open lifecycle.
  const stageLoading: LoadingExperienceState | null = active &&
    (status.kind === "loading" || status.kind === "calculating")
    ? { generation: -1, phase: phaseFromWorkerProgress(status.message, "analysis"), detail: status.message, progress: measuredProgress(status.progress) }
    : null;
  // A finished MIDI analysis is NOT equivalent to playback readiness: the
  // newly mounted player still decodes and prepares its selected SoundFont.
  // Match the session identity so a prior player's "ready" cannot dismiss the
  // current source's indicator during a switch.
  const readinessBlocker: PlaybackBlocker | null = active
    ? playbackReadiness?.requestId === active.result.requestId
      ? playbackReadiness.blocker
      : "audio"
    : null;
  const awaitingPlayback: LoadingExperienceState | null = active && readinessBlocker && status.kind !== "error"
    ? {
      generation: -2,
      phase: readinessBlocker,
      detail: readinessBlocker === "audio" ? "Preparing the selected audio output…"
        : readinessBlocker === "analysis" ? "Preparing the playback plan…"
          : "Opening your project…",
    }
    : null;
  const displayedLoading = loadingExperience ?? stageLoading ?? awaitingPlayback;
  const shellStatus: StudioStatus = active ? status : (busy ? { kind: "calculating", message: status.message } : status);

  const studioFooterAddon = (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
      {swUpdateRegistration && (
        <button
          type="button"
          className="studio-update-button"
          onClick={() => void handleApplyUpdate()}
          title={dict.dialogs.updateDescription}
          style={{
            background: "#22c55e",
            color: "#0a0c0d",
            fontWeight: 600,
            fontSize: "11px",
            padding: "2px 8px",
            borderRadius: "4px",
            border: "none",
            cursor: "pointer",
          }}
        >
          {dict.dialogs.updateReady}
        </button>
      )}
      <StudioReleaseDetails description="Browser-based piano studio with 3D hands, MIDI analysis, fingering tools, practice loops and bookmarks, and musical loading feedback. The release version and content build ID identify the exact published build." />
    </div>
  );

  return <>
    <input ref={midiInputRef} id="midi-file" type="file" accept={SCORE_FILE_INPUT_ACCEPT} hidden onChange={onMidiInput} />
    <input ref={projectInputRef} id="project-file" type="file" accept=".json,application/json" hidden onChange={onPackageInput} />
    <div style={lessonSession ? { display: "none" } : undefined}>
    {active ? <PianoPlayer
      key={active.result.requestId}
      result={active.result}
      analysisWorker={active.analysisWorker}
      projectName={active.projectName}
      rawMidiBytes={active.rawMidiBytes}
      sourceContext={active.sourceContext}
      sourceMusicXml={active.sourceMusicXml}
      engineVersion={engineVersion}
      initialSession={active.session}
      initialViewMode={viewMode}
      isDirty={dirty}
      status={status}
      busy={busy}
      autosaveService={autosaveService}
      suspended={Boolean(lessonSession)}
      onViewModeChange={setViewMode}
      onStatusChange={setStatus}
      onPlaybackReadinessChange={handlePlaybackReadinessChange}
      onOpenMidi={() => midiInputRef.current?.click()}
      onOpenBuiltinMelodies={openBuiltinMelodies}
      onApplyEditedScore={handleApplyEditedScore}
      libraryOpen={builtinMelodiesOpen || libraryTransitionPending}
      onOpenPackage={() => projectInputRef.current?.click()}
      onOpenPreferences={() => setFullScreenDialog("preferences")}
      onOpenPianist={() => setFullScreenDialog("pianist")}
      onOpenProject={openSavedProject}
      onDeleteProject={handleDeleteProject}
      onRegisterSaveHandler={registerSaveHandler}
      onDirtyChange={markDirty}
      onProfileStateChange={setSessionProfile}
      developerTools={developerTools}
      dialogs={lessonSession ? undefined : dialogs}
      footerAddon={studioFooterAddon}
      onProjectSaved={handleProjectSaved}
      onBeginProjectSave={beginProjectSave}
    /> : <StudioShell
      projectName="Untitled project"
      hasProject={false}
      viewMode={viewMode}
      onViewModeChange={handleEmptyViewModeChange}
      status={shellStatus}
      scoreDraftPending={emptyScoreDraftPending}
      busy={busy}
      onOpenMidi={() => midiInputRef.current?.click()}
      onOpenBuiltinMelodies={openBuiltinMelodies}
      onCreateBlankScore={handleEmptyCreateBlankScore}
      onOpenPackage={() => projectInputRef.current?.click()}
      onOpenPreferences={() => setFullScreenDialog("preferences")}
      onOpenPianist={() => setFullScreenDialog("pianist")}
      projectsPanel={<ProjectsPanel
        onOpenProject={(id) => void openSavedProject(id)}
        onOpenBuiltinMelodies={openBuiltinMelodies}
        onDeleteProject={handleDeleteProject}
      />}
      inspector={inspector}
      workspace={emptyWorkspace}
      footerAddon={studioFooterAddon}
      dialogs={lessonSession ? undefined : dialogs}
    />}
    </div>
    {lessonSession && <div style={{ position: "fixed", inset: 0, zIndex: 1 }}>
      <PianoPlayer
        key={lessonSession.result.requestId}
        result={lessonSession.result}
        analysisWorker={lessonSession.analysisWorker}
        projectName={lessonSession.projectName}
        rawMidiBytes={lessonSession.rawMidiBytes}
        sourceContext={lessonSession.sourceContext}
        sourceMusicXml={lessonSession.sourceMusicXml}
        engineVersion={engineVersion}
        initialViewMode={/^BT\d+_/i.test(lessonSession.projectName) ? "performance" : "play_along"}
        status={lessonStatus}
        autosaveService={autosaveService}
        persistSession={false}
        lessonMode
        lessonHand={lessonSession.lessonHand}
        onViewModeChange={() => undefined}
        onStatusChange={setLessonStatus}
        onDirtyChange={() => undefined}
        onOpenMidi={() => explainLessonUnavailableAction("Opening another MIDI")}
        onOpenBuiltinMelodies={() => explainLessonUnavailableAction("Opening the melody library")}
        onOpenPackage={() => explainLessonUnavailableAction("Opening a project package")}
        onOpenPreferences={() => setFullScreenDialog("preferences")}
        onOpenPianist={() => setFullScreenDialog("pianist")}
        onOpenProject={() => explainLessonUnavailableAction("Opening a saved project")}
        onRegisterSaveHandler={() => undefined}
        dialogs={dialogs}
      />
    </div>}
    {displayedLoading && !lessonSession && <MusicalLoading key={displayedLoading.generation}
      loading={displayedLoading} language={language}
      prominent={!active || (!hasPlayedReadySession && Boolean(awaitingPlayback))}
      immediate={Boolean(awaitingPlayback)} />}
  </>;
}

function snapshotToSavedProject(snapshot: SessionSnapshot, sourceContext: ProjectSourceContext): SavedProject {
  const result = snapshot.result!;
  const document = snapshot.document ?? result.document!;
  const savedIntent = snapshot.draftFingeringPlan ?? snapshot.fingeringPlan ?? result.fingeringPlan;
  const profile = snapshot.profile ?? result.profile;
  const fingeringPlan = savedIntent ? {
    ...savedIntent,
    profileId: profile.profileId,
    profileRevision: profile.revision,
  } : null;
  // An autosave may contain a newer draft/profile and the last usable bundle.
  // Keep that manual intent, but never present the old derived plans as its plans.
  const hasCurrentDerivedPlans = snapshot.plansState !== "recompute-required" &&
    result.document?.revision === document.revision &&
    result.fingeringPlan?.planId === fingeringPlan?.planId &&
    result.profile.profileId === profile.profileId && result.profile.revision === profile.revision;
  let name = snapshot.projectName;
  if (!name || name.startsWith("builtin-") || /^[a-f0-9]{64}$/i.test(name)) {
    const candidateId = (name?.startsWith("builtin-") ? name.slice(8) : null) ??
      (sourceContext.fixtureId?.startsWith("builtin-") ? sourceContext.fixtureId.slice(8) : null);
    const catalogEntry = candidateId ? lookupBuiltinMelody(candidateId) : undefined;
    if (catalogEntry) {
      name = catalogEntry.title;
    } else if (name?.startsWith("builtin-")) {
      name = `Built-in #${name.slice(8, 14)}`;
    } else {
      name = document.title || snapshot.projectId;
    }
  }
  return {
    projectId: snapshot.projectId,
    name,
    updatedAt: snapshot.updatedAt,
    document,
    fingeringPlan: fingeringPlan ?? null,
    performancePlan: hasCurrentDerivedPlans ? result.performancePlan ?? null : null,
    motionPlan: hasCurrentDerivedPlans ? result.motionPlan ?? null : null,
    rawMidiBytes: snapshot.rawMidiBytes,
    profile,
    resources: [snapshot.sourceDescriptor ?? result.resource],
    sourceContext,
    ...(snapshot.playbackOverrides ? { playbackOverrides: snapshot.playbackOverrides } : {}),
    ...(snapshot.practiceState ? { practiceState: snapshot.practiceState } : {}),
    ...(snapshot.sourceMusicXml ? { sourceMusicXml: snapshot.sourceMusicXml } : {}),
  };
}

async function fetchJson(url: URL): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url.pathname}`);
  return response.json() as Promise<unknown>;
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
