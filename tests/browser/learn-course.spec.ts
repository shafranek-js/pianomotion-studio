import { test, expect } from "@playwright/test";

test("Blues Piano downloads on demand and resumes a manually completed Swing lesson", async ({
  page,
}) => {
  test.setTimeout(300000);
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
