import { applicationBuildId } from "../pwa/urls";

export type Attempt = { count: number; method?: "manual" | "play" };
export type LearnMode = "wait" | "flow" | "perform";
export type Progress = {
  current?: string;
  bpm?: number;
  seconds?: number;
  mode?: string;
  attempts: Record<string, Attempt>;
  manual?: Record<string, boolean>;
};
export type PracticeHistoryEntry = {
  at: number;
  courseId: string;
  exerciseId: string;
  mode: LearnMode;
  bpm: number;
  success: boolean;
  notesPercent?: number;
  rhythmPercent?: number;
};
export type Journal = {
  version?: number;
  last?: string;
  courses: Record<string, Progress>;
  history?: PracticeHistoryEntry[];
  language?: string;
  autoRepeat?: boolean;
  soundCues?: boolean;
};

export const MAX_HISTORY_ENTRIES = 500;

export function sanitizeHistory(input: unknown): PracticeHistoryEntry[] {
  if (!Array.isArray(input)) return [];
  const valid: PracticeHistoryEntry[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<PracticeHistoryEntry>;
    if (
      typeof item.at !== "number" ||
      !Number.isFinite(item.at) ||
      typeof item.courseId !== "string" ||
      !item.courseId ||
      typeof item.exerciseId !== "string" ||
      !item.exerciseId ||
      (item.mode !== "wait" && item.mode !== "flow" && item.mode !== "perform") ||
      typeof item.bpm !== "number" ||
      !Number.isFinite(item.bpm) ||
      typeof item.success !== "boolean"
    ) {
      continue;
    }
    valid.push({
      at: Math.round(item.at),
      courseId: item.courseId,
      exerciseId: item.exerciseId,
      mode: item.mode,
      bpm: Math.round(item.bpm),
      success: item.success,
      ...(typeof item.notesPercent === "number" && Number.isFinite(item.notesPercent)
        ? { notesPercent: Math.max(0, Math.min(100, Math.round(item.notesPercent))) }
        : {}),
      ...(typeof item.rhythmPercent === "number" && Number.isFinite(item.rhythmPercent)
        ? { rhythmPercent: Math.max(0, Math.min(100, Math.round(item.rhythmPercent))) }
        : {}),
    });
  }
  return valid.slice(-MAX_HISTORY_ENTRIES);
}

export function appendHistoryEntry(
  current: Journal,
  entry: PracticeHistoryEntry,
): Journal {
  const existing = sanitizeHistory(current.history);
  const next = [...existing, ...sanitizeHistory([entry])].slice(-MAX_HISTORY_ENTRIES);
  return { ...current, history: next };
}
export function attemptKey(id: string, mode: LearnMode, bpm?: number): string {
  if (mode === "wait") return JSON.stringify([id, mode]);
  if (typeof bpm !== "number" || !Number.isFinite(bpm)) {
    throw new TypeError(`${mode} progress requires an exact BPM`);
  }
  return JSON.stringify([id, mode, bpm]);
}

export type LessonExerciseProgress = {
  id: string;
  variants: readonly { bpm: number }[];
  repeats: number;
  manual?: boolean;
};

export function lessonDone(p: Progress, e: LessonExerciseProgress): boolean {
  if (p.manual?.[JSON.stringify(e.id)] === true) return true;
  if (e.manual || e.variants.length === 0) return false;
  const highestBpm = Math.max(...e.variants.map((variant) => variant.bpm));
  const attempt = p.attempts[attemptKey(e.id, "perform", highestBpm)];
  return attempt?.method === "play" && attempt.count >= e.repeats;
}
export function credit(
  previous: Attempt | undefined,
  target: number,
  success: boolean,
  manual = false,
): Attempt {
  const count = previous?.count ?? 0;
  if (!success || count >= target) return previous ?? { count };
  if (manual) return { count: target, method: "manual" };
  return count + 1 === target
    ? { count: target, method: "play" }
    : { count: count + 1 };
}

const JOURNAL_VERSION = 3;

function legacyAttemptKey(key: string): { id: string } | undefined {
  try {
    const parsed: unknown = JSON.parse(key);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "number" &&
      Number.isFinite(parsed[1])
    ) {
      return { id: parsed[0] };
    }
  } catch {
    // Unknown keys are retained as-is and are not part of the legacy format.
  }
  return undefined;
}

function validCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.trunc(value);
}

/** Convert the old `[exerciseId, bpm]` journal keys once while retaining them. */
export function migrateJournal(input: Journal): Journal {
  if (input.version === JOURNAL_VERSION) return input;

  if (input.version === 2) {
    const history = sanitizeHistory(input.history);
    return {
      ...input,
      version: JOURNAL_VERSION,
      ...(history.length ? { history } : {}),
    };
  }

  const courses: Journal["courses"] = {};
  for (const [courseId, source] of Object.entries(input.courses ?? {})) {
    const attempts = { ...(source?.attempts ?? {}) };
    const manual = { ...(source?.manual ?? {}) };
    const maxima = new Map<string, { count: number; completed: boolean }>();

    for (const [key, rawAttempt] of Object.entries(attempts)) {
      const oldKey = legacyAttemptKey(key);
      if (!oldKey || !rawAttempt || typeof rawAttempt !== "object") continue;
      const attempt = rawAttempt as Attempt;
      const count = validCount(attempt.count);
      const lessonIdKey = JSON.stringify(oldKey.id);
      if (attempt.method === "manual") {
        manual[lessonIdKey] = true;
        continue;
      }
      if (count === undefined) continue;
      const prior = maxima.get(oldKey.id);
      maxima.set(oldKey.id, {
        count: Math.max(prior?.count ?? 0, count),
        completed: prior?.completed === true || attempt.method === "play",
      });
    }

    for (const [id, migrated] of maxima) {
      const key = attemptKey(id, "wait");
      const existing = attempts[key];
      if (existing?.method === "manual") manual[JSON.stringify(id)] = true;
      const existingCount = existing?.method === "manual" ? 0 : validCount(existing?.count) ?? 0;
      const count = Math.max(existingCount, migrated.count);
      const completed = existing?.method === "play" || migrated.completed;
      attempts[key] = completed ? { count, method: "play" } : { count };
    }

    courses[courseId] = {
      ...source,
      attempts,
      ...(Object.keys(manual).length ? { manual } : {}),
    };
  }

  const history = sanitizeHistory(input.history);
  return {
    ...input,
    version: JOURNAL_VERSION,
    courses,
    ...(history.length ? { history } : {}),
  };
}

let db: Promise<IDBDatabase> | undefined;
function database() {
  return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("pianomotion-learn-progress", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("journal");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
export async function journal(value?: Journal): Promise<Journal> {
  const handle = await database();
  return new Promise((resolve, reject) => {
    const tx = handle.transaction("journal", "readwrite");
    const store = tx.objectStore("journal");
    let result: Journal = { version: JOURNAL_VERSION, courses: {} };
    if (value) {
      result = migrateJournal(value);
      store.put(result, "local");
    } else {
      const req = store.get("local");
      req.onsuccess = () => {
        const stored = req.result as Journal | undefined;
        result = stored ? migrateJournal(stored) : { version: JOURNAL_VERSION, courses: {} };
        if (stored && stored.version !== JOURNAL_VERSION) store.put(result, "local");
      };
    }
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export async function offlineReady() {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.active) return false;
  const worker = reg.active;
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const done = (ready: boolean) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(ready);
    };
    const timer = setTimeout(() => done(false), 20000);
    channel.port1.onmessage = (e) => done(e.data === true);
    worker.postMessage(
      { type: "CHECK_LEARN_OFFLINE", buildId: applicationBuildId() },
      [channel.port2],
    );
  });
}
