import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIME_SIGNATURE,
  extractMidiTimeSignature,
  formatTimeSignature,
  quarterNotesPerBar,
  resolveEffectiveTimeSignature,
} from "./midiTimeSignature";

function makeSmf(tracks: Uint8Array[]): Uint8Array {
  const header = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // header length = 6
    0x00, 0x01,             // format 1
    (tracks.length >> 8) & 0xff, tracks.length & 0xff,
    0x01, 0xe0,             // 480 PPQ
  ]);
  const chunks: Uint8Array[] = [header];
  for (const body of tracks) {
    const len = body.length;
    const trackHeader = new Uint8Array([
      0x4d, 0x54, 0x72, 0x6b, // MTrk
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
    ]);
    chunks.push(trackHeader, body);
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

describe("midiTimeSignature", () => {
  it("extracts 2/4 time signature from SMF track 0", () => {
    const track0 = new Uint8Array([
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // 120 BPM
      0x00, 0xff, 0x58, 0x04, 0x02, 0x02, 0x18, 0x08, // 2/4 (denom = 2^2 = 4)
      0x00, 0xff, 0x2f, 0x00,
    ]);
    const sig = extractMidiTimeSignature(makeSmf([track0]));
    expect(sig).toEqual({ beatsPerBar: 2, beatType: 4, detected: true, tick: 0 });
    expect(quarterNotesPerBar(sig)).toBe(2);
    expect(formatTimeSignature(sig)).toBe("2/4");
  });

  it("extracts 6/8 time signature from track 1 after running-status notes in track 0", () => {
    const track0 = new Uint8Array([
      0x00, 0x90, 0x3c, 0x60, // NoteOn C4
      0x60, 0x3c, 0x00,       // Running-status NoteOff C4
      0x00, 0xff, 0x2f, 0x00,
    ]);
    const track1 = new Uint8Array([
      0x00, 0xff, 0x58, 0x04, 0x06, 0x03, 0x18, 0x08, // 6/8 (denom = 2^3 = 8)
      0x00, 0xff, 0x2f, 0x00,
    ]);
    const sig = extractMidiTimeSignature(makeSmf([track0, track1]).buffer);
    expect(sig).toEqual({ beatsPerBar: 6, beatType: 8, detected: true, tick: 0 });
    expect(quarterNotesPerBar(sig)).toBe(3);
  });

  it("falls back to 4/4 (detected=false) when MIDI has no 0xFF 0x58 event", () => {
    const track0 = new Uint8Array([
      0x00, 0x90, 0x3c, 0x64,
      0x60, 0x80, 0x3c, 0x00,
      0x00, 0xff, 0x2f, 0x00,
    ]);
    expect(extractMidiTimeSignature(makeSmf([track0]))).toEqual(DEFAULT_TIME_SIGNATURE);
    expect(extractMidiTimeSignature(null)).toEqual(DEFAULT_TIME_SIGNATURE);
  });

  it("resolves manual override over auto-detected signature", () => {
    const detected = { beatsPerBar: 4, beatType: 4 };
    expect(resolveEffectiveTimeSignature("auto", detected)).toEqual({ beatsPerBar: 4, beatType: 4 });
    expect(resolveEffectiveTimeSignature("2/4", detected)).toEqual({ beatsPerBar: 2, beatType: 4 });
    expect(resolveEffectiveTimeSignature("6/8", detected)).toEqual({ beatsPerBar: 6, beatType: 8 });
    expect(quarterNotesPerBar({ beatsPerBar: 3, beatType: 8 })).toBe(1.5);
    expect(quarterNotesPerBar({ beatsPerBar: 2, beatType: 2 })).toBe(4);
  });
});
