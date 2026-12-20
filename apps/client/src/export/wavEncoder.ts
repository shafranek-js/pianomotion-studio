/**
 * Interface representing standard AudioBuffer channel access.
 */
export interface AudioBufferLike {
  numberOfChannels: number;
  sampleRate: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

export type PcmBitDepth = 16 | 24;

/** Create the fixed 44-byte PCM RIFF header for a known-length file. */
export function createPcmWavHeader(
  sampleRate: number,
  numberOfChannels: number,
  bitsPerSample: PcmBitDepth,
  frameCount: number,
): Uint8Array {
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numberOfChannels * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  if (!Number.isSafeInteger(dataSize) || dataSize > 0xffff_ffff - 36) {
    throw new RangeError("PCM WAV exceeds the RIFF size limit.");
  }
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  writeAscii(header, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(header, 8, "WAVE");
  writeAscii(header, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numberOfChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(header, 36, "data");
  view.setUint32(40, dataSize, true);
  return header;
}

/** Encode a bounded interleaved range of an AudioBuffer as signed PCM. */
export function encodePcmFrames(
  buffer: AudioBufferLike,
  startFrame: number,
  endFrame: number,
  bitsPerSample: PcmBitDepth,
): Uint8Array {
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame < 0 || endFrame < startFrame || endFrame > buffer.length) {
    throw new RangeError("Invalid PCM frame range.");
  }
  const channels = buffer.numberOfChannels;
  const bytesPerSample = bitsPerSample / 8;
  const frames = endFrame - startFrame;
  const output = new Uint8Array(frames * channels * bytesPerSample);
  const view = new DataView(output.buffer);
  const data = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  let offset = 0;
  for (let frame = startFrame; frame < endFrame; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = data[channel]?.[frame] ?? 0;
      const finite = Number.isFinite(sample) ? sample : 0;
      const clamped = Math.max(-1, Math.min(1, finite));
      if (bitsPerSample === 16) {
        view.setInt16(offset, clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), true);
      } else {
        const quantized = clamped < 0 ? Math.round(clamped * 8388608) : Math.round(clamped * 8388607);
        view.setUint8(offset, quantized & 0xff);
        view.setUint8(offset + 1, (quantized >> 8) & 0xff);
        view.setUint8(offset + 2, (quantized >> 16) & 0xff);
      }
      offset += bytesPerSample;
    }
  }
  return output;
}

/**
 * Encodes an AudioBuffer (or AudioBufferLike) into a standard 16-bit linear PCM RIFF WAV byte array.
 */
export function encodeAudioBufferToWav(buffer: AudioBufferLike): Uint8Array {
  const numChannels = Math.max(1, Math.min(2, buffer.numberOfChannels));
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  // Keep the existing AudioBuffer helper stereo/16-bit compatible for old callers.
  const header = createPcmWavHeader(sampleRate, numChannels, 16, numFrames);
  const data = encodePcmFrames({
    length: numFrames,
    sampleRate,
    numberOfChannels: numChannels,
    getChannelData: channel => buffer.getChannelData(channel),
  }, 0, numFrames, 16);
  const wav = new Uint8Array(header.byteLength + data.byteLength);
  wav.set(header);
  wav.set(data, header.byteLength);
  return wav;
}

/**
 * Encodes an AudioBuffer into a downloadable audio/wav Blob.
 */
export function audioBufferToWavBlob(buffer: AudioBufferLike): Blob {
  const bytes = encodeAudioBufferToWav(buffer);
  return new Blob([bytes.buffer as ArrayBuffer], { type: "audio/wav" });
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    target[offset + i] = text.charCodeAt(i);
  }
}
