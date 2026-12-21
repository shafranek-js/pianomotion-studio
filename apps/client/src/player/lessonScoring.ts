import type { PracticeRunSummary } from "./practiceScoring";

export interface LessonRunScore {
  success: boolean;
  notes: number;
  rhythm: number;
}

const MINIMUM_NOTES_PERCENT = 90;
const MINIMUM_RHYTHM_PERCENT = 80;

/** Scores a completed Learn run against the lesson's note and timing criteria. */
export function scoreLessonRun(summary: PracticeRunSummary): LessonRunScore {
  const notes = summary.pitchAccuracyPercent;
  const rhythm = summary.rhythmAccuracyPercent;

  return {
    success:
      summary.totalExpected > 0 &&
      notes >= MINIMUM_NOTES_PERCENT &&
      rhythm >= MINIMUM_RHYTHM_PERCENT,
    notes,
    rhythm,
  };
}
