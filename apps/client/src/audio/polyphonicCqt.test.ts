import { describe, expect, it } from "vitest";
import {
  INTERNAL_SAMPLE_RATE,
  PIANO_MIN_MIDI,
  PolyphonicCqtAnalyzer,
  midiToFrequencyHz,
  pianoInharmonicityB,
} from "./polyphonicCqt";

/**
 * Synthesize realistic piano-like additive audio (inharmonic partials + attack/decay)
 * at the given sample rate.
 */
function synthesizePianoAudio(
  notes: readonly {
    midi: number;
    startSec: number;
    durationSec: number;
    amplitude?: number;
  }[],
  totalSec: number,
  sampleRate = INTERNAL_SAMPLE_RATE,
  tuningA4Hz = 440,
): Float32Array {
  const len = Math.ceil(totalSec * sampleRate);
  const out = new Float32Array(len);

  for (const note of notes) {
    const startIdx = Math.max(0, Math.floor(note.startSec * sampleRate));
    const endIdx = Math.min(len, Math.ceil((note.startSec + note.durationSec) * sampleRate));
    const f0 = midiToFrequencyHz(note.midi, tuningA4Hz);
    const B = pianoInharmonicityB(note.midi);
    const gain = note.amplitude ?? 0.35;

    for (let m = 1; m <= 6; m += 1) {
      const fm = m * f0 * Math.sqrt(1 + B * m * m);
      if (fm >= sampleRate * 0.45) break;
      const partialGain =
        note.midi < 42
          ? (m === 1 ? 0.65 : Math.pow(m, -0.55))
          : Math.pow(m, -0.85);
      const omega = (2 * Math.PI * fm) / sampleRate;
      // Higher partials decay faster like real piano strings
      const decayRate = 1.6 + m * 0.9;

      for (let i = startIdx; i < endIdx; i += 1) {
        const t = (i - startIdx) / sampleRate;
        const attack = Math.min(1, t / 0.008);
        const env = attack * Math.exp(-decayRate * t);
        out[i] = out[i]! + gain * partialGain * env * Math.sin(omega * (i - startIdx));
      }
    }
  }

  return out;
}

function topActiveMidis(activations: Float32Array, count = 6): Array<{ midi: number; value: number }> {
  const items: Array<{ midi: number; value: number }> = [];
  for (let k = 0; k < activations.length; k += 1) {
    const value = activations[k]!;
    if (value > 0) {
      items.push({ midi: PIANO_MIN_MIDI + k, value });
    }
  }
  items.sort((a, b) => b.value - a.value);
  return items.slice(0, count);
}

describe("PolyphonicCqtAnalyzer", () => {
  it("resolves adjacent low bass semitones cleanly (A0 vs A#0 and C2 vs C#2)", () => {
    for (const midi of [21, 22, 36, 37]) {
      const analyzer = new PolyphonicCqtAnalyzer();
      const audio = synthesizePianoAudio([{ midi, startSec: 0.05, durationSec: 0.9 }], 1.0);
      let peakActivation = new Float32Array(88);
      let bestTarget = 0;

      analyzer.processSamples(audio, INTERNAL_SAMPLE_RATE, (frame) => {
        const val = frame.activations[midi - PIANO_MIN_MIDI]!;
        if (val > bestTarget) {
          bestTarget = val;
          peakActivation = new Float32Array(frame.activations);
        }
      });

      const top = topActiveMidis(peakActivation, 3);
      expect(top[0]?.midi).toBe(midi);
      expect(top[0]!.value).toBeGreaterThan(0.05);
      // Adjacent semitones should be strongly suppressed relative to target
      const prevNeighbor = midi > 21 ? peakActivation[midi - 1 - PIANO_MIN_MIDI]! : 0;
      const nextNeighbor = midi < 108 ? peakActivation[midi + 1 - PIANO_MIN_MIDI]! : 0;
      expect(prevNeighbor).toBeLessThan(top[0]!.value * 0.25);
      expect(nextNeighbor).toBeLessThan(top[0]!.value * 0.25);
    }
  });

  it("suppresses octave and fifth overtone ghosts when playing a single bass C3", () => {
    const analyzer = new PolyphonicCqtAnalyzer();
    const audio = synthesizePianoAudio([{ midi: 48, startSec: 0.05, durationSec: 0.7 }], 0.8);
    let maxC3 = 0;
    let maxC4 = 0;
    let maxG4 = 0;
    let maxC5 = 0;

    analyzer.processSamples(audio, INTERNAL_SAMPLE_RATE, (frame) => {
      maxC3 = Math.max(maxC3, frame.activations[48 - PIANO_MIN_MIDI]!);
      maxC4 = Math.max(maxC4, frame.activations[60 - PIANO_MIN_MIDI]!);
      maxG4 = Math.max(maxG4, frame.activations[67 - PIANO_MIN_MIDI]!);
      maxC5 = Math.max(maxC5, frame.activations[72 - PIANO_MIN_MIDI]!);
    });

    expect(maxC3).toBeGreaterThan(0.15);
    // 2nd (C4), 3rd (G4), 4th (C5) harmonics must be heavily suppressed by NNLS
    expect(maxC4).toBeLessThan(maxC3 * 0.25);
    expect(maxG4).toBeLessThan(maxC3 * 0.25);
    expect(maxC5).toBeLessThan(maxC3 * 0.25);
  });

  it("decomposes a 4-note two-hand C major 7 chord (C3+G3+E4+B4) at 48 kHz input rate", () => {
    const chord = [48, 55, 64, 71];
    const analyzer = new PolyphonicCqtAnalyzer();
    const audio = synthesizePianoAudio(
      chord.map((midi) => ({ midi, startSec: 0.05, durationSec: 0.7, amplitude: 0.25 })),
      0.8,
      48000,
    );

    const maxByKey = new Float32Array(88);
    analyzer.processSamples(audio, 48000, (frame) => {
      for (let k = 0; k < 88; k += 1) {
        if (frame.activations[k]! > maxByKey[k]!) {
          maxByKey[k] = frame.activations[k]!;
        }
      }
    });

    const top4 = topActiveMidis(maxByKey, 4).map((x) => x.midi).sort((a, b) => a - b);
    expect(top4).toEqual(chord);
  });

  it("detects both notes of a true octave (C3 + C4) without erasing the upper octave", () => {
    const analyzer = new PolyphonicCqtAnalyzer();
    const audio = synthesizePianoAudio(
      [
        { midi: 48, startSec: 0.05, durationSec: 0.7, amplitude: 0.3 },
        { midi: 60, startSec: 0.05, durationSec: 0.7, amplitude: 0.3 },
      ],
      0.8,
    );

    const maxByKey = new Float32Array(88);
    analyzer.processSamples(audio, INTERNAL_SAMPLE_RATE, (frame) => {
      for (let k = 0; k < 88; k += 1) {
        if (frame.activations[k]! > maxByKey[k]!) maxByKey[k] = frame.activations[k]!;
      }
    });

    const top2 = topActiveMidis(maxByKey, 2).map((x) => x.midi).sort((a, b) => a - b);
    expect(top2).toEqual([48, 60]);
    expect(maxByKey[60 - PIANO_MIN_MIDI]!).toBeGreaterThan(maxByKey[48 - PIANO_MIN_MIDI]! * 0.35);
  });

  it("never fabricates expected notes in silence or when a wrong note is played (fail-closed score context)", () => {
    const analyzer = new PolyphonicCqtAnalyzer();
    analyzer.setScoreContext({ expectedPitches: [60, 64, 67] });

    // Silence -> zero activations
    const silence = new Float32Array(INTERNAL_SAMPLE_RATE * 0.3);
    let maxSilence = 0;
    analyzer.processSamples(silence, INTERNAL_SAMPLE_RATE, (frame) => {
      for (let k = 0; k < 88; k += 1) {
        maxSilence = Math.max(maxSilence, frame.activations[k]!);
      }
    });
    expect(maxSilence).toBe(0);

    // Wrong note D#4 (63) played while expecting C4-E4-G4 -> D#4 must win cleanly
    const wrongAudio = synthesizePianoAudio([{ midi: 63, startSec: 0.05, durationSec: 0.5 }], 0.6);
    const maxByKey = new Float32Array(88);
    analyzer.processSamples(wrongAudio, INTERNAL_SAMPLE_RATE, (frame) => {
      for (let k = 0; k < 88; k += 1) {
        if (frame.activations[k]! > maxByKey[k]!) maxByKey[k] = frame.activations[k]!;
      }
    });

    const top = topActiveMidis(maxByKey, 3);
    expect(top[0]?.midi).toBe(63);
    expect(maxByKey[60 - PIANO_MIN_MIDI]!).toBeLessThan(top[0]!.value * 0.15);
    expect(maxByKey[64 - PIANO_MIN_MIDI]!).toBeLessThan(top[0]!.value * 0.15);
    expect(maxByKey[67 - PIANO_MIN_MIDI]!).toBeLessThan(top[0]!.value * 0.15);
  });

  it("respects custom A4 tuning calibration (e.g. 432 Hz)", () => {
    const analyzer = new PolyphonicCqtAnalyzer({ tuningA4Hz: 432 });
    const audio = synthesizePianoAudio([{ midi: 69, startSec: 0.05, durationSec: 0.5 }], 0.6, INTERNAL_SAMPLE_RATE, 432);
    const maxByKey = new Float32Array(88);
    analyzer.processSamples(audio, INTERNAL_SAMPLE_RATE, (frame) => {
      for (let k = 0; k < 88; k += 1) {
        if (frame.activations[k]! > maxByKey[k]!) maxByKey[k] = frame.activations[k]!;
      }
    });

    const top = topActiveMidis(maxByKey, 2);
    expect(top[0]?.midi).toBe(69);
  });
});
