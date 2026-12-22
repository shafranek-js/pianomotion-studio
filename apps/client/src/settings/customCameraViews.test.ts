import { describe, expect, it } from "vitest";
import {
  MAX_CUSTOM_CAMERA_NAME_LENGTH,
  MAX_CUSTOM_CAMERA_VIEWS,
  normalizeCamera3DViewState,
  normalizeCustomCameraName,
  normalizeCustomCameraViews,
} from "./customCameraViews.ts";
import { SettingsSchema, sanitizeSettings } from "./types.ts";

const VALID_VIEW = {
  preset: "top_down" as const,
  position: [2.5, 22.0, -4.0] as [number, number, number],
  target: [2.5, 0.0, -4.5] as [number, number, number],
  fov: 36,
  viewportWidth: 1440,
  viewportHeight: 900,
};

describe("customCameraViews", () => {
  it("normalizes and clamps valid custom camera views", () => {
    const views = normalizeCustomCameraViews([
      {
        id: " cam-1 ",
        name: "  My   Close-Up  ",
        view: {
          ...VALID_VIEW,
          fov: 240, // clamped to 110
        },
      },
      // Duplicate id dropped
      { id: "cam-1", name: "Duplicate", view: VALID_VIEW },
      // Empty name dropped
      { id: "cam-2", name: "   ", view: VALID_VIEW },
      // Degenerate position === target dropped
      {
        id: "cam-3",
        name: "Zero Distance",
        view: { ...VALID_VIEW, position: [0, 0, 0], target: [0, 0, 0] },
      },
      // Non-finite coords dropped
      {
        id: "cam-4",
        name: "NaN Coords",
        view: { ...VALID_VIEW, position: [Number.NaN, 10, 5] },
      },
    ]);

    expect(views).toHaveLength(1);
    expect(views[0]).toEqual({
      id: "cam-1",
      name: "My Close-Up",
      view: {
        ...VALID_VIEW,
        fov: 110,
      },
    });
  });

  it("caps custom views at MAX_CUSTOM_CAMERA_VIEWS and truncates overly long names", () => {
    const longName = "A".repeat(MAX_CUSTOM_CAMERA_NAME_LENGTH + 20);
    expect(normalizeCustomCameraName(longName)).toHaveLength(MAX_CUSTOM_CAMERA_NAME_LENGTH);

    const many = Array.from({ length: MAX_CUSTOM_CAMERA_VIEWS + 5 }, (_, idx) => ({
      id: `cam-${idx}`,
      name: `Angle ${idx}`,
      view: VALID_VIEW,
    }));
    const normalized = normalizeCustomCameraViews(many);
    expect(normalized).toHaveLength(MAX_CUSTOM_CAMERA_VIEWS);
    expect(normalized[normalized.length - 1]?.id).toBe(`cam-${MAX_CUSTOM_CAMERA_VIEWS - 1}`);
  });

  it("falls back unknown preset names to concert while keeping valid coordinates", () => {
    const view = normalizeCamera3DViewState({
      preset: "future_preset",
      position: [0, 18, 12],
      target: [0, 0, 0],
      fov: 42,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    expect(view?.preset).toBe("concert");
    expect(view?.fov).toBe(42);
  });

  it("round-trips customCameraViews through sanitizeSettings and SettingsSchema", () => {
    const entry = { id: "cam-rh", name: "Right Hand", view: VALID_VIEW };
    const sanitized = sanitizeSettings({ customCameraViews: [entry] });
    expect(sanitized.customCameraViews).toEqual([entry]);

    const parsed = SettingsSchema.parse({ customCameraViews: [entry] });
    expect(parsed.customCameraViews).toEqual([entry]);

    const empty = sanitizeSettings({});
    expect(empty.customCameraViews).toEqual([]);
    expect(empty.learnCameraView).toEqual({ preset: "top_down", customCameraId: null });
    expect(empty.autoFitActiveKeys).toBe(false);
  });

  it("persists learnCameraView and autoFitActiveKeys and falls back when a custom view is deleted", () => {
    const entry = { id: "cam-rh", name: "Right Hand", view: VALID_VIEW };
    const withCustom = sanitizeSettings({
      customCameraViews: [entry],
      learnCameraView: { preset: "concert", customCameraId: "cam-rh" },
      autoFitActiveKeys: true,
    });
    expect(withCustom.learnCameraView).toEqual({ preset: "top_down", customCameraId: "cam-rh" });
    expect(withCustom.autoFitActiveKeys).toBe(true);

    // If the referenced custom view no longer exists, customCameraId clears cleanly.
    const deletedCustom = sanitizeSettings({
      customCameraViews: [],
      learnCameraView: { preset: "overhead", customCameraId: "cam-rh" },
    });
    expect(deletedCustom.learnCameraView).toEqual({ preset: "overhead", customCameraId: null });
  });
});
