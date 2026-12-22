import { describe, expect, it } from "vitest";
import {
  computeEffectiveMetronomeVolume,
  METRONOME_TIMBRES,
  playMetronomeClick,
} from "./metronomeAudio";
import { sanitizeSettings } from "../settings/types";

describe("metronomeAudio", () => {
  it("computes effective metronome volume with mute guard and soft-piano floor", () => {
    expect(computeEffectiveMetronomeVolume(0, 0.8)).toBe(0);
    expect(computeEffectiveMetronomeVolume(0.8, 0)).toBe(0);
    expect(computeEffectiveMetronomeVolume(0.8, 0.65)).toBeGreaterThan(0.2);
    expect(computeEffectiveMetronomeVolume(1.0, 1.0)).toBeCloseTo(0.65, 5);
    // Low piano volume still keeps metronome audible via 0.35 floor
    expect(computeEffectiveMetronomeVolume(0.1, 1.0)).toBeCloseTo(0.35 * 0.65, 5);
  });

  it("handles all timbres safely in non-browser Node environments", () => {
    for (const timbre of METRONOME_TIMBRES) {
      expect(() => playMetronomeClick({ accent: true, volume: 0.4, timbre })).not.toThrow();
      expect(() => playMetronomeClick({ accent: false, volume: 0, timbre })).not.toThrow();
    }
  });

  it("sanitizes metronomeVolume and metronomeTimbre in settings", () => {
    const valid = sanitizeSettings({ metronomeVolume: 0.9, metronomeTimbre: "woodblock" });
    expect(valid.metronomeVolume).toBe(0.9);
    expect(valid.metronomeTimbre).toBe("woodblock");

    const invalid = sanitizeSettings({ metronomeVolume: 5, metronomeTimbre: "invalid" as never });
    expect(invalid.metronomeVolume).toBe(1);
    expect(invalid.metronomeTimbre).toBe("classic");
  });
});
