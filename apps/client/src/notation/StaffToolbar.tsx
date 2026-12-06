import type { ChangeEvent, PointerEvent, ReactNode } from "react";
import { useI18n } from "../i18n";
import type {
  StaffFingeringMode,
  StaffLayoutMode,
  StaffThemeMode,
  StaffZoomSetting,
} from "../studio/types";
import {
  STAFF_QUANTIZATION_OPTIONS,
  type ResolvedStaffQuantization,
  type StaffQuantizationMode,
} from "./staffNotationBuilder";
import {
  STAFF_TIME_SIGNATURE_OPTIONS,
  type StaffTimeSignatureOverride,
} from "./midiTimeSignature";
import styles from "./StaffRibbon.module.css";

interface NotationDictLike {
  readonly ribbon?: string;
  readonly split?: string;
  readonly sheet?: string;
  readonly paperTheme?: string;
  readonly darkTheme?: string;
  readonly zoomOut?: string;
  readonly zoomAuto?: string;
  readonly zoomIn?: string;
  readonly fingersOff?: string;
  readonly fingersKey?: string;
  readonly fingersAll?: string;
  readonly noteNames?: string;
  readonly fallingNotes?: string;
  readonly originalScore?: string;
  readonly quantizedMidi?: string;
  readonly quantization?: string;
  readonly timeSignature?: string;
  readonly timeSignatureAuto?: string;
  readonly loopHint?: string;
  readonly clearLoop?: string;
  readonly splitterLabel?: string;
  readonly fallbackLinearHint?: string;
}

export interface StaffToolbarProps {
  readonly layoutMode: StaffLayoutMode;
  readonly onLayoutModeChange?: (mode: StaffLayoutMode) => void;
  readonly theme: StaffThemeMode;
  readonly onThemeChange?: (theme: StaffThemeMode) => void;
  readonly zoom: StaffZoomSetting;
  readonly effectiveZoom: number;
  readonly onZoomChange?: (zoom: StaffZoomSetting) => void;
  readonly fingeringMode: StaffFingeringMode;
  readonly onFingeringModeChange?: (mode: StaffFingeringMode) => void;
  readonly showNoteNames: boolean;
  readonly onShowNoteNamesChange?: (show: boolean) => void;
  readonly showFallingNotesInSplit?: boolean;
  readonly onShowFallingNotesInSplitChange?: (show: boolean) => void;
  readonly sourceKind: "musicxml" | "midi";
  readonly fallbackLinear?: boolean;
  readonly fallbackReason?: string | null;
  readonly quantizationMode?: StaffQuantizationMode;
  readonly resolvedQuantization?: ResolvedStaffQuantization;
  readonly onQuantizationModeChange?: (mode: StaffQuantizationMode) => void;
  readonly timeSignatureOverride?: StaffTimeSignatureOverride;
  readonly detectedTimeSignatureLabel?: string;
  readonly onTimeSignatureOverrideChange?: (value: StaffTimeSignatureOverride) => void;
  readonly hasLoop?: boolean;
  readonly onClearLoop?: () => void;
  readonly addon?: ReactNode;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.8;
const ZOOM_STEP = 0.1;

function clampZoom(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, rounded));
}

export function StaffToolbar({
  layoutMode,
  onLayoutModeChange,
  theme,
  onThemeChange,
  zoom,
  effectiveZoom,
  onZoomChange,
  fingeringMode,
  onFingeringModeChange,
  showNoteNames,
  onShowNoteNamesChange,
  showFallingNotesInSplit = true,
  onShowFallingNotesInSplitChange,
  sourceKind,
  fallbackLinear = false,
  fallbackReason = null,
  quantizationMode = "auto",
  resolvedQuantization,
  onQuantizationModeChange,
  timeSignatureOverride = "auto",
  detectedTimeSignatureLabel = "4/4",
  onTimeSignatureOverrideChange,
  hasLoop = false,
  onClearLoop,
  addon,
}: StaffToolbarProps) {
  const { dict } = useI18n();
  const n = (dict as unknown as { readonly notation?: NotationDictLike }).notation;

  const labels = {
    ribbon: n?.ribbon ?? "Ribbon",
    split: n?.split ?? "Split",
    sheet: n?.sheet ?? "Sheet",
    paperTheme: n?.paperTheme ?? "Paper",
    darkTheme: n?.darkTheme ?? "Dark",
    zoomOut: n?.zoomOut ?? "Zoom out",
    zoomAuto: n?.zoomAuto ?? "Auto",
    zoomIn: n?.zoomIn ?? "Zoom in",
    fingersOff: n?.fingersOff ?? "Off",
    fingersKey: n?.fingersKey ?? "Key",
    fingersAll: n?.fingersAll ?? "All",
    noteNames: n?.noteNames ?? "Notes",
    fallingNotes: n?.fallingNotes ?? "Falling notes",
    originalScore: n?.originalScore ?? "MusicXML",
    quantizedMidi: n?.quantizedMidi ?? "MIDI",
    quantization: n?.quantization ?? "Quantization",
    timeSignature: n?.timeSignature ?? "Time signature",
    timeSignatureAuto: n?.timeSignatureAuto ?? "Auto ({sig})",
    loopHint: n?.loopHint ?? "Drag across measures to set A–B loop",
    clearLoop: n?.clearLoop ?? "Clear A–B",
    fallbackLinearHint:
      n?.fallbackLinearHint ?? "Quantized linear score view (original score uses repeats)",
  };

  const baseZoom = typeof zoom === "number" && Number.isFinite(zoom) ? zoom : effectiveZoom;
  const zoomReadout =
    zoom === "auto" ? labels.zoomAuto : `${Math.round(baseZoom * 100)}%`;

  const stopPointerPropagation = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  const handleQuantizationChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = STAFF_QUANTIZATION_OPTIONS.find(
      (opt) => opt.value === event.currentTarget.value,
    )?.value;
    if (next) {
      onQuantizationModeChange?.(next);
    }
  };

  const handleTimeSignatureChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = STAFF_TIME_SIGNATURE_OPTIONS.find(
      (opt) => opt.value === event.currentTarget.value,
    )?.value;
    if (next) {
      onTimeSignatureOverrideChange?.(next);
    }
  };

  const sourceTitle = fallbackLinear
    ? fallbackReason
      ? `${labels.fallbackLinearHint} (${fallbackReason})`
      : labels.fallbackLinearHint
    : sourceKind === "musicxml"
      ? labels.originalScore
      : labels.quantizedMidi;

  const layoutOptions: readonly {
    readonly id: StaffLayoutMode;
    readonly label: string;
    readonly testId: string;
  }[] = [
    { id: "ribbon", label: labels.ribbon, testId: "staff-layout-ribbon" },
    { id: "split", label: labels.split, testId: "staff-layout-split" },
    { id: "sheet", label: labels.sheet, testId: "staff-layout-sheet" },
  ];

  const fingeringOptions: readonly {
    readonly id: StaffFingeringMode;
    readonly label: string;
  }[] = [
    { id: "off", label: labels.fingersOff },
    { id: "key", label: labels.fingersKey },
    { id: "all", label: labels.fingersAll },
  ];

  return (
    <div
      className={styles.toolbar}
      data-testid="staff-toolbar"
      role="toolbar"
      aria-label="Sheet notation controls"
      onPointerDown={stopPointerPropagation}
    >
      <div className={styles.toolbarGroup} role="group" aria-label="Notation layout">
        {layoutOptions.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`${styles.toolbarBtn} ${layoutMode === opt.id ? styles.toolbarBtnActive : ""}`}
            aria-pressed={layoutMode === opt.id}
            data-testid={opt.testId}
            disabled={!onLayoutModeChange}
            onClick={() => onLayoutModeChange?.(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        className={`${styles.toolbarBtn} ${styles.toolbarStandaloneBtn}`}
        data-testid="staff-theme-toggle"
        aria-pressed={theme === "paper"}
        disabled={!onThemeChange}
        title={theme === "paper" ? labels.darkTheme : labels.paperTheme}
        onClick={() => onThemeChange?.(theme === "paper" ? "dark" : "paper")}
      >
        <span className={styles.themeSwatch} data-theme={theme} aria-hidden="true" />
        <span>{theme === "paper" ? labels.paperTheme : labels.darkTheme}</span>
      </button>

      <div className={styles.toolbarGroup} role="group" aria-label="Notation zoom">
        <button
          type="button"
          className={styles.toolbarIconBtn}
          aria-label={labels.zoomOut}
          title={labels.zoomOut}
          disabled={!onZoomChange || baseZoom <= MIN_ZOOM + 1e-6}
          onClick={() => onZoomChange?.(clampZoom(baseZoom - ZOOM_STEP))}
        >
          −
        </button>
        <button
          type="button"
          className={`${styles.toolbarBtn} ${zoom === "auto" ? styles.toolbarBtnActive : ""}`}
          aria-pressed={zoom === "auto"}
          title={labels.zoomAuto}
          disabled={!onZoomChange}
          onClick={() => onZoomChange?.("auto")}
        >
          {zoomReadout}
        </button>
        <button
          type="button"
          className={styles.toolbarIconBtn}
          aria-label={labels.zoomIn}
          title={labels.zoomIn}
          disabled={!onZoomChange || baseZoom >= MAX_ZOOM - 1e-6}
          onClick={() => onZoomChange?.(clampZoom(baseZoom + ZOOM_STEP))}
        >
          +
        </button>
      </div>

      <div
        className={styles.toolbarGroup}
        role="group"
        aria-label="Fingering density"
        data-testid="staff-fingering-mode"
      >
        {fingeringOptions.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`${styles.toolbarBtn} ${fingeringMode === opt.id ? styles.toolbarBtnActive : ""}`}
            aria-pressed={fingeringMode === opt.id}
            disabled={!onFingeringModeChange}
            onClick={() => onFingeringModeChange?.(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        className={`${styles.toolbarBtn} ${styles.toolbarStandaloneBtn} ${showNoteNames ? styles.toolbarBtnActive : ""}`}
        aria-pressed={showNoteNames}
        disabled={!onShowNoteNamesChange}
        onClick={() => onShowNoteNamesChange?.(!showNoteNames)}
      >
        {labels.noteNames}
      </button>

      {layoutMode === "split" && onShowFallingNotesInSplitChange && (
        <button
          type="button"
          className={`${styles.toolbarBtn} ${styles.toolbarStandaloneBtn} ${showFallingNotesInSplit ? styles.toolbarBtnActive : ""}`}
          aria-pressed={showFallingNotesInSplit}
          data-testid="staff-falling-notes-toggle"
          onClick={() => onShowFallingNotesInSplitChange(!showFallingNotesInSplit)}
        >
          {labels.fallingNotes}
        </button>
      )}

      {addon}

      <div className={styles.toolbarSpacer} />

      {hasLoop && onClearLoop && (
        <button
          type="button"
          className={`${styles.toolbarBtn} ${styles.clearLoopBtn}`}
          data-testid="staff-clear-loop"
          title={labels.loopHint}
          onClick={onClearLoop}
        >
          {labels.clearLoop}
        </button>
      )}

      <span
        className={`${styles.sourceBadge} ${fallbackLinear ? styles.sourceBadgeFallback : ""}`}
        data-source-kind={sourceKind}
        data-fallback={fallbackLinear ? "true" : undefined}
        title={sourceTitle}
      >
        {sourceKind === "musicxml" ? labels.originalScore : labels.quantizedMidi}
      </span>

      {(sourceKind === "midi" || fallbackLinear) && onTimeSignatureOverrideChange && (
        <select
          className={styles.toolbarSelect}
          data-testid="staff-time-signature-select"
          aria-label={labels.timeSignature}
          title={labels.timeSignature}
          value={timeSignatureOverride}
          onChange={handleTimeSignatureChange}
        >
          {STAFF_TIME_SIGNATURE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.value === "auto"
                ? labels.timeSignatureAuto.replace("{sig}", detectedTimeSignatureLabel)
                : opt.label}
            </option>
          ))}
        </select>
      )}

      {(sourceKind === "midi" || fallbackLinear) && (
        <select
          className={styles.toolbarSelect}
          aria-label={labels.quantization}
          title={fallbackLinear ? sourceTitle : labels.quantization}
          value={quantizationMode}
          disabled={!onQuantizationModeChange}
          onChange={handleQuantizationChange}
        >
          {STAFF_QUANTIZATION_OPTIONS.map((opt) => {
            const resolvedLabel =
              opt.value === "auto" && resolvedQuantization
                ? STAFF_QUANTIZATION_OPTIONS.find((item) => item.value === resolvedQuantization)?.label
                : null;
            return (
              <option key={opt.value} value={opt.value}>
                {resolvedLabel ? `${opt.label} (${resolvedLabel})` : opt.label}
              </option>
            );
          })}
        </select>
      )}
    </div>
  );
}
