import {
  DEFAULT_TUNING_A4_HZ,
  INTERNAL_SAMPLE_RATE,
  clampTuningA4Hz,
} from "./polyphonicCqt";
import type { BasicPitchWeights } from "./basicPitchWeights";

export const BASIC_PITCH_SAMPLE_RATE = INTERNAL_SAMPLE_RATE; // 22,050 Hz
export const BASIC_PITCH_FFT_HOP = 256; // 11.61 ms per CQT frame
export const BASIC_PITCH_CQT_BINS = 309; // 3 bins/semitone starting at A0 (27.5 Hz)
export const BASIC_PITCH_CONTOUR_BINS = 264; // 88 keys * 3 bins/semitone
export const BASIC_PITCH_NOTE_BINS = 88; // MIDI 21..108
export const BASIC_PITCH_HARMONICS = 8;
export const BASIC_PITCH_HARMONIC_SHIFTS = [-36, 0, 36, 57, 72, 84, 93, 101] as const;

const NUM_CQT_OCTAVES = 9; // stages 0..8 -> 9 * 36 = 324 bins -> slice last 309 bins (skip lowest 15)
const BINS_PER_OCTAVE = 36;
const KERNEL_LEN = 256;
const STAGE_RING_SIZE = 4096; // power of 2, accommodates aligned lag + 256-sample CQT window
const STAGE_RING_MASK = STAGE_RING_SIZE - 1;
const TRIMMED_LOW_BINS = 15; // 324 - 309 = 15 (bin 15 of stage 8 = 27.500 Hz = A0)
/**
 * Target center-of-mass alignment lag across octave stages (in internal 22,050 Hz samples).
 * 2048 samples = 92.88 ms aligns Stages 0..4 (all harmonics from C3..E9) to the EXACT same
 * timestamp so Basic Pitch's 8-harmonic stack sees synchronized fundamentals and overtones!
 */
const ALIGN_CENTER_LAG_BASE_SAMPLES = 2048;

/**
 * 15-tap linear-phase half-band low-pass FIR filter (Hann-windowed sinc).
 * Only 7-sample group delay (18x lower bass lag than offline 256-tap decimation)
 * with >55 dB stopband aliasing rejection.
 */
const LOW_LATENCY_HALFBAND_FIR = (() => {
  const taps = new Float32Array(15);
  const center = 7;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    const n = i - center;
    const sinc = n === 0 ? 0.5 : Math.sin(0.5 * Math.PI * n) / (Math.PI * n);
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / 14));
    const val = sinc * hann;
    taps[i] = val;
    sum += val;
  }
  for (let i = 0; i < 15; i += 1) {
    taps[i] = taps[i]! / sum;
  }
  return taps;
})();

/**
 * Sliding window length for streaming NormalizedLog (128 frames ~= 1.49 s),
 * closely matching Basic Pitch's 2-second clip normalization without waiting 2 s.
 */
const NORM_HISTORY_FRAMES = 128;
/** Minimum dB ceiling so pure silence does not normalize room hiss up to 1.0. */
const SILENCE_CEILING_DB = -36;
const MAX_DYNAMIC_RANGE_DB = 80;

export interface BasicPitchCqtFrame {
  readonly timeSeconds: number;
  readonly rms: number;
  readonly spectralNorm: number;
  readonly activeJumpBinCount: number;
  /** Raw CQT magnitudes across all 309 bins (3 bins/semitone from A0). */
  readonly cqtMagnitudes: Float32Array;
  /** Normalized + BatchNorm + Harmonic-Stacked tensor [264 * 8] (row-major [f][h]). */
  readonly harmonicStack: Float32Array;
}

export class StreamingBasicPitchCqt {
  private readonly cqtRealByBin: Float32Array[]; // 36 x Float32Array(256)
  private readonly cqtImagByBin: Float32Array[]; // 36 x Float32Array(256)
  private readonly cqtSqrt: Float32Array; // 309
  private readonly logEps: number;
  private readonly logScale: number;
  private readonly bnScale: number;
  private readonly bnOffset: number;

  private tuningA4Hz: number;

  // 9-stage octave decimation ring buffers + per-stage temporal alignment lags
  private readonly stageRings: Float32Array[];
  private readonly stageWritePos: Int32Array;
  private readonly stageRightLag: Int32Array;
  private readonly stageFilterDelay: Float32Array[];
  private readonly stageDecimToggle: Uint8Array;

  // Resampler state (arbitrary sampleRate + tuningA4Hz pitch shift -> 22,050 Hz @ A4=440)
  private resamplePhase = 0;
  private resamplePrevSample = 0;
  private readonly hopBuffer = new Float32Array(BASIC_PITCH_FFT_HOP);
  private hopFill = 0;
  private totalInternalSamples = 0;

  // Reusable per-frame buffers (zero GC in hot loop)
  private readonly cqtMagnitudes = new Float32Array(BASIC_PITCH_CQT_BINS);
  private readonly prevCqtMagnitudes = new Float32Array(BASIC_PITCH_CQT_BINS);
  private readonly dbFrame = new Float32Array(BASIC_PITCH_CQT_BINS);
  private readonly bnFrame = new Float32Array(BASIC_PITCH_CQT_BINS);
  private readonly harmonicStack = new Float32Array(
    BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS,
  );

  // Sliding min/max dB history for streaming NormalizedLog
  private readonly historyMaxDb = new Float32Array(NORM_HISTORY_FRAMES);
  private readonly historyMinDb = new Float32Array(NORM_HISTORY_FRAMES);
  private historyWritePos = 0;
  private historyCount = 0;

  constructor(weights: BasicPitchWeights, tuningA4Hz = DEFAULT_TUNING_A4_HZ) {
    this.tuningA4Hz = clampTuningA4Hz(tuningA4Hz);
    this.cqtSqrt = weights.cqtSqrt;
    this.logEps = Math.max(1e-10, weights.logEps);
    this.logScale = weights.logScale;
    this.bnScale = weights.inputBnScale;
    this.bnOffset = weights.inputBnOffset;

    // Transpose [256, 36] -> 36 contiguous [256] kernels for L1-friendly dot products
    this.cqtRealByBin = Array.from({ length: BINS_PER_OCTAVE }, (_, b) => {
      const row = new Float32Array(KERNEL_LEN);
      for (let t = 0; t < KERNEL_LEN; t += 1) {
        row[t] = weights.cqtReal[t * BINS_PER_OCTAVE + b]!;
      }
      return row;
    });
    this.cqtImagByBin = Array.from({ length: BINS_PER_OCTAVE }, (_, b) => {
      const row = new Float32Array(KERNEL_LEN);
      for (let t = 0; t < KERNEL_LEN; t += 1) {
        row[t] = weights.cqtImag[t * BINS_PER_OCTAVE + b]!;
      }
      return row;
    });

    this.stageRings = Array.from(
      { length: NUM_CQT_OCTAVES },
      () => new Float32Array(STAGE_RING_SIZE),
    );
    this.stageWritePos = new Int32Array(NUM_CQT_OCTAVES);
    // Align window centers across Stages 0..4 onto ALIGN_CENTER_LAG_BASE_SAMPLES (92.9 ms)
    // accounting for cumulative 7-sample FIR decimation delay per stage.
    this.stageRightLag = new Int32Array(NUM_CQT_OCTAVES);
    for (let s = 0; s < NUM_CQT_OCTAVES; s += 1) {
      const stageHalfWinBase = (KERNEL_LEN * 0.5) * (1 << s);
      const firCumDelayBase = s === 0 ? 0 : 7 * ((1 << s) - 1);
      const currentCenterBase = stageHalfWinBase + firCumDelayBase;
      const extraLagBase = Math.max(0, ALIGN_CENTER_LAG_BASE_SAMPLES - currentCenterBase);
      const extraLagStage = Math.round(extraLagBase / (1 << s));
      this.stageRightLag[s] = Math.min(STAGE_RING_SIZE - KERNEL_LEN - 16, extraLagStage);
    }
    this.stageFilterDelay = Array.from(
      { length: NUM_CQT_OCTAVES },
      () => new Float32Array(LOW_LATENCY_HALFBAND_FIR.length),
    );
    this.stageDecimToggle = new Uint8Array(NUM_CQT_OCTAVES);

    this.historyMaxDb.fill(-100);
    this.historyMinDb.fill(-100);
  }

  getTuningA4Hz(): number {
    return this.tuningA4Hz;
  }

  setTuningA4Hz(nextTuningHz: number): void {
    this.tuningA4Hz = clampTuningA4Hz(nextTuningHz);
  }

  reset(): void {
    for (let s = 0; s < NUM_CQT_OCTAVES; s += 1) {
      this.stageRings[s]!.fill(0);
      this.stageFilterDelay[s]!.fill(0);
    }
    this.stageWritePos.fill(0);
    this.stageDecimToggle.fill(0);
    this.resamplePhase = 0;
    this.resamplePrevSample = 0;
    this.hopFill = 0;
    this.totalInternalSamples = 0;
    this.cqtMagnitudes.fill(0);
    this.prevCqtMagnitudes.fill(0);
    this.dbFrame.fill(-100);
    this.bnFrame.fill(0);
    this.harmonicStack.fill(0);
    this.historyMaxDb.fill(-100);
    this.historyMinDb.fill(-100);
    this.historyWritePos = 0;
    this.historyCount = 0;
  }

  /**
   * Stream arbitrary mono PCM samples at `inputSampleRate` and invoke `onFrame`
   * every 256 internal samples (11.61 ms @ 22,050 Hz).
   */
  processSamples(
    samples: Float32Array,
    inputSampleRate: number,
    onFrame: (frame: BasicPitchCqtFrame) => void,
  ): void {
    if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0 || samples.length === 0) {
      return;
    }

    // Scale resampling step by (440 / tuningA4Hz) so a piano tuned to e.g. 432 Hz
    // is sped up slightly to align seamlessly with Spotify Basic Pitch's 440 Hz CQT grid!
    const tuningRatio = DEFAULT_TUNING_A4_HZ / this.tuningA4Hz;
    const step = (inputSampleRate / BASIC_PITCH_SAMPLE_RATE) * tuningRatio;

    if (Math.abs(step - 1) < 1e-4) {
      let offset = 0;
      while (offset < samples.length) {
        const needed = BASIC_PITCH_FFT_HOP - this.hopFill;
        const copyLen = Math.min(needed, samples.length - offset);
        this.hopBuffer.set(samples.subarray(offset, offset + copyLen), this.hopFill);
        this.hopFill += copyLen;
        offset += copyLen;
        if (this.hopFill === BASIC_PITCH_FFT_HOP) {
          const frame = this.analyzeInternalHop(this.hopBuffer);
          this.hopFill = 0;
          onFrame(frame);
        }
      }
      return;
    }

    let phase = this.resamplePhase;
    const prev = this.resamplePrevSample;
    const len = samples.length;

    while (phase < len) {
      const idx = Math.floor(phase);
      const frac = phase - idx;
      const s0 = idx <= 0 ? prev : samples[idx - 1]!;
      const s1 = samples[idx]!;
      const s2 = idx + 1 < len ? samples[idx + 1]! : s1;

      const sample = step >= 1.5
        ? 0.25 * s0 + 0.5 * (s1 + (s2 - s1) * frac) + 0.25 * s2
        : s1 + (s2 - s1) * frac;

      this.hopBuffer[this.hopFill] = sample;
      this.hopFill += 1;

      if (this.hopFill === BASIC_PITCH_FFT_HOP) {
        const frame = this.analyzeInternalHop(this.hopBuffer);
        this.hopFill = 0;
        onFrame(frame);
      }

      phase += step;
    }

    this.resamplePhase = phase - len;
    this.resamplePrevSample = samples[len - 1]!;
  }

  /**
   * Process one exact 256-sample hop at 22,050 Hz and return the harmonic-stacked
   * feature slice `[264, 8]` ready for `StreamingBasicPitchCnn`.
   */
  analyzeInternalHop(hop: Float32Array): BasicPitchCqtFrame {
    let sumSq = 0;
    for (let i = 0; i < hop.length; i += 1) {
      const x = hop[i]!;
      sumSq += x * x;
      this.pushStageSample(0, x);
    }
    this.totalInternalSamples += hop.length;
    const rms = Math.sqrt(sumSq / hop.length);
    const timeSeconds = this.totalInternalSamples / BASIC_PITCH_SAMPLE_RATE;

    // 1. Compute all 309 CQT2010v2 bins using Spotify's exact [256, 36] kernels + Sqrt scale
    let normSq = 0;
    let activeJumpBinCount = 0;
    let frameMaxDb = -Infinity;
    let frameMinDb = Infinity;

    for (let stage = NUM_CQT_OCTAVES - 1; stage >= 0; stage -= 1) {
      const ring = this.stageRings[stage]!;
      const writePos = this.stageWritePos[stage]!;
      const rightLag = this.stageRightLag[stage]!;
      const startBinInOctave = stage === NUM_CQT_OCTAVES - 1 ? TRIMMED_LOW_BINS : 0;
      const octaveBaseOut =
        (NUM_CQT_OCTAVES - 1 - stage) * BINS_PER_OCTAVE - TRIMMED_LOW_BINS;

      for (let b = startBinInOctave; b < BINS_PER_OCTAVE; b += 1) {
        const outIdx = octaveBaseOut + b;
        const kReal = this.cqtRealByBin[b]!;
        const kImag = this.cqtImagByBin[b]!;

        let re = 0;
        let im = 0;
        let rIdx = (writePos - rightLag - KERNEL_LEN) & STAGE_RING_MASK;
        for (let t = 0; t < KERNEL_LEN; t += 1) {
          const sample = ring[rIdx]!;
          re += sample * kReal[t]!;
          im += sample * kImag[t]!;
          rIdx = (rIdx + 1) & STAGE_RING_MASK;
        }

        // Exact Spotify CQT2010v2 scaling: mag * cqtSqrt[outIdx] (no extra per-stage attenuation;
        // decimation preserves unit DC gain and cqtSqrt carries the exact sqrt(N_k) normalization).
        const mag = Math.sqrt(re * re + im * im) * this.cqtSqrt[outIdx]!;

        const prevMag = this.prevCqtMagnitudes[outIdx]!;
        if (mag - prevMag > Math.max(0.05, prevMag * 0.65)) {
          activeJumpBinCount += 1;
        }
        this.prevCqtMagnitudes[outIdx] = mag;
        this.cqtMagnitudes[outIdx] = mag;
        normSq += mag * mag;

        // Exact NormalizedLog step 1: 10 * log10(mag^2 + 1e-10)
        const db = Math.log(mag * mag + this.logEps) * this.logScale;
        this.dbFrame[outIdx] = db;
        if (db > frameMaxDb) frameMaxDb = db;
        if (db < frameMinDb) frameMinDb = db;
      }
    }

    const spectralNorm = Math.sqrt(normSq);

    // 2. Streaming NormalizedLog min-max normalization + input BatchNorm
    this.historyMaxDb[this.historyWritePos] = frameMaxDb;
    this.historyMinDb[this.historyWritePos] = frameMinDb;
    this.historyWritePos = (this.historyWritePos + 1) % NORM_HISTORY_FRAMES;
    if (this.historyCount < NORM_HISTORY_FRAMES) this.historyCount += 1;

    let windowMaxDb = -Infinity;
    let windowMinDb = Infinity;
    for (let i = 0; i < this.historyCount; i += 1) {
      const mx = this.historyMaxDb[i]!;
      const mn = this.historyMinDb[i]!;
      if (mx > windowMaxDb) windowMaxDb = mx;
      if (mn < windowMinDb) windowMinDb = mn;
    }

    // Silence guard: prevent pure silence from normalizing -90 dB hiss to 1.0
    const effectiveMaxDb = Math.max(windowMaxDb, SILENCE_CEILING_DB);
    const effectiveMinDb = Math.max(windowMinDb, effectiveMaxDb - MAX_DYNAMIC_RANGE_DB);
    const spanDb = effectiveMaxDb - effectiveMinDb;
    const invSpan = spanDb > 1e-5 ? 1 / spanDb : 0;

    const bnScale = this.bnScale;
    const bnOffset = this.bnOffset;
    for (let b = 0; b < BASIC_PITCH_CQT_BINS; b += 1) {
      const clampedDb = Math.max(effectiveMinDb, Math.min(effectiveMaxDb, this.dbFrame[b]!));
      const norm = invSpan > 0 ? (clampedDb - effectiveMinDb) * invSpan : 0;
      this.bnFrame[b] = norm * bnScale + bnOffset;
    }

    // 3. Exact Spotify HarmonicStacking: shifts [-36, 0, 36, 57, 72, 84, 93, 101] -> [264, 8]
    const out = this.harmonicStack;
    for (let f = 0; f < BASIC_PITCH_CONTOUR_BINS; f += 1) {
      const rowBase = f * BASIC_PITCH_HARMONICS;
      for (let h = 0; h < BASIC_PITCH_HARMONICS; h += 1) {
        const srcIdx = f + BASIC_PITCH_HARMONIC_SHIFTS[h]!;
        out[rowBase + h] =
          srcIdx >= 0 && srcIdx < BASIC_PITCH_CQT_BINS ? this.bnFrame[srcIdx]! : 0;
      }
    }

    return {
      timeSeconds,
      rms,
      spectralNorm,
      activeJumpBinCount,
      cqtMagnitudes: this.cqtMagnitudes,
      harmonicStack: this.harmonicStack,
    };
  }

  private pushStageSample(stage: number, sample: number): void {
    const ring = this.stageRings[stage]!;
    const pos = this.stageWritePos[stage]!;
    ring[pos] = sample;
    this.stageWritePos[stage] = (pos + 1) & STAGE_RING_MASK;

    if (stage + 1 >= NUM_CQT_OCTAVES) return;

    const delay = this.stageFilterDelay[stage]!;
    for (let i = delay.length - 1; i > 0; i -= 1) {
      delay[i] = delay[i - 1]!;
    }
    delay[0] = sample;

    const toggle = this.stageDecimToggle[stage]! ^ 1;
    this.stageDecimToggle[stage] = toggle;
    if (toggle === 0) {
      let filtered = 0;
      for (let i = 0; i < LOW_LATENCY_HALFBAND_FIR.length; i += 1) {
        const coeff = LOW_LATENCY_HALFBAND_FIR[i]!;
        if (coeff !== 0) {
          filtered += coeff * delay[i]!;
        }
      }
      this.pushStageSample(stage + 1, filtered);
    }
  }
}
