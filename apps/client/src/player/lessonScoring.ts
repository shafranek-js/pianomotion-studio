import type { PracticeRunSummary } from "./practiceScoring";

export interface LessonRunScore {
  success: boolean;
  notes: number;
  rhythm: number;
}

export type LessonScoredMode = "wait" | "flow" | "perform";

export interface LessonPassThresholds {
  notes: number;
  /** Wait mode does not grade timing. */
  rhythm: number | null;
}

const LESSON_PASS_THRESHOLDS: Record<LessonScoredMode, LessonPassThresholds> = {
  wait: { notes: 100, rhythm: null },
  flow: { notes: 90, rhythm: 80 },
  perform: { notes: 95, rhythm: 90 },
};

/** Thresholds used by Learn's result display and scoring logic. */
export function getLessonPassThresholds(mode: LessonScoredMode): LessonPassThresholds {
  return LESSON_PASS_THRESHOLDS[mode];
}

/** Scores a completed Learn run against the lesson's note and timing criteria. */
export function scoreLessonRun(
  summary: Pick<PracticeRunSummary, "totalExpected" | "pitchAccuracyPercent" | "rhythmAccuracyPercent"> & {
    mode: LessonScoredMode;
  },
): LessonRunScore {
  const notes = summary.pitchAccuracyPercent;
  const rhythm = summary.rhythmAccuracyPercent;
  const thresholds = getLessonPassThresholds(summary.mode);

  return {
    success:
      summary.totalExpected > 0 &&
      notes >= thresholds.notes &&
      (thresholds.rhythm === null || rhythm >= thresholds.rhythm),
    notes,
    rhythm,
  };
}
