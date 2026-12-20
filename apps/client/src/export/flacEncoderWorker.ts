import flacSource from "libflacjs/dist/libflac.min.wasm.js?raw";
import flacWasm from "libflacjs/dist/libflac.min.wasm.wasm?url&inline";

interface FlacCodec {
  isReady(): boolean;
  on(event: "ready", listener: () => void): void;
  create_libflac_encoder(sampleRate: number, channels: number, bits: number, compression: number, totalFrames: number, verify: boolean): number;
  init_encoder_stream(id: number, write: (bytes: Uint8Array) => void): number;
  FLAC__stream_encoder_process_interleaved(id: number, samples: Int32Array, frames: number): number;
  FLAC__stream_encoder_finish(id: number): boolean | number;
  FLAC__stream_encoder_delete(id: number): void;
}

interface WorkerRequest {
  type: "init" | "write" | "finish";
  sampleRate?: number;
  channels?: number;
  frames?: number;
  samples?: Int32Array;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

const marker = "var Module=Module||{};";
if (!flacSource.includes(marker)) throw new Error("The bundled FLAC loader is not in the expected format.");
if (!flacWasm.startsWith("data:")) throw new Error("The FLAC WASM binary was not embedded in the worker.");
const wasmBase64 = flacWasm.slice(flacWasm.indexOf(",") + 1);
const sourceWithWasm = flacSource.replace(
  marker,
  `${marker}Module.wasmBinary=Uint8Array.from(atob("${wasmBase64}"),c=>c.charCodeAt(0));`,
);
const codec = new Function(`${sourceWithWasm}\nreturn typeof Flac !== "undefined" ? Flac : self.Flac;`)() as FlacCodec;
const ready = codec.isReady() ? Promise.resolve() : new Promise<void>(resolve => codec.on("ready", resolve));

let encoderId = 0;
let encodedFrames = 0;
let expectedFrames = 0;
let channelCount = 0;
let pendingChunks: Uint8Array[] = [];

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  try {
    await ready;
    const request = event.data;
    if (request.type === "init") {
      if (encoderId) throw new Error("FLAC encoder is already initialized.");
      if (!request.sampleRate || !request.channels || request.frames === undefined) throw new Error("Invalid FLAC stream settings.");
      pendingChunks = [];
      expectedFrames = request.frames;
      channelCount = request.channels;
      encodedFrames = 0;
      encoderId = codec.create_libflac_encoder(request.sampleRate, request.channels, 24, 5, request.frames, true);
      if (!encoderId) throw new Error("Could not create the FLAC encoder.");
      const initialized = codec.init_encoder_stream(encoderId, bytes => {
        const chunk = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
        if (chunk.byteLength) pendingChunks.push(chunk);
      });
      if (initialized !== 0) throw new Error("Could not initialize the FLAC encoder stream.");
      flushChunks();
      workerScope.postMessage({ type: "done" });
      return;
    }
    if (!encoderId) throw new Error("FLAC encoder is not initialized.");
    if (request.type === "write") {
      const samples = request.samples;
      const frames = request.frames;
      if (!samples || !Number.isInteger(frames) || !frames || samples.length !== frames * channelCount) throw new Error("Invalid FLAC sample block.");
      pendingChunks = [];
      if (!codec.FLAC__stream_encoder_process_interleaved(encoderId, samples, frames)) throw new Error("Could not encode the FLAC sample block.");
      encodedFrames += frames;
      flushChunks();
      workerScope.postMessage({ type: "done" });
      return;
    }
    if (encodedFrames !== expectedFrames) throw new Error("FLAC sample count does not match the declared stream length.");
    pendingChunks = [];
    const finished = codec.FLAC__stream_encoder_finish(encoderId);
    codec.FLAC__stream_encoder_delete(encoderId);
    encoderId = 0;
    if (!finished) throw new Error("Could not finish the FLAC stream.");
    flushChunks();
    workerScope.postMessage({ type: "done" });
  } catch (error) {
    workerScope.postMessage({ type: "error", error: error instanceof Error ? error.message : String(error) });
  }
};

function flushChunks(): void {
  for (const chunk of pendingChunks) workerScope.postMessage({ type: "chunk", bytes: chunk }, [chunk.buffer as ArrayBuffer]);
  pendingChunks = [];
}
