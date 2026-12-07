import { describe, expect, it } from "vitest";
import { inspectEmbeddedFingering } from "./embeddedFingering";
import { writeCanonicalMidiFile } from "./scoreToMidiBytes";

describe("inspectEmbeddedFingering", () => {
  it("returns zero for plain MIDI without markers", () => {
    const midi = writeCanonicalMidiFile({
      ppq: 480,
      tracks: [
        {
          name: "Piano",
          notes: [
            { pitch: 60, startTick: 0, durationTicks: 480, velocity: 80 },
            { pitch: 64, startTick: 480, durationTicks: 480, velocity: 80 },
          ],
        },
      ],
    });
    expect(inspectEmbeddedFingering(midi)).toEqual({
      fingerMarkerCount: 0,
      totalNoteCount: 2,
    });
  });

  it("ignores hand-only R/L markers (such as unfingered MusicXML staff imports)", () => {
    const midi = writeCanonicalMidiFile({
      ppq: 480,
      tracks: [
        {
          name: "Right Hand",
          hand: "right",
          notes: [
            { pitch: 60, startTick: 0, durationTicks: 480, velocity: 80, hand: "right" },
            { pitch: 64, startTick: 480, durationTicks: 480, velocity: 80, hand: "right" },
          ],
        },
        {
          name: "Left Hand",
          hand: "left",
          notes: [
            { pitch: 48, startTick: 0, durationTicks: 960, velocity: 80, hand: "left" },
          ],
        },
      ],
    });
    expect(inspectEmbeddedFingering(midi)).toEqual({
      fingerMarkerCount: 0,
      totalNoteCount: 3,
    });
  });

  it("counts embedded finger (R/L/F + 1..5) and glissando (Rg/Lg) markers accurately", () => {
    const midi = writeCanonicalMidiFile({
      ppq: 480,
      tracks: [
        {
          name: "Right Hand",
          hand: "right",
          notes: [
            { pitch: 60, startTick: 0, durationTicks: 480, velocity: 80, hand: "right", finger: 1 },
            { pitch: 62, startTick: 480, durationTicks: 480, velocity: 80, hand: "right", finger: 2 },
            { pitch: 64, startTick: 960, durationTicks: 480, velocity: 80, hand: "right", glissando: true },
            { pitch: 67, startTick: 1440, durationTicks: 480, velocity: 80, hand: "right" },
          ],
        },
        {
          name: "Left Hand",
          hand: "left",
          notes: [
            { pitch: 55, startTick: 0, durationTicks: 960, velocity: 80, hand: "left", finger: 4 },
            { pitch: 48, startTick: 960, durationTicks: 960, velocity: 80, finger: 5 },
          ],
        },
      ],
    });
    expect(inspectEmbeddedFingering(midi)).toEqual({
      fingerMarkerCount: 5,
      totalNoteCount: 6,
    });
  });

  it("handles invalid or truncated inputs safely without throwing", () => {
    expect(inspectEmbeddedFingering(new Uint8Array(0))).toEqual({ fingerMarkerCount: 0, totalNoteCount: 0 });
    expect(inspectEmbeddedFingering(new TextEncoder().encode("not a midi"))).toEqual({ fingerMarkerCount: 0, totalNoteCount: 0 });
  });
});
