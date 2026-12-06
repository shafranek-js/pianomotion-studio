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

export interface MicrophonePitchInputOptions
  extends PitchDetectorOptions,
    MicPitchTrackerOptions {
  readonly fftSize?: number;
  readonly onStatusChange?: (status: MicInputStatus, errorMessage?: string) => void;
  readonly audioContextFactory?: () => AudioContext;
  readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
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
 * Zero-dependency monophonic pitch detector using the YIN algorithm:
 * 1. RMS gate
 * 2. Difference function d(tau)
 * 3. Cumulative mean normalized difference function d'(tau)
 * 4. First local minimum below yinThreshold (prevents sub-harmonic octave errors)
 * 5. Parabolic interpolation around the minimum lag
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
  private readonly detectorOptions: PitchDetectorOptions;
  private readonly tracker: MicPitchTracker;
  private readonly fftSize: number;
  private readonly onStatusChange?: (status: MicInputStatus, errorMessage?: string) => void;
  private readonly audioContextFactory?: () => AudioContext;
  private readonly getUserMediaOverride?: (
    constraints: MediaStreamConstraints,
  ) => Promise<MediaStream>;
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;

  private status: MicInputStatus = "idle";
  private errorMessage: string | null = null;
  private sessionToken = 0;

  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private ownsAudioContext = false;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private timeDomainBuffer: Float32Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;

  constructor(options: MicrophonePitchInputOptions = {}) {
    this.detectorOptions = {
      minFrequencyHz: options.minFrequencyHz,
      maxFrequencyHz: options.maxFrequencyHz,
      rmsThreshold: options.rmsThreshold,
      yinThreshold: options.yinThreshold,
    };
    this.tracker = new MicPitchTracker({
      requiredStableFrames: options.requiredStableFrames,
      releaseSilentFrames: options.releaseSilentFrames,
      minMidi: options.minMidi,
      maxMidi: options.maxMidi,
      onNoteOn: options.onNoteOn,
      onNoteOff: options.onNoteOff,
      onPitchTelemetry: options.onPitchTelemetry,
    });
    this.fftSize = options.fftSize ?? DEFAULT_FFT_SIZE;
    this.onStatusChange = options.onStatusChange;
    this.audioContextFactory = options.audioContextFactory;
    this.getUserMediaOverride = options.getUserMedia;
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
      const analyserNode = context.createAnalyser();
      analyserNode.fftSize = this.fftSize;
      analyserNode.smoothingTimeConstant = 0;
      sourceNode.connect(analyserNode);

      this.mediaStream = stream;
      this.audioContext = context;
      this.ownsAudioContext = ownsContext;
      this.sourceNode = sourceNode;
      this.analyserNode = analyserNode;
      this.timeDomainBuffer = new Float32Array(new ArrayBuffer(analyserNode.fftSize * 4));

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
    this.sessionToken += 1;

    if (this.rafId !== null) {
      try {
        this.cancelRaf(this.rafId);
      } catch {
        // Ignore cancellation errors during teardown.
      }
      this.rafId = null;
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

    this.tracker.reset();

    if (this.status !== "idle") {
      this.setStatus("idle");
    }
  }

  dispose(): void {
    this.stop();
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
      this.processFrame();
    });
  }

  private processFrame(): void {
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
    this.tracker.pushFrame(detected);

    if (this.status === "listening") {
      this.scheduleNextFrame();
    }
  }
}
