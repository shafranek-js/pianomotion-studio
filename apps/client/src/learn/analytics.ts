import { lessonDone, type PracticeHistoryEntry, type Progress } from "./progress";
import type { Course, Exercise } from "./types";

export interface DailyPracticeBucket {
  dateKey: string;
  label: string;
  passes: number;
  passed: number;
  avgRhythm: number | null;
}

export interface RecentPracticeSummary {
  totalPasses: number;
  passedCount: number;
  passRatePercent: number | null;
  avgNotesPercent: number | null;
  avgRhythmPercent: number | null;
}

export interface WeakExerciseItem {
  exercise: Exercise;
  attempts: number;
  passRatePercent: number;
  avgRhythmPercent: number | null;
}

function localDayKey(timestampMs: number): string {
  const date = new Date(timestampMs);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function startOfLocalDay(timestampMs: number): Date {
  const date = new Date(timestampMs);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Counts consecutive local calendar days with at least one recorded pass,
 * ending today (or yesterday if the user has not yet practiced today).
 */
export function computeStreakDays(
  history: readonly PracticeHistoryEntry[],
  nowMs = Date.now(),
): number {
  if (history.length === 0) return 0;
  const activeDays = new Set<string>();
  for (const entry of history) {
    activeDays.add(localDayKey(entry.at));
  }
  const cursor = startOfLocalDay(nowMs);
  if (!activeDays.has(localDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!activeDays.has(localDayKey(cursor.getTime()))) {
      return 0;
    }
  }
  let streak = 0;
  while (activeDays.has(localDayKey(cursor.getTime()))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function computeDailyPractice(
  history: readonly PracticeHistoryEntry[],
  days = 14,
  nowMs = Date.now(),
): DailyPracticeBucket[] {
  const safeDays = Math.max(1, Math.min(60, Math.round(days)));
  const buckets = new Map<string, { label: string; passes: number; passed: number; rhythmSum: number; rhythmCount: number }>();
  const today = startOfLocalDay(nowMs);
  const orderedKeys: string[] = [];

  for (let offset = safeDays - 1; offset >= 0; offset -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const key = localDayKey(day.getTime());
    orderedKeys.push(key);
    buckets.set(key, {
      label: `${day.getDate()}/${day.getMonth() + 1}`,
      passes: 0,
      passed: 0,
      rhythmSum: 0,
      rhythmCount: 0,
    });
  }

  for (const entry of history) {
    const bucket = buckets.get(localDayKey(entry.at));
    if (!bucket) continue;
    bucket.passes += 1;
    if (entry.success) bucket.passed += 1;
    if (entry.rhythmPercent !== undefined) {
      bucket.rhythmSum += entry.rhythmPercent;
      bucket.rhythmCount += 1;
    }
  }

  return orderedKeys.map((dateKey) => {
    const bucket = buckets.get(dateKey)!;
    return {
      dateKey,
      label: bucket.label,
      passes: bucket.passes,
      passed: bucket.passed,
      avgRhythm: bucket.rhythmCount > 0 ? Math.round(bucket.rhythmSum / bucket.rhythmCount) : null,
    };
  });
}

export function computeRecentSummary(
  history: readonly PracticeHistoryEntry[],
  days = 7,
  nowMs = Date.now(),
): RecentPracticeSummary {
  const cutoff = startOfLocalDay(nowMs).getTime() - (Math.max(1, days) - 1) * 86_400_000;
  let totalPasses = 0;
  let passedCount = 0;
  let notesSum = 0;
  let notesCount = 0;
  let rhythmSum = 0;
  let rhythmCount = 0;

  for (const entry of history) {
    if (entry.at < cutoff) continue;
    totalPasses += 1;
    if (entry.success) passedCount += 1;
    if (entry.notesPercent !== undefined) {
      notesSum += entry.notesPercent;
      notesCount += 1;
    }
    if (entry.rhythmPercent !== undefined) {
      rhythmSum += entry.rhythmPercent;
      rhythmCount += 1;
    }
  }

  return {
    totalPasses,
    passedCount,
    passRatePercent: totalPasses > 0 ? Math.round((passedCount / totalPasses) * 100) : null,
    avgNotesPercent: notesCount > 0 ? Math.round(notesSum / notesCount) : null,
    avgRhythmPercent: rhythmCount > 0 ? Math.round(rhythmSum / rhythmCount) : null,
  };
}

export function computeWeakExercises(
  history: readonly PracticeHistoryEntry[],
  course: Course,
  progress: Progress,
  limit = 4,
): WeakExerciseItem[] {
  const exercisesById = new Map<string, Exercise>();
  for (const mod of course.modules) {
    for (const ex of mod.exercises) {
      exercisesById.set(ex.id, ex);
    }
  }

  const stats = new Map<string, { attempts: number; passed: number; rhythmSum: number; rhythmCount: number }>();
  for (const entry of history) {
    if (entry.courseId !== course.id || !exercisesById.has(entry.exerciseId)) continue;
    const current = stats.get(entry.exerciseId) ?? { attempts: 0, passed: 0, rhythmSum: 0, rhythmCount: 0 };
    current.attempts += 1;
    if (entry.success) current.passed += 1;
    if (entry.rhythmPercent !== undefined) {
      current.rhythmSum += entry.rhythmPercent;
      current.rhythmCount += 1;
    }
    stats.set(entry.exerciseId, current);
  }

  const ranked: WeakExerciseItem[] = [];
  for (const [exerciseId, stat] of stats) {
    const exercise = exercisesById.get(exerciseId)!;
    const passRatePercent = Math.round((stat.passed / stat.attempts) * 100);
    const avgRhythmPercent = stat.rhythmCount > 0 ? Math.round(stat.rhythmSum / stat.rhythmCount) : null;
    const done = lessonDone(progress, exercise);
    if (!done || passRatePercent < 80 || (avgRhythmPercent !== null && avgRhythmPercent < 85)) {
      ranked.push({
        exercise,
        attempts: stat.attempts,
        passRatePercent,
        avgRhythmPercent,
      });
    }
  }

  ranked.sort(
    (a, b) =>
      a.passRatePercent - b.passRatePercent ||
      (a.avgRhythmPercent ?? 100) - (b.avgRhythmPercent ?? 100) ||
      b.attempts - a.attempts,
  );
  return ranked.slice(0, limit);
}
