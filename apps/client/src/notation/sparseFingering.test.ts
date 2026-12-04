import { describe, expect, it } from "vitest";
import { selectVisibleFingerings, type SparseFingeringNote } from "./sparseFingering";

function makeScaleNotes(
  pitches: readonly number[],
  fingers: readonly number[],
  hand: "left" | "right" = "right",
  stepSec = 0.5,
): SparseFingeringNote[] {
  return pitches.map((pitch, idx) => ({
    noteId: `${hand}-${idx}`,
    pitch,
    startSeconds: idx * stepSec,
    endSeconds: (idx + 1) * stepSec,
    hand,
    finger: fingers[idx] ?? null,
  }));
}

describe("selectVisibleFingerings", () => {
  it("returns empty map in off mode and all fingered notes in all mode", () => {
    const notes: SparseFingeringNote[] = [
      { noteId: "n1", pitch: 60, startSeconds: 0, endSeconds: 0.5, hand: "right", finger: 1 },
      { noteId: "n2", pitch: 62, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
      { noteId: "n3", pitch: 64, startSeconds: 1.0, endSeconds: 1.5, hand: "right", finger: null },
    ];

    expect(selectVisibleFingerings(notes, "off").size).toBe(0);

    const all = selectVisibleFingerings(notes, "all");
    expect([...all.entries()]).toEqual([
      ["n1", 1],
      ["n2", 2],
    ]);
  });

  it("shows only the first finger on a simple 5-finger position C4-D4-E4-F4-G4", () => {
    const notes = makeScaleNotes([60, 62, 64, 65, 67], [1, 2, 3, 4, 5], "right");
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect([...visible.entries()]).toEqual([["right-0", 1]]);
  });

  it("marks thumb-under on F4 in an ascending right-hand C major scale", () => {
    // C4(1) D4(2) E4(3) F4(1) G4(2) A4(3) B4(4) C5(5)
    const notes = makeScaleNotes(
      [60, 62, 64, 65, 67, 69, 71, 72],
      [1, 2, 3, 1, 2, 3, 4, 5],
      "right",
    );
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect([...visible.entries()]).toEqual([
      ["right-0", 1], // C4 start
      ["right-3", 1], // F4 thumb-under
    ]);
  });

  it("marks finger-over on A3 in an ascending left-hand C major scale", () => {
    // C3(5) D3(4) E3(3) F3(2) G3(1) A3(3) B3(2) C4(1)
    const notes = makeScaleNotes(
      [48, 50, 52, 53, 55, 57, 59, 60],
      [5, 4, 3, 2, 1, 3, 2, 1],
      "left",
    );
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect([...visible.entries()]).toEqual([
      ["left-0", 5], // C3 start
      ["left-5", 3], // A3 3-over-1
    ]);
  });

  it("marks large leaps (>= 7 semitones), phrase starts after rests, and finger changes on repeated notes", () => {
    const notes: SparseFingeringNote[] = [
      { noteId: "a", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 1 },
      { noteId: "b", pitch: 60, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 1 }, // same pitch, same finger -> hide
      { noteId: "c", pitch: 60, startSeconds: 1.0, endSeconds: 1.5, hand: "right", finger: 2 }, // repeated pitch, finger swap -> show
      { noteId: "d", pitch: 67, startSeconds: 1.5, endSeconds: 2.0, hand: "right", finger: 5 }, // leap +7 semitones -> show
      // Rest gap of 1.0s (> 0.5 * 1.5 = 0.75s)
      { noteId: "e", pitch: 65, startSeconds: 3.0, endSeconds: 3.5, hand: "right", finger: 4 }, // new phrase -> show
      { noteId: "f", pitch: 64, startSeconds: 3.5, endSeconds: 4.0, hand: "right", finger: 3 }, // normal step -> hide
    ];
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect([...visible.entries()]).toEqual([
      ["a", 1],
      ["c", 2],
      ["d", 5],
      ["e", 4],
    ]);
  });

  it("shows outer fingers on 3+ note chords and wide 2-note intervals (>= 7 semitones)", () => {
    const notes: SparseFingeringNote[] = [
      // C major triad at t=0 (within 35ms cluster)
      { noteId: "c4", pitch: 60, startSeconds: 0.0, endSeconds: 1.0, hand: "right", finger: 1 },
      { noteId: "e4", pitch: 64, startSeconds: 0.01, endSeconds: 1.0, hand: "right", finger: 3 },
      { noteId: "g4", pitch: 67, startSeconds: 0.02, endSeconds: 1.0, hand: "right", finger: 5 },
      // Wide 2-note interval (octave C4-C5) at t=1.0
      { noteId: "oct-lo", pitch: 60, startSeconds: 1.0, endSeconds: 2.0, hand: "right", finger: 1 },
      { noteId: "oct-hi", pitch: 72, startSeconds: 1.01, endSeconds: 2.0, hand: "right", finger: 5 },
    ];
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect(visible.get("c4")).toBe(1);
    expect(visible.has("e4")).toBe(false);
    expect(visible.get("g4")).toBe(5);
    expect(visible.get("oct-lo")).toBe(1);
    expect(visible.get("oct-hi")).toBe(5);
  });

  it("always includes manual overrides (isManual: true) even in the middle of a 5-finger position", () => {
    const notes: SparseFingeringNote[] = [
      { noteId: "n1", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 1 },
      { noteId: "n2", pitch: 62, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
      {
        noteId: "n3",
        pitch: 64,
        startSeconds: 1.0,
        endSeconds: 1.5,
        hand: "right",
        finger: 3,
        isManual: true,
      },
      { noteId: "n4", pitch: 65, startSeconds: 1.5, endSeconds: 2.0, hand: "right", finger: 4 },
    ];
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect([...visible.entries()]).toEqual([
      ["n1", 1],
      ["n3", 3],
    ]);
  });

  it("flags hand-position stretch/contraction when diatonic delta diverges from finger delta by >= 2", () => {
    // C4(1) -> F4(2): diatonic delta = +3, finger delta = +1 => |3 - 1| = 2 -> show 2
    const notes: SparseFingeringNote[] = [
      { noteId: "n1", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 1 },
      { noteId: "n2", pitch: 65, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
      { noteId: "n3", pitch: 67, startSeconds: 1.0, endSeconds: 1.5, hand: "right", finger: 3 },
    ];
    const visible = selectVisibleFingerings(notes, "key", 0.5);
    expect([...visible.entries()]).toEqual([
      ["n1", 1],
      ["n2", 2],
    ]);
  });
});
