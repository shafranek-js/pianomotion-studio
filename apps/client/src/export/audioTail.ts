import type { AccompanimentPlan } from "../audio/accompaniment";
import type { PerformancePlan, SongDocument } from "@handthesia/contracts";
import { VIDEO_TAIL_S } from "./videoDimensions";
import type { AudioBufferLike } from "./wavEncoder";

export const MAX_TAIL_SECONDS = 10;
const THRESHOLD = Math.fround(10 ** (-60 / 20));
const SILENCE_SECONDS = 0.3;
const CAP_FADE_SECONDS = 0.1;

export function audibleBacking(source: {
  accompanimentPlan?: AccompanimentPlan | null;
  accompanimentEnabled?: boolean;
  accompanimentVolume?: number;
}): AccompanimentPlan | null {
  return source.accompanimentEnabled !== false && (source.accompanimentVolume ?? 1) > 0 &&
    source.accompanimentPlan?.notes.length ? source.accompanimentPlan : null;
}

export function mixEndSeconds(source: Parameters<typeof audibleBacking>[0] & {
  document: SongDocument;
  performancePlan?: PerformancePlan | null;
}): number {
  const end = Math.max(source.document.durationSeconds, source.performancePlan?.events.at(-1)?.timeSeconds ?? 0);
  return audibleBacking(source)?.notes.reduce((last, note) => Math.max(last, note.endSeconds), end) ?? end;
}

/** Measure normalized stereo PCM before master attenuation. Keep the final audible sample. */
export function trimMixTail(buffer: AudioBufferLike, releaseSeconds: number): AudioBufferLike {
  const { length, sampleRate, numberOfChannels } = buffer;
  // Quantize the release once to the PCM clock. Floating point sums such as
  // 1.55 + 0.1 + 1.5 could otherwise introduce an extra sample (and video frame).
  const minimum = Math.round(releaseSeconds * sampleRate) + Math.ceil(VIDEO_TAIL_S * sampleRate);
  const silence = Math.ceil(SILENCE_SECONDS * sampleRate);
  let required = minimum;
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const samples = buffer.getChannelData(ch);
    for (let i = length - 1; i >= required - silence; i--) {
      if (Math.abs(samples[i]!) > THRESHOLD) {
        required = i + 1 + silence;
        break;
      }
    }
  }
  if (required >= length) {
    const count = Math.min(length, Math.ceil(CAP_FADE_SECONDS * sampleRate));
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const samples = buffer.getChannelData(ch);
      for (let i = 0; i < count; i++) samples[length - 1 - i]! *= i / Math.max(1, count - 1);
    }
    return buffer;
  }
  // Avoid a second full PCM allocation for long performances.
  return {
    length: required, sampleRate, numberOfChannels,
    getChannelData: (channel) => buffer.getChannelData(channel).subarray(0, required),
  };
}
