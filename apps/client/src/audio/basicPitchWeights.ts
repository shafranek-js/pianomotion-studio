/**
 * Binary parser for `BPW1` deduplicated Spotify Basic Pitch weights
 * (`@spotify/basic-pitch@1.0.1`, `icassp_2022/nmp`, Apache-2.0).
 */

export const BPW1_MAGIC = "BPW1";
export const BASIC_PITCH_MANIFEST_RELATIVE_PATH = "models/basic-pitch/manifest.json";

export interface BasicPitchModelManifest {
  readonly schemaVersion: number;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly format: string;
  readonly license: string;
  readonly licenseDocument: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly assetPath: string;
}

export interface BasicPitchTensorDescriptor {
  readonly key: string;
  readonly shape: readonly number[];
  readonly floatOffset: number;
  readonly length: number;
}

export interface BasicPitchWeightsHeader {
  readonly format: string;
  readonly version: number;
  readonly sourcePackage: string;
  readonly modelVariant: string;
  readonly license: string;
  readonly sampleRate: number;
  readonly fftHop: number;
  readonly binsPerOctave: number;
  readonly cqtBins: number;
  readonly contourBins: number;
  readonly noteBins: number;
  readonly harmonicShifts: readonly number[];
  readonly totalFloats: number;
  readonly tensors: readonly BasicPitchTensorDescriptor[];
}

export interface BasicPitchWeights {
  readonly header: BasicPitchWeightsHeader;
  // Shared CQT2010v2 frontend
  readonly cqtReal: Float32Array; // [256 * 36]
  readonly cqtImag: Float32Array; // [256 * 36]
  readonly decimFilter: Float32Array; // [256]
  readonly cqtSqrt: Float32Array; // [309]
  // Input normalization
  readonly logEps: number;
  readonly logScale: number;
  readonly inputBnScale: number;
  readonly inputBnOffset: number;
  // 6 CNN layers (pre-folded BatchNorm)
  readonly conv1W: Float32Array; // [3, 39, 8, 8]
  readonly conv1B: Float32Array; // [8]
  readonly contourOutW: Float32Array; // [5, 5, 8, 1]
  readonly contourOutB: Float32Array; // [1]
  readonly note1W: Float32Array; // [7, 7, 1, 32]
  readonly note1B: Float32Array; // [32]
  readonly noteOutW: Float32Array; // [7, 3, 32, 1]
  readonly noteOutB: Float32Array; // [1]
  readonly onset1W: Float32Array; // [5, 5, 8, 32]
  readonly onset1B: Float32Array; // [32]
  readonly onsetOutW: Float32Array; // [3, 3, 33, 1]
  readonly onsetOutB: Float32Array; // [1]
}

export function parseBasicPitchWeights(buffer: ArrayBuffer): BasicPitchWeights {
  if (buffer.byteLength < 16) {
    throw new Error("Invalid BPW1 weights buffer: too small.");
  }

  const bytes = new Uint8Array(buffer);
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (magic !== BPW1_MAGIC) {
    throw new Error(`Invalid Basic Pitch weights magic: expected ${BPW1_MAGIC}, got ${magic}`);
  }

  const view = new DataView(buffer);
  const headerLen = view.getUint32(4, true);
  const payloadStart = 8 + headerLen;
  if (headerLen === 0 || payloadStart >= buffer.byteLength || (payloadStart & 3) !== 0) {
    throw new Error(`Invalid BPW1 header length (${headerLen}).`);
  }

  const headerText = new TextDecoder("utf-8").decode(bytes.subarray(8, payloadStart));
  const header = JSON.parse(headerText) as BasicPitchWeightsHeader;
  if (header.format !== BPW1_MAGIC || header.version !== 1) {
    throw new Error(`Unsupported BPW1 header version: ${header.version}`);
  }

  const expectedPayloadBytes = header.totalFloats * 4;
  if (payloadStart + expectedPayloadBytes > buffer.byteLength) {
    throw new Error("BPW1 payload is truncated.");
  }

  const allFloats = new Float32Array(buffer, payloadStart, header.totalFloats);
  const byKey = new Map<string, Float32Array>();
  for (const desc of header.tensors) {
    byKey.set(desc.key, allFloats.subarray(desc.floatOffset, desc.floatOffset + desc.length));
  }

  const requireTensor = (key: string, expectedLen: number): Float32Array => {
    const t = byKey.get(key);
    if (!t || t.length !== expectedLen) {
      throw new Error(`Missing or malformed BPW1 tensor "${key}" (expected length ${expectedLen}).`);
    }
    return t;
  };

  return {
    header,
    cqtReal: requireTensor("cqtReal", 256 * 36),
    cqtImag: requireTensor("cqtImag", 256 * 36),
    decimFilter: requireTensor("decimFilter", 256),
    cqtSqrt: requireTensor("cqtSqrt", 309),
    logEps: requireTensor("logEps", 1)[0]!,
    logScale: requireTensor("logScale", 1)[0]!,
    inputBnScale: requireTensor("inputBnScale", 1)[0]!,
    inputBnOffset: requireTensor("inputBnOffset", 1)[0]!,
    conv1W: requireTensor("conv1W", 3 * 39 * 8 * 8),
    conv1B: requireTensor("conv1B", 8),
    contourOutW: requireTensor("contourOutW", 5 * 5 * 8 * 1),
    contourOutB: requireTensor("contourOutB", 1),
    note1W: requireTensor("note1W", 7 * 7 * 1 * 32),
    note1B: requireTensor("note1B", 32),
    noteOutW: requireTensor("noteOutW", 7 * 3 * 32 * 1),
    noteOutB: requireTensor("noteOutB", 1),
    onset1W: requireTensor("onset1W", 5 * 5 * 8 * 32),
    onset1B: requireTensor("onset1B", 32),
    onsetOutW: requireTensor("onsetOutW", 3 * 3 * 33 * 1),
    onsetOutB: requireTensor("onsetOutB", 1),
  };
}
