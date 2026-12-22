import { describe, expect, it } from "vitest";
import {
  appendPendingReviewHit,
  clearPendingReviewHits,
  createReviewLedger,
  finishPendingReview,
} from "./lessonHudState";

describe("lesson review hit ledger", () => {
  it("keeps the last completed review through a new run clear", () => {
    const ledger = createReviewLedger<string>();
    appendPendingReviewHit(ledger, "first miss");
    const completed = finishPendingReview(ledger);

    appendPendingReviewHit(ledger, "next run hit");
    clearPendingReviewHits(ledger);

    expect(ledger.pending).toEqual([]);
    expect(ledger.completed).toBe(completed);
    expect(ledger.completed).toEqual(["first miss"]);
  });

  it("snapshots hits only on finish and replaces the previous review then", () => {
    const ledger = createReviewLedger<string>();
    appendPendingReviewHit(ledger, "first miss");
    const first = finishPendingReview(ledger);
    appendPendingReviewHit(ledger, "second miss");

    expect(ledger.completed).toBe(first);
    expect(ledger.completed).toEqual(["first miss"]);
    expect(finishPendingReview(ledger)).toEqual(["second miss"]);
    expect(ledger.completed).not.toBe(first);
  });
});
