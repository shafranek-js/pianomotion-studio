import { test, expect } from "@playwright/test";

async function installLessonMidi(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    const input = {
      id: "lesson",
      name: "Lesson keys",
      manufacturer: "Test",
      state: "connected",
      type: "input",
      onmidimessage: null as
        | ((event: { data: Uint8Array; timeStamp: number }) => void)
        | null,
    };
    const access = Object.assign(new EventTarget(), {
      inputs: new Map([[input.id, input]]),
      outputs: new Map(),
      onstatechange: null,
    });
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: async () => access,
    });
    Object.assign(window, {
      lessonKey: (pitch: number) => {
        for (const status of [144, 128])
          input.onmidimessage?.({
            data: new Uint8Array([status, pitch, 90]),
            timeStamp: performance.now(),
          });
      },
    });
  });
}

test("Blues Piano downloads on demand and resumes a manually completed Swing lesson", async ({
  page,
}) => {
  test.setTimeout(300000);
  await installLessonMidi(page);
  let downloads = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/courses/blues.pmcourse")) downloads++;
  });
  await page.goto("/");
  const learn = page
    .getByRole("button", { name: "Learn", exact: true })
    .first();
  await learn.click({ timeout: 120000 });
  const dialog = page.locator("dialog.learn");
  expect(downloads).toBe(0);
  await dialog.getByRole("button", { name: "Download", exact: true }).click();
  await expect(dialog.locator("details")).toHaveCount(15, { timeout: 30000 });
  expect(downloads).toBe(1);
  await expect(dialog.locator(".learn-entry")).toHaveCount(69);
  await dialog.locator(".learn-entry").nth(2).click();
  const panel = page.locator("aside.learn-panel");
  await expect(panel).toBeVisible({ timeout: 60000 });
  await panel.getByText("60 BPM", { exact: true }).click();
  await expect(panel.getByText("60 BPM", { exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
    { timeout: 60000 },
  );
  await page.getByRole("button", { name: "Focus mode", exact: true }).click();
  await expect(panel).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
  await page.getByRole("button", { name: "Connect MIDI", exact: true }).click();
  await page.getByRole("button", { name: "2D", exact: true }).click();
  const play = async (wrong: boolean) =>
    page.evaluate((miss) => {
      const key = (
        window as unknown as Window & { lessonKey: (pitch: number) => void }
      ).lessonKey;
      if (miss) key(61);
      for (let i = 0; i < 64; i++) {
        key(60);
      }
    }, wrong);
  await play(false);
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Restart from beginning", exact: true })
    .click();
  await play(true);
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible();
  await panel.getByText("Complete manually").click();
  await expect(panel.getByText("3 / 3", { exact: true })).toBeVisible();
  const advance = panel.locator(".learn-advance");
  await expect(advance).toContainText("80 BPM");
  await advance.click();
  await expect(panel.getByText("80 BPM", { exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 60000 });
  await expect(panel.getByText("0 / 3", { exact: true })).toBeVisible();
  await expect(advance).toHaveCount(0);
  await panel.getByText("60 BPM", { exact: true }).click();
  await expect(panel.getByText("3 / 3", { exact: true })).toBeVisible({ timeout: 60000 });
  await panel.locator("select").selectOption("ru");
  await panel.getByText("Закрыть", { exact: true }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  await learn.click({ timeout: 120000 });
  await dialog.getByText("Продолжить", { exact: true }).click();
  await expect(panel.getByText("3 / 3", { exact: true })).toBeVisible({
    timeout: 60000,
  });
  await expect(panel.getByText("60 BPM", { exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(downloads).toBe(1);
});
test("Blues Piano assigns Scale Patterns, bass and coordination to the intended hands", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Learn", exact: true })
    .first()
    .click({ timeout: 120000 });
  const catalog = page.locator("dialog.learn");
  await catalog.getByText("Download", { exact: true }).click();
  const panel = page.locator("aside.learn-panel");
  for (const [moduleIndex, index, hand] of [
    [3, 4, "Right hand"],
    [2, 0, "Left hand"],
    [0, 5, "Both hands"],
  ] as const) {
    const module = catalog.locator("details").nth(moduleIndex);
    if (!(await module.evaluate((el) => el.hasAttribute("open"))))
      await module.locator("summary").click();
    await module.locator(".learn-entry").nth(index).click();
    await expect(panel.locator(".learn-hand")).toHaveText(hand, {
      timeout: 60000,
    });
    const expected = hand === "Both hands" ? ["left", "right"] : [hand === "Right hand" ? "right" : "left"];
    await expect.poll(() => page.evaluate(() => {
      const result = window.__playerSnapshot?.result;
      return [result?.document?.notes, result?.fingeringPlan?.assignments].map(
        rows => [...new Set(rows?.map(row => row.hand))].sort(),
      );
    })).toEqual([expected, expected]);
    const group = page.getByRole("group", { name: "Hand practice mode" });
    await expect(
      group.getByRole("button", { name: hand, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(group.getByRole("button")).toHaveCount(
      hand === "Both hands" ? 3 : 1,
    );
    await panel.getByText("Back to course", { exact: true }).click();
  }
});

test("Learn actions play the demo, teach in Wait and grade Perform and Flow using MIDI", async ({ page }) => {
  test.setTimeout(240000);
  await page.clock.install();
  await page.addInitScript(() => {
    const cues: number[] = [];
    Object.assign(window, { cues });
    const schedule = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (value, when) {
      if ([523.25, 783.99, 440, 329.63].includes(value)) cues.push(value);
      return schedule.call(this, value, when);
    };
  });
  await installLessonMidi(page);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await button("Learn").click({ timeout: 120000 });
  const catalog = page.locator("dialog.learn");
  await catalog.getByText("Download", { exact: true }).click();
  await catalog.locator(".learn-entry").first().click({ timeout: 60000 });
  const panel = page.locator("aside.learn-panel");
  await expect(panel).toBeVisible({ timeout: 60000 });
  const action = (name: string) => panel.getByRole("button", { name, exact: true });
  await action("80 BPM").click();
  await expect(action("80 BPM")).toHaveAttribute("aria-pressed", "true", { timeout: 60000 });
  await button("2D").click();
  await action("Listen").click();
  await expect.poll(() => page.evaluate(() => window.__playerSnapshot?.viewMode)).toBe("performance");
  await expect.poll(() => page.evaluate(() => window.__playerSnapshot?.currentTimeSeconds), { timeout: 30000 }).toBeGreaterThan(0);
  await action("Practice").click();
  await expect(page.getByTestId("practice-mode-wait")).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByText("0 / 3", { exact: true })).toBeVisible();
  await panel.locator(".learn-connect").click();
  await expect(panel.locator(".learn-connect")).toHaveCount(0);
  const epoch = new Date(await page.evaluate(() => Date.now()));
  await page.clock.pauseAt(new Date(epoch.getTime() + 2000));
  const repeat = panel.getByRole("checkbox", { name: "Auto Repeat" });
  const sound = panel.getByRole("checkbox", { name: "Sound cues" });
  const countdown = panel.locator(".repeat-controls__countdown");
  const cues = () => page.evaluate(() => (window as unknown as { cues: number[] }).cues);
  const playWait = (wrong: boolean) => page.evaluate((miss) => {
    const key = (window as unknown as {lessonKey: (pitch: number) => void}).lessonKey;
    if (miss) key(61);
    for (let i = 0; i < 32; i++) key(60);
  }, wrong);
  await expect(repeat).toBeChecked();
  await expect(sound).toBeChecked();
  await playWait(true);
  await expect(countdown).toContainText("2");
  expect((await cues()).slice(-2)).toEqual([440, 329.63]);
  await page.clock.fastForward(1000);
  await expect(countdown).toContainText("1");
  await page.clock.fastForward(1000);
  await expect(countdown).toHaveCount(0);
  await playWait(false);
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible();
  expect((await cues()).slice(-2)).toEqual([523.25, 783.99]);
  await page.clock.fastForward(2000);
  await sound.uncheck();
  const silent = await cues();
  await playWait(true);
  await expect(countdown).toContainText("2");
  expect(await cues()).toEqual(silent);
  await repeat.uncheck();
  await page.clock.fastForward(3000);
  await expect(countdown).toHaveCount(0);
  await playWait(false);
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible();
  await repeat.check();
  const key = () => page.evaluate(() =>
    (window as unknown as { lessonKey: (pitch: number) => void }).lessonKey(60));
  for (const mode of ["perform", "flow"]) {
    if (mode === "perform") await action("Assess").click();
    else {
      await page.getByTestId("practice-mode-flow").click();
      await page.getByTestId("play-along-realtime-play").click();
    }
    await expect(page.getByTestId("practice-mode-" + mode)).toHaveAttribute("aria-pressed", "true");
    // A missed pass restarts the same mode with a new count-in.
    await page.clock.fastForward(3000);
    await page.clock.fastForward(25000);
    await expect(countdown).toContainText("2");
    await page.clock.fastForward(2000);
    await expect(page.getByTestId("play-along-realtime-status")).toHaveClass(/count-in/);
    // Four count-in beats, followed by 32 quarter notes at 80 BPM.
    await page.clock.fastForward(3000);
    for (let beat = 0; beat < 32; beat++) {
      await key();
      await page.clock.fastForward(750);
    }
    await page.clock.fastForward(1000);
    await expect(panel.getByText(mode === "perform" ? "2 / 3" : "3 / 3", { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(panel.locator(".learn-result-metrics b")).toHaveText(["100%", "100%"]);
    if (mode === "flow") {
      await page.clock.fastForward(4000);
      await expect(countdown).toHaveCount(0);
      await expect(page.getByTestId("play-along-realtime-status")).toHaveClass(/completed/);
    }
  }
});
