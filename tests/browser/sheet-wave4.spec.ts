import { expect, test } from "@playwright/test";
import { loadStudioSong } from "./studio-helpers";

test("Sheet Studio Wave 4: scaffolding presets, study masks, 30s Pre-Play Brief, FSRS review card, and opt-in mic toggle", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await loadStudioSong(page, { output: "synth", dimension: "2d" });

  // Open Staff panel in Performance mode and verify persistent canvas
  const canvasCountBefore = await page.locator("#piano-canvas-container canvas").count();
  expect(canvasCountBefore).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Staff", exact: true }).click();
  const staff = page.getByTestId("staff-ribbon");
  await expect(staff.locator("svg .vf-notehead").first()).toBeVisible({ timeout: 30_000 });

  // W4.1 — Scaffolding Presets: switch Guided -> Sheet -> Sight-Read without unmounting canvas
  const scaffolding = page.getByTestId("staff-scaffolding-select");
  await expect(scaffolding).toBeVisible();
  await scaffolding.selectOption("sheet");
  await expect(scaffolding).toHaveValue("sheet");

  const handHintBtn = page.getByTestId("staff-hand-hint-btn");
  await expect(handHintBtn).toBeVisible();
  await expect(handHintBtn).toHaveAttribute("aria-pressed", "false");

  // Pressing H toggles the on-demand hand hint
  await page.keyboard.press("h");
  await expect(handHintBtn).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("h");
  await expect(handHintBtn).toHaveAttribute("aria-pressed", "false");

  // Switching to Sight-Read moves to Pure Sheet without destroying the scene canvas
  await scaffolding.selectOption("sight_read");
  await expect(page.getByTestId("staff-layout-sheet")).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator("#piano-canvas-container canvas").count()).toBe(canvasCountBefore);

  // Switch back to Split via Bridge preset for visual mask checks
  await scaffolding.selectOption("bridge");
  await expect(page.getByTestId("staff-layout-split")).toHaveAttribute("aria-pressed", "true");

  // W4.2 — Methodological Study Masks (Lookahead, Flash Bar), Guide Notes, Interval Arcs
  const maskSelect = page.getByTestId("staff-study-mask-select");
  await maskSelect.selectOption("lookahead");
  await expect(staff.locator(".pm-osmd-study-mask-overlay").first()).toBeAttached();

  await maskSelect.selectOption("flash_measure");
  await expect(staff.locator(".pm-osmd-study-mask-overlay").first()).toBeAttached();

  await maskSelect.selectOption("off");
  await expect(staff.locator(".pm-osmd-study-mask-overlay")).toHaveCount(0);

  const guideBtn = page.getByTestId("staff-guide-notes-btn");
  await guideBtn.click();
  await expect(guideBtn).toHaveAttribute("aria-pressed", "true");
  await expect(staff.locator(".pm-osmd-guide-overlay").first()).toBeAttached();

  const intervalsBtn = page.getByTestId("staff-interval-arcs-btn");
  await intervalsBtn.click();
  await expect(intervalsBtn).toHaveAttribute("aria-pressed", "true");
  await expect(staff.locator(".pm-osmd-interval-overlay").first()).toBeAttached();

  // W4.3 — 30-Second Pre-Play Brief modal
  await page.getByTestId("staff-brief-btn").click();
  const briefDialog = page.getByTestId("pre-play-brief-dialog");
  await expect(briefDialog).toBeVisible();
  await expect(briefDialog.getByTestId("pre-play-brief-start")).toBeVisible();

  // Click Start Practice -> closes brief and enters Play Along
  await briefDialog.getByTestId("pre-play-brief-start").click();
  await expect(briefDialog).toHaveCount(0);

  const controls = page.getByLabel("Play along practice controls");
  await expect(controls).toBeVisible();

  // W4.5 — Experimental Opt-In Mic toggle is visible and never auto-enabled
  const micToggle = controls.getByTestId("play-along-mic-toggle");
  await expect(micToggle).toBeVisible();
  await expect(micToggle).toHaveAttribute("aria-pressed", "false");

  // W4.4 — Complete a quick Perform run so weak measures are recorded into FSRS-6 IndexedDB store
  await page.clock.install();
  const rightHand = controls.getByRole("group", { name: "Hand practice mode" }).getByRole("button", { name: "Right hand", exact: true });
  await rightHand.click();
  await controls.getByTestId("practice-mode-perform").click();
  const countInToggle = controls.getByTestId("play-along-countin-toggle");
  if ((await countInToggle.getAttribute("aria-pressed")) === "true") {
    await countInToggle.click();
  }
  await controls.getByTestId("play-along-realtime-play").click();
  await page.clock.fastForward(20_000);
  await expect(page.getByTestId("practice-summary-card")).toBeVisible({ timeout: 45_000 });

  // Open Practice panel and verify FSRS-6 review cards were scheduled and persisted
  await page.getByRole("button", { name: "Practice", exact: true }).click();
  const fsrsSection = page.getByTestId("practice-fsrs-section");
  await expect(fsrsSection).toBeVisible();
  await expect(fsrsSection.locator('[data-testid^="fsrs-practice-"]').first()).toBeVisible({ timeout: 10_000 });

  expect(pageErrors).toEqual([]);
});
