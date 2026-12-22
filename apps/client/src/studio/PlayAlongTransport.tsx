import { PRACTICE_MIN_LOOP_SECONDS, type PracticeLoop } from "@handthesia/contracts";
import {
  Check,
  Hand,
  ListMusic,
  Metronome,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Target,
  Timer,
  TrendingUp,
} from "lucide-react";
import {
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useI18n } from "../i18n";
import type { MicInputStatus } from "../audio/micPitchInput";
import type { PlayAlongHandMode, PlayAlongState, PlayAlongStep } from "../player/playAlongEngine";
import type {
  MeasurePracticeStats,
  PlayAlongPracticeMode,
  TempoRampState,
  WeakMeasureRange,
} from "../player/practiceScoring";
import type { RealtimePracticeState } from "../player/realtimePracticeEngine";
import {
  clampDraggedLoopRange,
  computeLoopOverlayMetrics,
  roundLoopSeconds,
  type TransportBookmarkPin,
} from "./StudioTransport";
import "./workspace.css";

export interface PlayAlongTransportProps {
  currentStepIndex: number;
  totalSteps: number;
  step: PlayAlongStep | null;
  state: PlayAlongState;
  fixedHand?: "left" | "right";
  handMode: PlayAlongHandMode;
  heldUserPitches: ReadonlySet<number>;
  completedPitchesInStep: ReadonlySet<number>;
  onHandModeChange: (mode: PlayAlongHandMode) => void;
  onPreviousStep: () => void;
  onNextStep: () => void;
  onRestart: () => void;
  midiConnected: boolean;
  midiDeviceName?: string;
  midiPermission?: "prompt" | "granted" | "denied" | "unsupported";
  onConnectMidi?: () => void;
  autoPlayOtherHand: boolean;
  onAutoPlayOtherHandChange: (enabled: boolean) => void;
  currentTime?: number;
  duration?: number;
  bpm?: number;
  beatsPerBar?: number;
  onSeekTime?: (timeSeconds: number) => void;
  practiceLoop?: PracticeLoop | null;
  practiceBookmarks?: readonly TransportBookmarkPin[];
  onLoopChange?: (startSeconds: number, endSeconds: number, enabled: boolean) => void;
  onToggleLoop?: () => void;
  onJumpToBookmark?: (bookmarkId: string) => void;
  chordsEnabled?: boolean;
  onToggleChords?: () => void;
  staffEnabled?: boolean;
  onToggleStaff?: () => void;
  // Wave 3 additions (all optional for full backward compatibility):
  practiceMode?: PlayAlongPracticeMode;
  onPracticeModeChange?: (mode: PlayAlongPracticeMode) => void;
  strictMatching?: boolean;
  onStrictMatchingChange?: (enabled: boolean) => void;
  extraHeldPitches?: ReadonlySet<number>;
  // Realtime (Flow / Perform) controls
  realtimeState?: RealtimePracticeState;
  realtimeSpeed?: number;
  onRealtimeSpeedChange?: (speed: number) => void;
  onToggleRealtimePlay?: () => void;
  onStopRealtime?: () => void;
  countInEnabled?: boolean;
  onToggleCountIn?: () => void;
  countInBeat?: number | null;
  metronomeEnabled?: boolean;
  onToggleMetronome?: () => void;
  // Auto-Tempo Ramp (Flow + A-B loop)
  autoRampEnabled?: boolean;
  onToggleAutoRamp?: () => void;
  tempoRampState?: TempoRampState | null;
  // Measure Heatmap & Weak Measures Queue
  measureHeatmap?: readonly MeasurePracticeStats[];
  onJumpToMeasure?: (measureNumber: number) => void;
  weakMeasureCount?: number;
  weakQueueIndex?: number | null;
  weakQueueTotal?: number;
  activeWeakRange?: WeakMeasureRange | null;
  onStartWeakQueue?: () => void;
  onNextWeakRange?: () => void;
  onExitWeakQueue?: () => void;
  // Polyphonic Acoustic Microphone Input
  micStatus?: MicInputStatus;
  onToggleMic?: () => void;
  micLevel?: number;
  micCalibrating?: boolean;
  onCalibrateMicNoise?: () => void;
  micEngine?: "dsp" | "ai";
  micEngineLoading?: boolean;
  micPerfDegraded?: boolean;
  onToggleMicEngine?: () => void;
  /** @deprecated Legacy monophonic notice retained optional for compatibility */
  micMonoNotice?: boolean;
}

const PITCH_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BASE_REALTIME_SPEEDS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1];

function pitchToName(pitch: number): string {
  const name = PITCH_NAMES[pitch % 12] ?? "C";
  const octave = Math.floor(pitch / 12) - 1;
  return `${name}${octave}`;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const safeSeconds = Math.floor(Math.max(0, seconds));
  return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, "0")}`;
}

function formatPreciseLoopTime(seconds: number, bpm?: number, beatsPerBar = 4): string {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = (clamped % 60).toFixed(1).padStart(4, "0");
  if (bpm && bpm > 0) {
    const barDuration = (60 / bpm) * beatsPerBar;
    const barNum = Math.floor(clamped / barDuration) + 1;
    return `${mins}:${secs} · Bar ${barNum}`;
  }
  return `${mins}:${secs}`;
}

export function PlayAlongTransport({
  currentStepIndex,
  totalSteps,
  step,
  state,
  fixedHand,
  handMode,
  heldUserPitches,
  completedPitchesInStep,
  onHandModeChange,
  onPreviousStep,
  onNextStep,
  onRestart,
  midiConnected,
  midiDeviceName,
  midiPermission,
  onConnectMidi,
  autoPlayOtherHand,
  onAutoPlayOtherHandChange,
  currentTime = 0,
  duration = 0,
  bpm,
  beatsPerBar = 4,
  onSeekTime,
  practiceLoop = null,
  practiceBookmarks = [],
  onLoopChange,
  onToggleLoop,
  onJumpToBookmark,
  chordsEnabled = false,
  onToggleChords,
  staffEnabled = false,
  onToggleStaff,
  practiceMode = "wait",
  onPracticeModeChange,
  strictMatching = false,
  onStrictMatchingChange,
  extraHeldPitches,
  realtimeState = "idle",
  realtimeSpeed = 1,
  onRealtimeSpeedChange,
  onToggleRealtimePlay,
  onStopRealtime,
  countInEnabled = false,
  onToggleCountIn,
  countInBeat = null,
  metronomeEnabled = false,
  onToggleMetronome,
  autoRampEnabled = false,
  onToggleAutoRamp,
  tempoRampState = null,
  measureHeatmap = [],
  onJumpToMeasure,
  weakMeasureCount = 0,
  weakQueueIndex = null,
  weakQueueTotal,
  activeWeakRange = null,
  onStartWeakQueue,
  onNextWeakRange,
  onExitWeakQueue,
  micStatus = "idle",
  onToggleMic,
  micLevel = 0,
  micCalibrating = false,
  onCalibrateMicNoise,
  micEngine = "dsp",
  micEngineLoading = false,
  micPerfDegraded = false,
  onToggleMicEngine,
  micMonoNotice = false,
}: PlayAlongTransportProps) {
  const { dict, t } = useI18n();
  const isRealtimeMode = practiceMode === "flow" || practiceMode === "perform";
  const isRealtimeActive = realtimeState === "playing" || realtimeState === "count_in";
  const progressPercent = totalSteps > 0 ? Math.round(((currentStepIndex + 1) / totalSteps) * 100) : 0;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<"start" | "end" | null>(null);
  const [hoveredHandle, setHoveredHandle] = useState<"start" | "end" | null>(null);

  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const seekMin = 0;
  const seekMax = Math.max(safeDuration, 0.01);
  const seekSpan = Math.max(0.01, seekMax - seekMin);
  const effectiveTime = isRealtimeMode ? currentTime : (step?.timeSeconds ?? currentTime);
  const seekValue = Math.max(seekMin, Math.min(seekMax, Number.isFinite(effectiveTime) ? effectiveTime : 0));

  const canEditLoop = Boolean(onLoopChange) && safeDuration >= PRACTICE_MIN_LOOP_SECONDS;
  const loopMetrics = computeLoopOverlayMetrics(practiceLoop, safeDuration, seekMin, seekMax);
  const hasCustomLoopBounds = Boolean(
    practiceLoop && (practiceLoop.startSeconds > 0.01 || practiceLoop.endSeconds < safeDuration - 0.01 || practiceLoop.enabled),
  );

  const normalizedRealtimeSpeed =
    Number.isFinite(realtimeSpeed) && realtimeSpeed > 0
      ? Math.round(realtimeSpeed * 100) / 100
      : 1;
  const speedOptions = BASE_REALTIME_SPEEDS.includes(normalizedRealtimeSpeed)
    ? BASE_REALTIME_SPEEDS
    : [...BASE_REALTIME_SPEEDS, normalizedRealtimeSpeed].sort((a, b) => a - b);

  const playedHeatmapMeasures = measureHeatmap.filter((m) => m.status !== "unplayed");
  const extraHeldPitchNames =
    strictMatching && extraHeldPitches && extraHeldPitches.size > 0
      ? Array.from(extraHeldPitches)
          .sort((a, b) => a - b)
          .map(pitchToName)
      : [];

  const realtimeStatusLabel =
    countInBeat !== null && countInBeat !== undefined
      ? `${t("practice.countIn")} ${countInBeat}`
      : realtimeState === "count_in"
        ? t("practice.countIn")
        : realtimeState === "playing"
          ? t("practice.statusPlaying")
          : realtimeState === "paused"
            ? t("practice.statusPaused")
            : realtimeState === "completed"
              ? t("practice.statusCompleted")
              : t("common.ready");

  const showRampBadge =
    practiceMode === "flow" && Boolean(autoRampEnabled) && Boolean(tempoRampState?.active);
  const rampBadgeLabel =
    tempoRampState && showRampBadge
      ? tempoRampState.reachedTarget
        ? t("practice.autoRampReached", {
            percent: Math.round(tempoRampState.currentSpeed * 100),
          })
        : t("practice.autoRampProgress", {
            percent: Math.round(tempoRampState.currentSpeed * 100),
            streak: tempoRampState.cleanStreak,
            required: tempoRampState.requiredCleanPasses,
          })
      : null;

  const hasActiveWeakQueue =
    weakQueueIndex !== null && weakQueueIndex !== undefined && activeWeakRange !== null;
  const activeWeakBarsText = activeWeakRange
    ? activeWeakRange.startMeasure === activeWeakRange.endMeasure
      ? String(activeWeakRange.startMeasure)
      : `${activeWeakRange.startMeasure}–${activeWeakRange.endMeasure}`
    : "";

  const clientXToSeconds = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.max(0, Math.min(safeDuration, ratio * seekSpan));
  };

  const applyHandleDrag = (handle: "start" | "end", candidateSeconds: number) => {
    if (!canEditLoop || !onLoopChange) return;
    const clamped = clampDraggedLoopRange(
      handle,
      candidateSeconds,
      loopMetrics.startSeconds,
      loopMetrics.endSeconds,
      safeDuration,
    );
    const shouldEnable = practiceLoop ? practiceLoop.enabled || !hasCustomLoopBounds : true;
    onLoopChange(clamped.startSeconds, clamped.endSeconds, shouldEnable);
  };

  const handleBracketPointerDown = (handle: "start" | "end", event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canEditLoop) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingHandle(handle);
    applyHandleDrag(handle, clientXToSeconds(event.clientX));
  };

  const handleBracketPointerMove = (handle: "start" | "end", event: ReactPointerEvent<HTMLButtonElement>) => {
    if (draggingHandle !== handle || !canEditLoop) return;
    event.preventDefault();
    event.stopPropagation();
    applyHandleDrag(handle, clientXToSeconds(event.clientX));
  };

  const handleBracketPointerUp = (handle: "start" | "end", event: ReactPointerEvent<HTMLButtonElement>) => {
    if (draggingHandle !== handle) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraggingHandle(null);
  };

  const handleBracketKeyDown = (handle: "start" | "end", event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!canEditLoop) return;
    const stepSec = event.shiftKey ? 1.0 : 0.25;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      const base = handle === "start" ? loopMetrics.startSeconds : loopMetrics.endSeconds;
      applyHandleDrag(handle, base - stepSec);
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      const base = handle === "start" ? loopMetrics.startSeconds : loopMetrics.endSeconds;
      applyHandleDrag(handle, base + stepSec);
    }
  };

  return (
    <section className="studio-transport-controls studio-play-along-controls" aria-label="Play along practice controls">
      {/* 1. Mode Switch & Transport Buttons */}
      <div className="studio-transport-controls__buttons">
        {onPracticeModeChange && (
          <div className="studio-play-along-mode-switch" role="group" aria-label={t("practice.modeLabel")}>
            {(["wait", "flow", "perform"] as const).map((mode) => {
              const active = practiceMode === mode;
              const label =
                mode === "wait"
                  ? t("practice.modeWait")
                  : mode === "flow"
                    ? t("practice.modeFlow")
                    : t("practice.modePerform");
              return (
                <button
                  key={mode}
                  type="button"
                  className={`studio-play-along-mode-btn ${active ? "is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => onPracticeModeChange(mode)}
                  data-testid={`practice-mode-${mode}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {isRealtimeMode ? (
          <>
            <button
              className="studio-transport-controls__button studio-transport-controls__play"
              type="button"
              onClick={onToggleRealtimePlay}
              aria-label={isRealtimeActive ? t("playback.pause") : t("playback.play")}
              title={isRealtimeActive ? t("playback.pause") : t("playback.play")}
              data-testid="play-along-realtime-play"
            >
              {countInBeat !== null && countInBeat !== undefined ? (
                <>
                  <span className="studio-play-along-countin-badge">{countInBeat}</span>
                  <span>{t("playback.pause")}</span>
                </>
              ) : realtimeState === "playing" ? (
                <>
                  <Pause size={16} aria-hidden="true" />
                  <span>{t("playback.pause")}</span>
                </>
              ) : (
                <>
                  <Play size={16} aria-hidden="true" />
                  <span>{t("playback.play")}</span>
                </>
              )}
            </button>

            <button
              className="studio-transport-controls__button studio-transport-controls__stop"
              type="button"
              onClick={onStopRealtime ?? onRestart}
              title={t("playback.stop")}
              aria-label={t("playback.stop")}
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>{t("playback.stop")}</span>
            </button>
          </>
        ) : (
          <>
            <button
              className="studio-transport-controls__button"
              type="button"
              onClick={onRestart}
              title="Restart from beginning (Step 1)"
              aria-label="Restart from beginning"
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>Restart</span>
            </button>

            <button
              className="studio-transport-controls__button"
              type="button"
              onClick={onPreviousStep}
              disabled={currentStepIndex <= 0}
              title="Previous chord step"
              aria-label="Previous step"
            >
              <SkipBack size={16} aria-hidden="true" />
              <span>Prev</span>
            </button>

            <button
              className="studio-transport-controls__button"
              type="button"
              onClick={onNextStep}
              disabled={currentStepIndex >= totalSteps - 1}
              title="Next chord step"
              aria-label="Next step"
            >
              <SkipForward size={16} aria-hidden="true" />
              <span>Next</span>
            </button>
          </>
        )}
      </div>

      {/* 2. Center Status / Targets & DAW Timeline */}
      <div className="studio-play-along-center" style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0, overflow: "hidden" }}>
        {isRealtimeMode ? (
          <div className="studio-play-along-realtime-status" aria-live="polite">
            <span
              className={`studio-play-along-status-pill studio-play-along-status-pill--${
                countInBeat !== null && countInBeat !== undefined ? "count-in" : realtimeState.replace("_", "-")
              }`}
              data-testid="play-along-realtime-status"
            >
              <span className="studio-play-along-status-pill__dot" aria-hidden="true" />
              <span>{realtimeStatusLabel}</span>
            </span>

            {rampBadgeLabel && (
              <span
                className={`studio-play-along-ramp-badge ${tempoRampState?.reachedTarget ? "is-reached" : ""}`}
                data-testid="play-along-ramp-status"
              >
                <TrendingUp size={12} aria-hidden="true" />
                <span>{rampBadgeLabel}</span>
              </span>
            )}
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: "2px", whiteSpace: "nowrap" }}>
              <span style={{ fontSize: "11px", color: "var(--studio-muted)", fontWeight: 600 }}>
                Step {totalSteps > 0 ? currentStepIndex + 1 : 0} of {totalSteps} ({progressPercent}%)
              </span>
              <div style={{ width: "100px", height: "4px", background: "#2a3038", borderRadius: "2px", overflow: "hidden" }}>
                <div style={{ width: `${progressPercent}%`, height: "100%", background: "var(--studio-accent)", transition: "width 150ms ease" }} />
              </div>
            </div>

            {/* Target Notes Badges */}
            <div
              className="studio-play-along-targets"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                overflowX: "auto",
                padding: "2px 4px",
              }}
              aria-live="polite"
            >
              {state === "completed" ? (
                <span style={{ color: "#34d399", fontWeight: 600, fontSize: "12px" }}>
                  🎉 Piece completed! Great job!
                </span>
              ) : step && step.activePitches.size > 0 ? (
                step.notes
                  .filter((note) => step.activePitches.has(note.pitch))
                  .map((note) => {
                    const isHeld = heldUserPitches.has(note.pitch);
                    const isHit = completedPitchesInStep.has(note.pitch);
                    const handColor = note.hand === "left" ? "#60a5fa" : "#34d399";
                    const activeBg = isHeld
                      ? note.hand === "left" ? "#1e3a8a" : "#064e3b"
                      : isHit
                        ? note.hand === "left" ? "#1e293b" : "#06281e"
                        : "#1c2127";
                    const border = isHeld
                      ? `2px solid ${handColor}`
                      : isHit
                        ? `1px solid ${handColor}`
                        : "1px solid #374151";

                    return (
                      <span
                        key={note.noteId}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          padding: "2px 8px",
                          borderRadius: "6px",
                          background: activeBg,
                          border,
                          color: isHeld ? "#ffffff" : isHit ? handColor : "#e5e7eb",
                          fontSize: "12px",
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                        }}
                        title={`${note.hand === "left" ? "Left hand" : "Right hand"} finger ${note.finger ?? "any"}`}
                      >
                        {isHeld && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                        <span>{pitchToName(note.pitch)}</span>
                        <span style={{ fontSize: "10px", opacity: 0.8, color: handColor }}>
                          {note.hand === "left" ? "LH" : "RH"}{note.finger ? ` ${note.finger}` : ""}
                        </span>
                      </span>
                    );
                  })
              ) : (
                <span style={{ color: "var(--studio-muted)", fontSize: "12px" }}>
                  Waiting...
                </span>
              )}

              {extraHeldPitchNames.length > 0 && (
                <span
                  className="studio-play-along-extra-keys"
                  title={t("practice.strictMatchingHint")}
                  data-testid="play-along-extra-held"
                >
                  ✕ {extraHeldPitchNames.join(", ")}
                </span>
              )}
            </div>
          </>
        )}

        {/* Interactive DAW Timeline with Measure Heatmap & [ and ] A–B Loop Handles */}
        {safeDuration > 0 && (
          <div className="studio-transport-controls__seek" style={{ flex: "1 1 220px", minWidth: "180px" }}>
            <span className="studio-transport-controls__time">
              {formatTime(effectiveTime)}
            </span>
            <div className="studio-transport-controls__seek-col">
              {playedHeatmapMeasures.length > 0 && (
                <div
                  className="studio-timeline-heatmap"
                  data-testid="timeline-measure-heatmap"
                  role="group"
                  aria-label={t("practice.heatmapLabel")}
                >
                  {playedHeatmapMeasures.map((measure) => {
                    const leftPct = Math.max(0, Math.min(100, (measure.startSeconds / safeDuration) * 100));
                    const widthPct = Math.max(
                      0,
                      Math.min(100 - leftPct, ((measure.endSeconds - measure.startSeconds) / safeDuration) * 100),
                    );
                    const barLabel = t("practice.measureHeatmapBar", {
                      bar: measure.measureNumber,
                      accuracy: Math.round(measure.accuracyPercent),
                    });
                    return (
                      <button
                        key={measure.measureNumber}
                        type="button"
                        className={`studio-timeline-heatmap__seg studio-timeline-heatmap__seg--${measure.status}`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                        }}
                        data-heatmap-bar={measure.measureNumber}
                        data-heatmap-status={measure.status}
                        title={barLabel}
                        aria-label={barLabel}
                        onClick={() => {
                          if (onJumpToMeasure) {
                            onJumpToMeasure(measure.measureNumber);
                          } else {
                            onSeekTime?.(measure.startSeconds);
                          }
                        }}
                      />
                    );
                  })}
                </div>
              )}
              <div
                ref={trackRef}
                className={`studio-transport-controls__seek-track ${loopMetrics.enabled ? "has-active-loop" : ""} ${draggingHandle ? "is-dragging-loop" : ""}`}
              >
                {onLoopChange && safeDuration >= PRACTICE_MIN_LOOP_SECONDS && (
                  <div className="studio-transport-controls__loop-overlay" aria-hidden="false">
                    <div
                      className={`studio-transport-controls__loop-range ${loopMetrics.enabled ? "is-enabled" : hasCustomLoopBounds ? "is-draft" : "is-idle"}`}
                      style={{
                        left: `${loopMetrics.startPercent}%`,
                        width: `${loopMetrics.widthPercent}%`,
                      }}
                      onDoubleClick={() => onToggleLoop?.()}
                      title={loopMetrics.enabled ? "Active A–B loop (double-click to toggle)" : "A–B loop range (double-click to enable)"}
                      data-testid="transport-loop-range"
                    />
                    <button
                      type="button"
                      role="slider"
                      aria-label="Loop start (A)"
                      aria-valuemin={0}
                      aria-valuemax={roundLoopSeconds(Math.max(0, loopMetrics.endSeconds - PRACTICE_MIN_LOOP_SECONDS))}
                      aria-valuenow={roundLoopSeconds(loopMetrics.startSeconds)}
                      aria-valuetext={`A: ${formatPreciseLoopTime(loopMetrics.startSeconds, bpm, beatsPerBar)}`}
                      disabled={!canEditLoop}
                      className={`studio-transport-controls__loop-handle studio-transport-controls__loop-handle--start ${
                        loopMetrics.enabled ? "is-enabled" : hasCustomLoopBounds ? "is-draft" : ""
                      } ${draggingHandle === "start" ? "is-dragging" : ""}`}
                      style={{ left: `${loopMetrics.startPercent}%` }}
                      onPointerDown={(e) => handleBracketPointerDown("start", e)}
                      onPointerMove={(e) => handleBracketPointerMove("start", e)}
                      onPointerUp={(e) => handleBracketPointerUp("start", e)}
                      onPointerCancel={(e) => handleBracketPointerUp("start", e)}
                      onKeyDown={(e) => handleBracketKeyDown("start", e)}
                      onMouseEnter={() => setHoveredHandle("start")}
                      onMouseLeave={() => setHoveredHandle((prev) => (prev === "start" ? null : prev))}
                      title={`Drag [ to set Loop Start A (${formatPreciseLoopTime(loopMetrics.startSeconds, bpm, beatsPerBar)})`}
                      data-testid="transport-loop-handle-start"
                    >
                      <span className="studio-transport-controls__loop-bracket" aria-hidden="true">[</span>
                      {(draggingHandle === "start" || hoveredHandle === "start") && (
                        <span className="studio-transport-controls__loop-tooltip" aria-hidden="true">
                          A · {formatPreciseLoopTime(loopMetrics.startSeconds, bpm, beatsPerBar)}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="slider"
                      aria-label="Loop end (B)"
                      aria-valuemin={roundLoopSeconds(Math.min(safeDuration, loopMetrics.startSeconds + PRACTICE_MIN_LOOP_SECONDS))}
                      aria-valuemax={roundLoopSeconds(safeDuration)}
                      aria-valuenow={roundLoopSeconds(loopMetrics.endSeconds)}
                      aria-valuetext={`B: ${formatPreciseLoopTime(loopMetrics.endSeconds, bpm, beatsPerBar)}`}
                      disabled={!canEditLoop}
                      className={`studio-transport-controls__loop-handle studio-transport-controls__loop-handle--end ${
                        loopMetrics.enabled ? "is-enabled" : hasCustomLoopBounds ? "is-draft" : ""
                      } ${draggingHandle === "end" ? "is-dragging" : ""}`}
                      style={{ left: `${loopMetrics.endPercent}%` }}
                      onPointerDown={(e) => handleBracketPointerDown("end", e)}
                      onPointerMove={(e) => handleBracketPointerMove("end", e)}
                      onPointerUp={(e) => handleBracketPointerUp("end", e)}
                      onPointerCancel={(e) => handleBracketPointerUp("end", e)}
                      onKeyDown={(e) => handleBracketKeyDown("end", e)}
                      onMouseEnter={() => setHoveredHandle("end")}
                      onMouseLeave={() => setHoveredHandle((prev) => (prev === "end" ? null : prev))}
                      title={`Drag ] to set Loop End B (${formatPreciseLoopTime(loopMetrics.endSeconds, bpm, beatsPerBar)})`}
                      data-testid="transport-loop-handle-end"
                    >
                      <span className="studio-transport-controls__loop-bracket" aria-hidden="true">]</span>
                      {(draggingHandle === "end" || hoveredHandle === "end") && (
                        <span className="studio-transport-controls__loop-tooltip" aria-hidden="true">
                          B · {formatPreciseLoopTime(loopMetrics.endSeconds, bpm, beatsPerBar)}
                        </span>
                      )}
                    </button>
                    {practiceBookmarks.map((bm) => {
                      const pct = Math.max(0, Math.min(100, ((bm.timeSeconds - seekMin) / seekSpan) * 100));
                      return (
                        <button
                          key={bm.id}
                          type="button"
                          className="studio-transport-controls__bookmark-pin"
                          style={{ left: `${pct}%` }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToBookmark?.(bm.id);
                          }}
                          aria-label={`Jump to bookmark ${bm.name} (${formatTime(bm.timeSeconds)})`}
                          title={`Bookmark: ${bm.name} (${formatTime(bm.timeSeconds)})`}
                          data-testid="transport-bookmark-pin"
                        />
                      );
                    })}
                  </div>
                )}
                <input
                  id="play-along-seek-slider"
                  type="range"
                  min={seekMin}
                  max={seekMax}
                  step={0.05}
                  value={seekValue}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => onSeekTime?.(Number(event.currentTarget.value))}
                  aria-label="Play-along timeline position"
                />
              </div>
            </div>
            <span className="studio-transport-controls__time">
              {formatTime(safeDuration)}
            </span>
          </div>
        )}
      </div>

      {/* 3. Mode Options, Weak Queue, Hand Mode Selector & MIDI Input Status */}
      <div className="studio-transport-controls__options">
        {!isRealtimeMode && onStrictMatchingChange && (
          <button
            type="button"
            className={`studio-transport-controls__toggle-btn ${strictMatching ? "is-active" : ""}`}
            aria-pressed={Boolean(strictMatching)}
            onClick={() => onStrictMatchingChange(!strictMatching)}
            title={t("practice.strictMatchingHint")}
            data-testid="play-along-strict-toggle"
          >
            <ShieldCheck size={14} aria-hidden="true" />
            <span>{t("practice.strictMatching")}</span>
          </button>
        )}

        {isRealtimeMode && (
          <>
            <select
              name="play-along-speed"
              className="studio-play-along-speed-select"
              data-testid="play-along-speed-select"
              aria-label={t("playback.speed")}
              title={t("playback.speed")}
              value={normalizedRealtimeSpeed}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                onRealtimeSpeedChange?.(Number(event.currentTarget.value))
              }
            >
              {speedOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {Math.round(opt * 100)}%
                </option>
              ))}
            </select>

            <button
              type="button"
              className={`studio-transport-controls__toggle-btn ${countInEnabled ? "is-active" : ""}`}
              aria-pressed={Boolean(countInEnabled)}
              onClick={onToggleCountIn}
              title={t("practice.countIn")}
              data-testid="play-along-countin-toggle"
            >
              <Timer size={14} aria-hidden="true" />
              <span>{t("practice.countIn")}</span>
            </button>

            <button
              type="button"
              className={`studio-transport-controls__toggle-btn ${metronomeEnabled ? "is-active" : ""}`}
              aria-pressed={Boolean(metronomeEnabled)}
              onClick={onToggleMetronome}
              title={t("practice.metronome")}
              data-testid="play-along-metronome-toggle"
            >
              <Metronome size={14} aria-hidden="true" />
              <span>{t("practice.metronome")}</span>
            </button>

            {practiceMode === "flow" && (
              <button
                type="button"
                className={`studio-transport-controls__toggle-btn ${autoRampEnabled ? "is-active" : ""}`}
                aria-pressed={Boolean(autoRampEnabled)}
                onClick={onToggleAutoRamp}
                title={t("practice.autoRampHint")}
                data-testid="play-along-ramp-toggle"
              >
                <TrendingUp size={14} aria-hidden="true" />
                <span>{t("practice.autoRamp")}</span>
              </button>
            )}
          </>
        )}

        {hasActiveWeakQueue ? (
          <div className="studio-weak-queue-pill" data-testid="weak-queue-banner">
            <span className="studio-weak-queue-pill__label">
              {t("practice.weakQueueProgress", {
                index: (weakQueueIndex ?? 0) + 1,
                total: weakQueueTotal ?? 1,
                bars: activeWeakBarsText,
              })}
            </span>
            <button
              type="button"
              className="studio-weak-queue-pill__btn studio-weak-queue-pill__btn--next"
              onClick={onNextWeakRange}
              data-testid="weak-queue-next-btn"
            >
              {t("practice.nextWeakFragment")}
            </button>
            <button
              type="button"
              className="studio-weak-queue-pill__btn studio-weak-queue-pill__btn--exit"
              onClick={onExitWeakQueue}
              data-testid="weak-queue-exit-btn"
            >
              {t("practice.exitWeakQueue")}
            </button>
          </div>
        ) : (
          (weakMeasureCount ?? 0) > 0 &&
          onStartWeakQueue && (
            <button
              type="button"
              className="studio-transport-controls__toggle-btn studio-weak-queue-trigger"
              onClick={onStartWeakQueue}
              data-testid="practice-weak-measures-btn"
            >
              <Target size={14} aria-hidden="true" />
              <span>{t("practice.practiceWeakMeasures")}</span>
            </button>
          )
        )}

        {onToggleLoop && (
          <button
            id="play-along-loop-toggle"
            type="button"
            className={`studio-transport-controls__toggle-btn ${loopMetrics.enabled ? "is-active" : ""}`}
            aria-pressed={loopMetrics.enabled}
            onClick={onToggleLoop}
            disabled={safeDuration < PRACTICE_MIN_LOOP_SECONDS}
            title="Toggle A–B practice loop (drag [ and ] on timeline to adjust)"
          >
            <Repeat size={14} aria-hidden="true" />
            <span>Loop</span>
          </button>
        )}
        {onToggleChords && (
          <button
            type="button"
            className={`studio-transport-controls__toggle-btn ${chordsEnabled ? "is-active" : ""}`}
            aria-pressed={chordsEnabled}
            onClick={onToggleChords}
            title="Show or hide the real-time chord timeline bar"
          >
            <Music size={14} aria-hidden="true" />
            <span>Chords</span>
          </button>
        )}
        {onToggleStaff && (
          <button
            type="button"
            className={`studio-transport-controls__toggle-btn ${staffEnabled ? "is-active" : ""}`}
            aria-pressed={staffEnabled}
            onClick={onToggleStaff}
            title="Show or hide the horizontal grand-staff notation bar"
          >
            <ListMusic size={14} aria-hidden="true" />
            <span>Staff</span>
          </button>
        )}
        {/* Hand practice mode: Left | Both | Right */}
        <div
          role="group"
          aria-label="Hand practice mode"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "2px",
            borderRadius: "6px",
            background: "#1c2127",
            border: "1px solid #374151",
            padding: "2px",
          }}
        >
          {(["left", "both", "right"] as const).map((mode) => {
            if (fixedHand && mode !== fixedHand) return null;
            const active = handMode === mode;
            const label =
              mode === "left" ? "Left hand" : mode === "both" ? "Both hands" : "Right hand";
            const tooltip =
              mode === "left"
                ? "Practice left hand only"
                : mode === "both"
                  ? "Practice both hands"
                  : "Practice right hand only";

            return (
              <button
                key={mode}
                type="button"
                aria-label={label}
                aria-pressed={active}
                onClick={() => onHandModeChange(mode)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "4px",
                  padding: "3px 8px",
                  fontSize: "11px",
                  fontWeight: active ? 600 : 500,
                  color: active ? "#ffffff" : "var(--studio-muted)",
                  background: active ? "#374151" : "transparent",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                  lineHeight: 1,
                }}
                title={tooltip}
              >
                {mode === "left" && (
                  <>
                    <Hand
                      size={14}
                      aria-hidden="true"
                      style={{
                        transform: "scaleX(-1)",
                        color: active ? "#60a5fa" : "currentColor",
                      }}
                    />
                    <span style={{ fontSize: "10px", opacity: active ? 1 : 0.8 }}>L</span>
                  </>
                )}
                {mode === "both" && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "2px" }}>
                    <Hand
                      size={14}
                      aria-hidden="true"
                      style={{
                        transform: "scaleX(-1)",
                        color: active ? "#60a5fa" : "currentColor",
                      }}
                    />
                    <Hand
                      size={14}
                      aria-hidden="true"
                      style={{
                        color: active ? "#34d399" : "currentColor",
                      }}
                    />
                  </span>
                )}
                {mode === "right" && (
                  <>
                    <span style={{ fontSize: "10px", opacity: active ? 1 : 0.8 }}>R</span>
                    <Hand
                      size={14}
                      aria-hidden="true"
                      style={{
                        color: active ? "#34d399" : "currentColor",
                      }}
                    />
                  </>
                )}
              </button>
            );
          })}
        </div>

        {/* Auto play other hand when isolated */}
        {!fixedHand && handMode !== "both" && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "var(--studio-muted)", cursor: "pointer" }}>
            <input
              name="play-along-auto-other-hand"
              type="checkbox"
              checked={autoPlayOtherHand}
              onChange={(e) => onAutoPlayOtherHandChange(e.target.checked)}
            />
            Auto-play other hand
          </label>
        )}

        {/* Opt-In Polyphonic Acoustic Microphone Input */}
        {onToggleMic && (
          <div className="studio-play-along-mic-group">
            <button
              type="button"
              className={`studio-transport-controls__toggle-btn studio-play-along-mic-btn ${
                micStatus === "listening"
                  ? "is-listening is-active"
                  : micStatus === "requesting"
                    ? "is-requesting"
                    : micStatus === "denied" || micStatus === "error"
                      ? "is-denied"
                      : ""
              } ${micMonoNotice ? "is-mono-notice" : ""}`}
              aria-pressed={micStatus === "listening" || micStatus === "requesting"}
              disabled={micStatus === "unsupported"}
              onClick={onToggleMic}
              title={dict.practice.micInputHint}
              data-testid="play-along-mic-toggle"
              data-mic-status={micStatus}
            >
              {micStatus === "listening" && (
                <span className="studio-play-along-mic-btn__dot" aria-hidden="true" />
              )}
              {micStatus === "denied" || micStatus === "unsupported" || micStatus === "error" ? (
                <MicOff size={13} aria-hidden="true" />
              ) : (
                <Mic size={13} aria-hidden="true" />
              )}
              <span>
                {micStatus === "listening"
                  ? dict.practice.micInputListening
                  : micStatus === "denied"
                    ? dict.practice.micInputDenied
                    : micStatus === "unsupported"
                      ? dict.practice.micInputUnsupported
                      : dict.practice.micInputLabel}
              </span>
              {micStatus === "listening" && (
                <span
                  className="studio-play-along-mic-meter"
                  aria-hidden="true"
                  data-testid="play-along-mic-meter"
                >
                  <span
                    className="studio-play-along-mic-meter__fill"
                    style={{ width: `${Math.round(Math.min(1, Math.max(0, micLevel)) * 100)}%` }}
                  />
                </span>
              )}
            </button>
            {micStatus === "listening" && onToggleMicEngine && (
              <button
                type="button"
                className={`studio-transport-controls__toggle-btn studio-play-along-mic-engine-btn${
                  micEngine === "ai" ? " is-ai is-active" : ""
                }${micPerfDegraded ? " is-degraded" : ""}`}
                aria-pressed={micEngine === "ai"}
                disabled={micEngineLoading}
                onClick={onToggleMicEngine}
                title={
                  micPerfDegraded
                    ? dict.practice.micPerfDegradedHint
                    : dict.practice.micEngineSwitchHint
                }
                data-testid="play-along-mic-engine-toggle"
                data-mic-engine={micEngine}
              >
                {micEngineLoading
                  ? dict.practice.micEngineLoadingShort
                  : micEngine === "ai"
                    ? dict.practice.micEngineAiShort
                    : dict.practice.micEngineDspShort}
              </button>
            )}
            {micStatus === "listening" && onCalibrateMicNoise && (
              <button
                type="button"
                className={`studio-transport-controls__toggle-btn studio-play-along-mic-calibrate-btn${micCalibrating ? " is-active" : ""}`}
                disabled={micCalibrating}
                onClick={onCalibrateMicNoise}
                title={dict.practice.micCalibrateHint}
                data-testid="play-along-mic-calibrate"
              >
                {micCalibrating ? dict.practice.micCalibrating : dict.practice.micCalibrate}
              </button>
            )}
          </div>
        )}

        {/* MIDI Connection Indicator / Button */}
        {midiConnected ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "2px 8px",
              background: "#06281e",
              border: "1px solid #059669",
              borderRadius: "4px",
              fontSize: "11px",
              color: "#34d399",
              fontWeight: 600,
            }}
            title={`Connected to ${midiDeviceName || "MIDI Input"}`}
          >
            <Music size={12} aria-hidden="true" />
            <span>MIDI: {midiDeviceName ? (midiDeviceName.length > 16 ? midiDeviceName.slice(0, 14) + "…" : midiDeviceName) : "Connected"}</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={onConnectMidi}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "2px 8px",
              background: "#1c2127",
              border: "1px solid #4b5563",
              borderRadius: "4px",
              fontSize: "11px",
              color: "var(--studio-muted)",
              cursor: "pointer",
            }}
            title={
              midiPermission === "granted"
                ? "MIDI access granted. Turn on or plug in your keyboard, or click to re-scan."
                : "Connect USB/Bluetooth MIDI keyboard"
            }
          >
            <Music size={12} aria-hidden="true" />
            <span>{midiPermission === "granted" ? "Rescan MIDI" : "Connect MIDI"}</span>
          </button>
        )}
      </div>
    </section>
  );
}
