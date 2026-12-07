import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

const SHA = "a".repeat(64);
const BUILD_ID = "0123456789abcdef01234567";
const SF3_PATH = `/releases/${BUILD_ID}/soundfonts/musescore-general/${SHA}.sf3`;

function makeEnv(files) {
  return {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        const entry = files[url.pathname];
        if (!entry) return new Response("Not Found", { status: 404 });
        return new Response(entry.body, { status: 200, headers: entry.headers });
      },
    },
  };
}

test("streams concatenated SF3 parts with ETag and immutable headers", async () => {
  const part0 = new Uint8Array([1, 2, 3, 4]);
  const part1 = new Uint8Array([5, 6, 7]);
  const env = makeEnv({
    [`${SF3_PATH}.parts.json`]: {
      body: JSON.stringify({
        schemaVersion: 1,
        sha256: SHA,
        sizeBytes: 7,
        parts: [
          { name: `${SHA}.sf3.part-0`, sizeBytes: 4 },
          { name: `${SHA}.sf3.part-1`, sizeBytes: 3 },
        ],
      }),
      headers: { "Content-Type": "application/json" },
    },
    [`/releases/${BUILD_ID}/soundfonts/musescore-general/${SHA}.sf3.part-0`]: { body: part0 },
    [`/releases/${BUILD_ID}/soundfonts/musescore-general/${SHA}.sf3.part-1`]: { body: part1 },
  });

  const res = await worker.fetch(new Request(`https://example.com${SF3_PATH}`), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("ETag"), `"${SHA}"`);
  assert.equal(res.headers.get("Content-Length"), "7");
  assert.deepEqual(Array.from(new Uint8Array(await res.arrayBuffer())), [1, 2, 3, 4, 5, 6, 7]);

  const headRes = await worker.fetch(new Request(`https://example.com${SF3_PATH}`, { method: "HEAD" }), env);
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("Content-Length"), "7");
  assert.equal((await headRes.arrayBuffer()).byteLength, 0);

  const notModified = await worker.fetch(
    new Request(`https://example.com${SF3_PATH}`, { headers: { "If-None-Match": `W/"${SHA}"` } }),
    env,
  );
  assert.equal(notModified.status, 304);
  assert.equal(notModified.headers.get("ETag"), `"${SHA}"`);
});

test("returns 404 when parts manifest is missing and 502 when manifest is invalid", async () => {
  const missingEnv = makeEnv({});
  const res404 = await worker.fetch(new Request(`https://example.com${SF3_PATH}`), missingEnv);
  assert.equal(res404.status, 404);

  const badEnv = makeEnv({
    [`${SF3_PATH}.parts.json`]: {
      body: JSON.stringify({ schemaVersion: 1, sha256: "b".repeat(64), sizeBytes: 4, parts: [] }),
    },
  });
  const res502 = await worker.fetch(new Request(`https://example.com${SF3_PATH}`), badEnv);
  assert.equal(res502.status, 502);
});
