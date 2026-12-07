import { useSyncExternalStore } from "react";

export interface PlaybackClock {
  getTime(): number;
  setTime(timeSeconds: number): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Lightweight pub/sub clock for high-frequency transport time updates.
 * Allows leaf UI controls (scrubber, time readout, chord ribbon, waveform)
 * to subscribe independently without re-rendering the entire PianoPlayer tree.
 */
export function createPlaybackClock(initialTimeSeconds = 0): PlaybackClock {
  let current = initialTimeSeconds;
  const listeners = new Set<() => void>();

  return {
    getTime(): number {
      return current;
    },
    setTime(timeSeconds: number): void {
      if (Object.is(current, timeSeconds)) return;
      current = timeSeconds;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function usePlaybackTime(clock: PlaybackClock): number {
  return useSyncExternalStore(clock.subscribe, clock.getTime, clock.getTime);
}
