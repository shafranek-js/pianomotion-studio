import type { StaffZoomSetting } from "../studio/types";

export const MIN_STAFF_ZOOM = 0.5;
export const MAX_STAFF_ZOOM = 1.8;
export const STAFF_ZOOM_STEP = 0.1;

export function clampStaffZoom(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Math.max(MIN_STAFF_ZOOM, Math.min(MAX_STAFF_ZOOM, rounded));
}

/** Score Auto is its natural editor scale; Ribbon Auto is resolved by its layout. */
export function getScoreZoomScale(zoom: StaffZoomSetting): number {
  return typeof zoom === "number" && Number.isFinite(zoom)
    ? clampStaffZoom(zoom)
    : 1;
}
