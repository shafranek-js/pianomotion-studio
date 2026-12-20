import type { AudioBufferLike } from "./wavEncoder";

const SPOOL_SECONDS = 0.5;
const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;
const CACHE_BLOCKS = 2;
let spoolSequence = 0;

export interface SpooledVideoAudio {
  /** Reads a frame range. The requested range must be no longer than 0.5 seconds. */
  read(start: number, end: number): Promise<AudioBuffer>;
  dispose(): Promise<void>;
}

export interface VideoAudioSpoolWriter {
  /** Appends the next contiguous block, which may contain at most 0.5 seconds. */
  write(start: number, buffer: AudioBufferLike): Promise<void>;
  /** Closes the OPFS file and returns a bounded reader. */
  finish(): Promise<SpooledVideoAudio>;
  /** Aborts and removes a partial file, or disposes the finished reader. */
  dispose(): Promise<void>;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }
}

function makeSpoolName(): string {
  const randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  const unique = randomUUID
    ? randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}-${spoolSequence++}`;
  return `video-audio-${unique}.f32`;
}

function makeAudioBuffer(sampleRate: number, length: number): AudioBuffer {
  if (typeof AudioBuffer === "undefined") {
    throw new Error("Video audio spooling requires Web Audio AudioBuffer support.");
  }
  return new AudioBuffer({ numberOfChannels: 2, length, sampleRate });
}

function createSpoolReader(
  spoolFile: Blob,
  spoolDirectory: FileSystemDirectoryHandle,
  spoolFilename: string,
  audioLength: number,
  sampleRate: number,
  framesPerBlock: number,
  signal?: AbortSignal,
): SpooledVideoAudio {
  let disposed = false;
  let disposePromise: Promise<void> | null = null;
  const cache = new Map<number, Promise<Float32Array>>();
  let queuedReads = Promise.resolve();

  const dispose = (): Promise<void> => {
    if (!disposePromise) {
      disposed = true;
      cache.clear();
      disposePromise = spoolDirectory.removeEntry(spoolFilename).catch((error: unknown) => {
        // A missing file is already cleaned up; other failures remain visible to the caller.
        if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      });
    }
    return disposePromise;
  };

  const loadBlock = async (blockIndex: number): Promise<Float32Array> => {
    const existing = cache.get(blockIndex);
    if (existing) {
      cache.delete(blockIndex);
      cache.set(blockIndex, existing);
      return existing;
    }

    const blockStart = blockIndex * framesPerBlock;
    const blockFrames = Math.min(framesPerBlock, audioLength - blockStart);
    const byteStart = blockStart * 2 * FLOAT_BYTES;
    const byteLength = blockFrames * 2 * FLOAT_BYTES;
    const pending = spoolFile.slice(byteStart, byteStart + byteLength).arrayBuffer().then((bytes) => {
      if (bytes.byteLength !== byteLength) throw new Error("Video audio spool file was truncated.");
      return new Float32Array(bytes);
    });
    cache.set(blockIndex, pending);
    while (cache.size > CACHE_BLOCKS) cache.delete(cache.keys().next().value as number);
    return pending;
  };

  const read = (start: number, end: number): Promise<AudioBuffer> => {
    const run = queuedReads.then(async () => {
      try {
        throwIfAborted(signal);
        if (disposed) throw new Error("Video audio spool has been disposed.");
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
          throw new RangeError("Video audio reads require a non-empty frame range.");
        }
        if (end - start > framesPerBlock) {
          throw new RangeError("Video audio reads are limited to half-second slices.");
        }

        const output = makeAudioBuffer(sampleRate, end - start);
        const outputLeft = output.getChannelData(0);
        const outputRight = output.getChannelData(1);
        let frame = start;
        while (frame < end && frame < audioLength) {
          throwIfAborted(signal);
          const blockIndex = Math.floor(frame / framesPerBlock);
          const blockStart = blockIndex * framesPerBlock;
          const blockFrames = Math.min(framesPerBlock, audioLength - blockStart);
          const block = await loadBlock(blockIndex);
          const localStart = frame - blockStart;
          const copyFrames = Math.min(end - frame, audioLength - frame, blockFrames - localStart);
          outputLeft.set(block.subarray(localStart, localStart + copyFrames), frame - start);
          outputRight.set(
            block.subarray(blockFrames + localStart, blockFrames + localStart + copyFrames),
            frame - start,
          );
          frame += copyFrames;
        }
        throwIfAborted(signal);
        return output;
      } catch (error) {
        await dispose().catch(() => undefined);
        throw error;
      }
    });
    queuedReads = run.then(() => undefined, () => undefined);
    return run;
  };

  return { read, dispose };
}

/** Opens a sequential OPFS writer for block rendering. Returns null when OPFS
 * is unavailable; callers can then rerender windows on demand in a second pass.
 */
export async function createVideoAudioSpoolWriter(
  audioLength: number,
  sampleRate: number,
  numberOfChannels: number,
  signal?: AbortSignal,
): Promise<VideoAudioSpoolWriter | null> {
  throwIfAborted(signal);
  if (!Number.isSafeInteger(audioLength) || audioLength <= 0) {
    throw new RangeError("Video audio must contain at least one frame.");
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError("Video audio must have a valid sample rate.");
  }
  if (!Number.isSafeInteger(numberOfChannels) || numberOfChannels < 1) {
    throw new RangeError("Video audio must contain at least one channel.");
  }
  const framesPerBlock = Math.max(1, Math.round(sampleRate * SPOOL_SECONDS));
  const storage = globalThis.navigator?.storage as StorageManager | undefined;
  if (!storage || typeof storage.getDirectory !== "function") return null;
  if (typeof storage.estimate === "function") {
    try {
      const { quota, usage } = await storage.estimate();
      // The spool is always planar stereo Float32, even with a mono source.
      if (quota !== undefined && usage !== undefined && quota - usage < audioLength * 2 * FLOAT_BYTES) {
        return null;
      }
    } catch {
      // The estimate is advisory. A failed write still triggers the two-pass path.
    }
    throwIfAborted(signal);
  }

  let directory: FileSystemDirectoryHandle | null = null;
  let filename: string | null = null;
  let writer: FileSystemWritableFileStream | null = null;
  let finishedReader: SpooledVideoAudio | null = null;
  let writtenFrames = 0;
  let disposed = false;
  let disposePromise: Promise<void> | null = null;
  try {
    directory = await storage.getDirectory();
    filename = makeSpoolName();
    const handle = await directory.getFileHandle(filename, { create: true });
    writer = await handle.createWritable();
  } catch (error) {
    if (writer) await writer.abort(error).catch(() => undefined);
    if (directory && filename) await directory.removeEntry(filename).catch(() => undefined);
    if (signal?.aborted) throw signal.reason ?? error;
    return null;
  }

  const dispose = (): Promise<void> => {
    if (!disposePromise) {
      disposed = true;
      disposePromise = (async () => {
        if (finishedReader) {
          await finishedReader.dispose();
          return;
        }
        const activeWriter = writer;
        writer = null;
        if (activeWriter) await activeWriter.abort(new DOMException("Video audio spool abandoned", "AbortError")).catch(() => undefined);
        if (directory && filename) await directory.removeEntry(filename).catch((error: unknown) => {
          if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
        });
      })();
    }
    return disposePromise;
  };

  return {
    async write(start, buffer) {
      throwIfAborted(signal);
      if (disposed || !writer) throw new Error("Video audio spool writer has been closed.");
      if (!Number.isSafeInteger(start) || start !== writtenFrames || start < 0 || start >= audioLength) {
        throw new RangeError("Video audio spool blocks must be appended contiguously.");
      }
      const expectedFrames = Math.min(framesPerBlock, audioLength - start);
      if (buffer.length !== expectedFrames || buffer.sampleRate !== sampleRate || buffer.numberOfChannels < 1) {
        throw new RangeError("Video audio spool block metadata does not match the output.");
      }
      const left = buffer.getChannelData(0);
      const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      if (left.length < expectedFrames || right.length < expectedFrames) {
        throw new RangeError("Video audio channel data is shorter than its frame length.");
      }
      try {
        const leftCopy = new Float32Array(expectedFrames);
        leftCopy.set(left.subarray(0, expectedFrames));
        await writer.write(leftCopy.buffer);
        throwIfAborted(signal);
        const rightCopy = new Float32Array(expectedFrames);
        rightCopy.set(right.subarray(0, expectedFrames));
        await writer.write(rightCopy.buffer);
        writtenFrames += expectedFrames;
      } catch (error) {
        await dispose().catch(() => undefined);
        throw error;
      }
    },
    async finish() {
      throwIfAborted(signal);
      if (disposed || !writer) throw new Error("Video audio spool writer has been closed.");
      if (writtenFrames !== audioLength) throw new Error("Video audio spool ended before every frame was written.");
      const activeWriter = writer;
      writer = null;
      try {
        await activeWriter.close();
        const handle = await directory!.getFileHandle(filename!, { create: false });
        const file = await handle.getFile();
        throwIfAborted(signal);
        finishedReader = createSpoolReader(file, directory!, filename!, audioLength, sampleRate, framesPerBlock, signal);
        return finishedReader;
      } catch (error) {
        await dispose().catch(() => undefined);
        throw error;
      }
    },
    dispose,
  };
}

/**
 * Copies normalized audio into a unique OPFS file in half-second planar chunks.
 * OPFS failures during preparation return null so the caller can keep using RAM.
 */
export async function spoolVideoAudio(
  buffer: AudioBufferLike,
  signal?: AbortSignal,
): Promise<SpooledVideoAudio | null> {
  throwIfAborted(signal);
  if (!Number.isSafeInteger(buffer.length) || buffer.length <= 0) {
    throw new RangeError("Video audio must contain at least one frame.");
  }
  if (!Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0) {
    throw new RangeError("Video audio must have a valid sample rate.");
  }
  if (!Number.isSafeInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1) {
    throw new RangeError("Video audio must contain at least one channel.");
  }

  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  if (left.length < buffer.length || right.length < buffer.length) {
    throw new RangeError("Video audio channel data is shorter than its frame length.");
  }

  const framesPerBlock = Math.max(1, Math.round(buffer.sampleRate * SPOOL_SECONDS));
  const spoolWriter = await createVideoAudioSpoolWriter(buffer.length, buffer.sampleRate, buffer.numberOfChannels, signal);
  if (!spoolWriter) return null;
  try {
    for (let start = 0; start < buffer.length; start += framesPerBlock) {
      throwIfAborted(signal);
      const end = Math.min(buffer.length, start + framesPerBlock);
      const chunkLength = end - start;
      await spoolWriter.write(start, {
        numberOfChannels: buffer.numberOfChannels,
        sampleRate: buffer.sampleRate,
        length: chunkLength,
        getChannelData: (channel) => (channel === 0 ? left : right).subarray(start, end),
      });
    }
    throwIfAborted(signal);
    return await spoolWriter.finish();
  } catch (error) {
    await spoolWriter.dispose().catch(() => undefined);
    if (signal?.aborted) throw signal.reason ?? error;
    return null;
  }
}
