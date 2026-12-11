import { expect, test, type Page } from "@playwright/test";
import type { RiffScoreRegistry } from "riffscore";
import { loadStudioSong, saveStudioProject, studioMidiPath, waitForLoadingToClear } from "./studio-helpers";

test.setTimeout(180_000);

declare global {
  interface Window {
    riffScore: RiffScoreRegistry;
    __scoreEditorMidiTest: {
      getRequestCalls: () => number;
      sendNoteOn: (pitch: number, velocity?: number) => void;
    };
    __scoreAudioPeak: () => number;
  }
}

async function installVirtualKeyboard(page: Page) {
  await page.addInitScript(() => {
    const midiState = {
      requestCalls: 0,
      listeners: new Set<(event: { data: Uint8Array }) => void>(),
      onMidiMessageHandler: null as ((event: { data: Uint8Array }) => void) | null,
    };
    const fakeInput = {
      id: "virtual-piano-1",
      name: "Virtual Stage Piano",
      manufacturer: "PianoMotion Test",
      state: "connected",
      connection: "open",
      type: "input",
      addEventListener(type: string, fn: (event: { data: Uint8Array }) => void) {
        if (type === "midimessage") midiState.listeners.add(fn);
      },
      removeEventListener(type: string, fn: (event: { data: Uint8Array }) => void) {
        if (type === "midimessage") midiState.listeners.delete(fn);
      },
      get onmidimessage() {
        return midiState.onMidiMessageHandler;
      },
      set onmidimessage(fn: ((event: { data: Uint8Array }) => void) | null) {
        midiState.onMidiMessageHandler = fn;
      },
    };
    const fakeAccess = {
      inputs: new Map([["virtual-piano-1", fakeInput]]),
      outputs: new Map(),
      addEventListener() {},
      removeEventListener() {},
      onstatechange: null as unknown,
    };
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: async () => {
        midiState.requestCalls += 1;
        return fakeAccess;
      },
    });
    window.__scoreEditorMidiTest = {
      getRequestCalls: () => midiState.requestCalls,
      sendNoteOn: (pitch: number, velocity = 92) => {
        const data = new Uint8Array([0x90, pitch, velocity]);
        if (midiState.onMidiMessageHandler) midiState.onMidiMessageHandler({ data });
        for (const fn of midiState.listeners) fn({ data });
      },
    };
  });
}

function sendMidiNotes(page: Page, ...pitches: number[]) {
  return page.evaluate((notes) => {
    for (const note of notes) window.__scoreEditorMidiTest.sendNoteOn(note);
  }, pitches);
}

async function observeAudioOutput(page: Page) {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    const analysers = new Map<BaseAudioContext, AnalyserNode>();
    AudioNode.prototype.connect = function (this: AudioNode, destination: AudioNode | AudioParam, ...args: number[]) {
      const connection = Reflect.apply(connect, this, [destination, ...args]);
      if (destination instanceof AudioDestinationNode && !analysers.has(this.context)) {
        const analyser = this.context.createAnalyser();
        Reflect.apply(connect, this, [analyser]);
        analysers.set(this.context, analyser);
      }
      return connection;
    } as AudioNode["connect"];
    window.__scoreAudioPeak = () => {
      let peak = 0;
      for (const analyser of analysers.values()) {
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      }
      return peak;
    };
  });
}

function audioPeak(page: Page) {
  return page.evaluate(() => window.__scoreAudioPeak());
}

function visiblePlayheadPosition(page: Page) {
  return page.getByTestId("score-editor-host").evaluate((host) => {
    const playhead = Array.from(host.querySelectorAll<SVGElement>('[data-testid="score-playhead"], .riff-PlaybackCursor'))
      .find((cursor) => {
        const style = getComputedStyle(cursor);
        return style.visibility === "visible" && Number(style.opacity) > 0 && cursor.getClientRects().length > 0;
      });
    const line = playhead?.matches("line") ? playhead : playhead?.querySelector("line");
    if (!line) return null;
    const x = line.getBoundingClientRect().x;
    const measure = Array.from(host.querySelectorAll('[data-testid^="measure-hit-area-0-"]'))
      .find((candidate) => {
        const bounds = candidate.getBoundingClientRect();
        return x >= bounds.left && x < bounds.right;
      });
    return measure ? {
      measure: Number(measure.getAttribute("data-testid")!.split("-").at(-1)),
      offsetX: x - measure.getBoundingClientRect().left,
    } : null;
  });
}

async function visiblePlayheadMeasure(page: Page) {
  return (await visiblePlayheadPosition(page))?.measure ?? null;
}

function exportScore(page: Page) {
  return page.evaluate(() => window.riffScore.get("pianomotion-score-editor")!.export("musicxml"));
}

function readProjectIdentity(page: Page) {
  return page.evaluate(() => {
    const result = window.__playerSnapshot?.result;
    return result ? { id: result.projectId, revision: result.revision } : null;
  });
}

async function openScoreWorkspace(page: Page) {
  await waitForLoadingToClear(page);
  await expect.poll(() => readProjectIdentity(page), { timeout: 60_000 }).not.toBeNull();
  await page.getByTestId("studio-view-score").click();
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });
}

test("Score preserves a cancelled draft and applies it with the requested project identity", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 400 && res.url().includes("/audio/piano/")) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  await installVirtualKeyboard(page);
  await openEmptyStudio(page);
  await page.locator("#midi-file").setInputFiles(studioMidiPath);
  await openScoreWorkspace(page);
  const original = (await readProjectIdentity(page))!;

  // 2. Verify RiffScore did NOT automatically request MIDI access on mount
  const callsBeforeConnect = await page.evaluate(() => window.__scoreEditorMidiTest.getRequestCalls());
  expect(callsBeforeConnect).toBe(0);

  // 3. Start a new blank score and explicitly connect MIDI via user click
  await page.locator("#score-editor-new-btn").click();
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });
  await page.locator("#score-editor-connect-midi-btn").click();
  await expect(page.getByTestId("score-editor-midi-device")).toContainText("Virtual Stage Piano");

  // 4. Play a two-hand C major chord on the virtual physical MIDI keyboard (C3 + C4 + E4 + G4)
  await sendMidiNotes(page, 48, 60, 64, 67);

  await expect(page.getByTestId("score-editor-last-midi")).toContainText("C3 + C4 + E4 + G4");

  // Play a second consecutive two-hand chord (F3 + F4 + A4) to confirm beat advancement & chord stacking
  await sendMidiNotes(page, 53, 65, 69);

  await expect(page.getByTestId("score-editor-last-midi")).toContainText("F3 + F4 + A4");

  // Confirm both chords were actually written into the real RiffScore grand-staff MusicXML
  const exportedXml = await exportScore(page);
  expect(exportedXml).toContain("<step>C</step>");
  expect(exportedXml).toContain("<step>E</step>");
  expect(exportedXml).toContain("<step>G</step>");
  expect(exportedXml).toContain("<step>F</step>");
  expect(exportedXml).toContain("<step>A</step>");
  expect(exportedXml).toContain("<staff>1</staff>");
  expect(exportedXml).toContain("<staff>2</staff>");

  // Save visual screenshot of the Score Editor tab for inspection
  await page.screenshot({ path: testInfo.outputPath("score-editor.png") });

  // Cancel a new-project apply, then retry after another edit.
  await page.locator("#score-editor-apply-btn").click();
  const replaceDialog = page.getByRole("alertdialog", { name: "Unsaved changes" });
  await expect(replaceDialog).toBeVisible({ timeout: 30_000 });
  await replaceDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(replaceDialog).toHaveCount(0);
  expect(await exportScore(page)).toBe(exportedXml);
  expect(await readProjectIdentity(page)).toEqual(original);
  await sendMidiNotes(page, 72);
  await expect(page.getByTestId("score-editor-last-midi")).toContainText("C5");

  await page.locator("#score-editor-apply-btn").click();
  await expect(replaceDialog).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Discard and open" }).click();
  await expect(page.getByTestId("studio-workspace")).toHaveAttribute("data-view", "performance", { timeout: 60_000 });
  await expect(page.getByRole("banner")).toContainText("Untitled Study");
  await expect.poll(async () => {
    const project = await readProjectIdentity(page);
    return project !== null && project.id !== original.id && project.revision === 0;
  }, { timeout: 60_000 }).toBe(true);
  const study = (await readProjectIdentity(page))!;
  expect(study.id).not.toBe(original.id);

  // 6. Re-open Score tab for the newly created project, add another MIDI note, and apply IN-PLACE (no replace dialog)
  await page.getByTestId("studio-view-score").click();
  await expect(page.getByTestId("score-editor-pane")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });
  await sendMidiNotes(page, 74);
  await expect(page.getByTestId("score-editor-last-midi")).toContainText("D5");
  await page.locator("#score-editor-apply-btn").click();
  await expect(page.getByTestId("studio-workspace")).toHaveAttribute("data-view", "performance", { timeout: 60_000 });
  await expect(page.locator("#replace-project-title")).toHaveCount(0);
  await expect.poll(() => readProjectIdentity(page), { timeout: 60_000 }).toEqual({ id: study.id, revision: study.revision + 1 });

  // Verify no page errors and zero /audio/piano/*.mp3 404s
  expect(pageErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});

function scoreFixture(firstMeasure: string, secondMeasure = "") {
  return `<score-partwise version="4.0">
    <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
    <part id="P1"><measure number="1">
      <attributes><divisions>12</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      ${firstMeasure}
    </measure><measure number="2">${secondMeasure}</measure></part>
  </score-partwise>`;
}

function musicXmlNote(step: string, octave: number, duration: number, type: string, voice = 1, extra = "") {
  return `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch>
    <duration>${duration}</duration><voice>${voice}</voice><type>${type}</type>${extra}</note>`;
}

async function openEmptyStudio(page: Page) {
  const base = process.env.PIANOMOTION_PREVIEW_BASE ?? "/";
  await page.goto(`${base}${base.includes("?") ? "&" : "?"}empty=true`, { waitUntil: "commit" });
  await waitForLoadingToClear(page);
  await expect(page.getByTestId("studio-welcome")).toBeVisible({ timeout: 60_000 });
}

function seedScoreAtAppendCursor(page: Page, xml: string, lastEvent: number) {
  return page.evaluate(({ xml, lastEvent }) => {
    const api = window.riffScore.get("pianomotion-score-editor")!;
    api.import("musicxml", xml).select(0, 0, lastEvent).move("right");
  }, { xml, lastEvent });
}

function readInsertedNotes(page: Page) {
  return page.evaluate(() => {
    const xml = window.riffScore.get("pianomotion-score-editor")!.export("musicxml");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.from(doc.querySelectorAll("measure"), (measure) => Array.from(measure.querySelectorAll("note"))
      .filter((note) => note.querySelector("octave")?.textContent === "5")
      .map((note) => ({
        pitch: `${note.querySelector("step")!.textContent}5`,
        duration: note.querySelector("type")?.textContent,
        ties: Array.from(note.querySelectorAll("tie"), (tie) => tie.getAttribute("type")),
      })));
  });
}

test("the first Score draft survives navigation and MIDI respects triplets and ties", async ({ page }) => {
  await installVirtualKeyboard(page);
  await openEmptyStudio(page);
  await page.locator("#welcome-new-score-btn").click();
  const pane = page.getByTestId("score-editor-pane");
  await expect(pane).toBeVisible();
  await page.locator("#score-editor-connect-midi-btn").click();
  await expect(page.getByTestId("score-editor-midi-device")).toContainText("Virtual Stage Piano");

  await sendMidiNotes(page, 81);
  await expect(page.getByTestId("score-editor-last-midi")).toContainText("A5");
  const draft = await exportScore(page);
  expect(draft).toContain("<octave>5</octave>");
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(page.getByTestId("studio-welcome")).toBeVisible();
  await sendMidiNotes(page, 72);
  await page.getByTestId("studio-view-score").click();
  await expect(pane).toBeVisible();
  expect(await exportScore(page)).toBe(draft);

  const nineTripletEighths = Array.from({ length: 9 }, (_, i) => {
    const modification = "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>";
    const notation = i % 3 === 0 ? '<notations><tuplet type="start"/></notations>'
      : i % 3 === 2 ? '<notations><tuplet type="stop"/></notations>' : "";
    return musicXmlNote("C", 4, 4, "eighth", 1, modification + notation);
  }).join("");
  await seedScoreAtAppendCursor(page, scoreFixture(nineTripletEighths), 8);
  await sendMidiNotes(page, 72);
  await expect.poll(() => readInsertedNotes(page)).toEqual([
    [{ pitch: "C5", duration: "quarter", ties: [] }],
    [],
  ]);

  const quarters = musicXmlNote("C", 4, 12, "quarter").repeat(3);
  await seedScoreAtAppendCursor(page, scoreFixture(quarters), 2);
  await pane.getByRole("button", { name: "1/2", exact: true }).click();
  await sendMidiNotes(page, 72, 76, 79);
  await expect.poll(() => readInsertedNotes(page)).toEqual([
    ["C5", "E5", "G5"].map((pitch) => ({ pitch, duration: "quarter", ties: ["start"] })),
    ["C5", "E5", "G5"].map((pitch) => ({ pitch, duration: "quarter", ties: ["stop"] })),
  ]);

  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await page.locator("#welcome-new-score-btn").click();
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible();
  expect(await exportScore(page)).not.toContain("<octave>5</octave>");
});

test("a source with two voices on one staff cannot be replaced by a lossy Score import", async ({ page }) => {
  await openEmptyStudio(page);
  const xml = scoreFixture(musicXmlNote("C", 4, 48, "whole") + "<backup><duration>48</duration></backup>"
    + musicXmlNote("G", 5, 48, "whole", 2));
  await page.locator("#midi-file").setInputFiles({
    name: "two-voices.musicxml", mimeType: "application/vnd.recordare.musicxml+xml", buffer: Buffer.from(xml),
  });
  await openScoreWorkspace(page);
  const original = await readProjectIdentity(page);
  const warning = page.getByTestId("score-editor-lossy-import-warning");
  await expect(warning).toContainText("multiple voices on one staff");
  await page.getByTestId("score-editor-warnings").getByRole("button", { name: "Close" }).click();
  await expect(warning).toBeVisible();
  await expect(page.locator("#score-editor-apply-btn")).toBeDisabled();
  expect(await readProjectIdentity(page)).toEqual(original);
  await page.locator("#score-editor-new-btn").click();
  await expect(warning).toHaveCount(0);
  await expect(page.locator("#score-editor-apply-btn")).toBeEnabled();
});

test("Play previews the first draft and returns to idle when the score ends", async ({ page }, testInfo) => {
  await observeAudioOutput(page);
  await openEmptyStudio(page);
  await page.locator("#welcome-new-score-btn").click();
  const editor = page.getByTestId("score-editor-host");
  await expect(editor.locator("svg").first()).toBeVisible({ timeout: 30_000 });
  await expect(editor.locator(".riff-InstrumentSelector")).toBeHidden();
  await expect(editor.locator(".riff-Toolbar__library-wrapper")).toBeHidden();
  await expect(editor.locator(".riff-PlaybackControls__bpm-input")).toBeVisible();
  const studioLibrary = page.getByTestId("studio-tool-rail")
    .getByRole("button", { name: "Browse melody library", exact: true });
  await expect(studioLibrary).toBeVisible();
  await page.getByTestId("score-editor-pane").screenshot({ path: testInfo.outputPath("score-toolbar.png") });
  const play = page.locator("#score-editor-play-btn");
  const stop = page.locator("#score-editor-stop-btn");
  const playbackStatus = page.getByTestId("score-editor-playback-status");
  await play.click();
  await expect(page.getByTestId("score-editor-error")).toContainText(/no playable notes/i);

  await page.evaluate(() => {
    window.riffScore.get("pianomotion-score-editor")!.select(0, 0, 0).addNote("A4", "whole", false, { mode: "overwrite" });
  });
  const pending = page.getByTestId("score-draft-status");
  await expect(pending).toHaveText("Score changes not applied");
  await expect.poll(() => audioPeak(page)).toBeLessThan(0.001);

  await play.click();
  await expect(stop).toBeEnabled();
  await expect(playbackStatus).toHaveText("Preview playing");
  await expect.poll(() => audioPeak(page)).toBeGreaterThan(0.001);
  await expect.poll(() => visiblePlayheadMeasure(page)).toBe(0);
  await expect(play).toBeEnabled({ timeout: 15_000 });
  await expect(stop).toBeDisabled();
  await expect.poll(() => visiblePlayheadMeasure(page)).toBeNull();
  await expect(pending).toHaveText("Score changes not applied");
  expect(await readProjectIdentity(page)).toBeNull();
});

test("Score fullscreen exits with the visible button, Escape, and the original shortcut", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openEmptyStudio(page);
  await page.locator("#welcome-new-score-btn").click();
  const host = page.getByTestId("score-editor-host");
  const enter = host.getByRole("button", { name: "Fullscreen", exact: true });
  const exit = host.getByRole("button", { name: "Exit Fullscreen", exact: true });
  await expect(enter).toBeVisible();
  await page.evaluate(() => {
    window.riffScore.get("pianomotion-score-editor")!.select(0, 0, 0)
      .addNote("A4", "quarter", false, { mode: "overwrite" });
  });
  await expect(host.locator(".NoteHead")).toHaveCount(1);
  const draft = await exportScore(page);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await enter.click();
    await expect(exit).toBeInViewport({ ratio: 1 });
    await exit.click({ timeout: 5000 });
    await expect(enter).toBeVisible();

    await enter.click();
    await expect(exit).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`score-fullscreen-${width}.png`) });
    await page.keyboard.press("Escape");
    await expect(enter).toBeVisible();
    expect(await exportScore(page)).toBe(draft);
  }

  await host.locator(".riff-ScoreCanvas").focus();
  await page.keyboard.press("Control+Shift+F");
  await expect(exit).toBeVisible();
  await host.locator(".riff-ScoreCanvas").focus();
  await page.keyboard.press("Control+Shift+F");
  await expect(enter).toBeVisible();
});

test("the Score playhead moves continuously through actual noteheads without changing selection", async ({ page }) => {
  await observeAudioOutput(page);
  await openEmptyStudio(page);
  await page.locator("#welcome-new-score-btn").click();
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });
  const score = scoreFixture(
    '<direction><sound tempo="60"/></direction>' + musicXmlNote("C", 4, 24, "half") + musicXmlNote("D", 4, 24, "half"),
    musicXmlNote("E", 4, 48, "whole"),
  );
  const selection = await page.evaluate((xml) => {
    const api = window.riffScore.get("pianomotion-score-editor")!;
    api.import("musicxml", xml).select(1, 0, 0);
    return api.getSelection();
  }, score);
  await expect.poll(() => visiblePlayheadMeasure(page)).toBeNull();
  await page.evaluate(() => document.fonts.ready);
  await page.locator("#score-editor-play-btn").click();
  const { frames, noteCenters } = await page.getByTestId("score-editor-host").evaluate((host) =>
    new Promise<{ frames: Array<{ time: number; x: number }>; noteCenters: number[] }>((resolve) => {
      const frames: Array<{ time: number; x: number }> = [];
      const noteCenters = Array.from(host.querySelectorAll(".NoteHead"), (note) => {
        const bounds = note.getBoundingClientRect();
        return bounds.left + bounds.width / 2;
      });
      const timeout = performance.now() + 10_000;
      let start: number | undefined;
      const sample = (now: number) => {
        const playhead = host.querySelector('[data-testid="score-playhead"]');
        const line = playhead?.matches("line") ? playhead : playhead?.querySelector("line");
        if (playhead && line && getComputedStyle(playhead).visibility === "visible" && playhead.getClientRects().length) {
          start ??= now;
          frames.push({ time: now - start, x: line.getBoundingClientRect().x });
        }
        if (now >= timeout || (start !== undefined && now - start >= 4200)) resolve({ frames, noteCenters });
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }),
  );
  expect(new Set(frames.filter((frame) => frame.time < 1000).map((frame) => Math.round(frame.x))).size).toBeGreaterThan(8);
  for (const [index, time] of [0, 2000, 4000].entries()) {
    const frame = frames.reduce((closest, candidate) =>
      Math.abs(candidate.time - time) < Math.abs(closest.time - time) ? candidate : closest);
    expect(Math.abs(frame.time - time)).toBeLessThan(80);
    expect(Math.abs(frame.x - noteCenters[index]!)).toBeLessThan(4);
  }
  await expect.poll(() => visiblePlayheadMeasure(page), { timeout: 12_000 }).toBe(1);
  expect(await page.evaluate(() => window.riffScore.get("pianomotion-score-editor")!.getSelection())).toEqual(selection);
  await page.locator("#score-editor-stop-btn").click();
  await expect.poll(() => visiblePlayheadMeasure(page)).toBeNull();
});

test("Performance and Score share notation zoom without changing the editable score", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadStudioSong(page, { dimension: "2d" });
  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await page.getByTestId("staff-layout-ribbon").click();
  const performanceZoom = page.getByTestId("staff-toolbar").getByRole("group", { name: "Notation zoom" });
  await expect(performanceZoom.getByRole("button", { name: "Auto", exact: true })).toHaveAttribute("aria-pressed", "true");
  for (let step = 0; step < 6; step += 1) {
    await performanceZoom.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  await expect(performanceZoom.getByRole("button", { name: "128%" })).toBeVisible();

  await openScoreWorkspace(page);
  const pane = page.getByTestId("score-editor-pane");
  const scoreZoom = pane.getByRole("group", { name: "Notation zoom" });
  const notehead = pane.locator(".NoteHead").first();
  await expect(scoreZoom.getByRole("button", { name: "128%" })).toBeVisible();
  await expect(pane.locator(".riff-EditorFooter__zoom")).toBeHidden();
  await expect(notehead).toBeVisible();
  const noteWidth = () => notehead.evaluate((note) => note.getBoundingClientRect().width);
  const initialWidth = await noteWidth();
  const originalXml = await exportScore(page);
  const selection = await page.evaluate(() => {
    const api = window.riffScore.get("pianomotion-score-editor")!;
    api.select(0, 0, 0);
    return api.getSelection();
  });
  await scoreZoom.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(scoreZoom.getByRole("button", { name: "138%" })).toBeVisible();
  await expect.poll(async () => Math.abs((await noteWidth()) / initialWidth - 1.38 / 1.28)).toBeLessThan(0.03);
  expect(await exportScore(page)).toBe(originalXml);
  expect(await page.evaluate(() => window.riffScore.get("pianomotion-score-editor")!.getSelection())).toEqual(selection);
  await expect(page.getByTestId("score-draft-status")).toHaveCount(0);
  await pane.screenshot({ path: testInfo.outputPath("score-zoom.png") });

  await page.evaluate(() => {
    window.riffScore.get("pianomotion-score-editor")!.select(0, 0, 0)
      .addNote("A6", "quarter", false, { mode: "overwrite" });
  });
  const editedXml = await exportScore(page);
  expect(editedXml).not.toBe(originalXml);
  await expect(page.getByTestId("score-draft-status")).toHaveText("Score changes not applied");
  await scoreZoom.getByRole("button", { name: "Zoom out", exact: true }).click();
  await expect(scoreZoom.getByRole("button", { name: "128%" })).toBeVisible();
  await scoreZoom.getByRole("button", { name: "Zoom in", exact: true }).click();
  expect(await exportScore(page)).toBe(editedXml);

  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(performanceZoom.getByRole("button", { name: "138%" })).toBeVisible();
  await page.getByTestId("studio-view-score").click();
  await scoreZoom.getByRole("button", { name: "138%" }).click();
  await expect(scoreZoom.getByRole("button", { name: "Auto", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => Math.abs((await noteWidth()) / initialWidth - 1 / 1.28)).toBeLessThan(0.03);
});

test("long scores follow the Ribbon playhead and rewind to the left edge when preview ends", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openEmptyStudio(page);
  await page.locator("#welcome-new-score-btn").click();
  const host = page.getByTestId("score-editor-host");
  await expect(host.locator("svg").first()).toBeVisible();
  const notes = ["C", "D", "E", "G"].map((step) => musicXmlNote(step, 4, 12, "quarter")).join("");
  const score = scoreFixture('<direction><sound tempo="160"/></direction>' + notes, notes)
    .replace("</part>", Array.from({ length: 10 }, (_, index) =>
      `<measure number="${index + 3}">${notes}</measure>`).join("") + "</part>");
  await page.evaluate((xml) => {
    window.riffScore.get("pianomotion-score-editor")!.import("musicxml", xml);
  }, score);
  await expect(host.locator(".NoteHead")).toHaveCount(48);
  const play = page.locator("#score-editor-play-btn");
  await play.click();
  const frames = await host.evaluate((editor) => new Promise<Array<{ scroll: number; line: number; width: number }>>((resolve) => {
    const samples: Array<{ scroll: number; line: number; width: number }> = [];
    const deadline = performance.now() + 12_000;
    const sample = (now: number) => {
      const playhead = editor.querySelector('[data-testid="score-playhead"]');
      const line = playhead?.matches("line") ? playhead : playhead?.querySelector("line");
      for (let scroller = line?.parentElement; scroller && editor.contains(scroller); scroller = scroller.parentElement) {
        if (!(scroller instanceof HTMLElement) || scroller.scrollLeft < 10 ||
          scroller.scrollLeft >= scroller.scrollWidth - scroller.clientWidth - 10) continue;
        samples.push({ scroll: scroller.scrollLeft, line: line!.getBoundingClientRect().x - scroller.getBoundingClientRect().left,
          width: scroller.clientWidth });
        break;
      }
      if (now >= deadline || samples.length >= 24) resolve(samples);
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
  expect(frames).toHaveLength(24);
  expect(frames.at(-1)!.scroll - frames[0]!.scroll).toBeGreaterThan(10);
  expect(new Set(frames.map(({ scroll }) => scroll)).size).toBeGreaterThan(10);
  expect(Math.max(...frames.map(({ line, width }) => Math.abs(line - width * 0.35)))).toBeLessThan(3);
  await host.screenshot({ path: testInfo.outputPath("score-ribbon-follow.png") });

  const zoom = page.getByTestId("score-editor-pane").getByRole("group", { name: "Notation zoom" });
  await zoom.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(zoom.getByRole("button", { name: "110%" })).toBeVisible();
  await expect(page.locator("#score-editor-stop-btn")).toBeEnabled();
  await expect.poll(() => host.locator(".riff-ScoreCanvas").evaluate((scroller) => {
    const line = scroller.querySelector('[data-testid="score-playhead"]');
    if (!line || scroller.scrollLeft < 10) return Number.POSITIVE_INFINITY;
    const lineX = line.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
    return Math.abs(lineX - 0.35 * scroller.clientWidth);
  })).toBeLessThan(3);

  await expect(play).toBeEnabled({ timeout: 35_000 });
  await expect(host.getByTestId("score-playhead")).toHaveCount(0);
  const positionsAfterEnd = await host.locator(".riff-ScoreCanvas").evaluate(async (canvas) => {
    const positions = [canvas.scrollLeft];
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      positions.push(canvas.scrollLeft);
    }
    return positions;
  });
  expect(positionsAfterEnd).toEqual([0, 0, 0, 0]);
  await host.screenshot({ path: testInfo.outputPath("score-rewound.png") });

  await openEmptyStudio(page);
  await page.locator("#welcome-new-score-btn").click();
  await expect(zoom.getByRole("button", { name: "110%" })).toBeVisible();
});

test("saved Habanera previews locally and distinguishes Score edits from saved changes", async ({ page }) => {
  test.setTimeout(240_000);
  await observeAudioOutput(page);
  await openEmptyStudio(page);
  await page.getByTestId("studio-tool-rail").getByRole("button", { name: "Browse melody library", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Melody library", exact: true });
  await library.getByRole("searchbox", { name: "Search melodies" }).fill("Habanera");
  await library.getByRole("button", { name: /^Open Habanera/ }).click();
  await openScoreWorkspace(page);
  const original = (await readProjectIdentity(page))!;
  await saveStudioProject(page);
  const status = page.getByTestId("studio-status").locator(".studio-status-label");
  await expect(status).toHaveText("All changes saved");

  const play = page.locator("#score-editor-play-btn");
  const stop = page.locator("#score-editor-stop-btn");
  await expect.poll(() => audioPeak(page)).toBeLessThan(0.001);
  await play.click();
  await expect(page.getByTestId("score-editor-playback-status")).toHaveText("Preview playing");
  await expect.poll(() => audioPeak(page)).toBeGreaterThan(0.001);
  await expect.poll(() => visiblePlayheadMeasure(page)).not.toBeNull();
  await stop.click();
  await expect(play).toBeEnabled();
  await expect.poll(() => visiblePlayheadMeasure(page)).toBeNull();
  await expect.poll(() => audioPeak(page)).toBeLessThan(0.001);
  await expect(status).toHaveText("All changes saved");

  await play.click();
  await expect(page.getByTestId("score-editor-playback-status")).toHaveText("Preview playing");
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect.poll(() => audioPeak(page)).toBeLessThan(0.001);
  await page.getByTestId("studio-view-score").click();
  await expect(stop).toBeDisabled();
  await expect.poll(() => visiblePlayheadMeasure(page)).toBeNull();

  await page.evaluate(() => {
    window.riffScore.get("pianomotion-score-editor")!.select(0, 0, 0).addNote("D6", "quarter", false, { mode: "overwrite" });
  });
  await expect(status).toHaveText("Score changes not applied");
  expect(await readProjectIdentity(page)).toEqual(original);
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(status).toHaveText("Score changes not applied");
  await page.getByTestId("studio-view-score").click();
  await expect(status).toHaveText("Score changes not applied");
  await page.locator("#score-editor-apply-btn").click();
  await expect.poll(() => readProjectIdentity(page), { timeout: 90_000 }).toEqual({ id: original.id, revision: original.revision + 1 });
  await expect(status).not.toHaveText("Score changes not applied");
});
