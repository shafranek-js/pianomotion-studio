import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioBufferLike } from "./wavEncoder";
import { spoolVideoAudio } from "./videoAudioSpool";

class TestAudioBuffer {
  private readonly channels: Float32Array[];

  constructor(options: { numberOfChannels: number; length: number; sampleRate: number }) {
    this.numberOfChannels = options.numberOfChannels;
    this.length = options.length;
    this.sampleRate = options.sampleRate;
    this.channels = Array.from({ length: options.numberOfChannels }, () => new Float32Array(options.length));
  }

  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

interface TestSpoolFile extends File {
  sliceCalls: Array<[number, number]>;
}

function makeOpfs(options: {
  failWriteAt?: number;
  afterWrite?: (writeCount: number) => void;
  failRead?: boolean;
} = {}) {
  const entries = new Map<string, Blob>();
  const removed: string[] = [];
  const writeLengths: number[] = [];
  const files: TestSpoolFile[] = [];
  let writeCount = 0;
  const directory = {
    getFileHandle: vi.fn(async (name: string) => ({
      createWritable: async () => ({
        write: async (data: BufferSource) => {
          writeCount += 1;
          if (options.failWriteAt === writeCount) throw new Error("write failed");
          const bytes = data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          writeLengths.push(bytes.byteLength);
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          pending.push(copy.buffer);
          options.afterWrite?.(writeCount);
        },
        close: async () => { entries.set(name, new Blob(pending)); },
        abort: async () => { pending.length = 0; },
      }),
      getFile: async () => {
        const blob = entries.get(name)!;
        const sliceCalls: Array<[number, number]> = [];
        const file = new Blob([blob]) as TestSpoolFile;
        file.sliceCalls = sliceCalls;
        files.push(file);
        if (options.failRead) {
          file.slice = () => {
            throw new Error("read failed");
          };
        } else {
          const originalSlice = file.slice.bind(file);
          file.slice = (start?: number, end?: number, contentType?: string) => {
            const from = start ?? 0;
            const to = end ?? file.size;
            sliceCalls.push([from, to]);
            return originalSlice(start, end, contentType);
          };
        }
        return file;
      },
    })),
    removeEntry: vi.fn(async (name: string) => {
      removed.push(name);
      entries.delete(name);
    }),
  };
  const pending: ArrayBuffer[] = [];
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => directory } });
  vi.stubGlobal("AudioBuffer", TestAudioBuffer);
  return { directory, entries, removed, writeLengths, files };
}

function makeBuffer(channels: number[][], sampleRate = 4): AudioBufferLike {
  const data = channels.map((channel) => Float32Array.from(channel));
  return {
    numberOfChannels: data.length,
    sampleRate,
    length: data[0]!.length,
    getChannelData: (channel) => data[channel]!,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("video audio spool", () => {
  it("writes bounded planar chunks and returns cached native stereo slices", async () => {
    const opfs = makeOpfs();
    const spool = await spoolVideoAudio(makeBuffer([
      [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
      [-0.1, -0.2, -0.3, -0.4, -0.5, -0.6],
    ]));

    expect(spool).not.toBeNull();
    expect(opfs.writeLengths).toEqual([8, 8, 8, 8, 8, 8]);
    const first = await spool!.read(0, 2);
    const crossing = await spool!.read(1, 3);
    expect(first.getChannelData(0)).toEqual(new Float32Array([0.1, 0.2]));
    expect(first.getChannelData(1)).toEqual(new Float32Array([-0.1, -0.2]));
    expect(crossing.getChannelData(0)).toEqual(new Float32Array([0.2, 0.3]));
    expect(crossing.getChannelData(1)).toEqual(new Float32Array([-0.2, -0.3]));
    expect(opfs.files[0]!.sliceCalls.length).toBe(2);

    await spool!.dispose();
    await spool!.dispose();
    expect(opfs.removed).toHaveLength(1);
  });

  it("duplicates mono input to stereo and zero pads reads beyond the final frame", async () => {
    makeOpfs();
    const spool = await spoolVideoAudio(makeBuffer([[0.25, 0.5, 0.75]]));
    expect(spool).not.toBeNull();

    const tail = await spool!.read(2, 4);
    expect(tail.getChannelData(0)).toEqual(new Float32Array([0.75, 0]));
    expect(tail.getChannelData(1)).toEqual(new Float32Array([0.75, 0]));
    const silence = await spool!.read(5, 7);
    expect(silence.getChannelData(0)).toEqual(new Float32Array(2));
    await spool!.dispose();
  });

  it("returns null and removes the partial file when writing fails", async () => {
    const opfs = makeOpfs({ failWriteAt: 2 });
    await expect(spoolVideoAudio(makeBuffer([[1, 2, 3], [4, 5, 6]]))).resolves.toBeNull();
    expect(opfs.removed).toHaveLength(1);
  });

  it("propagates cancellation and removes the partial file", async () => {
    const controller = new AbortController();
    const reason = new DOMException("Canceled", "AbortError");
    const opfs = makeOpfs({ afterWrite: (count) => { if (count === 1) controller.abort(reason); } });
    await expect(spoolVideoAudio(makeBuffer([[1, 2, 3], [4, 5, 6]]), controller.signal)).rejects.toBe(reason);
    expect(opfs.removed).toHaveLength(1);
  });

  it("cleans up after a read failure", async () => {
    const opfs = makeOpfs({ failRead: true });
    const spool = await spoolVideoAudio(makeBuffer([[1, 2], [3, 4]]));
    expect(spool).not.toBeNull();
    await expect(spool!.read(0, 1)).rejects.toThrow("read failed");
    expect(opfs.removed).toHaveLength(1);
  });

  it("falls back when OPFS is unavailable and rejects oversized read ranges", async () => {
    vi.stubGlobal("navigator", {});
    await expect(spoolVideoAudio(makeBuffer([[1, 2], [3, 4]]))).resolves.toBeNull();

    makeOpfs();
    const spool = await spoolVideoAudio(makeBuffer([[1, 2, 3], [4, 5, 6]]));
    await expect(spool!.read(0, 3)).rejects.toThrow(/half-second/);
    await spool!.dispose();
  });
});
