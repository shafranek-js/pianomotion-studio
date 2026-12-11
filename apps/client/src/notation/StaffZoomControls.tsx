import { useI18n } from "../i18n";
import type { StaffZoomSetting } from "../studio/types";
import {
  clampStaffZoom,
  MAX_STAFF_ZOOM,
  MIN_STAFF_ZOOM,
  STAFF_ZOOM_STEP,
} from "./staffZoom";
import styles from "./StaffRibbon.module.css";

export interface StaffZoomControlsProps {
  readonly zoom: StaffZoomSetting;
  readonly effectiveZoom: number;
  readonly onZoomChange?: (zoom: StaffZoomSetting) => void;
  readonly standaloneDark?: boolean;
}

export function StaffZoomControls({
  zoom,
  effectiveZoom,
  onZoomChange,
  standaloneDark = false,
}: StaffZoomControlsProps) {
  const { dict } = useI18n();
  const labels = dict.notation;
  const baseZoom = typeof zoom === "number" && Number.isFinite(zoom)
    ? clampStaffZoom(zoom)
    : clampStaffZoom(effectiveZoom);
  const zoomReadout = zoom === "auto" ? labels.zoomAuto : `${Math.round(baseZoom * 100)}%`;

  return (
    <div className={`${styles.toolbarGroup}${standaloneDark ? ` ${styles.standaloneDarkZoom}` : ""}`} role="group" aria-label="Notation zoom">
      <button
        type="button"
        className={styles.toolbarIconBtn}
        aria-label={labels.zoomOut}
        title={labels.zoomOut}
        disabled={!onZoomChange || baseZoom <= MIN_STAFF_ZOOM + 1e-6}
        onClick={() => onZoomChange?.(clampStaffZoom(baseZoom - STAFF_ZOOM_STEP))}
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
        disabled={!onZoomChange || baseZoom >= MAX_STAFF_ZOOM - 1e-6}
        onClick={() => onZoomChange?.(clampStaffZoom(baseZoom + STAFF_ZOOM_STEP))}
      >
        +
      </button>
    </div>
  );
}
