import { expect, test } from "@playwright/test";

test("the two sends share one real room and a zero send stays dry", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?empty=true");
  const results = await page.evaluate(async () => {
    const moduleUrl = "/src/audio/hallMix.ts";
    const { createHallMix } = await import(moduleUrl);
    const render = async (pianoHall: number, backingHall: number, input: "piano" | "backing") => {
      const rate = 44100;
      const context = new OfflineAudioContext(2, rate * 4, rate);
      const mix = await createHallMix(context, context.destination, { hallEnabled: true, pianoHall, backingHall });
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 128, rate);
      source.buffer.getChannelData(0)[0] = 0.5;
      source.connect(mix[input]);
      source.start();
      const rendered = await context.startRendering();
      mix.dispose();
      const left = rendered.getChannelData(0);
      const right = rendered.getChannelData(1);
      let energy = 0;
      for (let i = 1; i < rendered.length; i++) energy += left[i]! ** 2 + right[i]! ** 2;
      return { energy, attack: left[0] };
    };
    return [
      await render(0, 1, "piano"), await render(1, 0, "backing"),
      await render(1, 0, "piano"), await render(0, 1, "backing"),
      await render(0.5, 0, "piano"),
    ];
  });
  for (const dry of results.slice(0, 2)) {
    expect(dry.attack).toBeCloseTo(0.5);
    expect(dry.energy).toBeLessThan(1e-10);
  }
  expect(results[2]!.energy).toBeGreaterThan(1e-8);
  expect(results[3]!.energy / results[2]!.energy).toBeCloseTo(1, 3);
  expect(results[4]!.energy / results[2]!.energy).toBeCloseTo(0.25, 3);
});
