import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLessonShortcuts,
  LESSON_SHORTCUTS_STORAGE_KEY,
  LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT,
  type LessonShortcutSettings,
} from "./MidiShortcuts";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
}

let browser: EventTarget & { localStorage: MemoryStorage };

beforeEach(() => {
  browser = new EventTarget() as EventTarget & { localStorage: MemoryStorage };
  browser.localStorage = new MemoryStorage();
  vi.stubGlobal("window", browser);
});

const defaults: LessonShortcutSettings = {
  enabled: true,
  preset: 88,
  mappings: {
    restart: 21,
    listen: 23,
    practice: 24,
    flow: 25,
    assess: 26,
    slower: 105,
    faster: 107,
    next: 108,
  },
  pedalEnabled: false,
  pedalController: 64,
  pedalCommand: "next",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lesson MIDI shortcuts", () => {
  it("maps the 88-key A0/B0/C1/D1 and A7/B7/C8 defaults to lesson commands", () => {
    browser.localStorage.setItem(LESSON_SHORTCUTS_STORAGE_KEY, JSON.stringify(defaults));
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([], false, send);

    expect(shortcuts.note(21, true)).toBe(true);
    expect(shortcuts.note(21, true)).toBe(true);
    expect(shortcuts.note(21, false)).toBe(true);
    expect(shortcuts.note(25, true)).toBe(true);
    expect(shortcuts.note(105, true)).toBe(true);
    expect(send.mock.calls).toEqual([["restart"], ["flow"], ["slower"]]);
    shortcuts.dispose();
  });

  it("loads in-range lower-key and upper-key defaults for every keyboard preset", () => {
    for (const [preset, lowPitch, highPitch] of [[49, 36, 84], [61, 36, 96], [76, 28, 103], [88, 21, 108]] as const) {
      browser.localStorage.setItem(
        LESSON_SHORTCUTS_STORAGE_KEY,
        JSON.stringify({ ...defaults, preset, mappings: undefined }),
      );
      const send = vi.fn();
      const shortcuts = createLessonShortcuts([], false, send);

      expect(shortcuts.note(lowPitch, true)).toBe(true);
      expect(shortcuts.note(highPitch, true)).toBe(true);
      expect(send.mock.calls).toEqual([["restart"], ["next"]]);
      shortcuts.dispose();
    }
  });

  it("keeps lesson notes musical and publishes the conflict", () => {
    browser.localStorage.setItem(LESSON_SHORTCUTS_STORAGE_KEY, JSON.stringify(defaults));
    const onConflicts = vi.fn();
    browser.addEventListener("learn-midi-shortcuts-conflicts", onConflicts);
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([21, 60], false, send);

    expect(shortcuts.note(21, true)).toBe(false);
    expect(shortcuts.note(21, false)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(onConflicts).toHaveBeenLastCalledWith(
      expect.objectContaining({ detail: expect.objectContaining({ notePitches: [21] }) }),
    );

    shortcuts.dispose();
    browser.removeEventListener("learn-midi-shortcuts-conflicts", onConflicts);
  });

  it("does not run either command when two mappings use the same pitch", () => {
    browser.localStorage.setItem(
      LESSON_SHORTCUTS_STORAGE_KEY,
      JSON.stringify({ ...defaults, mappings: { ...defaults.mappings, listen: 21 } }),
    );
    const onConflicts = vi.fn();
    browser.addEventListener("learn-midi-shortcuts-conflicts", onConflicts);
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([], false, send);

    expect(shortcuts.note(21, true)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(onConflicts).toHaveBeenLastCalledWith(
      expect.objectContaining({ detail: expect.objectContaining({ duplicatePitches: [21] }) }),
    );

    shortcuts.dispose();
    browser.removeEventListener("learn-midi-shortcuts-conflicts", onConflicts);
  });

  it("uses pedal shortcuts on the press edge only and consumes the matching release", () => {
    browser.localStorage.setItem(
      LESSON_SHORTCUTS_STORAGE_KEY,
      JSON.stringify({ ...defaults, pedalEnabled: true, pedalCommand: "practice" }),
    );
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([], false, send);

    expect(shortcuts.pedal(64, 80)).toBe(true);
    expect(shortcuts.pedal(64, 127)).toBe(true);
    expect(shortcuts.pedal(64, 0)).toBe(true);
    expect(shortcuts.pedal(64, 0)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("practice");
    shortcuts.dispose();
  });

  it("passes through a pedal already used by the lesson", () => {
    browser.localStorage.setItem(
      LESSON_SHORTCUTS_STORAGE_KEY,
      JSON.stringify({ ...defaults, pedalEnabled: true }),
    );
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([], true, send);

    expect(shortcuts.pedal(64, 127)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    shortcuts.dispose();
  });

  it("takes live settings changes from the Learn custom event", () => {
    browser.localStorage.setItem(LESSON_SHORTCUTS_STORAGE_KEY, JSON.stringify({ ...defaults, enabled: false }));
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([], false, send);
    expect(shortcuts.note(21, true)).toBe(false);

    browser.dispatchEvent(
      new CustomEvent<LessonShortcutSettings>(LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT, {
        detail: { ...defaults, mappings: { ...defaults.mappings, restart: 22 } },
      }),
    );

    expect(shortcuts.note(21, true)).toBe(false);
    expect(shortcuts.note(22, true)).toBe(true);
    expect(send).toHaveBeenCalledWith("restart");
    shortcuts.dispose();
  });

  it("retains a command key release if settings change while the key is held", () => {
    browser.localStorage.setItem(LESSON_SHORTCUTS_STORAGE_KEY, JSON.stringify(defaults));
    const send = vi.fn();
    const shortcuts = createLessonShortcuts([], false, send);
    expect(shortcuts.note(21, true)).toBe(true);

    browser.dispatchEvent(
      new CustomEvent<LessonShortcutSettings>(LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT, {
        detail: { ...defaults, enabled: false },
      }),
    );

    expect(shortcuts.note(21, false)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    shortcuts.dispose();
  });
});
