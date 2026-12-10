import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RiffScore, parseMusicXML, type MusicEditorAPI } from "riffscore";
import "riffscore/styles.css";
import { Check, FilePlus2, Keyboard, RotateCcw, Usb } from "lucide-react";
import { useI18n } from "../i18n";
import { getSharedWebMidiInputManager, type WebMidiInputStatus } from "../midi";
import {
  DEFAULT_MIDI_STEP_INPUT_CONFIG,
  MidiStepInputController,
  type MidiHandRouting,
  type StepDuration,
  type StepInputEditorApi,
} from "./midiStepInput";
import { setScoreAuditionHandler } from "./riffscoreToneBridge";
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
  /** Applies the compiled MusicXML + MIDI back to the studio project. */
  onApplyEditedScore: (compiled: CompiledScoreResult, options: { asNewProject: boolean }) => Promise<void> | void;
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

export function ScoreEditorPane({
  isActive,
  sourceKey,
  initialMusicXml,
  projectTitle,
  projectBpm,
  midiInputStatus,
  onConnectMidi,
  onAuditionNote,
  onApplyEditedScore,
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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const [midiStepEnabled, setMidiStepEnabled] = useState(DEFAULT_MIDI_STEP_INPUT_CONFIG.enabled);
  const [handRouting, setHandRouting] = useState<MidiHandRouting>(DEFAULT_MIDI_STEP_INPUT_CONFIG.handRouting);
  const [stepDuration, setStepDuration] = useState<StepDuration>(DEFAULT_MIDI_STEP_INPUT_CONFIG.duration);
  const [stepDotted, setStepDotted] = useState(DEFAULT_MIDI_STEP_INPUT_CONFIG.dotted);
  const [lastEnteredText, setLastEnteredText] = useState<string | null>(null);

  const lastLoadedSourceKeyRef = useRef(sourceKey);
  const suppressBridgeAuditionUntilRef = useRef(0);
  const stepControllerRef = useRef<MidiStepInputController | null>(null);

  // Sync editor when the user opens a different studio project while no unapplied draft is held
  useEffect(() => {
    if (lastLoadedSourceKeyRef.current === sourceKey) return;
    lastLoadedSourceKeyRef.current = sourceKey;
    setSeedXml(preparedXml);
    setIsNewBlankDraft(false);
    setHasUnappliedChanges(false);
    setWarnings(initialWarnings);
    setWarningsDismissed(false);
    setErrorMessage(null);
    setLastEnteredText(null);
    setSessionNonce((n) => n + 1);
  }, [sourceKey, preparedXml, initialWarnings]);

  // Route RiffScore's Tone bridge audition to our studio piano output, suppressing echo during physical MIDI input
  useEffect(() => {
    if (!onAuditionNote) {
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
  }, [onAuditionNote]);

  // Track edits made inside RiffScore so the Apply button reflects dirty state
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
      let seenInitial = false;
      unsub = api.on("score", () => {
        if (!seenInitial) {
          seenInitial = true;
          return;
        }
        setHasUnappliedChanges(true);
        setErrorMessage(null);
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
        setHasUnappliedChanges(true);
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
  }, [isActive, midiStepEnabled, handRouting, stepDuration, stepDotted]);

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
    const blankXml = createBlankPianoScoreXml({
      title: labels.newStudyTitle,
      bpm: 100,
      timeSignature: "4/4",
      keySignature: "C",
      measures: 4,
    });
    setSeedXml(blankXml);
    setIsNewBlankDraft(true);
    setHasUnappliedChanges(true);
    setWarnings([]);
    setWarningsDismissed(true);
    setErrorMessage(null);
    setLastEnteredText(null);
    setSessionNonce((n) => n + 1);
  }, [labels.newStudyTitle]);

  const handleResetToProject = useCallback(() => {
    setSeedXml(preparedXml);
    setIsNewBlankDraft(false);
    setHasUnappliedChanges(false);
    setWarnings(initialWarnings);
    setWarningsDismissed(false);
    setErrorMessage(null);
    setLastEnteredText(null);
    setSessionNonce((n) => n + 1);
  }, [preparedXml, initialWarnings]);

  const handleApply = useCallback(async () => {
    if (applying || busy) return;
    const api = getRiffScoreApi();
    if (!api) {
      setErrorMessage(labels.editorNotReady);
      return;
    }
    setErrorMessage(null);
    setApplying(true);
    try {
      const exportedXml = api.export("musicxml");
      const compiled = compileEditedScoreToMidi(
        exportedXml,
        isNewBlankDraft ? labels.newStudyTitle : projectTitle,
      );
      await onApplyEditedScore(compiled, { asNewProject: isNewBlankDraft });
      setHasUnappliedChanges(false);
      setIsNewBlankDraft(false);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setApplying(false);
    }
  }, [applying, busy, isNewBlankDraft, labels.editorNotReady, labels.newStudyTitle, onApplyEditedScore, projectTitle]);

  const handleInsertRest = useCallback(() => {
    stepControllerRef.current?.insertRest();
    setHasUnappliedChanges(true);
  }, []);

  const riffConfig = useMemo(
    () => ({
      ui: {
        showToolbar: true,
        showFooter: true,
        showScoreTitle: true,
        showBackground: true,
        scale: 1,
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
    [isActive, isNewBlankDraft, labels.newStudyTitle, projectBpm, projectTitle, seedXml],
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
      aria-label={labels.title}
    >
      <div className={styles.studioBar} role="toolbar" aria-label={labels.toolbarLabel}>
        <div className={styles.group}>
          <button
            type="button"
            id="score-editor-apply-btn"
            className={styles.btnPrimary}
            onClick={() => void handleApply()}
            disabled={applying || busy}
          >
            <Check size={14} aria-hidden="true" />
            <span>{applying ? labels.applying : labels.applyToStudio}</span>
            {hasUnappliedChanges && <span className={styles.dirtyDot} aria-hidden="true" />}
          </button>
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

      <div className={styles.editorHost} data-testid="score-editor-host">
        <RiffScore
          key={`${sourceKey}:${sessionNonce}`}
          id={RIFFSCORE_INSTANCE_ID}
          config={riffConfig}
        />
      </div>
    </section>
  );
}
