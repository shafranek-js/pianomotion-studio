import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PINNED_CORE_MODULES,
  PINNED_RUNTIME_PREFIX,
} from "./release-inventory.mjs";

const indexPath = "index.html";
const manifestPath = "offline-manifest.json";
const BUILD_ID = /^[0-9a-f]{24}$/;

async function sha256(filePath) {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

function isSafeRelativePath(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value.includes("\\") || value.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return !value.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

async function readText(filePath) {
  return readFile(filePath, "utf8");
}

/**
 * Verify the exact dist directory that is about to be uploaded. This does not
 * replace the local browser gate, but it rejects incomplete/corrupt artifacts
 * instead of trusting a manifest's own file list.
 */
export async function verifyReleaseDist(distRoot) {
  const root = path.resolve(distRoot);
  const manifest = JSON.parse(await readText(path.join(root, manifestPath)));
  const problems = [];

  if (manifest.schemaVersion !== 2) problems.push("offline-manifest.json schemaVersion must be 2");
  if (typeof manifest.buildId !== "string" || !BUILD_ID.test(manifest.buildId)) {
    problems.push("offline-manifest.json buildId must be 24 lowercase hex characters");
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error("Release dist verification failed:\n- offline-manifest.json must contain a non-empty files array");
  }
  if (!Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes <= 0) {
    problems.push("offline-manifest.json totalBytes must be a positive integer");
  }

  const buildId = manifest.buildId;
  const releasePrefix = `releases/${buildId}/`;
  const seen = new Set();
  const entriesByPath = new Map();
  let totalBytes = 0;
  let indexEntry = null;
  let releaseEntries = 0;
  const releasePaths = [];

  if (typeof manifest.engineVersion !== "string" || !/^[0-9a-f]{64}$/i.test(manifest.engineVersion)) {
    problems.push("offline-manifest.json engineVersion must be 64 hex characters");
  }
  if (typeof manifest.runtimeVersion !== "string" || !manifest.runtimeVersion.startsWith(PINNED_RUNTIME_PREFIX)) {
    problems.push(`offline-manifest.json runtimeVersion must start with ${PINNED_RUNTIME_PREFIX}`);
  }

  for (const file of manifest.files) {
    if (!file || !isSafeRelativePath(file.path)) {
      problems.push(`invalid or unsafe manifest path: ${JSON.stringify(file?.path)}`);
      continue;
    }
    if (seen.has(file.path)) {
      problems.push(`duplicate manifest path: ${file.path}`);
      continue;
    }
    seen.add(file.path);
    entriesByPath.set(file.path, file);
    if (file.path === indexPath) indexEntry = file;
    else if (file.path.startsWith(releasePrefix)) {
      releaseEntries += 1;
      releasePaths.push(file.path);
    } else {
      problems.push(`path outside index.html or ${releasePrefix}: ${file.path}`);
    }
    if (typeof file.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(file.sha256)) {
      problems.push(`invalid sha256 for ${file.path}`);
      continue;
    }
    if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0) {
      problems.push(`invalid sizeBytes for ${file.path}`);
      continue;
    }

    const absolute = path.resolve(root, file.path);
    if (absolute !== root && !absolute.startsWith(root + path.sep)) {
      problems.push(`path escapes dist: ${file.path}`);
      continue;
    }
    try {
      const info = await stat(absolute);
      if (!info.isFile() || info.size !== file.sizeBytes) {
        problems.push(`size/file mismatch: ${file.path}`);
        continue;
      }
      if (await sha256(absolute) !== file.sha256) problems.push(`hash mismatch: ${file.path}`);
      totalBytes += file.sizeBytes;
    } catch {
      problems.push(`missing: ${file.path}`);
    }
  }

  if (!indexEntry) problems.push("manifest must include index.html");
  if (releaseEntries === 0) problems.push(`manifest must include ${releasePrefix} entries`);

  try {
    const releaseInfo = await stat(path.join(root, "releases", buildId));
    if (!releaseInfo.isDirectory()) problems.push(`releases/${buildId} is not a directory`);
  } catch {
    problems.push(`missing release directory: releases/${buildId}`);
  }

  const requiredReleaseEntries = [
    `${releasePrefix}manifest.webmanifest`,
    `${releasePrefix}python-core/source_manifest.json`,
    `${releasePrefix}python-core/handthesia_core/api.py`,
  ];
  for (const required of requiredReleaseEntries) {
    if (!seen.has(required)) problems.push(`required release entry missing: ${required}`);
  }
  if (releasePaths.some((entry) => entry.startsWith(`${releasePrefix}lune/`) && entry !== `${releasePrefix}lune/NOTICE.txt`)) {
    problems.push("Lune audio and metadata must stay outside the offline manifest");
  }
  if (seen.has(`${releasePrefix}lune/NOTICE.txt`) && BUILD_ID.test(buildId)) {
    try {
      await verifyLuneAssets(path.join(root, "releases", buildId));
    } catch (error) {
      problems.push(error.message);
    }
  }
  if (releasePaths.some((entry) => entry.startsWith(`${releasePrefix}pyodide/`))) {
    problems.push(`unexpected pyodide runtime files packaged under ${releasePrefix}pyodide/`);
  }
  if (!releasePaths.some((entry) => entry.startsWith(`${releasePrefix}assets/`))) {
    problems.push(`required release assets missing under ${releasePrefix}assets/`);
  }
  if (!releasePaths.some((entry) => entry.startsWith(`${releasePrefix}soundfonts/`) && entry.endsWith(".sf3"))) {
    problems.push(`required soundfont missing under ${releasePrefix}soundfonts/`);
  }

  try {
    const coreManifest = JSON.parse(await readText(path.join(root, "releases", buildId, "python-core", "source_manifest.json")));
    if (coreManifest.engineVersion !== manifest.engineVersion) {
      problems.push("packaged python-core engineVersion does not match the offline manifest");
    }
    const coreFiles = coreManifest.files && typeof coreManifest.files === "object" && !Array.isArray(coreManifest.files)
      ? coreManifest.files
      : {};
    for (const required of PINNED_CORE_MODULES) {
      if (!(required in coreFiles)) problems.push(`packaged python-core manifest is missing ${required}`);
    }
    for (const [relativePath, expectedHash] of Object.entries(coreFiles)) {
      const offlinePath = `${releasePrefix}python-core/${relativePath}`;
      const offlineEntry = entriesByPath.get(offlinePath);
      if (!offlineEntry) {
        problems.push(`packaged python-core file is absent from the offline manifest: ${relativePath}`);
        continue;
      }
      if (offlineEntry.sha256 !== expectedHash) {
        problems.push(`packaged/offline core hash mismatch: ${relativePath}`);
      }
    }
  } catch {
    problems.push("missing or invalid packaged python-core/source_manifest.json");
  }

  if (manifest.totalBytes !== totalBytes) {
    problems.push(`totalBytes mismatch: manifest ${manifest.totalBytes}, verified ${totalBytes}`);
  }

  let index = "";
  try {
    index = await readText(path.join(root, indexPath));
  } catch {
    problems.push("missing index.html");
  }
  const cspMeta = index.match(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i);
  const cspContent = cspMeta?.[0].match(/content=(["'])(.*?)\1/i)?.[2];
  if (!cspContent || cspContent.trim().length === 0) {
    problems.push("index.html has no non-empty CSP meta tag");
  } else if (!/\bdefault-src\b/.test(cspContent) || !/\bscript-src\b/.test(cspContent)) {
    problems.push("index.html CSP is missing default-src/script-src");
  } else {
    for (const directive of ["object-src", "base-uri", "form-action", "frame-src"]) {
      if (!new RegExp(`\\b${directive}\\b`).test(cspContent)) {
        problems.push(`index.html CSP is missing ${directive}`);
      }
    }
    if (cspContent.includes("'unsafe-eval'")) {
      problems.push("index.html CSP must not allow 'unsafe-eval' after Pyodide removal");
    }
  }
  if (!index.includes(releasePrefix)) {
    problems.push(`index.html does not reference ${releasePrefix}`);
  }

  let serviceWorker = "";
  try {
    serviceWorker = await readText(path.join(root, "sw.js"));
  } catch {
    problems.push("missing sw.js");
  }
  if (!serviceWorker.includes(`const BUILD_ID = "${buildId}";`)) {
    problems.push(`sw.js does not define BUILD_ID = "${buildId}"`);
  }

  if (problems.length > 0) {
    const shown = problems.slice(0, 20).map((problem) => `- ${problem}`).join("\n");
    const more = problems.length > 20 ? `\n- … ${problems.length - 20} more` : "";
    throw new Error(`Release dist verification failed (${problems.length} problems):\n${shown}${more}`);
  }

  console.log(`Verified dist ${buildId}: ${manifest.files.length} files, ${totalBytes} bytes, shell/runtime/CSP/service-worker invariants present.`);
  return manifest;
}

export async function verifyLuneAssets(root) {
  const { assets } = JSON.parse(await readText(new URL("../apps/client/src/audio/lune/manifest.json", import.meta.url)));
  const dir = path.join(root, "lune");
  const files = await readdir(dir);
  if (!files.includes("NOTICE.txt") || files.length !== Object.keys(assets).length + 1) {
    throw new Error("Unexpected or missing Lune files. Package only the bank, room and credits.");
  }
  for (const [name, asset] of Object.entries(assets)) {
    if (!files.includes(name) || await sha256(path.join(dir, name)) !== asset.sha256) {
      throw new Error(`Missing or invalid Lune asset: ${name}`);
    }
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const distRoot = process.argv[2] ?? path.resolve(fileURLToPath(new URL("../", import.meta.url)), "apps/client/dist");
  verifyReleaseDist(distRoot).catch((error) => {
    console.error("Release dist verification failed:", error);
    process.exitCode = 1;
  });
}
