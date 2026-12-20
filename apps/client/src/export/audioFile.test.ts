import { afterEach, describe, expect, it, vi } from "vitest";
import { writeAudioFile, type AudioFileSource } from "./audioFile";

function makeBuffer(sampleRate: number, channels: number, length: number): AudioBuffer {
  const data = Array.from({ length: channels }, (_, channel) => Float32Array.from({ length }, (_, frame) => {
    if (frame === 0) return channel === 0 ? -1 : 1;
    return (frame + channel) / (length * 2);
  }));
  return {
    length,
    sampleRate,
    numberOfChannels: channels,
    getChannelData: (channel: number) => data[channel]!,
  } as AudioBuffer;
}

function source(sampleRate: number, channels: number, length: number, onRead?: (start: number, end: number) => void): AudioFileSource {
  return {
    sampleRate,
    numberOfChannels: channels,
    length,
    async read(start, end) {
      onRead?.(start, end);
      return makeBuffer(sampleRate, channels, end - start);
    },
  };
}

describe("writeAudioFile", () => {
  it.each([16, 24] as const)("streams %s-bit WAV in reads no larger than half a second at 44100 Hz", async bits => {
    const calls: Array<[number, number]> = [];
    const output: Uint8Array[] = [];
    const progress: number[] = [];
    const total = 22_053;
    await writeAudioFile(
      source(44_100, 2, total, (start, end) => calls.push([start, end])),
      "wav",
      bits,
      async chunk => { output.push(chunk); },
      new AbortController().signal,
      fraction => progress.push(fraction),
    );

    expect(calls.map(([start, end]) => end - start)).toEqual([22_050, 3]);
    expect(output[0]?.byteLength).toBe(44);
    const header = new DataView(output[0]!.buffer, output[0]!.byteOffset, output[0]!.byteLength);
    expect(new TextDecoder().decode(output[0]!.subarray(0, 4))).toBe("RIFF");
    expect(header.getUint32(24, true)).toBe(44_100);
    expect(header.getUint16(34, true)).toBe(bits);
    expect(header.getUint32(40, true)).toBe(total * 2 * (bits / 8));
    expect(output[1]?.byteLength).toBe(22_050 * 2 * (bits / 8));
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((value, index) => index === 0 || value >= progress[index - 1]!)).toBe(true);
  });

  it.each([16, 24] as const)("supports 48000 Hz %s-bit WAV", async bits => {
    const output: Uint8Array[] = [];
    await writeAudioFile(source(48_000, 2, 1), "wav", bits, async chunk => { output.push(chunk); }, new AbortController().signal, () => {});
    expect(new DataView(output[0]!.buffer).getUint32(24, true)).toBe(48_000);
    expect(new DataView(output[0]!.buffer).getUint16(34, true)).toBe(bits);
    expect(Array.from(output[1]!)).toEqual(bits === 16 ? [0, 128, 255, 127] : [0, 0, 128, 255, 255, 127]);
  });

  it("rejects FLAC unless the bit depth is 24", async () => {
    await expect(writeAudioFile(source(48_000, 2, 0), "flac", 16, async () => {}, new AbortController().signal, () => {}))
      .rejects.toThrow("FLAC export is 24-bit.");
  });

  it("stops after the source read observes cancellation", async () => {
    const controller = new AbortController();
    const cancelled = source(44_100, 2, 2, () => controller.abort());
    const write = vi.fn(async () => {});
    await expect(writeAudioFile(cancelled, "wav", 16, write, controller.signal, () => {}))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(write).toHaveBeenCalledTimes(1); // Header was written before source cancellation.
  });
});

describe("writeAudioFile FLAC worker protocol", () => {
  const OriginalWorker = globalThis.Worker;
  afterEach(() => { vi.stubGlobal("Worker", OriginalWorker); });

  it.each([44_100, 48_000])("sends 24-bit %s Hz blocks to a worker and writes its chunks in order", async sampleRate => {
    const messages: Array<{ type: string; frames?: number; samples?: Int32Array }> = [];
    const output: number[] = [];
    const total = Math.floor(sampleRate / 2) + 1;
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      postMessage(message: { type: string; frames?: number; samples?: Int32Array }) {
        messages.push(message);
        const bytes = message.type === "init" ? [0x66] : message.type === "write" ? [0x77] : [0x21];
        queueMicrotask(() => this.onmessage?.({ data: { type: "chunk", bytes: new Uint8Array(bytes) } } as MessageEvent));
        queueMicrotask(() => this.onmessage?.({ data: { type: "done" } } as MessageEvent));
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    await writeAudioFile(source(sampleRate, 2, total), "flac", 24, async chunk => { output.push(...chunk); }, new AbortController().signal, () => {});
    expect(messages.map(message => message.type)).toEqual(["init", "write", "write", "finish"]);
    expect(messages.filter(message => message.type === "write").map(message => message.frames)).toEqual([Math.floor(sampleRate / 2), 1]);
    expect(messages.find(message => message.type === "write")?.samples).toBeInstanceOf(Int32Array);
    expect(output).toEqual([0x66, 0x77, 0x77, 0x21]);
  });

  it("rejects codec errors and terminates the worker", async () => {
    const terminate = vi.fn();
    class FailingWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      postMessage() {
        queueMicrotask(() => this.onmessage?.({ data: { type: "error", error: "encoder initialization failed" } } as MessageEvent));
      }
      terminate() { terminate(); }
    }
    vi.stubGlobal("Worker", FailingWorker);
    await expect(writeAudioFile(source(44_100, 2, 1), "flac", 24, async () => {}, new AbortController().signal, () => {}))
      .rejects.toThrow("encoder initialization failed");
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("rejects worker startup failures instead of waiting for a response", async () => {
    class StartupFailingWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      postMessage() {
        queueMicrotask(() => this.onerror?.({ message: "worker startup failed" } as ErrorEvent));
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", StartupFailingWorker);
    await expect(writeAudioFile(source(48_000, 1, 0), "flac", 24, async () => {}, new AbortController().signal, () => {}))
      .rejects.toThrow("worker startup failed");
  });

  it("terminates the FLAC worker when a source read is cancelled", async () => {
    const controller = new AbortController();
    const terminate = vi.fn();
    class WorkerWithInitAck {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      postMessage() { queueMicrotask(() => this.onmessage?.({ data: { type: "done" } } as MessageEvent)); }
      terminate() { terminate(); }
    }
    vi.stubGlobal("Worker", WorkerWithInitAck);
    const cancelled = source(44_100, 2, 1, () => controller.abort());
    await expect(writeAudioFile(cancelled, "flac", 24, async () => {}, controller.signal, () => {}))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(terminate).toHaveBeenCalledOnce();
  });
});
