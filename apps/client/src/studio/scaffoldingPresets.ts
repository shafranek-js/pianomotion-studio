import type { StaffFingeringMode, StaffLayoutMode } from "./types.ts";

export type ScaffoldingPresetId = "guided" | "bridge" | "sheet" | "sight_read";
export type ScaffoldingHandsPolicy = "always" | "hint_only" | "hidden";

export const SHEET_HAND_HINT_DELAY_MS = 3000;

export interface ScaffoldingPresetConfig {
  id: ScaffoldingPresetId;
  staffLayout: StaffLayoutMode;
  staffShowFallingNotesInSplit: boolean;
  staffFingeringMode: StaffFingeringMode;
  showNoteNames: boolean;
  handsPolicy: ScaffoldingHandsPolicy;
  preferKeyboardFocus: boolean;
}

export const SCAFFOLDING_PRESETS: Readonly<Record<ScaffoldingPresetId, ScaffoldingPresetConfig>> = Object.freeze({
  guided: Object.freeze({
    id: "guided",
    staffLayout: "split",
    staffShowFallingNotesInSplit: true,
    staffFingeringMode: "all",
    showNoteNames: true,
    handsPolicy: "always",
    preferKeyboardFocus: false,
  }),
  bridge: Object.freeze({
    id: "bridge",
    staffLayout: "split",
    staffShowFallingNotesInSplit: false,
    staffFingeringMode: "key",
    showNoteNames: false,
    handsPolicy: "always",
    preferKeyboardFocus: true,
  }),
  sheet: Object.freeze({
    id: "sheet",
    staffLayout: "split",
    staffShowFallingNotesInSplit: false,
    staffFingeringMode: "key",
    showNoteNames: false,
    handsPolicy: "hint_only",
    preferKeyboardFocus: true,
  }),
  sight_read: Object.freeze({
    id: "sight_read",
    staffLayout: "sheet",
    staffShowFallingNotesInSplit: false,
    staffFingeringMode: "off",
    showNoteNames: false,
    handsPolicy: "hidden",
    preferKeyboardFocus: false,
  }),
});

export const SCAFFOLDING_PRESET_ORDER: readonly ScaffoldingPresetId[] = Object.freeze([
  "guided",
  "bridge",
  "sheet",
  "sight_read",
]);

export function isScaffoldingPresetId(value: unknown): value is ScaffoldingPresetId {
  return typeof value === "string" && (SCAFFOLDING_PRESET_ORDER as readonly string[]).includes(value);
}

export function resolveEffectiveShowHands(
  preset: ScaffoldingPresetId | null,
  handHintActive: boolean,
): boolean {
  if (preset === null) return true;
  const { handsPolicy } = SCAFFOLDING_PRESETS[preset];
  if (handsPolicy === "always") return true;
  if (handsPolicy === "hint_only") return handHintActive;
  // Manual peek (H) is still allowed in "hidden" (sight_read); otherwise hidden.
  return handHintActive;
}
