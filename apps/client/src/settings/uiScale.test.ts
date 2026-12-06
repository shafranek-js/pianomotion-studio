import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  normalizeUiScale,
  sanitizeSettings,
  settingsStore,
} from "./index";

afterEach(() => {
  settingsStore.resetToDefaults();
});

describe("uiScale setting", () => {
  it("clamps and snaps uiScale to 5% increments within [0.75, 1.15]", () => {
    expect(DEFAULT_SETTINGS.uiScale).toBe(1.0);
    expect(normalizeUiScale(undefined)).toBe(1.0);
    expect(normalizeUiScale(Number.NaN)).toBe(1.0);
    expect(normalizeUiScale(0.5)).toBe(MIN_UI_SCALE);
    expect(normalizeUiScale(1.5)).toBe(MAX_UI_SCALE);
    expect(normalizeUiScale(0.84)).toBe(0.85);
    expect(normalizeUiScale(0.85)).toBe(0.85);
    expect(normalizeUiScale(1.1)).toBe(1.1);
  });

  it("sanitizes missing or out-of-range uiScale cleanly for backward compatibility", () => {
    expect(sanitizeSettings({ language: "en" }).uiScale).toBe(1.0);
    expect(sanitizeSettings({ uiScale: 0.8 }).uiScale).toBe(0.8);
    expect(sanitizeSettings({ uiScale: 2.0 }).uiScale).toBe(MAX_UI_SCALE);
    expect(sanitizeSettings({ uiScale: 0.2 }).uiScale).toBe(MIN_UI_SCALE);
  });

  it("persists uiScale updates and resets back to 100% on resetToDefaults", () => {
    const updated = settingsStore.updateSettings({ uiScale: 0.85 });
    expect(updated.uiScale).toBe(0.85);
    expect(settingsStore.getSettings().uiScale).toBe(0.85);

    const reset = settingsStore.resetToDefaults();
    expect(reset.uiScale).toBe(1.0);
  });
});
