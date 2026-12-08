import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadStudioSong, studioCanvas } from "./studio-helpers";
import {
  chooseFormat,
  installOpfsSavePicker,
  openVideoExportModal,
  readOpfsOutput,
} from "./media-export-helpers";

const shortMidiPath = fileURLToPath(new URL("../fixtures/midi/synthetic-scale-chords.mid", import.meta.url));

test.setTimeout(300_000);

test("exports configured sheet ribbon and custom zoomed-in 3D camera in Performance video", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installOpfsSavePicker(page);
  await loadStudioSong(page, { midiPath: shortMidiPath });

  const canvas3d = studioCanvas(page, "3d");
  await expect(canvas3d).toBeVisible();

  // 1. Enable Sheet Music and switch to Ribbon + Dark theme (matching user setup)
  await page.locator("#player-staff-toggle").click();
  const staffRibbon = page.getByTestId("staff-ribbon");
  await expect(staffRibbon).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("staff-layout-ribbon").click();
  const themeBtn = page.getByTestId("staff-theme-toggle");
  if ((await themeBtn.getAttribute("aria-pressed")) === "true") {
    await themeBtn.click();
  }
  await expect(staffRibbon.locator("svg").first()).toBeVisible({ timeout: 30_000 });

  // 2. Orbit/zoom the 3D camera closely onto the keyboard (simulating user viewport framing)
  const box = await canvas3d.boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + box!.width * 0.5;
  const cy = box!.y + box!.height * 0.5;
  await page.mouse.move(cx, cy);
  // Drag slightly downward to tilt more top-down, then zoom in closely with wheel
  await page.mouse.down({ button: "left" });
  await page.mouse.move(cx, cy + 95, { steps: 10 });
  await page.mouse.up({ button: "left" });
  for (let i = 0; i < 10; i += 1) {
    await page.mouse.wheel(0, -140);
  }
  await page.waitForTimeout(400);

  const outDir = join(process.cwd(), "scratch", "video-export-viewport-parity");
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, "live-viewport.png") });

  // 3. Open Export Video modal and verify captured viewport summary
  await openVideoExportModal(page, "720p");
  await expect(page.locator("#export-viewport-summary")).toContainText("3D (Current camera)");
  await expect(page.locator("#export-viewport-summary")).toContainText("Sheet Ribbon");

  const mp4Disabled = await page.locator('#export-format-select option[value="mp4"]').isDisabled();
  const format = mp4Disabled ? "webm" : "mp4";
  await chooseFormat(page, format);

  await page.locator("#start-export-btn").click();
  await expect(page.locator("#export-status-text")).toContainText(/completed successfully|Export failed|Export canceled/, {
    timeout: 240_000,
  });
  await expect(page.locator("#export-status-text")).toContainText("Export completed successfully");
  await page.screenshot({ path: join(outDir, "export-modal-completed.png") });

  // 4. Decode an exported frame from the real video file and verify top ribbon + bottom 3D piano
  const output = await readOpfsOutput(page, 0);
  const frameStats = await page.evaluate(
    async ({ base64, mimeType }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.src = url;
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => reject(new Error("Failed to load exported video."));
        });
        const targetTime = Math.min(Math.max(0.5, video.duration * 0.5), Math.max(0, video.duration - 0.1));
        await new Promise<void>((resolve) => {
          video.onseeked = () => resolve();
          video.currentTime = targetTime;
        });
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(video, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

        // Inspect top 22% strip (Sheet Music Ribbon in Dark theme: #0b0f17 bg + white/gray notation + green playhead)
        const ribbonBandH = Math.floor(canvas.height * 0.22);
        let darkRibbonBgPixels = 0;
        let brightNotationPixels = 0;
        let greenPlayheadPixels = 0;
        for (let y = 8; y < ribbonBandH - 4; y += 1) {
          for (let x = 0; x < canvas.width; x += 2) {
            const idx = (y * canvas.width + x) * 4;
            const r = data[idx]!;
            const g = data[idx + 1]!;
            const b = data[idx + 2]!;
            if (r < 30 && g < 35 && b < 45) darkRibbonBgPixels += 1;
            if (r > 140 && g > 140 && b > 140) brightNotationPixels += 1;
            if (g > 130 && g > r + 40 && b > 80) greenPlayheadPixels += 1;
          }
        }

        // Inspect middle/lower region for zoomed-in white piano keys (wide bright key band)
        let brightKeyPixels = 0;
        const keyStartY = Math.floor(canvas.height * 0.32);
        const keyEndY = Math.floor(canvas.height * 0.78);
        for (let y = keyStartY; y < keyEndY; y += 2) {
          for (let x = Math.floor(canvas.width * 0.1); x < Math.floor(canvas.width * 0.9); x += 2) {
            const idx = (y * canvas.width + x) * 4;
            const r = data[idx]!;
            const g = data[idx + 1]!;
            const b = data[idx + 2]!;
            if (r > 155 && g > 155 && b > 155) brightKeyPixels += 1;
          }
        }

        return {
          width: canvas.width,
          height: canvas.height,
          duration: video.duration,
          darkRibbonBgPixels,
          brightNotationPixels,
          greenPlayheadPixels,
          brightKeyPixels,
          frameDataUrl: canvas.toDataURL("image/png"),
        };
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    {
      base64: output.bytes.toString("base64"),
      mimeType: format === "mp4" ? "video/mp4" : "video/webm",
    },
  );

  const pngBase64 = frameStats.frameDataUrl.replace(/^data:image\/png;base64,/, "");
  writeFileSync(join(outDir, "exported-frame.png"), Buffer.from(pngBase64, "base64"));

  expect(frameStats.width).toBe(1280);
  expect(frameStats.height).toBe(720);
  expect(frameStats.darkRibbonBgPixels).toBeGreaterThan(20_000);
  expect(frameStats.brightNotationPixels).toBeGreaterThan(250);
  expect(frameStats.greenPlayheadPixels).toBeGreaterThan(20);
  expect(frameStats.brightKeyPixels).toBeGreaterThan(5_000);
});
