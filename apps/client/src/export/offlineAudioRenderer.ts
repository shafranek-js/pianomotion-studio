import type { PerformancePlan, SongDocument } from "@handthesia/contracts";
import type { AccompanimentBackend, AccompanimentPlan } from "../audio/accompaniment";
import type { PerformanceOutput } from "../audio/output/performanceOutput";
import { loadLuneBank, LunePerformanceOutput } from "../audio/lune/index";
import { createHallMix } from "../audio/hallMix";
import { createOfflineBacking } from "./offlineBacking";
import { audibleBacking, MAX_TAIL_SECONDS, mixEndSeconds, trimMixTail } from "./audioTail";
import type { DecodedAudioRecording } from "../audio";
import { derivePerformanceStateAt, extractPerformanceNotes } from "../audio/performancePlan.ts";
import { renderRecordingWithSignalsmith } from "../audio/recording/timeStretch.ts";
import { SoundFontSynth } from "../audio/soundfont/soundfontSynth.ts";
import type { Sf2SoundFont } from "../audio/soundfont/types.ts";
import { encodeAudioBufferToWav, type AudioBufferLike } from "./wavEncoder";

export const AUDIO_RATE = 44100;
export const NORMALIZE_PEAK = 0.89; // -1 dBFS
export const NORMALIZE_GAIN_MAX = 16.0;
const OFFLINE_SF2_ABORT_CHECK_SECONDS = 0.5;
const OFFLINE_SF2_PREFETCH_WINDOW_SONG_SECONDS = 4;

export interface OfflineAudioRenderOptions {
  document: SongDocument;
  performancePlan?: PerformancePlan | null;
  soundFont?: Sf2SoundFont | null;
  luneQuality?: "compact" | "full" | "auto";
  hall?: Parameters<typeof createHallMix>[2];
  accompanimentPlan?: AccompanimentPlan | null;
  accompanimentEnabled?: boolean;
  accompanimentVolume?: number;
  hammerVoicing?: "warm" | "natural" | "bright" | "brilliant";
  continuousPedal?: boolean;
  /** Measure the normalized mix after the final release, overriding fixed duration. */
  autoTail?: boolean;
  audioRecording?: DecodedAudioRecording | null;
  audioOffset?: number; // seconds where MIDI 0 falls in recording
  speed: number;
  startTime: number; // leadInSeconds (e.g. -2.0)
  durationSeconds: number;
  sampleRate?: number;
  volume?: number;
  /** Skip WAV byte and Blob materialization when a caller consumes the AudioBuffer directly. */
  createWav?: boolean;
  onProgress?: (progress: number) => void;
  cancelSignal?: AbortSignal;
}

export interface OfflineAudioRenderResult {
  audioBuffer: AudioBufferLike;
  wavBlob?: Blob;
  wavBytes?: Uint8Array;
}

export interface OfflineAudioRenderResultWithWav extends OfflineAudioRenderResult {
  wavBlob: Blob;
  wavBytes: Uint8Array;
}

/**
 * Lightweight in-memory AudioBuffer implementation that works in both Browser and Node/Vitest environments.
 */
export class MemoryAudioBuffer implements AudioBufferLike {
  public readonly numberOfChannels: number;
  public readonly sampleRate: number;
  public readonly length: number;
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = Math.max(1, numberOfChannels);
    this.length = Math.max(1, length);
    this.sampleRate = sampleRate;
    this.channels = [];
    for (let c = 0; c < this.numberOfChannels; c++) {
      this.channels.push(new Float32Array(this.length));
    }
  }

  public getChannelData(channel: number): Float32Array {
    if (channel < 0 || channel >= this.numberOfChannels) {
      throw new Error(`Channel index out of bounds: ${channel}`);
    }
    return this.channels[channel]!;
  }
}

/**
 * Normalizes float audio buffer samples in-place up to NORMALIZE_GAIN_MAX (16.0x) targeting NORMALIZE_PEAK (0.89).
 */
export function normalizeAudioBuffer(buffer: AudioBufferLike): number {
  let peak = 0;
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;

  for (let ch = 0; ch < numChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const sample = data[i]!;
      if (!Number.isFinite(sample)) {
        data[i] = 0;
        continue;
      }
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }
  }

  if (peak > 1e-6) {
    const gain = Math.min(NORMALIZE_GAIN_MAX, NORMALIZE_PEAK / peak);
    for (let ch = 0; ch < numChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = data[i]! * gain;
      }
    }
    return gain;
  }

  return 1.0;
}

/**
 * Slices a recorded audio buffer for timeline synchronization:
 *   t_audio = audioOffset + (t_song / speed)
 * Fills silence where recording hasn't begun or has ended.
 */
export function sliceRecordingAudio(
  recording: DecodedAudioRecording,
  startTime: number,
  speed: number,
  durationSeconds: number,
  audioOffset = 0,
): AudioBufferLike {
  if (Math.abs(speed - 1) > 1e-9) {
    throw new Error("Direct recording slices support 1x only; use pitch-preserving offline rendering for other speeds.");
  }
  const rate = recording.buffer.sampleRate || recording.sampleRate || AUDIO_RATE;
  const totalFrames = Math.max(1, Math.round(durationSeconds * rate));
  const numChannels = Math.max(1, Math.min(2, recording.numberOfChannels || recording.buffer.numberOfChannels));
  const outBuffer = new MemoryAudioBuffer(numChannels, totalFrames, rate);

  const startFrame = Math.round((audioOffset + startTime) * rate);
  const srcLen = recording.buffer.length;

  const lo = Math.max(0, startFrame);
  const hi = Math.min(srcLen, startFrame + totalFrames);

  if (hi > lo) {
    const destOffset = lo - startFrame;
    for (let ch = 0; ch < numChannels; ch++) {
      const srcData = recording.buffer.getChannelData(ch % recording.buffer.numberOfChannels);
      const destData = outBuffer.getChannelData(ch);
      destData.set(srcData.subarray(lo, hi), destOffset);
    }
  }

  return outBuffer;
}

interface SoundingNote {
  pitch: number;
  velocity: number;
  strikeAudioTime: number;
  damperAudioTime: number;
}

function applyMasterVolume(buffer: AudioBufferLike, volume: number): void {
  const gain = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0));
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < buffer.length; i++) data[i] = data[i]! * gain;
  }
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Offline audio rendering aborted", "AbortError");
}

async function renderMix(options: OfflineAudioRenderOptions, sampleRate: number): Promise<AudioBufferLike> {
  const { soundFont, performancePlan, startTime, durationSeconds, speed, cancelSignal, luneQuality, hall } = options;
  const backingPlan = audibleBacking(options);
  const endSongTime = startTime + durationSeconds * speed;
  const releaseSongTime = options.autoTail ? mixEndSeconds(options) : endSongTime;
  const synthesize = () => synthesizeRawNotes(
    performancePlan, startTime, speed, durationSeconds, sampleRate, releaseSongTime,
  );
  if (!soundFont && !luneQuality && !backingPlan && !hall?.hallEnabled) return synthesize();
  if (typeof OfflineAudioContext === "undefined") {
    throw new Error("Rendering the selected mix requires OfflineAudioContext support.");
  }

  const context = new OfflineAudioContext(2, Math.max(1, Math.round(durationSeconds * sampleRate)), sampleRate);
  const renderEndSeconds = Math.max(1, Math.round(durationSeconds * sampleRate)) / sampleRate;
  // OfflineAudioContext suspend() can round a request in the final render
  // quantum to the end of the context and never resolve it.
  const finalSuspendBoundary = renderEndSeconds - 128 / sampleRate;
  const mix = hall?.hallEnabled ? await createHallMix(context, context.destination, hall, cancelSignal) : null;
  let synth: SoundFontSynth | undefined;
  let lune: PerformanceOutput | undefined;
  let backing: AccompanimentBackend | undefined;
  let pianoSource: AudioBufferSourceNode | undefined;
  let rendering: Promise<AudioBuffer> | undefined;
  try {
    checkAbort(cancelSignal);
    const destinationNode = mix?.piano ?? context.destination;
    const initialState = derivePerformanceStateAt(performancePlan, startTime);
    for (const voice of initialState.voices) voice.elapsedSeconds = (voice.elapsedSeconds ?? 0) / speed;
    if (luneQuality) {
      const bank = await loadLuneBank(luneQuality, cancelSignal);
      checkAbort(cancelSignal);
      const luneOutput = new LunePerformanceOutput(bank, { audioContext: context, destinationNode });
      if (options.hammerVoicing) luneOutput.setHammerVoicing(options.hammerVoicing);
      lune = luneOutput;
      const luneState = options.continuousPedal === false
        ? { ...initialState, pedalValues: { ...initialState.pedalValues, 64: initialState.pedals.sustain ? 127 : 0 } }
        : initialState;
      lune.restoreState(luneState);
    } else if (soundFont) {
      synth = new SoundFontSynth({ audioContext: context, destinationNode });
      synth.loadSoundFont(soundFont);
      const initialNotes = initialState.voices.map(({ pitch, velocity }) => ({ pitch, velocity }));
      if (initialNotes.length) {
        await synth.prepareNotes(initialNotes, cancelSignal);
        checkAbort(cancelSignal);
        if (!synth.areNotesPrepared(initialNotes)) {
          throw new Error("SoundFont samples for the restored notes were not prepared.");
        }
      }
      synth.restoreState(initialState);
    } else {
      const dry = synthesize();
      const native = context.createBuffer(2, dry.length, sampleRate);
      for (let ch = 0; ch < 2; ch++) native.getChannelData(ch).set(dry.getChannelData(ch));
      pianoSource = context.createBufferSource();
      pianoSource.buffer = native;
      pianoSource.connect(destinationNode);
      pianoSource.start(0);
    }
    if (backingPlan) {
      backing = await createOfflineBacking(context, mix?.backing ?? context.destination, backingPlan,
        options.accompanimentVolume, soundFont, Boolean(lune), cancelSignal);
      checkAbort(cancelSignal);
    }

    const pianoEvents = (lune || synth ? performancePlan?.events ?? [] : []).filter(e => e.timeSeconds > startTime && e.timeSeconds < endSongTime);
    const backingEvents = (backingPlan?.events ?? []).filter(e => e.timeSeconds > startTime && e.timeSeconds < endSongTime);
    const audioTime = (time: number) => (time - startTime) / speed;
    let pianoIndex = 0;
    let backingIndex = 0;
    let released = !lune && !synth;
    const lookahead = Math.min(0.1, OFFLINE_SF2_PREFETCH_WINDOW_SONG_SECONDS / speed);

    // Advance both event cursors on the same offline clock. Only replace sample
    // leases once every note in the previous window has been scheduled.
    function scheduleWindow(initial: boolean, final = false): Promise<void> | null {
      checkAbort(cancelSignal);
      const horizon = final ? durationSeconds : Math.min(context.currentTime + lookahead, durationSeconds);
      let pianoEnd = pianoIndex;
      let backingEnd = backingIndex;
      while (pianoEnd < pianoEvents.length && audioTime(pianoEvents[pianoEnd]!.timeSeconds) <= horizon) pianoEnd++;
      while (backingEnd < backingEvents.length && audioTime(backingEvents[backingEnd]!.timeSeconds) <= horizon) backingEnd++;
      const notes = synth ? pianoEvents.slice(pianoIndex, pianoEnd).flatMap(event =>
        event.type === "press" ? [{ pitch: event.pitch, velocity: event.velocity }] : []) : [];
      const restore = initial && backingPlan ? backingPlan.notes.filter(n =>
        n.startSeconds <= startTime && n.endSeconds > startTime) : [];
      const needsBacking = restore.length || backingEvents.slice(backingIndex, backingEnd).some(e => e.type === "press");
      const schedule = () => {
        for (; pianoIndex < pianoEnd; pianoIndex++) {
          const event = pianoEvents[pianoIndex]!;
          const time = audioTime(event.timeSeconds);
          if (event.type === "press") {
            synth?.noteOn(event.pitch, event.velocity, event.noteId, time);
            lune?.noteOn(event.noteId, event.pitch, event.velocity, time);
          } else if (event.type === "release") {
            synth?.noteOff(event.noteId, undefined, time);
            lune?.noteOff(event.noteId, undefined, time);
          } else {
            const value = event.controller === 64 && options.continuousPedal === false
              ? (event.value >= 64 ? 127 : 0)
              : event.depth ?? event.value;
            synth?.pedalChange(event.controller, value, time);
            lune?.pedal(event.controller, value, time);
          }
        }
        for (const note of restore) backing?.noteOn(note.noteId, note.pitch, note.velocity, note.program, 0);
        for (; backingIndex < backingEnd; backingIndex++) {
          const event = backingEvents[backingIndex]!;
          const time = audioTime(event.timeSeconds);
          if (event.type === "press") backing?.noteOn(event.noteId, event.pitch, event.velocity, event.program, time);
          else backing?.noteOff(event.noteId, time);
        }
        const releaseAt = audioTime(releaseSongTime);
        if (options.autoTail && !released && releaseAt <= horizon) {
          // A MIDI can end with a held pedal or key. Release them at the
          // performance boundary so the measured tail contains only decay.
          const finalState = derivePerformanceStateAt(performancePlan, releaseSongTime);
          for (const voice of finalState.voices) {
            if (voice.keyState !== "down") continue;
            synth?.noteOff(voice.noteId, voice.pitch, releaseAt);
            lune?.noteOff(voice.noteId, voice.pitch, releaseAt);
          }
          for (const controller of [64, 66] as const) {
            synth?.pedalChange(controller, 0, releaseAt);
            lune?.pedal(controller, 0, releaseAt);
          }
          released = true;
        }
      };
      if (!notes.length && !needsBacking) {
        schedule();
        return null;
      }
      return (async () => {
        if (synth && notes.length) {
          await synth.prepareNotes(notes, cancelSignal);
          checkAbort(cancelSignal);
          if (!synth.areNotesPrepared(notes)) throw new Error("SoundFont samples for an upcoming note window were not prepared.");
        }
        if (needsBacking && backing?.prepareWindows && backingPlan) {
          const windows = [{
            startSeconds: Math.max(0, startTime + context.currentTime * speed),
            endSeconds: Math.max(0, startTime + horizon * speed + 1e-8),
          }];
          await backing.prepareWindows(backingPlan, windows, cancelSignal);
          checkAbort(cancelSignal);
          if (backing.isWindowsPrepared?.(backingPlan, windows) === false) {
            throw new Error("Backing samples for an upcoming note window were not prepared.");
          }
        }
        schedule();
      })();
    }

    const queueNextSuspend = (): Promise<void> | null => {
      const next = Math.min(
        pianoEvents[pianoIndex]?.timeSeconds ?? Infinity,
        backingEvents[backingIndex]?.timeSeconds ?? Infinity,
        options.autoTail && !released ? releaseSongTime : Infinity,
      );
      const suspendAt = Math.min(
        audioTime(next) - 0.01,
        context.currentTime + Math.min(OFFLINE_SF2_ABORT_CHECK_SECONDS, OFFLINE_SF2_PREFETCH_WINDOW_SONG_SECONDS / speed),
      );
      return suspendAt > context.currentTime && suspendAt < finalSuspendBoundary ? context.suspend(suspendAt) : null;
    };
    const initialPreparation = scheduleWindow(true);
    if (initialPreparation) await initialPreparation;
    let pendingSuspend = queueNextSuspend();
    if (!pendingSuspend && (pianoIndex < pianoEvents.length || backingIndex < backingEvents.length || (options.autoTail && !released))) {
      const remainingPreparation = scheduleWindow(false, true);
      if (remainingPreparation) await remainingPreparation;
    }
    rendering = context.startRendering();
    while (pendingSuspend) {
      await pendingSuspend;
      checkAbort(cancelSignal);
      const preparation = scheduleWindow(false);
      if (preparation) await preparation;
      pendingSuspend = queueNextSuspend();
      if (!pendingSuspend && (pianoIndex < pianoEvents.length || backingIndex < backingEvents.length || (options.autoTail && !released))) {
        const remainingPreparation = scheduleWindow(false, true);
        if (remainingPreparation) await remainingPreparation;
      }
      if (context.state === "suspended") await context.resume();
    }
    if (pianoIndex < pianoEvents.length || backingIndex < backingEvents.length) {
      throw new Error("Offline scheduling ended before every note was prepared.");
    }
    if (context.state === "suspended") await context.resume();
    return await rendering;
  } finally {
    try {
      pianoSource?.disconnect();
      synth?.dispose();
      lune?.dispose();
      backing?.dispose();
      mix?.dispose();
    } finally {
      // OfflineAudioContext cannot be closed. Settle a suspended render even
      // when a preparation failed or the user cancelled the export.
      if (rendering) {
        if (context.state === "suspended") await context.resume().catch(() => undefined);
        await rendering.catch(() => undefined);
      }
    }
  }
}

/**
 * Renders one bounded, unnormalized PCM window for blockAudio. The caller owns
 * global peak measurement and master gain so blocks never get independent
 * normalization. Windows should include a little history before their kept
 * range to preserve recorder stretch, instrument release, and reverb state.
 */
export async function renderOfflineAudioBlock(
  options: OfflineAudioRenderOptions,
): Promise<AudioBufferLike> {
  const sampleRate = options.sampleRate || AUDIO_RATE;
  checkAbort(options.cancelSignal);
  if (options.audioRecording) {
    return renderRecordingWithSignalsmith({
      recording: options.audioRecording,
      startTimeSeconds: options.startTime,
      offsetSeconds: options.audioOffset ?? 0,
      speed: options.speed,
      durationSeconds: options.durationSeconds,
      sampleRate,
      cancelSignal: options.cancelSignal,
    });
  }
  return renderMix(options, sampleRate);
}

/**
 * Synthesizes note events into an AudioBuffer using PerformancePlan events as primary source.
 */
export function synthesizeNotesToBuffer(
  document: SongDocument,
  performancePlan: PerformancePlan | null | undefined,
  startTime: number,
  speed: number,
  durationSeconds: number,
  sampleRate = AUDIO_RATE,
  volume = 0.8,
): AudioBufferLike {
  void document;
  const buffer = synthesizeRawNotes(performancePlan, startTime, speed, durationSeconds, sampleRate, startTime + durationSeconds * speed);
  normalizeAudioBuffer(buffer);
  applyMasterVolume(buffer, volume);
  return buffer;
}

function synthesizeRawNotes(
  performancePlan: PerformancePlan | null | undefined,
  startTime: number,
  speed: number,
  durationSeconds: number,
  sampleRate: number,
  exportedSongEnd: number,
): AudioBufferLike {
  const totalFrames = Math.max(1, Math.round(durationSeconds * sampleRate));
  const buffer = new MemoryAudioBuffer(2, totalFrames, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const notesToRender: SoundingNote[] = extractPerformanceNotes(
    performancePlan,
    exportedSongEnd,
  ).map((note) => ({
    pitch: note.pitch,
    velocity: note.softPedalAtPress ? Math.max(1, Math.round(note.velocity * 0.75)) : note.velocity,
    strikeAudioTime: (note.pressTimeSeconds - startTime) / speed,
    damperAudioTime: (note.releaseTimeSeconds - startTime) / speed,
  }));

  if (notesToRender.length === 0) {
    return buffer;
  }

  for (const note of notesToRender) {
    const strikeAudioTime = note.strikeAudioTime;
    const damperAudioTime = note.damperAudioTime;
    if (!Number.isFinite(strikeAudioTime) || !Number.isFinite(damperAudioTime)) {
      continue;
    }
    const noteDuration = Math.max(0, damperAudioTime - strikeAudioTime);

    if (strikeAudioTime >= durationSeconds || damperAudioTime <= 0) {
      continue;
    }

    const startSample = Math.max(0, Math.ceil(strikeAudioTime * sampleRate));
    const endSample = Math.min(totalFrames, Math.ceil((strikeAudioTime + noteDuration + 0.6) * sampleRate));
    if (endSample <= startSample) continue;

    const pitch = note.pitch;
    const freq = 440 * Math.pow(2, (pitch - 69) / 12);
    const vel = Math.max(1, Math.min(127, note.velocity)) / 127;
    const peakAmp = Math.pow(vel, 1.8) * 0.25;

    // Stereo panning based on pitch (A0 on left, C8 on right)
    const pan = Math.max(-0.8, Math.min(0.8, (pitch - 64) / 44));
    const leftGain = (1 - pan) * 0.5;
    const rightGain = (1 + pan) * 0.5;

    const decayTime = Math.max(0.05, Math.min(noteDuration * 1.5, 3.5));
    const decayRate = 3.0 / decayTime;

    for (let s = startSample; s < endSample; s++) {
      const t = s / sampleRate - strikeAudioTime;
      const attack = t < 0.005 ? t / 0.005 : 1.0;
      let damping = 1.0;
      if (t > noteDuration) {
        damping = Math.exp(-20.0 * (t - noteDuration));
      }
      const env = attack * Math.exp(-decayRate * t) * damping;

      const osc1 = Math.sin(2 * Math.PI * freq * t);
      const osc2 = 0.5 * Math.sin(2 * Math.PI * freq * 2 * t);
      const osc3 = 0.25 * Math.sin(2 * Math.PI * freq * 3 * t);
      const sample = (osc1 + osc2 + osc3) * env * peakAmp;

      left[s]! += sample * leftGain;
      right[s]! += sample * rightGain;
    }
  }

  return buffer;
}

/**
 * Main entry point for offline audio rendering.
 */
export function renderOfflineAudio(
  options: OfflineAudioRenderOptions & { createWav: false },
): Promise<OfflineAudioRenderResult>;
export function renderOfflineAudio(
  options: OfflineAudioRenderOptions & { createWav?: true },
): Promise<OfflineAudioRenderResultWithWav>;
export async function renderOfflineAudio(
  options: OfflineAudioRenderOptions,
): Promise<OfflineAudioRenderResult> {
  const sampleRate = options.sampleRate || AUDIO_RATE;
  let audioBuffer: AudioBufferLike;

  checkAbort(options.cancelSignal);
  options.onProgress?.(0.1);
  checkAbort(options.cancelSignal);

  if (options.audioRecording) {
    const rendered = await renderRecordingWithSignalsmith({
      recording: options.audioRecording,
      startTimeSeconds: options.startTime,
      offsetSeconds: options.audioOffset ?? 0,
      speed: options.speed,
      durationSeconds: options.durationSeconds,
      sampleRate,
      cancelSignal: options.cancelSignal,
    });
    audioBuffer = rendered;
    normalizeAudioBuffer(audioBuffer);
  } else {
    const releaseSeconds = options.autoTail ? Math.max(0, (mixEndSeconds(options) - options.startTime) / options.speed) : 0;
    audioBuffer = await renderMix(options.autoTail
      ? { ...options, durationSeconds: releaseSeconds + MAX_TAIL_SECONDS }
      : options, sampleRate);
    checkAbort(options.cancelSignal);
    normalizeAudioBuffer(audioBuffer);
    if (options.autoTail) audioBuffer = trimMixTail(audioBuffer, releaseSeconds);
  }
  checkAbort(options.cancelSignal);
  applyMasterVolume(audioBuffer, options.volume ?? 0.8);

  options.onProgress?.(0.8);
  checkAbort(options.cancelSignal);

  const wavBytes = options.createWav === false ? undefined : encodeAudioBufferToWav(audioBuffer);
  const wavBlob = wavBytes ? new Blob([wavBytes as Uint8Array<ArrayBuffer>], { type: "audio/wav" }) : undefined;

  options.onProgress?.(1.0);

  const result: OfflineAudioRenderResult = {
    audioBuffer,
  };
  if (wavBytes && wavBlob) {
    return { ...result, wavBytes, wavBlob };
  }
  return result;
}
