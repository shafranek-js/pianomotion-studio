import { afterEach, describe, expect, it, vi } from "vitest";
import type { PerformancePlan, SongDocument } from "@handthesia/contracts";
import { prepareBlockAudio } from "./blockAudio";
import { renderOfflineAudio, synthesizeNotesToBuffer } from "./offlineAudioRenderer";

const document = { durationSeconds: 61 } as SongDocument;
const plan = {
  events: [
    { type: "press", timeSeconds: 0, noteId: "held", pitch: 69, velocity: 100 },
    { type: "release", timeSeconds: 60.5, noteId: "held" },
    { type: "press", timeSeconds: 59.98, noteId: "seam", pitch: 72, velocity: 110 },
    { type: "release", timeSeconds: 60.5, noteId: "seam" },
  ],
} as PerformancePlan;

function options(durationSeconds: number, volume = 0.8) {
  return {
    document,
    performancePlan: plan,
    speed: 1,
    startTime: 0,
    durationSeconds,
    sampleRate: 1000,
    volume,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("block audio preparation", () => {
  it("keeps samples continuous across 60 second render windows and normalizes globally", async () => {
    vi.stubGlobal("navigator", {});
    const prepared = await prepareBlockAudio(options(61));
    const reference = synthesizeNotesToBuffer(document, plan, 0, 1, 61, 1000, 0.8);

    expect(prepared.length).toBe(61_000);
    const seam = await prepared.read(59_995, 60_005);
    for (let channel = 0; channel < 2; channel++) {
      const expected = reference.getChannelData(channel).subarray(59_995, 60_005);
      const actual = seam.getChannelData(channel);
      for (let frame = 0; frame < actual.length; frame++) {
        expect(Math.abs(actual[frame]! - expected[frame]!)).toBeLessThan(1e-7);
      }
    }
    expect(Math.max(...seam.getChannelData(0).map(Math.abs))).toBeGreaterThan(0.001);
    await prepared.dispose();
  });

  it("zero pads reads beyond the output and applies mute after normalization", async () => {
    vi.stubGlobal("navigator", {});
    const prepared = await prepareBlockAudio({ ...options(0.1, 0), performancePlan: null });
    const tail = await prepared.read(95, 105);

    expect(tail.length).toBe(10);
    expect(tail.getChannelData(0)).toEqual(new Float32Array(10));
    expect(tail.getChannelData(1)).toEqual(new Float32Array(10));
    await prepared.dispose();
  });

  it("rejects reads larger than a half second", async () => {
    vi.stubGlobal("navigator", {});
    const prepared = await prepareBlockAudio({ ...options(1), performancePlan: null });
    await expect(prepared.read(0, 501)).rejects.toThrow(/half-second/);
    await prepared.dispose();
  });

  it("matches the measured natural tail length of the full renderer", async () => {
    vi.stubGlobal("navigator", {});
    const shortDocument = { durationSeconds: 0.1 } as SongDocument;
    const shortPlan = {
      events: [
        { type: "press", timeSeconds: 0, noteId: "tail", pitch: 60, velocity: 100 },
        { type: "release", timeSeconds: 0.1, noteId: "tail" },
      ],
    } as PerformancePlan;
    const common = {
      document: shortDocument,
      performancePlan: shortPlan,
      speed: 1,
      startTime: 0,
      durationSeconds: 0.1,
      sampleRate: 1000,
      volume: 0.8,
      autoTail: true,
      createWav: false as const,
    };
    const full = await renderOfflineAudio(common);
    const blocked = await prepareBlockAudio(common);

    expect(blocked.length).toBe(full.audioBuffer.length);
    const first = await blocked.read(0, Math.min(blocked.length, 100));
    const expected = full.audioBuffer.getChannelData(0).subarray(0, first.length);
    for (let frame = 0; frame < first.length; frame++) {
      expect(Math.abs(first.getChannelData(0)[frame]! - expected[frame]!)).toBeLessThan(1e-6);
    }
    await blocked.dispose();
  });
});
