import { describe, expect, it, vi } from "vitest";
import { createPlaybackClock } from "./playbackClock";

describe("PlaybackClock", () => {
  it("stores initial time, notifies subscribers on change, and deduplicates identical values", () => {
    const clock = createPlaybackClock(-2);
    expect(clock.getTime()).toBe(-2);

    const listener = vi.fn();
    const unsub = clock.subscribe(listener);

    clock.setTime(-2);
    expect(listener).not.toHaveBeenCalled();

    clock.setTime(1.5);
    expect(clock.getTime()).toBe(1.5);
    expect(listener).toHaveBeenCalledTimes(1);

    clock.setTime(1.5);
    expect(listener).toHaveBeenCalledTimes(1);

    unsub();
    clock.setTime(3.25);
    expect(clock.getTime()).toBe(3.25);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
