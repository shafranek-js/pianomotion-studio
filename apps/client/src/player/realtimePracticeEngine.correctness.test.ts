import type { Note } from "@handthesia/contracts";
import { describe, expect, it, vi } from "vitest";
import { TempoTimeline } from "../notation/tempoTimeline";
import type { MeasureSpan } from "./practiceScoring";
import { RealtimePracticeEngine, type RealtimePracticeLoopPassResult } from "./realtimePracticeEngine";

function createNote(id: string, pitch: number, start: number, end: number): Note {
  return {
    noteId: id,
    trackId: "track-0",
    pitch,
    velocity: 80,
    startSeconds: start,
    endSeconds: end,
    hand: "right",
    finger: 1,
    glissando: false,
  };
}

const MEASURES: MeasureSpan[] = [
  { measureNumber: 1, startSeconds: 0, endSeconds: 2 },
  { measureNumber: 2, startSeconds: 2, endSeconds: 4 },
];

describe("RealtimePracticeEngine timing correctness", () => {
  it("grades from the injected event clock between animation ticks", () => {
    let clockMs = 0;
    const graded: Array<{ actualTimeSeconds: number | null; grade: string }> = [];
    const engine = new RealtimePracticeEngine({
      notes: [createNote("n1", 60, 0.1, 0.5)],
      measures: MEASURES,
      mode: "perform",
      countInEnabled: false,
      now: () => clockMs,
      onNoteGraded: (event) => graded.push(event),
    });

    engine.start();
    clockMs = 100;
    engine.noteOn(60);

    expect(graded).toHaveLength(1);
    expect(graded[0]).toMatchObject({ actualTimeSeconds: 0.1, grade: "exact" });
    engine.noteOff(60);
    engine.dispose();
  });

  it("ignores repeated noteOn until noteOff", () => {
    const clockMs = 0;
    const play = vi.fn();
    const wrong = vi.fn();
    const engine = new RealtimePracticeEngine({
      notes: [createNote("n1", 60, 1, 1.5)],
      measures: MEASURES,
      mode: "perform",
      countInEnabled: false,
      now: () => clockMs,
      onPlayNote: play,
      onWrongNote: wrong,
    });

    engine.start();
    engine.noteOn(61);
    engine.noteOn(61);
    expect(play).toHaveBeenCalledTimes(1);
    expect(wrong).toHaveBeenCalledTimes(1);
    expect(engine.getWrongCount()).toBe(1);

    engine.noteOff(61);
    engine.noteOn(61);
    expect(play).toHaveBeenCalledTimes(2);
    expect(wrong).toHaveBeenCalledTimes(2);
    expect(engine.getWrongCount()).toBe(2);
    engine.dispose();
  });

  it("does not grant a clean pass to an empty loop or a pass interrupted by seeking", () => {
    let clockMs = 0;
    const passes: RealtimePracticeLoopPassResult[] = [];
    const emptyLoop = new RealtimePracticeEngine({
      notes: [createNote("outside", 60, 2, 2.5)],
      measures: MEASURES,
      mode: "flow",
      countInEnabled: false,
      loopRange: { startSeconds: 0, endSeconds: 1 },
      now: () => clockMs,
      onLoopPassComplete: (pass) => passes.push(pass),
    });

    emptyLoop.start();
    clockMs = 1000;
    emptyLoop.tick(clockMs);
    expect(passes[0]).toMatchObject({ clean: false, gradedInPass: [], wrongInPass: 0 });
    emptyLoop.dispose();

    clockMs = 0;
    passes.length = 0;
    const engine = new RealtimePracticeEngine({
      notes: [createNote("n1", 60, 0.5, 0.8), createNote("n2", 64, 1.5, 1.8)],
      measures: MEASURES,
      mode: "flow",
      countInEnabled: false,
      loopRange: { startSeconds: 0, endSeconds: 2 },
      now: () => clockMs,
      onLoopPassComplete: (pass) => passes.push(pass),
    });

    engine.start();
    clockMs = 500;
    engine.tick(clockMs);
    engine.noteOn(60);
    engine.noteOff(60);
    engine.seek(1);

    clockMs = 1000;
    engine.tick(clockMs);
    engine.noteOn(64);
    engine.noteOff(64);
    clockMs = 1500;
    engine.tick(clockMs);
    expect(passes[0]).toMatchObject({ clean: false, wrongInPass: 0 });
    expect(passes[0]?.gradedInPass.map((event) => event.noteId)).toEqual(["n1", "n2"]);

    engine.seek(0);
    clockMs = 2000;
    engine.tick(clockMs);
    engine.noteOn(60);
    engine.noteOff(60);
    clockMs = 3000;
    engine.tick(clockMs);
    engine.noteOn(64);
    engine.noteOff(64);
    clockMs = 3500;
    engine.tick(clockMs);
    expect(passes[1]).toMatchObject({ clean: true, wrongInPass: 0 });
    engine.dispose();
  });

  it("keeps grade and wrong-note counts in sync when a seek prunes the later region", () => {
    let clockMs = 0;
    const resetSnapshots: Array<{
      gradeIds: string[];
      wrongByMeasure: Array<[number, number]>;
    }> = [];
    const engine = new RealtimePracticeEngine({
      notes: [createNote("n1", 60, 0.5, 0.8), createNote("n2", 64, 1.5, 1.8)],
      measures: MEASURES,
      mode: "perform",
      countInEnabled: false,
      now: () => clockMs,
      onGradesReset: (grades, wrongByMeasure) => resetSnapshots.push({
        gradeIds: Array.from(grades.keys()),
        wrongByMeasure: Array.from(wrongByMeasure.entries()),
      }),
    });

    engine.start();
    clockMs = 500;
    engine.tick(clockMs);
    engine.noteOn(60);
    engine.noteOff(60);
    clockMs = 800;
    engine.tick(clockMs);
    engine.noteOn(61);
    engine.noteOff(61);
    clockMs = 1500;
    engine.tick(clockMs);
    engine.noteOn(64);
    engine.noteOff(64);
    clockMs = 1750;
    engine.tick(clockMs);
    engine.noteOn(61);
    engine.noteOff(61);

    engine.seek(1);

    expect(Array.from(engine.getGradedNotes().keys())).toEqual(["n1"]);
    expect(engine.getWrongCount()).toBe(1);
    expect(resetSnapshots).toEqual([{
      gradeIds: ["n1"],
      wrongByMeasure: [[1, 1]],
    }]);
    engine.dispose();
  });

  it("clears loop-window results on wrap and grades a boundary attack in the new pass", () => {
    let clockMs = 0;
    const passes: RealtimePracticeLoopPassResult[] = [];
    const resetSnapshots: Array<{
      gradeIds: string[];
      wrongByMeasure: Array<[number, number]>;
    }> = [];
    const engine = new RealtimePracticeEngine({
      notes: [createNote("at-start", 60, 0.12, 0.3), createNote("at-end", 64, 0.95, 0.99)],
      measures: MEASURES,
      mode: "flow",
      countInEnabled: false,
      loopRange: { startSeconds: 0, endSeconds: 1 },
      now: () => clockMs,
      onLoopPassComplete: (pass) => passes.push(pass),
      onGradesReset: (grades, wrongByMeasure) => resetSnapshots.push({
        gradeIds: Array.from(grades.keys()),
        wrongByMeasure: Array.from(wrongByMeasure.entries()),
      }),
    });

    engine.start();
    clockMs = 500;
    engine.tick(clockMs);
    engine.noteOn(61);
    engine.noteOff(61);

    // The animation tick has not run at B. The event clock must wrap first,
    // then this attack is early for the note at the next A boundary.
    clockMs = 1000;
    engine.noteOn(60);

    expect(passes[0]).toMatchObject({ clean: false, wrongInPass: 1 });
    expect(passes[0]?.gradedInPass.map((event) => [event.noteId, event.grade])).toEqual([
      ["at-start", "missed"],
      ["at-end", "missed"],
    ]);
    expect(resetSnapshots).toEqual([{ gradeIds: [], wrongByMeasure: [] }]);
    expect(engine.getGradedNotes().get("at-start")?.grade).toBe("early");
    expect(engine.getWrongCount()).toBe(0);
    engine.noteOff(60);
    engine.dispose();
  });

  it("returns a completed run to idle when the user seeks to resume from a chosen time", () => {
    let clockMs = 0;
    const engine = new RealtimePracticeEngine({
      notes: [createNote("n1", 60, 0, 0.5)],
      measures: MEASURES,
      mode: "perform",
      countInEnabled: false,
      now: () => clockMs,
    });

    engine.start();
    clockMs = 900;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("completed");

    engine.seek(0.25);
    expect(engine.getState()).toBe("idle");
    expect(engine.getCurrentTime()).toBe(0.25);

    engine.start(engine.getCurrentTime());
    expect(engine.getState()).toBe("playing");
    expect(engine.getCurrentTime()).toBe(0.25);
    engine.dispose();
  });

  it("uses tempo changes and actual measure spans for metronome beat accents", () => {
    let clockMs = 0;
    const beats: Array<[boolean, number]> = [];
    const timeline = TempoTimeline.fromTempoMap([
      { timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 },
      { timeSeconds: 1, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 1 },
    ]);
    const engine = new RealtimePracticeEngine({
      notes: [createNote("n1", 60, 0, 3)],
      measures: MEASURES,
      mode: "flow",
      countInEnabled: false,
      bpm: 120,
      tempoTimeline: timeline,
      now: () => clockMs,
      onMetronomeBeat: (accent, beatIndex) => beats.push([accent, beatIndex]),
    });

    engine.start();
    clockMs = 500;
    engine.tick(clockMs);
    clockMs = 1000;
    engine.tick(clockMs);
    clockMs = 2000;
    engine.tick(clockMs);

    expect(beats).toEqual([[true, 0], [false, 1], [false, 2], [true, 0]]);
    engine.dispose();
  });
});
