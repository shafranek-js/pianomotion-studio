import {
  DEFAULT_TUNING_A4_HZ,
  PIANO_KEY_COUNT,
  PIANO_MAX_MIDI,
  PIANO_MIN_MIDI,
  type ScoreInformedContext,
} from "./polyphonicCqt";
import type {
  MicSensitivityPreset,
  NoiseCalibrationResult,
  PolyphonicMicTelemetry,
} from "./polyphonicMicTracker";
import {
  BASIC_PITCH_MANIFEST_RELATIVE_PATH,
  parseBasicPitchWeights,
  type BasicPitchModelManifest,
  type BasicPitchWeights,
} from "./basicPitchWeights";
import {
  BASIC_PITCH_FFT_HOP,
  BASIC_PITCH_SAMPLE_RATE,
  StreamingBasicPitchCqt,
} from "./basicPitchCqt";
import {
  BASIC_PITCH_CNN_LOOKAHEAD_FRAMES,
  StreamingBasicPitchCnn,
} from "./basicPitchCnn";
import { releaseAssetUrl } from "../pwa/urls";

export type MicPolyphonicEngine = "dsp" | "ai";

export interface BasicPitchEngineOptions {
  readonly weights: BasicPitchWeights;
  readonly sensitivity?: MicSensitivityPreset;
  readonly tuningA4Hz?: number;
  readonly minMidi?: number;
  readonly maxMidi?: number;
  readonly maxPolyphony?: number;
  readonly onNoteOn?: (pitch: number, velocity: number, timeSeconds: number) => void;
  readonly onNoteOff?: (pitch: number, timeSeconds: number) => void;
  readonly onTelemetry?: (telemetry: PolyphonicMicTelemetry) => void;
  readonly onCalibrationComplete?: (result: NoiseCalibrationResult) => void;
}

interface AiSensitivityProfile {
  readonly rmsFloorMin: number;
  readonly noiseMultiplier: number;
  /** Minimum frame note probability (`notes[k]`) to confirm a note (non-expected keys). */
  readonly frameThreshold: number;
  /** Relaxed frame threshold for score-expected keys (fail-closed: still requires strong CNN evidence). */
  readonly expectedFrameThreshold: number;
  /** Minimum onset probability (`onsets[k]`) for fresh attack / re-strike. */
  readonly onsetThreshold: number;
  /** Frame probability floor below which an active note begins releasing. */
  readonly releaseFrameThreshold: number;
  /** Minimum sustained frame probability for fallback onset when onset head misses a soft attack. */
  readonly softAttackFrameThreshold: number;
}

const AI_SENSITIVITY_PROFILES: Record<MicSensitivityPreset, AiSensitivityProfile> = {
  low: {
    rmsFloorMin: 0.016,
    noiseMultiplier: 2.2,
    frameThreshold: 0.68,
    expectedFrameThreshold: 0.54,
    onsetThreshold: 0.56,
    releaseFrameThreshold: 0.34,
    softAttackFrameThreshold: 0.78,
  },
  balanced: {
    rmsFloorMin: 0.010,
    noiseMultiplier: 1.8,
    frameThreshold: 0.60,
    expectedFrameThreshold: 0.45,
    onsetThreshold: 0.46,
    releaseFrameThreshold: 0.28,
    softAttackFrameThreshold: 0.72,
  },
  high: {
    rmsFloorMin: 0.006,
    noiseMultiplier: 1.45,
    frameThreshold: 0.50,
    expectedFrameThreshold: 0.36,
    onsetThreshold: 0.36,
    releaseFrameThreshold: 0.22,
    softAttackFrameThreshold: 0.64,
  },
};

const HOP_DURATION_MS = (BASIC_PITCH_FFT_HOP / BASIC_PITCH_SAMPLE_RATE) * 1000; // 11.61 ms
const CQT_CENTER_LAG_SEC = 2048 / BASIC_PITCH_SAMPLE_RATE; // ~92.88 ms CQT stage alignment lag
const RMS_RING_LEN = BASIC_PITCH_CNN_LOOKAHEAD_FRAMES + 1; // 11 slots to align RMS with CNN output t-10
const MIN_VELOCITY = 42;
const MAX_VELOCITY = 118;
const DEFAULT_MAX_POLYPHONY = 10;
const CONFIRM_FRAMES = 2; // 23.2 ms confirmation for clean precision
const RELEASE_FRAMES = 5; // ~58 ms release hysteresis
const RETRIGGER_COOLDOWN_SEC = 0.11;
const METRONOME_DUCK_FRAMES = 4; // ~46 ms at 11.61 ms frame rate
const COMPUTE_DEGRADED_THRESHOLD_MS = 9.0; // >9ms per 11.6ms frame (>18ms per 23.2ms chunk)
const COMPUTE_DEGRADED_CONSECUTIVE = 20;

const KEY_IDLE = 0;
const KEY_ACTIVE = 1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function probToVelocity(noteProb: number, onsetProb: number, rms: number): number {
  const rmsNorm = clamp((rms - 0.01) / (0.28 - 0.01), 0, 1);
  const probNorm = clamp((Math.max(noteProb, onsetProb) - 0.35) / 0.6, 0, 1);
  const combined = 0.6 * rmsNorm + 0.4 * probNorm;
  return Math.round(MIN_VELOCITY + Math.pow(combined, 0.7) * (MAX_VELOCITY - MIN_VELOCITY));
}

/**
 * End-to-end zero-ORT streaming Spotify Basic Pitch engine:
 * `StreamingBasicPitchCqt` -> `StreamingBasicPitchCnn` -> polyphonic onset/frame decoder.
 */
export class StreamingBasicPitchEngine {
  private readonly cqt: StreamingBasicPitchCqt;
  private readonly cnn: StreamingBasicPitchCnn;
  private readonly minMidi: number;
  private readonly maxMidi: number;
  private readonly maxPolyphony: number;
  private readonly onNoteOn?: (pitch: number, velocity: number, timeSeconds: number) => void;
  private readonly onNoteOff?: (pitch: number, timeSeconds: number) => void;
  private readonly onTelemetry?: (telemetry: PolyphonicMicTelemetry) => void;
  private readonly onCalibrationComplete?: (result: NoiseCalibrationResult) => void;

  private sensitivity: MicSensitivityPreset;

  // Per-key FSM arrays (88 piano keys)
  private readonly keyState = new Uint8Array(PIANO_KEY_COUNT);
  private readonly confirmCount = new Uint8Array(PIANO_KEY_COUNT);
  private readonly releaseCount = new Uint8Array(PIANO_KEY_COUNT);
  private readonly lastTriggerTimeSec = new Float64Array(PIANO_KEY_COUNT);
  private readonly onsetArmed = new Uint8Array(PIANO_KEY_COUNT);
  private readonly prevNoteProb = new Float32Array(PIANO_KEY_COUNT);
  private readonly minNoteSinceTrigger = new Float32Array(PIANO_KEY_COUNT);
  private readonly expectedMask = new Uint8Array(PIANO_KEY_COUNT);

  // Room noise floor & calibration state
  private noiseFloorRms = 0.004;
  private calibrating = false;
  private calibrationTargetFrames = 0;
  private calibrationSampledFrames = 0;
  private calibrationRmsSamples: number[] = [];

  // Metronome ducking, aligned RMS ring, & compute watchdog
  private readonly rmsRing = new Float32Array(RMS_RING_LEN);
  private readonly timeRing = new Float64Array(RMS_RING_LEN);
  private ringWrite = 0;
  private metronomeDuckFramesRemaining = 0;
  private lastFrameTimeSec = 0;
  private emaComputeMs = 0;
  private slowFrameStreak = 0;
  private performanceDegraded = false;
  private telemetryCounter = 0;

  constructor(options: BasicPitchEngineOptions) {
    this.cqt = new StreamingBasicPitchCqt(options.weights, options.tuningA4Hz ?? DEFAULT_TUNING_A4_HZ);
    this.cnn = new StreamingBasicPitchCnn(options.weights);
    this.sensitivity = options.sensitivity ?? "balanced";
    this.minMidi = Math.max(PIANO_MIN_MIDI, Math.round(options.minMidi ?? PIANO_MIN_MIDI));
    this.maxMidi = Math.min(PIANO_MAX_MIDI, Math.round(options.maxMidi ?? PIANO_MAX_MIDI));
    this.maxPolyphony = Math.max(
      1,
      Math.min(20, Math.round(options.maxPolyphony ?? DEFAULT_MAX_POLYPHONY)),
    );
    this.onNoteOn = options.onNoteOn;
    this.onNoteOff = options.onNoteOff;
    this.onTelemetry = options.onTelemetry;
    this.onCalibrationComplete = options.onCalibrationComplete;
    this.lastTriggerTimeSec.fill(-10);
  }

  setSensitivity(preset: MicSensitivityPreset): void {
    this.sensitivity = preset;
  }

  setTuningA4Hz(tuningHz: number): void {
    this.cqt.setTuningA4Hz(tuningHz);
  }

  setScoreContext(context: ScoreInformedContext | null): void {
    this.expectedMask.fill(0);
    if (!context?.expectedPitches) return;
    for (const pitch of context.expectedPitches) {
      const idx = Math.round(pitch) - PIANO_MIN_MIDI;
      if (idx >= 0 && idx < PIANO_KEY_COUNT) {
        this.expectedMask[idx] = 1;
      }
    }
  }

  startNoiseCalibration(durationSec = 1.5): void {
    this.releaseAllActive(this.lastFrameTimeSec);
    this.calibrating = true;
    this.calibrationTargetFrames = Math.max(12, Math.round((durationSec * 1000) / HOP_DURATION_MS));
    this.calibrationSampledFrames = 0;
    this.calibrationRmsSamples = [];
  }

  notifyMetronomeClick(): void {
    this.metronomeDuckFramesRemaining = METRONOME_DUCK_FRAMES;
  }

  getAverageComputeMs(): number {
    return this.emaComputeMs;
  }

  isPerformanceDegraded(): boolean {
    return this.performanceDegraded;
  }

  getActivePitches(): number[] {
    const active: number[] = [];
    for (let k = 0; k < PIANO_KEY_COUNT; k += 1) {
      if (this.keyState[k] === KEY_ACTIVE) {
        active.push(PIANO_MIN_MIDI + k);
      }
    }
    return active;
  }

  processSamples(samples: Float32Array, inputSampleRate: number): void {
    this.cqt.processSamples(samples, inputSampleRate, (cqtFrame) => {
      const t0 = performance.now();
      const cnnOut = this.cnn.pushHarmonicFrame(cqtFrame.harmonicStack);
      const elapsedMs = performance.now() - t0;

      // Track EMA compute time per 11.61 ms CQT+CNN frame
      this.emaComputeMs =
        this.emaComputeMs === 0 ? elapsedMs : this.emaComputeMs * 0.9 + elapsedMs * 0.1;
      if (elapsedMs > COMPUTE_DEGRADED_THRESHOLD_MS) {
        this.slowFrameStreak += 1;
        if (this.slowFrameStreak >= COMPUTE_DEGRADED_CONSECUTIVE) {
          this.performanceDegraded = true;
        }
      } else {
        this.slowFrameStreak = Math.max(0, this.slowFrameStreak - 1);
      }

      // Store current CQT frame's RMS and center-aligned timestamp so CNN output at t-10
      // is gated by its OWN RMS (never dropping staccato notes when silence follows!).
      const alignedCenterTimeSec = Math.max(0, cqtFrame.timeSeconds - CQT_CENTER_LAG_SEC);
      this.rmsRing[this.ringWrite] = cqtFrame.rms;
      this.timeRing[this.ringWrite] = alignedCenterTimeSec;
      const oldestSlot = (this.ringWrite + 1) % RMS_RING_LEN;
      this.ringWrite = oldestSlot;

      const evalRms = cnnOut ? this.rmsRing[oldestSlot]! : cqtFrame.rms;
      const evalTimeSec = cnnOut ? this.timeRing[oldestSlot]! : alignedCenterTimeSec;
      this.lastFrameTimeSec = evalTimeSec;
      this.decodeFrame(
        evalTimeSec,
        evalRms,
        cqtFrame.rms,
        cnnOut?.notes ?? null,
        cnnOut?.onsets ?? null,
      );
    });
  }

  reset(): void {
    this.cqt.reset();
    this.cnn.reset();
    this.rmsRing.fill(0);
    this.timeRing.fill(0);
    this.ringWrite = 0;
    this.calibrating = false;
    this.calibrationRmsSamples = [];
    this.calibrationSampledFrames = 0;
    this.metronomeDuckFramesRemaining = 0;
    this.slowFrameStreak = 0;
    this.performanceDegraded = false;
    this.releaseAllActive(this.lastFrameTimeSec);
    this.confirmCount.fill(0);
    this.releaseCount.fill(0);
    this.onsetArmed.fill(0);
    this.prevNoteProb.fill(0);
    this.minNoteSinceTrigger.fill(1);
    this.lastTriggerTimeSec.fill(-10);
  }

  private decodeFrame(
    timeSec: number,
    alignedRms: number,
    liveRms: number,
    notes: Float32Array | null,
    onsets: Float32Array | null,
  ): void {
    const profile = AI_SENSITIVITY_PROFILES[this.sensitivity];

    // 1. Handle room-noise calibration window using live RMS
    if (this.calibrating) {
      this.calibrationRmsSamples.push(liveRms);
      this.calibrationSampledFrames += 1;
      const progress = clamp(
        this.calibrationSampledFrames / Math.max(1, this.calibrationTargetFrames),
        0,
        1,
      );
      if (this.calibrationSampledFrames >= this.calibrationTargetFrames) {
        this.finishNoiseCalibration();
      }
      this.emitTelemetry(liveRms, progress, true);
      return;
    }

    const rmsGate = Math.max(profile.rmsFloorMin, this.noiseFloorRms * profile.noiseMultiplier);
    const isSilent = !Number.isFinite(alignedRms) || alignedRms < rmsGate;
    if (liveRms > 0 && liveRms < rmsGate) {
      this.noiseFloorRms = this.noiseFloorRms * 0.985 + liveRms * 0.015;
    }

    const duckBoost = this.metronomeDuckFramesRemaining > 0 ? 0.14 : 0;
    if (this.metronomeDuckFramesRemaining > 0) {
      this.metronomeDuckFramesRemaining -= 1;
    }

    if (!notes || !onsets) {
      this.emitTelemetry(liveRms, 1, false);
      return;
    }

    let currentActiveCount = 0;
    const pendingOnsets: Array<{ keyIdx: number; score: number; velocity: number; isRetrigger: boolean }> = [];

    for (let k = 0; k < PIANO_KEY_COUNT; k += 1) {
      const midi = PIANO_MIN_MIDI + k;
      const inRange = midi >= this.minMidi && midi <= this.maxMidi;
      const noteP = inRange && !isSilent ? notes[k]! : 0;
      const onsetP = inRange && !isSilent ? onsets[k]! : 0;
      const prevNote = this.prevNoteProb[k]!;
      const isExpected = this.expectedMask[k] === 1;

      const frameThresh = Math.min(
        0.92,
        (isExpected ? profile.expectedFrameThreshold : profile.frameThreshold) + duckBoost,
      );
      const onsetThresh = Math.min(0.92, profile.onsetThreshold + duckBoost);
      const softFrameThresh = Math.min(
        0.94,
        (isExpected ? profile.expectedFrameThreshold + 0.1 : profile.softAttackFrameThreshold) + duckBoost,
      );

      // Mild octave-overtone guard: if lower octave is very strong and upper octave is NOT expected,
      // require higher frame confidence to block faint 2nd-harmonic bleeds on loud bass strikes.
      let effectiveFrameThresh = frameThresh;
      if (!isExpected && k >= 12 && notes[k - 12]! > 0.72 && noteP < 0.78) {
        effectiveFrameThresh = Math.max(effectiveFrameThresh, 0.74);
      }

      if (this.keyState[k] === KEY_ACTIVE) {
        currentActiveCount += 1;
        if (noteP < this.minNoteSinceTrigger[k]!) {
          this.minNoteSinceTrigger[k] = noteP;
        }

        if (noteP < profile.releaseFrameThreshold) {
          this.releaseCount[k] = this.releaseCount[k]! + 1;
          if (this.releaseCount[k]! >= RELEASE_FRAMES) {
            this.keyState[k] = KEY_IDLE;
            this.releaseCount[k] = 0;
            this.confirmCount[k] = 0;
            this.minNoteSinceTrigger[k] = 1;
            currentActiveCount -= 1;
            this.onNoteOff?.(midi, timeSec);
          }
        } else {
          this.releaseCount[k] = 0;
          // Re-strike (repetition under sustain pedal): once the previous onset peak
          // has dropped below onsetThresh * 0.65 (arming re-strike), any fresh onset
          // crossing above onsetThresh fires a clean off->on repetition.
          if (onsetP < onsetThresh * 0.65) {
            this.onsetArmed[k] = 1;
          }
          const sinceLast = timeSec - this.lastTriggerTimeSec[k]!;
          const freshOnsetSurge =
            this.onsetArmed[k] === 1 &&
            onsetP >= Math.max(onsetThresh, 0.48) &&
            noteP >= effectiveFrameThresh * 0.85;
          const noteResurge =
            this.minNoteSinceTrigger[k]! < 0.58 &&
            noteP >= Math.max(effectiveFrameThresh + 0.1, prevNote + 0.14);

          if (sinceLast >= RETRIGGER_COOLDOWN_SEC && (freshOnsetSurge || noteResurge)) {
            pendingOnsets.push({
              keyIdx: k,
              score: noteP + onsetP,
              velocity: probToVelocity(noteP, onsetP, alignedRms),
              isRetrigger: true,
            });
          }
        }
      } else {
        // KEY_IDLE
        const strongWithOnset = noteP >= effectiveFrameThresh && onsetP >= onsetThresh;
        const strongSustainedNote = noteP >= softFrameThresh;

        if (strongWithOnset || strongSustainedNote) {
          this.confirmCount[k] = Math.min(255, this.confirmCount[k]! + 1);
          const needed = strongWithOnset ? 1 : CONFIRM_FRAMES;
          if (this.confirmCount[k]! >= needed) {
            pendingOnsets.push({
              keyIdx: k,
              score: noteP + onsetP * 0.7,
              velocity: probToVelocity(noteP, onsetP, alignedRms),
              isRetrigger: false,
            });
          }
        } else {
          this.confirmCount[k] = 0;
        }
      }

      this.prevNoteProb[k] = noteP;
    }

    if (pendingOnsets.length > 0) {
      pendingOnsets.sort((a, b) => b.score - a.score);
      for (const onset of pendingOnsets) {
        const k = onset.keyIdx;
        const midi = PIANO_MIN_MIDI + k;

        if (onset.isRetrigger) {
          this.lastTriggerTimeSec[k] = timeSec;
          this.onsetArmed[k] = 0;
          this.minNoteSinceTrigger[k] = notes[k]!;
          this.releaseCount[k] = 0;
          this.onNoteOff?.(midi, timeSec);
          this.onNoteOn?.(midi, onset.velocity, timeSec);
          continue;
        }

        if (currentActiveCount >= this.maxPolyphony) {
          continue;
        }

        this.keyState[k] = KEY_ACTIVE;
        this.confirmCount[k] = 0;
        this.releaseCount[k] = 0;
        this.onsetArmed[k] = 0;
        this.lastTriggerTimeSec[k] = timeSec;
        this.minNoteSinceTrigger[k] = notes[k]!;
        currentActiveCount += 1;
        this.onNoteOn?.(midi, onset.velocity, timeSec);
      }
    }

    this.emitTelemetry(liveRms, 1, false);
  }

  private releaseAllActive(timeSec: number): void {
    for (let k = 0; k < PIANO_KEY_COUNT; k += 1) {
      if (this.keyState[k] === KEY_ACTIVE) {
        this.keyState[k] = KEY_IDLE;
        this.releaseCount[k] = 0;
        this.onNoteOff?.(PIANO_MIN_MIDI + k, timeSec);
      }
    }
  }

  private finishNoiseCalibration(): void {
    this.calibrating = false;
    const sorted = [...this.calibrationRmsSamples].sort((a, b) => a - b);
    const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? 0.004;
    this.noiseFloorRms = clamp(p90, 0.002, 0.12);
    this.calibrationRmsSamples = [];
    this.calibrationSampledFrames = 0;
    this.onCalibrationComplete?.({
      noiseFloorRms: this.noiseFloorRms,
      noiseActivationFloor: 0,
    });
  }

  private emitTelemetry(rms: number, calibrationProgress: number, force: boolean): void {
    if (!this.onTelemetry) return;
    this.telemetryCounter += 1;
    // Emit telemetry at ~14 Hz (every 6th 11.6ms frame) unless calibrating
    if (!force && this.telemetryCounter % 6 !== 0) return;
    this.onTelemetry({
      rms,
      noiseFloorRms: this.noiseFloorRms,
      activePitches: this.getActivePitches(),
      isCalibrating: this.calibrating,
      calibrationProgress,
      activeEngine: "ai",
      avgComputeMs: this.emaComputeMs,
      performanceDegraded: this.performanceDegraded,
    });
  }
}

// Lazy singleton cache for the ~141 KiB Basic Pitch BPW1 binary asset
let cachedWeightsBytes: Uint8Array | null = null;
let inFlightLoad: Promise<Uint8Array> | null = null;

/**
 * Lazy-loads the pinned Apache-2.0 Basic Pitch BPW1 binary from build release assets
 * (cached offline by the Service Worker) and caches it in memory across toggles.
 */
export async function loadBasicPitchWeightsBytes(
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Uint8Array> {
  if (cachedWeightsBytes) {
    return cachedWeightsBytes;
  }
  if (inFlightLoad) {
    return inFlightLoad;
  }

  inFlightLoad = (async () => {
    const manifestUrl = releaseAssetUrl(BASIC_PITCH_MANIFEST_RELATIVE_PATH).toString();
    const manifestRes = await fetchImpl(manifestUrl);
    if (!manifestRes.ok) {
      throw new Error(`Failed to fetch Basic Pitch manifest (${manifestRes.status}).`);
    }
    const manifest = (await manifestRes.json()) as BasicPitchModelManifest;
    if (!manifest?.assetPath || !manifest.byteLength) {
      throw new Error("Basic Pitch manifest is malformed.");
    }

    const binUrl = releaseAssetUrl(`models/basic-pitch/${manifest.assetPath}`).toString();
    const binRes = await fetchImpl(binUrl);
    if (!binRes.ok) {
      throw new Error(`Failed to fetch Basic Pitch weights (${binRes.status}).`);
    }
    const buffer = await binRes.arrayBuffer();
    if (buffer.byteLength !== manifest.byteLength) {
      throw new Error(
        `Basic Pitch weights size mismatch: expected ${manifest.byteLength}, got ${buffer.byteLength}.`,
      );
    }
    // Validate BPW1 structure immediately before caching
    parseBasicPitchWeights(buffer);
    cachedWeightsBytes = new Uint8Array(buffer);
    return cachedWeightsBytes;
  })();

  try {
    return await inFlightLoad;
  } finally {
    inFlightLoad = null;
  }
}
