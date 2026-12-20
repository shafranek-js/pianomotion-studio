import { describe, expect, it } from "vitest";
import { normalizePedalValue } from "./pedalValues.ts";

describe("continuous pedal value handling", () => {
  it("preserves CC64 depth and event values when continuous mode is enabled", () => {
    expect(normalizePedalValue(64, 37, true)).toBe(37);
    expect(normalizePedalValue(64, 91, true)).toBe(91);
  });

  it("reduces only CC64 to the MIDI damper threshold when disabled", () => {
    expect(normalizePedalValue(64, 63, false)).toBe(0);
    expect(normalizePedalValue(64, 64, false)).toBe(127);
    expect(normalizePedalValue(66, 37, false)).toBe(37);
    expect(normalizePedalValue(67, 91, false)).toBe(91);
  });
});
