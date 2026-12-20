import { VIDEO_TAIL_S } from "./videoDimensions";
import {
  AUDIO_RATE,
  MemoryAudioBuffer,
  NORMALIZE_GAIN_MAX,
  NORMALIZE_PEAK,
  renderOfflineAudioBlock,
  type OfflineAudioRenderOptions,
} from "./offlineAudioRenderer";
import { MAX_TAIL_SECONDS, mixEndSeconds } from "./audioTail";
import {
  createVideoAudioSpoolWriter,
  type SpooledVideoAudio,
  type VideoAudioSpoolWriter,
} from "./videoAudioSpool";
import type { AudioBufferLike } from "./wavEncoder";

const READ_SECONDS = 0.5;
const RENDER_SECONDS = 60;
const HISTORY_SECONDS = 2;
const HALL_HISTORY_SECONDS = 10;
const TAIL_THRESHOLD = Math.fround(10 ** (-60 / 20));
const TAIL_SILENCE_SECONDS = 0.3;
const CAP_FADE_SECONDS = 0.1;

export interface PreparedBlockAudio {
  length: number;
  sampleRate: number;
  numberOfChannels: number;
  /** Reads up to half a second. Ranges beyond the end are zero padded. */
  read(start: number, end: number): Promise<AudioBuffer>;
  dispose(): Promise<void>;
}

interface PassMeasurements {
  peak: number;
  tailStartFrame: number;
  tailLeft: Float32Array;
  tailRight: Float32Array;
}

function abort(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Offline audio rendering aborted", "AbortError");
}

function newAudioBuffer(sampleRate: number, length: number): AudioBuffer {
  if (typeof AudioBuffer !== "undefined") {
    try {
      return new AudioBuffer({ numberOfChannels: 2, length, sampleRate });
    } catch {
      // Vitest and older embedded Web Audio implementations use the fallback below.
    }
  }
  return new MemoryAudioBuffer(2, length, sampleRate) as unknown as AudioBuffer;
}

function maxSample(buffer: AudioBufferLike): number {
  let peak = 0;
  for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel++) {
    const data = buffer.getChannelData(channel);
    for (let frame = 0; frame < buffer.length; frame++) {
      const sample = data[frame]!;
      if (Number.isFinite(sample)) peak = Math.max(peak, Math.abs(sample));
    }
  }
  return peak;
}

function cleanSample(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function getNormalizationGain(peak: number | null | undefined, measuredPeak: number): number {
  if (peak === null) return 1;
  const targetPeak = peak === undefined ? NORMALIZE_PEAK : Math.max(0, peak);
  if (measuredPeak <= 1e-6) return 1;
  return Math.min(NORMALIZE_GAIN_MAX, targetPeak / measuredPeak);
}

function makeTailLength(
  renderLength: number,
  sampleRate: number,
  releaseFrame: number,
  tailStartFrame: number,
  tailChannels: readonly [Float32Array, Float32Array],
  normalizationGain: number,
): { length: number; capFade: boolean } {
  const minimum = Math.min(renderLength, releaseFrame + Math.ceil(VIDEO_TAIL_S * sampleRate));
  const silenceFrames = Math.ceil(TAIL_SILENCE_SECONDS * sampleRate);
  let required = minimum;
  for (const channel of tailChannels) {
    for (let frame = renderLength - 1; frame >= required - silenceFrames; frame--) {
      const sample = channel[frame - tailStartFrame]! * normalizationGain;
      if (Math.abs(sample) > TAIL_THRESHOLD) {
        required = frame + 1 + silenceFrames;
        break;
      }
    }
  }
  return required >= renderLength
    ? { length: renderLength, capFade: true }
    : { length: required, capFade: false };
}

function asSpoolBlock(buffer: AudioBufferLike, start: number, end: number): AudioBufferLike {
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  return {
    numberOfChannels: 2,
    sampleRate: buffer.sampleRate,
    length: end - start,
    getChannelData: (channel) => (channel === 0 ? left : right).subarray(start, end),
  };
}

/**
 * Prepares long offline audio in 60 second render windows with history and
 * exposes bounded half-second reads. OPFS stores the first rendered pass when
 * available. Without OPFS, one pass measures the global peak and read() lazily
 * rerenders requested windows with a one-window cache.
 */
export async function prepareBlockAudio(
  options: OfflineAudioRenderOptions,
  peak?: number | null,
): Promise<PreparedBlockAudio> {
  if (!Number.isFinite(options.speed) || options.speed <= 0) throw new RangeError("Playback speed must be positive.");
  if (peak !== undefined && peak !== null && (!Number.isFinite(peak) || peak < 0)) {
    throw new RangeError("The target audio peak must be a non-negative finite value or null.");
  }
  const sampleRate = options.sampleRate || AUDIO_RATE;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError("Audio sample rate must be positive.");

  const releaseSeconds = options.autoTail
    ? Math.max(0, (mixEndSeconds(options) - options.startTime) / options.speed)
    : 0;
  const renderSeconds = options.autoTail ? releaseSeconds + MAX_TAIL_SECONDS : options.durationSeconds;
  if (!Number.isFinite(renderSeconds) || renderSeconds < 0) throw new RangeError("Audio duration must be finite and non-negative.");
  const renderLength = Math.max(1, Math.round(renderSeconds * sampleRate));
  if (!Number.isSafeInteger(renderLength)) throw new RangeError("Audio duration is too long to address safely.");
  const readFrames = Math.max(1, Math.round(READ_SECONDS * sampleRate));
  const renderFrames = Math.max(readFrames, Math.round(RENDER_SECONDS * sampleRate));
  const historyFrames = Math.max(0, Math.round((options.hall?.hallEnabled ? HALL_HISTORY_SECONDS : HISTORY_SECONDS) * sampleRate));
  const releaseFrame = Math.max(0, Math.round(releaseSeconds * sampleRate));
  const tailMinimum = Math.min(renderLength, releaseFrame + Math.ceil(VIDEO_TAIL_S * sampleRate));
  const tailStartFrame = options.autoTail
    ? Math.max(0, tailMinimum - Math.ceil(TAIL_SILENCE_SECONDS * sampleRate))
    : renderLength;
  const tailFrames = renderLength - tailStartFrame;

  let disposed = false;
  let disposePromise: Promise<void> | null = null;
  let queuedReads = Promise.resolve();
  let rawSpool: SpooledVideoAudio | null = null;
  let cachedRenderIndex = -1;
  let cachedRender: Promise<AudioBufferLike> | null = null;
  let singleWindowCache: AudioBufferLike | null = null;
  let capFade = false;
  let outputLength = renderLength;
  const signal = options.cancelSignal;

  // Independent stretch processors may choose different waveform phases.
  // Blend their overlapping output without moving the recording timeline.
  const blendFrames = options.audioRecording ? Math.round(0.04 * sampleRate) : 0;
  const joins = new Map<number, Float32Array[]>();
  const renderWindow = async (start: number, end: number): Promise<AudioBufferLike> => {
    abort(signal);
    const windowStart = Math.max(0, start - historyFrames);
    const extra = Math.min(blendFrames, renderLength - end);
    const windowFrames = end - windowStart + extra;
    const rendered = await renderOfflineAudioBlock({
      ...options,
      startTime: options.startTime + (windowStart / sampleRate) * options.speed,
      durationSeconds: windowFrames / sampleRate,
      volume: 1,
      createWav: false,
      onProgress: undefined,
    });
    abort(signal);
    const cropStart = start - windowStart;
    const length = end - start;
    const previous = joins.get(start);
    if (previous) {
      for (let ch = 0; ch < 2; ch++) {
        const samples = rendered.getChannelData(ch);
        const overlap = previous[ch]!;
        for (let i = 0; i < overlap.length; i++) {
          const weight = (1 - Math.cos(Math.PI * i / blendFrames)) / 2;
          samples[cropStart + i] = overlap[i]! * (1 - weight) + samples[cropStart + i]! * weight;
        }
      }
    }
    if (extra && !joins.has(end)) {
      joins.set(end, [0, 1].map(ch => rendered.getChannelData(ch).slice(windowFrames - extra)));
    }
    return {
      numberOfChannels: 2,
      sampleRate,
      length,
      getChannelData: (channel) => rendered.getChannelData(channel % rendered.numberOfChannels).subarray(cropStart, cropStart + length),
    };
  };

  const measure = async (writer?: VideoAudioSpoolWriter): Promise<PassMeasurements> => {
    const tailLeft = new Float32Array(tailFrames);
    const tailRight = new Float32Array(tailFrames);
    let measuredPeak = 0;
    const count = Math.ceil(renderLength / renderFrames);
    for (let index = 0; index < count; index++) {
      abort(signal);
      const start = index * renderFrames;
      const end = Math.min(renderLength, start + renderFrames);
      const block = await renderWindow(start, end);
      if (!writer && count === 1) singleWindowCache = block;
      measuredPeak = Math.max(measuredPeak, maxSample(block));
      if (options.autoTail) {
        const copyStart = Math.max(start, tailStartFrame);
        const copyEnd = Math.min(end, renderLength);
        if (copyEnd > copyStart) {
          const blockOffset = copyStart - start;
          const tailOffset = copyStart - tailStartFrame;
          const frames = copyEnd - copyStart;
          for (let channel = 0; channel < 2; channel++) {
            const source = block.getChannelData(channel);
            const target = channel === 0 ? tailLeft : tailRight;
            for (let frame = 0; frame < frames; frame++) target[tailOffset + frame] = cleanSample(source[blockOffset + frame]!);
          }
        }
      }
      if (writer) {
        for (let writeStart = 0; writeStart < block.length; writeStart += readFrames) {
          const writeEnd = Math.min(block.length, writeStart + readFrames);
          await writer.write(start + writeStart, asSpoolBlock(block, writeStart, writeEnd));
        }
      }
      options.onProgress?.(0.05 + 0.85 * ((index + 1) / count));
    }
    return { peak: measuredPeak, tailStartFrame, tailLeft, tailRight };
  };

  abort(signal);
  let measurements: PassMeasurements;
  try {
    const writer = await createVideoAudioSpoolWriter(renderLength, sampleRate, 2, signal);
    if (writer) {
      try {
        measurements = await measure(writer);
        rawSpool = await writer.finish();
      } catch (error) {
        await writer.dispose().catch(() => undefined);
        if (signal?.aborted) throw signal.reason ?? error;
        // Quota and filesystem errors fall back to a second rendering pass.
        measurements = await measure();
      }
    } else {
      measurements = await measure();
    }
  } catch (error) {
    await (rawSpool as SpooledVideoAudio | null)?.dispose().catch(() => undefined);
    throw error;
  }

  const normalizationGain = getNormalizationGain(peak, measurements.peak);
  const requestedVolume = options.volume ?? 0.8;
  const masterVolume = Number.isFinite(requestedVolume) ? Math.max(0, requestedVolume) : 0;
  const outputGain = normalizationGain * masterVolume;
  if (options.autoTail) {
    const trim = makeTailLength(renderLength, sampleRate, releaseFrame, measurements.tailStartFrame,
      [measurements.tailLeft, measurements.tailRight], normalizationGain);
    outputLength = trim.length;
    capFade = trim.capFade;
  }
  options.onProgress?.(0.95);

  const getRender = (index: number): Promise<AudioBufferLike> => {
    if (cachedRender && cachedRenderIndex === index) return cachedRender;
    const start = index * renderFrames;
    const end = Math.min(renderLength, start + renderFrames);
    const pending = renderWindow(start, end);
    cachedRenderIndex = index;
    cachedRender = pending;
    return pending;
  };

  const dispose = (): Promise<void> => {
    if (!disposePromise) {
      disposed = true;
      disposePromise = (async () => {
        await queuedReads;
        cachedRender = null;
        joins.clear();
        singleWindowCache = null;
        await rawSpool?.dispose();
        rawSpool = null;
      })();
    }
    return disposePromise;
  };

  const read = (start: number, end: number): Promise<AudioBuffer> => {
    const run = queuedReads.then(async () => {
      abort(signal);
      if (disposed) throw new Error("Block audio has been disposed.");
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
        throw new RangeError("Audio reads require a non-empty frame range.");
      }
      if (end - start > readFrames) throw new RangeError("Audio reads are limited to half-second slices.");
      const output = newAudioBuffer(sampleRate, end - start);
      let frame = start;
      while (frame < end && frame < outputLength) {
        abort(signal);
        const renderIndex = Math.floor(frame / renderFrames);
        const windowStart = renderIndex * renderFrames;
        const renderEnd = Math.min(renderLength, windowStart + renderFrames);
        const segmentEnd = Math.min(end, outputLength, renderEnd);
        let raw: AudioBufferLike;
        let rawStart: number;
        if (rawSpool) {
          raw = await rawSpool.read(frame, segmentEnd);
          rawStart = frame;
        } else {
          raw = singleWindowCache && renderIndex === 0 ? singleWindowCache : await getRender(renderIndex);
          rawStart = windowStart;
        }
        const destinationStart = frame - start;
        for (let channel = 0; channel < 2; channel++) {
          const target = output.getChannelData(channel);
          const source = raw.getChannelData(channel % raw.numberOfChannels);
          const sourceStart = frame - rawStart;
          const count = Math.min(segmentEnd - frame, source.length - sourceStart);
          for (let offset = 0; offset < count; offset++) {
            const absolute = frame + offset;
            let sample = cleanSample(source[sourceStart + offset]!) * outputGain;
            if (capFade && absolute >= outputLength - Math.ceil(CAP_FADE_SECONDS * sampleRate)) {
              const fadeIndex = outputLength - 1 - absolute;
              const fadeFrames = Math.min(outputLength, Math.ceil(CAP_FADE_SECONDS * sampleRate));
              sample *= Math.max(0, Math.min(1, fadeIndex / Math.max(1, fadeFrames - 1)));
            }
            target[destinationStart + offset] = sample;
          }
        }
        frame = segmentEnd;
      }
      abort(signal);
      return output;
    });
    queuedReads = run.then(() => undefined, () => undefined);
    return run;
  };

  return {
    get length() { return outputLength; },
    sampleRate,
    numberOfChannels: 2,
    read,
    dispose,
  };
}
