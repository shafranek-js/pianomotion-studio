import path from "node:path";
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
      lessonPedal: (value: number) => input.onmidimessage?.({
        data: new Uint8Array([176, 64, value]), timeStamp: performance.now(),
      }),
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
  await expect(panel.getByText("60 BPM", { exact: true })).toHaveCount(0);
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
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible();
  await expect(panel).toContainText("✓*");
  await panel.getByRole("combobox", { name: "Language", exact: true }).selectOption("ru");
  await panel.getByText("Закрыть", { exact: true }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  await learn.click({ timeout: 120000 });
  await dialog.getByText("Продолжить", { exact: true }).click();
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible({timeout:60000});
  await expect(panel).toContainText("✓*");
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
  await page.getByTestId("practice-mode-flow").click();
  await action("80 BPM").click();
  await expect(action("80 BPM")).toHaveAttribute("aria-pressed", "true", { timeout: 60000 });
  await button("2D").click();
  await action("Listen").click();
  await expect.poll(() => page.evaluate(() => window.__playerSnapshot?.viewMode)).toBe("performance");
  await expect.poll(() => page.evaluate(() => window.__playerSnapshot?.currentTimeSeconds), { timeout: 30000 }).toBeGreaterThan(0);
  await action("Wait").click();
  await expect(page.getByTestId("practice-mode-wait")).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByTestId("learn-attempt-count")).toHaveText("0 / 3");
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
    if (mode === "perform") await action("Perform").click();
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
    // Each mode starts at zero despite the earlier successful Wait run.
    await expect(panel.getByTestId("learn-attempt-count")).toHaveText("0 / 3");
    for (let pass = 1; pass <= (mode === "perform" ? 3 : 1); pass++) {
      await page.clock.fastForward(3000);
      for (let beat = 0; beat < 32; beat++) {
        await key();
        await page.clock.fastForward(750);
      }
      await page.clock.fastForward(1000);
      await expect(panel.getByTestId("learn-attempt-count")).toHaveText(pass + " / 3");
      await expect(panel.locator(".learn-result-metrics b")).toHaveText(["100%", "100%"]);
      if (pass === 3) {
        await expect(countdown).toHaveCount(0);
        await expect(panel.locator(".learn-advance")).toBeVisible();
      } else {
        await expect(countdown).toContainText("2");
        if (mode === "perform") await page.clock.fastForward(2000);
      }
    }
  }
});

test("Learn hands-free controls, Focus and drill recovery", async ({ page }) => {
  test.setTimeout(240000);
  await page.clock.install();
  await installLessonMidi(page);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await button("Learn").click({ timeout: 120000 });
  const catalog = page.locator("dialog.learn");
  await catalog.getByText("Download", { exact: true }).click();
  await catalog.locator(".learn-entry").first().click({ timeout: 60000 });
  const panel = page.locator("aside.learn-panel");
  await expect(panel).toBeVisible({ timeout: 60000 });
  await button("2D").click();
  await panel.locator(".learn-connect").click();
  await panel.getByRole("checkbox", { name: "Auto Repeat" }).uncheck();
  await panel.locator(".learn-midi-shortcuts summary").click();
  const enable = panel.getByRole("checkbox", { name: "Enable MIDI shortcuts" });
  await expect(enable).not.toBeChecked();
  await enable.check();
  await page.getByTestId("midi-shortcut-keyboard-size").selectOption("61");
  await expect(page.getByTestId("midi-shortcut-restart")).toHaveValue("36");
  await page.getByTestId("midi-shortcut-keyboard-size").selectOption("88");
  await page.getByTestId("midi-shortcut-next").selectOption("60");
  await panel.getByRole("checkbox", { name: "Use a pedal shortcut" }).check();
  await panel.locator(".learn-midi-shortcuts summary").click();
  const play = (pitches: number[]) => page.evaluate((notes) => {
    const key = (window as unknown as {lessonKey: (pitch: number) => void}).lessonKey;
    notes.forEach(key);
  }, pitches);
  await play([23]);
  await expect(panel.locator(".learn-controls button").first()).toHaveAttribute("aria-pressed", "true");
  await play([24]);
  await expect(page.getByTestId("practice-mode-wait")).toHaveAttribute("aria-pressed", "true");
  await button("Focus mode").click();
  const hud = page.getByTestId("lesson-hud");
  await expect(hud).toContainText("Quarter Notes");
  await expect(hud).not.toContainText("BPM");
  await play([61]);
  await expect(hud).toContainText("C♯4");
  await play(Array(32).fill(60));
  await expect(hud).toContainText("Try again");
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("learn-attempt-count")).toHaveText("0 / 3");
  const review = page.getByTestId("lesson-review");
  await expect(review).toContainText("C♯4");
  await expect(review).toContainText("C4");
  await review.getByRole("button", { name: "Drill bar 1", exact: true }).click();
  await expect(page.getByTestId("practice-mode-wait")).toHaveAttribute("aria-pressed", "true");
  await expect(review.getByRole("button", { name: "Stop drill", exact: true })).toBeVisible();
  await play(Array(8).fill(60));
  await expect(review.getByRole("button", { name: "Stop drill", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("practice-mode-wait")).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByTestId("learn-attempt-count")).toHaveText("0 / 3");
  await play([25]);
  await expect(page.getByTestId("practice-mode-flow")).toHaveAttribute("aria-pressed", "true");
  await play([26]);
  await expect(page.getByTestId("practice-mode-perform")).toHaveAttribute("aria-pressed", "true");
  await play([24]);
  await play([60, 21]);
  await play(Array(32).fill(60));
  await expect(panel.getByText("1 / 3", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const pedal = (window as unknown as {lessonPedal: (value:number) => void}).lessonPedal;
    pedal(127);
    pedal(0);
  });
  await expect(panel.locator("h2")).toContainText("Straight Eighths", {timeout: 60000});
});

test("Learn adaptive tempo advances by 5 BPM, stops at goal and separates hand steps", async ({ page }) => {
  test.setTimeout(300000);
  await page.clock.install();
  await installLessonMidi(page);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await button("Learn").click({ timeout: 120000 });
  const catalog = page.locator("dialog.learn");
  await catalog.getByText("Download", { exact: true }).click();
  await catalog.locator(".learn-entry").first().click({ timeout: 60000 });
  const panel = page.locator("aside.learn-panel");
  await expect(panel).toBeVisible({ timeout: 60000 });
  await button("2D").click();
  await panel.locator(".learn-connect").click();
  const coach = panel.locator(".learn-coach");
  await coach.locator("summary").click();
  const steps = coach.locator("li");
  await expect(steps).toHaveCount(4);
  await expect(coach.getByRole("checkbox")).toHaveCount(1);
  await coach.getByRole("checkbox").check();
  await coach.getByRole("spinbutton", { name: "Goal" }).fill("45");
  await coach.getByRole("spinbutton", { name: "Goal" }).blur();
  const epoch = new Date(await page.evaluate(() => Date.now()));
  await page.clock.pauseAt(new Date(epoch.getTime() + 2000));
  await steps.nth(2).getByRole("button").click();
  const rt = page.getByTestId("play-along-realtime-status");
  await expect(rt).toHaveClass(/count-in/);
  const playRun = async (bpm: number) => {
    await expect(panel.locator(".learn-status")).toContainText(String(bpm));
    const beat = 60000 / bpm;
    await page.clock.fastForward(Math.ceil(4 * beat));
    for (let i = 0; i < 32; i++) {
      await page.evaluate(() => (window as unknown as { lessonKey: (p: number) => void }).lessonKey(60));
      await page.clock.fastForward(Math.round(beat));
    }
    await page.clock.fastForward(1100);
    await expect(panel.locator(".learn-result-metrics b")).toHaveText(["100%", "100%"]);
  };
  const manualRestart = () => page.evaluate(() => window.dispatchEvent(
    new CustomEvent("lesson-shortcut", { detail: "restart" }),
  ));
  await playRun(40);
  await page.clock.fastForward(2100);
  await playRun(40);
  await panel.getByRole("checkbox", { name: "Auto Repeat" }).uncheck();
  await manualRestart();
  await expect(rt).toHaveClass(/count-in/);
  await playRun(40);
  await manualRestart();
  await expect(rt).toHaveClass(/count-in/);
  await expect(panel.locator(".learn-status")).toContainText("45");
  await playRun(45);
  await manualRestart();
  await playRun(45);
  await manualRestart();
  await playRun(45);
  await expect(rt).toHaveClass(/completed/);
  await expect(panel.locator(".learn-progress-unmatched")).toContainText("Practice only");
  const tempos = panel.locator(".learn-progress-tempo");
  await expect(tempos.first().locator("b")).toHaveText(["3 / 3", "0 / 3"]);
  await expect(tempos.nth(1).locator("b")).toHaveText(["0 / 3", "0 / 3"]);
  await expect(steps.nth(2)).toHaveAttribute("data-done", "true");
  await page.clock.resume();
  await panel.getByText("Back to course", { exact: true }).click();
  await catalog.locator(".learn-entry").nth(5).click();
  await expect(panel.locator("h2")).toContainText("Rhythm Coordination", { timeout: 60000 });
  await coach.locator("summary").click();
  await expect(steps).toHaveCount(6);
  for (const [i, name] of [[1, "Right hand"], [2, "Left hand"], [3, "Both hands"]] as const) {
    await steps.nth(i).getByRole("button").click();
    await expect(page.getByRole("group", {name: "Hand practice mode"}).getByRole("button", {name, exact:true})).toHaveAttribute("aria-pressed", "true");
  }
});

test("C Minor Blues Scale separates untimed Wait from Flow and Perform", async ({ page }) => {
  test.setTimeout(300000);
  await installLessonMidi(page);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await button("Learn").click({ timeout: 120000 });
  const catalog = page.locator("dialog.learn");
  await catalog.getByText("Download", { exact: true }).click();
  const scales = catalog.locator("details").nth(3);
  await scales.waitFor({ timeout: 60000 });
  if (!(await scales.evaluate(el => el.hasAttribute("open")))) await scales.locator("summary").click();
  await scales.locator(".learn-entry").first().click();
  const panel = page.locator("aside.learn-panel");
  await expect(panel.locator("h2")).toContainText("C Minor Blues Scale", { timeout: 60000 });
  await button("2D").click();
  await panel.locator(".learn-connect").click();
  await expect(panel.getByText("40 BPM", { exact: true })).toHaveCount(0);
  await panel.getByRole("checkbox", { name: "Auto Repeat" }).uncheck();
  for (let n = 1; n <= 3; n++) {
    if (n > 1) await button("Restart from beginning").click();
    await page.evaluate(async delay => {
      const key = (window as unknown as { lessonKey(pitch: number): void }).lessonKey;
      const scale = [60, 63, 65, 66, 67, 70, 72];
      for (let i = 0; i < 2; i++) {
        scale.forEach(key);
        await new Promise(resolve => setTimeout(resolve, delay));
        [...scale].reverse().forEach(key);
      }
    }, n * 90);
    await expect(panel.getByText(n + " / 3", {exact:true})).toBeVisible();
  }
  const advance = panel.locator(".learn-advance");
  await expect(advance).toContainText("Flow");
  await advance.click();
  await expect(page.getByTestId("practice-mode-flow")).toHaveAttribute("aria-pressed","true");
  await expect(panel.getByTestId("learn-attempt-count")).toHaveText("0 / 3");
  await panel.getByText("60 BPM", {exact:true}).click();
  await expect(panel.getByText("60 BPM", {exact:true})).toHaveAttribute("aria-pressed","true", {timeout:60000});
  await page.getByTestId("practice-mode-perform").click();
  await expect(panel.getByTestId("learn-attempt-count")).toHaveText("0 / 3");
  await page.getByTestId("practice-mode-wait").click();
  await expect(panel.getByText("3 / 3", {exact:true})).toBeVisible();
  await expect(panel.getByText("60 BPM", {exact:true})).toHaveCount(0);
});

test("Learn migrates legacy BPM attempts only once and keeps manual completion separate", async ({page}) => {
  test.setTimeout(180000);
  await page.goto("/");
  const learn = page.getByRole("button", {name:"Learn",exact:true}).first();
  await learn.waitFor({timeout:120000});
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("pianomotion-learn-progress", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("journal");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction("journal", "readwrite");
        tx.objectStore("journal").put({ courses: { [JSON.stringify("blues")]: {
          attempts: {
            [JSON.stringify(["m01-e01",40])]: { count: 2 },
            [JSON.stringify(["m01-e01",60])]: { count: 1 },
            [JSON.stringify(["m01-e02",80])]: { count: 3, method: "manual" },
          },
        } } }, "local");
        tx.oncomplete = () => {open.result.close(); resolve();};
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  for (let i=0;i<2;i++) {
    await page.reload();
    await learn.click({timeout:60000});
    await expect(page.locator("dialog.learn")).toBeVisible();
    await expect.poll(() => page.evaluate(() => new Promise(resolve => {
      const open = indexedDB.open("pianomotion-learn-progress");
      open.onsuccess = () => {
        const read = open.result.transaction("journal").objectStore("journal").get("local");
        read.onsuccess = () => {
          open.result.close();
          const progress = read.result.courses[JSON.stringify("blues")];
          resolve([read.result.version,progress.attempts[JSON.stringify(["m01-e01","wait"])]?.count,
            progress.manual?.[JSON.stringify("m01-e02")],Object.keys(progress.attempts).length]);
        };
      };
    }))).toEqual([3,2,true,4]);
  }
});

test("Learn defaults to Top Down, remembers Learn camera, and preserves 40 to 60 BPM count-in", async ({
  page,
}) => {
  test.setTimeout(240000);
  await page.clock.install();
  // Seed non-default studio layout prefs that previously caused measures to rebuild and abort count-in.
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "studio.layout.v1",
      JSON.stringify({
        staffFingeringMode: "all",
        staffQuantization: "sixteenth",
      }),
    );
  });
  await installLessonMidi(page);
  await page.goto("/");

  const learnBtn = page.getByRole("button", { name: "Learn", exact: true }).first();
  await learnBtn.click({ timeout: 120000 });
  const catalog = page.locator("dialog.learn");
  await catalog.getByText("Download", { exact: true }).click();
  await catalog.locator(".learn-entry").first().click({ timeout: 60000 });

  const panel = page.locator("aside.learn-panel");
  await expect(panel).toBeVisible({ timeout: 60000 });

  // Learn should default to Top Down in 3D.
  const hud = page.getByTestId("studio-header-camera-hud");
  const presetGroup = hud.locator(".studio-camera-hud__preset-group");
  const topDownBtn = presetGroup.getByRole("button", { name: /Top Down/i });
  await expect(topDownBtn).toHaveAttribute("aria-pressed", "true", { timeout: 30000 });

  // Switch camera inside Learn to Overhead; it should persist across BPM switches.
  const overheadBtn = presetGroup.getByRole("button", { name: /Overhead/i });
  await overheadBtn.click();
  await expect(overheadBtn).toHaveAttribute("aria-pressed", "true");

  // Connect MIDI and start Perform (40 BPM), then switch to 60 BPM.
  await panel.locator(".learn-connect").click();
  await expect(panel.locator(".learn-connect")).toHaveCount(0);

  const epoch = new Date(await page.evaluate(() => Date.now()));
  await page.clock.pauseAt(new Date(epoch.getTime() + 2000));

  await panel.getByRole("button", { name: "Perform", exact: true }).click();
  const rt = page.getByTestId("play-along-realtime-status");
  await expect(rt).toHaveClass(/count-in/);

  await panel.getByRole("button", { name: "60 BPM", exact: true }).click();
  await expect(panel.getByRole("button", { name: "60 BPM", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
    { timeout: 60000 },
  );
  // Camera preference inside Learn stays Overhead after tempo reload.
  await expect(overheadBtn).toHaveAttribute("aria-pressed", "true");

  // Count-in must stay active past beat 1 (1500ms = 1.5 beats at 60 BPM).
  await expect(rt).toHaveClass(/count-in/);
  await page.clock.fastForward(1500);
  await expect(rt).toHaveClass(/count-in/);

  // Reset Learn default camera returns to Top Down.
  await page.clock.resume();
  await page.getByRole("button", { name: "Custom views", exact: true }).click();
  await page.getByTestId("custom-camera-reset-learn-btn").click();
  await expect(topDownBtn).toHaveAttribute("aria-pressed", "true");
});

test("Course Builder creates and installs a custom .pmcourse into Learn", async ({ page }) => {
  test.setTimeout(180000);
  await page.goto("/");
  await page.getByRole("button", { name: "Learn", exact: true }).first().click({ timeout: 120000 });
  const dialog = page.locator("dialog.learn");
  await expect(dialog).toBeVisible();

  await dialog.getByTestId("learn-create-course-btn").click();
  const builder = dialog.getByTestId("learn-course-builder");
  await expect(builder).toBeVisible();

  await builder.locator("#course-builder-title").fill("E2E Custom Course");
  const midiFixture = path.resolve(process.cwd(), "tests/fixtures/midi/tracked-demo-song.mid");
  await builder.locator('input[name="exercise-midi-0-0"]').setInputFiles(midiFixture);

  await builder.getByTestId("course-builder-install-btn").click();
  await expect(builder).toHaveCount(0, { timeout: 30000 });
  await expect(dialog).toContainText("E2E Custom Course");
  await expect(dialog.locator(".learn-entry").first()).toBeVisible();
});
