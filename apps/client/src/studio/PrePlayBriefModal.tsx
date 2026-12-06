import { useEffect, useId, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useI18n } from "../i18n";
import type { PrePlayBriefData } from "../notation/prePlayBrief";

export interface PrePlayBriefModalProps {
  readonly brief: PrePlayBriefData;
  readonly pieceTitle?: string;
  readonly onStartPractice: () => void;
  readonly onJumpToMeasure: (measureNumber: number) => void;
  readonly onClose: () => void;
}

interface PracticeBriefDictLike {
  readonly prePlayBriefTitle?: string;
  readonly prePlayBriefKey?: string;
  readonly prePlayBriefRange?: string;
  readonly prePlayBriefHarmony?: string;
  readonly prePlayBriefWatchOut?: string;
  readonly prePlayBriefNoAlerts?: string;
  readonly prePlayBriefStart?: string;
  readonly prePlayBriefPauseTimer?: string;
  readonly prePlayBriefResumeTimer?: string;
  readonly prePlayBriefResetTimer?: string;
  readonly prePlayBriefRightHand?: string;
  readonly prePlayBriefLeftHand?: string;
  readonly prePlayBriefAccidentals?: string;
  readonly prePlayBriefClose?: string;
}

const BRIEF_DURATION_SECONDS = 30;

export function PrePlayBriefModal({
  brief,
  pieceTitle,
  onStartPractice,
  onJumpToMeasure,
  onClose,
}: PrePlayBriefModalProps) {
  const { dict } = useI18n();
  const practiceDict = (dict as { readonly practice?: PracticeBriefDictLike }).practice;
  const titleId = useId();

  const [secondsLeft, setSecondsLeft] = useState<number>(BRIEF_DURATION_SECONDS);
  const [timerRunning, setTimerRunning] = useState<boolean>(true);

  useEffect(() => {
    if (!timerRunning || secondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [timerRunning, secondsLeft]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  const labels = {
    title: practiceDict?.prePlayBriefTitle ?? "30s Pre-Play Brief",
    key: practiceDict?.prePlayBriefKey ?? "Key & Tempo",
    range: practiceDict?.prePlayBriefRange ?? "Hands & Range",
    harmony: practiceDict?.prePlayBriefHarmony ?? "Harmony",
    watchOut: practiceDict?.prePlayBriefWatchOut ?? "Watch-Out Bars",
    noAlerts:
      practiceDict?.prePlayBriefNoAlerts ?? "Smooth reading — no big leaps detected",
    start: practiceDict?.prePlayBriefStart ?? "Start Practice",
    pauseTimer: practiceDict?.prePlayBriefPauseTimer ?? "Pause timer",
    resumeTimer: practiceDict?.prePlayBriefResumeTimer ?? "Resume timer",
    resetTimer: practiceDict?.prePlayBriefResetTimer ?? "Reset 30s",
    rightHand: practiceDict?.prePlayBriefRightHand ?? "Right hand",
    leftHand: practiceDict?.prePlayBriefLeftHand ?? "Left hand",
    accidentals: practiceDict?.prePlayBriefAccidentals ?? "Accidentals",
    close: practiceDict?.prePlayBriefClose ?? "Close brief",
  };

  const progressPercent = Math.max(
    0,
    Math.min(100, (secondsLeft / BRIEF_DURATION_SECONDS) * 100),
  );
  const isTimerFinished = secondsLeft <= 0;

  const handleToggleTimer = () => {
    if (isTimerFinished) {
      setSecondsLeft(BRIEF_DURATION_SECONDS);
      setTimerRunning(true);
      return;
    }
    setTimerRunning((prev) => !prev);
  };

  const handleResetTimer = () => {
    setSecondsLeft(BRIEF_DURATION_SECONDS);
    setTimerRunning(true);
  };

  return (
    <div
      className="studio-brief-backdrop"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        pointerEvents: "auto",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        background: "rgba(9, 11, 15, 0.72)",
        backdropFilter: "blur(4px)",
      }}
    >
      <div
        className="studio-brief-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="pre-play-brief-dialog"
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "min(640px, 100%)",
          maxHeight: "90dvh",
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "14px",
          padding: "18px 20px",
          borderRadius: "12px",
          border: "1px solid var(--studio-border, #303640)",
          background: "var(--studio-panel, #181b20)",
          color: "var(--studio-text, #e7ecf2)",
          boxShadow: "0 20px 48px rgba(0, 0, 0, 0.45)",
        }}
      >
        <header
          className="studio-brief-header"
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
            <h2
              id={titleId}
              className="studio-brief-title"
              style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700 }}
            >
              {labels.title}
            </h2>
            {pieceTitle ? (
              <span
                className="studio-brief-subtitle"
                style={{
                  fontSize: "0.82rem",
                  color: "var(--studio-muted, #a1aab8)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {pieceTitle}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="studio-brief-close"
            onClick={onClose}
            aria-label={labels.close}
            title={labels.close}
            data-testid="pre-play-brief-close"
            style={{
              width: "30px",
              height: "30px",
              borderRadius: "8px",
              border: "1px solid var(--studio-border, #303640)",
              background: "var(--studio-raised, #21262d)",
              color: "var(--studio-text, #e7ecf2)",
              fontSize: "1.1rem",
              lineHeight: 1,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            ×
          </button>
        </header>

        <section
          className="studio-brief-timer"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            padding: "10px 12px",
            borderRadius: "8px",
            border: "1px solid var(--studio-border, #303640)",
            background: "var(--studio-raised, #21262d)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <strong
              className="studio-brief-countdown"
              data-testid="pre-play-brief-countdown"
              style={{
                fontSize: "1.15rem",
                fontVariantNumeric: "tabular-nums",
                color: "var(--studio-accent, #73d4bc)",
              }}
            >
              {secondsLeft}s
            </strong>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <button
                type="button"
                className="studio-brief-timer-btn"
                onClick={handleToggleTimer}
                aria-label={timerRunning && !isTimerFinished ? labels.pauseTimer : labels.resumeTimer}
                data-testid="pre-play-brief-timer-toggle"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "4px 9px",
                  borderRadius: "6px",
                  border: "1px solid var(--studio-border, #303640)",
                  background: "var(--studio-panel, #181b20)",
                  color: "var(--studio-text, #e7ecf2)",
                  fontSize: "0.78rem",
                  cursor: "pointer",
                }}
              >
                {timerRunning && !isTimerFinished ? (
                  <Pause size={13} aria-hidden="true" />
                ) : (
                  <Play size={13} aria-hidden="true" />
                )}
                <span>
                  {timerRunning && !isTimerFinished ? labels.pauseTimer : labels.resumeTimer}
                </span>
              </button>
              <button
                type="button"
                className="studio-brief-timer-btn"
                onClick={handleResetTimer}
                aria-label={labels.resetTimer}
                data-testid="pre-play-brief-timer-reset"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "4px 9px",
                  borderRadius: "6px",
                  border: "1px solid var(--studio-border, #303640)",
                  background: "var(--studio-panel, #181b20)",
                  color: "var(--studio-text, #e7ecf2)",
                  fontSize: "0.78rem",
                  cursor: "pointer",
                }}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>{labels.resetTimer}</span>
              </button>
            </div>
          </div>
          <div
            className="studio-brief-progress-track"
            role="progressbar"
            aria-valuenow={secondsLeft}
            aria-valuemin={0}
            aria-valuemax={BRIEF_DURATION_SECONDS}
            style={{
              width: "100%",
              height: "5px",
              borderRadius: "999px",
              background: "rgba(255, 255, 255, 0.1)",
              overflow: "hidden",
            }}
          >
            <div
              className="studio-brief-progress-fill"
              style={{
                width: `${progressPercent}%`,
                height: "100%",
                borderRadius: "999px",
                background: "var(--studio-accent, #73d4bc)",
                transition: "width 0.25s linear",
              }}
            />
          </div>
        </section>

        <div
          className="studio-brief-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: "10px",
          }}
        >
          {/* Card 1: Key & Tempo */}
          <article
            className="studio-brief-card"
            data-testid="pre-play-brief-card-key"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid var(--studio-border, #303640)",
              background: "var(--studio-raised, #21262d)",
            }}
          >
            <h3
              className="studio-brief-card-title"
              style={{
                margin: 0,
                fontSize: "0.75rem",
                fontWeight: 650,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--studio-muted, #a1aab8)",
              }}
            >
              {labels.key}
            </h3>
            <div style={{ fontSize: "1rem", fontWeight: 700 }}>{brief.keyLabel}</div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "6px 10px",
                fontSize: "0.82rem",
                color: "var(--studio-muted, #a1aab8)",
              }}
            >
              <span>{brief.bpm} BPM</span>
              <span>{brief.timeSignature}</span>
              <span>{brief.totalMeasures} bars</span>
              <span>
                {brief.accidentalCount} {labels.accidentals}
              </span>
            </div>
          </article>

          {/* Card 2: Hands & Range */}
          <article
            className="studio-brief-card"
            data-testid="pre-play-brief-card-range"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid var(--studio-border, #303640)",
              background: "var(--studio-raised, #21262d)",
            }}
          >
            <h3
              className="studio-brief-card-title"
              style={{
                margin: 0,
                fontSize: "0.75rem",
                fontWeight: 650,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--studio-muted, #a1aab8)",
              }}
            >
              {labels.range}
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.84rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                <span style={{ color: "var(--studio-muted, #a1aab8)" }}>{labels.rightHand}</span>
                <strong>{brief.rightHandRange ?? "—"}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                <span style={{ color: "var(--studio-muted, #a1aab8)" }}>{labels.leftHand}</span>
                <strong>{brief.leftHandRange ?? "—"}</strong>
              </div>
              <div
                style={{
                  marginTop: "2px",
                  fontSize: "0.78rem",
                  color: "var(--studio-muted, #a1aab8)",
                }}
              >
                {brief.totalNotes} notes
              </div>
            </div>
          </article>

          {/* Card 3: Harmony */}
          <article
            className="studio-brief-card"
            data-testid="pre-play-brief-card-harmony"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "8px",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid var(--studio-border, #303640)",
              background: "var(--studio-raised, #21262d)",
            }}
          >
            <h3
              className="studio-brief-card-title"
              style={{
                margin: 0,
                fontSize: "0.75rem",
                fontWeight: 650,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--studio-muted, #a1aab8)",
              }}
            >
              {labels.harmony}
            </h3>
            {brief.chordSummary.length > 0 ? (
              <div
                className="studio-brief-chips"
                style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
              >
                {brief.chordSummary.map((symbol) => (
                  <span
                    key={symbol}
                    className="studio-brief-chip"
                    style={{
                      padding: "3px 8px",
                      borderRadius: "999px",
                      border: "1px solid rgba(115, 212, 188, 0.35)",
                      background: "rgba(115, 212, 188, 0.12)",
                      fontSize: "0.8rem",
                      fontWeight: 600,
                    }}
                  >
                    {symbol}
                  </span>
                ))}
              </div>
            ) : (
              <span style={{ fontSize: "0.82rem", color: "var(--studio-muted, #a1aab8)" }}>
                —
              </span>
            )}
          </article>

          {/* Card 4: Watch-Out Bars */}
          <article
            className="studio-brief-card"
            data-testid="pre-play-brief-card-alerts"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "8px",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid var(--studio-border, #303640)",
              background: "var(--studio-raised, #21262d)",
            }}
          >
            <h3
              className="studio-brief-card-title"
              style={{
                margin: 0,
                fontSize: "0.75rem",
                fontWeight: 650,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--studio-muted, #a1aab8)",
              }}
            >
              {labels.watchOut}
            </h3>
            {brief.alerts.length > 0 ? (
              <div
                className="studio-brief-alerts"
                style={{ display: "flex", flexDirection: "column", gap: "6px" }}
              >
                {brief.alerts.map((alert) => (
                  <button
                    key={`${alert.measureNumber}-${alert.kind}`}
                    type="button"
                    className="studio-brief-alert-pill"
                    data-alert-measure={alert.measureNumber}
                    data-alert-kind={alert.kind}
                    onClick={() => onJumpToMeasure(alert.measureNumber)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "8px",
                      width: "100%",
                      padding: "5px 9px",
                      borderRadius: "6px",
                      border: "1px solid rgba(251, 191, 36, 0.35)",
                      background: "rgba(251, 191, 36, 0.1)",
                      color: "var(--studio-text, #e7ecf2)",
                      fontSize: "0.8rem",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <strong style={{ color: "#fbbf24", flexShrink: 0 }}>
                      Bar {alert.measureNumber}
                    </strong>
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {alert.detail}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <span
                className="studio-brief-no-alerts"
                style={{ fontSize: "0.82rem", color: "var(--studio-muted, #a1aab8)" }}
              >
                {labels.noAlerts}
              </span>
            )}
          </article>
        </div>

        <footer
          className="studio-brief-footer"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: "8px",
            paddingTop: "4px",
          }}
        >
          <button
            type="button"
            className="studio-brief-start-btn"
            data-testid="pre-play-brief-start"
            onClick={onStartPractice}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "9px 18px",
              borderRadius: "8px",
              border: "none",
              background: "var(--studio-accent, #73d4bc)",
              color: "#0e1417",
              fontSize: "0.88rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <Play size={14} aria-hidden="true" />
            <span>{labels.start}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
