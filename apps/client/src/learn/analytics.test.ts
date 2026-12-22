import { describe, expect, it } from "vitest";
import {
  computeDailyPractice,
  computeRecentSummary,
  computeStreakDays,
  computeWeakExercises,
} from "./analytics";
import {
  appendHistoryEntry,
  MAX_HISTORY_ENTRIES,
  migrateJournal,
  type Journal,
  type PracticeHistoryEntry,
} from "./progress";
import type { Course } from "./types";

const SAMPLE_COURSE: Course = {
  id: "blues-test",
  version: "1.0.0",
  title: { en: "Blues Test" },
  guide: {},
  backing: [],
  modules: [
    {
      id: "m1",
      title: { en: "Module 1" },
      exercises: [
        { id: "ex-a", title: { en: "Scale A" }, instructions: {}, variants: [{ bpm: 60, midi: "a.mid" }], repeats: 3 },
        { id: "ex-b", title: { en: "Riff B" }, instructions: {}, variants: [{ bpm: 60, midi: "b.mid" }], repeats: 3 },
      ],
    },
  ],
};

function dayTimestamp(daysAgo: number, nowMs: number): number {
  return nowMs - daysAgo * 86_400_000;
}

describe("Learn practice history & analytics", () => {
  it("migrates v2 journals cleanly to v3 and caps history at MAX_HISTORY_ENTRIES", () => {
    const v2: Journal = { version: 2, courses: { '"blues"': { attempts: {} } } };
    const migrated = migrateJournal(v2);
    expect(migrated.version).toBe(3);
    expect(migrated.courses).toEqual(v2.courses);

    let j: Journal = { version: 3, courses: {} };
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 25; i += 1) {
      j = appendHistoryEntry(j, {
        at: 1_700_000_000_000 + i * 1000,
        courseId: "blues-test",
        exerciseId: "ex-a",
        mode: "flow",
        bpm: 60,
        success: true,
        notesPercent: 95,
        rhythmPercent: 88,
      });
    }
    expect(j.history).toHaveLength(MAX_HISTORY_ENTRIES);
  });

  it("computes consecutive streaks, 14-day buckets, 7-day summary, and weak exercises", () => {
    const nowMs = new Date(2026, 11, 22, 14, 0, 0).getTime();
    const history: PracticeHistoryEntry[] = [
      { at: dayTimestamp(2, nowMs), courseId: "blues-test", exerciseId: "ex-a", mode: "flow", bpm: 60, success: true, notesPercent: 96, rhythmPercent: 90 },
      { at: dayTimestamp(1, nowMs), courseId: "blues-test", exerciseId: "ex-b", mode: "flow", bpm: 60, success: false, notesPercent: 72, rhythmPercent: 64 },
      { at: dayTimestamp(0, nowMs), courseId: "blues-test", exerciseId: "ex-b", mode: "flow", bpm: 60, success: false, notesPercent: 80, rhythmPercent: 70 },
      { at: dayTimestamp(0, nowMs) + 60_000, courseId: "blues-test", exerciseId: "ex-a", mode: "perform", bpm: 60, success: true, notesPercent: 98, rhythmPercent: 92 },
    ];

    expect(computeStreakDays(history, nowMs)).toBe(3);

    const daily = computeDailyPractice(history, 14, nowMs);
    expect(daily).toHaveLength(14);
    expect(daily[13]?.passes).toBe(2);
    expect(daily[13]?.passed).toBe(1);

    const summary = computeRecentSummary(history, 7, nowMs);
    expect(summary.totalPasses).toBe(4);
    expect(summary.passedCount).toBe(2);
    expect(summary.passRatePercent).toBe(50);
    expect(summary.avgRhythmPercent).toBe(79);

    const weak = computeWeakExercises(history, SAMPLE_COURSE, { attempts: {} });
    expect(weak[0]?.exercise.id).toBe("ex-b");
    expect(weak[0]?.passRatePercent).toBe(0);
  });
});
