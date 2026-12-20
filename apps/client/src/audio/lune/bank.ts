// Sample layout and MP3 delay correction adapted from Open Grand (MIT).
// See public/lune/NOTICE.txt for code, sample and impulse credits.
import { appBaseUrl, releaseAssetUrl } from "../../pwa/urls.ts";
import type { LuneQuality } from "../../settings/types.ts";
import manifest from "./manifest.json";

type Asset = keyof typeof manifest.assets;
type Quality = Exclude<LuneQuality, "auto">;
interface Key {
  offset: number;
  duration: number;
  velocity: number;
  gain: number;
  levels: number[];
}
export interface LuneLayer {
  keys: Key[];
  buffer: AudioBuffer;
}
export interface LuneBank {
  quality: Quality;
  layers: LuneLayer[];
  longest: number;
}

interface LuneStatus {
  status: "idle" | "loading" | "ready" | "cancelled" | "error";
  progress: number;
  requestedQuality?: LuneQuality;
  bank?: LuneBank;
  error?: string;
  persistent?: boolean;
  fallback?: boolean;
}
let snapshot: LuneStatus = { status: "idle", progress: 0 };
const listeners = new Set<() => void>();
export function getLuneStatus() { return snapshot; }
export function subscribeLune(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(state: LuneStatus) {
  snapshot = state;
  for (const listener of listeners) listener();
}

export function resolveLuneQuality(quality: LuneQuality): Quality {
  if (quality !== "auto") return quality;
  const memory = (globalThis.navigator as Navigator & { deviceMemory?: number })?.deviceMemory;
  return memory && memory >= 8 ? "full" : "compact";
}

// Cache keys survive a new app release, but stay within this deployment's
// scope. Never use a previous bank version or an unverified response.
const cacheName = (hall: boolean) =>
  `pianomotion-lune-${appBaseUrl().pathname}-${manifest.version}-${hall ? "hall" : "keys"}`;
async function valid(name: Asset, data: ArrayBuffer) {
  const descriptor = manifest.assets[name];
  if (data.byteLength !== descriptor.bytes) return false;
  const digest = globalThis.crypto?.subtle
    ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), b => b.toString(16).padStart(2, "0")).join("")
    : await (await import("hash-wasm")).sha256(new Uint8Array(data));
  return digest === descriptor.sha256;
}

async function readAsset(name: Asset, signal: AbortSignal) {
  const key = appBaseUrl(`lune/${manifest.version}/${name}`).href;
  let cache: Cache | undefined;
  try {
    cache = await globalThis.caches?.open(cacheName(name === "hall.wav"));
    const hit = await cache?.match(key);
    if (hit) {
      const data = await hit.arrayBuffer();
      if (await valid(name, data)) return { data, persistent: true };
      await cache?.delete(key);
    }
  } catch {
    // Some browsers deny CacheStorage in private sessions.
    cache = undefined;
  }
  signal.throwIfAborted();
  const response = await fetch(releaseAssetUrl(`lune/${name}`), { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load ${name} (HTTP ${response.status}).`);
  const data = await response.arrayBuffer();
  if (!await valid(name, data)) throw new Error(`Integrity check failed for ${name}.`);
  signal.throwIfAborted();
  if (cache) {
    try {
      await cache.put(key, new Response(data));
      return { data, persistent: true };
    } catch { /* Quota exhaustion still permits in-memory playback. */ }
  }
  return { data, persistent: false };
}

// The live player and an offline render can join the same download. A caller
// leaving aborts the underlying job only once the last consumer has left.
interface Job<T> {
  controller: AbortController;
  promise: Promise<T>;
  users: number;
}
function shared<K, T>(jobs: Map<K, Job<T>>, key: K, signal: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  let job = jobs.get(key);
  if (!job || job.controller.signal.aborted) {
    const controller = new AbortController();
    const promise = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return run(controller.signal);
    });
    job = { controller, promise, users: 0 };
    jobs.set(key, job);
    promise.catch(() => { if (jobs.get(key) === job) jobs.delete(key); });
  }
  const task = job;
  task.users++;
  return new Promise<T>((resolve, reject) => {
    const leave = () => {
      signal?.removeEventListener("abort", cancel);
      task.controller.signal.removeEventListener("abort", cancel);
      task.users--;
    };
    const cancel = () => {
      leave();
      reject(signal?.reason ?? task.controller.signal.reason);
      if (!task.users) task.controller.abort();
    };
    signal?.addEventListener("abort", cancel, { once: true });
    task.controller.signal.addEventListener("abort", cancel, { once: true });
    task.promise.then(value => {
      if (task.controller.signal.aborted || signal?.aborted) return;
      leave();
      resolve(value);
    }, error => {
      if (task.controller.signal.aborted || signal?.aborted) return;
      leave();
      reject(error);
    });
  });
}

const rooms = new Map<number, Job<AudioBuffer>>();
export function loadLuneImpulse(sampleRate: number, signal?: AbortSignal) {
  return shared(rooms, sampleRate, signal, async active => {
    const { data } = await readAsset("hall.wav", active);
    active.throwIfAborted();
    return new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(data);
  });
}

const velocities = [18, 44, 68, 91, 115] as const;
const order = [0, 2, 4, 1, 3];
const metadata = new Map<string, Job<{ keys: Key[][]; persistent: boolean }>>();
const decoded = new Map<number, Job<{ layer: LuneLayer; persistent: boolean }>>();
const banks = new Map<LuneQuality, Job<LuneBank>>();

async function buildBank(requested: LuneQuality, signal: AbortSignal, update: (progress: number) => void) {
  const { keys, persistent: savedMap } = await shared(metadata, "layers", signal, async active => {
    const { data, persistent } = await readAsset("layers.json", active);
    return { keys: JSON.parse(new TextDecoder().decode(data)) as Key[][], persistent };
  });
  const layers: LuneLayer[] = [];
  let persistent = savedMap;
  const count = resolveLuneQuality(requested) === "full" ? 5 : 3;
  // Decode one file at a time at 24 kHz. Compact is the first three files
  // of Full, so upgrading never decodes the base layers a second time.
  for (const index of order.slice(0, count)) {
    signal.throwIfAborted();
    update((layers.length + 0.1) / count);
    try {
      const result = await shared(decoded, index, signal, async active => {
        const { data, persistent } = await readAsset(`keys-${velocities[index]}.mp3`, active);
        active.throwIfAborted();
        const buffer = await new OfflineAudioContext(2, 1, 24000).decodeAudioData(data);
        const layerKeys = keys[index];
        const last = layerKeys[87];
        const excess = buffer.duration - (last.offset + last.duration + 0.05);
        if (!Number.isFinite(excess) || excess < -0.05 || excess > 0.1) {
          throw new Error("Lune sample decoder returned an unexpected duration.");
        }
        // Some native MP3 decoders retain encoder delay and padding.
        const corrected = excess > 0.022
          ? layerKeys.map(key => ({ ...key, offset: key.offset + 1105 / 48000 }))
          : layerKeys;
        return { layer: { keys: corrected, buffer }, persistent };
      });
      persistent &&= result.persistent;
      layers.push(result.layer);
    } catch (error) {
      if (signal.aborted || requested !== "auto" || layers.length < 3) throw error;
      layers.length = 3;
      break;
    }
  }
  signal.throwIfAborted();
  layers.sort((a, b) => a.keys[0].velocity - b.keys[0].velocity);
  const quality: Quality = layers.length === 5 ? "full" : "compact";
  const longest = Math.max(...layers.flatMap(layer => layer.keys.map(key => key.duration)));
  return { bank: { quality, layers, longest }, persistent, fallback: layers.length < count };
}

let generation = 0;
export function loadLuneBank(requestedQuality: LuneQuality, signal?: AbortSignal): Promise<LuneBank> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (snapshot.bank && (snapshot.requestedQuality === requestedQuality || snapshot.bank.quality === requestedQuality)) {
    return Promise.resolve(snapshot.bank);
  }
  return shared(banks, requestedQuality, signal, async active => {
    const current = ++generation;
    const update = (progress: number) => {
      if (current === generation) publish({ status: "loading", progress, requestedQuality });
    };
    update(0);
    const cancelled = () => {
      if (current === generation) publish({ status: "cancelled", progress: 0, requestedQuality });
    };
    active.addEventListener("abort", cancelled, { once: true });
    try {
      const result = await buildBank(requestedQuality, active, update);
      active.throwIfAborted();
      if (current === generation) {
        if (result.bank.quality === "compact") {
          // Other outputs keep their own references until disposed.
          for (const index of order.slice(3)) decoded.delete(index);
        }
        publish({ status: "ready", progress: 1, requestedQuality, ...result });
      }
      return result.bank;
    } catch (error) {
      if (current === generation && !active.aborted) {
        publish({ status: "error", progress: 0, requestedQuality, error: error instanceof Error ? error.message : String(error) });
      }
      throw error;
    } finally {
      active.removeEventListener("abort", cancelled);
      if (banks.get(requestedQuality)?.controller.signal === active) banks.delete(requestedQuality);
    }
  });
}

export function cancelLuneDownload() {
  for (const task of banks.values()) task.controller.abort();
}

/** Drop in-memory references after switching outputs. Existing renders own
 * their bank and in-flight consumers still receive their result. */
export function releaseLuneBank() {
  generation++;
  decoded.clear();
  metadata.clear();
  publish({ status: "idle", progress: 0 });
}

export async function removeLuneBank() {
  cancelLuneDownload();
  banks.clear();
  releaseLuneBank();
  // The separately selectable hall may still be in use with another engine.
  await globalThis.caches?.delete(cacheName(false));
}
