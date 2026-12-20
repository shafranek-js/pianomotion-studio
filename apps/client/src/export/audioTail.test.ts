import { describe, expect, it } from "vitest";
import type { PerformancePlan, SongDocument } from "@handthesia/contracts";
import { mixEndSeconds, trimMixTail } from "./audioTail";
import { alignVideoToAudio, calculateExportTiming } from "./videoDimensions";
import { MemoryAudioBuffer, normalizeAudioBuffer } from "./offlineAudioRenderer";

describe("automatic mix tail", () => {
  it("uses the last enabled instrument release, including a pedal beyond the document", () => {
    const source = {
      document: { durationSeconds: 1 } as SongDocument,
      performancePlan: { events: [{ timeSeconds: 1.25, type: "pedal", controller: 64, value: 0 }] } as PerformancePlan,
      accompanimentPlan: {
        events: [], tracks: [], notes: [{
          noteId: "n", trackId: "strings", pitch: 62, velocity: 100, program: 48, startSeconds: 1, endSeconds: 3,
        }],
      },
    };
    expect(mixEndSeconds(source)).toBe(3);
    expect(mixEndSeconds({ ...source, accompanimentEnabled: false })).toBe(1.25);
    expect(mixEndSeconds({ ...source, accompanimentVolume: 0 })).toBe(1.25);
  });

  it("keeps a minimum 1.5 s, then counts 300 ms from the last sample above -60 dBFS on either channel", () => {
    const buffer = new MemoryAudioBuffer(2, 11000, 1000);
    buffer.getChannelData(1)[9800] = 0.001;
    expect(trimMixTail(buffer, 1).length).toBe(2500);
    expect(trimMixTail(buffer, 1.55 + 0.1).length).toBe(3150);
    buffer.getChannelData(0)[3700] = -0.0011;
    buffer.getChannelData(1)[4700] = 0.0011;
    const trimmed = trimMixTail(buffer, 1);
    expect(trimmed.length).toBe(5001);
    expect(trimmed.getChannelData(1)).toHaveLength(5001);
    expect(trimmed.getChannelData(1)[4700]).toBeCloseTo(0.0011, 6);
  });

  it.each([30, 60])("rounds video up to a complete frame at %i fps without shifting lead-in", fps => {
    const timing = calculateExportTiming(-2, 1, 0.5, 1.5, fps);
    const exact = alignVideoToAudio(timing, { length: 44100 * 8, sampleRate: 44100 });
    expect(exact.totalFrames).toBe(8 * fps);
    const partial = alignVideoToAudio(timing, { length: 44100 * 8 + 1, sampleRate: 44100 });
    expect(partial).toMatchObject({ startTime: -2, speed: 0.5, totalFrames: 8 * fps + 1 });
    expect(partial.durationSeconds).toBeCloseTo(8 + 1 / fps, 9);
  });

  it("measures after normalization and fades exactly the final 100 ms at the 10 s cap", () => {
    const buffer = new MemoryAudioBuffer(2, 11000, 1000);
    buffer.getChannelData(0)[7000] = 0.0002;
    normalizeAudioBuffer(buffer);
    expect(trimMixTail(buffer, 1).length).toBe(7301);
    for (let ch = 0; ch < 2; ch++) buffer.getChannelData(ch).fill(0.5);
    expect(trimMixTail(buffer, 1).length).toBe(11000);
    for (let ch = 0; ch < 2; ch++) {
      expect(buffer.getChannelData(ch)[10900]).toBe(0.5);
      expect(buffer.getChannelData(ch)[10950]).toBeCloseTo(0.2475, 4);
      expect(buffer.getChannelData(ch)[10999]).toBe(0);
    }
  });
});
