import { describe, expect, it } from "vitest";
import { buildPracticeRunSummary, type GradedNoteEvent, type NoteTimingGrade } from "./practiceScoring";
import { getLessonPassThresholds, scoreLessonRun } from "./lessonScoring";

function run(grades: NoteTimingGrade[], wrong = 0, mode: "wait" | "perform" | "flow" = "perform") {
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
  const summary = buildPracticeRunSummary(mode === "wait" ? "flow" : mode, events, wrong, []);
  return scoreLessonRun({ ...summary, mode });
}

const exact = (n: number): NoteTimingGrade[] => Array<NoteTimingGrade>(n).fill("exact");

describe("scoreLessonRun", () => {
  it("exposes the inclusive Wait, Flow, and Perform criteria for the Learn interface", () => {
    expect(getLessonPassThresholds("wait")).toEqual({ notes: 100, rhythm: null });
    expect(getLessonPassThresholds("flow")).toEqual({ notes: 90, rhythm: 80 });
    expect(getLessonPassThresholds("perform")).toEqual({ notes: 95, rhythm: 90 });
  });

  it("accepts the inclusive Flow thresholds", () => {
    expect(run([...exact(7), "early", "late", "missed"], 0, "flow"))
      .toEqual({ success: true, notes: 90, rhythm: 80 });
  });

  it("accepts the inclusive Perform thresholds", () => {
    expect(run([...exact(17), "missed"], 0, "perform"))
      .toEqual({ success: false, notes: 94, rhythm: 94 });
    expect(run([...exact(19), "missed"], 0, "perform"))
      .toEqual({ success: true, notes: 95, rhythm: 95 });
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

  it("scores Wait mode on pitch accuracy without requiring timing", () => {
    expect(run(["early", "late", "exact"], 0, "wait"))
      .toEqual({ success: true, notes: 100, rhythm: 67 });
    expect(run(["exact", "missed"], 0, "wait"))
      .toEqual({ success: false, notes: 50, rhythm: 50 });
  });
});
