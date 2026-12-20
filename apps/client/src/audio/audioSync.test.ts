import { afterEach, describe, expect, it, vi } from "vitest";
import { heardTime, sanitizeAudioSync, syncOutputKey, visualAudioTime } from "./audioSync.ts";
import { DEFAULT_SETTINGS, sanitizeSettings, SettingsSchema } from "../settings/types.ts";

function context(values: Partial<AudioContext> & { sinkId?: string } = {}) {
  return { currentTime: 10, state: "running", outputLatency: 0.1, baseLatency: 0.02, ...values } as AudioContext;
}

afterEach(() => { vi.restoreAllMocks(); });

describe("audible output time", () => {
  it("uses a fresh estimate once including its elapsed time and the master bus", () => {
    vi.spyOn(performance, "now").mockReturnValue(2000);
    const ctx = context({ getOutputTimestamp: () => ({ contextTime: 9.82, performanceTime: 1950 }) });
    expect(heardTime(ctx)).toBeCloseTo(9.864);
    expect(visualAudioTime(ctx, false, 70)).toBeCloseTo(9.794);
    expect(visualAudioTime(ctx, false, -70)).toBeCloseTo(9.934);
    expect(visualAudioTime(ctx, true, 70)).toBeCloseTo(9.93);
    expect(visualAudioTime(ctx, true, -70)).toBeCloseTo(10.07);
  });

  it.each([
    [9.6, 1850], [9.7, 2050], [10, 2000], [1, 2000], [0, 0], [Number.NaN, 1990],
  ])("rejects stale or implausible timestamps %d / %d", (contextTime, performanceTime) => {
    vi.spyOn(performance, "now").mockReturnValue(2000);
    const ctx = context({ getOutputTimestamp: () => ({ contextTime, performanceTime }) });
    expect(heardTime(ctx)).toBeCloseTo(9.894);
  });

  it("falls back to base latency when the device estimate fails", () => {
    expect(heardTime(context({ outputLatency: 0, getOutputTimestamp: () => { throw Error(); } }))).toBeCloseTo(9.974);
    expect(heardTime(context({ outputLatency: NaN, baseLatency: -1 }))).toBeCloseTo(9.994);
    expect(heardTime(context({ state: "suspended" }))).toBeCloseTo(9.894);
  });
});

describe("local audio preferences", () => {
  it("keeps identified and anonymous devices separate and round trips the selected profile", () => {
    const audioSync = {
      selectedProfile: "profile:Desk",
      offsetsMs: { "audio:": 4, "profile:Desk": 23, "audio:device": 56, "midi:device": -80 },
    };
    const { audioSync: stored } = sanitizeSettings(JSON.parse(JSON.stringify({ audioSync })));
    expect(stored).toEqual(audioSync);
    for (const ctx of [context(), context({ sinkId: "" }), context({ sinkId: "default" })]) {
      expect(stored.offsetsMs[syncOutputKey(stored, ctx, false)]).toBe(23);
    }
    const ctx = context({ sinkId: "device" });
    expect(stored.offsetsMs[syncOutputKey(stored, ctx, false)]).toBe(56);
    expect(stored.offsetsMs[syncOutputKey(stored, ctx, true, "device")]).toBe(-80);
    expect(syncOutputKey(stored, ctx, true, "other")).toBe("midi:other");
  });

  it("drops stale profiles and malformed offsets, and clamps finite values", () => {
    expect(sanitizeAudioSync({ selectedProfile: "profile:Missing", offsetsMs: {
      "audio:": -380, "midi:one": 355, "midi:two": 9.7, "profile:": 0, "profile:bad": NaN, invalid: 50,
    } })).toEqual({ selectedProfile: "", offsetsMs: { "audio:": -300, "midi:one": 300, "midi:two": 10 } });
    expect(sanitizeAudioSync({ selectedProfile: { startsWith: true } })).toEqual(DEFAULT_SETTINGS.audioSync);
  });

  it("migrates existing settings with neutral defaults and validates hall and Lune choices", () => {
    const defaults = { soundOutput: "soundfont", luneQuality: "auto", hallEnabled: false,
      pianoHall: 0.25, backingHall: 0.25, audioSync: { selectedProfile: "", offsetsMs: {} } };
    expect(SettingsSchema.parse({})).toMatchObject(defaults);
    expect(sanitizeSettings({})).toMatchObject(defaults);
    expect(sanitizeSettings({ soundOutput: "lune", luneQuality: "full", hallEnabled: true,
      pianoHall: -2, backingHall: 1.5 })).toMatchObject({
      soundOutput: "lune", luneQuality: "full", hallEnabled: true, pianoHall: 0, backingHall: 1,
    });
    expect(sanitizeSettings({ luneQuality: "invalid", hallEnabled: 1, pianoHall: NaN })).toMatchObject(defaults);
  });
});
