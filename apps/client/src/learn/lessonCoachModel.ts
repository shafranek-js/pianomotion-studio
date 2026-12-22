import type { LessonHand } from "./types";

export type CoachRunMode = "listen" | "wait" | "flow" | "perform";
export type CoachScoredMode = "wait" | "flow" | "perform";
export type CoachStepId = "listen" | "right" | "left" | "wait" | "flow" | "perform";

export type CoachStep = {
  id: CoachStepId;
  mode: CoachRunMode;
  hand: LessonHand;
  adaptive: boolean;
};

export type AdaptiveTempo = {
  enabled: boolean;
  startBpm: number;
  goalBpm: number;
  currentBpm: number;
  successStreak: number;
  errorStreak: number;
};

export type LessonCoachState = {
  version: 1;
  completed: CoachStepId[];
  activeStep?: CoachStepId;
  adaptive: AdaptiveTempo;
};

export type CoachPassResult = {
  repeat: boolean;
  bpm: number;
};

export const MIN_TEMPO_MULTIPLIER = 0.25;
export const MAX_TEMPO_MULTIPLIER = 2;
export const ADAPTIVE_BPM_STEP = 5;
export const ADAPTIVE_CLEAN_PASSES = 3;
export const ADAPTIVE_ERRORS_TO_SLOW = 2;

export function tempoBounds(originalBpm: number) {
  const base = Number.isFinite(originalBpm) && originalBpm > 0 ? originalBpm : 1;
  return {
    min: Math.max(1, Math.ceil(base * MIN_TEMPO_MULTIPLIER)),
    max: Math.max(1, Math.floor(base * MAX_TEMPO_MULTIPLIER)),
  };
}

export function clampTempo(bpm: number, originalBpm: number) {
  const bounds = tempoBounds(originalBpm);
  const value = Number.isFinite(bpm) ? Math.round(bpm) : Math.round(originalBpm);
  return Math.min(bounds.max, Math.max(bounds.min, value));
}

export function createLessonCoachState(originalBpm: number): LessonCoachState {
  const bpm = clampTempo(originalBpm, originalBpm);
  return {
    version: 1,
    completed: [],
    adaptive: {
      enabled: false,
      startBpm: bpm,
      goalBpm: bpm,
      currentBpm: bpm,
      successStreak: 0,
      errorStreak: 0,
    },
  };
}

export function normalizeLessonCoachState(
  value: unknown,
  originalBpm: number,
): LessonCoachState {
  const empty = createLessonCoachState(originalBpm);
  if (!value || typeof value !== "object") return empty;
  const saved = value as Partial<LessonCoachState>;
  if (saved.version !== 1) return empty;
  const adaptive = saved.adaptive;
  const allowed: CoachStepId[] = ["listen", "right", "left"];
  const completed = Array.isArray(saved.completed)
    ? [...new Set(saved.completed.filter((step): step is CoachStepId => allowed.includes(step as CoachStepId)))]
    : [];
  if (!adaptive || typeof adaptive !== "object") return { ...empty, completed };
  const startBpm = clampTempo(adaptive.startBpm, originalBpm);
  const goalBpm = Math.max(startBpm, clampTempo(adaptive.goalBpm, originalBpm));
  return {
    version: 1,
    completed,
    adaptive: {
      enabled: adaptive.enabled === true,
      startBpm,
      goalBpm: clampTempo(goalBpm, originalBpm),
      currentBpm: clampTempo(adaptive.currentBpm, originalBpm),
      successStreak: Math.max(0, Math.min(ADAPTIVE_CLEAN_PASSES - 1, Math.floor(adaptive.successStreak || 0))),
      errorStreak: Math.max(0, Math.min(ADAPTIVE_ERRORS_TO_SLOW - 1, Math.floor(adaptive.errorStreak || 0))),
    },
  };
}

export function buildGuidedSteps(hand: LessonHand): CoachStep[] {
  const steps: CoachStep[] = [{ id: "listen", mode: "listen", hand, adaptive: false }];
  if (hand === "both") {
    steps.push({ id: "right", mode: "wait", hand: "right", adaptive: false });
    steps.push({ id: "left", mode: "wait", hand: "left", adaptive: false });
  }
  steps.push(
    { id: "wait", mode: "wait", hand, adaptive: false },
    { id: "flow", mode: "flow", hand, adaptive: true },
    { id: "perform", mode: "perform", hand, adaptive: true },
  );
  return steps;
}

export function firstIncompleteStep(
  state: LessonCoachState,
  steps: CoachStep[],
): CoachStep | undefined {
  return steps.find((step) => !state.completed.includes(step.id));
}

export function beginCoachStep(
  state: LessonCoachState,
  steps: CoachStep[],
  stepId: CoachStepId,
): LessonCoachState | undefined {
  if (!steps.some((step) => step.id === stepId)) return undefined;
  if (state.activeStep !== stepId && (stepId === "flow" || stepId === "perform")) {
    return {
      ...state, activeStep: stepId,
      adaptive: { ...state.adaptive, successStreak: 0, errorStreak: 0 },
    };
  }
  return { ...state, activeStep: stepId };
}

export function completeCoachStep(
  state: LessonCoachState,
  stepId: CoachStepId,
): LessonCoachState {
  return {
    ...state,
    completed: state.completed.includes(stepId)
      ? state.completed
      : [...state.completed, stepId],
    activeStep: undefined,
  };
}

export function setAdaptiveTempo(
  state: LessonCoachState,
  originalBpm: number,
  patch: Partial<Pick<AdaptiveTempo, "enabled" | "startBpm" | "goalBpm">>,
): LessonCoachState {
  const startBpm = clampTempo(patch.startBpm ?? state.adaptive.startBpm, originalBpm);
  const goalBpm = Math.max(
    startBpm,
    clampTempo(patch.goalBpm ?? state.adaptive.goalBpm, originalBpm),
  );
  const enabled = patch.enabled ?? state.adaptive.enabled;
  return {
    ...state,
    activeStep: state.activeStep,
    adaptive: {
      enabled,
      startBpm,
      goalBpm: clampTempo(goalBpm, originalBpm),
      currentBpm: enabled ? startBpm : clampTempo(originalBpm, originalBpm),
      successStreak: 0,
      errorStreak: 0,
    },
  };
}

export function shiftAdaptiveTempo(
  state: LessonCoachState,
  originalBpm: number,
  delta: number,
): LessonCoachState | undefined {
  if (
    !state.activeStep ||
    !state.adaptive.enabled ||
    (delta !== 1 && delta !== -1) ||
    (state.activeStep !== "flow" && state.activeStep !== "perform")
  ) return undefined;
  const currentBpm = clampTempo(
    state.adaptive.currentBpm + delta * ADAPTIVE_BPM_STEP,
    originalBpm,
  );
  if (currentBpm === state.adaptive.currentBpm) return undefined;
  return {
    ...state,
    adaptive: {
      ...state.adaptive,
      currentBpm,
      successStreak: 0,
      errorStreak: 0,
    },
  };
}

export function coachPass(
  state: LessonCoachState,
  steps: CoachStep[],
  originalBpm: number,
  success: boolean,
  mode: CoachScoredMode,
  completes = true,
  tracksJournal = false,
): { state: LessonCoachState; result: CoachPassResult | null } {
  const step = steps.find((candidate) => candidate.id === state.activeStep);
  if (!step) return { state, result: null };
  const bpm = step.adaptive && state.adaptive.enabled
    ? clampTempo(state.adaptive.currentBpm, originalBpm)
    : clampTempo(originalBpm, originalBpm);
  if (step.mode !== mode || step.id === "listen") {
    return { state, result: { repeat: false, bpm } };
  }
  if (!success) {
    const errorStreak = state.adaptive.errorStreak + 1;
    let currentBpm = state.adaptive.currentBpm;
    let successStreak = state.adaptive.successStreak;
    if (step.adaptive && state.adaptive.enabled && errorStreak >= ADAPTIVE_ERRORS_TO_SLOW) {
      currentBpm = clampTempo(currentBpm - ADAPTIVE_BPM_STEP, originalBpm);
      successStreak = 0;
    }
    const next = {
      ...state,
      adaptive: {
        ...state.adaptive,
        currentBpm,
        successStreak,
        errorStreak: step.adaptive && state.adaptive.enabled
          ? errorStreak % ADAPTIVE_ERRORS_TO_SLOW
          : 0,
      },
    };
    return {
      state: next,
      result: { repeat: true, bpm: step.adaptive && next.adaptive.enabled ? currentBpm : bpm },
    };
  }

  if (step.adaptive && state.adaptive.enabled) {
    const successStreak = state.adaptive.successStreak + 1;
    const atGoal = state.adaptive.currentBpm >= state.adaptive.goalBpm;
    if (!atGoal) {
      if (successStreak < ADAPTIVE_CLEAN_PASSES) {
        const next = {
          ...state,
          adaptive: { ...state.adaptive, successStreak, errorStreak: 0 },
        };
        return { state: next, result: { repeat: true, bpm } };
      }
      const nextBpm = Math.min(
        state.adaptive.goalBpm,
        clampTempo(state.adaptive.currentBpm + ADAPTIVE_BPM_STEP, originalBpm),
      );
      const next = {
        ...state,
        adaptive: {
          ...state.adaptive,
          currentBpm: nextBpm,
          successStreak: 0,
          errorStreak: 0,
        },
      };
      return { state: next, result: { repeat: true, bpm: nextBpm } };
    }
    if (tracksJournal ? !completes : successStreak < ADAPTIVE_CLEAN_PASSES) {
      const next = {
        ...state,
        adaptive: {
          ...state.adaptive,
          successStreak: Math.min(ADAPTIVE_CLEAN_PASSES - 1, successStreak),
          errorStreak: 0,
        },
      };
      return { state: next, result: { repeat: true, bpm } };
    }
  }

  const auxiliary = step.id === "right" || step.id === "left";
  if (!auxiliary && !completes && !(step.adaptive && state.adaptive.enabled)) {
    return { state, result: { repeat: true, bpm } };
  }
  // Scored steps are derived exclusively from the course journal.
  const completed = auxiliary ? completeCoachStep(state, step.id) : { ...state, activeStep: undefined };
  if (step.adaptive) {
    completed.adaptive = { ...completed.adaptive, successStreak: 0, errorStreak: 0 };
  }
  return {
    state: completed,
    result: {
      repeat: false,
      bpm,
    },
  };
}
