export type ReviewLedger<T> = {
  pending: T[];
  completed: T[];
};

export function createReviewLedger<T>(): ReviewLedger<T> {
  return { pending: [], completed: [] };
}

export function appendPendingReviewHit<T>(ledger: ReviewLedger<T>, hit: T) {
  ledger.pending.push(hit);
}

export function clearPendingReviewHits<T>(ledger: ReviewLedger<T>) {
  ledger.pending = [];
}

export function finishPendingReview<T>(ledger: ReviewLedger<T>) {
  ledger.completed = ledger.pending;
  ledger.pending = [];
  return ledger.completed;
}
