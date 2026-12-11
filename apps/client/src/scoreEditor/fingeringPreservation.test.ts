import { describe, expect, it } from "vitest";
import type { FingeringAssignment, FingeringPlan, Note, SongDocument } from "@handthesia/contracts";
import { preserveManualFingerings } from "./fingeringPreservation";

function makeDocAndPlan(
  revision: number,
  items: Array<{
    id: string;
    pitch: number;
    start: number;
    end?: number;
    hand?: "left" | "right";
    finger?: number | null;
    fingerMode?: "manual" | "automatic";
    glissMode?: "manual" | "automatic";
    disposition?: "played" | "glissando" | "unplayable";
  }>,
): { document: SongDocument; fingeringPlan: FingeringPlan } {
  const notes: Note[] = items.map((item) => {
    const hand = item.hand ?? "right";
    const isGliss = item.disposition === "glissando";
    return {
      noteId: item.id,
      trackId: hand === "right" ? "track-r" : "track-l",
      pitch: item.pitch,
      velocity: 84,
      startSeconds: item.start,
      endSeconds: item.end ?? item.start + 0.5,
      hand,
      finger: item.fingerMode === "manual" ? (item.finger ?? null) : null,
      glissando: isGliss,
    };
  });

  const assignments: FingeringAssignment[] = items.map((item) => {
    const hand = item.hand ?? "right";
    const disposition = item.disposition ?? "played";
    return {
      noteId: item.id,
      hand,
      finger: disposition === "played" ? (item.finger ?? 1) : null,
      ...(item.fingerMode ? { fingerMode: item.fingerMode } : {}),
      ...(item.glissMode ? { glissMode: item.glissMode } : {}),
      disposition,
    };
  });

  const durationSeconds = Math.max(1, ...notes.map((n) => n.endSeconds));

  const document: SongDocument = {
    schemaVersion: 1,
    projectId: "proj-1",
    revision,
    title: "Etude",
    durationSeconds,
    tracks: [
      { trackId: "track-r", name: "Right", instrumentIndex: 0, program: 0, hand: "right" },
      { trackId: "track-l", name: "Left", instrumentIndex: 1, program: 0, hand: "left" },
    ],
    notes,
    tempoMap: [{ timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 }],
    pedalControls: [],
  };

  const fingeringPlan: FingeringPlan = {
    schemaVersion: 1,
    planId: `plan-${revision}`,
    projectId: "proj-1",
    inputRevision: revision,
    engineVersion: "test-engine",
    profileId: "prof-1",
    profileRevision: 1,
    kind: "fingering",
    assignments,
    diagnostics: [],
  };

  return { document, fingeringPlan };
}

describe("preserveManualFingerings", () => {
  it("preserves exact manual fingerings on unchanged notes while leaving newly edited notes automatic", () => {
    const prev = makeDocAndPlan(0, [
      { id: "old-1", pitch: 60, start: 0.0, hand: "right", finger: 2, fingerMode: "manual" },
      { id: "old-2", pitch: 64, start: 0.5, hand: "right", finger: 4, fingerMode: "manual" },
      { id: "old-3", pitch: 67, start: 1.0, hand: "right", finger: 5, fingerMode: "automatic" },
      { id: "old-4", pitch: 48, start: 0.0, hand: "left", finger: 5, fingerMode: "manual" },
    ]);

    // User changed beat 2 from E4 (64) -> F4 (65) and added a new note at beat 4
    const next = makeDocAndPlan(1, [
      { id: "new-1", pitch: 60, start: 0.005, hand: "right", finger: 1, fingerMode: "automatic" },
      { id: "new-2", pitch: 65, start: 0.5, hand: "right", finger: 3, fingerMode: "automatic" },
      { id: "new-3", pitch: 67, start: 1.0, hand: "right", finger: 5, fingerMode: "automatic" },
      { id: "new-4", pitch: 72, start: 1.5, hand: "right", finger: 5, fingerMode: "automatic" },
      { id: "new-5", pitch: 48, start: 0.0, hand: "left", finger: 3, fingerMode: "automatic" },
    ]);

    const res = preserveManualFingerings(
      prev.document,
      prev.fingeringPlan,
      next.document,
      next.fingeringPlan,
    );

    expect(res.totalManualCount).toBe(3);
    expect(res.preservedCount).toBe(2);

    const a1 = res.fingeringPlan.assignments.find((a) => a.noteId === "new-1")!;
    const n1 = res.document.notes.find((n) => n.noteId === "new-1")!;
    expect(a1.finger).toBe(2);
    expect(a1.fingerMode).toBe("manual");
    expect(n1.finger).toBe(2);

    // Changed pitch (64 -> 65) must stay automatic
    const a2 = res.fingeringPlan.assignments.find((a) => a.noteId === "new-2")!;
    const n2 = res.document.notes.find((n) => n.noteId === "new-2")!;
    expect(a2.finger).toBe(3);
    expect(a2.fingerMode).toBe("automatic");
    expect(n2.finger).toBeNull();

    // Left hand manual finger preserved
    const a5 = res.fingeringPlan.assignments.find((a) => a.noteId === "new-5")!;
    const n5 = res.document.notes.find((n) => n.noteId === "new-5")!;
    expect(a5.finger).toBe(5);
    expect(a5.fingerMode).toBe("manual");
    expect(n5.finger).toBe(5);
  });

  it("aligns shifted phrases via LCS when a bar is inserted before manually fingered notes", () => {
    const prev = makeDocAndPlan(0, [
      { id: "old-1", pitch: 60, start: 0.0, hand: "right", finger: 1, fingerMode: "manual" },
      { id: "old-2", pitch: 62, start: 0.5, hand: "right", finger: 2, fingerMode: "manual" },
      { id: "old-3", pitch: 64, start: 1.0, hand: "right", finger: 4, fingerMode: "manual" },
    ]);

    // User inserted a 2-second bar (2 new notes) at the start, shifting the original phrase by +2.0s
    const next = makeDocAndPlan(1, [
      { id: "ins-a", pitch: 55, start: 0.0, hand: "right", finger: 1, fingerMode: "automatic" },
      { id: "ins-b", pitch: 57, start: 1.0, hand: "right", finger: 2, fingerMode: "automatic" },
      { id: "new-1", pitch: 60, start: 2.0, hand: "right", finger: 3, fingerMode: "automatic" },
      { id: "new-2", pitch: 62, start: 2.5, hand: "right", finger: 4, fingerMode: "automatic" },
      { id: "new-3", pitch: 64, start: 3.0, hand: "right", finger: 5, fingerMode: "automatic" },
    ]);

    const res = preserveManualFingerings(
      prev.document,
      prev.fingeringPlan,
      next.document,
      next.fingeringPlan,
    );

    expect(res.preservedCount).toBe(3);
    expect(res.fingeringPlan.assignments.find((a) => a.noteId === "new-1")?.finger).toBe(1);
    expect(res.fingeringPlan.assignments.find((a) => a.noteId === "new-2")?.finger).toBe(2);
    expect(res.fingeringPlan.assignments.find((a) => a.noteId === "new-3")?.finger).toBe(4);
    expect(res.document.notes.find((n) => n.noteId === "new-3")?.finger).toBe(4);
  });

  it("does not carry a right-hand manual finger onto a note moved to the left-hand staff", () => {
    const prev = makeDocAndPlan(0, [
      { id: "old-1", pitch: 60, start: 0.0, hand: "right", finger: 1, fingerMode: "manual" },
    ]);
    const next = makeDocAndPlan(1, [
      { id: "new-1", pitch: 60, start: 0.0, hand: "left", finger: 2, fingerMode: "automatic" },
    ]);

    const res = preserveManualFingerings(
      prev.document,
      prev.fingeringPlan,
      next.document,
      next.fingeringPlan,
    );

    expect(res.preservedCount).toBe(0);
    expect(res.fingeringPlan.assignments[0]!.fingerMode).toBe("automatic");
    expect(res.fingeringPlan.assignments[0]!.finger).toBe(2);
  });
});
