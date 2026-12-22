import type { ChangeEvent } from "react";
import { useI18n } from "../i18n";
import {
  isScaffoldingPresetId,
  type ScaffoldingPresetId,
} from "../studio/scaffoldingPresets";
import type { StaffStudyMaskMode } from "./studyMasks";
import styles from "./StaffRibbon.module.css";

const fingers = [1, 2, 3, 4, 5] as const;
const studyMaskModes: readonly StaffStudyMaskMode[] = ["off", "lookahead", "flash_measure"];

function isStudyMaskMode(value: string): value is StaffStudyMaskMode {
  return (studyMaskModes as readonly string[]).includes(value);
}

interface StaffActionsProps {
  harmony: boolean;
  onHarmonyChange(value: boolean): void;
  keyboardFocus?: boolean;
  onKeyboardFocusChange(value: boolean): void;
  canEdit: boolean;
  editing: boolean;
  onEditChange(value: boolean): void;
  hasSelection: boolean;
  manualFinger: number | null;
  onAssignFinger(finger: number | null): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  scaffoldingPreset?: ScaffoldingPresetId | null;
  onScaffoldingPresetChange?: (preset: ScaffoldingPresetId) => void;
  canToggleHandHint?: boolean;
  handHintActive?: boolean;
  onToggleHandHint?: () => void;
  studyMaskMode?: StaffStudyMaskMode;
  onStudyMaskModeChange?: (mode: StaffStudyMaskMode) => void;
  showGuideNotes?: boolean;
  onShowGuideNotesChange?: (show: boolean) => void;
  showIntervalArcs?: boolean;
  onShowIntervalArcsChange?: (show: boolean) => void;
  onOpenPrePlayBrief?: () => void;
}

function toggleClass(active: boolean): string {
  return `${styles.toolbarBtn} ${styles.toolbarStandaloneBtn} ${active ? styles.toolbarBtnActive : ""}`;
}

export function StaffActions({
  harmony, onHarmonyChange, keyboardFocus, onKeyboardFocusChange, canEdit, editing,
  onEditChange, hasSelection, manualFinger, onAssignFinger, canUndo, canRedo, onUndo, onRedo,
  scaffoldingPreset = null,
  onScaffoldingPresetChange,
  canToggleHandHint = false,
  handHintActive = false,
  onToggleHandHint,
  studyMaskMode = "off",
  onStudyMaskModeChange,
  showGuideNotes = false,
  onShowGuideNotesChange,
  showIntervalArcs = false,
  onShowIntervalArcsChange,
  onOpenPrePlayBrief,
}: StaffActionsProps) {
  const { dict } = useI18n();
  const labels = dict.notation;
  const practice = dict.practice;

  const handleScaffoldingChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = event.currentTarget.value;
    if (isScaffoldingPresetId(next)) {
      onScaffoldingPresetChange?.(next);
    }
  };

  const handleStudyMaskChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = event.currentTarget.value;
    if (isStudyMaskMode(next)) {
      onStudyMaskModeChange?.(next);
    }
  };

  return <>
    <button type="button" className={toggleClass(harmony)} aria-pressed={harmony}
      data-testid="staff-harmony" onClick={() => onHarmonyChange(!harmony)}>
      {labels.harmony}
    </button>
    {keyboardFocus !== undefined && (
      <button type="button" className={toggleClass(keyboardFocus)} aria-pressed={keyboardFocus}
        data-testid="staff-keyboard-focus" onClick={() => onKeyboardFocusChange(!keyboardFocus)}>
        {labels.keyboardFocus}
      </button>
    )}
    <button type="button" className={toggleClass(editing)} aria-pressed={editing} disabled={!canEdit}
      data-testid="staff-edit-fingering" onClick={() => onEditChange(!editing)}>
      {labels.editFingering}
    </button>
    {editing && (
      <div className={styles.toolbarGroup} role="group" aria-label={labels.manualFinger}>
        {hasSelection ? (
          <>
            <button type="button" className={toggleClass(manualFinger === null)}
              aria-pressed={manualFinger === null} data-testid="staff-finger-auto" onClick={() => onAssignFinger(null)}>
              {labels.automaticFinger}
            </button>
            {fingers.map((finger) => (
              <button key={finger} type="button" className={toggleClass(manualFinger === finger)}
                aria-pressed={manualFinger === finger} data-testid={`staff-finger-${finger}`}
                onClick={() => onAssignFinger(finger)}>
                {finger}
              </button>
            ))}
          </>
        ) : <span className={styles.sourceBadge}>{labels.selectHead}</span>}
        <button type="button" className={styles.toolbarBtn} disabled={!canUndo} onClick={onUndo}>
          {dict.header.undo}
        </button>
        <button type="button" className={styles.toolbarBtn} disabled={!canRedo} onClick={onRedo}>
          {dict.header.redo}
        </button>
      </div>
    )}
    {onScaffoldingPresetChange && (
      <select
        name="staff-scaffolding-preset"
        className={styles.toolbarSelect}
        data-testid="staff-scaffolding-select"
        aria-label={practice.scaffoldingLabel}
        title={practice.scaffoldingLabel}
        value={scaffoldingPreset ?? ""}
        onChange={handleScaffoldingChange}
      >
        <option value="" disabled>{practice.scaffoldingLabel}</option>
        <option value="guided">{practice.scaffoldingGuided}</option>
        <option value="bridge">{practice.scaffoldingBridge}</option>
        <option value="sheet">{practice.scaffoldingSheet}</option>
        <option value="sight_read">{practice.scaffoldingSightRead}</option>
      </select>
    )}
    {canToggleHandHint && onToggleHandHint && (
      <button
        type="button"
        className={toggleClass(Boolean(handHintActive))}
        aria-pressed={Boolean(handHintActive)}
        data-testid="staff-hand-hint-btn"
        title={practice.scaffoldingHintBadge}
        onClick={onToggleHandHint}
      >
        {practice.scaffoldingHintAction}
      </button>
    )}
    {onStudyMaskModeChange && (
      <select
        name="staff-study-mask"
        className={styles.toolbarSelect}
        data-testid="staff-study-mask-select"
        aria-label={practice.studyMaskLabel}
        title={practice.studyMaskLabel}
        value={studyMaskMode}
        onChange={handleStudyMaskChange}
      >
        <option value="off">{practice.studyMaskOff}</option>
        <option value="lookahead">{practice.studyMaskLookahead}</option>
        <option value="flash_measure">{practice.studyMaskFlash}</option>
      </select>
    )}
    {onShowGuideNotesChange && (
      <button
        type="button"
        className={toggleClass(Boolean(showGuideNotes))}
        aria-pressed={Boolean(showGuideNotes)}
        data-testid="staff-guide-notes-btn"
        onClick={() => onShowGuideNotesChange(!showGuideNotes)}
      >
        {practice.studyGuideNotes}
      </button>
    )}
    {onShowIntervalArcsChange && (
      <button
        type="button"
        className={toggleClass(Boolean(showIntervalArcs))}
        aria-pressed={Boolean(showIntervalArcs)}
        data-testid="staff-interval-arcs-btn"
        onClick={() => onShowIntervalArcsChange(!showIntervalArcs)}
      >
        {practice.studyIntervalArcs}
      </button>
    )}
    {onOpenPrePlayBrief && (
      <button
        type="button"
        className={`${styles.toolbarBtn} ${styles.toolbarStandaloneBtn}`}
        data-testid="staff-brief-btn"
        onClick={onOpenPrePlayBrief}
      >
        {practice.prePlayBriefButton}
      </button>
    )}
  </>;
}
