#!/usr/bin/env node
/**
 * Extracts and deduplicates Spotify Basic Pitch (icassp_2022/nmp, Apache-2.0)
 * weights from `@spotify/basic-pitch` TF.js model (`model.json` + `group1-shard1of1.bin`)
 * into a compact, self-describing `BPW1` binary (~143 KB) for zero-ORT streaming inference.
 *
 * Deduplication note:
 * In the official TF.js export, `cq_t2010v2_1` repeats the identical [256, 36] real/imag
 * CQT kernel 9 times and the identical [256] anti-aliasing decimation filter 8 times.
 * This script verifies bit-exact equality (maxDiff === 0) before storing a single shared
 * copy, reducing 742 KB -> ~143 KB with zero numerical loss.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_OUT_BIN = path.join(
  repositoryRoot,
  "assets",
  "models",
  "basic-pitch",
  "basic-pitch-icassp2022.bin",
);

const MAGIC = "BPW1";

/** Exact tensor names inside `@spotify/basic-pitch@1.0.1` `model/model.json`. */
const REQUIRED_TENSORS = [
  // Shared CQT2010v2 frontend (bit-exact across all 9 octave stages)
  { key: "cqtReal", name: "cq_t2010v2_1/conv1d/ExpandDims_1", shape: [1, 256, 1, 36] },
  { key: "cqtImag", name: "cq_t2010v2_1/conv1d_1/ExpandDims_1", shape: [1, 256, 1, 36] },
  { key: "decimFilter", name: "cq_t2010v2_1/conv1d_2/ExpandDims_1", shape: [1, 256, 1, 1] },
  { key: "cqtSqrt", name: "cq_t2010v2_1/Sqrt", shape: [309, 1, 1] },

  // Input normalization (NormalizedLog + pre-folded BatchNormalization)
  { key: "logEps", name: "normalized_log_1/add/y", shape: [] },
  { key: "logScale", name: "normalized_log_1/truediv", shape: [] },
  { key: "inputBnScale", name: "batch_normalization/FusedBatchNormV3/Scaled", shape: [1] },
  { key: "inputBnOffset", name: "batch_normalization/FusedBatchNormV3/Offset", shape: [1] },

  // Layer 1: conv2d_1 (HarmonicStack [T, 264, 8] -> ReLU [T, 264, 8], stride 1x1, SAME)
  { key: "conv1W", name: "conv2d_1/Conv2D_weights", shape: [3, 39, 8, 8] },
  { key: "conv1B", name: "conv2d_1/Conv2D_bn_offset", shape: [8] },

  // Layer 2: contours-reduced ([T, 264, 8] -> Sigmoid [T, 264, 1], stride 1x1, SAME)
  { key: "contourOutW", name: "contours-reduced/Conv2D/ReadVariableOp", shape: [5, 5, 8, 1] },
  { key: "contourOutB", name: "contours-reduced/BiasAdd/ReadVariableOp", shape: [1] },

  // Layer 3: conv2d_2 (contour [T, 264, 1] -> ReLU [T, 88, 32], stride 1x3, SAME)
  { key: "note1W", name: "conv2d_2/Conv2D/ReadVariableOp", shape: [7, 7, 1, 32] },
  { key: "note1B", name: "conv2d_2/BiasAdd/ReadVariableOp", shape: [32] },

  // Layer 4: conv2d_3 ([T, 88, 32] -> Sigmoid [T, 88, 1], stride 1x1, SAME)
  { key: "noteOutW", name: "conv2d_3/Conv2D/ReadVariableOp", shape: [7, 3, 32, 1] },
  { key: "noteOutB", name: "conv2d_3/BiasAdd/ReadVariableOp", shape: [1] },

  // Layer 5: conv2d_4 (HarmonicStack [T, 264, 8] -> ReLU [T, 88, 32], stride 1x3, SAME)
  { key: "onset1W", name: "conv2d_4/Conv2D_weights", shape: [5, 5, 8, 32] },
  { key: "onset1B", name: "conv2d_4/Conv2D_bn_offset", shape: [32] },

  // Layer 6: conv2d_5 (Concat([noteOut, onset1]) [T, 88, 33] -> Sigmoid [T, 88, 1], stride 1x1, SAME)
  { key: "onsetOutW", name: "conv2d_5/Conv2D/ReadVariableOp", shape: [3, 3, 33, 1] },
  { key: "onsetOutB", name: "conv2d_5/BiasAdd/ReadVariableOp", shape: [1] },
];

function sameShape(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function main() {
  const sourceModelDir = process.argv[2];
  const outBinPath = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_OUT_BIN;
  if (!sourceModelDir) {
    throw new Error(
      "Usage: node tools/extract-basic-pitch-weights.mjs <path-to-basic-pitch-model-dir> [out.bin]",
    );
  }

  const modelJsonPath = path.join(sourceModelDir, "model.json");
  const shardPath = path.join(sourceModelDir, "group1-shard1of1.bin");
  const modelJson = JSON.parse(await readFile(modelJsonPath, "utf8"));
  const shardBytes = await readFile(shardPath);

  const weights = modelJson.weightsManifest?.[0]?.weights;
  if (!Array.isArray(weights)) {
    throw new Error("Unexpected TFJS model.json format: missing weightsManifest[0].weights");
  }

  // Parse all float32 tensors from shard
  const prefix = "StatefulPartitionedCall/model_1/";
  const tensorMap = new Map();
  let offset = 0;
  for (const w of weights) {
    const count = w.shape.reduce((acc, dim) => acc * dim, 1);
    const byteLength = count * 4;
    if (offset + byteLength > shardBytes.byteLength) {
      throw new Error(`Shard truncated while reading ${w.name}`);
    }
    const slice = shardBytes.subarray(offset, offset + byteLength);
    offset += byteLength;

    if (w.dtype === "float32") {
      const shortName = w.name.startsWith(prefix) ? w.name.slice(prefix.length) : w.name;
      // Copy to aligned Float32Array
      const copy = new Uint8Array(byteLength);
      copy.set(slice);
      tensorMap.set(shortName, {
        shape: w.shape,
        data: new Float32Array(copy.buffer),
      });
    }
  }

  // Verify CQT kernel & decimation filter deduplication is bit-exact across all octave stages
  const refReal = tensorMap.get("cq_t2010v2_1/conv1d/ExpandDims_1")?.data;
  const refImag = tensorMap.get("cq_t2010v2_1/conv1d_1/ExpandDims_1")?.data;
  const refDecim = tensorMap.get("cq_t2010v2_1/conv1d_2/ExpandDims_1")?.data;
  if (!refReal || !refImag || !refDecim) {
    throw new Error("Missing reference CQT2010v2 kernels in source model");
  }
  for (let stage = 1; stage <= 8; stage += 1) {
    const realName = `cq_t2010v2_1/conv1d_${stage * 3}/ExpandDims_1`;
    const imagName = `cq_t2010v2_1/conv1d_${stage * 3 + 1}/ExpandDims_1`;
    const r = tensorMap.get(realName)?.data;
    const im = tensorMap.get(imagName)?.data;
    if (!r || !im) throw new Error(`Missing CQT stage ${stage} kernels`);
    for (let i = 0; i < refReal.length; i += 1) {
      if (r[i] !== refReal[i] || im[i] !== refImag[i]) {
        throw new Error(`CQT kernel mismatch at stage ${stage}, index ${i}`);
      }
    }
    if (stage < 8) {
      const decName = `cq_t2010v2_1/conv1d_${stage * 3 + 2}/ExpandDims_1`;
      const d = tensorMap.get(decName)?.data;
      if (!d) throw new Error(`Missing decimation filter at stage ${stage}`);
      for (let i = 0; i < refDecim.length; i += 1) {
        if (d[i] !== refDecim[i]) {
          throw new Error(`Decimation filter mismatch at stage ${stage}, index ${i}`);
        }
      }
    }
  }

  // Assemble BPW1 binary:
  // [0..3]   ASCII "BPW1"
  // [4..7]   uint32LE headerJsonByteLength
  // [8..N]   UTF-8 JSON header (padded with 0x20 spaces to 4-byte alignment)
  // [N..end] Concatenated Float32LE tensor payloads in descriptor order
  const descriptors = [];
  const payloads = [];
  let floatOffset = 0;

  for (const spec of REQUIRED_TENSORS) {
    const found = tensorMap.get(spec.name);
    if (!found) {
      throw new Error(`Required tensor not found in model: ${spec.name}`);
    }
    if (!sameShape(found.shape, spec.shape)) {
      throw new Error(
        `Shape mismatch for ${spec.name}: expected ${JSON.stringify(spec.shape)}, got ${JSON.stringify(found.shape)}`,
      );
    }
    descriptors.push({
      key: spec.key,
      shape: spec.shape,
      floatOffset,
      length: found.data.length,
    });
    payloads.push(new Uint8Array(found.data.buffer, found.data.byteOffset, found.data.byteLength));
    floatOffset += found.data.length;
  }

  const headerObj = {
    format: MAGIC,
    version: 1,
    sourcePackage: "@spotify/basic-pitch@1.0.1",
    modelVariant: "icassp_2022/nmp",
    license: "Apache-2.0",
    sampleRate: 22050,
    fftHop: 256,
    binsPerOctave: 36,
    cqtBins: 309,
    contourBins: 264,
    noteBins: 88,
    harmonicShifts: [-36, 0, 36, 57, 72, 84, 93, 101],
    totalFloats: floatOffset,
    tensors: descriptors,
  };

  let headerJson = JSON.stringify(headerObj);
  let headerBuf = Buffer.from(headerJson, "utf8");
  const padBytes = (4 - (headerBuf.byteLength % 4)) % 4;
  if (padBytes > 0) {
    headerJson += " ".repeat(padBytes);
    headerBuf = Buffer.from(headerJson, "utf8");
  }

  const totalBytes = 8 + headerBuf.byteLength + floatOffset * 4;
  const output = Buffer.alloc(totalBytes);
  output.write(MAGIC, 0, "ascii");
  output.writeUInt32LE(headerBuf.byteLength, 4);
  headerBuf.copy(output, 8);

  let writePos = 8 + headerBuf.byteLength;
  for (const payload of payloads) {
    output.set(payload, writePos);
    writePos += payload.byteLength;
  }

  await mkdir(path.dirname(outBinPath), { recursive: true });
  await writeFile(outBinPath, output);

  const digest = sha256(output);
  console.log(
    `Extracted BPW1 Basic Pitch weights: ${outBinPath}\n` +
      `  tensors=${descriptors.length}, floats=${floatOffset}, bytes=${output.byteLength} (${(output.byteLength / 1024).toFixed(2)} KiB)\n` +
      `  sha256=${digest}`,
  );
}

await main();
