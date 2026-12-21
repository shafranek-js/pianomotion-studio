import { describe, expect, it } from "vitest";
import type { PlayAlongStep } from "./playAlongEngine";
import { LessonPassTracker } from "./lessonPassTracker";

const steps = (times: number[]) => times.map((timeSeconds, index) => ({
  index,
  timeSeconds,
} as PlayAlongStep));

describe("LessonPassTracker", () => {
  it("keeps an extra first-step note as a failed completed pass", () => {
    const tracker = new LessonPassTracker();
    tracker.configure(steps([0, 1, 2]), null);

    tracker.note(0, true); // extra note on the first target
    tracker.note(0, false); // the expected chord still gets completed
    tracker.note(1, false);
    tracker.note(2, false);

    expect(tracker.stepChanged(2, null, "completed")).toBe(false);
  });

  it("credits only a clean full-range loop pass", () => {
    const tracker = new LessonPassTracker();
    tracker.configure(steps([0, 1, 2]), { startSeconds: 0, endSeconds: 3 });
    tracker.note(0, false);
    tracker.note(1, false);
    tracker.note(2, false);

    expect(tracker.stepChanged(2, 0, "waiting")).toBe(true);
  });

  it("does not credit a narrowed loop range", () => {
    const tracker = new LessonPassTracker();
    tracker.configure(steps([0, 1, 2]), { startSeconds: 1, endSeconds: 2 });
    tracker.note(1, false);

    expect(tracker.stepChanged(1, 1, "waiting")).toBeNull();
  });

  it("does not credit a pass that contains a manual seek", () => {
    const tracker = new LessonPassTracker();
    tracker.configure(steps([0, 1, 2]), { startSeconds: 0, endSeconds: 3 });
    tracker.note(0, false);
    tracker.markSkipped();
    tracker.note(1, false);
    tracker.note(2, false);

    expect(tracker.stepChanged(2, 0, "waiting")).toBeNull();
  });
});
