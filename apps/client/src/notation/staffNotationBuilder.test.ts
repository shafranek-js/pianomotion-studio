import { describe, expect, it } from "vitest";
import type { TempoChange } from "@handthesia/contracts";
import {
  buildStaffNotation,
  resolveKeySignatureFifths,
  serializeStaffMusicXml,
  spellMidiPitch,
} from "./staffNotationBuilder";

describe("staffNotationBuilder", () => {
  it("resolves key signature fifths and spells pitches on treble and bass staves", () => {
    expect(resolveKeySignatureFifths({ tonic: "G", mode: "major" })).toBe(1);
    expect(resolveKeySignatureFifths({ tonic: "F", mode: "major" })).toBe(-1);
    expect(resolveKeySignatureFifths({ tonic: "Eb", mode: "major" })).toBe(-3);

    const middleCTreble = spellMidiPitch(60, 0, "treble");
    expect(middleCTreble.step).toBe("C");
    expect(middleCTreble.octave).toBe(4);
    expect(middleCTreble.staffStepOffset).toBe(-2); // 1 ledger line below E4

    const middleCBass = spellMidiPitch(60, 0, "bass");
    expect(middleCBass.staffStepOffset).toBe(10); // 1 ledger line above A3
  });

  it("splits notes across barlines with ties and applies fingering overrides", () => {
    // 120 BPM => 1 quarter = 0.5s, 4/4 bar = 2.0s (96 units)
    const model = buildStaffNotation(
      [
        {
          noteId: "rh-long",
          pitch: 64, // E4
          startSeconds: 1.5, // beat 4 of bar 1
          endSeconds: 2.5, // beat 2 of bar 2
          hand: "right",
          finger: 1,
        },
        {
          noteId: "lh-bass",
          pitch: 48, // C3
          startSeconds: 0,
          endSeconds: 1.0,
          hand: "left",
          finger: 5,
        },
      ],
      {
        bpm: 120,
        beatsPerBar: 4,
        key: { tonic: "C", mode: "major" },
        fingeringAssignments: [{ noteId: "rh-long", hand: "right", finger: 3 }],
      },
    );

    expect(model.measures.length).toBe(2);
    const bar1TrebleNotes = model.measures[0].trebleEvents.filter((e) => !e.isRest);
    const bar2TrebleNotes = model.measures[1].trebleEvents.filter((e) => !e.isRest);
    expect(bar1TrebleNotes.length).toBe(1);
    expect(bar1TrebleNotes[0].tieStart).toBe(true);
    expect(bar1TrebleNotes[0].notes[0].finger).toBe(3);
    expect(bar2TrebleNotes.length).toBe(1);
    expect(bar2TrebleNotes[0].tieStop).toBe(true);
  });

  it("tracks accidentals within a measure and emits natural sign when cancelling a sharp", () => {
    // Key of C major: F#4 followed by F4 in the same bar
    const model = buildStaffNotation(
      [
        { noteId: "n1", pitch: 66, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 2 },
        { noteId: "n2", pitch: 65, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 1 },
      ],
      { bpm: 120, beatsPerBar: 4, key: { tonic: "C", mode: "major" } },
    );

    const played = model.measures[0].trebleEvents.filter((e) => !e.isRest);
    expect(played.length).toBe(2);
    expect(played[0].notes[0].accidental).toBe("sharp");
    expect(played[1].notes[0].accidental).toBe("natural");
  });

  it("selects triplet quantization in auto mode when input notes are spaced in triplets", () => {
    // 120 BPM => 1 beat = 0.5s; eighth-note triplets = 0.5 / 3 = 0.16667s each
    const dt = 0.5 / 3;
    const model = buildStaffNotation(
      [
        { noteId: "t1", pitch: 60, startSeconds: 0, endSeconds: dt, hand: "right", finger: 1 },
        { noteId: "t2", pitch: 62, startSeconds: dt, endSeconds: 2 * dt, hand: "right", finger: 2 },
        { noteId: "t3", pitch: 64, startSeconds: 2 * dt, endSeconds: 3 * dt, hand: "right", finger: 3 },
      ],
      { bpm: 120, beatsPerBar: 4, quantizationMode: "auto" },
    );

    expect(model.resolvedQuantization).toBe("triplets");
    const played = model.measures[0].trebleEvents.filter((e) => !e.isRest);
    expect(played.every((e) => e.isTriplet)).toBe(true);

    const xml = serializeStaffMusicXml(model, { showFingers: true, showNoteNames: true });
    expect(xml).toContain("<staves>2</staves>");
    expect(xml).toContain('<clef number="1">');
    expect(xml).toContain('<clef number="2">');
    expect(xml).toContain("<fingering>1·C4</fingering>");
  });

  it("uses tempoMap to compute variable-tempo measureSpans and event timings", () => {
    // Bar 1: 4 quarters @ 120 BPM (0.0s .. 2.0s)
    // Bar 2: 4 quarters @ 60 BPM (2.0s .. 6.0s)
    const tempoMap: TempoChange[] = [
      { timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 },
      { timeSeconds: 2.0, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 1 },
    ];
    const model = buildStaffNotation(
      [
        { noteId: "b1-q1", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 1 },
        { noteId: "b1-q2", pitch: 62, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
        { noteId: "b2-q1", pitch: 64, startSeconds: 2.0, endSeconds: 3.0, hand: "right", finger: 3 },
        { noteId: "b2-q2", pitch: 65, startSeconds: 3.0, endSeconds: 4.0, hand: "right", finger: 4 },
      ],
      { bpm: 120, beatsPerBar: 4, beatType: 4, tempoMap },
    );

    expect(model.tempoMap).toEqual(tempoMap);
    expect(model.measures.length).toBe(2);
    expect(model.measureSpans).toEqual([
      { number: 1, startSeconds: 0, endSeconds: 2, startQuarters: 0, endQuarters: 4 },
      { number: 2, startSeconds: 2, endSeconds: 6, startQuarters: 4, endQuarters: 8 },
    ]);
    expect(model.durationSeconds).toBeCloseTo(6.0, 6);

    const bar2Played = model.measures[1]!.trebleEvents.filter((e) => !e.isRest);
    expect(bar2Played.length).toBe(2);
    expect(bar2Played[0]!.durationType).toBe("quarter");
    expect(bar2Played[0]!.startSeconds).toBeCloseTo(2.0, 6);
    expect(bar2Played[0]!.endSeconds).toBeCloseTo(3.0, 6);
    expect(bar2Played[1]!.startSeconds).toBeCloseTo(3.0, 6);
    expect(bar2Played[1]!.endSeconds).toBeCloseTo(4.0, 6);
  });

  it("supports fingeringMode off, key (with manual override), and all in serializeStaffMusicXml", () => {
    const model = buildStaffNotation(
      [
        { noteId: "n0", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 1 },
        { noteId: "n1", pitch: 62, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
        { noteId: "n2", pitch: 64, startSeconds: 1.0, endSeconds: 1.5, hand: "right", finger: 3 },
        { noteId: "n3", pitch: 65, startSeconds: 1.5, endSeconds: 2.0, hand: "right", finger: 1 }, // thumb-under
      ],
      {
        bpm: 120,
        beatsPerBar: 4,
        fingeringAssignments: [
          { noteId: "n1", hand: "right", finger: 2, isManual: true },
        ],
      },
    );

    const offXml = serializeStaffMusicXml(model, { fingeringMode: "off" });
    expect(offXml).not.toContain("<fingering>");

    const keyXml = serializeStaffMusicXml(model, { fingeringMode: "key" });
    const keyMatches = [...keyXml.matchAll(/<fingering>([^<]+)<\/fingering>/g)].map((m) => m[1]);
    // n0 (start: 1), n1 (manual: 2), n3 (thumb-under: 1); n2 (3) is omitted
    expect(keyMatches).toEqual(["1", "2", "1"]);

    const allXml = serializeStaffMusicXml(model, { fingeringMode: "all" });
    const allMatches = [...allXml.matchAll(/<fingering>([^<]+)<\/fingering>/g)].map((m) => m[1]);
    expect(allMatches).toEqual(["1", "2", "3", "1"]);
  });

  it("keeps 1/8 in auto mode when notes have expressive non-legato/staccato releases", () => {
    // 120 BPM => quarter = 0.5s, eighth = 0.25s; releases shortened to 82-88% (typical MIDI articulation)
    const model = buildStaffNotation(
      [
        { noteId: "e1", pitch: 60, startSeconds: 0.0, endSeconds: 0.43, hand: "right", finger: 1 },
        { noteId: "e2", pitch: 64, startSeconds: 0.5, endSeconds: 0.71, hand: "right", finger: 3 },
        { noteId: "e3", pitch: 67, startSeconds: 0.75, endSeconds: 0.96, hand: "right", finger: 5 },
        { noteId: "e4", pitch: 65, startSeconds: 1.0, endSeconds: 1.42, hand: "right", finger: 4 },
        { noteId: "b1", pitch: 48, startSeconds: 0.0, endSeconds: 0.88, hand: "left", finger: 5 },
      ],
      { bpm: 120, beatsPerBar: 2, beatType: 4, quantizationMode: "auto" },
    );
    expect(model.resolvedQuantization).toBe("eighth");
  });

  it("upgrades auto mode to 1/16 when genuine sixteenth-note onsets are present", () => {
    // 120 BPM => 16th = 0.125s
    const model = buildStaffNotation(
      [
        { noteId: "s1", pitch: 60, startSeconds: 0.0, endSeconds: 0.11, hand: "right", finger: 1 },
        { noteId: "s2", pitch: 62, startSeconds: 0.125, endSeconds: 0.23, hand: "right", finger: 2 },
        { noteId: "s3", pitch: 64, startSeconds: 0.25, endSeconds: 0.36, hand: "right", finger: 3 },
        { noteId: "s4", pitch: 65, startSeconds: 0.375, endSeconds: 0.48, hand: "right", finger: 4 },
      ],
      { bpm: 120, beatsPerBar: 4, quantizationMode: "auto" },
    );
    expect(model.resolvedQuantization).toBe("sixteenth");
  });
});
