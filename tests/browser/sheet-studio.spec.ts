import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  configureStudioTestOutput,
  expectStudioCanvas,
  loadStudioSong,
  saveStudioProject,
  settledStudio,
  studioCanvas,
  waitForLoadingToClear,
} from "./studio-helpers";

/**
 * Valid 2-measure, 2-staff piano MusicXML score without repeats or endings.
 * Only the very first note (C4 in staff 1) carries an authored <fingering>1</fingering>.
 */
const TWO_MEASURE_PIANO_MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work>
    <work-title>Two Bar Piano Study</work-title>
  </work>
  <part-list>
    <score-part id="P1">
      <part-name>Piano</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type>
          <metronome><beat-unit>quarter</beat-unit><per-minute>120</per-minute></metronome>
        </direction-type>
        <sound tempo="120"/>
      </direction>
      <note>
        <pitch><step>C</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
        <notations>
          <technical><fingering>1</fingering></technical>
        </notations>
      </note>
      <note>
        <pitch><step>D</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>E</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>F</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <backup><duration>16</duration></backup>
      <note>
        <pitch><step>C</step><octave>3</octave></pitch>
        <duration>16</duration>
        <voice>2</voice>
        <type>whole</type>
        <staff>2</staff>
      </note>
    </measure>
    <measure number="2">
      <note>
        <pitch><step>G</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>F</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>E</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>C</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <backup><duration>16</duration></backup>
      <note>
        <pitch><step>G</step><octave>2</octave></pitch>
        <duration>8</duration>
        <voice>2</voice>
        <type>half</type>
        <staff>2</staff>
      </note>
      <note>
        <pitch><step>C</step><octave>3</octave></pitch>
        <duration>8</duration>
        <voice>2</voice>
        <type>half</type>
        <staff>2</staff>
      </note>
    </measure>
  </part>
</score-partwise>`;

const PLAY_ALONG_KEY_BINDINGS: ReadonlyArray<{ readonly key: string; readonly pitch: number }> = [
  { key: "a", pitch: 60 },
  { key: "w", pitch: 61 },
  { key: "s", pitch: 62 },
  { key: "e", pitch: 63 },
  { key: "d", pitch: 64 },
  { key: "f", pitch: 65 },
  { key: "t", pitch: 66 },
  { key: "g", pitch: 67 },
  { key: "y", pitch: 68 },
  { key: "h", pitch: 69 },
  { key: "u", pitch: 70 },
  { key: "j", pitch: 71 },
  { key: "k", pitch: 72 },
];

const PITCH_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;

function pitchToBadgeLabel(pitch: number): string {
  const name = PITCH_NAMES[pitch % 12] ?? "C";
  const octave = Math.floor(pitch / 12) - 1;
  return `${name}${octave}`;
}

async function waitForOsmdSvg(page: Page, timeout = 30_000): Promise<Locator> {
  const svg = page.locator('[data-testid="staff-ribbon"] svg').first();
  await expect(svg).toBeVisible({ timeout });
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const ribbon = document.querySelector('[data-testid="staff-ribbon"]');
          if (!ribbon) return 0;
          const svgs = Array.from(ribbon.querySelectorAll("svg"));
          if (svgs.length === 0) return 0;
          return svgs.reduce((acc, el) => acc + el.querySelectorAll(".vf-notehead").length, 0);
        }),
      { timeout },
    )
    .toBeGreaterThan(0);
  return svg;
}

async function findTwoDistinctMeasurePoints(page: Page): Promise<{
  start: { x: number; y: number };
  end: { x: number; y: number };
}> {
  const points = await page.evaluate(() => {
    const scrollEl = document.querySelector('[data-testid="staff-ribbon-scroll"]');
    const svg = document.querySelector('[data-testid="staff-ribbon"] svg');
    if (!scrollEl || !svg) return null;

    const scrollRect = scrollEl.getBoundingClientRect();
    const visibleHeads = Array.from(svg.querySelectorAll(".vf-notehead"))
      .map((el) => el.getBoundingClientRect())
      .filter(
        (r) =>
          r.width > 1 &&
          r.height > 1 &&
          r.left >= scrollRect.left + 4 &&
          r.right <= scrollRect.right - 4 &&
          r.top >= scrollRect.top + 4 &&
          r.bottom <= scrollRect.bottom - 4,
      );

    if (visibleHeads.length < 2) return null;

    // Group noteheads on the first visible system (within a vertical band of 140px of the topmost notehead)
    const minTop = Math.min(...visibleHeads.map((r) => r.top));
    const firstSystemHeads = visibleHeads
      .filter((r) => r.top <= minTop + 140)
      .sort((a, b) => a.left - b.left);

    if (firstSystemHeads.length < 2) return null;

    const first = firstSystemHeads[0]!;
    const last = firstSystemHeads[firstSystemHeads.length - 1]!;
    if (last.left - first.left < 120) return null;

    return {
      start: { x: first.left + first.width / 2, y: first.top + first.height / 2 },
      end: { x: last.left + last.width / 2, y: last.top + last.height / 2 },
    };
  });

  if (!points) {
    throw new Error("Could not locate two well-separated noteheads in the visible OSMD staff.");
  }
  return points;
}

test("Split / Ribbon / Pure Sheet layouts preserve canvas identity, splitter, falling-notes toggle, fingerings, and Paper/Dark themes", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await loadStudioSong(page, { output: "synth", dimension: "2d" });

  // Tag the visible 2D canvas to prove it never unmounts across all Sheet Studio layout transitions.
  const canvas2d = studioCanvas(page, "2d");
  await expect(canvas2d).toBeVisible();
  await canvas2d.evaluate((el) => el.setAttribute("data-sheet-probe", "persistent-canvas"));

  // Open Staff from the transport bar.
  const staffToggle = page.getByRole("button", { name: "Staff", exact: true });
  await expect(staffToggle).toBeVisible();
  await staffToggle.click();

  const staffRibbon = page.getByTestId("staff-ribbon");
  const staffToolbar = page.getByTestId("staff-toolbar");
  await expect(staffRibbon).toBeVisible();
  await expect(staffToolbar).toBeVisible();

  // Default layout is Split with Paper theme.
  await expect(staffRibbon).toHaveAttribute("data-layout-mode", "split");
  await expect(page.getByTestId("staff-layout-split")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-staff-pane")).toBeVisible();
  const splitter = page.getByTestId("studio-staff-splitter");
  await expect(splitter).toBeVisible();

  // Wait for real OSMD SVG engraving.
  await waitForOsmdSvg(page);

  // Verify default Paper theme and toggle Paper -> Dark -> Paper.
  const themeToggle = page.getByTestId("staff-theme-toggle");
  await expect(staffRibbon).toHaveAttribute("data-theme", "paper");
  await expect(themeToggle).toHaveAttribute("aria-pressed", "true");

  await themeToggle.click();
  await expect(staffRibbon).toHaveAttribute("data-theme", "dark");
  await expect(themeToggle).toHaveAttribute("aria-pressed", "false");
  await waitForOsmdSvg(page);

  await themeToggle.click();
  await expect(staffRibbon).toHaveAttribute("data-theme", "paper");
  await expect(themeToggle).toHaveAttribute("aria-pressed", "true");
  await waitForOsmdSvg(page);

  // Switch fingering modes (Off / Key / All).
  const fingeringGroup = page.getByTestId("staff-fingering-mode");
  const btnOff = fingeringGroup.getByRole("button", { name: "Off", exact: true });
  const btnKey = fingeringGroup.getByRole("button", { name: "Key", exact: true });
  const btnAll = fingeringGroup.getByRole("button", { name: "All", exact: true });
  await expect(btnKey).toHaveAttribute("aria-pressed", "true");

  await btnOff.click();
  await expect(btnOff).toHaveAttribute("aria-pressed", "true");
  await expect(btnKey).toHaveAttribute("aria-pressed", "false");
  await waitForOsmdSvg(page);

  await btnAll.click();
  await expect(btnAll).toHaveAttribute("aria-pressed", "true");
  await waitForOsmdSvg(page);

  await btnKey.click();
  await expect(btnKey).toHaveAttribute("aria-pressed", "true");
  await waitForOsmdSvg(page);

  // Adjust the split divider via keyboard (ArrowDown / ArrowUp) and verify aria-valuenow updates.
  const initialSplitValue = Number(await splitter.getAttribute("aria-valuenow"));
  expect(Number.isFinite(initialSplitValue)).toBe(true);
  await splitter.focus();
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(async () => Number(await splitter.getAttribute("aria-valuenow")))
    .toBeGreaterThan(initialSplitValue);
  const afterDownValue = Number(await splitter.getAttribute("aria-valuenow"));
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => Number(await splitter.getAttribute("aria-valuenow")))
    .toBeLessThan(afterDownValue);

  // Verify the falling-notes toggle in Split (defaults to aria-pressed="false") and toggles cleanly.
  const fallingNotesToggle = page.getByTestId("staff-falling-notes-toggle");
  await expect(fallingNotesToggle).toBeVisible();
  await expect(fallingNotesToggle).toHaveAttribute("aria-pressed", "false");
  await fallingNotesToggle.click();
  await expect(fallingNotesToggle).toHaveAttribute("aria-pressed", "true");
  await fallingNotesToggle.click();
  await expect(fallingNotesToggle).toHaveAttribute("aria-pressed", "false");

  // Transition: Split -> Pure Sheet.
  await page.getByTestId("staff-layout-sheet").click();
  await expect(staffRibbon).toHaveAttribute("data-layout-mode", "sheet");
  await expect(page.getByTestId("studio-staff-pane")).toBeVisible();
  await expect(splitter).toHaveCount(0);
  await expect(fallingNotesToggle).toHaveCount(0);
  await waitForOsmdSvg(page);
  await expect(canvas2d).toHaveCount(1);
  await expect(canvas2d).toHaveAttribute("data-sheet-probe", "persistent-canvas");

  // Transition: Pure Sheet -> Ribbon.
  await page.getByTestId("staff-layout-ribbon").click();
  await expect(staffRibbon).toHaveAttribute("data-layout-mode", "ribbon");
  await expect(page.getByTestId("studio-staff-pane")).toHaveCount(0);
  await expect(splitter).toHaveCount(0);
  await expect(fallingNotesToggle).toHaveCount(0);
  await waitForOsmdSvg(page);
  await expect(canvas2d).toBeVisible();
  await expect(canvas2d).toHaveAttribute("data-sheet-probe", "persistent-canvas");

  // Transition: Ribbon -> Split.
  await page.getByTestId("staff-layout-split").click();
  await expect(staffRibbon).toHaveAttribute("data-layout-mode", "split");
  await expect(page.getByTestId("studio-staff-pane")).toBeVisible();
  await expect(splitter).toBeVisible();
  await expect(fallingNotesToggle).toBeVisible();
  await waitForOsmdSvg(page);
  await expect(canvas2d).toBeVisible();
  await expect(canvas2d).toHaveAttribute("data-sheet-probe", "persistent-canvas");

  expect(pageErrors).toEqual([]);
});

test("importing an original .musicxml preserves native engraving with sourceKind=musicxml", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const base = process.env.PIANOMOTION_PREVIEW_BASE ?? "/";
  const url = base.includes("?") ? `${base}&empty=true` : `${base}?empty=true`;
  await page.goto(url);
  await expect(page).toHaveTitle("PianoMotion Studio");
  await waitForLoadingToClear(page);
  await expect(page.getByRole("button", { name: "Play demo song", exact: true })).toBeEnabled({
    timeout: 60_000,
  });
  await configureStudioTestOutput(page);

  await page.locator("#midi-file").setInputFiles({
    name: "two-bar-piano.musicxml",
    mimeType: "application/vnd.recordare.musicxml+xml",
    buffer: Buffer.from(TWO_MEASURE_PIANO_MUSICXML, "utf8"),
  });
  await page.getByRole("button", { name: "Use file fingering", exact: true }).click();

  await expectStudioCanvas(page);
  await settledStudio(page, 0);

  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await expect(page.getByTestId("staff-ribbon")).toBeVisible();
  await waitForOsmdSvg(page);

  const sourceBadge = page.locator('[data-testid="staff-toolbar"] [data-source-kind]');
  await expect(sourceBadge).toBeVisible();
  await expect(sourceBadge).toHaveAttribute("data-source-kind", "musicxml");
  await expect(sourceBadge).not.toHaveAttribute("data-fallback", "true");

  // Original MusicXML rendering does not fall back to the MIDI quantization dropdown.
  await expect(page.locator('[data-testid="staff-toolbar"] select')).toHaveCount(0);

  // Authored fingering "1" is present in the OSMD SVG engraving.
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const texts = Array.from(document.querySelectorAll('[data-testid="staff-ribbon"] svg text'));
        return texts.some((el) => el.textContent?.trim() === "1");
      }),
    )
    .toBe(true);

  expect(pageErrors).toEqual([]);
});

test("A-B loop drag on engraved measures and Play Along red ghost note overlay on wrong input", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await loadStudioSong(page, { output: "synth", dimension: "2d" });

  await page.getByRole("button", { name: "Staff", exact: true }).click();
  const staffRibbon = page.getByTestId("staff-ribbon");
  await expect(staffRibbon).toBeVisible();
  await expect(staffRibbon).toHaveAttribute("data-layout-mode", "split");
  await waitForOsmdSvg(page);

  // 1. Drag across two distinct measures on the engraved staff to create an A-B loop.
  const { start, end } = await findTwoDistinctMeasurePoints(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();

  const abOverlay = page.locator('[data-testid="staff-ribbon"] svg .pm-osmd-ab-overlay');
  await expect(abOverlay).toHaveCount(1);
  await expect(abOverlay.locator('[data-ab-boundary="A"]')).toHaveText("A");
  await expect(abOverlay.locator('[data-ab-boundary="B"]')).toHaveText("B");

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const loop = window.__playerSnapshot?.practiceState?.loop;
        return Boolean(loop && loop.enabled && loop.endSeconds > loop.startSeconds);
      }),
    )
    .toBe(true);

  const clearLoopButton = page.getByTestId("staff-clear-loop");
  await expect(clearLoopButton).toBeVisible();

  // Clear the A-B loop from the staff toolbar.
  await clearLoopButton.click();
  await expect(abOverlay).toHaveCount(0);
  await expect(clearLoopButton).toHaveCount(0);
  await expect
    .poll(async () => page.evaluate(() => window.__playerSnapshot?.practiceState?.loop ?? null))
    .toBeNull();

  // 2. Switch to Play along mode and send a wrong note to verify the red ghost note overlay.
  await page.getByRole("button", { name: "Play along", exact: true }).click();
  const practiceControls = page.getByLabel("Play along practice controls");
  await expect(practiceControls).toBeVisible();
  await expect(practiceControls.getByText(/Step 1 of \d+/)).toBeVisible();

  // Wait for active target notehead highlight in the SVG live overlay.
  const liveOverlay = page.locator('[data-testid="staff-ribbon"] svg .pm-osmd-live-overlay');
  await expect(liveOverlay.locator('[data-live-state="active"]').first()).toBeAttached({
    timeout: 15_000,
  });

  // Read target pitch labels currently shown in Play Along transport so we pick a guaranteed wrong pitch.
  const targetText = await practiceControls.locator(".studio-play-along-targets").innerText();
  const wrongBinding = PLAY_ALONG_KEY_BINDINGS.find(
    ({ pitch }) => !targetText.includes(pitchToBadgeLabel(pitch)),
  );
  if (!wrongBinding) {
    throw new Error(`Could not choose a wrong key outside targets: ${targetText}`);
  }

  // Focus the workspace canvas so keyboard play-along input is not ignored as a UI control.
  const canvas2d = studioCanvas(page, "2d");
  await canvas2d.focus();

  // Hold the wrong key and immediately check for the red ghost note in the SVG overlay.
  await page.keyboard.down(wrongBinding.key);
  try {
    const ghostNote = page.locator(
      '[data-testid="staff-ribbon"] svg .pm-osmd-live-overlay [data-ghost-note]',
    );
    await expect(ghostNote).toHaveAttribute("fill", /^(#dc2626|#f87171)$/, { timeout: 2_000 });
  } finally {
    await page.keyboard.up(wrongBinding.key);
  }

  expect(pageErrors).toEqual([]);
});

async function openOriginalStaff(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const base = process.env.PIANOMOTION_PREVIEW_BASE ?? "/";
  await page.goto(`${base}${base.includes("?") ? "&" : "?"}empty=true`);
  await waitForLoadingToClear(page);
  await expect(page.getByRole("button", { name: "Play demo song", exact: true })).toBeEnabled({ timeout: 60_000 });
  await configureStudioTestOutput(page);
  await page.locator("#midi-file").setInputFiles({
    name: "wave-two.musicxml",
    mimeType: "application/vnd.recordare.musicxml+xml",
    buffer: Buffer.from(TWO_MEASURE_PIANO_MUSICXML),
  });
  await page.getByRole("button", { name: "Use file fingering", exact: true }).click();
  const initial = await settledStudio(page, 0);
  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await waitForOsmdSvg(page);
  return initial;
}

test("a score note auditions independently, then edits through the shared fingering history", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    const values = new WeakMap<AudioParam, number>();
    const setValueAtTime = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (value, startTime) {
      values.set(this, value);
      return setValueAtTime.call(this, value, startTime);
    };
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      document.documentElement.dataset.lastPreviewFrequency = String(values.get(this.frequency));
      return start.call(this, when);
    };
  });
  const initial = await openOriginalStaff(page);
  const head = page.getByTestId("staff-ribbon").locator('[data-pm-note-pitch="60"][data-pm-note-id]').first();
  await expect(head).toBeVisible();
  const noteId = await head.getAttribute("data-pm-note-id");
  expect(noteId).toBeTruthy();
  const originalAssignment = initial.draftPlan.assignments.find((entry) => entry.noteId === noteId);
  expect(originalAssignment).toBeDefined();

  const time = await page.locator("#player-seek-slider").inputValue();
  await head.click();
  await expect.poll(async () => Number(await page.locator("html").getAttribute("data-last-preview-frequency"))).toBeCloseTo(261.626, 2);
  await expect(page.locator("#player-seek-slider")).toHaveValue(time);
  expect(await page.evaluate(() => window.__playerSnapshot?.result.revision)).toBe(initial.result.revision);

  await page.getByRole("button", { name: "Play along", exact: true }).click();
  const steps = page.getByLabel("Play along practice controls").getByText(/Step 1 of \d+/);
  await expect(steps).toBeVisible();
  await head.click();
  await expect(steps).toBeVisible();
  await page.getByRole("button", { name: "Performance", exact: true }).click();

  await page.getByTestId("staff-edit-fingering").click();
  await head.click();
  await page.getByTestId("staff-finger-4").click();
  const edited = await settledStudio(page, initial.result.revision + 1);
  const assignment = edited.draftPlan.assignments.find((entry) => entry.noteId === noteId);
  expect(assignment).toMatchObject({ finger: 4, fingerMode: "manual" });

  await page.getByRole("button", { name: "Fingering", exact: true }).click();
  await studioCanvas(page, "2d").focus();
  await page.keyboard.press("Control+z");
  const undone = await settledStudio(page, edited.result.revision + 1);
  const undoneAssignment = undone.draftPlan.assignments.find((entry) => entry.noteId === noteId);
  expect(undoneAssignment?.finger).toBe(originalAssignment!.finger);
  expect(undoneAssignment?.fingerMode).toBe(originalAssignment!.fingerMode);

  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await page.getByTestId("staff-edit-fingering").click();
  await page.getByTestId("staff-toolbar").getByRole("button", { name: "Redo", exact: true }).click();
  const redone = await settledStudio(page, undone.result.revision + 1);
  expect(redone.draftPlan.assignments.find((entry) => entry.noteId === noteId)).toMatchObject({ finger: 4, fingerMode: "manual" });
  await expect(page.getByTestId("staff-ribbon").locator(`[data-pm-manual-finger-note-id="${noteId}"]`)).toHaveText("4");
  await expect(page.getByTestId("staff-ribbon").locator("svg text").filter({ hasText: /^1$/ }).first()).toBeVisible();
  await saveStudioProject(page);
  await page.reload();
  const restored = await settledStudio(page, redone.result.revision);
  expect(restored.draftPlan.assignments.find((entry) => entry.noteId === noteId)).toMatchObject({ finger: 4, fingerMode: "manual" });
});

test("harmony follows engraved measures and project exports include the source only on request", async ({ page }) => {
  test.setTimeout(180_000);
  const initial = await openOriginalStaff(page);
  const harmony = page.locator(".pm-osmd-harmony-overlay");
  await expect(harmony).toHaveCount(0);
  await page.getByTestId("staff-harmony").click();
  await expect(harmony.locator("text[data-harmony-measure][data-harmony-symbol]").first()).toBeVisible();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(harmony.locator("text[data-harmony-measure]").first()).toBeVisible();
  await page.getByTestId("staff-layout-sheet").click();
  await expect(harmony.locator("text[data-harmony-measure]").first()).toBeVisible();
  await page.getByTestId("staff-harmony").click();
  await expect(harmony).toHaveCount(0);

  const downloadPackage = async (includeScore: boolean) => {
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("menuitem", { name: "Project package (.json)", exact: true }).click();
    const checkbox = page.getByRole("checkbox", { name: "Include original MusicXML" });
    await expect(checkbox).not.toBeChecked();
    if (includeScore) await checkbox.check();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download package", exact: true }).click();
    return (await download).path();
  };
  const legacyShape = JSON.parse(await readFile(await downloadPackage(false), "utf8"));
  expect(legacyShape).not.toHaveProperty("sourceMusicXml");
  const scoreFile = await downloadPackage(true);
  expect(JSON.parse(await readFile(scoreFile, "utf8")).sourceMusicXml).toBe(TWO_MEASURE_PIANO_MUSICXML);

  await saveStudioProject(page);
  await page.locator("#project-file").setInputFiles({
    name: "wave-two.pianomotion.json",
    mimeType: "application/json",
    buffer: await readFile(scoreFile),
  });
  await expect.poll(() => page.evaluate(() => window.__playerSnapshot?.result.projectId)).not.toBe(initial.result.projectId);
  await settledStudio(page, 0);
  const staff = page.getByRole("button", { name: "Staff", exact: true });
  if (await staff.getAttribute("aria-pressed") !== "true") await staff.click();
  await expect(page.getByTestId("staff-toolbar").locator("[data-source-kind]")).toHaveAttribute("data-source-kind", "musicxml");
  await waitForOsmdSvg(page);
});

test("Keyboard Focus adapts the retained 3D canvas only in visible Split with the waterfall hidden", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadStudioSong(page);
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  const canvas = studioCanvas(page, "3d");
  if (!(await canvas.isVisible())) await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "false");
  await canvas.evaluate((el) => { el.dataset.sheetCanvasProbe = "retained"; });

  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await waitForOsmdSvg(page);
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "true");
  const splitter = page.getByTestId("studio-staff-splitter");
  const startingHeight = (await canvas.boundingBox())!.height;
  await splitter.press("End");
  await expect.poll(async () => (await canvas.boundingBox())?.height).toBeLessThan(startingHeight);
  await page.setViewportSize({ width: 880, height: 760 });
  await splitter.press("Home");
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "true");
  await expect(canvas).toHaveAttribute("data-sheet-canvas-probe", "retained");

  const focus = page.getByTestId("staff-keyboard-focus");
  await focus.click();
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "false");
  await focus.click();
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "true");
  await page.getByTestId("staff-falling-notes-toggle").click();
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "false");
  await page.getByTestId("staff-falling-notes-toggle").click();

  await page.getByTestId("staff-layout-sheet").click();
  await expect(canvas).toBeAttached();
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "false");
  await page.getByTestId("staff-layout-split").click();
  await expect(canvas).toHaveAttribute("data-keyboard-focus", "true");
  await expect(canvas).toHaveAttribute("data-sheet-canvas-probe", "retained");
});
