import { RotateCcw, Target } from "lucide-react";
import { useI18n } from "../i18n";
import type { PracticeRunSummary, WeakMeasureRange } from "../player/practiceScoring";
import "./workspace.css";

export interface PracticeSummaryCardProps {
  readonly summary: PracticeRunSummary;
  readonly weakMeasureQueue: readonly WeakMeasureRange[];
  readonly onPracticeWeakMeasures: () => void;
  readonly onJumpToMeasure?: (measureNumber: number) => void;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}

export function PracticeSummaryCard({
  summary,
  weakMeasureQueue,
  onPracticeWeakMeasures,
  onJumpToMeasure,
  onRetry,
  onDismiss,
}: PracticeSummaryCardProps) {
  const { t } = useI18n();

  const modeLabel =
    summary.mode === "perform" ? t("practice.modePerform") : t("practice.modeFlow");
  const formattedOffset = `${summary.meanOffsetMs > 0 ? "+" : ""}${summary.meanOffsetMs} ms`;

  const gradeChips: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly count: number;
    readonly color: string;
  }> = [
    { key: "exact", label: t("practice.gradeExact"), count: summary.exactCount, color: "#34d399" },
    { key: "early", label: t("practice.gradeEarly"), count: summary.earlyCount, color: "#fbbf24" },
    { key: "late", label: t("practice.gradeLate"), count: summary.lateCount, color: "#fbbf24" },
    { key: "missed", label: t("practice.gradeMissed"), count: summary.missedCount, color: "#f87171" },
    { key: "wrong", label: t("practice.gradeWrong"), count: summary.wrongCount, color: "#f87171" },
  ];

  return (
    <section
      className="studio-practice-summary"
      data-testid="practice-summary-card"
      aria-label={t("practice.runSummaryTitle")}
    >
      <header className="studio-practice-summary__header">
        <div className="studio-practice-summary__title-group">
          <h3 className="studio-practice-summary__title">{t("practice.runSummaryTitle")}</h3>
          <span
            className={`studio-practice-summary__mode-pill studio-practice-summary__mode-pill--${summary.mode}`}
          >
            {modeLabel}
          </span>
        </div>
        <button
          type="button"
          className="studio-practice-summary__dismiss"
          onClick={onDismiss}
          aria-label={t("practice.dismissSummary")}
          title={t("practice.dismissSummary")}
          data-testid="practice-summary-dismiss"
        >
          ×
        </button>
      </header>

      <div className="studio-practice-summary__metrics">
        <div className="studio-practice-summary__metric">
          <span className="studio-practice-summary__metric-label">
            {t("practice.pitchAccuracy")}
          </span>
          <strong className="studio-practice-summary__metric-value">
            {summary.pitchAccuracyPercent}%
          </strong>
        </div>
        <div className="studio-practice-summary__metric">
          <span className="studio-practice-summary__metric-label">
            {t("practice.rhythmAccuracy")}
          </span>
          <strong className="studio-practice-summary__metric-value">
            {summary.rhythmAccuracyPercent}%
          </strong>
        </div>
        <div className="studio-practice-summary__metric">
          <span className="studio-practice-summary__metric-label">
            {t("practice.meanOffset")}
          </span>
          <strong className="studio-practice-summary__metric-value">
            {formattedOffset}
          </strong>
        </div>
      </div>

      <div className="studio-practice-summary__grades" role="group" aria-label={t("practice.gradeBreakdown")}>
        {gradeChips.map((chip) => (
          <span
            key={chip.key}
            className={`studio-practice-summary__grade-chip studio-practice-summary__grade-chip--${chip.key}`}
            style={{ borderColor: `${chip.color}55`, color: chip.color }}
          >
            <span
              className="studio-practice-summary__grade-dot"
              style={{ backgroundColor: chip.color }}
              aria-hidden="true"
            />
            <span>{chip.label}</span>
            <strong className="studio-practice-summary__grade-count">{chip.count}</strong>
          </span>
        ))}
      </div>

      <div className="studio-practice-summary__weak-row">
        {summary.weakMeasures.length > 0 ? (
          <>
            <span className="studio-practice-summary__weak-label">
              {t("practice.weakMeasuresLabel")}
            </span>
            <div className="studio-practice-summary__bar-list">
              {summary.weakMeasures.map((measureNumber) => (
                <button
                  key={measureNumber}
                  type="button"
                  className="studio-practice-summary__bar-pill"
                  data-measure={measureNumber}
                  onClick={() => onJumpToMeasure?.(measureNumber)}
                >
                  {t("practice.measureLabel", { bar: measureNumber })}
                </button>
              ))}
            </div>
          </>
        ) : (
          <span className="studio-practice-summary__solid-pill">
            {t("practice.noWeakMeasures")}
          </span>
        )}
      </div>

      <div className="studio-practice-summary__actions">
        {weakMeasureQueue.length > 0 && (
          <button
            type="button"
            className="studio-practice-summary__btn studio-practice-summary__btn--primary"
            onClick={onPracticeWeakMeasures}
            data-testid="summary-practice-weak-btn"
          >
            <Target size={14} aria-hidden="true" />
            <span>{t("practice.practiceWeakMeasures")}</span>
          </button>
        )}
        <button
          type="button"
          className="studio-practice-summary__btn studio-practice-summary__btn--secondary"
          onClick={onRetry}
          data-testid="summary-retry-btn"
        >
          <RotateCcw size={14} aria-hidden="true" />
          <span>{t("practice.retryRun")}</span>
        </button>
      </div>
    </section>
  );
}
