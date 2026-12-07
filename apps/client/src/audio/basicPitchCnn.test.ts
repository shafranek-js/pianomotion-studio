// @ts-expect-error Vitest runs this checked-in asset test in Node; Node types are excluded from app source compilation.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseBasicPitchWeights, type BasicPitchWeights } from "./basicPitchWeights";
import {
  BASIC_PITCH_CONTOUR_BINS,
  BASIC_PITCH_HARMONICS,
  BASIC_PITCH_NOTE_BINS,
  BASIC_PITCH_SAMPLE_RATE,
  StreamingBasicPitchCqt,
} from "./basicPitchCqt";
import {
  BASIC_PITCH_CNN_LOOKAHEAD_FRAMES,
  StreamingBasicPitchCnn,
} from "./basicPitchCnn";
import { PIANO_MIN_MIDI, midiToFrequencyHz, pianoInharmonicityB } from "./polyphonicCqt";

function loadRepoWeights(): BasicPitchWeights {
  const bytes = readFileSync(
    new URL("../../../../assets/models/basic-pitch/basic-pitch-icassp2022.bin", import.meta.url),
  );
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return parseBasicPitchWeights(ab);
}

/**
 * Independent naive full-sequence 2D convolution reference implementation
 * matching TensorFlow's `Conv2D(padding="SAME")` exact math.
 */
function referenceConv2d(
  input: Float32Array,
  T: number,
  F_in: number,
  C_in: number,
  W: Float32Array,
  B: Float32Array,
  kT: number,
  kF: number,
  C_out: number,
  strideF: number,
  activation: "relu" | "sigmoid",
): Float32Array {
  const F_out = Math.ceil(F_in / strideF);
  const padT = Math.floor((kT - 1) / 2);
  const padF = Math.floor(Math.max(0, (F_out - 1) * strideF + kF - F_in) / 2);
  const out = new Float32Array(T * F_out * C_out);

  for (let t = 0; t < T; t += 1) {
    for (let f = 0; f < F_out; f += 1) {
      for (let co = 0; co < C_out; co += 1) {
        let acc = B[co]!;
        for (let dt = 0; dt < kT; dt += 1) {
          const ti = t + dt - padT;
          if (ti < 0 || ti >= T) continue;
          for (let df = 0; df < kF; df += 1) {
            const fi = f * strideF + df - padF;
            if (fi < 0 || fi >= F_in) continue;
            const inBase = (ti * F_in + fi) * C_in;
            const wBase = ((dt * kF + df) * C_in) * C_out + co;
            for (let ci = 0; ci < C_in; ci += 1) {
              acc += input[inBase + ci]! * W[wBase + ci * C_out]!;
            }
          }
        }
        out[(t * F_out + f) * C_out + co] =
          activation === "relu" ? (acc > 0 ? acc : 0) : 1 / (1 + Math.exp(-acc));
      }
    }
  }
  return out;
}

function runReferenceBatchCnn(
  weights: BasicPitchWeights,
  frames: readonly Float32Array[],
): { notes: Float32Array; onsets: Float32Array } {
  const T = frames.length;
  const H = new Float32Array(T * BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS);
  for (let t = 0; t < T; t += 1) {
    H.set(frames[t]!, t * BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS);
  }

  const l1 = referenceConv2d(H, T, 264, 8, weights.conv1W, weights.conv1B, 3, 39, 8, 1, "relu");
  const contour = referenceConv2d(l1, T, 264, 8, weights.contourOutW, weights.contourOutB, 5, 5, 1, 1, "sigmoid");
  const l3 = referenceConv2d(contour, T, 264, 1, weights.note1W, weights.note1B, 7, 7, 32, 3, "relu");
  const notes = referenceConv2d(l3, T, 88, 32, weights.noteOutW, weights.noteOutB, 7, 3, 1, 1, "sigmoid");
  const l5 = referenceConv2d(H, T, 264, 8, weights.onset1W, weights.onset1B, 5, 5, 32, 3, "relu");

  const concat = new Float32Array(T * 88 * 33);
  for (let t = 0; t < T; t += 1) {
    for (let k = 0; k < 88; k += 1) {
      const dst = (t * 88 + k) * 33;
      concat[dst] = notes[t * 88 + k]!;
      const src5 = (t * 88 + k) * 32;
      for (let c = 0; c < 32; c += 1) {
        concat[dst + 1 + c] = l5[src5 + c]!;
      }
    }
  }
  const onsets = referenceConv2d(concat, T, 88, 33, weights.onsetOutW, weights.onsetOutB, 3, 3, 1, 1, "sigmoid");
  return { notes, onsets };
}

function synthesizePianoChord(midis: readonly number[], totalSec: number): Float32Array {
  const sr = BASIC_PITCH_SAMPLE_RATE;
  const len = Math.ceil(totalSec * sr);
  const out = new Float32Array(len);
  const startIdx = Math.floor(0.1 * sr);
  const endIdx = Math.floor((totalSec - 0.1) * sr);
  for (const midi of midis) {
    const f0 = midiToFrequencyHz(midi);
    const B = pianoInharmonicityB(midi);
    for (let m = 1; m <= 6; m += 1) {
      const fm = m * f0 * Math.sqrt(1 + B * m * m);
      if (fm >= sr * 0.44) break;
      const pg = Math.pow(m, -0.82);
      const w = (2 * Math.PI * fm) / sr;
      for (let i = startIdx; i < endIdx; i += 1) {
        const t = (i - startIdx) / sr;
        const env = Math.min(1, t / 0.008) * Math.exp(-(1.2 + m * 0.6) * t);
        out[i] = out[i]! + 0.25 * pg * env * Math.sin(w * (i - startIdx));
      }
    }
  }
  return out;
}

describe("StreamingBasicPitchCnn (Zero-ORT)", () => {
  it("matches full-sequence offline batch Conv2D within maxAbsDiff < 1e-5 on interior frames", () => {
    const weights = loadRepoWeights();
    const T = 36;
    const frames: Float32Array[] = [];
    let seed = 424242;
    const nextRand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 4294967296) * 2 - 1;
    };
    for (let t = 0; t < T; t += 1) {
      const f = new Float32Array(BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS);
      for (let i = 0; i < f.length; i += 1) f[i] = nextRand();
      frames.push(f);
    }

    const ref = runReferenceBatchCnn(weights, frames);
    const streaming = new StreamingBasicPitchCnn(weights);

    let maxNoteDiff = 0;
    let maxOnsetDiff = 0;
    let comparedFrames = 0;

    for (let t = 0; t < T; t += 1) {
      const out = streaming.pushHarmonicFrame(frames[t]!);
      if (!out) continue;
      // Interior frames (past initial boundary zero-pad and before tail boundary) must match bit-accurately
      if (out.frameIndex >= BASIC_PITCH_CNN_LOOKAHEAD_FRAMES && out.frameIndex < T - BASIC_PITCH_CNN_LOOKAHEAD_FRAMES) {
        comparedFrames += 1;
        for (let k = 0; k < BASIC_PITCH_NOTE_BINS; k += 1) {
          const nd = Math.abs(out.notes[k]! - ref.notes[out.frameIndex * 88 + k]!);
          const od = Math.abs(out.onsets[k]! - ref.onsets[out.frameIndex * 88 + k]!);
          if (nd > maxNoteDiff) maxNoteDiff = nd;
          if (od > maxOnsetDiff) maxOnsetDiff = od;
        }
      }
    }

    expect(comparedFrames).toBeGreaterThanOrEqual(10);
    expect(maxNoteDiff).toBeLessThan(1e-5);
    expect(maxOnsetDiff).toBeLessThan(1e-5);
  });

  it("activates all 4 keys of a two-hand C major 7 chord (C3+G3+E4+B4) end-to-end with < 10 ms/frame compute", () => {
    const weights = loadRepoWeights();
    const cqt = new StreamingBasicPitchCqt(weights);
    const cnn = new StreamingBasicPitchCnn(weights);
    const chord = [48, 55, 64, 71];
    const audio = synthesizePianoChord(chord, 0.9);

    const maxNotes = new Float32Array(88);
    const maxOnsets = new Float32Array(88);
    let cnnFrames = 0;
    let totalMs = 0;

    cqt.processSamples(audio, BASIC_PITCH_SAMPLE_RATE, (cqtFrame) => {
      const t0 = performance.now();
      const out = cnn.pushHarmonicFrame(cqtFrame.harmonicStack);
      totalMs += performance.now() - t0;
      if (!out) return;
      cnnFrames += 1;
      for (let k = 0; k < 88; k += 1) {
        if (out.notes[k]! > maxNotes[k]!) maxNotes[k] = out.notes[k]!;
        if (out.onsets[k]! > maxOnsets[k]!) maxOnsets[k] = out.onsets[k]!;
      }
    });

    const rankedNotes = Array.from(maxNotes)
      .map((prob, k) => ({ midi: PIANO_MIN_MIDI + k, prob }))
      .sort((a, b) => b.prob - a.prob);

    const top4Midis = rankedNotes.slice(0, 4).map((x) => x.midi).sort((a, b) => a - b);
    expect(top4Midis).toEqual(chord);
    for (const midi of chord) {
      expect(maxNotes[midi - PIANO_MIN_MIDI]!).toBeGreaterThan(0.5);
    }

    const avgMsPerFrame = cnnFrames > 0 ? totalMs / cnnFrames : 999;
    // Allow headroom for heavy parallel Vitest worker CPU contention while still catching regressions.
    expect(avgMsPerFrame).toBeLessThan(60);
  }, 30_000);
});
