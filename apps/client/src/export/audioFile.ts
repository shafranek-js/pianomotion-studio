import type { AudioBufferLike, PcmBitDepth } from "./wavEncoder";
import { createPcmWavHeader, encodePcmFrames } from "./wavEncoder";

export interface AudioFileSource {
  length: number;
  sampleRate: number;
  numberOfChannels: number;
  read(start: number, end: number): Promise<AudioBuffer>;
}

export type AudioFileFormat = "wav" | "flac";
export type AudioFileWrite = (chunk: Uint8Array) => Promise<void>;

const MAX_READ_SECONDS = 0.5;

/** Stream PCM WAV or FLAC to a caller-owned sink using at most half a second of source audio per read. */
export async function writeAudioFile(
  audio: AudioFileSource,
  format: AudioFileFormat,
  bits: PcmBitDepth,
  write: AudioFileWrite,
  signal: AbortSignal,
  progress: (fraction: number) => void,
): Promise<void> {
  validateAudioFile(audio, format, bits);
  throwIfAborted(signal);
  progress(0);

  if (format === "wav") {
    await writePcmWav(audio, bits, write, signal, progress);
    return;
  }
  await writeFlac(audio, write, signal, progress);
}

function validateAudioFile(audio: AudioFileSource, format: AudioFileFormat, bits: PcmBitDepth): void {
  if (!Number.isSafeInteger(audio.length) || audio.length < 0) throw new RangeError("Audio frame count must be a non-negative integer.");
  if (audio.sampleRate !== 44_100 && audio.sampleRate !== 48_000) throw new RangeError("Audio export supports 44100 Hz or 48000 Hz.");
  if (!Number.isInteger(audio.numberOfChannels) || audio.numberOfChannels < 1 || audio.numberOfChannels > 8) {
    throw new RangeError("Audio export supports between one and eight channels.");
  }
  if (format !== "wav" && format !== "flac") throw new TypeError("Unsupported audio format.");
  if (bits !== 16 && bits !== 24) throw new RangeError("PCM output must be 16-bit or 24-bit.");
  if (format === "flac" && bits !== 24) throw new RangeError("FLAC export is 24-bit.");
  if (typeof audio.read !== "function") throw new TypeError("Audio source must provide a read method.");
}

async function writePcmWav(
  audio: AudioFileSource,
  bits: PcmBitDepth,
  write: AudioFileWrite,
  signal: AbortSignal,
  progress: (fraction: number) => void,
): Promise<void> {
  await write(createPcmWavHeader(audio.sampleRate, audio.numberOfChannels, bits, audio.length));
  const blockFrames = Math.max(1, Math.floor(audio.sampleRate * MAX_READ_SECONDS));
  for (let start = 0; start < audio.length; start += blockFrames) {
    throwIfAborted(signal);
    const end = Math.min(audio.length, start + blockFrames);
    const buffer = await readAudioBlock(audio, start, end, signal);
    await write(encodePcmFrames(buffer, 0, end - start, bits));
    throwIfAborted(signal);
    progress(end / Math.max(1, audio.length));
  }
  progress(1);
}

async function writeFlac(
  audio: AudioFileSource,
  write: AudioFileWrite,
  signal: AbortSignal,
  progress: (fraction: number) => void,
): Promise<void> {
  const worker = new Worker(new URL("./flacEncoderWorker.ts", import.meta.url), { type: "module" });
  let pendingReject: ((reason: unknown) => void) | undefined;
  const onAbort = () => pendingReject?.(abortError(signal));
  signal.addEventListener("abort", onAbort, { once: true });

  const send = (message: Record<string, unknown>, transfer: Transferable[] = []): Promise<void> => {
    throwIfAborted(signal);
    return new Promise<void>((resolve, reject) => {
      pendingReject = reject;
      let writeChain = Promise.resolve();
      worker.onmessage = event => {
        const data = event.data as { type?: string; error?: string; bytes?: Uint8Array };
        if (data.type === "chunk" && data.bytes) {
          const bytes = new Uint8Array(data.bytes);
          writeChain = writeChain.then(async () => {
            throwIfAborted(signal);
            await write(bytes);
          });
          return;
        }
        if (data.type === "error") {
          reject(new Error(data.error ?? "FLAC encoding failed."));
          return;
        }
        if (data.type === "done") void writeChain.then(resolve, reject);
        else reject(new Error("The FLAC worker returned an unexpected response."));
      };
      worker.onerror = event => reject(new Error(event.message || "Unable to start the FLAC encoder."));
      worker.onmessageerror = () => reject(new Error("The FLAC worker returned an unreadable response."));
      worker.postMessage(message, transfer);
      pendingReject = reject;
      void writeChain.catch(reject);
    }).finally(() => {
      pendingReject = undefined;
    });
  };

  try {
    await send({ type: "init", sampleRate: audio.sampleRate, channels: audio.numberOfChannels, frames: audio.length });
    const blockFrames = Math.max(1, Math.floor(audio.sampleRate * MAX_READ_SECONDS));
    for (let start = 0; start < audio.length; start += blockFrames) {
      throwIfAborted(signal);
      const end = Math.min(audio.length, start + blockFrames);
      const buffer = await readAudioBlock(audio, start, end, signal);
      const samples = interleavePcm24(buffer, end - start);
      await send({ type: "write", samples, frames: end - start }, [samples.buffer]);
      throwIfAborted(signal);
      progress(end / Math.max(1, audio.length));
    }
    await send({ type: "finish" });
    throwIfAborted(signal);
    progress(1);
  } finally {
    signal.removeEventListener("abort", onAbort);
    worker.terminate();
  }
}

async function readAudioBlock(audio: AudioFileSource, start: number, end: number, signal: AbortSignal): Promise<AudioBuffer> {
  throwIfAborted(signal);
  const buffer = await audio.read(start, end);
  throwIfAborted(signal);
  if (buffer.length !== end - start || buffer.sampleRate !== audio.sampleRate || buffer.numberOfChannels !== audio.numberOfChannels) {
    throw new RangeError("Audio source returned a block with unexpected dimensions.");
  }
  return buffer;
}

function interleavePcm24(buffer: AudioBufferLike, frames: number): Int32Array {
  const samples = new Int32Array(frames * buffer.numberOfChannels);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const raw = channels[channel]?.[frame] ?? 0;
      const value = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
      samples[frame * buffer.numberOfChannels + channel] = value < 0 ? Math.round(value * 8_388_608) : Math.round(value * 8_388_607);
    }
  }
  return samples;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError(signal);
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}
