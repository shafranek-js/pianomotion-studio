import { describe, expect, it } from "vitest";
import { analyzeScoreHarmony } from "../harmony/harmonyAnalyzer";
import { scoreHarmonyWindows } from "./staffHarmony";
import { TempoTimeline } from "./tempoTimeline";

describe("staff harmony", () => {
  const timeline = TempoTimeline.fromTempoMap([
    { timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 },
    { timeSeconds: 1, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 1 },
  ]);
  const spans = [
    { number: 0, startSeconds: 0, endSeconds: 0.5 }, // pickup
    { number: 1, startSeconds: 0.5, endSeconds: 4 }, // 4 quarters across tempo change
    { number: 2, startSeconds: 4, endSeconds: 7 }, // 3 quarters at new tempo
  ];

  it("uses the musical midpoint of the exact full bar and leaves short bars intact", () => {
    const windows = scoreHarmonyWindows(spans, timeline);
    expect(windows.map(({ measureIndex, startSeconds, endSeconds }) => [measureIndex, startSeconds, endSeconds])).toEqual([
      [0, 0, 0.5], [1, 0.5, 2], [1, 2, 4], [2, 4, 7],
    ]);
    const chords = [
      { pitches: [60, 64, 67], startSeconds: 0.5, endSeconds: 2 },
      { pitches: [55, 59, 62], startSeconds: 2, endSeconds: 4 },
      { pitches: [60, 64, 67], startSeconds: 4, endSeconds: 7 },
    ];
    const notes = chords.flatMap(({ pitches, startSeconds, endSeconds }) =>
      pitches.map((pitch) => ({ pitch, startSeconds, endSeconds })));
    const labels = analyzeScoreHarmony(notes, windows);
    expect(labels.map(({ measureIndex, startFraction, symbol }) => [measureIndex, startFraction, symbol])).toEqual([
      [1, 0, "C"], [1, 0.5, "G"], [2, 0, "C"],
    ]);
    expect(labels.every(({ numeral }) => numeral !== null)).toBe(true);
  });

  it("merges identical halves within a bar and rejects overlapping measure spans", () => {
    const notes = [60, 64, 67].map((pitch) => ({ pitch, startSeconds: 0.5, endSeconds: 4 }));
    const windows = scoreHarmonyWindows(spans, timeline);
    expect(analyzeScoreHarmony(notes, windows)).toMatchObject([
      { measureIndex: 1, startSeconds: 0.5, endSeconds: 4, widthFraction: 1, symbol: "C" },
    ]);
    const overlapping = scoreHarmonyWindows([...spans, { number: 3, startSeconds: 5, endSeconds: 8 }], timeline);
    expect(analyzeScoreHarmony(notes, overlapping)).toEqual([]);
  });
});
