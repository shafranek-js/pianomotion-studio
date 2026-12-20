import { describe, expect, it, vi } from "vitest";
import { LunePerformanceOutput, type LuneBank } from "./index.ts";

function fixture() {
  function makeGain() {
    return {
      gain: { value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(), disconnect: vi.fn(),
    };
  }
  function makeSource() {
    return {
      buffer: null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
      onended: null as (() => void) | null,
    };
  }
  const sources: ReturnType<typeof makeSource>[] = [];
  const gains: ReturnType<typeof makeGain>[] = [];
  const bank: LuneBank = {
    quality: "compact", longest: 5,
    layers: [18, 68, 115].map(velocity => ({
      buffer: { duration: 500 } as AudioBuffer,
      keys: Array.from({ length: 88 }, (_, i) => ({
        velocity, offset: i * 5, duration: 5, gain: 0.1, levels: Array.from({ length: 127 }, (_, i) => i - 67),
      })),
    })),
  };
  const ctx = {
    currentTime: 10, destination: {},
    createBufferSource: () => { const source = makeSource(); sources.push(source); return source; },
    createGain: () => { const gain = makeGain(); gains.push(gain); return gain; },
  };
  const output = new LunePerformanceOutput(bank, { audioContext: ctx as unknown as BaseAudioContext });
  return { output, sources, gains, ctx, bank };
}

describe("Lune II Live", () => {
  it("resumes inside the sample and only changes the layer on a new strike", () => {
    const { output, sources, bank } = fixture();
    const note = { noteId: "held", pitch: 60, velocity: 68, keyState: "down" as const,
      heldBySostenuto: false, sustainedBySustain: false, softPedalAtPress: false };
    output.restoreState({
      pedals: { sustain: false, sostenuto: false, soft: false },
      voices: [{ ...note, elapsedSeconds: 2 }, { ...note, noteId: "expired", elapsedSeconds: 5 }],
    });
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledWith(10, 197, 3);
    output.setHammerVoicing("warm");
    output.noteOn("new", 62, 68);
    expect(sources[0].buffer).toBe(bank.layers[1].buffer);
    expect(sources[1].buffer).toBe(bank.layers[0].buffer);
    output.setHammerVoicing("brilliant");
    output.noteOn("bright", 64, 18);
    expect(sources[2].buffer).toBe(bank.layers[2].buffer);
  });
  it("uses the current time for live keys, maps the entire keyboard and releases repeated pitches by note ID", () => {
    const { output, sources, gains, bank } = fixture();
    output.noteOn("one", 21, 18, 0);
    output.noteOn("two", 21, 68, 0);
    output.noteOn("three", 108, 127, 0);
    output.noteOn("invalid", 109, 127, 0);
    expect(sources).toHaveLength(3);
    expect(sources.map(node => node.buffer)).toEqual(bank.layers.map(layer => layer.buffer));
    expect(sources[0].start).toHaveBeenCalledWith(10, 0, 5);
    expect(sources[2].start).toHaveBeenCalledWith(10, 435, 5);
    expect(gains[1].gain.value).toBeCloseTo(0.1);
    output.noteOff("two", undefined, 0);
    expect(sources[0].stop).not.toHaveBeenCalled();
    expect(sources[1].stop).toHaveBeenCalled();
    output.noteOff("three", undefined, 0);
    expect(sources[2].stop).not.toHaveBeenCalled(); // undamped high register
    output.panic();
    expect(sources.every(node => node.disconnect.mock.calls.length === 1)).toBe(true);
    output.dispose();
    output.noteOn("after", 60, 90, 0);
    expect(sources).toHaveLength(3);
  });

  it("captures only keys down at CC66 and transfers released voices to CC64", () => {
    const { output, gains } = fixture();
    output.noteOn("captured", 60, 68, 0);
    output.pedal(66, 127, 0);
    output.noteOn("later", 60, 68, 0);
    output.noteOff("captured", 60, 0);
    output.noteOff("later", 60, 0);
    expect(gains[0].gain.setTargetAtTime).not.toHaveBeenCalled();
    expect(gains[1].gain.setTargetAtTime).toHaveBeenCalledOnce();
    output.pedal(64, 127, 0);
    output.pedal(66, 0, 0);
    expect(gains[0].gain.setTargetAtTime).not.toHaveBeenCalled();
    output.pedal(64, 0, 11);
    expect(gains[0].gain.setTargetAtTime).toHaveBeenCalledWith(0, 11, expect.any(Number));
  });

  it("reschedules pedal releases and loop lookahead without replaying the sounding attack", () => {
    const { output, sources, gains, ctx } = fixture();
    output.pedal(64, 127, 0);
    output.noteOn("held", 60, 68, 0);
    output.noteOff("held", 60, 10.1);
    output.pedal(64, 0, 11);
    output.noteOn("loop", 60, 68, 11);
    ctx.currentTime = 10.2;
    output.cancelScheduledFutureEvents(10.2);
    expect(sources[1].disconnect).toHaveBeenCalled();
    expect(gains[0].gain.cancelScheduledValues).toHaveBeenCalledWith(11);
    expect(sources[0].stop).toHaveBeenLastCalledWith(15);
    output.pedal(64, 0, 12);
    expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 12, expect.any(Number));
    expect(sources[0].start).toHaveBeenCalledOnce();
  });

  it("does not apply scheduled soft pedal changes to earlier live events", () => {
    const { output, gains, ctx } = fixture();
    output.pedal(67, 127, 10.5);
    output.noteOn("live", 60, 68, 0);
    ctx.currentTime = 11;
    output.noteOn("next", 60, 68, 0);
    expect(gains[0].gain.value).toBeCloseTo(0.1);
    expect(gains[1].gain.value).toBeLessThan(gains[0].gain.value);
  });

  it("restores soft-at-press and sostenuto capture independently of current soft pedal", () => {
    const { output, gains } = fixture();
    output.restoreState({
      pedals: { sustain: false, sostenuto: true, soft: false },
      voices: [{ noteId: "held", pitch: 60, velocity: 68, keyState: "up",
        heldBySostenuto: true, sustainedBySustain: false, softPedalAtPress: true }],
    });
    output.noteOn("next", 60, 68, 0);
    output.pedal(66, 0, 0);
    expect(gains[0].gain.value).toBeLessThan(gains[1].gain.value);
    expect(gains[0].gain.setTargetAtTime).toHaveBeenCalledOnce();
    expect(gains[1].gain.setTargetAtTime).not.toHaveBeenCalled();
  });
});
