import { expect, test } from "@playwright/test";
import { loadStudioSong } from "./studio-helpers";

test.setTimeout(180_000);

test("Score editor tab loads cleanly without unauthorized MIDI prompt or Tone CDN 404s, supports MIDI step input, and applies edits back to Studio", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 400 && res.url().includes("/audio/piano/")) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  // Track navigator.requestMIDIAccess calls + install a deterministic virtual MIDI keyboard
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
    (window as unknown as {
      __scoreEditorMidiTest?: {
        getRequestCalls: () => number;
        sendNoteOn: (pitch: number, velocity?: number) => void;
      };
    }).__scoreEditorMidiTest = {
      getRequestCalls: () => midiState.requestCalls,
      sendNoteOn: (pitch: number, velocity = 92) => {
        const data = new Uint8Array([0x90, pitch, velocity]);
        if (midiState.onMidiMessageHandler) midiState.onMidiMessageHandler({ data });
        for (const fn of midiState.listeners) fn({ data });
      },
    };
  });

  await loadStudioSong(page, { dimension: "2d" });

  // 1. Switch to Score tab
  await page.getByTestId("studio-view-score").click();
  await expect(page.getByTestId("score-editor-pane")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });

  // 2. Verify RiffScore did NOT automatically request MIDI access on mount
  const callsBeforeConnect = await page.evaluate(
    () => (window as unknown as { __scoreEditorMidiTest: { getRequestCalls: () => number } }).__scoreEditorMidiTest.getRequestCalls(),
  );
  expect(callsBeforeConnect).toBe(0);

  // 3. Start a new blank score and explicitly connect MIDI via user click
  await page.locator("#score-editor-new-btn").click();
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });
  await page.locator("#score-editor-connect-midi-btn").click();
  await expect(page.getByTestId("score-editor-midi-device")).toContainText("Virtual Stage Piano");

  // 4. Play a two-hand C major chord on the virtual physical MIDI keyboard (C3 + C4 + E4 + G4)
  await page.evaluate(() => {
    const midi = (window as unknown as {
      __scoreEditorMidiTest: { sendNoteOn: (pitch: number, velocity?: number) => void };
    }).__scoreEditorMidiTest;
    midi.sendNoteOn(48, 86); // C3 -> bass
    midi.sendNoteOn(60, 92); // C4 -> treble
    midi.sendNoteOn(64, 92); // E4 -> treble
    midi.sendNoteOn(67, 92); // G4 -> treble
  });

  await expect(page.getByTestId("score-editor-last-midi")).toContainText("C3 + C4 + E4 + G4");

  // Play a second consecutive two-hand chord (F3 + F4 + A4) to confirm beat advancement & chord stacking
  await page.evaluate(() => {
    const midi = (window as unknown as {
      __scoreEditorMidiTest: { sendNoteOn: (pitch: number, velocity?: number) => void };
    }).__scoreEditorMidiTest;
    midi.sendNoteOn(53, 84); // F3 -> bass
    midi.sendNoteOn(65, 90); // F4 -> treble
    midi.sendNoteOn(69, 90); // A4 -> treble
  });

  await expect(page.getByTestId("score-editor-last-midi")).toContainText("F3 + F4 + A4");

  // Confirm both chords were actually written into the real RiffScore grand-staff MusicXML
  const exportedXml = await page.evaluate(() => {
    const api = (window as unknown as {
      riffScore?: { get(id: string): { export(fmt: string): string } | undefined };
    }).riffScore?.get("pianomotion-score-editor");
    return api?.export("musicxml") ?? "";
  });
  expect(exportedXml).toContain("<step>C</step>");
  expect(exportedXml).toContain("<step>E</step>");
  expect(exportedXml).toContain("<step>G</step>");
  expect(exportedXml).toContain("<step>F</step>");
  expect(exportedXml).toContain("<step>A</step>");
  expect(exportedXml).toContain("<staff>1</staff>");
  expect(exportedXml).toContain("<staff>2</staff>");

  // Save visual screenshot of the Score Editor tab for inspection
  await page.screenshot({ path: testInfo.outputPath("score-editor.png") });

  // 5. Apply new blank score over unsaved open song -> confirm replace dialog -> Performance view
  await page.locator("#score-editor-apply-btn").click();
  await expect(page.locator("#replace-project-title")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Discard and open" }).click();
  await expect(page.getByTestId("studio-workspace")).toHaveAttribute("data-view", "performance", { timeout: 60_000 });
  await expect(page.getByRole("banner")).toContainText("Untitled Study");

  // 6. Re-open Score tab for the newly created project, add another MIDI note, and apply IN-PLACE (no replace dialog)
  await page.getByTestId("studio-view-score").click();
  await expect(page.getByTestId("score-editor-pane")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("score-editor-host").locator("svg").first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    const midi = (window as unknown as {
      __scoreEditorMidiTest: { sendNoteOn: (pitch: number, velocity?: number) => void };
    }).__scoreEditorMidiTest;
    midi.sendNoteOn(72, 92); // C5 -> treble
  });
  await expect(page.getByTestId("score-editor-last-midi")).toContainText("C5");
  await page.locator("#score-editor-apply-btn").click();
  await expect(page.getByTestId("studio-workspace")).toHaveAttribute("data-view", "performance", { timeout: 60_000 });
  await expect(page.locator("#replace-project-title")).toHaveCount(0);

  // Verify no page errors and zero /audio/piano/*.mp3 404s
  expect(pageErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});
