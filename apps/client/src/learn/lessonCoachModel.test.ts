import { describe, expect, it } from "vitest";
import {
  beginCoachStep,
  buildGuidedSteps,
  coachPass,
  completeCoachStep,
  createLessonCoachState,
  firstIncompleteStep,
  normalizeLessonCoachState,
  setAdaptiveTempo,
  shiftAdaptiveTempo,
  tempoBounds,
} from "./lessonCoachModel";

describe("guided lesson route", () => {
  it("keeps split-hand drills for two-hand exercises and keeps manual step advancement", () => {
    expect(buildGuidedSteps("right").map(({ id }) => id)).toEqual([
      "listen", "wait", "flow", "perform",
    ]);
    const steps = buildGuidedSteps("both");
    expect(steps.map(({ id }) => id)).toEqual([
      "listen", "right", "left", "wait", "flow", "perform",
    ]);
    let state = createLessonCoachState(80);
    state = beginCoachStep(state, steps, "listen")!;
    state = completeCoachStep(state, "listen");
    expect(firstIncompleteStep(state, steps)?.id).toBe("right");
    expect(state.activeStep).toBeUndefined();
  });

  it("keeps one-hand practice steps in Wait mode", () => {
    const steps = buildGuidedSteps("both");
    expect(steps.find(({ id }) => id === "right")).toMatchObject({
      mode: "wait", hand: "right",
    });
    expect(steps.find(({ id }) => id === "left")).toMatchObject({
      mode: "wait", hand: "left",
    });
  });
});

describe("adaptive tempo model", () => {
  const steps = buildGuidedSteps("both");
  const flow = (state: ReturnType<typeof createLessonCoachState>) =>
    beginCoachStep(state, steps, "flow")!;

  it("raises by five after three clean passes and stops after three at goal", () => {
    let state = setAdaptiveTempo(createLessonCoachState(80), 80, {
      enabled: true, startBpm: 60, goalBpm: 65,
    });
    state = flow(state);
    let result = coachPass(state, steps, 80, true, "flow");
    expect(result.result).toEqual({ repeat: true, bpm: 60 });
    result = coachPass(result.state, steps, 80, true, "flow");
    expect(result.state.adaptive.successStreak).toBe(2);
    result = coachPass(result.state, steps, 80, true, "flow");
    expect(result.result).toEqual({ repeat: true, bpm: 65 });
    expect(result.state.activeStep).toBe("flow");
    state = result.state;
    for (let n = 0; n < 2; n++) {
      result = coachPass(state, steps, 80, true, "flow");
      expect(result.result?.repeat).toBe(true);
      state = result.state;
    }
    result = coachPass(state, steps, 80, true, "flow");
    expect(result.result).toEqual({ repeat: false, bpm: 65 });
    expect(result.state.completed).not.toContain("flow");
  });

  it("holds on one error and reduces by five on two consecutive errors", () => {
    const state = flow(setAdaptiveTempo(createLessonCoachState(100), 100, {
      enabled: true, startBpm: 70, goalBpm: 90,
    }));
    let result = coachPass(state, steps, 100, false, "flow");
    expect(result.result?.bpm).toBe(70);
    expect(result.state.adaptive.errorStreak).toBe(1);
    result = coachPass(result.state, steps, 100, false, "flow");
    expect(result.result?.bpm).toBe(65);
    expect(result.state.adaptive.errorStreak).toBe(0);
  });

  it("preserves successful passes after one error at the same tempo", () => {
    let state = flow(setAdaptiveTempo(createLessonCoachState(100), 100, {
      enabled: true, startBpm: 70, goalBpm: 90,
    }));
    state = coachPass(state, steps, 100, true, "flow").state;
    state = coachPass(state, steps, 100, true, "flow").state;
    state = coachPass(state, steps, 100, false, "flow").state;
    expect(state.adaptive.successStreak).toBe(2);
    const result = coachPass(state, steps, 100, true, "flow");
    expect(result.result?.bpm).toBe(75);
  });

  it("bounds tempo to a quarter through twice the source tempo", () => {
    expect(tempoBounds(80)).toEqual({ min: 20, max: 160 });
    let state = flow(setAdaptiveTempo(createLessonCoachState(80), 80, {
      enabled: true, startBpm: 20, goalBpm: 160,
    }));
    expect(shiftAdaptiveTempo(state, 80, -1)).toBeUndefined();
    for (let n = 0; n < 30; n++) {
      const result = coachPass(state, steps, 80, false, "flow");
      state = result.state;
    }
    expect(state.adaptive.currentBpm).toBe(20);
  });

  it("returns null outside a coached run, and leaves scored progress to the journal", () => {
    let state = createLessonCoachState(80);
    expect(coachPass(state, steps, 80, true, "perform").result).toBeNull();
    state = beginCoachStep(state, steps, "perform")!;
    const result = coachPass(state, steps, 80, true, "perform");
    expect(result.result).toEqual({ repeat: false, bpm: 80 });
    state = setAdaptiveTempo(createLessonCoachState(80), 80, {
      enabled: true, startBpm: 85, goalBpm: 90,
    });
    state = beginCoachStep(state, steps, "perform")!;
    expect(coachPass(state, steps, 80, true, "perform").result?.repeat).toBe(true);
  });

  it("repeats a guided Wait step until the journal reaches the target", () => {
    const state = beginCoachStep(createLessonCoachState(80), steps, "wait")!;
    expect(coachPass(state, steps, 80, true, "wait", false).result?.repeat).toBe(true);
    expect(coachPass(state, steps, 80, true, "wait", true).state.activeStep).toBeUndefined();
    expect(normalizeLessonCoachState({ ...state, completed: ["listen", "wait", "flow"] }, 80).completed).toEqual(["listen"]);
  });

  it("does not promote Perform using successes from Flow", () => {
    let state = setAdaptiveTempo(createLessonCoachState(80), 80, {
      enabled: true, startBpm: 40, goalBpm: 60,
    });
    state = beginCoachStep(state, steps, "flow")!;
    for (let i = 0; i < 2; i++) state = coachPass(state, steps, 80, true, "flow").state;
    state = beginCoachStep(state, steps, "perform")!;
    expect(coachPass(state, steps, 80, true, "perform").result?.bpm).toBe(40);
  });

  it("allows explicit BPM shifts only during adaptive Flow or Perform", () => {
    let state = createLessonCoachState(80);
    expect(shiftAdaptiveTempo(state, 80, 1)).toBeUndefined();
    state = setAdaptiveTempo(state, 80, { enabled: true, startBpm: 80, goalBpm: 100 });
    state = beginCoachStep(state, steps, "flow")!;
    expect(shiftAdaptiveTempo(state, 80, 1)?.adaptive.currentBpm).toBe(85);
    expect(shiftAdaptiveTempo(state, 80, 0)).toBeUndefined();
  });

  it("restores progress while dropping an interrupted active stage", () => {
    const state = beginCoachStep(
      completeCoachStep(createLessonCoachState(80), "listen"), steps, "flow",
    )!;
    const restored = normalizeLessonCoachState(state, 80);
    expect(restored.completed).toEqual(["listen"]);
    expect(restored.activeStep).toBeUndefined();
  });

  it("aligns adaptive goal completion with journal target when goal matches an exercise variant", () => {
    let state = flow(setAdaptiveTempo(createLessonCoachState(80), 80, {
      enabled: true, startBpm: 80, goalBpm: 80,
    }));
    // With repeats = 5 (completes = false for the first 4 passes), coach keeps repeating past 3 passes.
    for (let i = 0; i < 4; i++) {
      const res = coachPass(state, steps, 80, true, "flow", false, true);
      expect(res.result).toEqual({ repeat: true, bpm: 80 });
      expect(res.state.activeStep).toBe("flow");
      state = res.state;
    }
    const final = coachPass(state, steps, 80, true, "flow", true, true);
    expect(final.result).toEqual({ repeat: false, bpm: 80 });
    expect(final.state.activeStep).toBeUndefined();
  });
});
