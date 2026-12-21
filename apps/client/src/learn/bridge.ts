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

export function emitLearnPass(success: boolean): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<LearnPassDetail>(LEARN_PASS_EVENT, { detail: { success } }));
}
