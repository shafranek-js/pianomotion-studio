import {
  DEFAULT_TUNING_A4_HZ,
  PIANO_MAX_MIDI,
  PIANO_MIN_MIDI,
  PolyphonicCqtAnalyzer,
  type ScoreInformedContext,
} from "./polyphonicCqt";
import {
  PolyphonicMicTracker,
  type MicSensitivityPreset,
  type NoiseCalibrationResult,
  type PolyphonicMicTelemetry,
} from "./polyphonicMicTracker";
import {
  MIC_CAPTURE_PROCESSOR_NAME,
  createMicCaptureWorkletBlobUrl,
} from "./micCaptureWorklet";
import {
  StreamingBasicPitchEngine,
  loadBasicPitchWeightsBytes,
  type MicPolyphonicEngine,
} from "./basicPitchEngine";
import { parseBasicPitchWeights } from "./basicPitchWeights";
import type {
  PolyphonicMicWorkerRequest,
  PolyphonicMicWorkerResponse,
} from "./polyphonicMicWorker";

export type {
  MicPolyphonicEngine,
  MicSensitivityPreset,
  NoiseCalibrationResult,
  PolyphonicMicTelemetry,
  ScoreInformedContext,
};

export interface DetectedPitch {
  readonly frequencyHz: number;
  readonly midiPitch: number;
  readonly centsOffset: number;
  readonly clarity: number;
  readonly rms: number;
}

export interface PitchDetectorOptions {
  readonly minFrequencyHz?: number;
  readonly maxFrequencyHz?: number;
  readonly rmsThreshold?: number;
  readonly yinThreshold?: number;
}

export interface MicPitchTrackerOptions {
  readonly requiredStableFrames?: number;
  readonly releaseSilentFrames?: number;
  readonly minMidi?: number;
  readonly maxMidi?: number;
  readonly onNoteOn?: (pitch: number, velocity: number) => void;
  readonly onNoteOff?: (pitch: number) => void;
  readonly onPitchTelemetry?: (detected: DetectedPitch | null) => void;
}

export type MicInputStatus =
  | "idle"
  | "requesting"
  | "listening"
  | "denied"
  | "unsupported"
  | "error";

export type MicDetectionMode = "polyphonic" | "monophonic";

export interface MicrophonePitchInputOptions
  extends PitchDetectorOptions,
    MicPitchTrackerOptions {
  /** Detection mode: "polyphonic" (default, 88-key) or legacy "monophonic" (YIN). */
  readonly mode?: MicDetectionMode;
  /** Polyphonic backend: "dsp" (fast CQT+NNLS) or "ai" (lazy-loaded Basic Pitch CNN). */
  readonly engine?: MicPolyphonicEngine;
  readonly sensitivity?: MicSensitivityPreset;
  readonly tuningA4Hz?: number;
  readonly fftSize?: number;
  readonly onStatusChange?: (status: MicInputStatus, errorMessage?: string) => void;
  readonly onEngineChange?: (
    engine: MicPolyphonicEngine,
    loading: boolean,
    fallbackReason?: string,
  ) => void;
  readonly onPolyphonicTelemetry?: (telemetry: PolyphonicMicTelemetry) => void;
  readonly onCalibrationComplete?: (result: NoiseCalibrationResult) => void;
  readonly audioContextFactory?: () => AudioContext;
  readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  readonly workerFactory?: () => Worker;
  readonly loadBasicPitchWeights?: () => Promise<Uint8Array>;
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
}

const DEFAULT_MIN_FREQUENCY_HZ = 60;
const DEFAULT_MAX_FREQUENCY_HZ = 2200;
const DEFAULT_RMS_THRESHOLD = 0.015;
const DEFAULT_YIN_THRESHOLD = 0.15;
const DEFAULT_FFT_SIZE = 2048;

const MIN_VELOCITY = 45;
const MAX_VELOCITY = 115;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function frequencyToMidi(frequencyHz: number): {
  midiPitch: number;
  centsOffset: number;
} {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
    return { midiPitch: 0, centsOffset: 0 };
  }
  const exactMidi = 69 + 12 * Math.log2(frequencyHz / 440);
  const midiPitch = Math.round(exactMidi);
  const rawCents = Math.round((exactMidi - midiPitch) * 100);
  return {
    midiPitch,
    centsOffset: rawCents === 0 ? 0 : rawCents,
  };
}

/**
 * Zero-dependency monophonic pitch detector using the YIN algorithm.
 * Retained for legacy fallback and unit-test compatibility.
 */
export function detectMonophonicPitch(
  samples: Float32Array,
  sampleRate: number,
  options?: PitchDetectorOptions,
): DetectedPitch | null {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length < 4) {
    return null;
  }

  const minFrequencyHz = options?.minFrequencyHz ?? DEFAULT_MIN_FREQUENCY_HZ;
  const maxFrequencyHz = options?.maxFrequencyHz ?? DEFAULT_MAX_FREQUENCY_HZ;
  const rmsThreshold = options?.rmsThreshold ?? DEFAULT_RMS_THRESHOLD;
  const yinThreshold = options?.yinThreshold ?? DEFAULT_YIN_THRESHOLD;

  if (
    !Number.isFinite(minFrequencyHz) ||
    !Number.isFinite(maxFrequencyHz) ||
    minFrequencyHz <= 0 ||
    maxFrequencyHz <= minFrequencyHz
  ) {
    return null;
  }

  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]!;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (!Number.isFinite(rms) || rms < rmsThreshold) {
    return null;
  }

  const halfLen = Math.floor(samples.length / 2);
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFrequencyHz));
  const tauMax = Math.min(Math.ceil(sampleRate / minFrequencyHz), halfLen);
  if (tauMax <= tauMin + 1) {
    return null;
  }

  const cmndf = new Float32Array(tauMax + 1);
  cmndf[0] = 1;

  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau += 1) {
    let diff = 0;
    for (let i = 0; i < halfLen; i += 1) {
      const delta = samples[i]! - samples[i + tau]!;
      diff += delta * delta;
    }
    runningSum += diff;
    cmndf[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
  }

  let bestTau = -1;
  for (let tau = tauMin; tau <= tauMax; tau += 1) {
    if (cmndf[tau]! < yinThreshold) {
      while (tau + 1 <= tauMax && cmndf[tau + 1]! < cmndf[tau]!) {
        tau += 1;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    return null;
  }

  let refinedTau = bestTau;
  let bestCmndf = cmndf[bestTau]!;

  if (bestTau > 1 && bestTau < tauMax) {
    const s0 = cmndf[bestTau - 1]!;
    const s1 = cmndf[bestTau]!;
    const s2 = cmndf[bestTau + 1]!;
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Number.isFinite(shift) && Math.abs(shift) <= 1) {
        refinedTau = bestTau + shift;
        const interpolated = s1 + ((s2 - s0) * shift) / 4;
        if (Number.isFinite(interpolated)) {
          bestCmndf = Math.min(s1, Math.max(0, interpolated));
        }
      }
    }
  }

  if (!Number.isFinite(refinedTau) || refinedTau <= 0) {
    return null;
  }

  const frequencyHz = sampleRate / refinedTau;
  if (
    !Number.isFinite(frequencyHz) ||
    frequencyHz < minFrequencyHz ||
    frequencyHz > maxFrequencyHz
  ) {
    return null;
  }

  const clarity = clamp(1 - bestCmndf, 0, 1);
  const { midiPitch, centsOffset } = frequencyToMidi(frequencyHz);

  return {
    frequencyHz,
    midiPitch,
    centsOffset,
    clarity,
    rms,
  };
}

function rmsToMidiVelocity(rms: number): number {
  if (!Number.isFinite(rms)) return MIN_VELOCITY;
  const normalized = clamp((rms - 0.015) / (0.35 - 0.015), 0, 1);
  return Math.round(MIN_VELOCITY + Math.pow(normalized, 0.65) * (MAX_VELOCITY - MIN_VELOCITY));
}

export class MicPitchTracker {
  private readonly requiredStableFrames: number;
  private readonly releaseSilentFrames: number;
  private readonly minMidi: number;
  private readonly maxMidi: number;
  private readonly onNoteOn?: (pitch: number, velocity: number) => void;
  private readonly onNoteOff?: (pitch: number) => void;
  private readonly onPitchTelemetry?: (detected: DetectedPitch | null) => void;

  private activeMidi: number | null = null;
  private candidateMidi: number | null = null;
  private candidateCount = 0;
  private silentCount = 0;

  constructor(options: MicPitchTrackerOptions = {}) {
    this.requiredStableFrames = Math.max(1, Math.round(options.requiredStableFrames ?? 2));
    this.releaseSilentFrames = Math.max(1, Math.round(options.releaseSilentFrames ?? 3));
    this.minMidi = Math.round(options.minMidi ?? 36);
    this.maxMidi = Math.round(options.maxMidi ?? 108);
    this.onNoteOn = options.onNoteOn;
    this.onNoteOff = options.onNoteOff;
    this.onPitchTelemetry = options.onPitchTelemetry;
  }

  getActivePitch(): number | null {
    return this.activeMidi;
  }

  pushFrame(detected: DetectedPitch | null): void {
    this.onPitchTelemetry?.(detected);

    const valid =
      detected !== null &&
      detected.midiPitch >= this.minMidi &&
      detected.midiPitch <= this.maxMidi
        ? detected
        : null;

    if (valid === null) {
      this.candidateMidi = null;
      this.candidateCount = 0;

      if (this.activeMidi !== null) {
        this.silentCount += 1;
        if (this.silentCount >= this.releaseSilentFrames) {
          const released = this.activeMidi;
          this.activeMidi = null;
          this.silentCount = 0;
          this.onNoteOff?.(released);
        }
      }
      return;
    }

    this.silentCount = 0;

    if (valid.midiPitch === this.activeMidi) {
      this.candidateMidi = null;
      this.candidateCount = 0;
      return;
    }

    if (valid.midiPitch === this.candidateMidi) {
      this.candidateCount += 1;
    } else {
      this.candidateMidi = valid.midiPitch;
      this.candidateCount = 1;
    }

    if (this.candidateCount >= this.requiredStableFrames) {
      const velocity = rmsToMidiVelocity(valid.rms);
      if (this.activeMidi !== null) {
        const previous = this.activeMidi;
        this.activeMidi = null;
        this.onNoteOff?.(previous);
      }
      this.activeMidi = valid.midiPitch;
      this.candidateMidi = null;
      this.candidateCount = 0;
      this.onNoteOn?.(valid.midiPitch, velocity);
    }
  }

  reset(): void {
    this.candidateMidi = null;
    this.candidateCount = 0;
    this.silentCount = 0;

    if (this.activeMidi !== null) {
      const released = this.activeMidi;
      this.activeMidi = null;
      this.onNoteOff?.(released);
    }
  }
}

function resolveDefaultAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === "undefined") return null;
  const ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
  return typeof ctor === "function" ? ctor : null;
}

function classifyStartError(err: unknown): { status: MicInputStatus; message: string } {
  if (err && typeof err === "object") {
    const error = err as { name?: string; message?: string };
    const name = error.name ?? "";
    const message =
      typeof error.message === "string" && error.message.length > 0
        ? error.message
        : "Microphone capture failed.";
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
      return { status: "denied", message };
    }
    if (name === "NotSupportedError") {
      return { status: "unsupported", message };
    }
    return { status: "error", message };
  }
  return { status: "error", message: "Microphone capture failed." };
}

export class MicrophonePitchInput {
  private readonly mode: MicDetectionMode;
  private readonly detectorOptions: PitchDetectorOptions;
  private readonly monoTracker: MicPitchTracker;
  private readonly minMidi: number;
  private readonly maxMidi: number;
  private readonly fftSize: number;
  private readonly onNoteOn?: (pitch: number, velocity: number) => void;
  private readonly onNoteOff?: (pitch: number) => void;
  private readonly onStatusChange?: (status: MicInputStatus, errorMessage?: string) => void;
  private readonly onEngineChange?: (
    engine: MicPolyphonicEngine,
    loading: boolean,
    fallbackReason?: string,
  ) => void;
  private readonly onPolyphonicTelemetry?: (telemetry: PolyphonicMicTelemetry) => void;
  private readonly onCalibrationComplete?: (result: NoiseCalibrationResult) => void;
  private readonly audioContextFactory?: () => AudioContext;
  private readonly getUserMediaOverride?: (
    constraints: MediaStreamConstraints,
  ) => Promise<MediaStream>;
  private readonly workerFactory?: () => Worker;
  private readonly loadBasicPitchWeightsFn: () => Promise<Uint8Array>;
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;

  private requestedEngine: MicPolyphonicEngine;
  private activeEngine: MicPolyphonicEngine = "dsp";
  private engineSwitchToken = 0;
  private sensitivity: MicSensitivityPreset;
  private tuningA4Hz: number;
  private latestScoreContext: ScoreInformedContext | null = null;

  private status: MicInputStatus = "idle";
  private errorMessage: string | null = null;
  private sessionToken = 0;

  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private ownsAudioContext = false;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletBlobUrl: string | null = null;
  private silentGainNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private timeDomainBuffer: Float32Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;

  // Polyphonic DSP/AI engines (either in Web Worker or inline fallback)
  private worker: Worker | null = null;
  private inlineAnalyzer: PolyphonicCqtAnalyzer | null = null;
  private inlineTracker: PolyphonicMicTracker | null = null;
  private inlineAiEngine: StreamingBasicPitchEngine | null = null;
  private readonly activeWorkerPitches = new Set<number>();

  constructor(options: MicrophonePitchInputOptions = {}) {
    this.mode = options.mode ?? "polyphonic";
    this.requestedEngine = options.engine ?? "dsp";
    this.sensitivity = options.sensitivity ?? "balanced";
    this.tuningA4Hz = options.tuningA4Hz ?? DEFAULT_TUNING_A4_HZ;
    this.minMidi = options.minMidi ?? PIANO_MIN_MIDI;
    this.maxMidi = options.maxMidi ?? PIANO_MAX_MIDI;
    this.onNoteOn = options.onNoteOn;
    this.onNoteOff = options.onNoteOff;
    this.onStatusChange = options.onStatusChange;
    this.onEngineChange = options.onEngineChange;
    this.onPolyphonicTelemetry = options.onPolyphonicTelemetry;
    this.onCalibrationComplete = options.onCalibrationComplete;
    this.loadBasicPitchWeightsFn =
      options.loadBasicPitchWeights ?? (() => loadBasicPitchWeightsBytes());
    this.detectorOptions = {
      minFrequencyHz: options.minFrequencyHz,
      maxFrequencyHz: options.maxFrequencyHz,
      rmsThreshold: options.rmsThreshold,
      yinThreshold: options.yinThreshold,
    };
    this.monoTracker = new MicPitchTracker({
      requiredStableFrames: options.requiredStableFrames,
      releaseSilentFrames: options.releaseSilentFrames,
      minMidi: options.minMidi,
      maxMidi: options.maxMidi,
      onNoteOn: options.onNoteOn,
      onNoteOff: options.onNoteOff,
      onPitchTelemetry: options.onPitchTelemetry,
    });
    this.fftSize = options.fftSize ?? DEFAULT_FFT_SIZE;
    this.audioContextFactory = options.audioContextFactory;
    this.getUserMediaOverride = options.getUserMedia;
    this.workerFactory = options.workerFactory;
    this.raf =
      options.requestAnimationFrame ??
      ((cb) => globalThis.requestAnimationFrame(cb));
    this.cancelRaf =
      options.cancelAnimationFrame ??
      ((id) => globalThis.cancelAnimationFrame(id));
  }

  getStatus(): MicInputStatus {
    return this.status;
  }

  getErrorMessage(): string | null {
    return this.errorMessage;
  }

  isListening(): boolean {
    return this.status === "listening";
  }

  getActiveEngine(): MicPolyphonicEngine {
    return this.activeEngine;
  }

  /**
   * Switch polyphonic detection backend live (`"dsp"` <-> `"ai"`) without
   * restarting the microphone stream. Lazy-loads ~141 KiB Basic Pitch weights on first `"ai"` use.
   */
  async setEngine(engine: MicPolyphonicEngine): Promise<void> {
    this.requestedEngine = engine;
    const switchToken = ++this.engineSwitchToken;

    if (this.status !== "listening" || this.mode !== "polyphonic") {
      this.activeEngine = engine;
      return;
    }

    if (engine === "dsp") {
      this.activeEngine = "dsp";
      if (this.worker) {
        this.postToWorker({ type: "setEngine", engine: "dsp", switchToken });
      } else {
        this.inlineAiEngine?.reset();
        this.inlineTracker?.reset();
      }
      this.onEngineChange?.("dsp", false);
      return;
    }

    // Lazy-load Basic Pitch weights for AI backend
    this.onEngineChange?.(this.activeEngine, true);
    try {
      const weightsBytes = await this.loadBasicPitchWeightsFn();
      if (switchToken !== this.engineSwitchToken || this.status !== "listening") {
        return;
      }
      const copy = new Uint8Array(weightsBytes.byteLength);
      copy.set(weightsBytes);

      if (this.worker) {
        this.worker.postMessage(
          {
            type: "setEngine",
            engine: "ai",
            switchToken,
            weightsBuffer: copy.buffer,
          } satisfies PolyphonicMicWorkerRequest,
          [copy.buffer],
        );
      } else {
        const parsed = parseBasicPitchWeights(copy.buffer);
        this.inlineTracker?.reset();
        this.inlineAiEngine = new StreamingBasicPitchEngine({
          weights: parsed,
          sensitivity: this.sensitivity,
          tuningA4Hz: this.tuningA4Hz,
          minMidi: this.minMidi,
          maxMidi: this.maxMidi,
          onNoteOn: (pitch, velocity) => this.onNoteOn?.(pitch, velocity),
          onNoteOff: (pitch) => this.onNoteOff?.(pitch),
          onTelemetry: (telemetry) => this.onPolyphonicTelemetry?.(telemetry),
          onCalibrationComplete: (result) => this.onCalibrationComplete?.(result),
        });
        if (this.latestScoreContext) {
          this.inlineAiEngine.setScoreContext(this.latestScoreContext);
        }
        this.activeEngine = "ai";
        this.onEngineChange?.("ai", false);
      }
    } catch (err) {
      if (switchToken !== this.engineSwitchToken) return;
      this.activeEngine = "dsp";
      const reason = err instanceof Error ? err.message : String(err);
      this.onEngineChange?.("dsp", false, reason);
    }
  }

  /**
   * Supply expected/sustained notes from the active score step for fail-closed
   * Score-Informed polyphonic recognition.
   */
  setScoreContext(context: ScoreInformedContext | null): void {
    this.latestScoreContext = context;
    if (this.worker) {
      this.postToWorker({ type: "scoreContext", context });
      return;
    }
    this.inlineAnalyzer?.setScoreContext(context);
    this.inlineTracker?.setScoreContext(context);
    this.inlineAiEngine?.setScoreContext(context);
  }

  setCalibration(settings: {
    sensitivity?: MicSensitivityPreset;
    tuningA4Hz?: number;
  }): void {
    if (settings.sensitivity !== undefined) {
      this.sensitivity = settings.sensitivity;
    }
    if (settings.tuningA4Hz !== undefined) {
      this.tuningA4Hz = settings.tuningA4Hz;
    }
    if (this.worker) {
      this.postToWorker({
        type: "calibration",
        sensitivity: settings.sensitivity,
        tuningA4Hz: settings.tuningA4Hz,
      });
      return;
    }
    if (settings.tuningA4Hz !== undefined) {
      this.inlineAnalyzer?.setTuningA4Hz(settings.tuningA4Hz);
      this.inlineAiEngine?.setTuningA4Hz(settings.tuningA4Hz);
    }
    if (settings.sensitivity !== undefined) {
      this.inlineTracker?.setSensitivity(settings.sensitivity);
      this.inlineAiEngine?.setSensitivity(settings.sensitivity);
    }
  }

  startNoiseCalibration(durationSec = 1.5): void {
    if (this.worker) {
      this.postToWorker({ type: "startNoiseCalibration", durationSec });
      return;
    }
    if (this.activeEngine === "ai" && this.inlineAiEngine) {
      this.inlineAiEngine.startNoiseCalibration(durationSec);
      return;
    }
    this.inlineTracker?.startNoiseCalibration(
      durationSec,
      this.inlineAnalyzer?.getHopDurationMs() ?? 23.22,
    );
  }

  notifyMetronomeClick(): void {
    if (this.worker) {
      this.postToWorker({ type: "notifyMetronomeClick" });
      return;
    }
    this.inlineTracker?.notifyMetronomeClick();
    this.inlineAiEngine?.notifyMetronomeClick();
  }

  async start(): Promise<boolean> {
    if (this.status === "listening") return true;
    if (this.status === "requesting") return false;

    const getUserMediaFn = this.resolveGetUserMedia();
    const defaultAudioCtxCtor = this.audioContextFactory
      ? null
      : resolveDefaultAudioContextConstructor();

    if (!getUserMediaFn || (!this.audioContextFactory && !defaultAudioCtxCtor)) {
      this.setStatus("unsupported", "Microphone capture or Web Audio API is not supported.");
      return false;
    }

    this.sessionToken += 1;
    const token = this.sessionToken;
    this.setStatus("requesting");

    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let ownsContext = false;

    try {
      stream = await getUserMediaFn({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      if (token !== this.sessionToken) {
        this.stopStreamTracks(stream);
        return false;
      }

      if (this.audioContextFactory) {
        context = this.audioContextFactory();
        ownsContext = false;
      } else if (defaultAudioCtxCtor) {
        context = new defaultAudioCtxCtor();
        ownsContext = true;
      } else {
        this.stopStreamTracks(stream);
        this.setStatus("unsupported", "Web Audio API is not supported.");
        return false;
      }

      if (context.state === "suspended") {
        await context.resume();
      }

      if (token !== this.sessionToken) {
        this.stopStreamTracks(stream);
        if (ownsContext) {
          void context.close().catch(() => undefined);
        }
        return false;
      }

      const sourceNode = context.createMediaStreamSource(stream);
      this.mediaStream = stream;
      this.audioContext = context;
      this.ownsAudioContext = ownsContext;
      this.sourceNode = sourceNode;

      if (this.mode === "polyphonic") {
        const workletStarted = await this.tryStartWorkletAndWorker(context, sourceNode, token);
        if (token !== this.sessionToken) {
          return false;
        }
        if (workletStarted) {
          this.setStatus("listening");
          return true;
        }
      }

      // Fallback path: AnalyserNode + rAF (legacy browsers, mock AudioContext in tests, or explicit monophonic mode)
      this.startAnalyserFallback(context, sourceNode);
      this.setStatus("listening");
      this.scheduleNextFrame();
      return true;
    } catch (err) {
      if (stream) {
        this.stopStreamTracks(stream);
      }
      if (context && ownsContext) {
        void context.close().catch(() => undefined);
      }
      if (token !== this.sessionToken) {
        return false;
      }
      const classified = classifyStartError(err);
      this.setStatus(classified.status, classified.message);
      return false;
    }
  }

  stop(): void {
    this.cleanupResources();
    if (this.status !== "idle") {
      this.setStatus("idle");
    }
  }

  private cleanupResources(): void {
    this.sessionToken += 1;

    if (this.rafId !== null) {
      try {
        this.cancelRaf(this.rafId);
      } catch {
        // Ignore cancellation errors during teardown.
      }
      this.rafId = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: "stop" });
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
      this.workletNode = null;
    }

    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {
        // Ignore blob URL revoke errors.
      }
      this.workletBlobUrl = null;
    }

    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
      this.silentGainNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
      this.sourceNode = null;
    }

    if (this.analyserNode) {
      try {
        this.analyserNode.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
      this.analyserNode = null;
    }

    if (this.worker) {
      try {
        this.worker.onmessage = null;
        this.worker.onerror = null;
        this.worker.onmessageerror = null;
        this.worker.terminate();
      } catch {
        // Ignore worker termination errors.
      }
      this.worker = null;
    }

    if (this.activeWorkerPitches.size > 0) {
      for (const pitch of this.activeWorkerPitches) {
        this.onNoteOff?.(pitch);
      }
      this.activeWorkerPitches.clear();
    }

    if (this.mediaStream) {
      this.stopStreamTracks(this.mediaStream);
      this.mediaStream = null;
    }

    const contextToClose = this.ownsAudioContext ? this.audioContext : null;
    this.audioContext = null;
    this.ownsAudioContext = false;
    this.timeDomainBuffer = null;

    if (contextToClose) {
      void contextToClose.close().catch(() => undefined);
    }

    this.monoTracker.reset();
    this.inlineTracker?.reset();
    this.inlineAnalyzer?.reset();
    this.inlineAiEngine?.reset();
    this.inlineTracker = null;
    this.inlineAnalyzer = null;
    this.inlineAiEngine = null;
    this.engineSwitchToken += 1;
  }

  dispose(): void {
    this.stop();
  }

  private async tryStartWorkletAndWorker(
    context: AudioContext,
    sourceNode: MediaStreamAudioSourceNode,
    token: number,
  ): Promise<boolean> {
    const canUseWorklet =
      typeof AudioWorkletNode === "function" &&
      Boolean(context.audioWorklet) &&
      typeof context.audioWorklet.addModule === "function" &&
      typeof Blob === "function" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function";

    if (!canUseWorklet) {
      return false;
    }

    let blobUrl: string | null = null;
    try {
      blobUrl = createMicCaptureWorkletBlobUrl();
      await context.audioWorklet.addModule(blobUrl);

      if (token !== this.sessionToken) {
        URL.revokeObjectURL(blobUrl);
        return false;
      }

      let workletNode: AudioWorkletNode | null = null;
      let silentGain: GainNode | null = null;
      let createdWorker: Worker | null = null;
      try {
        const chunkSize = context.sampleRate >= 40000 ? 1024 : 512;
        workletNode = new AudioWorkletNode(context, MIC_CAPTURE_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
          processorOptions: { chunkSize },
        });

        // Keep the audio graph actively pulling without leaking microphone audio to speakers
        silentGain = context.createGain();
        silentGain.gain.value = 0;
        sourceNode.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(context.destination);

        this.workletBlobUrl = blobUrl;
        this.workletNode = workletNode;
        this.silentGainNode = silentGain;

        // Prefer Web Worker for off-main-thread CQT + NNLS; fall back to inline analyzer if Worker fails
        const worker = this.tryCreateWorker();
        if (worker) {
          createdWorker = worker;
          this.worker = worker;
          const initToken = this.engineSwitchToken;
          const handleWorkerFatalError = (message: string) => {
            if (this.worker !== worker || token !== this.sessionToken) return;
            this.cleanupResources();
            this.setStatus("error", message);
          };
          worker.onmessage = (event: MessageEvent<PolyphonicMicWorkerResponse>) => {
            if (this.worker !== worker) return;
            this.handleWorkerResponse(event.data);
          };
          worker.onerror = (event: ErrorEvent) => {
            handleWorkerFatalError(
              event?.message ? `Microphone worker error: ${event.message}` : "Microphone audio worker crashed.",
            );
          };
          worker.onmessageerror = () => {
            handleWorkerFatalError("Microphone audio worker received an unreadable message.");
          };
          this.postToWorker({
            type: "init",
            engine: "dsp",
            switchToken: initToken,
            sensitivity: this.sensitivity,
            tuningA4Hz: this.tuningA4Hz,
            minMidi: this.minMidi,
            maxMidi: this.maxMidi,
          });
          this.activeEngine = "dsp";
          if (this.latestScoreContext) {
            this.postToWorker({ type: "scoreContext", context: this.latestScoreContext });
          }
          if (this.requestedEngine === "ai") {
            // Immediately kick off lazy AI weight load right after DSP starts listening
            queueMicrotask(() => {
              if (token === this.sessionToken && this.requestedEngine === "ai") {
                void this.setEngine("ai");
              }
            });
          }

          workletNode.port.onmessage = (
            event: MessageEvent<{ type: string; samples?: Float32Array; sampleRate?: number }>,
          ) => {
            if (this.status !== "listening" || !this.worker) return;
            const data = event.data;
            if (data?.type === "audio" && data.samples && data.sampleRate) {
              this.worker.postMessage(
                {
                  type: "audio",
                  samples: data.samples,
                  sampleRate: data.sampleRate,
                } satisfies PolyphonicMicWorkerRequest,
                [data.samples.buffer],
              );
            }
          };
        } else {
          this.initInlinePolyphonicEngine();
          this.activeEngine = "dsp";
          if (this.requestedEngine === "ai") {
            queueMicrotask(() => {
              if (token === this.sessionToken && this.requestedEngine === "ai") {
                void this.setEngine("ai");
              }
            });
          }
          workletNode.port.onmessage = (
            event: MessageEvent<{ type: string; samples?: Float32Array; sampleRate?: number }>,
          ) => {
            if (this.status !== "listening") return;
            const data = event.data;
            if (data?.type === "audio" && data.samples && data.sampleRate) {
              if (this.activeEngine === "ai" && this.inlineAiEngine) {
                this.inlineAiEngine.processSamples(data.samples, data.sampleRate);
              } else if (this.inlineAnalyzer && this.inlineTracker) {
                const tracker = this.inlineTracker;
                this.inlineAnalyzer.processSamples(data.samples, data.sampleRate, (frame) => {
                  tracker.pushFrame(frame);
                });
              }
            }
          };
        }

        return true;
      } catch (innerErr) {
        if (createdWorker) {
          try {
            createdWorker.onmessage = null;
            createdWorker.onerror = null;
            createdWorker.onmessageerror = null;
            createdWorker.terminate();
          } catch {
            // Ignore rollback error
          }
          if (this.worker === createdWorker) this.worker = null;
        }
        if (workletNode) {
          try {
            workletNode.port.onmessage = null;
            workletNode.disconnect();
          } catch {
            // Ignore rollback error
          }
          if (this.workletNode === workletNode) this.workletNode = null;
        }
        if (silentGain) {
          try {
            silentGain.disconnect();
          } catch {
            // Ignore rollback error
          }
          if (this.silentGainNode === silentGain) this.silentGainNode = null;
        }
        try {
          sourceNode.disconnect();
        } catch {
          // Ignore rollback error
        }
        if (this.workletBlobUrl === blobUrl) this.workletBlobUrl = null;
        throw innerErr;
      }
    } catch {
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore revoke error
        }
      }
      return false;
    }
  }

  private tryCreateWorker(): Worker | null {
    try {
      if (this.workerFactory) {
        return this.workerFactory();
      }
      if (typeof Worker !== "function") {
        return null;
      }
      return new Worker(new URL("./polyphonicMicWorker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      return null;
    }
  }

  private initInlinePolyphonicEngine(): void {
    this.inlineAnalyzer = new PolyphonicCqtAnalyzer({
      tuningA4Hz: this.tuningA4Hz,
    });
    this.inlineTracker = new PolyphonicMicTracker({
      sensitivity: this.sensitivity,
      minMidi: this.minMidi,
      maxMidi: this.maxMidi,
      onNoteOn: (pitch, velocity) => {
        this.onNoteOn?.(pitch, velocity);
      },
      onNoteOff: (pitch) => {
        this.onNoteOff?.(pitch);
      },
      onTelemetry: (telemetry) => {
        this.onPolyphonicTelemetry?.(telemetry);
      },
      onCalibrationComplete: (result) => {
        this.onCalibrationComplete?.(result);
      },
    });
    if (this.latestScoreContext) {
      this.inlineAnalyzer.setScoreContext(this.latestScoreContext);
      this.inlineTracker.setScoreContext(this.latestScoreContext);
    }
  }

  private startAnalyserFallback(
    context: AudioContext,
    sourceNode: MediaStreamAudioSourceNode,
  ): void {
    const analyserNode = context.createAnalyser();
    analyserNode.fftSize = this.fftSize;
    analyserNode.smoothingTimeConstant = 0;
    sourceNode.connect(analyserNode);

    this.analyserNode = analyserNode;
    this.timeDomainBuffer = new Float32Array(new ArrayBuffer(analyserNode.fftSize * 4));
  }

  private handleWorkerResponse(msg: PolyphonicMicWorkerResponse): void {
    if (!msg || this.status !== "listening") return;
    switch (msg.type) {
      case "noteOn":
        this.activeWorkerPitches.add(msg.pitch);
        this.onNoteOn?.(msg.pitch, msg.velocity);
        break;
      case "noteOff":
        this.activeWorkerPitches.delete(msg.pitch);
        this.onNoteOff?.(msg.pitch);
        break;
      case "telemetry":
        this.onPolyphonicTelemetry?.(msg.telemetry);
        break;
      case "calibrationComplete":
        this.onCalibrationComplete?.(msg.result);
        break;
      case "engineChanged":
        if (msg.switchToken !== undefined && msg.switchToken !== this.engineSwitchToken) {
          break;
        }
        this.activeEngine = msg.engine;
        this.onEngineChange?.(msg.engine, false, msg.fallbackReason);
        break;
    }
  }

  private postToWorker(message: PolyphonicMicWorkerRequest): void {
    try {
      this.worker?.postMessage(message);
    } catch {
      // Ignore worker post errors during shutdown.
    }
  }

  private resolveGetUserMedia():
    | ((constraints: MediaStreamConstraints) => Promise<MediaStream>)
    | null {
    if (this.getUserMediaOverride) {
      return this.getUserMediaOverride;
    }
    if (
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    ) {
      return (constraints) => navigator.mediaDevices.getUserMedia(constraints);
    }
    return null;
  }

  private stopStreamTracks(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore track stop errors during cleanup.
      }
    }
  }

  private setStatus(status: MicInputStatus, errorMessage?: string): void {
    this.status = status;
    this.errorMessage = errorMessage ?? null;
    this.onStatusChange?.(status, errorMessage);
  }

  private scheduleNextFrame(): void {
    if (this.status !== "listening") return;
    this.rafId = this.raf(() => {
      this.rafId = null;
      this.processAnalyserFrame();
    });
  }

  private processAnalyserFrame(): void {
    if (
      this.status !== "listening" ||
      !this.analyserNode ||
      !this.audioContext ||
      !this.timeDomainBuffer
    ) {
      return;
    }

    this.analyserNode.getFloatTimeDomainData(this.timeDomainBuffer);
    const detected = detectMonophonicPitch(
      this.timeDomainBuffer,
      this.audioContext.sampleRate,
      this.detectorOptions,
    );
    this.monoTracker.pushFrame(detected);

    if (this.status === "listening") {
      this.scheduleNextFrame();
    }
  }
}
