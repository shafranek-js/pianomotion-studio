import { getDbSetting, saveDbSetting } from "../storage/index.ts";
import { buildWeakMeasureQueue, type MeasurePracticeStats } from "./practiceScoring.ts";

export type FsrsRating = 1 | 2 | 3 | 4;

export type FsrsCardState = "new" | "learning" | "review" | "relearning";

export interface FsrsMeasureCard {
  cardId: string;
  projectId: string;
  projectName: string;
  startMeasure: number;
  endMeasure: number;
  startSeconds: number;
  endSeconds: number;
  stabilityDays: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: FsrsCardState;
  lastAccuracyPercent: number;
  lastReviewedAt: number;
  dueAt: number;
}

export type FsrsCardSeed = Pick<
  FsrsMeasureCard,
  "projectId" | "projectName" | "startMeasure" | "endMeasure" | "startSeconds" | "endSeconds"
>;

export const FSRS_REVIEW_DB_KEY = "practice.fsrs.v1";
export const MAX_FSRS_CARDS = 500;

const MS_PER_DAY = 86_400_000;
const RELEARNING_INTERVAL_MS = 10 * 60 * 1000;
const MAX_STABILITY_DAYS = 36_500;
const MEAN_DIFFICULTY = 5.0;

const INITIAL_STABILITY_DAYS: Record<FsrsRating, number> = {
  1: 0.212,
  2: 1.2931,
  3: 2.3065,
  4: 8.2956,
};

const INITIAL_DIFFICULTY: Record<FsrsRating, number> = {
  1: 7.2,
  2: 6.1,
  3: 5.0,
  4: 3.6,
};

const DIFFICULTY_DELTA: Record<FsrsRating, number> = {
  1: 1.1,
  2: 0.45,
  3: -0.25,
  4: -0.75,
};

const VALID_CARD_STATES: readonly FsrsCardState[] = ["new", "learning", "review", "relearning"];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function makeFsrsCardId(
  projectId: string,
  startMeasure: number,
  endMeasure: number,
): string {
  return `${projectId}::${startMeasure}-${endMeasure}`;
}

export function accuracyToFsrsRating(accuracyPercent: number): FsrsRating {
  const safeAccuracy = Number.isFinite(accuracyPercent) ? accuracyPercent : 0;
  if (safeAccuracy < 60) return 1;
  if (safeAccuracy < 75) return 2;
  if (safeAccuracy < 93) return 3;
  return 4;
}

export function computeFsrsRetrievability(
  elapsedDays: number,
  stabilityDays: number,
): number {
  const safeElapsed = Number.isFinite(elapsedDays) ? Math.max(0, elapsedDays) : 0;
  const safeStability = Number.isFinite(stabilityDays) ? Math.max(0.01, stabilityDays) : 0.01;
  // Canonical FSRS-5/6 forgetting curve: (1 + (19/81) * t / S)^(-0.5) so R(S, S) = 0.90.
  const retrievability = Math.pow(1 + (19 / 81) * (safeElapsed / safeStability), -0.5);
  return clamp(retrievability, 0, 1);
}

export function scheduleFsrsCard(
  card: FsrsMeasureCard | null,
  seed: FsrsCardSeed,
  rating: FsrsRating,
  accuracyPercent: number,
  nowMs = Date.now(),
): FsrsMeasureCard {
  const safeNowMs = Number.isFinite(nowMs) ? Math.round(nowMs) : Date.now();
  const startMeasure = Math.max(1, Math.round(Number.isFinite(seed.startMeasure) ? seed.startMeasure : 1));
  const endMeasure = Math.max(
    startMeasure,
    Math.round(Number.isFinite(seed.endMeasure) ? seed.endMeasure : startMeasure),
  );
  const startSeconds = Number.isFinite(seed.startSeconds) ? Math.max(0, seed.startSeconds) : 0;
  const endSeconds = Number.isFinite(seed.endSeconds)
    ? Math.max(startSeconds, seed.endSeconds)
    : startSeconds;
  const projectName = seed.projectName.trim().length > 0 ? seed.projectName : seed.projectId;
  const cardId = makeFsrsCardId(seed.projectId, startMeasure, endMeasure);
  const lastAccuracyPercent = Number.isFinite(accuracyPercent)
    ? clamp(Math.round(accuracyPercent), 0, 100)
    : 0;

  if (card === null) {
    const stabilityDays = INITIAL_STABILITY_DAYS[rating];
    const difficulty = clamp(INITIAL_DIFFICULTY[rating], 1, 10);
    const isLapse = rating === 1;
    const state: FsrsCardState = isLapse ? "relearning" : rating === 2 ? "learning" : "review";
    const dueAt = isLapse
      ? safeNowMs + RELEARNING_INTERVAL_MS
      : safeNowMs + Math.round(Math.max(0.25, stabilityDays * 0.9) * MS_PER_DAY);

    return {
      cardId,
      projectId: seed.projectId,
      projectName,
      startMeasure,
      endMeasure,
      startSeconds,
      endSeconds,
      stabilityDays,
      difficulty,
      reps: 1,
      lapses: isLapse ? 1 : 0,
      state,
      lastAccuracyPercent,
      lastReviewedAt: safeNowMs,
      dueAt,
    };
  }

  const prevStability = clamp(
    Number.isFinite(card.stabilityDays) ? card.stabilityDays : INITIAL_STABILITY_DAYS[1],
    0.01,
    MAX_STABILITY_DAYS,
  );
  const prevDifficulty = clamp(
    Number.isFinite(card.difficulty) ? card.difficulty : MEAN_DIFFICULTY,
    1,
    10,
  );
  const elapsedDays = Math.max(0, (safeNowMs - card.lastReviewedAt) / MS_PER_DAY);
  const retrievability = computeFsrsRetrievability(elapsedDays, prevStability);

  // Gentle mean reversion toward 5.0 while preserving rating direction across [1, 10].
  const meanReversion = 0.05 * (MEAN_DIFFICULTY - prevDifficulty);
  const nextDifficulty = round4(
    clamp(prevDifficulty + DIFFICULTY_DELTA[rating] + meanReversion, 1, 10),
  );

  const nextReps = Math.max(0, Math.round(card.reps)) + 1;
  let nextLapses = Math.max(0, Math.round(card.lapses));
  let nextStability: number;
  let nextState: FsrsCardState;
  let dueAt: number;

  if (rating === 1) {
    nextLapses += 1;
    nextState = "relearning";
    nextStability = round4(Math.max(0.15, Math.min(prevStability * 0.45, 1.5)));
    dueAt = safeNowMs + RELEARNING_INTERVAL_MS;
  } else {
    nextState = "review";
    const ratingModifier = rating === 2 ? 0.72 : rating === 4 ? 1.35 : 1.0;
    const spacingFactor = Math.exp(0.8 * (1 - retrievability));
    const fullGrowthFactor =
      0.22 * (11 - nextDifficulty) * Math.pow(prevStability, -0.15) * spacingFactor * ratingModifier;
    // Prevent same-day repeated reviews of an already-scheduled review card from
    // multiplying stability as if a full spacing interval had elapsed (FSRS-6 short-term damping).
    let rawNextStability: number;
    if (card.state === "review" && elapsedDays < 1) {
      const sameDayWeight = clamp(elapsedDays, 0, 1);
      const shortTermMultiplier = rating === 2 ? 0.98 : rating === 4 ? 1.12 : 1.04;
      const dampedFactor = sameDayWeight * Math.max(0.01, fullGrowthFactor);
      rawNextStability = prevStability * (shortTermMultiplier + dampedFactor);
    } else {
      rawNextStability = prevStability * (1 + Math.max(0.01, fullGrowthFactor));
    }
    const strictlyGrowingMin = rating >= 3 ? prevStability + 0.01 : 0.15;
    nextStability = round4(
      clamp(Math.max(strictlyGrowingMin, rawNextStability), 0.15, MAX_STABILITY_DAYS),
    );
    const intervalDays = Math.max(0.25, nextStability * 0.9);
    dueAt = safeNowMs + Math.round(intervalDays * MS_PER_DAY);
  }

  return {
    cardId,
    projectId: seed.projectId,
    projectName,
    startMeasure,
    endMeasure,
    startSeconds,
    endSeconds,
    stabilityDays: nextStability,
    difficulty: nextDifficulty,
    reps: nextReps,
    lapses: nextLapses,
    state: nextState,
    lastAccuracyPercent,
    lastReviewedAt: safeNowMs,
    dueAt,
  };
}

function sanitizeCard(raw: unknown): FsrsMeasureCard | null {
  if (!isRecord(raw)) return null;

  if (typeof raw.projectId !== "string" || raw.projectId.trim().length === 0) return null;
  if (typeof raw.cardId !== "string" || raw.cardId.trim().length === 0) return null;
  if (typeof raw.startMeasure !== "number" || !Number.isFinite(raw.startMeasure) || raw.startMeasure < 1) {
    return null;
  }
  if (typeof raw.endMeasure !== "number" || !Number.isFinite(raw.endMeasure)) return null;
  if (typeof raw.startSeconds !== "number" || !Number.isFinite(raw.startSeconds) || raw.startSeconds < 0) {
    return null;
  }
  if (typeof raw.endSeconds !== "number" || !Number.isFinite(raw.endSeconds)) return null;
  if (typeof raw.stabilityDays !== "number" || !Number.isFinite(raw.stabilityDays) || raw.stabilityDays <= 0) {
    return null;
  }
  if (typeof raw.difficulty !== "number" || !Number.isFinite(raw.difficulty)) return null;
  if (typeof raw.reps !== "number" || !Number.isFinite(raw.reps) || raw.reps < 0) return null;
  if (typeof raw.lapses !== "number" || !Number.isFinite(raw.lapses) || raw.lapses < 0) return null;
  if (
    typeof raw.state !== "string" ||
    !VALID_CARD_STATES.includes(raw.state as FsrsCardState)
  ) {
    return null;
  }
  if (typeof raw.lastAccuracyPercent !== "number" || !Number.isFinite(raw.lastAccuracyPercent)) {
    return null;
  }
  if (typeof raw.lastReviewedAt !== "number" || !Number.isFinite(raw.lastReviewedAt) || raw.lastReviewedAt < 0) {
    return null;
  }
  if (typeof raw.dueAt !== "number" || !Number.isFinite(raw.dueAt) || raw.dueAt < 0) return null;

  const projectId = raw.projectId.trim();
  const projectName =
    typeof raw.projectName === "string" && raw.projectName.trim().length > 0
      ? raw.projectName
      : projectId;
  const startMeasure = Math.max(1, Math.round(raw.startMeasure));
  const endMeasure = Math.max(startMeasure, Math.round(raw.endMeasure));
  const startSeconds = Math.max(0, raw.startSeconds);
  const endSeconds = Math.max(startSeconds, raw.endSeconds);
  const cardId = makeFsrsCardId(projectId, startMeasure, endMeasure);

  return {
    cardId,
    projectId,
    projectName,
    startMeasure,
    endMeasure,
    startSeconds,
    endSeconds,
    stabilityDays: round4(clamp(raw.stabilityDays, 0.01, MAX_STABILITY_DAYS)),
    difficulty: round4(clamp(raw.difficulty, 1, 10)),
    reps: Math.round(raw.reps),
    lapses: Math.round(raw.lapses),
    state: raw.state as FsrsCardState,
    lastAccuracyPercent: clamp(Math.round(raw.lastAccuracyPercent), 0, 100),
    lastReviewedAt: Math.round(raw.lastReviewedAt),
    dueAt: Math.round(raw.dueAt),
  };
}

export function sanitizeFsrsStore(raw: unknown): FsrsMeasureCard[] {
  if (!Array.isArray(raw)) return [];

  const deduped = new Map<string, FsrsMeasureCard>();
  for (const item of raw) {
    const card = sanitizeCard(item);
    if (!card) continue;
    const existing = deduped.get(card.cardId);
    if (!existing || card.lastReviewedAt >= existing.lastReviewedAt) {
      deduped.set(card.cardId, card);
    }
  }

  const cards = Array.from(deduped.values());
  if (cards.length <= MAX_FSRS_CARDS) {
    return cards;
  }

  return cards
    .sort(
      (a, b) =>
        b.lastReviewedAt - a.lastReviewedAt ||
        a.dueAt - b.dueAt ||
        a.cardId.localeCompare(b.cardId),
    )
    .slice(0, MAX_FSRS_CARDS);
}

let pendingWrite: Promise<void> = Promise.resolve();

function enqueueFsrsMutation<T>(task: () => Promise<T>): Promise<T> {
  const operation = pendingWrite.catch(() => undefined).then(task);
  pendingWrite = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

export async function loadFsrsCards(projectId?: string): Promise<FsrsMeasureCard[]> {
  await pendingWrite.catch(() => undefined);
  const stored = await getDbSetting<unknown>(FSRS_REVIEW_DB_KEY);
  const cards = sanitizeFsrsStore(stored);
  if (projectId === undefined) return cards;
  return cards.filter((card) => card.projectId === projectId);
}

export async function listDueFsrsCards(
  projectId?: string,
  nowMs = Date.now(),
): Promise<FsrsMeasureCard[]> {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const cards = await loadFsrsCards(projectId);
  return cards
    .filter((card) => card.dueAt <= safeNowMs)
    .sort(
      (a, b) =>
        a.dueAt - b.dueAt ||
        a.lastAccuracyPercent - b.lastAccuracyPercent ||
        a.startMeasure - b.startMeasure,
    );
}

export async function recordMeasureHeatmapToFsrs(input: {
  projectId: string;
  projectName: string;
  measureStats: readonly MeasurePracticeStats[];
  nowMs?: number;
}): Promise<FsrsMeasureCard[]> {
  const projectId = input.projectId.trim();
  if (projectId.length === 0) return [];
  const projectName = input.projectName.trim().length > 0 ? input.projectName : projectId;
  const nowMs = input.nowMs ?? Date.now();

  return enqueueFsrsMutation(async () => {
    const stored = await getDbSetting<unknown>(FSRS_REVIEW_DB_KEY);
    const existingCards = sanitizeFsrsStore(stored);
    const cardMap = new Map<string, FsrsMeasureCard>();
    for (const card of existingCards) {
      cardMap.set(card.cardId, card);
    }

    const playedByMeasure = new Map<number, MeasurePracticeStats>();
    const allByMeasure = new Map<number, MeasurePracticeStats>();
    for (const stat of input.measureStats) {
      allByMeasure.set(stat.measureNumber, stat);
      if (stat.status !== "unplayed") {
        playedByMeasure.set(stat.measureNumber, stat);
      }
    }

    const reviewedCardIds = new Set<string>();
    let mutated = false;

    const weakSpans = buildWeakMeasureQueue(input.measureStats);
    for (const span of weakSpans) {
      const cardId = makeFsrsCardId(projectId, span.startMeasure, span.endMeasure);
      const previous = cardMap.get(cardId) ?? null;
      const rating = accuracyToFsrsRating(span.accuracyPercent);
      const scheduled = scheduleFsrsCard(
        previous,
        {
          projectId,
          projectName,
          startMeasure: span.startMeasure,
          endMeasure: span.endMeasure,
          startSeconds: span.startSeconds,
          endSeconds: span.endSeconds,
        },
        rating,
        span.accuracyPercent,
        nowMs,
      );
      cardMap.set(cardId, scheduled);
      reviewedCardIds.add(cardId);
      mutated = true;
    }

    for (const card of existingCards) {
      if (card.projectId !== projectId) continue;
      if (reviewedCardIds.has(card.cardId)) continue;

      let accuracySum = 0;
      let playedCount = 0;
      for (let measure = card.startMeasure; measure <= card.endMeasure; measure += 1) {
        const played = playedByMeasure.get(measure);
        if (played) {
          accuracySum += played.accuracyPercent;
          playedCount += 1;
        }
      }
      if (playedCount === 0) continue;

      const avgAccuracy = Math.round(accuracySum / playedCount);
      const startStat = allByMeasure.get(card.startMeasure);
      const endStat = allByMeasure.get(card.endMeasure);
      const startSeconds = startStat ? startStat.startSeconds : card.startSeconds;
      const endSeconds = endStat ? endStat.endSeconds : card.endSeconds;
      const rating = accuracyToFsrsRating(avgAccuracy);

      const scheduled = scheduleFsrsCard(
        card,
        {
          projectId,
          projectName,
          startMeasure: card.startMeasure,
          endMeasure: card.endMeasure,
          startSeconds,
          endSeconds,
        },
        rating,
        avgAccuracy,
        nowMs,
      );
      cardMap.set(card.cardId, scheduled);
      reviewedCardIds.add(card.cardId);
      mutated = true;
    }

    const nextCards = sanitizeFsrsStore(Array.from(cardMap.values()));
    if (mutated) {
      await saveDbSetting(FSRS_REVIEW_DB_KEY, nextCards);
    }

    return nextCards
      .filter((card) => card.projectId === projectId)
      .sort((a, b) => a.dueAt - b.dueAt || a.startMeasure - b.startMeasure);
  });
}

export async function removeFsrsCard(cardId: string): Promise<FsrsMeasureCard[]> {
  return enqueueFsrsMutation(async () => {
    const stored = await getDbSetting<unknown>(FSRS_REVIEW_DB_KEY);
    const existingCards = sanitizeFsrsStore(stored);
    const nextCards = existingCards.filter((card) => card.cardId !== cardId);
    await saveDbSetting(FSRS_REVIEW_DB_KEY, nextCards);
    return nextCards;
  });
}

export async function clearProjectFsrsCards(projectId: string): Promise<void> {
  await enqueueFsrsMutation(async () => {
    const stored = await getDbSetting<unknown>(FSRS_REVIEW_DB_KEY);
    const existingCards = sanitizeFsrsStore(stored);
    const nextCards = existingCards.filter((card) => card.projectId !== projectId);
    await saveDbSetting(FSRS_REVIEW_DB_KEY, nextCards);
  });
}
