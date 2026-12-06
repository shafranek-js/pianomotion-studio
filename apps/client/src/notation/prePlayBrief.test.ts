import { describe, expect, it } from "vitest";
import type { FingeringPlan, Note } from "@handthesia/contracts";
import { buildPrePlayBrief } from "./prePlayBrief";

function makeNote(overrides: Partial<Note> & { noteId: string; pitch: number; startSeconds: number }): Note {
  return {
    trackId: "track-1",
    velocity: 80,
    endSeconds: overrides.startSeconds + 0.45,
    hand: "right",
    finger: null,
    glissando: false,
    ...overrides,
  };
}

describe("buildPrePlayBrief", () => {
  it("computes key, ranges, out-of-key accidentals, distinct harmony chips, and prioritized alerts", () => {
    const measures = [
      { measureNumber: 1, startSeconds: 0, endSeconds: 2 },
      { measureNumber: 2, startSeconds: 2, endSeconds: 4 },
      { measureNumber: 3, startSeconds: 4, endSeconds: 6 },
      { measureNumber: 4, startSeconds: 6, endSeconds: 8 },
    ];

    const notes: Note[] = [
      // Bar 1: G major notes (F#4 = 66 is IN KEY for G major, F4 = 65 is OUT OF KEY)
      makeNote({ noteId: "n1", pitch: 67, startSeconds: 0.0, hand: "right" }), // G4 (in key)
      makeNote({ noteId: "n2", pitch: 66, startSeconds: 0.5, hand: "right" }), // F#4 (in key for G major)
      makeNote({ noteId: "n3", pitch: 65, startSeconds: 1.0, hand: "right" }), // F4 (accidental #1)
      makeNote({ noteId: "n4", pitch: 43, startSeconds: 0.0, hand: "left" }), // G2 (in key)
      // Bar 2: Huge RH octave+ leap (C4 -> E5 = +16st) + 4-note LH chord
      makeNote({ noteId: "n5", pitch: 60, startSeconds: 2.0, hand: "right" }),
      makeNote({ noteId: "n6", pitch: 76, startSeconds: 2.5, hand: "right" }),
      makeNote({ noteId: "n7", pitch: 48, startSeconds: 2.0, hand: "left" }),
      makeNote({ noteId: "n8", pitch: 52, startSeconds: 2.0, hand: "left" }),
      makeNote({ noteId: "n9", pitch: 55, startSeconds: 2.0, hand: "left" }),
      makeNote({ noteId: "n10", pitch: 59, startSeconds: 2.0, hand: "left" }),
      // Bar 3: High density (10 notes) with one out-of-key C#5 (73)
      ...Array.from({ length: 10 }, (_, idx) =>
        makeNote({
          noteId: `d-${idx}`,
          pitch: idx === 5 ? 73 : 67 + (idx % 3),
          startSeconds: 4.0 + idx * 0.18,
          hand: "right",
        }),
      ),
      // Bar 4: Smaller RH leap (G4 -> D5 = +7st)
      makeNote({ noteId: "n11", pitch: 67, startSeconds: 6.0, hand: "right" }),
      makeNote({ noteId: "n12", pitch: 74, startSeconds: 6.5, hand: "right" }),
    ];

    const brief = buildPrePlayBrief({
      notes,
      measures,
      harmony: {
        key: { tonic: "G", mode: "major" },
        chords: [
          { symbol: "G" },
          { symbol: "N.C." },
          { symbol: "Em" },
          { symbol: "G" }, // duplicate
          { symbol: "C" },
          { symbol: "D7" },
          { symbol: "Am" },
          { symbol: "Bm" },
          { symbol: "F#dim" }, // 7th distinct -> trimmed to 6
        ],
      },
      bpm: 120,
      beatsPerBar: 4,
    });

    expect(brief.keyLabel).toBe("G major");
    expect(brief.fifths).toBe(1);
    expect(brief.bpm).toBe(120);
    expect(brief.timeSignature).toBe("4/4");
    expect(brief.totalMeasures).toBe(4);
    expect(brief.durationSeconds).toBe(8);
    expect(brief.totalNotes).toBe(notes.length);
    expect(brief.rightHandRange).toBe("C4–E5");
    expect(brief.leftHandRange).toBe("G2–B3");
    // Out-of-key notes in G major: F4 (65) in bar 1 + C#5 (73) + A#? wait: 67(G), 68(G#!), 69(A) in bar 3!
    // Let's verify exact count:
    // idx % 3 for idx 0..9 except idx 5:
    // 0->67(G), 1->68(G# out), 2->69(A), 3->67(G), 4->68(G# out), 5->73(C# out), 6->67(G), 7->68(G# out), 8->69(A), 9->67(G)
    // Total out-of-key: n3(65) + d-1(68) + d-4(68) + d-5(73) + d-7(68) = 5
    expect(brief.accidentalCount).toBe(5);
    expect(brief.chordSummary).toEqual(["G", "Em", "C", "D7", "Am", "Bm"]);

    expect(brief.alerts.length).toBeLessThanOrEqual(4);
    expect(brief.alerts.length).toBe(4);
    // Highest severity alert must be the +16st leap in bar 2
    expect(brief.alerts[0]).toMatchObject({
      kind: "leap",
      measureNumber: 2,
      startSeconds: 2,
    });
    expect(brief.alerts[0]!.detail).toContain("RH C4 → E5");
    // Chord alert in bar 2 and density alert in bar 3 should be included
    expect(brief.alerts.some((a) => a.kind === "chord" && a.measureNumber === 2 && a.detail.includes("4-note chord"))).toBe(true);
    expect(brief.alerts.some((a) => a.kind === "density" && a.measureNumber === 3 && a.detail === "10 notes")).toBe(true);
  });

  it("respects fingeringPlan hand overrides, supports harmony.bars fallback, and returns empty alerts for smooth reading", () => {
    const measures = [{ measureNumber: 1, startSeconds: 0, endSeconds: 2 }];
    const notes: Note[] = [
      makeNote({ noteId: "s1", pitch: 60, startSeconds: 0.0, hand: "right" }),
      makeNote({ noteId: "s2", pitch: 62, startSeconds: 0.5, hand: "right" }),
      makeNote({ noteId: "s3", pitch: 64, startSeconds: 1.0, hand: "right" }),
      makeNote({ noteId: "s4", pitch: 48, startSeconds: 0.0, hand: "right" }), // overridden to left
    ];

    const fingeringPlan = {
      assignments: [
        { noteId: "s4", hand: "left", finger: 5, disposition: "played" },
      ],
    } as unknown as FingeringPlan;

    const brief = buildPrePlayBrief({
      notes,
      measures,
      harmony: {
        key: { tonic: "C", mode: "major" },
        bars: [{ symbol: "C" }, { chord: "G" }],
      },
      fingeringPlan,
      bpm: 90,
      beatsPerBar: 3,
    });

    expect(brief.timeSignature).toBe("3/4");
    expect(brief.rightHandRange).toBe("C4–E4");
    expect(brief.leftHandRange).toBe("C3");
    expect(brief.accidentalCount).toBe(0);
    expect(brief.chordSummary).toEqual(["C", "G"]);
    expect(brief.alerts).toEqual([]);
  });

  it("handles empty note lists safely", () => {
    const brief = buildPrePlayBrief({
      notes: [],
      measures: [],
      bpm: 100,
      beatsPerBar: 4,
      fifths: -2,
    });

    expect(brief.keyLabel).toBe("Bb major");
    expect(brief.fifths).toBe(-2);
    expect(brief.totalMeasures).toBe(0);
    expect(brief.durationSeconds).toBe(0);
    expect(brief.totalNotes).toBe(0);
    expect(brief.rightHandRange).toBeNull();
    expect(brief.leftHandRange).toBeNull();
    expect(brief.accidentalCount).toBe(0);
    expect(brief.chordSummary).toEqual([]);
    expect(brief.alerts).toEqual([]);
  });

  it("formats non-quarter beatType signatures such as 6/8 and 2/4", () => {
    const brief68 = buildPrePlayBrief({
      notes: [],
      measures: [],
      bpm: 120,
      beatsPerBar: 6,
      beatType: 8,
    });
    expect(brief68.timeSignature).toBe("6/8");

    const brief24 = buildPrePlayBrief({
      notes: [],
      measures: [],
      bpm: 120,
      beatsPerBar: 2,
      beatType: 4,
    });
    expect(brief24.timeSignature).toBe("2/4");
  });
});
