import type { FingeringAssignment, FingeringPlan, Note, SongDocument } from "@handthesia/contracts";

export interface PreservedFingeringResult {
  document: SongDocument;
  fingeringPlan: FingeringPlan;
  preservedCount: number;
  totalManualCount: number;
}

interface ManualIntentEntry {
  note: Note;
  assignment: FingeringAssignment;
  hasManualFinger: boolean;
  hasManualGliss: boolean;
}

const EXACT_TIME_TOLERANCE_SECONDS = 0.035;
const SHIFTED_MATCH_MAX_DELTA_SECONDS = 12.0;
const MAX_LCS_CELLS = 200_000;

function isManualIntent(assignment: FingeringAssignment): {
  hasManualFinger: boolean;
  hasManualGliss: boolean;
} {
  const hasManualFinger =
    assignment.fingerMode === "manual" &&
    assignment.disposition === "played" &&
    assignment.finger !== null;
  const hasManualGliss = assignment.glissMode === "manual";
  return { hasManualFinger, hasManualGliss };
}

function sortNotesMusically<T extends { note: Note }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.note.startSeconds !== b.note.startSeconds) {
      return a.note.startSeconds - b.note.startSeconds;
    }
    if (a.note.pitch !== b.note.pitch) {
      return a.note.pitch - b.note.pitch;
    }
    return a.note.noteId.localeCompare(b.note.noteId);
  });
}

function computePitchLcsPairs(
  manualItems: readonly ManualIntentEntry[],
  nextItems: ReadonlyArray<{ note: Note; assignment: FingeringAssignment }>,
): Array<[number, number]> {
  const m = manualItems.length;
  const n = nextItems.length;
  if (m === 0 || n === 0 || m * n > MAX_LCS_CELLS) {
    return [];
  }

  const width = n + 1;
  const dp = new Int32Array((m + 1) * width);

  for (let i = m - 1; i >= 0; i -= 1) {
    const manualPitch = manualItems[i]!.note.pitch;
    const rowOffset = i * width;
    const nextRowOffset = (i + 1) * width;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (manualPitch === nextItems[j]!.note.pitch) {
        dp[rowOffset + j] = 1 + dp[nextRowOffset + j + 1]!;
      } else {
        const down = dp[nextRowOffset + j]!;
        const right = dp[rowOffset + j + 1]!;
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (
      manualItems[i]!.note.pitch === nextItems[j]!.note.pitch &&
      dp[i * width + j] === 1 + dp[(i + 1) * width + (j + 1)]!
    ) {
      const timeDelta = Math.abs(nextItems[j]!.note.startSeconds - manualItems[i]!.note.startSeconds);
      if (timeDelta <= SHIFTED_MATCH_MAX_DELTA_SECONDS) {
        pairs.push([i, j]);
      }
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + (j + 1)]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

/**
 * Carries over user-authored manual fingering (and manual glissando) assignments from the
 * previous project revision onto matching notes in a freshly compiled score revision.
 *
 * Keeps all `replan-document` engine invariants intact:
 * - Only matches notes within the same hand (respecting staff/hand moves in the Score Editor).
 * - Syncs both `document.notes[i]` (`finger`, `glissando`) and `fingeringPlan.assignments[i]`
 *   (`finger`, `fingerMode`, `glissMode`, `disposition`).
 */
export function preserveManualFingerings(
  previousDocument: SongDocument,
  previousFingeringPlan: FingeringPlan,
  nextDocument: SongDocument,
  nextFingeringPlan: FingeringPlan,
): PreservedFingeringResult {
  const prevNoteById = new Map(previousDocument.notes.map((n) => [n.noteId, n]));
  const manualEntries: ManualIntentEntry[] = [];

  for (const assignment of previousFingeringPlan.assignments) {
    const { hasManualFinger, hasManualGliss } = isManualIntent(assignment);
    if (!hasManualFinger && !hasManualGliss) continue;
    const note = prevNoteById.get(assignment.noteId);
    if (!note) continue;
    manualEntries.push({ note, assignment, hasManualFinger, hasManualGliss });
  }

  if (manualEntries.length === 0) {
    return {
      document: nextDocument,
      fingeringPlan: nextFingeringPlan,
      preservedCount: 0,
      totalManualCount: 0,
    };
  }

  const nextAssignmentById = new Map(
    nextFingeringPlan.assignments.map((a) => [a.noteId, a]),
  );
  const nextPairs = sortNotesMusically(
    nextDocument.notes
      .map((note) => {
        const assignment = nextAssignmentById.get(note.noteId);
        return assignment ? { note, assignment } : null;
      })
      .filter((item): item is { note: Note; assignment: FingeringAssignment } => item !== null),
  );

  const sortedManual = sortNotesMusically(manualEntries);
  const matchedManualIndices = new Set<number>();
  const matchedNextNoteIds = new Set<string>();
  const matchedIntentByNextNoteId = new Map<string, ManualIntentEntry>();

  // Pass 1: Exact musical anchor (same hand, same pitch, within 35 ms)
  for (let mIdx = 0; mIdx < sortedManual.length; mIdx += 1) {
    const entry = sortedManual[mIdx]!;
    let bestNextNoteId: string | null = null;
    let bestDelta = EXACT_TIME_TOLERANCE_SECONDS + 1e-6;

    for (const candidate of nextPairs) {
      if (matchedNextNoteIds.has(candidate.note.noteId)) continue;
      if (candidate.assignment.hand !== entry.assignment.hand) continue;
      if (candidate.note.pitch !== entry.note.pitch) continue;
      const delta = Math.abs(candidate.note.startSeconds - entry.note.startSeconds);
      if (delta <= EXACT_TIME_TOLERANCE_SECONDS && delta < bestDelta) {
        bestDelta = delta;
        bestNextNoteId = candidate.note.noteId;
      }
    }

    if (bestNextNoteId !== null) {
      matchedManualIndices.add(mIdx);
      matchedNextNoteIds.add(bestNextNoteId);
      matchedIntentByNextNoteId.set(bestNextNoteId, entry);
    }
  }

  // Pass 2: Shifted-edit alignment via per-hand order-preserving pitch LCS
  for (const hand of ["right", "left"] as const) {
    const remainingManual = sortedManual.filter(
      (entry, idx) => !matchedManualIndices.has(idx) && entry.assignment.hand === hand,
    );
    const remainingNext = nextPairs.filter(
      (item) => !matchedNextNoteIds.has(item.note.noteId) && item.assignment.hand === hand,
    );
    if (remainingManual.length === 0 || remainingNext.length === 0) continue;

    const lcsPairs = computePitchLcsPairs(remainingManual, remainingNext);
    for (const [mLocal, nLocal] of lcsPairs) {
      const entry = remainingManual[mLocal]!;
      const nextItem = remainingNext[nLocal]!;
      if (matchedNextNoteIds.has(nextItem.note.noteId)) continue;
      matchedNextNoteIds.add(nextItem.note.noteId);
      matchedIntentByNextNoteId.set(nextItem.note.noteId, entry);
    }
  }

  if (matchedIntentByNextNoteId.size === 0) {
    return {
      document: nextDocument,
      fingeringPlan: nextFingeringPlan,
      preservedCount: 0,
      totalManualCount: manualEntries.length,
    };
  }

  let preservedCount = 0;
  const updatedAssignmentById = new Map<string, FingeringAssignment>();
  const updatedNoteById = new Map<string, Note>();

  for (const note of nextDocument.notes) {
    const baseAssignment = nextAssignmentById.get(note.noteId);
    const entry = matchedIntentByNextNoteId.get(note.noteId);
    if (!baseAssignment || !entry) continue;

    if (entry.hasManualFinger && entry.assignment.finger !== null) {
      const nextAssignment: FingeringAssignment = {
        ...baseAssignment,
        hand: note.hand,
        finger: entry.assignment.finger,
        fingerMode: "manual",
        disposition: "played",
        ...(entry.hasManualGliss ? { glissMode: "manual" } : {}),
      };
      const nextNote: Note = {
        ...note,
        finger: entry.assignment.finger,
        glissando: false,
      };
      updatedAssignmentById.set(note.noteId, nextAssignment);
      updatedNoteById.set(note.noteId, nextNote);
      preservedCount += 1;
    } else if (entry.hasManualGliss) {
      const isGliss = entry.assignment.disposition === "glissando";
      if (!isGliss && baseAssignment.finger === null) {
        continue;
      }
      const nextAssignment: FingeringAssignment = {
        ...baseAssignment,
        hand: note.hand,
        glissMode: "manual",
        disposition: isGliss ? "glissando" : "played",
        finger: isGliss ? null : baseAssignment.finger,
      };
      const nextNote: Note = {
        ...note,
        glissando: isGliss,
        finger: isGliss ? null : note.finger,
      };
      updatedAssignmentById.set(note.noteId, nextAssignment);
      updatedNoteById.set(note.noteId, nextNote);
      preservedCount += 1;
    }
  }

  if (preservedCount === 0) {
    return {
      document: nextDocument,
      fingeringPlan: nextFingeringPlan,
      preservedCount: 0,
      totalManualCount: manualEntries.length,
    };
  }

  const updatedDocument: SongDocument = {
    ...nextDocument,
    notes: nextDocument.notes.map((n) => updatedNoteById.get(n.noteId) ?? n),
  };

  const updatedFingeringPlan: FingeringPlan = {
    ...nextFingeringPlan,
    assignments: nextFingeringPlan.assignments.map(
      (a) => updatedAssignmentById.get(a.noteId) ?? a,
    ),
  };

  return {
    document: updatedDocument,
    fingeringPlan: updatedFingeringPlan,
    preservedCount,
    totalManualCount: manualEntries.length,
  };
}
