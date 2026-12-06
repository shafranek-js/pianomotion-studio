import {
  PIANO_KEY_COUNT,
  PIANO_MAX_MIDI,
  PIANO_MIN_MIDI,
  type PolyphonicFrameAnalysis,
  type ScoreInformedContext,
} from "./polyphonicCqt";

export type MicSensitivityPreset = "low" | "balanced" | "high";

export interface PolyphonicMicTelemetry {
  readonly rms: number;
  readonly noiseFloorRms: number;
  readonly activePitches: readonly number[];
  readonly isCalibrating: boolean;
  readonly calibrationProgress: number; // 0..1
  readonly activeEngine?: "dsp" | "ai";
  readonly avgComputeMs?: number;
  readonly performanceDegraded?: boolean;
}

export interface NoiseCalibrationResult {
  readonly noiseFloorRms: number;
  readonly noiseActivationFloor: number;
}

export interface PolyphonicMicTrackerOptions {
  readonly sensitivity?: MicSensitivityPreset;
  readonly minMidi?: number;
  readonly maxMidi?: number;
  readonly maxPolyphony?: number;
  readonly requiredAttackFrames?: number;
  readonly releaseFrames?: number;
  readonly retriggerCooldownSec?: number;
  readonly onNoteOn?: (pitch: number, velocity: number, timeSeconds: number) => void;
  readonly onNoteOff?: (pitch: number, timeSeconds: number) => void;
  readonly onTelemetry?: (telemetry: PolyphonicMicTelemetry) => void;
  readonly onCalibrationComplete?: (result: NoiseCalibrationResult) => void;
}

interface SensitivityProfile {
  readonly rmsFloorMin: number;
  readonly activationMin: number;
  readonly onsetFluxMin: number;
  readonly relativeActivationFloor: number;
  readonly expectedRelativeFloor: number;
  readonly noiseMultiplier: number;
  readonly retriggerFluxRatio: number;
}

const SENSITIVITY_PROFILES: Record<MicSensitivityPreset, SensitivityProfile> = {
  low: {
    rmsFloorMin: 0.018,
    activationMin: 0.068,
    onsetFluxMin: 0.022,
    relativeActivationFloor: 0.24,
    expectedRelativeFloor: 0.16,
    noiseMultiplier: 2.3,
    retriggerFluxRatio: 0.28,
  },
  balanced: {
    rmsFloorMin: 0.011,
    activationMin: 0.044,
    onsetFluxMin: 0.014,
    relativeActivationFloor: 0.18,
    expectedRelativeFloor: 0.12,
    noiseMultiplier: 1.85,
    retriggerFluxRatio: 0.28,
  },
  high: {
    rmsFloorMin: 0.006,
    activationMin: 0.028,
    onsetFluxMin: 0.009,
    relativeActivationFloor: 0.13,
    expectedRelativeFloor: 0.09,
    noiseMultiplier: 1.5,
    retriggerFluxRatio: 0.17,
  },
};

const MIN_VELOCITY = 42;
const MAX_VELOCITY = 118;
const DEFAULT_MAX_POLYPHONY = 10;
const DEFAULT_REQUIRED_ATTACK_FRAMES = 2;
const DEFAULT_RELEASE_FRAMES = 3;
const DEFAULT_RETRIGGER_COOLDOWN_SEC = 0.11;
const METRONOME_DUCK_HOPS = 2; // ~46 ms at 23.2 ms hop
const METRONOME_DUCK_MULTIPLIER = 1.65;
const BROADBAND_KNOCK_BIN_THRESHOLD = 68; // >68% of all 100 semitone bins jumping together = percussive noise, not a chord

const KEY_IDLE = 0;
const KEY_ACTIVE = 1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function activationToVelocity(activation: number, onsetFlux: number): number {
  const energy = Math.max(activation, onsetFlux * 1.8);
  const normalized = clamp((energy - 0.03) / (0.45 - 0.03), 0, 1);
  return Math.round(MIN_VELOCITY + Math.pow(normalized, 0.6) * (MAX_VELOCITY - MIN_VELOCITY));
}

export class PolyphonicMicTracker {
  private sensitivity: MicSensitivityPreset;
  private readonly minMidi: number;
  private readonly maxMidi: number;
  private readonly maxPolyphony: number;
  private readonly requiredAttackFrames: number;
  private readonly releaseFrames: number;
  private readonly retriggerCooldownSec: number;
  private readonly onNoteOn?: (pitch: number, velocity: number, timeSeconds: number) => void;
  private readonly onNoteOff?: (pitch: number, timeSeconds: number) => void;
  private readonly onTelemetry?: (telemetry: PolyphonicMicTelemetry) => void;
  private readonly onCalibrationComplete?: (result: NoiseCalibrationResult) => void;

  // Per-key state arrays (length 88, zero allocation per frame)
  private readonly keyState = new Uint8Array(PIANO_KEY_COUNT);
  private readonly attackCount = new Uint8Array(PIANO_KEY_COUNT);
  private readonly releaseCount = new Uint8Array(PIANO_KEY_COUNT);
  private readonly lastTriggerTimeSec = new Float64Array(PIANO_KEY_COUNT);
  private readonly peakActivationSinceTrigger = new Float32Array(PIANO_KEY_COUNT);
  private readonly minActivationSincePeak = new Float32Array(PIANO_KEY_COUNT);
  private readonly prevActivation = new Float32Array(PIANO_KEY_COUNT);

  // Score-informed expected pitch mask (1 = expected, 0 = other)
  private readonly expectedMask = new Uint8Array(PIANO_KEY_COUNT);

  // Noise floor & calibration state
  private noiseFloorRms = 0.004;
  private noiseActivationFloor = 0.008;
  private calibrating = false;
  private calibrationTargetFrames = 0;
  private calibrationSampledFrames = 0;
  private calibrationRmsSamples: number[] = [];
  private calibrationActSamples: number[] = [];

  // Transient guards
  private metronomeDuckFramesRemaining = 0;
  private knockCooldownFramesRemaining = 0;
  private lastFrameTimeSec = 0;

  constructor(options: PolyphonicMicTrackerOptions = {}) {
    this.sensitivity = options.sensitivity ?? "balanced";
    this.minMidi = Math.max(PIANO_MIN_MIDI, Math.round(options.minMidi ?? PIANO_MIN_MIDI));
    this.maxMidi = Math.min(PIANO_MAX_MIDI, Math.round(options.maxMidi ?? PIANO_MAX_MIDI));
    this.maxPolyphony = Math.max(1, Math.min(20, Math.round(options.maxPolyphony ?? DEFAULT_MAX_POLYPHONY)));
    this.requiredAttackFrames = Math.max(
      1,
      Math.round(options.requiredAttackFrames ?? DEFAULT_REQUIRED_ATTACK_FRAMES),
    );
    this.releaseFrames = Math.max(1, Math.round(options.releaseFrames ?? DEFAULT_RELEASE_FRAMES));
    this.retriggerCooldownSec = Math.max(
      0.05,
      options.retriggerCooldownSec ?? DEFAULT_RETRIGGER_COOLDOWN_SEC,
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

  getSensitivity(): MicSensitivityPreset {
    return this.sensitivity;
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

  /**
   * Start silent room-noise calibration for `durationSec` seconds (default 1.5s).
   * While calibrating, note detection is paused to avoid false triggers.
   */
  startNoiseCalibration(durationSec = 1.5, hopDurationMs = 23.22): void {
    this.releaseAllActive(this.lastFrameTimeSec);
    this.calibrating = true;
    this.calibrationTargetFrames = Math.max(8, Math.round((durationSec * 1000) / hopDurationMs));
    this.calibrationSampledFrames = 0;
    this.calibrationRmsSamples = [];
    this.calibrationActSamples = [];
  }

  isCalibrating(): boolean {
    return this.calibrating;
  }

  getNoiseFloor(): NoiseCalibrationResult {
    return {
      noiseFloorRms: this.noiseFloorRms,
      noiseActivationFloor: this.noiseActivationFloor,
    };
  }

  /**
   * Notify the tracker that the app just emitted a metronome click through speakers.
   * Briefly raises onset thresholds (~46 ms) to prevent click bleed false positives.
   */
  notifyMetronomeClick(): void {
    this.metronomeDuckFramesRemaining = METRONOME_DUCK_HOPS;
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

  pushFrame(frame: PolyphonicFrameAnalysis): void {
    const timeSec = frame.timeSeconds;
    this.lastFrameTimeSec = timeSec;
    const profile = SENSITIVITY_PROFILES[this.sensitivity];

    // 1. Handle room-noise calibration phase
    if (this.calibrating) {
      let maxAct = 0;
      for (let k = 0; k < PIANO_KEY_COUNT; k += 1) {
        const a = frame.activations[k]!;
        if (a > maxAct) maxAct = a;
      }
      this.calibrationRmsSamples.push(frame.rms);
      this.calibrationActSamples.push(maxAct);
      this.calibrationSampledFrames += 1;

      const progress = clamp(
        this.calibrationSampledFrames / Math.max(1, this.calibrationTargetFrames),
        0,
        1,
      );

      if (this.calibrationSampledFrames >= this.calibrationTargetFrames) {
        this.finishNoiseCalibration();
      }

      this.emitTelemetry(frame.rms, progress);
      return;
    }

    let maxActivation = 0;
    for (let k = 0; k < PIANO_KEY_COUNT; k += 1) {
      const a = frame.activations[k]!;
      if (a > maxActivation) maxActivation = a;
    }

    // 2. Check broadband percussive knock / desk bump rejection:
    // True piano chords concentrate energy in discrete harmonic templates (high
    // maxActivation / spectralNorm), whereas claps/knocks excite 70%+ of all 100
    // bins simultaneously with low tonal concentration.
    const lowTonalConcentration =
      frame.spectralNorm > 1e-6 && maxActivation < frame.spectralNorm * 0.22;
    if (
      frame.activeJumpBinCount >= BROADBAND_KNOCK_BIN_THRESHOLD &&
      lowTonalConcentration
    ) {
      this.knockCooldownFramesRemaining = 2;
    }
    const isKnockSuppressed = this.knockCooldownFramesRemaining > 0;
    if (this.knockCooldownFramesRemaining > 0) {
      this.knockCooldownFramesRemaining -= 1;
    }

    const duckMultiplier =
      this.metronomeDuckFramesRemaining > 0 ? METRONOME_DUCK_MULTIPLIER : 1.0;
    if (this.metronomeDuckFramesRemaining > 0) {
      this.metronomeDuckFramesRemaining -= 1;
    }

    // 3. Compute frame-level dynamic thresholds
    const rmsGate = Math.max(profile.rmsFloorMin, this.noiseFloorRms * profile.noiseMultiplier);
    const isSilent = !Number.isFinite(frame.rms) || frame.rms < rmsGate;

    // Gentle passive noise-floor tracking during silence
    if (isSilent && frame.rms > 0) {
      this.noiseFloorRms = this.noiseFloorRms * 0.98 + frame.rms * 0.02;
    }

    const baseActFloor = Math.max(
      profile.activationMin,
      this.noiseActivationFloor * profile.noiseMultiplier,
    );

    // Collect newly confirmed onsets / re-triggers so we can enforce maxPolyphony
    const pendingOnsets: Array<{ keyIdx: number; score: number; velocity: number; isRetrigger: boolean }> = [];
    let currentActiveCount = 0;

    for (let k = 0; k < PIANO_KEY_COUNT; k += 1) {
      const midi = PIANO_MIN_MIDI + k;
      const inRange = midi >= this.minMidi && midi <= this.maxMidi;
      const act = inRange && !isSilent ? frame.activations[k]! : 0;
      const flux = inRange && !isSilent ? frame.onsetFlux[k]! : 0;
      const prevAct = this.prevActivation[k]!;

      const isExpected = this.expectedMask[k] === 1;
      const relFloor = isExpected
        ? profile.expectedRelativeFloor
        : profile.relativeActivationFloor;

      // Guard against residual octave/twelfth overtones when a lower fundamental
      // is significantly stronger or currently ramping up into its longer bass window.
      let harmonicMaskFloor = 0;
      let lowerOctaveRising = false;
      if (k >= 12) {
        const lowerOctaveAct = frame.activations[k - 12]!;
        const lowerOctaveFlux = frame.onsetFlux[k - 12]!;
        const lowerOctaveCqt = frame.cqtMagnitudes[k - 12]!;
        if (lowerOctaveAct > act * 1.35) {
          harmonicMaskFloor = Math.max(harmonicMaskFloor, lowerOctaveAct * (isExpected ? 0.2 : 0.36));
        }
        if (
          k - 12 < 30 &&
          (lowerOctaveFlux > 0.003 || (lowerOctaveCqt > 0.035 && this.keyState[k - 12] === KEY_IDLE))
        ) {
          lowerOctaveRising = true;
        }
      }
      if (k >= 19) {
        const lowerTwelfthAct = frame.activations[k - 19]!;
        if (lowerTwelfthAct > act * 1.6) {
          harmonicMaskFloor = Math.max(harmonicMaskFloor, lowerTwelfthAct * (isExpected ? 0.16 : 0.3));
        }
      }

      const keyActThreshold = Math.max(baseActFloor, maxActivation * relFloor, harmonicMaskFloor) * duckMultiplier;
      const keyOnsetThreshold = Math.max(profile.onsetFluxMin, keyActThreshold * 0.32) * duckMultiplier;
      const keyReleaseThreshold = Math.max(baseActFloor * 0.42, maxActivation * 0.08);

      if (this.keyState[k] === KEY_ACTIVE) {
        currentActiveCount += 1;

        if (act < keyReleaseThreshold) {
          this.releaseCount[k] = this.releaseCount[k]! + 1;
          if (this.releaseCount[k]! >= this.releaseFrames) {
            this.keyState[k] = KEY_IDLE;
            this.releaseCount[k] = 0;
            this.attackCount[k] = 0;
            this.peakActivationSinceTrigger[k] = 0;
            this.minActivationSincePeak[k] = 0;
            currentActiveCount -= 1;
            this.onNoteOff?.(midi, timeSec);
          }
        } else {
          this.releaseCount[k] = 0;
          if (act > this.peakActivationSinceTrigger[k]!) {
            this.peakActivationSinceTrigger[k] = act;
          }
          if (act < this.minActivationSincePeak[k]!) {
            this.minActivationSincePeak[k] = act;
          }

          // Check for re-strike (repetition of same key, e.g., under sustain pedal):
          // Requires cooldown, prior dip/decay below peak, and a fresh positive onset surge.
          const sinceLast = timeSec - this.lastTriggerTimeSec[k]!;
          const dipped =
            this.minActivationSincePeak[k]! < this.peakActivationSinceTrigger[k]! * 0.78;
          const retriggerFluxThresh = Math.max(
            keyOnsetThreshold * 1.3,
            prevAct * profile.retriggerFluxRatio,
          );
          if (
            !isKnockSuppressed &&
            sinceLast >= this.retriggerCooldownSec &&
            dipped &&
            act >= keyActThreshold &&
            flux >= retriggerFluxThresh &&
            act > prevAct * 1.15
          ) {
            pendingOnsets.push({
              keyIdx: k,
              score: act + flux,
              velocity: activationToVelocity(act, flux),
              isRetrigger: true,
            });
          }
        }
      } else {
        // KEY_IDLE
        if (!isKnockSuppressed && act >= keyActThreshold) {
          this.attackCount[k] = Math.min(255, this.attackCount[k]! + 1);
          const neededFrames =
            !isExpected && lowerOctaveRising
              ? this.requiredAttackFrames + 2
              : this.requiredAttackFrames;
          const strongExpectedOnset =
            isExpected &&
            !lowerOctaveRising &&
            act >= keyActThreshold * 1.85 &&
            flux >= keyOnsetThreshold * 2.1;
          const confirmed =
            this.attackCount[k]! >= neededFrames ||
            (strongExpectedOnset && this.attackCount[k]! >= 1);

          if (confirmed && (flux >= keyOnsetThreshold || this.attackCount[k]! >= neededFrames)) {
            pendingOnsets.push({
              keyIdx: k,
              score: act + flux,
              velocity: activationToVelocity(act, flux),
              isRetrigger: false,
            });
          }
        } else {
          this.attackCount[k] = 0;
        }
      }

      this.prevActivation[k] = act;
    }

    // 4. Emit confirmed onsets & re-triggers within polyphony cap
    if (pendingOnsets.length > 0) {
      pendingOnsets.sort((a, b) => b.score - a.score);

      for (const onset of pendingOnsets) {
        const k = onset.keyIdx;
        const midi = PIANO_MIN_MIDI + k;

        if (onset.isRetrigger) {
          this.lastTriggerTimeSec[k] = timeSec;
          this.peakActivationSinceTrigger[k] = frame.activations[k]!;
          this.minActivationSincePeak[k] = frame.activations[k]!;
          this.releaseCount[k] = 0;
          this.onNoteOff?.(midi, timeSec);
          this.onNoteOn?.(midi, onset.velocity, timeSec);
          continue;
        }

        if (currentActiveCount >= this.maxPolyphony) {
          continue;
        }

        this.keyState[k] = KEY_ACTIVE;
        this.attackCount[k] = 0;
        this.releaseCount[k] = 0;
        this.lastTriggerTimeSec[k] = timeSec;
        this.peakActivationSinceTrigger[k] = frame.activations[k]!;
        this.minActivationSincePeak[k] = frame.activations[k]!;
        currentActiveCount += 1;
        this.onNoteOn?.(midi, onset.velocity, timeSec);
      }
    }

    this.emitTelemetry(frame.rms, 1);
  }

  reset(): void {
    this.calibrating = false;
    this.calibrationRmsSamples = [];
    this.calibrationActSamples = [];
    this.calibrationSampledFrames = 0;
    this.metronomeDuckFramesRemaining = 0;
    this.knockCooldownFramesRemaining = 0;
    this.releaseAllActive(this.lastFrameTimeSec);
    this.attackCount.fill(0);
    this.releaseCount.fill(0);
    this.peakActivationSinceTrigger.fill(0);
    this.minActivationSincePeak.fill(0);
    this.prevActivation.fill(0);
    this.lastTriggerTimeSec.fill(-10);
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
    const sortedRms = [...this.calibrationRmsSamples].sort((a, b) => a - b);
    const sortedAct = [...this.calibrationActSamples].sort((a, b) => a - b);
    const p90Idx = Math.min(
      sortedRms.length - 1,
      Math.max(0, Math.floor(sortedRms.length * 0.9)),
    );
    const measuredRms = sortedRms[p90Idx] ?? 0.004;
    const measuredAct = sortedAct[p90Idx] ?? 0.008;

    this.noiseFloorRms = clamp(measuredRms, 0.002, 0.12);
    this.noiseActivationFloor = clamp(measuredAct, 0.004, 0.15);
    this.calibrationRmsSamples = [];
    this.calibrationActSamples = [];
    this.calibrationSampledFrames = 0;

    this.onCalibrationComplete?.({
      noiseFloorRms: this.noiseFloorRms,
      noiseActivationFloor: this.noiseActivationFloor,
    });
  }

  private emitTelemetry(rms: number, calibrationProgress: number): void {
    if (!this.onTelemetry) return;
    this.onTelemetry({
      rms,
      noiseFloorRms: this.noiseFloorRms,
      activePitches: this.getActivePitches(),
      isCalibrating: this.calibrating,
      calibrationProgress,
    });
  }
}
