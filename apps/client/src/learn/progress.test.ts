import { describe, expect, it } from "vitest";
import { attemptKey, credit, lessonDone, migrateJournal, type Journal, type Progress } from "./progress";

describe("lesson progress", () => {
  it("keeps successful passes after a mistake and caps completion", () => {
    const first = credit(undefined, 3, true);
    const second = credit(first, 3, true);
    const missed = credit(second, 3, false);
    const done = credit(missed, 3, true);
    expect([first, second, missed, done].map((x) => x.count)).toEqual([1, 2, 2, 3]);
    expect(done.method).toBe("play");
    expect(credit(done, 3, true)).toEqual(done);
    expect(credit(undefined, 3, true, true)).toEqual({ count: 3, method: "manual" });
  });

  it("keys Wait once per exercise and separates Flow and Perform by exact BPM", () => {
    expect(attemptKey("scale", "wait")).toBe(JSON.stringify(["scale", "wait"]));
    expect(attemptKey("scale", "flow", 40)).not.toEqual(attemptKey("scale", "flow", 60));
    expect(attemptKey("scale", "perform", 40)).not.toEqual(attemptKey("scale", "perform", 60));
    expect(attemptKey("scale", "flow", 40)).not.toEqual(attemptKey("scale", "perform", 40));
    expect(() => attemptKey("scale", "flow")).toThrow(TypeError);
  });

  it("marks an automatic lesson done only at highest-BPM Perform completion", () => {
    const exercise = { id: "scale", repeats: 3, variants: [{ bpm: 40 }, { bpm: 60 }] };
    const progress: Progress = { attempts: {
      [attemptKey("scale", "wait")]: { count: 3, method: "play" },
      [attemptKey("scale", "flow", 60)]: { count: 3, method: "play" },
      [attemptKey("scale", "perform", 40)]: { count: 3, method: "play" },
      [attemptKey("scale", "perform", 60)]: { count: 2 },
    } };
    expect(lessonDone(progress, exercise)).toBe(false);
    progress.attempts[attemptKey("scale", "perform", 60)] = { count: 3, method: "play" };
    expect(lessonDone(progress, exercise)).toBe(true);
    expect(lessonDone({ attempts: progress.attempts }, { ...exercise, manual: true })).toBe(false);
    expect(lessonDone({ attempts: {}, manual: { [JSON.stringify("scale")]: true } }, exercise)).toBe(true);
  });

  it("migrates the highest automatic legacy count to Wait and keeps manual marks separate", () => {
    const low = JSON.stringify(["scale", 40]);
    const high = JSON.stringify(["scale", 60]);
    const oldManual = JSON.stringify(["manual-scale", 80]);
    const legacy: Journal = {
      language: "cs",
      autoRepeat: true,
      courses: {
        '"blues"': {
          current: "scale",
          attempts: {
            [low]: { count: 2 },
            [high]: { count: 3, method: "play" },
            [oldManual]: { count: 3, method: "manual" },
          },
        },
      },
    };

    const migrated = migrateJournal(legacy);
    const progress = migrated.courses['"blues"']!;
    expect(migrated.version).toBe(3);
    expect(progress.attempts[attemptKey("scale", "wait")]).toEqual({ count: 3, method: "play" });
    expect(progress.manual).toEqual({ [JSON.stringify("manual-scale")]: true });
    expect(progress.attempts[low]).toEqual({ count: 2 });
    expect(progress.attempts[high]).toEqual({ count: 3, method: "play" });
    expect(progress.attempts[oldManual]).toEqual({ count: 3, method: "manual" });
    expect(progress.attempts[attemptKey("manual-scale", "wait")]).toBeUndefined();
    expect(migrated.language).toBe("cs");
    expect(migrated.autoRepeat).toBe(true);
  });

  it("is idempotent and preserves already migrated Wait progress", () => {
    const old = JSON.stringify(["scale", 40]);
    const migrated = migrateJournal({
      courses: { course: { attempts: { [old]: { count: 2 }, [attemptKey("scale", "wait")]: { count: 3 } } } },
    });
    expect(migrateJournal(migrated)).toEqual(migrated);
    expect(migrated.courses.course!.attempts[attemptKey("scale", "wait")]).toEqual({ count: 3 });
  });
});
