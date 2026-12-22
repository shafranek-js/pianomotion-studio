import type { PlayAlongLoopRange, PlayAlongState, PlayAlongStep } from "./playAlongEngine";

type Attempt = { started: boolean; clean: boolean; skipped: boolean };

/** Tracks only complete, unskipped Play Along passes for Learn progress. */
export class LessonPassTracker {
  private range: PlayAlongLoopRange | null = null;
  private firstEligibleIndex: number | null = null;
  private lastEligibleIndex: number | null = null;
  private fullRange = true;
  private attempt: Attempt = { started: false, clean: true, skipped: false };

  configure(steps: readonly PlayAlongStep[], range: PlayAlongLoopRange | null): void {
    this.range = range ? { ...range } : null;
    const eligible = steps.filter(step => !range ||
      (step.timeSeconds >= range.startSeconds && step.timeSeconds < range.endSeconds));
    this.firstEligibleIndex = eligible[0]?.index ?? null;
    this.lastEligibleIndex = eligible[eligible.length - 1]?.index ?? null;
    this.fullRange = !range || (steps.length > 0 && eligible.length === steps.length);
    this.reset();
  }

  note(stepIndex: number, wrong: boolean): void {
    if (stepIndex === this.firstEligibleIndex && !this.attempt.started) this.attempt.started = true;
    if (wrong && this.attempt.started) this.attempt.clean = false;
  }

  markSkipped(): void {
    this.attempt.skipped = true;
  }

  stepChanged(
    previousIndex: number | null,
    nextIndex: number | null,
    state: PlayAlongState,
    allowPartialRange = false,
  ): boolean | null {
    const loopCompleted = Boolean(this.range) && previousIndex === this.lastEligibleIndex &&
      nextIndex === this.firstEligibleIndex;
    const songCompleted = !this.range && state === "completed" && nextIndex === null;
    if (!loopCompleted && !songCompleted) return null;

    const result = this.attempt.started && !this.attempt.skipped && (allowPartialRange || this.fullRange)
      ? this.attempt.clean
      : null;
    this.reset();
    return result;
  }

  reset(): void {
    this.attempt = { started: false, clean: true, skipped: false };
  }
}
