import { getDbSetting, saveDbSetting } from "../storage/index.ts";
import { isScaffoldingPresetId } from "./scaffoldingPresets.ts";
import type {
  InspectorTab,
  StaffFingeringMode,
  StaffLayoutMode,
  StaffQuantizationMode,
  StaffThemeMode,
  StaffZoomSetting,
  StudioLayoutPreferences,
} from "./types.ts";

export const STUDIO_LAYOUT_DB_KEY = "studio.layout.v1";

export const DEFAULT_STUDIO_LAYOUT_PREFERENCES: StudioLayoutPreferences = {
  activePanel: null,
  pinnedSide: null,
  leftWidth: 320,
  rightWidth: 360,
  splitRatio: 0.5,
  inspectorTab: "scene",
  focusMode: false,
  staffLayout: "split",
  staffTheme: "paper",
  staffSplitRatio: 0.6,
  staffZoom: "auto",
  staffFingeringMode: "key",
  staffQuantization: "auto",
  staffShowFallingNotesInSplit: false,
  scaffoldingPreset: null,
};

const inspectorTabs: readonly InspectorTab[] = ["scene", "pianist", "audio", "diagnostics"];
const staffLayoutModes: readonly StaffLayoutMode[] = ["ribbon", "split", "sheet"];
const staffThemeModes: readonly StaffThemeMode[] = ["paper", "dark"];
const staffFingeringModes: readonly StaffFingeringMode[] = ["off", "key", "all"];
const staffQuantizationModes: readonly StaffQuantizationMode[] = [
  "auto",
  "eighth",
  "sixteenth",
  "thirty-second",
  "triplets",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)));
}

function boundedRoundedRatio(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

function sanitizeStaffZoom(value: unknown): StaffZoomSetting {
  if (value === "auto") return "auto";
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(Math.min(1.8, Math.max(0.5, value)) * 100) / 100;
  }
  return DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffZoom;
}

export function sanitizeStudioLayoutPreferences(value: unknown): StudioLayoutPreferences {
  if (!isRecord(value)) return { ...DEFAULT_STUDIO_LAYOUT_PREFERENCES };
  const activePanel = value.activePanel === "projects" || value.activePanel === "inspector" || value.activePanel === "practice"
    ? value.activePanel
    : null;
  // A persisted dock belongs to the active panel. Projects stay on the left;
  // Inspector and Practice stay on the right, including older mismatched records.
  const hasPinnedPanel = value.pinnedSide === "left" || value.pinnedSide === "right";
  const pinnedSide = !hasPinnedPanel ? null
    : activePanel === "projects" ? "left"
      : activePanel === "inspector" || activePanel === "practice" ? "right"
        : value.pinnedSide as "left" | "right";
  const inspectorTab = inspectorTabs.includes(value.inspectorTab as InspectorTab)
    ? value.inspectorTab as InspectorTab
    : DEFAULT_STUDIO_LAYOUT_PREFERENCES.inspectorTab;
  const staffLayout = staffLayoutModes.includes(value.staffLayout as StaffLayoutMode)
    ? value.staffLayout as StaffLayoutMode
    : DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffLayout;
  const staffTheme = staffThemeModes.includes(value.staffTheme as StaffThemeMode)
    ? value.staffTheme as StaffThemeMode
    : DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffTheme;
  const staffFingeringMode = staffFingeringModes.includes(value.staffFingeringMode as StaffFingeringMode)
    ? value.staffFingeringMode as StaffFingeringMode
    : DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffFingeringMode;
  const staffQuantization = staffQuantizationModes.includes(value.staffQuantization as StaffQuantizationMode)
    ? value.staffQuantization as StaffQuantizationMode
    : DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffQuantization;
  const scaffoldingPreset = isScaffoldingPresetId(value.scaffoldingPreset)
    ? value.scaffoldingPreset
    : DEFAULT_STUDIO_LAYOUT_PREFERENCES.scaffoldingPreset;

  return {
    activePanel,
    pinnedSide,
    leftWidth: boundedNumber(value.leftWidth, DEFAULT_STUDIO_LAYOUT_PREFERENCES.leftWidth, 280, 400),
    rightWidth: boundedNumber(value.rightWidth, DEFAULT_STUDIO_LAYOUT_PREFERENCES.rightWidth, 300, 440),
    splitRatio: boundedRoundedRatio(value.splitRatio, DEFAULT_STUDIO_LAYOUT_PREFERENCES.splitRatio, 0.25, 0.75),
    inspectorTab,
    focusMode: value.focusMode === true,
    staffLayout,
    staffTheme,
    staffSplitRatio: boundedRoundedRatio(value.staffSplitRatio, DEFAULT_STUDIO_LAYOUT_PREFERENCES.staffSplitRatio, 0.35, 0.8),
    staffZoom: sanitizeStaffZoom(value.staffZoom),
    staffFingeringMode,
    staffQuantization,
    staffShowFallingNotesInSplit: value.staffShowFallingNotesInSplit === true,
    scaffoldingPreset,
  };
}

export async function loadStudioLayoutPreferences(): Promise<StudioLayoutPreferences> {
  const stored = await getDbSetting<unknown>(STUDIO_LAYOUT_DB_KEY);
  return sanitizeStudioLayoutPreferences(stored);
}

let pendingWrite: Promise<void> = Promise.resolve();

/** Queue writes so rapid layout changes cannot finish out of order in IndexedDB. */
export function saveStudioLayoutPreferences(value: unknown): Promise<void> {
  const preferences = sanitizeStudioLayoutPreferences(value);
  const write = pendingWrite.catch(() => undefined).then(() =>
    saveDbSetting(STUDIO_LAYOUT_DB_KEY, preferences),
  );
  pendingWrite = write;
  return write;
}

/**
 * Atomically merges a partial preference update with the currently persisted record
 * inside the serialized write queue so independent owners (StudioShell vs PianoPlayer)
 * never overwrite each other's fields.
 */
export function patchStudioLayoutPreferences(
  patch: Partial<StudioLayoutPreferences>,
): Promise<StudioLayoutPreferences> {
  const definedPatch = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<StudioLayoutPreferences>;
  const write = pendingWrite.catch(() => undefined).then(async () => {
    const stored = await getDbSetting<unknown>(STUDIO_LAYOUT_DB_KEY);
    const current = sanitizeStudioLayoutPreferences(stored);
    const merged = sanitizeStudioLayoutPreferences({ ...current, ...definedPatch });
    await saveDbSetting(STUDIO_LAYOUT_DB_KEY, merged);
    return merged;
  });
  pendingWrite = write.then(() => undefined, () => undefined);
  return write;
}
