// @ts-expect-error The Node-only asset test runs in Vitest, outside the browser app's type environment.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelLuneDownload, getLuneStatus, loadLuneBank, removeLuneBank, resolveLuneQuality } from "./bank.ts";

function fixture() {
  const decodeAudioData = vi.fn(async () => ({ duration: 445.44 }));
  vi.stubGlobal("OfflineAudioContext", class { decodeAudioData = decodeAudioData; });
  vi.stubGlobal("navigator", { deviceMemory: 8 });
  const fetch = vi.fn(async (url: URL) => {
    const name = url.pathname.split("/").pop()!;
    const bytes = readFileSync(new URL(`../../../public/lune/${name}`, import.meta.url));
    return new Response(new Uint8Array(bytes));
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, decodeAudioData };
}

afterEach(async () => {
  await removeLuneBank();
  vi.unstubAllGlobals();
});

describe("Lune II bank", () => {
  it("verifies the shipped Compact and Full assets, shares decodes, and drops extra layers on downgrade", async () => {
    const { fetch, decodeAudioData } = fixture();
    const [a, b] = await Promise.all([loadLuneBank("compact"), loadLuneBank("compact")]);
    expect(a).toBe(b);
    expect(a.layers.map(layer => layer.keys[0].velocity)).toEqual([18, 68, 115]);
    expect(a.layers[0].keys[0].offset).toBeCloseTo(1105 / 48000, 6);
    const full = await loadLuneBank("full");
    expect(full.layers[2]).toBe(a.layers[1]);
    expect(full.layers.every(layer => layer.keys.length === 88)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(decodeAudioData).toHaveBeenCalledTimes(5);
    await loadLuneBank("compact");
    expect((await loadLuneBank("full")).layers[1]).not.toBe(full.layers[1]);
    expect(decodeAudioData).toHaveBeenCalledTimes(7);
  });

  it("rejects tampered bytes, permits retry and limits Auto to Compact on low or unknown device memory", async () => {
    const { fetch } = fixture();
    fetch.mockResolvedValueOnce(new Response(new Uint8Array(425406)));
    await expect(loadLuneBank("compact")).rejects.toThrow("Integrity");
    expect(getLuneStatus().status).toBe("error");
    expect(resolveLuneQuality("auto")).toBe("full");
    vi.stubGlobal("navigator", { deviceMemory: 4 });
    expect(resolveLuneQuality("auto")).toBe("compact");
    vi.stubGlobal("navigator", {});
    expect((await loadLuneBank("auto")).quality).toBe("compact");
    expect(getLuneStatus().status).toBe("ready");
  });

  it("falls back to the completed Compact layers for Auto only", async () => {
    const { decodeAudioData } = fixture();
    decodeAudioData.mockImplementation(async () => {
      if (decodeAudioData.mock.calls.length > 3) throw new Error("No memory");
      return { duration: 445.395 };
    });
    const bank = await loadLuneBank("auto");
    expect(bank.quality).toBe("compact");
    expect(getLuneStatus().fallback).toBe(true);
    await expect(loadLuneBank("full")).rejects.toThrow("No memory");
  });

  it("separates consumer aborts from cancelling the shared download", async () => {
    const { fetch } = fixture();
    let start!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    fetch.mockImplementationOnce(() => {
      start();
      return new Promise(() => {});
    });
    const owner = new AbortController();
    const first = loadLuneBank("compact", owner.signal);
    const second = loadLuneBank("compact");
    await started;
    owner.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(getLuneStatus().status).toBe("loading");
    cancelLuneDownload();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect(getLuneStatus().status).toBe("cancelled");
    expect(fetch).toHaveBeenCalledOnce();
  });
});
