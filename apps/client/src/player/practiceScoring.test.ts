import { describe, expect, it } from "vitest";
import {
  advanceTempoRamp,
  buildPracticeRunSummary,
  buildWeakMeasureQueue,
  computeMeasureHeatmap,
  computeTimingWindowsMs,
  createInitialTempoRampState,
  DEFAULT_TEMPO_RAMP_CONFIG,
  gradeTimingOffsetMs,
  resolveMeasureNumberForTime,
  type GradedNoteEvent,
  type MeasureSpan,
  type TempoRampConfig,
} from "./practiceScoring";

const MEASURES: MeasureSpan[] = [
  { measureNumber: 1, startSeconds: 0, endSeconds: 2 },
  { measureNumber: 2, startSeconds: 2, endSeconds: 4 },
  { measureNumber: 3, startSeconds: 4, endSeconds: 6 },
  { measureNumber: 4, startSeconds: 6, endSeconds: 8 },
  { measureNumber: 5, startSeconds: 8, endSeconds: 10 },
  { measureNumber: 6, startSeconds: 10, endSeconds: 12 },
];

function makeGraded(
  noteId: string,
  measureNumber: number,
  grade: GradedNoteEvent["grade"],
  offsetMs: number | null = 0,
): GradedNoteEvent {
  return {
    noteId,
    pitch: 60,
    hand: "right",
    expectedTimeSeconds: (measureNumber - 1) * 2,
    actualTimeSeconds: grade === "missed" ? null : (measureNumber - 1) * 2 + (offsetMs ?? 0) / 1000,
    offsetMs: grade === "missed" ? null : offsetMs,
    grade,
    measureNumber,
  };
}

describe("practiceScoring", () => {
  describe("computeTimingWindowsMs & gradeTimingOffsetMs", () => {
    it("computes clamped timing windows scaled by BPM and speed", () => {
      // 120 BPM @ 1.0x -> beatMs = 500 -> exact = 80, tolerance = 225
      expect(computeTimingWindowsMs(120, 1.0)).toEqual({
        exactWindowMs: 80,
        toleranceWindowMs: 225,
      });

      // Very slow (40 BPM @ 0.5x -> effective 20 BPM -> beatMs = 3000) clamps to upper bounds [120, 340]
      expect(computeTimingWindowsMs(40, 0.5)).toEqual({
        exactWindowMs: 120,
        toleranceWindowMs: 340,
      });

      // Very fast (240 BPM @ 1.5x -> beatMs = 166.7) clamps to lower bounds [65, 180]
      expect(computeTimingWindowsMs(240, 1.5)).toEqual({
        exactWindowMs: 65,
        toleranceWindowMs: 180,
      });
    });

    it("grades offsets accurately at exact, early, late, and out-of-window boundaries", () => {
      const exact = 80;
      const tol = 225;

      expect(gradeTimingOffsetMs(0, exact, tol)).toBe("exact");
      expect(gradeTimingOffsetMs(-80, exact, tol)).toBe("exact");
      expect(gradeTimingOffsetMs(80, exact, tol)).toBe("exact");

      expect(gradeTimingOffsetMs(-81, exact, tol)).toBe("early");
      expect(gradeTimingOffsetMs(-225, exact, tol)).toBe("early");
      expect(gradeTimingOffsetMs(-226, exact, tol)).toBeNull();

      expect(gradeTimingOffsetMs(81, exact, tol)).toBe("late");
      expect(gradeTimingOffsetMs(225, exact, tol)).toBe("late");
      expect(gradeTimingOffsetMs(226, exact, tol)).toBeNull();

      expect(gradeTimingOffsetMs(Number.NaN, exact, tol)).toBeNull();
    });
  });

  describe("resolveMeasureNumberForTime", () => {
    it("resolves exact measure spans and handles boundary / empty inputs", () => {
      expect(resolveMeasureNumberForTime(MEASURES, 0)).toBe(1);
      expect(resolveMeasureNumberForTime(MEASURES, 1.999)).toBe(1);
      expect(resolveMeasureNumberForTime(MEASURES, 2.0)).toBe(2);
      expect(resolveMeasureNumberForTime(MEASURES, 11.5)).toBe(6);
      expect(resolveMeasureNumberForTime(MEASURES, -0.5)).toBe(1);
      expect(resolveMeasureNumberForTime(MEASURES, 15.0)).toBe(6);
      expect(resolveMeasureNumberForTime([], 5.0)).toBe(1);
    });
  });

  describe("computeMeasureHeatmap", () => {
    it("classifies good, warn, weak, and unplayed measures including wrong/wait error penalties", () => {
      const graded: GradedNoteEvent[] = [
        // Measure 1: 2 exact -> 100% -> good
        makeGraded("n1", 1, "exact", 10),
        makeGraded("n2", 1, "exact", -5),
        // Measure 2: 1 exact + 1 early -> (1 + 0.7)/2 = 85% -> good
        makeGraded("n3", 2, "exact", 0),
        makeGraded("n4", 2, "early", -100),
        // Measure 3: 2 early/late -> (1.4)/2 = 70% -> warn
        makeGraded("n5", 3, "early", -120),
        makeGraded("n6", 3, "late", 130),
        // Measure 4: 1 exact + 1 missed -> 50% -> weak
        makeGraded("n7", 4, "exact", 0),
        makeGraded("n8", 4, "missed", null),
        // Measure 5: 2 exact + 1 wrong note -> 2 / 3 = 67% -> warn
        makeGraded("n9", 5, "exact", 0),
        makeGraded("n10", 5, "exact", 0),
        makeGraded("w1", 5, "wrong", 0),
        // Measure 6: unplayed unless waitErrorsByMeasure has errors
      ];

      const waitErrors = new Map<number, number>([[6, 2]]);
      const stats = computeMeasureHeatmap(MEASURES, graded, waitErrors);

      expect(stats[0]).toMatchObject({ measureNumber: 1, accuracyPercent: 100, status: "good", totalNotes: 2 });
      expect(stats[1]).toMatchObject({ measureNumber: 2, accuracyPercent: 85, status: "good", totalNotes: 2 });
      expect(stats[2]).toMatchObject({ measureNumber: 3, accuracyPercent: 70, status: "warn", earlyLateCount: 2 });
      expect(stats[3]).toMatchObject({ measureNumber: 4, accuracyPercent: 50, status: "weak", missedCount: 1 });
      expect(stats[4]).toMatchObject({ measureNumber: 5, accuracyPercent: 67, status: "warn", wrongCount: 1 });
      expect(stats[5]).toMatchObject({ measureNumber: 6, accuracyPercent: 0, status: "weak", wrongCount: 2 });

      // Without waitErrors, Measure 6 is unplayed with 100%
      const statsWithoutWait = computeMeasureHeatmap(MEASURES, graded);
      expect(statsWithoutWait[5]).toMatchObject({ measureNumber: 6, accuracyPercent: 100, status: "unplayed" });
    });
  });

  describe("buildPracticeRunSummary", () => {
    it("computes pitch/rhythm accuracy, signed meanOffsetMs, and weakMeasures order", () => {
      const graded: GradedNoteEvent[] = [
        makeGraded("n1", 1, "exact", -20),
        makeGraded("n2", 2, "early", -100),
        makeGraded("n3", 3, "late", 150),
        makeGraded("n4", 4, "missed", null),
      ];
      const measureStats = computeMeasureHeatmap(MEASURES.slice(0, 4), graded);
      const summary = buildPracticeRunSummary("flow", graded, 1, measureStats, 1700000000000);

      expect(summary.mode).toBe("flow");
      expect(summary.totalExpected).toBe(4);
      expect(summary.hitCount).toBe(3);
      expect(summary.exactCount).toBe(1);
      expect(summary.earlyCount).toBe(1);
      expect(summary.lateCount).toBe(1);
      expect(summary.missedCount).toBe(1);
      expect(summary.wrongCount).toBe(1);
      // pitchAccuracy = 3 / (4 + 1) = 60%
      expect(summary.pitchAccuracyPercent).toBe(60);
      // rhythmAccuracy = (1 + 2 * 0.5) / 4 = 50%
      expect(summary.rhythmAccuracyPercent).toBe(50);
      // meanOffsetMs = (-20 - 100 + 150) / 3 = +10
      expect(summary.meanOffsetMs).toBe(10);
      // weak/warn measures sorted by accuracy asc then measureNumber asc:
      // M4 (0%, weak), M2 (70%, warn), M3 (70%, warn)
      expect(summary.weakMeasures).toEqual([4, 2, 3]);
      expect(summary.completedAt).toBe(1700000000000);
    });

    it("handles empty runs safely with 100% accuracies and 0 mean offset", () => {
      const summary = buildPracticeRunSummary("perform", [], 0, [], 12345);
      expect(summary).toEqual({
        mode: "perform",
        totalExpected: 0,
        hitCount: 0,
        exactCount: 0,
        earlyCount: 0,
        lateCount: 0,
        missedCount: 0,
        wrongCount: 0,
        pitchAccuracyPercent: 100,
        rhythmAccuracyPercent: 100,
        meanOffsetMs: 0,
        weakMeasures: [],
        completedAt: 12345,
      });
    });
  });

  describe("Tempo ramp progression", () => {
    it("keeps a tempo already above the ramp target", () => {
      const config = { ...DEFAULT_TEMPO_RAMP_CONFIG, enabled: true, startSpeed: 1.25 };
      let state = createInitialTempoRampState(config, 1.25);

      for (let pass = 0; pass < config.requiredCleanPasses; pass += 1) {
        const result = advanceTempoRamp(state, config, true);
        expect(result.speedChanged).toBe(false);
        expect(result.nextState.currentSpeed).toBe(1.25);
        state = result.nextState;
      }
    });

    it("does nothing when disabled", () => {
      const initial = createInitialTempoRampState(DEFAULT_TEMPO_RAMP_CONFIG, 0.8);
      expect(initial.active).toBe(false);
      expect(initial.currentSpeed).toBe(0.8);

      const { nextState, speedChanged } = advanceTempoRamp(initial, DEFAULT_TEMPO_RAMP_CONFIG, true);
      expect(speedChanged).toBe(false);
      expect(nextState).toBe(initial);
    });

    it("advances speed after requiredCleanPasses, resets streak on dirty pass, and caps at targetSpeed", () => {
      const config: TempoRampConfig = {
        enabled: true,
        startSpeed: 0.9,
        targetSpeed: 1.0,
        stepSpeed: 0.06,
        requiredCleanPasses: 2,
      };

      let state = createInitialTempoRampState(config, 1.0);
      expect(state).toMatchObject({
        active: true,
        currentSpeed: 0.9,
        targetSpeed: 1.0,
        cleanStreak: 0,
        reachedTarget: false,
      });

      // Clean pass 1 -> streak = 1, speed unchanged
      let res = advanceTempoRamp(state, config, true);
      expect(res.speedChanged).toBe(false);
      expect(res.nextState.cleanStreak).toBe(1);
      expect(res.nextState.lastPassClean).toBe(true);
      state = res.nextState;

      // Dirty pass -> resets streak to 0
      res = advanceTempoRamp(state, config, false);
      expect(res.speedChanged).toBe(false);
      expect(res.nextState.cleanStreak).toBe(0);
      expect(res.nextState.lastPassClean).toBe(false);
      state = res.nextState;

      // Two clean passes in a row -> ramps 0.9 -> 0.96
      state = advanceTempoRamp(state, config, true).nextState;
      res = advanceTempoRamp(state, config, true);
      expect(res.speedChanged).toBe(true);
      expect(res.nextState.currentSpeed).toBe(0.96);
      expect(res.nextState.cleanStreak).toBe(0);
      expect(res.nextState.reachedTarget).toBe(false);
      state = res.nextState;

      // Two more clean passes -> caps at targetSpeed 1.0
      state = advanceTempoRamp(state, config, true).nextState;
      res = advanceTempoRamp(state, config, true);
      expect(res.speedChanged).toBe(true);
      expect(res.nextState.currentSpeed).toBe(1.0);
      expect(res.nextState.reachedTarget).toBe(true);
      state = res.nextState;

      // Additional clean passes at target -> speedChanged is false
      state = advanceTempoRamp(state, config, true).nextState;
      res = advanceTempoRamp(state, config, true);
      expect(res.speedChanged).toBe(false);
      expect(res.nextState.currentSpeed).toBe(1.0);
      expect(res.nextState.reachedTarget).toBe(true);
    });
  });

  describe("buildWeakMeasureQueue", () => {
    it("merges near-contiguous weak/warn measures and sorts lowest accuracy first", () => {
      const graded: GradedNoteEvent[] = [
        // M1: good (100%)
        makeGraded("m1", 1, "exact", 0),
        // M2: warn (70%)
        makeGraded("m2", 2, "early", -100),
        // M3: good (100%) - gap of 1 measure between M2 and M4
        makeGraded("m3", 3, "exact", 0),
        // M4: weak (50%)
        makeGraded("m4a", 4, "exact", 0),
        makeGraded("m4b", 4, "missed", null),
        // M5: good (100%)
        makeGraded("m5", 5, "exact", 0),
        // M6: weak (0%) - separated from M4 by gap of 1? Wait: 6 - 4 = 2 <= 1+1! Let's add M7 as separate span!
      ];
      const extendedMeasures: MeasureSpan[] = [
        ...MEASURES,
        { measureNumber: 7, startSeconds: 12, endSeconds: 14 },
        { measureNumber: 8, startSeconds: 14, endSeconds: 16 },
      ];
      graded.push(makeGraded("m8", 8, "missed", null)); // M8: 0% weak (gap from M4 is 4 > 2)

      const stats = computeMeasureHeatmap(extendedMeasures, graded);

      // Default maxGapToMerge = 1 merges M2 & M4 into [2..4] (avg (70+50)/2 = 60%), keeps M8 [8..8] (0%) separate
      const queue = buildWeakMeasureQueue(stats, 1);
      expect(queue).toEqual([
        { startMeasure: 8, endMeasure: 8, startSeconds: 14, endSeconds: 16, accuracyPercent: 0 },
        { startMeasure: 2, endMeasure: 4, startSeconds: 2, endSeconds: 8, accuracyPercent: 60 },
      ]);

      // With maxGapToMerge = 0, M2 and M4 do NOT merge
      const strictQueue = buildWeakMeasureQueue(stats, 0);
      expect(strictQueue).toEqual([
        { startMeasure: 8, endMeasure: 8, startSeconds: 14, endSeconds: 16, accuracyPercent: 0 },
        { startMeasure: 4, endMeasure: 4, startSeconds: 6, endSeconds: 8, accuracyPercent: 50 },
        { startMeasure: 2, endMeasure: 2, startSeconds: 2, endSeconds: 4, accuracyPercent: 70 },
      ]);
    });
  });
});
