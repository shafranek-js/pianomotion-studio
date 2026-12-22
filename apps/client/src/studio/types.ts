import type { ReactNode } from "react";
import type { Camera3DPreset } from "../render";
import type { CustomCameraView } from "../settings";
import type { StaffQuantizationMode } from "../notation/staffNotationBuilder.ts";
import type { ScaffoldingPresetId } from "./scaffoldingPresets.ts";

export type { ScaffoldingPresetId, StaffQuantizationMode };

export type StudioView = "performance" | "play_along" | "editor" | "score";

export function normalizeStudioView(value: unknown): StudioView {
  if (value === "editor") return "editor";
  if (value === "play_along") return "play_along";
  if (value === "score") return "score";
  return "performance";
}

export type InspectorTab = "scene" | "pianist" | "audio" | "diagnostics";

export type StaffLayoutMode = "ribbon" | "split" | "sheet";
export type StaffThemeMode = "paper" | "dark";
export type StaffFingeringMode = "off" | "key" | "all";
export type StaffZoomSetting = number | "auto";

export interface StudioStatus {
  kind: "idle" | "loading" | "calculating" | "saving" | "saved" | "modified" | "warning" | "error";
  message: string;
  progress?: number;
  details?: string;
}

export interface StudioLayoutPreferences {
  activePanel: "projects" | "inspector" | "practice" | null;
  pinnedSide: "left" | "right" | null;
  leftWidth: number;
  rightWidth: number;
  /** Retained to read older layout records; the unified workspace no longer uses split view. */
  splitRatio: number;
  inspectorTab: InspectorTab;
  focusMode: boolean;
  staffLayout: StaffLayoutMode;
  staffTheme: StaffThemeMode;
  staffSplitRatio: number;
  staffZoom: StaffZoomSetting;
  staffFingeringMode: StaffFingeringMode;
  staffQuantization: StaffQuantizationMode;
  staffShowFallingNotesInSplit: boolean;
  scaffoldingPreset: ScaffoldingPresetId | null;
}

export interface StudioWorkspaceLayout {
  effectiveView: StudioView;
  focusMode: boolean;
}

export interface StudioEditActions {
  canUndo: boolean;
  canRedo: boolean;
  undo(): void;
  redo(): void;
}

export const CAMERA_PRESETS: Array<{
  id: Camera3DPreset;
  label: string;
  shortLabel: string;
  title: string;
}> = [
  { id: "concert", label: "Concert", shortLabel: "Concert", title: "3/4 concert angle (~50° side view)" },
  { id: "overhead", label: "Overhead", shortLabel: "Overhead", title: "Top-down perspective over the 88 keys" },
  { id: "pov", label: "Pianist POV", shortLabel: "POV", title: "First-person perspective from behind the hands" },
  { id: "side_arch", label: "Side Arch", shortLabel: "Side", title: "Close-up side profile of hand arch and knuckles" },
  { id: "top_down", label: "Top Down", shortLabel: "Top", title: "Straight 90° top-down view over the 88 keys" },
];

export interface StudioShellProps {
  projectName: string;
  hasProject: boolean;
  viewMode: StudioView;
  onViewModeChange: (view: StudioView) => void;
  is3DView?: boolean;
  onToggle3DView?: (enabled: boolean) => void;
  camera3DPreset?: Camera3DPreset;
  onCamera3DPresetChange?: (preset: Camera3DPreset) => void;
  customCameraViews?: CustomCameraView[];
  activeCustomCameraId?: string | null;
  onSelectCustomCameraView?: (id: string) => void;
  onSaveCustomCameraView?: (name: string) => void;
  onUpdateCustomCameraView?: (id: string) => void;
  onRenameCustomCameraView?: (id: string, name: string) => void;
  onDeleteCustomCameraView?: (id: string) => void;
  autoFitActiveKeys?: boolean;
  onToggleAutoFitActiveKeys?: (enabled: boolean) => void;
  onResetLearnCamera?: () => void;
  status: StudioStatus;
  busy?: boolean;
  /** Focus is unavailable while a workspace interaction needs visible editing controls. */
  focusModeDisabled?: boolean;
  focusModeDisabledReason?: string;
  /** View-only local Score draft state; this does not change project persistence state. */
  scoreDraftPending?: boolean;
  onOpenMidi: () => void;
  onOpenBuiltinMelodies?: () => void;
  onCreateBlankScore?: () => void;
  onOpenPackage: () => void;
  onSave?: () => void;
  onExportMidi?: () => void;
  onExportPackage?: () => void;
  onExportVideo?: () => void;
  videoExportUnavailableReason?: string;
  canSave?: boolean;
  canExport?: boolean;
  onOpenPreferences?: () => void;
  onOpenPianist?: () => void;
  editActions?: StudioEditActions;
  projectsPanel: ReactNode;
  inspector: ReactNode | ((tab: InspectorTab) => ReactNode);
  practicePanel?: ReactNode;
  workspace: ReactNode | ((layout: StudioWorkspaceLayout) => ReactNode);
  transport?: ReactNode;
  footerAddon?: ReactNode;
  dialogs?: ReactNode;
  headerAddon?: ReactNode;
}
