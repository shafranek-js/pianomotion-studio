import { expect, it } from "vitest";
import { makeChannelsAtSampleRate } from "./timeStretch";

it.each([44100, 48000])("keeps the original interpolation phase in bounded %i Hz windows", rate => {
  const channel = Float32Array.from({ length: 1024 }, (_, i) => (i % 23) / 23);
  const buffer = { sampleRate: 44100, numberOfChannels: 1, length: channel.length,
    getChannelData: () => channel } as unknown as AudioBuffer;
  const full = makeChannelsAtSampleRate(buffer, rate);
  const partial = makeChannelsAtSampleRate(buffer, rate, 137, 713);
  expect(partial[0]).toEqual(full[0]!.slice(137, 713));
  expect(partial[1]).toEqual(partial[0]);
  expect(partial[0]!.buffer.byteLength).toBe(576 * 4);
  expect(makeChannelsAtSampleRate(buffer, rate, 713, 2048)[0]).toEqual(full[0]!.slice(713));
});
