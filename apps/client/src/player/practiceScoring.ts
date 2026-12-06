export type PlayAlongPracticeMode = "wait" | "flow" | "perform";

export type NoteTimingGrade = "exact" | "early" | "late" | "missed" | "wrong";

export interface MeasureSpan {
  measureNumber: number;
  startSeconds: number;
  endSeconds: number;
}

export interface GradedNoteEvent {
  noteId: string;
  pitch: number;
  hand: "left" | "right";
  expectedTimeSeconds: number;
  actualTimeSeconds: number | null;
  offsetMs: number | null;
  grade: NoteTimingGrade;
  measureNumber: number;
}

export interface MeasurePracticeStats {
  measureNumber: number;
  startSeconds: number;
  endSeconds: number;
  totalNotes: number;
  exactCount: number;
  earlyLateCount: number;
  missedCount: number;
  wrongCount: number;
  accuracyPercent: number;
  status: "good" | "warn" | "weak" | "unplayed";
}

export interface PracticeRunSummary {
  mode: "flow" | "perform";
  totalExpected: number;
  hitCount: number;
  exactCount: number;
  earlyCount: number;
  lateCount: number;
  missedCount: number;
  wrongCount: number;
  pitchAccuracyPercent: number;
  rhythmAccuracyPercent: number;
  meanOffsetMs: number;
  weakMeasures: number[];
  completedAt: number;
}

export interface TempoRampConfig {
  enabled: boolean;
  startSpeed: number;
  targetSpeed: number;
  stepSpeed: number;
  requiredCleanPasses: number;
}

export interface TempoRampState {
  active: boolean;
  currentSpeed: number;
  targetSpeed: number;
  cleanStreak: number;
  requiredCleanPasses: number;
  lastPassClean: boolean | null;
  reachedTarget: boolean;
}

export interface WeakMeasureRange {
  startMeasure: number;
  endMeasure: number;
  startSeconds: number;
  endSeconds: number;
  accuracyPercent: number;
}

export const DEFAULT_TEMPO_RAMP_CONFIG: TempoRampConfig = {
  enabled: false,
  startSpeed: 0.6,
  targetSpeed: 1.0,
  stepSpeed: 0.05,
  requiredCleanPasses: 2,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeTimingWindowsMs(
  bpm: number,
  speed: number,
): { exactWindowMs: number; toleranceWindowMs: number } {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const effectiveBpm = Math.max(20, safeBpm * Math.max(0.25, safeSpeed));
  const beatMs = 60000 / effectiveBpm;
  const exactWindowMs = clamp(Math.round(beatMs * 0.16), 65, 120);
  const toleranceWindowMs = clamp(Math.round(beatMs * 0.45), 180, 340);
  return { exactWindowMs, toleranceWindowMs };
}

export function gradeTimingOffsetMs(
  offsetMs: number,
  exactWindowMs: number,
  toleranceWindowMs: number,
): "exact" | "early" | "late" | null {
  if (!Number.isFinite(offsetMs)) return null;
  if (Math.abs(offsetMs) <= exactWindowMs) return "exact";
  if (offsetMs < -exactWindowMs && offsetMs >= -toleranceWindowMs) return "early";
  if (offsetMs > exactWindowMs && offsetMs <= toleranceWindowMs) return "late";
  return null;
}

export function resolveMeasureNumberForTime(
  measures: readonly MeasureSpan[],
  timeSeconds: number,
): number {
  if (measures.length === 0) return 1;

  for (const measure of measures) {
    if (timeSeconds >= measure.startSeconds && timeSeconds < measure.endSeconds) {
      return measure.measureNumber;
    }
  }

  let earliest = measures[0]!;
  let latest = measures[0]!;
  let nearest = measures[0]!;
  let nearestDist = Infinity;

  for (const measure of measures) {
    if (measure.startSeconds < earliest.startSeconds) earliest = measure;
    if (measure.endSeconds > latest.endSeconds) latest = measure;

    const dist =
      timeSeconds < measure.startSeconds
        ? measure.startSeconds - timeSeconds
        : timeSeconds > measure.endSeconds
          ? timeSeconds - measure.endSeconds
          : 0;
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = measure;
    }
  }

  if (timeSeconds < earliest.startSeconds) return earliest.measureNumber;
  if (timeSeconds >= latest.endSeconds) return latest.measureNumber;
  return nearest.measureNumber;
}

export function computeMeasureHeatmap(
  measures: readonly MeasureSpan[],
  gradedNotes: readonly GradedNoteEvent[],
  waitErrorsByMeasure?: ReadonlyMap<number, number>,
): MeasurePracticeStats[] {
  const grouped = new Map<
    number,
    {
      totalNotes: number;
      exactCount: number;
      earlyLateCount: number;
      missedCount: number;
      wrongCount: number;
    }
  >();

  for (const event of gradedNotes) {
    let bucket = grouped.get(event.measureNumber);
    if (!bucket) {
      bucket = {
        totalNotes: 0,
        exactCount: 0,
        earlyLateCount: 0,
        missedCount: 0,
        wrongCount: 0,
      };
      grouped.set(event.measureNumber, bucket);
    }

    if (event.grade === "exact") {
      bucket.totalNotes += 1;
      bucket.exactCount += 1;
    } else if (event.grade === "early" || event.grade === "late") {
      bucket.totalNotes += 1;
      bucket.earlyLateCount += 1;
    } else if (event.grade === "missed") {
      bucket.totalNotes += 1;
      bucket.missedCount += 1;
    } else if (event.grade === "wrong") {
      bucket.wrongCount += 1;
    }
  }

  return measures.map((measure) => {
    const bucket = grouped.get(measure.measureNumber);
    const totalNotes = bucket?.totalNotes ?? 0;
    const exactCount = bucket?.exactCount ?? 0;
    const earlyLateCount = bucket?.earlyLateCount ?? 0;
    const missedCount = bucket?.missedCount ?? 0;
    const extraWaitErrors = Math.max(0, waitErrorsByMeasure?.get(measure.measureNumber) ?? 0);
    const wrongCount = (bucket?.wrongCount ?? 0) + extraWaitErrors;

    if (totalNotes === 0 && wrongCount === 0) {
      return {
        measureNumber: measure.measureNumber,
        startSeconds: measure.startSeconds,
        endSeconds: measure.endSeconds,
        totalNotes: 0,
        exactCount: 0,
        earlyLateCount: 0,
        missedCount: 0,
        wrongCount: 0,
        accuracyPercent: 100,
        status: "unplayed",
      };
    }

    const weightedScore = exactCount * 1.0 + earlyLateCount * 0.7;
    const denominator = totalNotes + wrongCount;
    const accuracyPercent = denominator > 0
      ? clamp(Math.round((weightedScore / denominator) * 100), 0, 100)
      : 100;

    const status: MeasurePracticeStats["status"] =
      accuracyPercent >= 85 ? "good" : accuracyPercent >= 60 ? "warn" : "weak";

    return {
      measureNumber: measure.measureNumber,
      startSeconds: measure.startSeconds,
      endSeconds: measure.endSeconds,
      totalNotes,
      exactCount,
      earlyLateCount,
      missedCount,
      wrongCount,
      accuracyPercent,
      status,
    };
  });
}

export function buildPracticeRunSummary(
  mode: "flow" | "perform",
  gradedNotes: readonly GradedNoteEvent[],
  wrongCount: number,
  measureStats: readonly MeasurePracticeStats[],
  completedAt: number = Date.now(),
): PracticeRunSummary {
  const safeWrongCount = Math.max(0, Math.round(wrongCount));
  let totalExpected = 0;
  let exactCount = 0;
  let earlyCount = 0;
  let lateCount = 0;
  let missedCount = 0;
  let offsetSum = 0;
  let offsetCount = 0;

  for (const event of gradedNotes) {
    if (event.grade === "wrong") continue;
    totalExpected += 1;
    if (event.grade === "exact") {
      exactCount += 1;
    } else if (event.grade === "early") {
      earlyCount += 1;
    } else if (event.grade === "late") {
      lateCount += 1;
    } else if (event.grade === "missed") {
      missedCount += 1;
    }

    if (
      (event.grade === "exact" || event.grade === "early" || event.grade === "late") &&
      event.offsetMs !== null &&
      Number.isFinite(event.offsetMs)
    ) {
      offsetSum += event.offsetMs;
      offsetCount += 1;
    }
  }

  const hitCount = exactCount + earlyCount + lateCount;
  const pitchDenominator = totalExpected + safeWrongCount;
  const pitchAccuracyPercent = pitchDenominator > 0
    ? clamp(Math.round((hitCount / pitchDenominator) * 100), 0, 100)
    : 100;

  const rhythmAccuracyPercent = totalExpected > 0
    ? clamp(Math.round(((exactCount + (earlyCount + lateCount) * 0.5) / totalExpected) * 100), 0, 100)
    : 100;

  const rawMeanOffset = offsetCount > 0 ? Math.round(offsetSum / offsetCount) : 0;
  const meanOffsetMs = rawMeanOffset === 0 ? 0 : rawMeanOffset;

  const weakMeasures = measureStats
    .filter((m) => m.status === "weak" || m.status === "warn")
    .slice()
    .sort((a, b) => a.accuracyPercent - b.accuracyPercent || a.measureNumber - b.measureNumber)
    .map((m) => m.measureNumber);

  return {
    mode,
    totalExpected,
    hitCount,
    exactCount,
    earlyCount,
    lateCount,
    missedCount,
    wrongCount: safeWrongCount,
    pitchAccuracyPercent,
    rhythmAccuracyPercent,
    meanOffsetMs,
    weakMeasures,
    completedAt,
  };
}

export function createInitialTempoRampState(
  config: TempoRampConfig,
  currentSpeed: number,
): TempoRampState {
  const requiredCleanPasses = Math.max(1, Math.round(config.requiredCleanPasses));
  const chosenSpeed = config.enabled ? config.startSpeed : currentSpeed;
  const safeSpeed = Number.isFinite(chosenSpeed) && chosenSpeed > 0 ? chosenSpeed : 1;
  const safeTarget = Number.isFinite(config.targetSpeed) && config.targetSpeed > 0 ? config.targetSpeed : 1;

  return {
    active: config.enabled,
    currentSpeed: safeSpeed,
    targetSpeed: safeTarget,
    cleanStreak: 0,
    requiredCleanPasses,
    lastPassClean: null,
    reachedTarget: safeSpeed >= safeTarget - 1e-6,
  };
}

export function advanceTempoRamp(
  state: TempoRampState,
  config: TempoRampConfig,
  passWasClean: boolean,
): { nextState: TempoRampState; speedChanged: boolean } {
  if (!config.enabled || !state.active) {
    return { nextState: state, speedChanged: false };
  }

  const requiredCleanPasses = Math.max(1, Math.round(config.requiredCleanPasses));

  if (!passWasClean) {
    return {
      nextState: {
        ...state,
        cleanStreak: 0,
        requiredCleanPasses,
        lastPassClean: false,
      },
      speedChanged: false,
    };
  }

  const incrementedStreak = state.cleanStreak + 1;
  if (incrementedStreak >= requiredCleanPasses) {
    const nextSpeed = Math.max(
      state.currentSpeed,
      Math.min(config.targetSpeed, Math.round((state.currentSpeed + config.stepSpeed) * 100) / 100),
    );
    const speedChanged = nextSpeed > state.currentSpeed + 1e-6;
    const reachedTarget = nextSpeed >= config.targetSpeed - 1e-6;
    return {
      nextState: {
        ...state,
        currentSpeed: nextSpeed,
        targetSpeed: config.targetSpeed,
        cleanStreak: 0,
        requiredCleanPasses,
        lastPassClean: true,
        reachedTarget,
      },
      speedChanged,
    };
  }

  return {
    nextState: {
      ...state,
      cleanStreak: incrementedStreak,
      requiredCleanPasses,
      lastPassClean: true,
    },
    speedChanged: false,
  };
}

export function buildWeakMeasureQueue(
  measureStats: readonly MeasurePracticeStats[],
  maxGapToMerge = 1,
): WeakMeasureRange[] {
  const safeGap = Math.max(0, Math.round(maxGapToMerge));
  const candidates = measureStats
    .filter((m) => m.status === "weak" || m.status === "warn")
    .slice()
    .sort((a, b) => a.measureNumber - b.measureNumber);

  if (candidates.length === 0) return [];

  interface Group {
    startMeasure: number;
    endMeasure: number;
    startSeconds: number;
    endSeconds: number;
    accuracySum: number;
    count: number;
  }

  const groups: Group[] = [];
  for (const measure of candidates) {
    const prev = groups[groups.length - 1];
    if (prev && measure.measureNumber - prev.endMeasure <= safeGap + 1) {
      prev.endMeasure = measure.measureNumber;
      prev.endSeconds = Math.max(prev.endSeconds, measure.endSeconds);
      prev.accuracySum += measure.accuracyPercent;
      prev.count += 1;
    } else {
      groups.push({
        startMeasure: measure.measureNumber,
        endMeasure: measure.measureNumber,
        startSeconds: measure.startSeconds,
        endSeconds: measure.endSeconds,
        accuracySum: measure.accuracyPercent,
        count: 1,
      });
    }
  }

  return groups
    .map((group) => ({
      startMeasure: group.startMeasure,
      endMeasure: group.endMeasure,
      startSeconds: group.startSeconds,
      endSeconds: group.endSeconds,
      accuracyPercent: Math.round(group.accuracySum / group.count),
    }))
    .sort((a, b) => a.accuracyPercent - b.accuracyPercent || a.startMeasure - b.startMeasure);
}
