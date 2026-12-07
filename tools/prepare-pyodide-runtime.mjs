import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = fileURLToPath(new URL("../", import.meta.url));
const publicRoot = path.join(webRoot, "apps", "client", "public");
const stalePyodideRoot = path.join(publicRoot, "pyodide");

// Remove any stale staged Pyodide assets left over from older builds.
await rm(stalePyodideRoot, { recursive: true, force: true });

await stageFixtures();
await runCorePackager();

console.log("Prepared M1 fixtures and engine manifest (native TypeScript runtime; Pyodide removed).");

async function stageFixtures() {
  const fixtureRoot = path.join(webRoot, "tests", "fixtures");
  const fixtureManifestPath = path.join(fixtureRoot, "manifest.json");
  const fixtureManifest = JSON.parse(await readFile(fixtureManifestPath, "utf8"));
  const destinationRoot = path.join(publicRoot, "m1-fixtures");
  await mkdir(destinationRoot, { recursive: true });
  await mkdir(path.join(destinationRoot, "midi"), { recursive: true });

  for (const [fixtureId, fixture] of Object.entries(fixtureManifest.fixtureSources ?? {})) {
    if (typeof fixture.fixturePath !== "string" || !fixture.fixturePath.startsWith("midi/")) {
      throw new Error(`Fixture ${fixtureId} has an unsupported path`);
    }
    const relativeParts = fixture.fixturePath.split(/[\\/]/);
    if (relativeParts.some((part) => !part || part === "." || part === "..")) {
      throw new Error(`Fixture ${fixtureId} has an unsafe path`);
    }
    const source = path.join(fixtureRoot, ...relativeParts);
    const destination = path.join(destinationRoot, ...relativeParts);
    const bytes = await readFile(source);
    if (sha256(bytes) !== fixture.fixtureSha256) {
      throw new Error(`Fixture checksum mismatch: ${fixtureId}`);
    }
    await copyFile(source, destination);
  }
  await writeFile(path.join(destinationRoot, "manifest.json"), `${JSON.stringify(fixtureManifest, null, 2)}\n`);
}

async function runCorePackager() {
  const corePackager = path.join(webRoot, "tools", "package-python-core.mjs");
  try {
    await access(corePackager);
  } catch {
    throw new Error("Missing tools/package-python-core.mjs; engine version manifest cannot be staged");
  }
  const result = spawnSync(process.execPath, [corePackager], { cwd: webRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Core manifest packager exited with status ${result.status}`);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
