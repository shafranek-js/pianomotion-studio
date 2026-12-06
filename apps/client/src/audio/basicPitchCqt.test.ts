// @ts-expect-error Vitest runs this checked-in asset test in Node; Node types are excluded from app source compilation.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseBasicPitchWeights } from "./basicPitchWeights";
import {
  BASIC_PITCH_CONTOUR_BINS,
  BASIC_PITCH_CQT_BINS,
  BASIC_PITCH_HARMONICS,
  BASIC_PITCH_SAMPLE_RATE,
  StreamingBasicPitchCqt,
} from "./basicPitchCqt";

function loadRepoWeights() {
  const bytes = readFileSync(
    new URL("../../../../assets/models/basic-pitch/basic-pitch-icassp2022.bin", import.meta.url),
  );
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return parseBasicPitchWeights(ab);
}

function makeSine(freqHz: number, durationSec: number, sampleRate = BASIC_PITCH_SAMPLE_RATE, amp = 0.4): Float32Array {
  const len = Math.ceil(durationSec * sampleRate);
  const out = new Float32Array(len);
  const w = (2 * Math.PI * freqHz) / sampleRate;
  for (let i = 0; i < len; i += 1) {
    out[i] = amp * Math.sin(w * i);
  }
  return out;
}

describe("BasicPitchWeights & StreamingBasicPitchCqt", () => {
  it("parses the pinned BPW1 weights cleanly with exact Spotify Basic Pitch tensor shapes", () => {
    const weights = loadRepoWeights();
    expect(weights.header.format).toBe("BPW1");
    expect(weights.header.license).toBe("Apache-2.0");
    expect(weights.header.cqtBins).toBe(BASIC_PITCH_CQT_BINS);
    expect(weights.header.contourBins).toBe(BASIC_PITCH_CONTOUR_BINS);
    expect(weights.conv1W.length).toBe(3 * 39 * 8 * 8);
    expect(weights.onset1W.length).toBe(5 * 5 * 8 * 32);
    expect(weights.inputBnScale).toBeCloseTo(2.480741, 4);
    expect(weights.inputBnOffset).toBeCloseTo(-0.876918, 4);
  });

  it("maps A4 (440 Hz) to exact contour bin 144 (MIDI 69 = (69-21)*3) and stacks harmonics correctly", () => {
    const weights = loadRepoWeights();
    const cqt = new StreamingBasicPitchCqt(weights);
    // A4 (440 Hz) + its 2nd harmonic A5 (880 Hz)
    const audio = makeSine(440, 0.35);
    const h2 = makeSine(880, 0.35, BASIC_PITCH_SAMPLE_RATE, 0.25);
    for (let i = 0; i < audio.length; i += 1) audio[i] = audio[i]! + h2[i]!;

    let lastMags = new Float32Array(BASIC_PITCH_CQT_BINS);
    let lastStack = new Float32Array(BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS);
    cqt.processSamples(audio, BASIC_PITCH_SAMPLE_RATE, (frame) => {
      lastMags = new Float32Array(frame.cqtMagnitudes);
      lastStack = new Float32Array(frame.harmonicStack);
    });

    // A4 = MIDI 69 -> (69 - 21) * 3 = bin 144 (allow +/-1 bin = +/-33 cents)
    let peakBin = 0;
    let peakVal = -1;
    for (let b = 0; b < BASIC_PITCH_CQT_BINS; b += 1) {
      if (lastMags[b]! > peakVal) {
        peakVal = lastMags[b]!;
        peakBin = b;
      }
    }
    expect(Math.abs(peakBin - 144)).toBeLessThanOrEqual(1);

    // At bin 144, channel 1 (fundamental, shift 0) AND channel 2 (2nd harmonic, shift +36) must be high!
    const fBase = peakBin * BASIC_PITCH_HARMONICS;
    expect(lastStack[fBase + 1]!).toBeGreaterThan(0.5);
    expect(lastStack[fBase + 2]!).toBeGreaterThan(0.2);
  });

  it("aligns custom 432 Hz piano tuning directly onto A4 bin 144 via pitch-adjusted resampling", () => {
    const weights = loadRepoWeights();
    const cqt = new StreamingBasicPitchCqt(weights, 432);
    const audio = makeSine(432, 0.35, 48000);

    let lastMags = new Float32Array(BASIC_PITCH_CQT_BINS);
    cqt.processSamples(audio, 48000, (frame) => {
      lastMags = new Float32Array(frame.cqtMagnitudes);
    });

    let peakBin = 0;
    let peakVal = -1;
    for (let b = 0; b < BASIC_PITCH_CQT_BINS; b += 1) {
      if (lastMags[b]! > peakVal) {
        peakVal = lastMags[b]!;
        peakBin = b;
      }
    }
    expect(Math.abs(peakBin - 144)).toBeLessThanOrEqual(1);
  });

  it("keeps silence safely below positive activation (no room-noise blowup in streaming NormalizedLog)", () => {
    const weights = loadRepoWeights();
    const cqt = new StreamingBasicPitchCqt(weights);
    const silence = new Float32Array(BASIC_PITCH_SAMPLE_RATE * 0.4);
    let maxBn = -Infinity;

    cqt.processSamples(silence, BASIC_PITCH_SAMPLE_RATE, (frame) => {
      for (let i = 0; i < frame.harmonicStack.length; i += 1) {
        if (frame.harmonicStack[i]! > maxBn) maxBn = frame.harmonicStack[i]!;
      }
    });

    // In pure silence, NormalizedLog = 0 -> inputBn = -0.877 (and zero-padded subharmonic = 0)
    expect(maxBn).toBeLessThanOrEqual(0.01);
  });
});
