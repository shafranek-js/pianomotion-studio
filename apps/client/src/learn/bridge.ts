import type { LessonHand } from "./types";

export interface LearnOpenRequest {
  lessonHand?: LessonHand;
  midi: File;
  score?: File;
  resolve(): void;
  reject(error: Error): void;
}

export interface LearnRestoreRequest {
  seconds: number;
  mode: string;
}

export interface LearnPositionDetail {
  seconds: number;
  mode: string;
}

export interface LearnPassDetail {
  success: boolean;
  mode?: "wait" | "flow" | "perform";
  notes?: number;
  rhythm?: number;
  /** Actual playback ratio used for this run (for example 0.75 or 1.25). */
  speed: number;
  loop?: boolean;
  /** True when a guided step intentionally covers only one hand. */
  partial?: boolean;
}

export const LEARN_OPEN_EVENT = "learn-open";
export const LEARN_CLOSE_EVENT = "learn-close";
export const LEARN_RESTORE_EVENT = "learn-restore";
export const LEARN_POSITION_EVENT = "learn-position";
export const LEARN_PASS_EVENT = "learn-pass";

/** Ask the studio player to load an isolated lesson session. */
export function openLesson(midi: File, score?: File, lessonHand?: LessonHand): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Lessons can only be opened in the browser."));

  return new Promise<void>((resolve, reject) => {
    const request: LearnOpenRequest = {
      midi,
      lessonHand,
      ...(score ? { score } : {}),
      resolve,
      reject: (error) => reject(error instanceof Error ? error : new Error(String(error))),
    };
    const event = new CustomEvent<LearnOpenRequest>(LEARN_OPEN_EVENT, { detail: request, cancelable: true });
    window.dispatchEvent(event);
    if (!event.defaultPrevented) {
      reject(new Error("The lesson player is not available."));
    }
  });
}

/** Close the isolated lesson and return to the previous studio session. */
export function closeLesson(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LEARN_CLOSE_EVENT));
}

/** Restore the requested studio position and view after leaving a lesson. */
export function restoreLesson(seconds: number, mode: string): void {
  if (typeof window === "undefined") return;
  const detail: LearnRestoreRequest = {
    seconds: Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
    mode,
  };
  window.dispatchEvent(new CustomEvent<LearnRestoreRequest>(LEARN_RESTORE_EVENT, { detail }));
}

export function emitLearnPosition(seconds: number, mode: string): void {
  if (typeof window === "undefined") return;
  const detail: LearnPositionDetail = {
    seconds: Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
    mode,
  };
  window.dispatchEvent(new CustomEvent<LearnPositionDetail>(LEARN_POSITION_EVENT, { detail }));
}

export function emitLearnPass(
  success: boolean,
  extra?: Omit<LearnPassDetail, "success" | "speed"> & { speed?: number },
): void {
  if (typeof window === "undefined") return;
  const requestedSpeed = extra?.speed;
  const speed = typeof requestedSpeed === "number" && Number.isFinite(requestedSpeed) && requestedSpeed > 0
    ? requestedSpeed
    : 1;
  window.dispatchEvent(
    new CustomEvent<LearnPassDetail>(LEARN_PASS_EVENT, { detail: { ...extra, speed, success } }),
  );
}

export type LearnAction = "listen" | "practice" | "assess" | "flow" | "drill" | "exit-drill" | "connect" | "repeat" | "success-cue" | "retry-cue";
export interface LearnActionDetail {
  action: LearnAction;
  hand?: LessonHand;
  speed?: number;
  measure?: number;
}
export interface LearnStatusDetail {
  mode: "listen" | "wait" | "flow" | "perform" | "other";
  midiConnected: boolean;
  completed: boolean;
  speed?: number;
  drilling?: boolean;
}
export const LEARN_ACTION_EVENT = "learn-action";
export const LEARN_STATUS_EVENT = "learn-status";

export function sendLearnAction(action: LearnAction, options: Omit<LearnActionDetail, "action"> = {}): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<LearnActionDetail>(LEARN_ACTION_EVENT, { detail: { action, ...options } }));
  }
}

export function emitLearnStatus(detail: LearnStatusDetail): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<LearnStatusDetail>(LEARN_STATUS_EVENT, { detail }));
  }
}
