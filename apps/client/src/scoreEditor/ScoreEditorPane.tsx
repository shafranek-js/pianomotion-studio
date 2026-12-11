import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RiffScore, parseMusicXML, type MusicEditorAPI, type Score } from "riffscore";
import "riffscore/styles.css";
import { Check, FilePlus2, Keyboard, Play, RotateCcw, Square, Usb } from "lucide-react";
import type { PerformanceOutput } from "../audio";
import { useI18n } from "../i18n";
import { getSharedWebMidiInputManager, type WebMidiInputStatus } from "../midi";
import { StaffZoomControls } from "../notation/StaffZoomControls";
import { getScoreZoomScale } from "../notation/staffZoom";
import { loadStudioLayoutPreferences, patchStudioLayoutPreferences } from "../studio/layoutPreferences";
import type { StaffZoomSetting } from "../studio/types";
import {
  DEFAULT_MIDI_STEP_INPUT_CONFIG,
  MidiStepInputController,
  type MidiHandRouting,
  type StepDuration,
  type StepInputEditorApi,
} from "./midiStepInput";
import { setScoreAuditionHandler } from "./riffscoreToneBridge";
import { createScorePreviewEvents, type ScorePreviewEvent, type ScorePreviewTransport } from "./scorePreview";
import { startScorePreview } from "./scorePreviewScheduler";
import { ScorePlaybackOverlay } from "./ScorePlaybackOverlay";
import {
  compileEditedScoreToMidi,
  createBlankPianoScoreXml,
  prepareMusicXmlForRiffScore,
  type CompiledScoreResult,
} from "./scoreBridge";
import styles from "./ScoreEditorPane.module.css";

const RIFFSCORE_INSTANCE_ID = "pianomotion-score-editor";

const DURATION_OPTIONS: ReadonlyArray<{ id: StepDuration; label: string }> = [
  { id: "whole", label: "1/1" },
  { id: "half", label: "1/2" },
  { id: "quarter", label: "1/4" },
  { id: "eighth", label: "1/8" },
  { id: "sixteenth", label: "1/16" },
];

export interface ScoreEditorPaneProps {
  /** Whether the Score tab is currently visible and owns keyboard/MIDI input. */
  isActive: boolean;
  /** Stable key identifying the currently loaded studio score source. */
  sourceKey: string;
  /** Initial MusicXML from the active project (either sourceMusicXml or serialized MIDI notation). */
  initialMusicXml: string;
  /** Current project title. */
  projectTitle: string;
  /** Current project BPM fallback if initialMusicXml omits `<sound tempo>`. */
  projectBpm: number;
  /** Shared physical MIDI connection status. */
  midiInputStatus: WebMidiInputStatus | null;
  /** Explicit user gesture callback to request WebMIDI permission. */
  onConnectMidi: () => void;
  /** Plays a single audition note through the active studio SoundFont/Synth output. */
  onAuditionNote?: (pitch: number, durationSeconds: number) => void;
  /** Uses the studio's selected output when a project is open. */
  getPreviewOutput?: () => PerformanceOutput | undefined;
  /** Shared with Performance when supplied; otherwise loaded and saved by this pane. */
  staffZoom?: StaffZoomSetting;
  onStaffZoomChange?: (zoom: StaffZoomSetting) => void;
  /** Applies the compiled MusicXML + MIDI back to the studio project. */
  onApplyEditedScore: (compiled: CompiledScoreResult, options: { asNewProject: boolean }) => Promise<void> | void;
  /** Reports local draft changes without marking the studio project dirty. */
  onDraftChange?: (hasChanges: boolean) => void;
  /** Whether the studio is currently busy recomputing/saving. */
  busy?: boolean;
}

function getRiffScoreApi(): MusicEditorAPI | null {
  if (typeof window === "undefined") return null;
  const registry = (window as Window & {
    riffScore?: { get(id: string): MusicEditorAPI | undefined };
  }).riffScore;
  return registry?.get(RIFFSCORE_INSTANCE_ID) ?? null;
}

function hasLossyVoiceWarning(warnings: readonly string[]): boolean {
  return warnings.some((warning) =>
    /\bextra\s+voices?\b.*\bstaff\b/i.test(warning) ||
    /\bmultiple\s+voices?\b.*\bstaff\b/i.test(warning) ||
    /\bmore than one voice\b/i.test(warning),
  );
}

function getImportWarnings(result: { details?: Record<string, unknown> }): string[] {
  const warnings = result.details?.warnings;
  return Array.isArray(warnings) ? warnings.filter((warning): warning is string => typeof warning === "string") : [];
}

function ScoreDraftObserver({ score, onChange }: { score: Score; onChange(): void }) {
  const previousScoreRef = useRef<string | null>(null);
  const currentScore = useMemo(() => JSON.stringify(score) ?? "", [score]);

  useEffect(() => {
    if (previousScoreRef.current === null) {
      previousScoreRef.current = currentScore;
      return;
    }
    if (previousScoreRef.current === currentScore) return;
    previousScoreRef.current = currentScore;
    onChange();
  }, [currentScore, onChange]);

  return null;
}

export function ScoreEditorPane({
  isActive,
  sourceKey,
  initialMusicXml,
  projectTitle,
  projectBpm,
  midiInputStatus,
  onConnectMidi,
  onAuditionNote,
  getPreviewOutput,
  staffZoom: controlledStaffZoom,
  onStaffZoomChange,
  onApplyEditedScore,
  onDraftChange,
  busy = false,
}: ScoreEditorPaneProps) {
  const { dict } = useI18n();
  const labels = dict.scoreEditor;

  const preparedXml = useMemo(
    () => prepareMusicXmlForRiffScore(initialMusicXml, projectBpm),
    [initialMusicXml, projectBpm],
  );

  const initialWarnings = useMemo(() => {
    if (!preparedXml) return [];
    const parsed = parseMusicXML(preparedXml);
    return parsed.warnings ?? [];
  }, [preparedXml]);

  const [sessionNonce, setSessionNonce] = useState(0);
  const [seedXml, setSeedXml] = useState<string>(preparedXml);
  const [isNewBlankDraft, setIsNewBlankDraft] = useState(false);
  const [hasUnappliedChanges, setHasUnappliedChanges] = useState(false);
  const [warnings, setWarnings] = useState<string[]>(initialWarnings);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [hasLossyImport, setHasLossyImport] = useState(() => hasLossyVoiceWarning(initialWarnings));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [previewState, setPreviewState] = useState<"idle" | "starting" | "playing">("idle");
  const [previewEvents, setPreviewEvents] = useState<ScorePreviewEvent[] | null>(null);
  const [previewTransport, setPreviewTransport] = useState<ScorePreviewTransport | null>(null);
  const [localStaffZoom, setLocalStaffZoom] = useState<StaffZoomSetting>("auto");

  const [midiStepEnabled, setMidiStepEnabled] = useState(DEFAULT_MIDI_STEP_INPUT_CONFIG.enabled);
  const [handRouting, setHandRouting] = useState<MidiHandRouting>(DEFAULT_MIDI_STEP_INPUT_CONFIG.handRouting);
  const [stepDuration, setStepDuration] = useState<StepDuration>(DEFAULT_MIDI_STEP_INPUT_CONFIG.duration);
  const [stepDotted, setStepDotted] = useState(DEFAULT_MIDI_STEP_INPUT_CONFIG.dotted);
  const [lastEnteredText, setLastEnteredText] = useState<string | null>(null);

  const lastLoadedSourceKeyRef = useRef(sourceKey);
  const suppressBridgeAuditionUntilRef = useRef(0);
  const stepControllerRef = useRef<MidiStepInputController | null>(null);
  const editorHostRef = useRef<HTMLDivElement>(null);
  const localStaffZoomTouchedRef = useRef(false);
  const staffZoom = controlledStaffZoom ?? localStaffZoom;
  const scoreZoomScale = getScoreZoomScale(staffZoom);
  const handleStaffZoomChange = useCallback((zoom: StaffZoomSetting) => {
    if (controlledStaffZoom !== undefined) {
      onStaffZoomChange?.(zoom);
      return;
    }
    localStaffZoomTouchedRef.current = true;
    setLocalStaffZoom(zoom);
    void patchStudioLayoutPreferences({ staffZoom: zoom }).catch(() => {
      // Keep local zoom responsive if preference persistence is unavailable.
    });
  }, [controlledStaffZoom, onStaffZoomChange]);

  useEffect(() => {
    if (controlledStaffZoom !== undefined) return;
    let cancelled = false;
    void loadStudioLayoutPreferences()
      .then((preferences) => {
        if (!cancelled && !localStaffZoomTouchedRef.current) setLocalStaffZoom(preferences.staffZoom);
      })
      .catch(() => {
        // Keep the readable natural scale if preference loading is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [controlledStaffZoom]);

  useEffect(() => {
    if (!isActive) return;
    const handleFullscreenEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable)) return;

      const exitButton = editorHostRef.current?.querySelector<HTMLButtonElement>(
        '.riff-ScoreEditor--fullscreen button[aria-label="Exit Fullscreen"]',
      );
      if (!exitButton) return;
      if (Array.from(document.querySelectorAll('[aria-modal="true"], dialog[open]'))
        .some((dialog) => dialog.getClientRects().length > 0)) return;

      // Use the editor's existing toggle so Escape and the toolbar share one state.
      event.preventDefault();
      event.stopImmediatePropagation();
      exitButton.click();
    };

    document.addEventListener("keydown", handleFullscreenEscape, true);
    return () => document.removeEventListener("keydown", handleFullscreenEscape, true);
  }, [isActive]);

  const reportDraftChange = useCallback((hasChanges: boolean) => {
    setHasUnappliedChanges(hasChanges);
    onDraftChange?.(hasChanges);
  }, [onDraftChange]);
  const previewAbortControllerRef = useRef<AbortController | null>(null);
  const previewFollowStopRef = useRef<((resetScroll?: boolean) => void) | null>(null);
  const handleFollowControllerChange = useCallback((stop: ((resetScroll?: boolean) => void) | null) => {
    previewFollowStopRef.current = stop;
  }, []);

  const handleStopPreview = useCallback(() => {
    previewAbortControllerRef.current?.abort();
  }, []);

  const handleRiffScoreChanged = useCallback(() => {
    handleStopPreview();
    reportDraftChange(true);
    setErrorMessage(null);
  }, [handleStopPreview, reportDraftChange]);

  const handlePlayPreview = useCallback(async () => {
    if (!isActive || applying || busy || previewAbortControllerRef.current) return;
    setErrorMessage(null);
    setPreviewState("starting");
    const abortController = new AbortController();
    previewAbortControllerRef.current = abortController;
    const finish = (error?: unknown, completedNaturally = false) => {
      if (previewAbortControllerRef.current !== abortController) return;
      if (completedNaturally) previewFollowStopRef.current?.(true);
      previewAbortControllerRef.current = null;
      abortController.signal.removeEventListener("abort", onAbort);
      setPreviewState("idle");
      setPreviewEvents(null);
      setPreviewTransport(null);
      if (error) setErrorMessage(`${labels.scorePreviewUnavailable} ${error instanceof Error ? error.message : String(error)}`);
    };
    const onAbort = () => finish();
    abortController.signal.addEventListener("abort", onAbort, { once: true });
    try {
      const api = getRiffScoreApi();
      if (!api) throw new Error(labels.editorNotReady);
      const exportedXml = api.export("musicxml");
      const compiled = compileEditedScoreToMidi(
        exportedXml,
        isNewBlankDraft ? labels.newStudyTitle : projectTitle,
      );
      const events = createScorePreviewEvents(compiled.canonicalScore, api.getScore());
      setPreviewEvents(events);
      await startScorePreview({
        events,
        getOutput: getPreviewOutput,
        signal: abortController.signal,
        onComplete: () => finish(undefined, true),
        onError: finish,
        onTransportStart: (transport) => {
          if (previewAbortControllerRef.current !== abortController || abortController.signal.aborted) return;
          setPreviewTransport(transport);
        },
      });
      if (previewAbortControllerRef.current === abortController) setPreviewState("playing");
    } catch (error: unknown) {
      finish(error);
    }
  }, [applying, busy, getPreviewOutput, isActive, isNewBlankDraft, labels.editorNotReady, labels.newStudyTitle, labels.scorePreviewUnavailable, projectTitle]);

  useEffect(() => {
    if (!isActive) handleStopPreview();
  }, [handleStopPreview, isActive]);

  useEffect(() => () => {
    const pendingPreview = previewAbortControllerRef.current;
    previewAbortControllerRef.current = null;
    pendingPreview?.abort();
  }, []);

  // Reset the local draft only after the parent commits a different score session.
  useEffect(() => {
    if (lastLoadedSourceKeyRef.current === sourceKey) return;
    lastLoadedSourceKeyRef.current = sourceKey;
    handleStopPreview();
    setSeedXml(preparedXml);
    setIsNewBlankDraft(false);
    reportDraftChange(false);
    setWarnings(initialWarnings);
    setWarningsDismissed(false);
    setHasLossyImport(hasLossyVoiceWarning(initialWarnings));
    setErrorMessage(null);
    setLastEnteredText(null);
    setSessionNonce((n) => n + 1);
  }, [sourceKey, preparedXml, initialWarnings, reportDraftChange, handleStopPreview]);

  // Route RiffScore's Tone bridge audition to our studio piano output, suppressing echo during physical MIDI input
  useEffect(() => {
    if (!onAuditionNote || !isActive) {
      setScoreAuditionHandler(null);
      return;
    }
    setScoreAuditionHandler((pitch, durationSeconds) => {
      if (performance.now() < suppressBridgeAuditionUntilRef.current) return;
      onAuditionNote(pitch, durationSeconds);
    });
    return () => {
      setScoreAuditionHandler(null);
    };
  }, [isActive, onAuditionNote]);

  // Track import warnings here; ScoreDraftObserver reports reactive score edits.
  useEffect(() => {
    let unsub: (() => void) | null = null;
    let disposed = false;
    const attach = () => {
      if (disposed) return;
      const api = getRiffScoreApi();
      if (!api) {
        timer = window.setTimeout(attach, 80);
        return;
      }
      unsub = api.on("operation", (result) => {
        if (result.method !== "import" || !result.ok) return;
        const importWarnings = getImportWarnings(result);
        setWarnings(importWarnings);
        setWarningsDismissed(false);
        setHasLossyImport(hasLossyVoiceWarning(importWarnings));
      });
    };
    let timer = window.setTimeout(attach, 40);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unsub?.();
    };
  }, [sessionNonce]);

  // Manage physical MIDI Step Input controller
  useEffect(() => {
    const controller = new MidiStepInputController({
      getApi: () => getRiffScoreApi() as unknown as StepInputEditorApi | null,
      config: {
        enabled: isActive && midiStepEnabled,
        handRouting,
        duration: stepDuration,
        dotted: stepDotted,
      },
      onCommitted: ({ pitches }) => {
        suppressBridgeAuditionUntilRef.current = performance.now() + 80;
        reportDraftChange(true);
        setErrorMessage(null);
        setLastEnteredText(pitches.join(" + "));
      },
    });
    stepControllerRef.current = controller;
    return () => {
      controller.dispose();
      if (stepControllerRef.current === controller) {
        stepControllerRef.current = null;
      }
    };
  }, [isActive, midiStepEnabled, handRouting, stepDuration, stepDotted, reportDraftChange]);

  useEffect(() => {
    if (!isActive || !midiStepEnabled) return;
    const manager = getSharedWebMidiInputManager();
    return manager.subscribeInput((event) => {
      if (event.type === "noteOn" && event.velocity > 0) {
        // Studio live output already sounds physical MIDI key presses immediately;
        // prevent RiffScore's internal playNote from doubling the tone.
        suppressBridgeAuditionUntilRef.current = performance.now() + 140;
      }
      stepControllerRef.current?.handleMidiEvent(event);
    });
  }, [isActive, midiStepEnabled]);

  const handleCreateBlank = useCallback(() => {
    handleStopPreview();
    const blankXml = createBlankPianoScoreXml({
      title: labels.newStudyTitle,
      bpm: 100,
      timeSignature: "4/4",
      keySignature: "C",
      measures: 4,
    });
    setSeedXml(blankXml);
    setIsNewBlankDraft(true);
    reportDraftChange(true);
    setWarnings([]);
    setWarningsDismissed(true);
    setHasLossyImport(false);
    setErrorMessage(null);
    setLastEnteredText(null);
    setSessionNonce((n) => n + 1);
  }, [handleStopPreview, labels.newStudyTitle, reportDraftChange]);

  const handleResetToProject = useCallback(() => {
    handleStopPreview();
    setSeedXml(preparedXml);
    setIsNewBlankDraft(false);
    reportDraftChange(false);
    setWarnings(initialWarnings);
    setWarningsDismissed(false);
    setHasLossyImport(hasLossyVoiceWarning(initialWarnings));
    setErrorMessage(null);
    setLastEnteredText(null);
    setSessionNonce((n) => n + 1);
  }, [handleStopPreview, preparedXml, initialWarnings, reportDraftChange]);

  const handleApply = useCallback(async () => {
    if (applying || busy) return;
    const api = getRiffScoreApi();
    if (!api) {
      setErrorMessage(labels.editorNotReady);
      return;
    }
    if (hasLossyImport || (api.result.method === "import" && hasLossyVoiceWarning(getImportWarnings(api.result)))) {
      setHasLossyImport(true);
      setErrorMessage(labels.lossyImportBlocked);
      return;
    }
    handleStopPreview();
    setErrorMessage(null);
    setApplying(true);
    try {
      const exportedXml = api.export("musicxml");
      const compiled = compileEditedScoreToMidi(
        exportedXml,
        isNewBlankDraft ? labels.newStudyTitle : projectTitle,
      );
      await onApplyEditedScore(compiled, { asNewProject: isNewBlankDraft });
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setApplying(false);
    }
  }, [applying, busy, handleStopPreview, hasLossyImport, isNewBlankDraft, labels.editorNotReady, labels.lossyImportBlocked, labels.newStudyTitle, onApplyEditedScore, projectTitle]);

  const handleInsertRest = useCallback(() => {
    stepControllerRef.current?.insertRest();
    reportDraftChange(true);
  }, [reportDraftChange]);

  const riffConfig = useMemo(
    () => ({
      ui: {
        showToolbar: true,
        showFooter: true,
        showScoreTitle: true,
        showBackground: true,
        scale: scoreZoomScale,
        theme: "DARK" as const,
        themeOverrides: {
          accent: "#73d4bc",
          background: "#0b0f17",
          panelBackground: "#111622",
          text: "#e2e8f0",
          secondaryText: "#94a3b8",
          border: "rgba(148, 163, 184, 0.2)",
          buttonBackground: "#171d2b",
          buttonHoverBackground: "#1f293d",
          score: {
            line: "#64748b",
            note: "#f1f5f9",
            fill: "#f1f5f9",
            highlight: "#73d4bc",
          },
        },
      },
      interaction: {
        isEnabled: true,
        enableKeyboard: isActive,
        enablePlayback: false,
      },
      score: seedXml
        ? {
            title: isNewBlankDraft ? labels.newStudyTitle : projectTitle,
            bpm: projectBpm,
            timeSignature: "4/4",
            keySignature: "C",
            staff: "grand" as const,
            musicxml: seedXml,
          }
        : {
            title: labels.newStudyTitle,
            bpm: 100,
            timeSignature: "4/4",
            keySignature: "C",
            staff: "grand" as const,
            measureCount: 4,
          },
    }),
    [isActive, isNewBlankDraft, labels.newStudyTitle, projectBpm, projectTitle, scoreZoomScale, seedXml],
  );

  const midiConnected = Boolean(
    midiInputStatus?.permission === "granted" && midiInputStatus.devices.length > 0,
  );
  const activeMidiDevice = useMemo(() => {
    if (!midiInputStatus) return null;
    return (
      midiInputStatus.devices.find((d) => d.id === midiInputStatus.activeDeviceId) ??
      midiInputStatus.devices[0] ??
      null
    );
  }, [midiInputStatus]);

  return (
    <section
      className={styles.root}
      data-testid="score-editor-pane"
      data-score-editor-active={isActive ? "true" : "false"}
      aria-label={labels.title}
    >
      <div className={styles.studioBar} role="toolbar" aria-label={labels.toolbarLabel}>
        <div className={styles.group}>
          <button
            type="button"
            id="score-editor-apply-btn"
            className={styles.btnPrimary}
            onClick={() => void handleApply()}
            disabled={applying || busy || hasLossyImport}
          >
            <Check size={14} aria-hidden="true" />
            <span>{applying ? labels.applying : labels.applyToStudio}</span>
            {hasUnappliedChanges && <span className={styles.dirtyDot} aria-hidden="true" />}
          </button>
          <button
            type="button"
            id="score-editor-play-btn"
            data-testid="score-editor-play-btn"
            className={styles.btn}
            onClick={() => void handlePlayPreview()}
            disabled={!isActive || applying || busy || previewState !== "idle"}
            aria-label={labels.playScore}
          >
            <Play size={14} aria-hidden="true" />
            <span>{labels.playScore}</span>
          </button>
          <button
            type="button"
            id="score-editor-stop-btn"
            data-testid="score-editor-stop-btn"
            className={styles.btn}
            onClick={handleStopPreview}
            disabled={previewState === "idle"}
            aria-label={labels.stopScore}
          >
            <Square size={13} aria-hidden="true" />
            <span>{labels.stopScore}</span>
          </button>
          <span className={styles.previewStatus} aria-live="polite" data-testid="score-editor-playback-status">
            {previewState === "starting" ? labels.scorePreviewStarting : previewState === "playing" ? labels.scorePreviewPlaying : ""}
          </span>
          <button
            type="button"
            id="score-editor-new-btn"
            className={styles.btn}
            onClick={handleCreateBlank}
            disabled={applying || busy}
          >
            <FilePlus2 size={14} aria-hidden="true" />
            <span>{labels.newBlankScore}</span>
          </button>
          <button
            type="button"
            id="score-editor-reset-btn"
            className={styles.btn}
            onClick={handleResetToProject}
            disabled={applying || busy || (!hasUnappliedChanges && !isNewBlankDraft)}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>{labels.resetToProject}</span>
          </button>
          <StaffZoomControls
            zoom={staffZoom}
            effectiveZoom={scoreZoomScale}
            onZoomChange={handleStaffZoomChange}
            standaloneDark
          />
        </div>

        <span className={styles.divider} aria-hidden="true" />

        <div className={styles.group}>
          {midiConnected ? (
            <>
              <span
                className={styles.midiStatusPill}
                data-testid="score-editor-midi-device"
                title={activeMidiDevice?.name ?? labels.midiConnected}
              >
                <Keyboard size={13} aria-hidden="true" />
                <span>{activeMidiDevice?.name || labels.midiConnected}</span>
              </span>
              <button
                type="button"
                id="score-editor-midi-toggle"
                className={`${styles.btnToggle} ${midiStepEnabled ? styles.btnToggleActive : ""}`}
                aria-pressed={midiStepEnabled}
                onClick={() => setMidiStepEnabled((v) => !v)}
              >
                {midiStepEnabled ? labels.midiStepOn : labels.midiStepOff}
              </button>
            </>
          ) : (
            <button
              type="button"
              id="score-editor-connect-midi-btn"
              className={styles.btn}
              onClick={onConnectMidi}
            >
              <Usb size={14} aria-hidden="true" />
              <span>{labels.connectMidi}</span>
            </button>
          )}

          <select
            id="score-editor-midi-routing"
            className={styles.select}
            aria-label={labels.handRoutingLabel}
            value={handRouting}
            onChange={(e) => setHandRouting(e.currentTarget.value as MidiHandRouting)}
          >
            <option value="split">{labels.routingSplit}</option>
            <option value="active">{labels.routingActive}</option>
            <option value="treble">{labels.routingTreble}</option>
            <option value="bass">{labels.routingBass}</option>
          </select>

          <div className={styles.pillGroup} role="group" aria-label={labels.stepDurationLabel}>
            {DURATION_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`${styles.pillBtn} ${stepDuration === opt.id ? styles.pillBtnActive : ""}`}
                aria-pressed={stepDuration === opt.id}
                onClick={() => setStepDuration(opt.id)}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.pillBtn} ${stepDotted ? styles.pillBtnActive : ""}`}
              aria-pressed={stepDotted}
              onClick={() => setStepDotted((v) => !v)}
              title={labels.dottedNote}
            >
              •
            </button>
          </div>

          <button
            type="button"
            id="score-editor-rest-btn"
            className={styles.btn}
            onClick={handleInsertRest}
          >
            {labels.insertRest}
          </button>

          {lastEnteredText && (
            <span className={styles.lastEntryBadge} data-testid="score-editor-last-midi">
              {labels.lastMidiEntry}: <strong>{lastEnteredText}</strong>
            </span>
          )}
        </div>

        <div className={styles.spacer} />
      </div>

      {errorMessage && (
        <div className={styles.bannerError} role="alert" data-testid="score-editor-error">
          <span>{errorMessage}</span>
          <button
            type="button"
            className={styles.bannerDismiss}
            onClick={() => setErrorMessage(null)}
          >
            {dict.common.close}
          </button>
        </div>
      )}

      {hasLossyImport && (
        <div className={styles.bannerWarn} role="alert" data-testid="score-editor-lossy-import-warning">
          {labels.lossyImportBlocked}
        </div>
      )}

      {warnings.length > 0 && !warningsDismissed && (
        <div className={styles.bannerWarn} role="status" data-testid="score-editor-warnings">
          <span>
            {labels.importWarningsPrefix} {warnings[0]}
            {warnings.length > 1 ? ` (+${warnings.length - 1})` : ""}
          </span>
          <button
            type="button"
            className={styles.bannerDismiss}
            onClick={() => setWarningsDismissed(true)}
          >
            {dict.common.close}
          </button>
        </div>
      )}

      <div ref={editorHostRef} className={styles.editorHost} data-testid="score-editor-host">
        <RiffScore
          key={`${sourceKey}:${sessionNonce}`}
          id={RIFFSCORE_INSTANCE_ID}
          config={riffConfig}
          renderOverlay={(context) => previewEvents && previewTransport
            ? <ScorePlaybackOverlay
              events={previewEvents}
              transport={previewTransport}
              onFollowControllerChange={handleFollowControllerChange}
              {...context}
            />
            : null}
          renderControls={(controls) => <ScoreDraftObserver score={controls.score} onChange={handleRiffScoreChanged} />}
        />
      </div>
    </section>
  );
}
