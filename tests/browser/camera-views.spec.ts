import { expect, test } from "@playwright/test";
import { expectStudioCanvas } from "./studio-helpers";

test("3D camera presets, Fit active keys, custom view CRUD, reload persistence, and video export picker", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await expectStudioCanvas(page, 60_000);

  const hud = page.getByTestId("studio-header-camera-hud");
  await expect(hud).toBeVisible();

  // Ensure 3D view is active so camera presets and custom views HUD render.
  const button3d = hud.getByRole("button", { name: "3D", exact: true });
  if ((await button3d.getAttribute("aria-pressed")) !== "true") {
    await button3d.click();
  }
  await expect(button3d).toHaveAttribute("aria-pressed", "true");

  // Built-in preset group must stay strictly 5 presets including Top Down.
  const presetGroup = hud.locator(".studio-camera-hud__preset-group");
  await expect(presetGroup.getByRole("button")).toHaveCount(5);

  const topDownBtn = presetGroup.getByRole("button", { name: /Top Down/i });
  await topDownBtn.click();
  await expect(topDownBtn).toHaveAttribute("aria-pressed", "true");

  // Auto-Fit Active Keys toggle.
  const autoFitBtn = page.getByTestId("studio-autofit-keys-toggle");
  await expect(autoFitBtn).toBeVisible();
  await expect(autoFitBtn).toHaveAttribute("aria-pressed", "false");
  await autoFitBtn.click();
  await expect(autoFitBtn).toHaveAttribute("aria-pressed", "true");
  await autoFitBtn.click();
  await expect(autoFitBtn).toHaveAttribute("aria-pressed", "false");

  // Save a custom camera view.
  const customTrigger = page.getByTestId("studio-custom-camera-trigger");
  await customTrigger.click();
  const popover = page.getByTestId("studio-custom-camera-popover");
  await expect(popover).toBeVisible();

  await page.getByTestId("custom-camera-name-input").fill("My Close-Up");
  await page.getByTestId("custom-camera-save-btn").click();

  const items = popover.getByTestId("custom-camera-item");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("My Close-Up");
  await expect(customTrigger).toContainText("My Close-Up");

  // Close popover by switching back to Top Down preset.
  await topDownBtn.click();
  await expect(topDownBtn).toHaveAttribute("aria-pressed", "true");

  // Reload the page and confirm the saved custom view persists in settings.
  await page.reload();
  await expectStudioCanvas(page, 60_000);
  const reloaded3d = page.getByTestId("studio-header-camera-hud").getByRole("button", { name: "3D", exact: true });
  if ((await reloaded3d.getAttribute("aria-pressed")) !== "true") {
    await reloaded3d.click();
  }

  await page.getByTestId("studio-custom-camera-trigger").click();
  const reloadedPopover = page.getByTestId("studio-custom-camera-popover");
  await expect(reloadedPopover.getByTestId("custom-camera-item")).toHaveCount(1);
  await expect(reloadedPopover.getByTestId("custom-camera-item").first()).toContainText("My Close-Up");

  // Select the custom view.
  await reloadedPopover.getByRole("button", { name: "My Close-Up", exact: true }).click();
  await expect(page.getByTestId("studio-custom-camera-trigger")).toContainText("My Close-Up");

  // Open Export -> Video & Audio and verify #export-camera-view lists built-in + custom views.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const exportVideoItem = page.getByRole("menuitem", { name: /video/i });
  await expect(exportVideoItem).toBeVisible();
  if (await exportVideoItem.isEnabled()) {
    await exportVideoItem.click();
    const cameraSelect = page.locator("#export-camera-view");
    await expect(cameraSelect).toBeVisible({ timeout: 30_000 });
    const optionValues = await cameraSelect.locator("option").evaluateAll((els) =>
      els.map((el) => ({ value: (el as HTMLOptionElement).value, text: el.textContent?.trim() ?? "" })),
    );
    expect(optionValues.some((o) => o.value === "live")).toBe(true);
    expect(optionValues.some((o) => o.value === "top_down")).toBe(true);
    expect(optionValues.some((o) => o.value.startsWith("custom:") && o.text === "My Close-Up")).toBe(true);
    await page.keyboard.press("Escape");
  }

  // Rename and delete the custom view.
  await page.getByTestId("studio-custom-camera-trigger").click();
  await page.getByTestId("custom-camera-rename-btn").click();
  const renameInput = page.getByTestId("custom-camera-rename-input");
  await renameInput.fill("Renamed Angle");
  await renameInput.press("Enter");
  await expect(page.getByTestId("custom-camera-item").first()).toContainText("Renamed Angle");

  await page.getByTestId("custom-camera-delete-btn").click();
  await expect(page.getByTestId("custom-camera-item")).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
