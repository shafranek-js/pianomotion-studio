import { useI18n } from "../i18n";
import styles from "./StaffRibbon.module.css";

const fingers = [1, 2, 3, 4, 5] as const;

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
}

function toggleClass(active: boolean): string {
  return `${styles.toolbarBtn} ${styles.toolbarStandaloneBtn} ${active ? styles.toolbarBtnActive : ""}`;
}

export function StaffActions({
  harmony, onHarmonyChange, keyboardFocus, onKeyboardFocusChange, canEdit, editing,
  onEditChange, hasSelection, manualFinger, onAssignFinger, canUndo, canRedo, onUndo, onRedo,
}: StaffActionsProps) {
  const { dict } = useI18n();
  const labels = dict.notation;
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
  </>;
}
