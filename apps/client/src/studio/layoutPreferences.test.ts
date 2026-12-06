import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_STUDIO_LAYOUT_PREFERENCES,
  loadStudioLayoutPreferences,
  patchStudioLayoutPreferences,
  sanitizeStudioLayoutPreferences,
  saveStudioLayoutPreferences,
  STUDIO_LAYOUT_DB_KEY,
} from "./layoutPreferences.ts";
import { normalizeStudioView } from "./types.ts";

const { getDbSetting, saveDbSetting } = vi.hoisted(() => ({
  getDbSetting: vi.fn(),
  saveDbSetting: vi.fn(),
}));

vi.mock("../storage/index.ts", () => ({ getDbSetting, saveDbSetting }));

describe("studio layout preferences", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDbSetting.mockResolvedValue(null);
    saveDbSetting.mockResolvedValue(undefined);
  });

  it("sanitizes persisted values and clamps widths and split ratio", () => {
    expect(sanitizeStudioLayoutPreferences({
      activePanel: "inspector",
      pinnedSide: "left",
      leftWidth: 900,
      rightWidth: 12,
      splitRatio: 0.98,
      inspectorTab: "audio",
      focusMode: true,
    })).toEqual({
      activePanel: "inspector",
      pinnedSide: "right",
      leftWidth: 400,
      rightWidth: 300,
      splitRatio: 0.75,
      inspectorTab: "audio",
      focusMode: true,
      staffLayout: "split",
      staffTheme: "paper",
      staffSplitRatio: 0.6,
      staffZoom: "auto",
      staffFingeringMode: "key",
      staffQuantization: "auto",
      staffShowFallingNotesInSplit: false,
      scaffoldingPreset: null,
    });
  });

  it("sanitizes valid staff notation layout preferences", () => {
    expect(sanitizeStudioLayoutPreferences({
      staffLayout: "sheet",
      staffTheme: "dark",
      staffSplitRatio: 0.546,
      staffZoom: 1.25,
      staffFingeringMode: "all",
      staffQuantization: "eighth",
      staffShowFallingNotesInSplit: true,
    })).toMatchObject({
      staffLayout: "sheet",
      staffTheme: "dark",
      staffSplitRatio: 0.55,
      staffZoom: 1.25,
      staffFingeringMode: "all",
      staffQuantization: "eighth",
      staffShowFallingNotesInSplit: true,
    });

    expect(sanitizeStudioLayoutPreferences({
      staffLayout: "ribbon",
      staffTheme: "paper",
      staffZoom: "auto",
      staffFingeringMode: "off",
      staffShowFallingNotesInSplit: false,
    })).toMatchObject({
      staffLayout: "ribbon",
      staffTheme: "paper",
      staffZoom: "auto",
      staffFingeringMode: "off",
      staffShowFallingNotesInSplit: false,
    });
  });

  it("clamps staffSplitRatio and staffZoom bounds and falls back on malformed staff fields", () => {
    expect(sanitizeStudioLayoutPreferences({
      staffSplitRatio: 0.1,
      staffZoom: 0.2,
    })).toMatchObject({
      staffSplitRatio: 0.35,
      staffZoom: 0.5,
    });

    expect(sanitizeStudioLayoutPreferences({
      staffSplitRatio: 0.95,
      staffZoom: 2.75,
    })).toMatchObject({
      staffSplitRatio: 0.8,
      staffZoom: 1.8,
    });

    expect(sanitizeStudioLayoutPreferences({
      staffLayout: "compact",
      staffTheme: "sepia",
      staffSplitRatio: Number.NaN,
      staffZoom: "wide",
      staffFingeringMode: "smart",
      staffQuantization: "64th",
      staffShowFallingNotesInSplit: "yes",
    })).toMatchObject({
      staffLayout: "split",
      staffTheme: "paper",
      staffSplitRatio: 0.6,
      staffZoom: "auto",
      staffFingeringMode: "key",
      staffQuantization: "auto",
      staffShowFallingNotesInSplit: false,
    });

    expect(sanitizeStudioLayoutPreferences({
      staffSplitRatio: Number.POSITIVE_INFINITY,
      staffZoom: Number.NaN,
    })).toMatchObject({
      staffSplitRatio: 0.6,
      staffZoom: "auto",
    });
  });

  it("populates clean staff defaults when loading legacy layout records without staff fields", async () => {
    getDbSetting.mockResolvedValue({
      activePanel: "projects",
      pinnedSide: "left",
      leftWidth: 340,
      rightWidth: 360,
      splitRatio: 0.5,
      inspectorTab: "pianist",
      focusMode: false,
    });
    await expect(loadStudioLayoutPreferences()).resolves.toEqual({
      activePanel: "projects",
      pinnedSide: "left",
      leftWidth: 340,
      rightWidth: 360,
      splitRatio: 0.5,
      inspectorTab: "pianist",
      focusMode: false,
      staffLayout: "split",
      staffTheme: "paper",
      staffSplitRatio: 0.6,
      staffZoom: "auto",
      staffFingeringMode: "key",
      staffQuantization: "auto",
      staffShowFallingNotesInSplit: false,
      scaffoldingPreset: null,
    });
  });

  it("falls back to defaults for malformed or unknown fields", () => {
    expect(sanitizeStudioLayoutPreferences({ activePanel: "unknown", inspectorTab: "midi", leftWidth: NaN }))
      .toEqual(DEFAULT_STUDIO_LAYOUT_PREFERENCES);
    expect(sanitizeStudioLayoutPreferences(null)).toEqual(DEFAULT_STUDIO_LAYOUT_PREFERENCES);
  });

  it("maps legacy split view records to the supported performance view", () => {
    expect(normalizeStudioView("split")).toBe("performance");
    expect(normalizeStudioView("editor")).toBe("editor");
    expect(normalizeStudioView("unknown")).toBe("performance");
  });

  it("keeps a pinned panel on its assigned side when loading an older mismatched layout", () => {
    expect(sanitizeStudioLayoutPreferences({ activePanel: "inspector", pinnedSide: "left" }).pinnedSide)
      .toBe("right");
    expect(sanitizeStudioLayoutPreferences({ activePanel: "projects", pinnedSide: "right" }).pinnedSide)
      .toBe("left");
    expect(sanitizeStudioLayoutPreferences({ activePanel: "practice", pinnedSide: "left" }).pinnedSide)
      .toBe("right");
  });

  it("restores Practice as a supported right-side panel", () => {
    expect(sanitizeStudioLayoutPreferences({ activePanel: "practice", pinnedSide: "right" }))
      .toMatchObject({ activePanel: "practice", pinnedSide: "right" });
  });

  it("loads from the dedicated IndexedDB setting key", async () => {
    getDbSetting.mockResolvedValue({ activePanel: "projects", leftWidth: 350 });
    await expect(loadStudioLayoutPreferences()).resolves.toMatchObject({
      activePanel: "projects",
      leftWidth: 350,
      pinnedSide: null,
    });
    expect(getDbSetting).toHaveBeenCalledWith(STUDIO_LAYOUT_DB_KEY);
  });

  it("serializes and sanitizes queued writes", async () => {
    let releaseFirst!: () => void;
    saveDbSetting.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseFirst = resolve; }));
    const first = saveStudioLayoutPreferences({ leftWidth: 300 });
    const second = saveStudioLayoutPreferences({ leftWidth: 390, focusMode: true });

    await vi.waitFor(() => expect(saveDbSetting).toHaveBeenCalledTimes(1));
    expect(saveDbSetting).toHaveBeenCalledTimes(1);
    expect(saveDbSetting).toHaveBeenNthCalledWith(1, STUDIO_LAYOUT_DB_KEY, expect.objectContaining({ leftWidth: 300 }));
    releaseFirst();
    await Promise.all([first, second]);

    expect(saveDbSetting).toHaveBeenCalledTimes(2);
    expect(saveDbSetting).toHaveBeenNthCalledWith(2, STUDIO_LAYOUT_DB_KEY, expect.objectContaining({
      leftWidth: 390,
      focusMode: true,
    }));
  });

  it("patches staff preferences without clobbering shell fields and vice versa", async () => {
    let persisted: unknown = {
      activePanel: "projects",
      pinnedSide: "left",
      leftWidth: 355,
      rightWidth: 380,
      inspectorTab: "audio",
      focusMode: false,
      staffLayout: "split",
      staffTheme: "paper",
      staffSplitRatio: 0.6,
    };
    getDbSetting.mockImplementation(async () => persisted);
    saveDbSetting.mockImplementation(async (_key: string, value: unknown) => {
      persisted = value;
    });

    const afterStaffPatch = await patchStudioLayoutPreferences({
      staffLayout: "sheet",
      staffSplitRatio: 0.72,
      staffTheme: "dark",
    });

    expect(afterStaffPatch).toMatchObject({
      activePanel: "projects",
      pinnedSide: "left",
      leftWidth: 355,
      rightWidth: 380,
      inspectorTab: "audio",
      staffLayout: "sheet",
      staffSplitRatio: 0.72,
      staffTheme: "dark",
    });

    const afterShellPatch = await patchStudioLayoutPreferences({
      activePanel: "inspector",
      pinnedSide: "right",
      leftWidth: 310,
    });

    expect(afterShellPatch).toMatchObject({
      activePanel: "inspector",
      pinnedSide: "right",
      leftWidth: 310,
      rightWidth: 380,
      inspectorTab: "audio",
      staffLayout: "sheet",
      staffSplitRatio: 0.72,
      staffTheme: "dark",
    });
    expect(persisted).toEqual(afterShellPatch);
  });

  it("serializes concurrent patches from shell and staff owners without losing updates", async () => {
    let persisted: unknown = null;
    let releaseFirstSave!: () => void;
    let saveCount = 0;

    getDbSetting.mockImplementation(async () => persisted);
    saveDbSetting.mockImplementation(async (_key: string, value: unknown) => {
      saveCount += 1;
      if (saveCount === 1) {
        await new Promise<void>((resolve) => { releaseFirstSave = resolve; });
      }
      persisted = value;
    });

    const staffWrite = patchStudioLayoutPreferences({
      staffLayout: "ribbon",
      staffSplitRatio: 0.45,
      staffFingeringMode: "all",
    });
    const shellWrite = patchStudioLayoutPreferences({
      activePanel: "practice",
      leftWidth: 375,
    });

    await vi.waitFor(() => expect(saveDbSetting).toHaveBeenCalledTimes(1));
    releaseFirstSave();

    const [firstResult, secondResult] = await Promise.all([staffWrite, shellWrite]);
    expect(firstResult).toMatchObject({
      staffLayout: "ribbon",
      staffSplitRatio: 0.45,
      staffFingeringMode: "all",
    });
    expect(secondResult).toMatchObject({
      activePanel: "practice",
      leftWidth: 375,
      staffLayout: "ribbon",
      staffSplitRatio: 0.45,
      staffFingeringMode: "all",
    });
    expect(persisted).toEqual(secondResult);
  });
});
