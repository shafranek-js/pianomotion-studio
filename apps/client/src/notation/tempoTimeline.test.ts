import { describe, expect, it } from "vitest";
import type { TempoChange } from "@handthesia/contracts";
import { TempoTimeline } from "./tempoTimeline";

describe("TempoTimeline", () => {
  it("handles empty or missing tempoMap using fallbackBpm", () => {
    const empty = TempoTimeline.fromTempoMap([], 120);
    expect(empty.initialBpm).toBeCloseTo(120, 6);
    expect(empty.bpmAtSeconds(0)).toBeCloseTo(120, 6);
    expect(empty.bpmAtSeconds(10)).toBeCloseTo(120, 6);
    expect(empty.secondsToQuarters(0)).toBe(0);
    expect(empty.secondsToQuarters(-2)).toBe(0);
    expect(empty.secondsToQuarters(2.0)).toBeCloseTo(4.0, 6);
    expect(empty.quartersToSeconds(4.0)).toBeCloseTo(2.0, 6);
    expect(empty.quartersToSeconds(-1)).toBe(0);

    const nullMap = TempoTimeline.fromTempoMap(null, 90);
    expect(nullMap.initialBpm).toBeCloseTo(90, 6);
    expect(nullMap.secondsToQuarters(2.0)).toBeCloseTo(3.0, 6);
    expect(nullMap.quartersToSeconds(3.0)).toBeCloseTo(2.0, 6);
  });

  it("handles constant tempo from tempoMap", () => {
    const tempoMap: TempoChange[] = [
      { timeSeconds: 0, microsecondsPerQuarterNote: 600_000, eventOrdinal: 0 }, // 100 BPM
    ];
    const timeline = TempoTimeline.fromTempoMap(tempoMap, 120);
    expect(timeline.initialBpm).toBeCloseTo(100, 6);
    expect(timeline.secondsToQuarters(3.0)).toBeCloseTo(5.0, 6);
    expect(timeline.quartersToSeconds(5.0)).toBeCloseTo(3.0, 6);
  });

  it("integrates piecewise tempo changes 120 -> 60 -> 180 BPM and preserves round-trip accuracy", () => {
    // 0..2s @ 120 BPM (500_000 us/q) -> 4 quarters
    // 2..6s @ 60 BPM (1_000_000 us/q) -> +4 quarters (total 8 quarters at t=6s)
    // 6..inf @ 180 BPM (333_333 us/q -> ~180.00018 BPM) -> +3 quarters per second
    const tempoMap: TempoChange[] = [
      { timeSeconds: 6, microsecondsPerQuarterNote: 333_333, eventOrdinal: 2 },
      { timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 },
      { timeSeconds: 2, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 1 },
    ];
    const timeline = TempoTimeline.fromTempoMap(tempoMap, 120);

    expect(timeline.initialBpm).toBeCloseTo(120, 6);
    expect(timeline.bpmAtSeconds(1.0)).toBeCloseTo(120, 6);
    expect(timeline.bpmAtSeconds(2.0)).toBeCloseTo(60, 6);
    expect(timeline.bpmAtSeconds(5.5)).toBeCloseTo(60, 6);
    expect(timeline.bpmAtSeconds(6.0)).toBeCloseTo(60_000_000 / 333_333, 4);

    expect(timeline.secondsToQuarters(1.0)).toBeCloseTo(2.0, 6);
    expect(timeline.secondsToQuarters(2.0)).toBeCloseTo(4.0, 6);
    expect(timeline.secondsToQuarters(4.0)).toBeCloseTo(6.0, 6);
    expect(timeline.secondsToQuarters(6.0)).toBeCloseTo(8.0, 6);
    expect(timeline.secondsToQuarters(7.0)).toBeCloseTo(8.0 + 1_000_000 / 333_333, 6);

    // Monotonicity & round-trip across boundaries and interior points
    const sampleTimes = [0, 0.25, 1.5, 2.0, 2.001, 3.7, 6.0, 6.5, 9.25, 15.0];
    let prevQ = -1;
    for (const t of sampleTimes) {
      const q = timeline.secondsToQuarters(t);
      expect(q).toBeGreaterThanOrEqual(prevQ);
      expect(timeline.quartersToSeconds(q)).toBeCloseTo(t, 6);
      prevQ = q;
    }
  });

  it("deduplicates simultaneous tempo changes by keeping the last eventOrdinal", () => {
    const tempoMap: TempoChange[] = [
      { timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 },
      { timeSeconds: 2, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 1 }, // 60 BPM (overridden)
      { timeSeconds: 2, microsecondsPerQuarterNote: 250_000, eventOrdinal: 3 }, // 240 BPM (wins)
      { timeSeconds: 2, microsecondsPerQuarterNote: 750_000, eventOrdinal: 2 }, // 80 BPM (overridden)
    ];
    const timeline = TempoTimeline.fromTempoMap(tempoMap, 120);
    expect(timeline.segments.length).toBe(2);
    expect(timeline.bpmAtSeconds(2.5)).toBeCloseTo(240, 6);
    expect(timeline.secondsToQuarters(3.0)).toBeCloseTo(8.0, 6);
  });

  it("uses fallbackBpm before first tempo change when first event starts after 0", () => {
    const tempoMap: TempoChange[] = [
      { timeSeconds: 2.0, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 0 }, // 60 BPM at t=2s
    ];
    const timeline = TempoTimeline.fromTempoMap(tempoMap, 120);
    expect(timeline.initialBpm).toBeCloseTo(120, 6);
    expect(timeline.bpmAtSeconds(1.0)).toBeCloseTo(120, 6);
    expect(timeline.bpmAtSeconds(2.0)).toBeCloseTo(60, 6);
    expect(timeline.secondsToQuarters(2.0)).toBeCloseTo(4.0, 6);
    expect(timeline.secondsToQuarters(4.0)).toBeCloseTo(6.0, 6);
    expect(timeline.quartersToSeconds(5.0)).toBeCloseTo(3.0, 6);
  });

  it("snaps near-zero first tempo event (<= 1e-6s) to t=0", () => {
    const tempoMap: TempoChange[] = [
      { timeSeconds: 5e-7, microsecondsPerQuarterNote: 750_000, eventOrdinal: 0 }, // 80 BPM
    ];
    const timeline = TempoTimeline.fromTempoMap(tempoMap, 120);
    expect(timeline.segments.length).toBe(1);
    expect(timeline.initialBpm).toBeCloseTo(80, 6);
  });
});
