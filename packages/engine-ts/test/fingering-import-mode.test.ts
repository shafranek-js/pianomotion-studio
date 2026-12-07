import { describe, expect, it } from "vitest";
import { analyze_midi, _engine_version, _manifest } from "../src/api.ts";
import { read_markers } from "../src/midiLoader.ts";

function vlq(value: number): number[] {
  const bytes = [value & 0x7f];
  let rest = value >>> 7;
  while (rest > 0) {
    bytes.push(0x80 | (rest & 0x7f));
    rest >>>= 7;
  }
  return bytes.reverse();
}

function buildTrack(events: Array<{ tick: number; bytes: number[] }>): Uint8Array {
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const body: number[] = [];
  let prev = 0;
  for (const ev of sorted) {
    body.push(...vlq(ev.tick - prev), ...ev.bytes);
    prev = ev.tick;
  }
  body.push(0x00, 0xff, 0x2f, 0x00);
  const out = new Uint8Array(8 + body.length);
  out.set([0x4d, 0x54, 0x72, 0x6b], 0);
  new DataView(out.buffer).setUint32(4, body.length, false);
  out.set(body, 8);
  return out;
}

function buildTwoHandCloseIntervalFingeredMidi(): Uint8Array {
  // Two-track fingered MIDI where LH G3 (55) and RH C4 (60) sound simultaneously
  // (interval = 5 semitones, duration = 0.5s >= 0.16s), which previously triggered
  // hasMarkedInterHandCrowding and wiped all user fingers to null.
  const marker = (text: string): number[] => [
    0xff,
    0x01,
    text.length,
    ...Array.from(text, (ch) => ch.charCodeAt(0)),
  ];

  const rhTrack = buildTrack([
    { tick: 0, bytes: [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20] }, // 120 BPM
    { tick: 0, bytes: [...marker("R2"), 0x00, 0x90, 60, 80] },
    { tick: 480, bytes: [0x80, 60, 0] },
    { tick: 480, bytes: [...marker("R4"), 0x00, 0x90, 64, 80] },
    { tick: 960, bytes: [0x80, 64, 0] },
    { tick: 960, bytes: [...marker("R3"), 0x00, 0x90, 67, 80] },
    { tick: 1440, bytes: [0x80, 67, 0] },
  ]);

  const lhTrack = buildTrack([
    { tick: 0, bytes: [...marker("L4"), 0x00, 0x90, 55, 80] },
    { tick: 480, bytes: [0x80, 55, 0] },
    { tick: 480, bytes: [...marker("L2"), 0x00, 0x90, 52, 80] },
    { tick: 960, bytes: [0x80, 52, 0] },
    { tick: 960, bytes: [...marker("L1"), 0x00, 0x90, 48, 80] },
    { tick: 1440, bytes: [0x80, 48, 0] },
  ]);

  const header = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64,
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x01,
    0x00, 0x02,
    0x01, 0xe0, // 480 PPQ
  ]);
  const full = new Uint8Array(header.length + rhTrack.length + lhTrack.length);
  full.set(header, 0);
  full.set(rhTrack, header.length);
  full.set(lhTrack, header.length + rhTrack.length);
  return full;
}

describe("fingeringImportMode", () => {
  const midiBytes = buildTwoHandCloseIntervalFingeredMidi();
  const engineVersion = _engine_version(_manifest());

  it("preserves all embedded hands and fingers verbatim in 'preserve' mode even with close inter-hand intervals", () => {
    expect(read_markers(midiBytes).size).toBe(6);

    const result = analyze_midi(midiBytes, {
      fixtureId: "test-fingered-preserve",
      projectId: "proj-preserve",
      requestId: "req-preserve",
      revision: 0,
      engineVersion,
      fingeringImportMode: "preserve",
    });

    expect(result.status).toBe("loaded");
    const byKey = new Map<string, { hand: string; finger: number | null }>();
    for (const note of result.document.notes) {
      byKey.set(`${note.startSeconds}:${note.pitch}`, { hand: note.hand, finger: note.finger });
    }
    expect(byKey.get("0:60")).toEqual({ hand: "right", finger: 2 });
    expect(byKey.get("0.5:64")).toEqual({ hand: "right", finger: 4 });
    expect(byKey.get("1:67")).toEqual({ hand: "right", finger: 3 });
    expect(byKey.get("0:55")).toEqual({ hand: "left", finger: 4 });
    expect(byKey.get("0.5:52")).toEqual({ hand: "left", finger: 2 });
    expect(byKey.get("1:48")).toEqual({ hand: "left", finger: 1 });

    // Confirm final fingeringPlan matches the preserved fingers too.
    const planById = new Map<string, { hand: string; finger: number | null }>();
    for (const a of result.fingeringPlan.assignments) {
      planById.set(a.noteId, { hand: a.hand, finger: a.finger });
    }
    for (const note of result.document.notes) {
      expect(planById.get(note.noteId)).toEqual({ hand: note.hand, finger: note.finger });
    }
  });

  it("ignores embedded markers and solves automatically in 'recalculate' mode", () => {
    const result = analyze_midi(midiBytes, {
      fixtureId: "test-fingered-recalc",
      projectId: "proj-recalc",
      requestId: "req-recalc",
      revision: 0,
      engineVersion,
      fingeringImportMode: "recalculate",
    });

    expect(result.status).toBe("loaded");
    // Source document notes should NOT retain pinned embedded fingers when recalculating.
    expect(result.document.notes.every((n: { finger: number | null }) => n.finger === null)).toBe(true);
    // Planner still assigns valid fingers 1..5 to every note.
    expect(result.fingeringPlan.assignments.every((a: { finger: number | null }) => a.finger !== null && a.finger >= 1 && a.finger <= 5)).toBe(true);
  });
});
