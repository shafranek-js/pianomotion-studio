import { describe, expect, it } from "vitest";
import type { Score } from "riffscore";
import type { CanonicalScore } from "../import/scoreToMidiBytes";
import { createScorePreviewEvents } from "./scorePreview";

function createRiffScore(timeSignature: string, measureCount: number, durations?: string[][]): Score {
  return {
    title: "Preview fixture",
    timeSignature,
    keySignature: "C",
    bpm: 120,
    staves: [
      {
        id: "staff-1",
        clef: "treble",
        keySignature: "C",
        measures: Array.from({ length: measureCount }, (_, index) => ({
          id: `measure-${index + 1}`,
          events: (durations?.[index] ?? []).map((duration, eventIndex) => ({
            id: `event-${index + 1}-${eventIndex + 1}`,
            duration,
            dotted: false,
            notes: [],
            isRest: true,
          })),
        })),
      },
    ],
  };
}

function createNoteEvent(
  id: string,
  duration: string,
  pitches: string[],
  tuplet?: { ratio: [number, number]; groupSize: number; position: number },
): Score["staves"][number]["measures"][number]["events"][number] {
  return {
    id,
    duration,
    dotted: false,
    notes: pitches.map((pitch, index) => ({ id: `${id}-note-${index + 1}`, pitch })),
    isRest: false,
    ...(tuplet ? { tuplet } : {}),
  };
}

function createCanonicalScore(ppq: number, startTicks: number[]): CanonicalScore {
  return {
    ppq,
    tracks: [
      {
        name: "Piano",
        notes: startTicks.map((startTick) => ({ pitch: 60, startTick, durationTicks: 30 })),
      },
    ],
  };
}

describe("createScorePreviewEvents cursor positions", () => {
  it("moves an onset exactly on a three-quarter barline to the next measure", () => {
    const events = createScorePreviewEvents(
      createCanonicalScore(480, [1440]),
      createRiffScore("3/4", 2),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ measureIndex: 1, quant: 0 });
  });

  it("keeps fractional onset quants when converting MIDI ticks", () => {
    const events = createScorePreviewEvents(
      createCanonicalScore(96, [1]),
      createRiffScore("4/4", 1),
    );

    expect(events).toHaveLength(1);
    expect(events[0]!.quant).toBeCloseTo(1 / 6);
  });

  it("uses the importer's nominal 4/4 bar width for an underfilled unmetered measure", () => {
    const events = createScorePreviewEvents(
      createCanonicalScore(480, [1920]),
      createRiffScore("none", 2, [["quarter", "quarter", "quarter"], ["quarter"]]),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ measureIndex: 1, quant: 0 });
  });

  it("keeps audible notes when the score has no measure available for a cursor", () => {
    const events = createScorePreviewEvents(
      createCanonicalScore(480, [0]),
      createRiffScore("4/4", 0),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ pitch: 60, measureIndex: null, quant: null });
  });

  it("maps notes by pitch and padded measure tick across both staves", () => {
    const riffScore: Score = {
      title: "Two-hand fixture",
      timeSignature: "4/4",
      keySignature: "C",
      bpm: 120,
      staves: [
        {
          id: "treble",
          clef: "treble",
          keySignature: "C",
          measures: [
            { id: "treble-1", events: [createNoteEvent("c4", "quarter", ["C4"])] },
            { id: "treble-2", events: [createNoteEvent("g4", "quarter", ["G4"])] },
          ],
        },
        {
          id: "bass",
          clef: "bass",
          keySignature: "C",
          measures: [
            { id: "bass-1", events: [createNoteEvent("c3", "quarter", ["C3"])] },
            { id: "bass-2", events: [createNoteEvent("d3", "quarter", ["D3"])] },
          ],
        },
      ],
    };
    const canonical: CanonicalScore = {
      ppq: 480,
      tracks: [
        { name: "Right Hand", hand: "right", notes: [
          { pitch: 60, startTick: 0, durationTicks: 480 },
          { pitch: 67, startTick: 1920, durationTicks: 480 },
        ] },
        { name: "Left Hand", hand: "left", notes: [
          { pitch: 48, startTick: 0, durationTicks: 480 },
          { pitch: 50, startTick: 1920, durationTicks: 480 },
        ] },
      ],
    };

    const events = createScorePreviewEvents(canonical, riffScore);

    expect(events.find((event) => event.pitch === 60)?.anchorNoteIds).toEqual(["c4-note-1"]);
    expect(events.find((event) => event.pitch === 48)?.anchorNoteIds).toEqual(["c3-note-1"]);
    expect(events.find((event) => event.pitch === 67)?.anchorNoteIds).toEqual(["g4-note-1"]);
    expect(events.find((event) => event.pitch === 50)?.anchorNoteIds).toEqual(["d3-note-1"]);
  });

  it("matches tuplet noteheads at their fractional quant positions", () => {
    const tuplet = (position: number) => ({ ratio: [3, 2] as [number, number], groupSize: 3, position });
    const riffScore = createRiffScore("4/4", 1);
    riffScore.staves[0]!.measures[0]!.events = [
      createNoteEvent("triplet-1", "eighth", ["C4"], tuplet(0)),
      createNoteEvent("triplet-2", "eighth", ["D4"], tuplet(1)),
      createNoteEvent("triplet-3", "eighth", ["E4"], tuplet(2)),
    ];
    const canonical = createCanonicalScore(480, [0, 160, 320]);
    canonical.tracks[0]!.notes[1]!.pitch = 62;
    canonical.tracks[0]!.notes[2]!.pitch = 64;

    const events = createScorePreviewEvents(canonical, riffScore);

    expect(events.map((event) => event.anchorNoteIds)).toEqual([
      ["triplet-1-note-1"],
      ["triplet-2-note-1"],
      ["triplet-3-note-1"],
    ]);
  });

  it("keeps MIDI events when no visual notehead matches", () => {
    const riffScore = createRiffScore("4/4", 1);
    riffScore.staves[0]!.measures[0]!.events = [createNoteEvent("c4", "quarter", ["C4"])];
    const canonical = createCanonicalScore(480, [0, 480]);
    canonical.tracks[0]!.notes[1]!.pitch = 62;

    const events = createScorePreviewEvents(canonical, riffScore);

    expect(events).toHaveLength(2);
    expect(events.map((event) => event.anchorNoteIds)).toEqual([["c4-note-1"], []]);
  });
});
