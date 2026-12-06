/**
 * Self-contained AudioWorkletProcessor source for low-latency microphone capture.
 *
 * Loaded via Blob URL (`script-src 'self' blob:` is already permitted by our CSP)
 * so it works identically in dev, GitHub Pages, Cloudflare Workers, and offline PWA
 * without requiring SharedArrayBuffer or COOP/COEP headers.
 */

export const MIC_CAPTURE_PROCESSOR_NAME = "pianomotion-mic-capture-processor";

const WORKLET_SOURCE = `
class PianoMotionMicCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const targetChunk =
      (options && options.processorOptions && options.processorOptions.chunkSize) ||
      (sampleRate >= 40000 ? 1024 : 512);
    this._chunkSize = Math.max(256, Math.round(targetChunk / 128) * 128);
    this._buffer = new Float32Array(this._chunkSize);
    this._offset = 0;
    this._stopped = false;

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === "stop") {
        this._stopped = true;
      }
    };
  }

  process(inputs) {
    if (this._stopped) {
      return false;
    }
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }
    const channel0 = input[0];
    if (!channel0 || channel0.length === 0) {
      return true;
    }

    let readPos = 0;
    const len = channel0.length;
    while (readPos < len) {
      const space = this._chunkSize - this._offset;
      const copyLen = Math.min(space, len - readPos);
      this._buffer.set(channel0.subarray(readPos, readPos + copyLen), this._offset);
      this._offset += copyLen;
      readPos += copyLen;

      if (this._offset === this._chunkSize) {
        const chunk = this._buffer;
        this._buffer = new Float32Array(this._chunkSize);
        this._offset = 0;
        this.port.postMessage(
          { type: "audio", samples: chunk, sampleRate },
          [chunk.buffer]
        );
      }
    }

    return true;
  }
}

registerProcessor("${MIC_CAPTURE_PROCESSOR_NAME}", PianoMotionMicCaptureProcessor);
`;

export function createMicCaptureWorkletBlobUrl(): string {
  const blob = new Blob([WORKLET_SOURCE], { type: "application/javascript" });
  return URL.createObjectURL(blob);
}
