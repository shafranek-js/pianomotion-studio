import { expect, test } from "@playwright/test";
import { loadStudioSong } from "./studio-helpers";

test("Sheet Practice grades a Perform run, queues weak measures, and stops a counted-in Flow run", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // This real tracked right-hand MIDI fixture feeds the same PianoPlayer path as an imported score.
  try {
    await loadStudioSong(page, { output: "synth", dimension: "2d" });
  } catch (cause) {
    const status = await page.getByTestId("studio-status").textContent({ timeout: 2_000 }).catch(() => null);
    throw new Error(`The practice fixture did not open. Status: ${status ?? "unavailable"}. Page errors: ${pageErrors.join(" | ") || "none"}.`, { cause });
  }
  await page.getByRole("button", { name: "Play along", exact: true }).click();

  const controls = page.getByLabel("Play along practice controls");
  await expect(controls).toBeVisible();
  await expect(controls.getByTestId("practice-mode-wait")).toHaveAttribute("aria-pressed", "true");
  await controls.getByRole("button", { name: "Staff", exact: true }).click();
  const staff = page.getByTestId("staff-ribbon");
  await expect(staff.locator("svg .vf-notehead").first()).toBeVisible();

  // Grade a right-hand Perform run with no input so the player records real missed-note grades.
  const handMode = controls.getByRole("group", { name: "Hand practice mode" });
  const rightHand = handMode.getByRole("button", { name: "Right hand", exact: true });
  await rightHand.click();
  await expect(rightHand).toHaveAttribute("aria-pressed", "true");
  await controls.getByTestId("practice-mode-perform").click();
  await expect(controls.getByTestId("practice-mode-perform")).toHaveAttribute("aria-pressed", "true");

  const countInToggle = controls.getByTestId("play-along-countin-toggle");
  await expect(countInToggle).toHaveAttribute("aria-pressed", "true");
  await countInToggle.click();
  await expect(countInToggle).toHaveAttribute("aria-pressed", "false");

  const speed = controls.getByTestId("play-along-speed-select");
  const offeredSpeeds = await speed.locator("option").evaluateAll((options) =>
    options.map((option) => Number((option as HTMLOptionElement).value)).filter(Number.isFinite),
  );
  const fastestSpeed = Math.max(...offeredSpeeds);
  expect(Number.isFinite(fastestSpeed)).toBe(true);
  await speed.selectOption(String(fastestSpeed));
  await expect(speed).toHaveValue(String(fastestSpeed));

  const realtimeStatus = controls.getByTestId("play-along-realtime-status");
  await controls.getByTestId("play-along-realtime-play").click();
  await expect(realtimeStatus).toHaveClass(/play-along-status-pill--playing/);
  // Advance the live engine to the end without relying on the machine to
  // sustain an uninterrupted headless Chrome animation cadence.
  await page.clock.fastForward(20_000);

  const summary = page.getByTestId("practice-summary-card");
  await expect(summary).toBeVisible({ timeout: 45_000 });
  await expect(summary.locator(".studio-practice-summary__mode-pill")).toHaveText("Perform");
  const missedCount = Number(await summary.locator(".studio-practice-summary__grade-chip--missed .studio-practice-summary__grade-count").textContent());
  expect(missedCount).toBeGreaterThan(0);
  await expect(staff.locator('.pm-osmd-grade-overlay [data-grade="missed"]').first()).toBeAttached();
  await expect(staff.locator('.pm-osmd-heatmap-overlay [data-heatmap-status="weak"]').first()).toBeAttached();

  const heatmap = controls.getByTestId("timeline-measure-heatmap");
  await expect(heatmap).toBeVisible();
  await expect(heatmap.locator('[data-heatmap-status="weak"]').first()).toBeVisible();
  const practiceWeak = summary.getByTestId("summary-practice-weak-btn");
  await expect(practiceWeak).toBeVisible();
  await practiceWeak.click();
  await expect(controls.getByTestId("weak-queue-banner")).toBeVisible();

  await controls.getByTestId("weak-queue-exit-btn").click();
  await expect(controls.getByTestId("weak-queue-banner")).toHaveCount(0);
  const stopWeakRun = controls.getByRole("button", { name: "Stop", exact: true });
  if (await stopWeakRun.count()) await stopWeakRun.click();
  await expect(realtimeStatus).toHaveClass(/play-along-status-pill--idle/);
  if (await summary.isVisible()) {
    await summary.getByTestId("practice-summary-dismiss").click();
    await expect(summary).toHaveCount(0);
  }

  // Flow uses the live transport controls: observe the four-beat lead-in and stop it cleanly.
  await controls.getByTestId("practice-mode-flow").click();
  await expect(controls.getByTestId("practice-mode-flow")).toHaveAttribute("aria-pressed", "true");
  await expect(countInToggle).toHaveAttribute("aria-pressed", "false");
  await countInToggle.click();
  await expect(countInToggle).toHaveAttribute("aria-pressed", "true");
  const loopToggle = controls.locator("#play-along-loop-toggle");
  await loopToggle.click();
  await expect(loopToggle).toHaveAttribute("aria-pressed", "true");

  // Observe the badge concurrently with the click. The first frame can already
  // have passed by the time the browser returns from a slow click.
  await Promise.all([
    expect(staff.getByTestId("staff-count-in-badge")).toHaveText(/^[1-4]$/),
    controls.getByTestId("play-along-realtime-play").click(),
  ]);
  await page.clock.fastForward(5_000);
  await expect(realtimeStatus).toHaveClass(/play-along-status-pill--playing/, { timeout: 10_000 });
  const rampToggle = controls.getByTestId("play-along-ramp-toggle");
  const rampStatus = controls.getByTestId("play-along-ramp-status");
  await rampToggle.click();
  await expect(rampToggle).toHaveAttribute("aria-pressed", "true");
  await expect(rampStatus).toContainText("60%");
  await speed.selectOption("1");
  await expect(rampStatus).toContainText("100%");
  await controls.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(realtimeStatus).toHaveClass(/play-along-status-pill--idle/);
  await expect(rampStatus).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
