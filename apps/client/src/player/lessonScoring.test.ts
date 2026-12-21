import { describe, expect, it } from "vitest";
import { buildPracticeRunSummary, type GradedNoteEvent, type NoteTimingGrade } from "./practiceScoring";
import { scoreLessonRun } from "./lessonScoring";

function run(grades: NoteTimingGrade[], wrong = 0, mode: "perform" | "flow" = "perform") {
  const events = grades.map((grade, i): GradedNoteEvent => ({
    noteId: String(i),
    pitch: 60,
    hand: "right",
    expectedTimeSeconds: i,
    actualTimeSeconds: grade === "missed" ? null : i,
    offsetMs: grade === "missed" ? null : 0,
    grade,
    measureNumber: 1,
  }));
  return scoreLessonRun(buildPracticeRunSummary(mode, events, wrong, []));
}

const exact = (n: number): NoteTimingGrade[] => Array<NoteTimingGrade>(n).fill("exact");

describe("scoreLessonRun", () => {
  it.each(["perform", "flow"] as const)("accepts both thresholds in %s", (mode) => {
    expect(run([...exact(7), "early", "late", "missed"], 0, mode))
      .toEqual({ success: true, notes: 90, rhythm: 80 });
  });

  it("counts extra notes against pitch accuracy", () => {
    expect(run(exact(8), 1)).toEqual({ success: false, notes: 89, rhythm: 100 });
  });

  it("requires rhythm even with perfect pitch", () => {
    expect(run([...exact(5), "early", "late", "late", "late", "late"]))
      .toEqual({ success: false, notes: 100, rhythm: 75 });
  });

  it("does not pass an empty run even if the engine defaults to 100 percent", () => {
    expect(run([]).success).toBe(false);
  });
});
