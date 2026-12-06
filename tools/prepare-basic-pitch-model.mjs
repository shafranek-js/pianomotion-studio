#!/usr/bin/env node
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_SOURCE_FILE = path.join(
  repositoryRoot,
  "assets",
  "models",
  "basic-pitch",
  "basic-pitch-icassp2022.bin",
);
const DEFAULT_DESTINATION_DIR = path.join(
  repositoryRoot,
  "apps",
  "client",
  "public",
  "models",
  "basic-pitch",
);
const DEFAULT_LICENSE_FILE = path.join(
  repositoryRoot,
  "docs",
  "licenses",
  "Basic_Pitch_License.md",
);

export const BASIC_PITCH_MODEL_DESCRIPTOR = Object.freeze({
  id: "21c06171ed37adae50dab601aea8ab495f7656295edecf0ef7ea43289ddb0145",
  name: "Spotify Basic Pitch (ICASSP 2022 NMP)",
  version: "1.0.1",
  format: "bpw1",
  license: "Apache-2.0",
  licenseDocument: "Basic_Pitch_License.md",
  sourceUrl: "https://github.com/spotify/basic-pitch-ts",
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function assertBpw1Container(bytes, sourceFile) {
  if (bytes.byteLength < 16 || bytes.toString("ascii", 0, 4) !== "BPW1") {
    throw new Error(`Basic Pitch weights file is not a valid BPW1 binary: ${sourceFile}`);
  }
  const headerLen = bytes.readUInt32LE(4);
  if (headerLen <= 0 || 8 + headerLen >= bytes.byteLength) {
    throw new Error(`Basic Pitch BPW1 header length is invalid: ${sourceFile}`);
  }
}

async function assertRegularFile(filePath, label) {
  const info = await lstat(filePath).catch((error) => {
    if (error?.code === "ENOENT") throw new Error(`${label} was not found: ${filePath}`);
    throw error;
  });
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error(`${label} must be a regular file, not a link or directory: ${filePath}`);
  }
}

async function assertOutputDirectory(directory) {
  await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Basic Pitch model output must be a real directory: ${directory}`);
  }
}

async function writeFileIfChanged(filePath, bytes) {
  try {
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error(`Generated Basic Pitch output must be a regular file: ${filePath}`);
    }
    const existingBytes = await readFile(filePath);
    if (existingBytes.equals(bytes)) return false;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await writeFile(filePath, bytes);
  return true;
}

/** Copies the pinned Apache-2.0 Basic Pitch BPW1 weights into public release assets. */
export async function prepareBasicPitchModel({
  sourceFile = DEFAULT_SOURCE_FILE,
  destinationDir = DEFAULT_DESTINATION_DIR,
  expectedSha256 = BASIC_PITCH_MODEL_DESCRIPTOR.id,
} = {}) {
  const absoluteSourceFile = path.resolve(sourceFile);
  const absoluteDestinationDir = path.resolve(destinationDir);
  await assertRegularFile(absoluteSourceFile, "Basic Pitch BPW1 weights");
  const bytes = await readFile(absoluteSourceFile);
  assertBpw1Container(bytes, absoluteSourceFile);
  const digest = sha256(bytes);
  if (digest !== expectedSha256) {
    throw new Error(
      `Basic Pitch BPW1 SHA-256 mismatch: expected ${expectedSha256}, got ${digest}.`,
    );
  }

  await assertOutputDirectory(absoluteDestinationDir);
  const assetFileName = `${digest}.bin`;
  const manifest = {
    schemaVersion: 1,
    ...BASIC_PITCH_MODEL_DESCRIPTOR,
    sha256: digest,
    byteLength: bytes.byteLength,
    assetPath: assetFileName,
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const licenseBytes = await readFile(DEFAULT_LICENSE_FILE);

  const assetChanged = await writeFileIfChanged(
    path.join(absoluteDestinationDir, assetFileName),
    bytes,
  );
  const licenseChanged = await writeFileIfChanged(
    path.join(absoluteDestinationDir, BASIC_PITCH_MODEL_DESCRIPTOR.licenseDocument),
    licenseBytes,
  );
  const manifestChanged = await writeFileIfChanged(
    path.join(absoluteDestinationDir, "manifest.json"),
    manifestBytes,
  );

  return {
    manifest,
    assetPath: path.join(absoluteDestinationDir, assetFileName),
    manifestPath: path.join(absoluteDestinationDir, "manifest.json"),
    assetChanged,
    licenseChanged,
    manifestChanged,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareBasicPitchModel()
    .then((result) => {
      console.log(
        `Prepared Spotify Basic Pitch BPW1: ${result.manifest.byteLength} bytes, SHA-256 ${result.manifest.sha256}`,
      );
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
