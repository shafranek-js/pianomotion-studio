import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeasurePracticeStats } from "./practiceScoring.ts";
import {
  accuracyToFsrsRating,
  clearProjectFsrsCards,
  computeFsrsRetrievability,
  FSRS_REVIEW_DB_KEY,
  listDueFsrsCards,
  loadFsrsCards,
  MAX_FSRS_CARDS,
  recordMeasureHeatmapToFsrs,
  removeFsrsCard,
  sanitizeFsrsStore,
  scheduleFsrsCard,
  type FsrsCardSeed,
  type FsrsMeasureCard,
} from "./fsrsReviewStore.ts";

const settingsMap = new Map<string, unknown>();

const { getDbSetting, saveDbSetting } = vi.hoisted(() => ({
  getDbSetting: vi.fn(),
  saveDbSetting: vi.fn(),
}));

vi.mock("../storage/index.ts", () => ({ getDbSetting, saveDbSetting }));

const MS_PER_DAY = 86_400_000;
const BASE_TIME = 1_750_000_000_000;

const SEED: FsrsCardSeed = {
  projectId: "proj-chopin",
  projectName: "Nocturne Op. 9 No. 2",
  startMeasure: 5,
  endMeasure: 8,
  startSeconds: 12.0,
  endSeconds: 20.5,
};

function makeMeasureStat(
  measureNumber: number,
  accuracyPercent: number,
  status?: MeasurePracticeStats["status"],
): MeasurePracticeStats {
  const derivedStatus: MeasurePracticeStats["status"] =
    status ?? (accuracyPercent >= 85 ? "good" : accuracyPercent >= 60 ? "warn" : "weak");
  return {
    measureNumber,
    startSeconds: (measureNumber - 1) * 2,
    endSeconds: measureNumber * 2,
    totalNotes: derivedStatus === "unplayed" ? 0 : 4,
    exactCount: derivedStatus === "unplayed" ? 0 : Math.round((accuracyPercent / 100) * 4),
    earlyLateCount: 0,
    missedCount: derivedStatus === "unplayed" ? 0 : Math.max(0, 4 - Math.round((accuracyPercent / 100) * 4)),
    wrongCount: 0,
    accuracyPercent,
    status: derivedStatus,
  };
}

describe("fsrsReviewStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsMap.clear();
    getDbSetting.mockImplementation(async (key: string) => settingsMap.get(key) ?? null);
    saveDbSetting.mockImplementation(async (key: string, value: unknown) => {
      settingsMap.set(key, structuredClone(value));
    });
  });

  describe("accuracyToFsrsRating", () => {
    it("maps accuracy thresholds to canonical FSRS ratings 1..4", () => {
      expect(accuracyToFsrsRating(0)).toBe(1);
      expect(accuracyToFsrsRating(59.9)).toBe(1);
      expect(accuracyToFsrsRating(60)).toBe(2);
      expect(accuracyToFsrsRating(74.9)).toBe(2);
      expect(accuracyToFsrsRating(75)).toBe(3);
      expect(accuracyToFsrsRating(92.9)).toBe(3);
      expect(accuracyToFsrsRating(93)).toBe(4);
      expect(accuracyToFsrsRating(100)).toBe(4);
      expect(accuracyToFsrsRating(Number.NaN)).toBe(1);
    });
  });

  describe("computeFsrsRetrievability", () => {
    it("follows the FSRS-6 power decay curve clamped to [0, 1]", () => {
      expect(computeFsrsRetrievability(0, 2.3065)).toBe(1);
      expect(computeFsrsRetrievability(-5, 2.3065)).toBe(1);

      const atOneStability = computeFsrsRetrievability(2.0, 2.0);
      expect(atOneStability).toBeCloseTo(9 / 10, 6);

      const r1 = computeFsrsRetrievability(1, 5);
      const r5 = computeFsrsRetrievability(5, 5);
      const r20 = computeFsrsRetrievability(20, 5);
      expect(r1).toBeGreaterThan(r5);
      expect(r5).toBeGreaterThan(r20);
      expect(r20).toBeGreaterThan(0);
      expect(r1).toBeLessThanOrEqual(1);
    });
  });

  describe("scheduleFsrsCard", () => {
    it("initializes new cards with canonical FSRS stabilities and due intervals", () => {
      const again = scheduleFsrsCard(null, SEED, 1, 40, BASE_TIME);
      expect(again.cardId).toBe("proj-chopin::5-8");
      expect(again.stabilityDays).toBeCloseTo(0.212, 4);
      expect(again.state).toBe("relearning");
      expect(again.reps).toBe(1);
      expect(again.lapses).toBe(1);
      expect(again.dueAt).toBe(BASE_TIME + 10 * 60 * 1000);

      const hard = scheduleFsrsCard(null, SEED, 2, 68, BASE_TIME);
      expect(hard.stabilityDays).toBeCloseTo(1.2931, 4);
      expect(hard.state).toBe("learning");
      expect(hard.lapses).toBe(0);
      expect(hard.dueAt).toBe(BASE_TIME + Math.round(1.2931 * 0.9 * MS_PER_DAY));

      const good = scheduleFsrsCard(null, SEED, 3, 88, BASE_TIME);
      expect(good.stabilityDays).toBeCloseTo(2.3065, 4);
      expect(good.state).toBe("review");
      expect(good.dueAt).toBe(BASE_TIME + Math.round(2.3065 * 0.9 * MS_PER_DAY));

      const easy = scheduleFsrsCard(null, SEED, 4, 98, BASE_TIME);
      expect(easy.stabilityDays).toBeCloseTo(8.2956, 4);
      expect(easy.state).toBe("review");
      expect(easy.dueAt).toBe(BASE_TIME + Math.round(8.2956 * 0.9 * MS_PER_DAY));
    });

    it("grows stability strictly on Good/Easy recalls and orders Hard < Good < Easy", () => {
      const initial = scheduleFsrsCard(null, SEED, 3, 85, BASE_TIME);
      const reviewTime = BASE_TIME + 2 * MS_PER_DAY;

      const afterHard = scheduleFsrsCard(initial, SEED, 2, 70, reviewTime);
      const afterGood = scheduleFsrsCard(initial, SEED, 3, 88, reviewTime);
      const afterEasy = scheduleFsrsCard(initial, SEED, 4, 97, reviewTime);

      expect(afterGood.stabilityDays).toBeGreaterThan(initial.stabilityDays);
      expect(afterEasy.stabilityDays).toBeGreaterThan(afterGood.stabilityDays);
      expect(afterGood.stabilityDays).toBeGreaterThan(afterHard.stabilityDays);
      expect(afterEasy.dueAt).toBeGreaterThan(afterGood.dueAt);
      expect(afterGood.dueAt).toBeGreaterThan(afterHard.dueAt);

      expect(afterHard.difficulty).toBeGreaterThan(initial.difficulty);
      expect(afterGood.difficulty).toBeLessThan(initial.difficulty);
      expect(afterEasy.difficulty).toBeLessThan(afterGood.difficulty);
      expect(afterGood.reps).toBe(2);
      expect(afterGood.lapses).toBe(0);
    });

    it("handles Again lapses by shrinking stability, incrementing lapses, and scheduling 10-minute relearning", () => {
      let card = scheduleFsrsCard(null, SEED, 4, 96, BASE_TIME);
      const reviewTime = BASE_TIME + 5 * MS_PER_DAY;
      card = scheduleFsrsCard(card, SEED, 1, 42, reviewTime);

      expect(card.state).toBe("relearning");
      expect(card.lapses).toBe(1);
      expect(card.reps).toBe(2);
      expect(card.stabilityDays).toBeLessThanOrEqual(1.5);
      expect(card.stabilityDays).toBeGreaterThanOrEqual(0.15);
      expect(card.dueAt).toBe(reviewTime + 10 * 60 * 1000);
      expect(card.lastAccuracyPercent).toBe(42);
    });

    it("keeps difficulty strictly bounded in [1, 10] across repeated extremes", () => {
      let hardCard = scheduleFsrsCard(null, SEED, 1, 20, BASE_TIME);
      let easyCard = scheduleFsrsCard(null, SEED, 4, 100, BASE_TIME);

      for (let i = 1; i <= 25; i += 1) {
        hardCard = scheduleFsrsCard(hardCard, SEED, 1, 15, BASE_TIME + i * 600_000);
        easyCard = scheduleFsrsCard(easyCard, SEED, 4, 100, BASE_TIME + i * MS_PER_DAY);
        expect(hardCard.difficulty).toBeGreaterThanOrEqual(1);
        expect(hardCard.difficulty).toBeLessThanOrEqual(10);
        expect(easyCard.difficulty).toBeGreaterThanOrEqual(1);
        expect(easyCard.difficulty).toBeLessThanOrEqual(10);
      }

      expect(hardCard.difficulty).toBe(10);
      expect(easyCard.difficulty).toBe(1);
    });

    it("damps same-day repeated reviews of an existing review card so stability does not explode", () => {
      let card = scheduleFsrsCard(null, SEED, 3, 88, BASE_TIME);
      const initialStability = card.stabilityDays;
      for (let i = 1; i <= 5; i += 1) {
        card = scheduleFsrsCard(card, SEED, 3, 90, BASE_TIME + i * 60_000);
      }
      expect(card.stabilityDays).toBeGreaterThan(initialStability);
      expect(card.stabilityDays).toBeLessThan(initialStability * 1.5);
    });
  });

  describe("sanitizeFsrsStore", () => {
    it("drops malformed entries, deduplicates cardIds, and caps at MAX_FSRS_CARDS", () => {
      const valid = scheduleFsrsCard(null, SEED, 2, 70, BASE_TIME);
      const newerDuplicate: FsrsMeasureCard = {
        ...valid,
        lastAccuracyPercent: 95,
        lastReviewedAt: BASE_TIME + 5000,
      };

      const sanitized = sanitizeFsrsStore([
        null,
        "corrupt",
        { cardId: "bad::1-1", projectId: "" },
        { ...valid, stabilityDays: -1 },
        { ...valid, state: "bogus" },
        { ...valid, startMeasure: 0 },
        { ...valid, difficulty: Number.NaN },
        valid,
        newerDuplicate,
      ]);

      expect(sanitized).toHaveLength(1);
      expect(sanitized[0]?.lastAccuracyPercent).toBe(95);
      expect(sanitized[0]?.lastReviewedAt).toBe(BASE_TIME + 5000);

      // Non-array fallback
      expect(sanitizeFsrsStore({ broken: true })).toEqual([]);

      // Capping above MAX_FSRS_CARDS keeps most recently reviewed cards
      const oversized: FsrsMeasureCard[] = [];
      for (let i = 1; i <= MAX_FSRS_CARDS + 25; i += 1) {
        oversized.push({
          ...valid,
          cardId: `proj::${i}-${i}`,
          projectId: "proj",
          startMeasure: i,
          endMeasure: i,
          lastReviewedAt: BASE_TIME + i * 1000,
          dueAt: BASE_TIME + i * 2000,
        });
      }
      const capped = sanitizeFsrsStore(oversized);
      expect(capped).toHaveLength(MAX_FSRS_CARDS);
      expect(capped[0]?.startMeasure).toBe(MAX_FSRS_CARDS + 25);
      expect(capped.some((c) => c.startMeasure === 1)).toBe(false);
    });
  });

  describe("IndexedDB persistence & heatmap integration", () => {
    it("records weak spans, promotes previously weak cards on mastery, lists due cards, and removes/clears cards", async () => {
      // Session 1: M2 (50% weak) & M3 (65% warn) merge into [2..3]; M8 (40% weak) separate.
      const session1Stats: MeasurePracticeStats[] = [
        makeMeasureStat(1, 100),
        makeMeasureStat(2, 50),
        makeMeasureStat(3, 65),
        makeMeasureStat(4, 100),
        makeMeasureStat(5, 100),
        makeMeasureStat(6, 100),
        makeMeasureStat(7, 100),
        makeMeasureStat(8, 40),
      ];

      const afterSession1 = await recordMeasureHeatmapToFsrs({
        projectId: "proj-1",
        projectName: "Prelude in C",
        measureStats: session1Stats,
        nowMs: BASE_TIME,
      });

      expect(saveDbSetting).toHaveBeenCalledWith(FSRS_REVIEW_DB_KEY, expect.any(Array));
      expect(afterSession1).toHaveLength(2);

      const span23 = afterSession1.find((c) => c.cardId === "proj-1::2-3");
      const span8 = afterSession1.find((c) => c.cardId === "proj-1::8-8");
      expect(span23).toBeDefined();
      expect(span8).toBeDefined();
      // Both < 60% avg -> rating 1 (Again) -> 10 min relearning
      expect(span23?.state).toBe("relearning");
      expect(span8?.state).toBe("relearning");
      expect(span8?.lastAccuracyPercent).toBe(40);
      expect(span23?.lastAccuracyPercent).toBe(58);

      // 5 minutes later: nothing due yet
      expect(await listDueFsrsCards("proj-1", BASE_TIME + 5 * 60 * 1000)).toEqual([]);

      // 15 minutes later: both due, sorted by dueAt asc then lowest accuracy first (span8 before span23)
      const due15Min = await listDueFsrsCards("proj-1", BASE_TIME + 15 * 60 * 1000);
      expect(due15Min.map((c) => c.cardId)).toEqual(["proj-1::8-8", "proj-1::2-3"]);

      // Session 2 (20 min later): user plays measures 2 & 3 at 96% (mastered!) and leaves M8 unplayed
      const session2Time = BASE_TIME + 20 * 60 * 1000;
      const session2Stats: MeasurePracticeStats[] = [
        makeMeasureStat(2, 95),
        makeMeasureStat(3, 97),
        makeMeasureStat(8, 100, "unplayed"),
      ];

      const afterSession2 = await recordMeasureHeatmapToFsrs({
        projectId: "proj-1",
        projectName: "Prelude in C",
        measureStats: session2Stats,
        nowMs: session2Time,
      });

      const promoted23 = afterSession2.find((c) => c.cardId === "proj-1::2-3")!;
      const untouched8 = afterSession2.find((c) => c.cardId === "proj-1::8-8")!;

      // Span 2-3 was promoted from relearning -> review with higher stability & future dueAt
      expect(promoted23.state).toBe("review");
      expect(promoted23.reps).toBe(2);
      expect(promoted23.lastAccuracyPercent).toBe(96);
      expect(promoted23.stabilityDays).toBeGreaterThan(span23!.stabilityDays);
      expect(promoted23.dueAt).toBeGreaterThan(session2Time + 5 * 60 * 60 * 1000);

      // Unplayed span 8 was NOT falsely promoted
      expect(untouched8.reps).toBe(1);
      expect(untouched8.dueAt).toBe(span8!.dueAt);

      // Only span 8 is still due at session2Time
      const dueAfterSession2 = await listDueFsrsCards("proj-1", session2Time);
      expect(dueAfterSession2.map((c) => c.cardId)).toEqual(["proj-1::8-8"]);

      // Add a second project card to verify isolation during remove/clear
      await recordMeasureHeatmapToFsrs({
        projectId: "proj-2",
        projectName: "Sonata",
        measureStats: [makeMeasureStat(1, 50)],
        nowMs: session2Time,
      });

      const remainingAfterRemove = await removeFsrsCard("proj-1::8-8");
      expect(remainingAfterRemove.map((c) => c.cardId).sort()).toEqual([
        "proj-1::2-3",
        "proj-2::1-1",
      ]);

      await clearProjectFsrsCards("proj-1");
      expect(await loadFsrsCards("proj-1")).toEqual([]);
      expect((await loadFsrsCards("proj-2")).map((c) => c.cardId)).toEqual(["proj-2::1-1"]);
    });

    it("serializes concurrent recordMeasureHeatmapToFsrs calls without losing writes", async () => {
      let releaseFirst!: () => void;
      let saveCalls = 0;

      saveDbSetting.mockImplementation(async (key: string, value: unknown) => {
        saveCalls += 1;
        if (saveCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        settingsMap.set(key, structuredClone(value));
      });

      const first = recordMeasureHeatmapToFsrs({
        projectId: "proj-a",
        projectName: "A",
        measureStats: [makeMeasureStat(1, 45)],
        nowMs: BASE_TIME,
      });
      const second = recordMeasureHeatmapToFsrs({
        projectId: "proj-b",
        projectName: "B",
        measureStats: [makeMeasureStat(4, 55)],
        nowMs: BASE_TIME + 1000,
      });

      await vi.waitFor(() => expect(saveCalls).toBe(1));
      releaseFirst();
      await Promise.all([first, second]);

      const all = await loadFsrsCards();
      expect(all.map((c) => c.cardId).sort()).toEqual(["proj-a::1-1", "proj-b::4-4"]);
    });
  });
});
