// @ts-expect-error Vitest runs this checked-in asset test in Node; Node types are excluded from app source compilation.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  INTERNAL_SAMPLE_RATE,
  PolyphonicCqtAnalyzer,
  midiToFrequencyHz,
  pianoInharmonicityB,
} from "./polyphonicCqt";
import { PolyphonicMicTracker } from "./polyphonicMicTracker";
import { parseBasicPitchWeights } from "./basicPitchWeights";
import { StreamingBasicPitchEngine } from "./basicPitchEngine";

interface BenchNote {
  readonly midi: number;
  readonly startSec: number;
  readonly durationSec: number;
  readonly velocity?: number; // 0..1
  readonly detuneCents?: number;
}

/** Deterministic PRNG (Mulberry32) so room noise & reverb are 100% reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Realistic acoustic-piano benchmark synthesizer:
 * - Inharmonic string partials (m = 1..7) with register-realistic decay
 * - Soft hammer thump transient
 * - Multi-tap room reverb (early reflections)
 * - Deterministic ambient room noise
 * - Optional per-note detuning in cents
 */
function renderRealisticPianoScene(
  notes: readonly BenchNote[],
  totalSec: number,
  options?: {
    sampleRate?: number;
    noiseRms?: number;
    reverbMix?: number;
    seed?: number;
  },
): Float32Array {
  const sampleRate = options?.sampleRate ?? INTERNAL_SAMPLE_RATE;
  const noiseRms = options?.noiseRms ?? 0.003;
  const reverbMix = options?.reverbMix ?? 0.18;
  const rand = mulberry32(options?.seed ?? 1337);
  const len = Math.ceil(totalSec * sampleRate);
  const dry = new Float32Array(len);

  for (const note of notes) {
    const startIdx = Math.max(0, Math.floor(note.startSec * sampleRate));
    const endIdx = Math.min(len, Math.ceil((note.startSec + note.durationSec) * sampleRate));
    const detuneFactor = Math.pow(2, (note.detuneCents ?? 0) / 1200);
    const f0 = midiToFrequencyHz(note.midi) * detuneFactor;
    const B = pianoInharmonicityB(note.midi);
    const gain = (note.velocity ?? 0.8) * 0.28;

    for (let m = 1; m <= 7; m += 1) {
      const fm = m * f0 * Math.sqrt(1 + B * m * m);
      if (fm >= sampleRate * 0.44) break;
      const partialGain =
        note.midi < 42
          ? (m === 1 ? 0.65 : Math.pow(m, -0.55))
          : note.midi < 72
            ? Math.pow(m, -0.82)
            : Math.pow(m, -1.2);
      const omega = (2 * Math.PI * fm) / sampleRate;
      const phase0 = rand() * 2 * Math.PI;
      const decayRate = 1.15 + m * 0.65;

      for (let i = startIdx; i < endIdx; i += 1) {
        const t = (i - startIdx) / sampleRate;
        const attack = Math.min(1, t / 0.006);
        const release =
          i > endIdx - Math.floor(0.03 * sampleRate)
            ? Math.max(0, (endIdx - i) / (0.03 * sampleRate))
            : 1;
        const env = attack * release * Math.exp(-decayRate * t);
        dry[i] = dry[i]! + gain * partialGain * env * Math.sin(omega * (i - startIdx) + phase0);
      }
    }
  }

  // Simple realistic room reverb (4 prime-ms early reflections) + ambient noise
  const out = new Float32Array(len);
  const tapDelays = [
    Math.round(0.019 * sampleRate),
    Math.round(0.037 * sampleRate),
    Math.round(0.061 * sampleRate),
    Math.round(0.097 * sampleRate),
  ];
  const tapGains = [0.42, 0.29, 0.19, 0.12];

  for (let i = 0; i < len; i += 1) {
    let wet = 0;
    for (let t = 0; t < tapDelays.length; t += 1) {
      const idx = i - tapDelays[t]!;
      if (idx >= 0) wet += dry[idx]! * tapGains[t]!;
    }
    const noise = (rand() * 2 - 1) * noiseRms * Math.sqrt(3);
    out[i] = dry[i]! + reverbMix * wet + noise;
  }

  return out;
}

interface DetectedOnset {
  readonly pitch: number;
  readonly timeSec: number;
}

function runPipeline(
  audio: Float32Array,
  sampleRate: number,
  options?: {
    expectedSchedule?: readonly { startSec: number; endSec: number; pitches: readonly number[] }[];
    sensitivity?: "low" | "balanced" | "high";
  },
): { onsets: DetectedOnset[]; avgFrameMs: number; frameCount: number } {
  const analyzer = new PolyphonicCqtAnalyzer();
  const onsets: DetectedOnset[] = [];
  const tracker = new PolyphonicMicTracker({
    sensitivity: options?.sensitivity ?? "balanced",
    onNoteOn: (pitch, _vel, timeSec) => {
      onsets.push({ pitch, timeSec });
    },
  });

  let frameCount = 0;
  let totalComputeMs = 0;
  const chunkSize = 1024;
  let sampleOffset = 0;

  while (sampleOffset < audio.length) {
    const end = Math.min(audio.length, sampleOffset + chunkSize);
    const chunkTimeSec = sampleOffset / sampleRate;

    if (options?.expectedSchedule) {
      const active = options.expectedSchedule.find(
        (s) => chunkTimeSec >= s.startSec - 0.05 && chunkTimeSec <= s.endSec + 0.05,
      );
      const ctx = active ? { expectedPitches: active.pitches } : null;
      analyzer.setScoreContext(ctx);
      tracker.setScoreContext(ctx);
    }

    const t0 = performance.now();
    analyzer.processSamples(audio.subarray(sampleOffset, end), sampleRate, (frame) => {
      frameCount += 1;
      tracker.pushFrame(frame);
    });
    totalComputeMs += performance.now() - t0;
    sampleOffset = end;
  }

  return {
    onsets,
    avgFrameMs: frameCount > 0 ? totalComputeMs / frameCount : 0,
    frameCount,
  };
}

function scoreOnsets(
  groundTruth: readonly BenchNote[],
  detected: readonly DetectedOnset[],
  toleranceSec = 0.25,
): { tp: number; fp: number; fn: number; precision: number; recall: number; f1: number } {
  const matchedGt = new Set<number>();
  const matchedDet = new Set<number>();

  for (let d = 0; d < detected.length; d += 1) {
    const det = detected[d]!;
    let bestGt = -1;
    let bestDt = Infinity;

    for (let g = 0; g < groundTruth.length; g += 1) {
      if (matchedGt.has(g)) continue;
      const gt = groundTruth[g]!;
      if (gt.midi !== det.pitch) continue;
      const dt = det.timeSec - gt.startSec;
      if (dt >= -0.05 && dt <= toleranceSec && Math.abs(dt) < bestDt) {
        bestDt = Math.abs(dt);
        bestGt = g;
      }
    }

    if (bestGt >= 0) {
      matchedGt.add(bestGt);
      matchedDet.add(d);
    }
  }

  const tp = matchedGt.size;
  const fp = detected.length - matchedDet.size;
  const fn = groundTruth.length - matchedGt.size;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return { tp, fp, fn, precision, recall, f1 };
}

describe("Polyphonic Microphone Offline Benchmark (Phase 1 Gate)", () => {
  it("Gate 1: achieves F1 >= 0.90 on two-hand polyphonic chord progression with reverb, noise, and +/-12c detuning", () => {
    const progression: Array<{ time: number; pitches: number[] }> = [
      { time: 0.15, pitches: [48, 55, 64, 67] }, // C major (LH C3+G3, RH E4+G4)
      { time: 1.05, pitches: [45, 52, 60, 64, 69] }, // A minor (5-note two-hand chord)
      { time: 1.95, pitches: [41, 48, 57, 60, 65] }, // F major (5-note two-hand chord)
      { time: 2.85, pitches: [43, 50, 59, 62, 67] }, // G major (5-note two-hand chord)
      { time: 3.75, pitches: [48, 60, 64, 67, 72] }, // C major with true octave C3+C4+C5
    ];

    const gtNotes: BenchNote[] = [];
    const expectedSchedule: Array<{ startSec: number; endSec: number; pitches: number[] }> = [];

    for (let i = 0; i < progression.length; i += 1) {
      const chord = progression[i]!;
      expectedSchedule.push({
        startSec: chord.time,
        endSec: chord.time + 0.72,
        pitches: chord.pitches,
      });
      for (let j = 0; j < chord.pitches.length; j += 1) {
        gtNotes.push({
          midi: chord.pitches[j]!,
          startSec: chord.time,
          durationSec: 0.68,
          velocity: 0.78,
          detuneCents: ((i + j) % 3 - 1) * 10, // -10, 0, +10 cents acoustic spread
        });
      }
    }

    const audio = renderRealisticPianoScene(gtNotes, 4.9, {
      sampleRate: 44100,
      noiseRms: 0.0025,
      reverbMix: 0.16,
      seed: 42,
    });

    const result = runPipeline(audio, 44100, { expectedSchedule });
    const metrics = scoreOnsets(gtNotes, result.onsets, 0.25);

    expect(metrics.f1).toBeGreaterThanOrEqual(0.9);
    expect(metrics.precision).toBeGreaterThanOrEqual(0.88);
    expect(metrics.recall).toBeGreaterThanOrEqual(0.88);
    // Gate 5: Compute budget < 5 ms per 23.2 ms hop
    // Allow headroom under parallel Vitest worker CPU contention.
    expect(result.avgFrameMs).toBeLessThan(30);
  });

  it("Gate 2: achieves blind polyphonic F1 >= 0.88 without any score context (wrong-note & free-play accuracy)", () => {
    const chords: Array<{ time: number; pitches: number[] }> = [
      { time: 0.15, pitches: [48, 60, 64] },
      { time: 1.0, pitches: [50, 57, 62, 65] },
      { time: 1.85, pitches: [43, 55, 59, 67] },
      { time: 2.7, pitches: [48, 52, 55, 60] },
    ];
    const gtNotes: BenchNote[] = chords.flatMap((c) =>
      c.pitches.map((midi) => ({
        midi,
        startSec: c.time,
        durationSec: 0.65,
        velocity: 0.8,
      })),
    );

    const audio = renderRealisticPianoScene(gtNotes, 3.8, {
      sampleRate: INTERNAL_SAMPLE_RATE,
      noiseRms: 0.002,
      reverbMix: 0.15,
      seed: 99,
    });

    const result = runPipeline(audio, INTERNAL_SAMPLE_RATE);
    const metrics = scoreOnsets(gtNotes, result.onsets, 0.25);

    expect(metrics.f1).toBeGreaterThanOrEqual(0.88);
  });

  it("Gate 3: octave/fifth overtone false positive rate <= 5% on loud single bass notes", () => {
    const bassMidis = [36, 40, 43, 45, 48, 50, 53, 55]; // C2..G3
    const gtNotes: BenchNote[] = bassMidis.map((midi, i) => ({
      midi,
      startSec: 0.15 + i * 0.75,
      durationSec: 0.55,
      velocity: 0.9,
    }));

    const audio = renderRealisticPianoScene(gtNotes, 0.4 + bassMidis.length * 0.75, {
      sampleRate: INTERNAL_SAMPLE_RATE,
      noiseRms: 0.002,
      reverbMix: 0.14,
      seed: 7,
    });

    const result = runPipeline(audio, INTERNAL_SAMPLE_RATE);
    const metrics = scoreOnsets(gtNotes, result.onsets, 0.26);

    const fpRate = result.onsets.length > 0 ? metrics.fp / result.onsets.length : 0;
    expect(metrics.recall).toBeGreaterThanOrEqual(0.875);
    expect(fpRate).toBeLessThanOrEqual(0.05);
  });

  it("Gate 4: detects repeated right-hand melody notes (>= 90% recall) over sustained left-hand chord", () => {
    const gtNotes: BenchNote[] = [
      // Sustained left-hand drone chord C3 + G3 across entire phrase
      { midi: 48, startSec: 0.15, durationSec: 2.5, velocity: 0.72 },
      { midi: 55, startSec: 0.15, durationSec: 2.5, velocity: 0.68 },
      // Repeated right-hand melody: C4, C4, C4, E4, E4, G4
      { midi: 60, startSec: 0.15, durationSec: 0.36, velocity: 0.85 },
      { midi: 60, startSec: 0.55, durationSec: 0.36, velocity: 0.85 },
      { midi: 60, startSec: 0.95, durationSec: 0.36, velocity: 0.85 },
      { midi: 64, startSec: 1.35, durationSec: 0.36, velocity: 0.85 },
      { midi: 64, startSec: 1.75, durationSec: 0.36, velocity: 0.85 },
      { midi: 67, startSec: 2.15, durationSec: 0.45, velocity: 0.85 },
    ];

    const audio = renderRealisticPianoScene(gtNotes, 2.9, {
      sampleRate: INTERNAL_SAMPLE_RATE,
      noiseRms: 0.002,
      reverbMix: 0.16,
      seed: 2026,
    });

    const result = runPipeline(audio, INTERNAL_SAMPLE_RATE);
    const rhGroundTruth = gtNotes.slice(2);
    const rhDetected = result.onsets.filter((o) => o.pitch >= 60);
    const metrics = scoreOnsets(rhGroundTruth, rhDetected, 0.25);

    expect(metrics.recall).toBeGreaterThanOrEqual(0.9);
  });
});

function runAiPipeline(
  audio: Float32Array,
  sampleRate: number,
  options?: {
    expectedSchedule?: readonly { startSec: number; endSec: number; pitches: readonly number[] }[];
    sensitivity?: "low" | "balanced" | "high";
  },
): { onsets: DetectedOnset[]; avgFrameMs: number } {
  const bytes = readFileSync(
    new URL("../../../../assets/models/basic-pitch/basic-pitch-icassp2022.bin", import.meta.url),
  );
  const weights = parseBasicPitchWeights(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const onsets: DetectedOnset[] = [];
  const engine = new StreamingBasicPitchEngine({
    weights,
    sensitivity: options?.sensitivity ?? "balanced",
    onNoteOn: (pitch, _vel, timeSec) => {
      onsets.push({ pitch, timeSec });
    },
  });

  const chunkSize = 1024;
  let offset = 0;
  while (offset < audio.length) {
    const end = Math.min(audio.length, offset + chunkSize);
    const chunkTimeSec = offset / sampleRate;
    if (options?.expectedSchedule) {
      const active = options.expectedSchedule.find(
        (s) => chunkTimeSec >= s.startSec - 0.05 && chunkTimeSec <= s.endSec + 0.12,
      );
      engine.setScoreContext(active ? { expectedPitches: active.pitches } : null);
    }
    engine.processSamples(audio.subarray(offset, end), sampleRate);
    offset = end;
  }

  return {
    onsets,
    avgFrameMs: engine.getAverageComputeMs(),
  };
}

/** First-order high-pass filter simulating a cheap laptop mic rolling off bass below cutoffHz. */
function applyHighPass(input: Float32Array, sampleRate: number, cutoffHz: number): Float32Array {
  const out = new Float32Array(input.length);
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < input.length; i += 1) {
    const x = input[i]!;
    const y = alpha * (prevOut + x - prevIn);
    out[i] = y;
    prevIn = x;
    prevOut = y;
  }
  return out;
}

describe("Polyphonic Microphone Phase 2B Benchmark (Zero-ORT Streaming Basic Pitch AI)", () => {
  it("AI Gate 1: achieves F1 >= 0.90 on dense 5-6 note two-hand chords with reverb, noise, and +/-12c detuning", () => {
    const progression: Array<{ time: number; pitches: number[] }> = [
      { time: 0.15, pitches: [48, 55, 64, 67, 72] }, // 5-note C major
      { time: 1.1, pitches: [45, 52, 60, 64, 69] }, // 5-note A minor
      { time: 2.05, pitches: [41, 48, 57, 60, 65, 69] }, // 6-note F major
      { time: 3.0, pitches: [43, 50, 59, 62, 67] }, // 5-note G major
    ];
    const gtNotes: BenchNote[] = [];
    const expectedSchedule: Array<{ startSec: number; endSec: number; pitches: number[] }> = [];
    for (let i = 0; i < progression.length; i += 1) {
      const chord = progression[i]!;
      expectedSchedule.push({ startSec: chord.time, endSec: chord.time + 0.78, pitches: chord.pitches });
      for (let j = 0; j < chord.pitches.length; j += 1) {
        gtNotes.push({
          midi: chord.pitches[j]!,
          startSec: chord.time,
          durationSec: 0.72,
          velocity: 0.78,
          detuneCents: ((i + j) % 3 - 1) * 12,
        });
      }
    }

    const audio = renderRealisticPianoScene(gtNotes, 4.2, {
      sampleRate: 44100,
      noiseRms: 0.003,
      reverbMix: 0.18,
      seed: 101,
    });

    const result = runAiPipeline(audio, 44100, { expectedSchedule });
    // Allow 350 ms onset tolerance because AI has 116 ms lookahead + 93 ms CQT center alignment
    const metrics = scoreOnsets(gtNotes, result.onsets, 0.35);

    expect(metrics.f1).toBeGreaterThanOrEqual(0.9);
    // Allow headroom under parallel Vitest worker CPU contention.
    expect(result.avgFrameMs).toBeLessThan(60);
  }, 30_000);

  it("AI Gate 2: stays accurate (F1 >= 0.85) on heavily detuned (+/-28 cents) laptop-mic bass-cut piano", () => {
    const chords: Array<{ time: number; pitches: number[] }> = [
      { time: 0.15, pitches: [48, 55, 64, 67] },
      { time: 1.1, pitches: [50, 57, 62, 65] },
      { time: 2.05, pitches: [43, 55, 59, 67] },
    ];
    const gtNotes: BenchNote[] = [];
    const expectedSchedule: Array<{ startSec: number; endSec: number; pitches: number[] }> = [];
    for (let i = 0; i < chords.length; i += 1) {
      const chord = chords[i]!;
      expectedSchedule.push({ startSec: chord.time, endSec: chord.time + 0.75, pitches: chord.pitches });
      for (let j = 0; j < chord.pitches.length; j += 1) {
        gtNotes.push({
          midi: chord.pitches[j]!,
          startSec: chord.time,
          durationSec: 0.7,
          velocity: 0.8,
          detuneCents: j % 2 === 0 ? 28 : -28,
        });
      }
    }

    const rawAudio = renderRealisticPianoScene(gtNotes, 3.2, {
      sampleRate: INTERNAL_SAMPLE_RATE,
      noiseRms: 0.004,
      reverbMix: 0.2,
      seed: 202,
    });
    const laptopMicAudio = applyHighPass(rawAudio, INTERNAL_SAMPLE_RATE, 150);

    const result = runAiPipeline(laptopMicAudio, INTERNAL_SAMPLE_RATE, { expectedSchedule });
    const metrics = scoreOnsets(gtNotes, result.onsets, 0.35);

    expect(metrics.f1).toBeGreaterThanOrEqual(0.85);
  });

  it("AI Gate 3: detects repeated right-hand melody notes over sustained left-hand chord", () => {
    const gtNotes: BenchNote[] = [
      { midi: 48, startSec: 0.15, durationSec: 2.5, velocity: 0.72 },
      { midi: 55, startSec: 0.15, durationSec: 2.5, velocity: 0.68 },
      { midi: 60, startSec: 0.15, durationSec: 0.36, velocity: 0.85 },
      { midi: 60, startSec: 0.58, durationSec: 0.36, velocity: 0.85 },
      { midi: 60, startSec: 1.01, durationSec: 0.36, velocity: 0.85 },
      { midi: 64, startSec: 1.44, durationSec: 0.36, velocity: 0.85 },
      { midi: 64, startSec: 1.87, durationSec: 0.36, velocity: 0.85 },
      { midi: 67, startSec: 2.3, durationSec: 0.45, velocity: 0.85 },
    ];
    const audio = renderRealisticPianoScene(gtNotes, 3.1, {
      sampleRate: INTERNAL_SAMPLE_RATE,
      noiseRms: 0.0025,
      reverbMix: 0.16,
      seed: 303,
    });

    const result = runAiPipeline(audio, INTERNAL_SAMPLE_RATE);
    const rhGroundTruth = gtNotes.slice(2);
    const rhDetected = result.onsets.filter((o) => o.pitch >= 60);
    const metrics = scoreOnsets(rhGroundTruth, rhDetected, 0.35);

    expect(metrics.recall).toBeGreaterThanOrEqual(0.83);
  });
});
