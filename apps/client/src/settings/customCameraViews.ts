import type { Camera3DPreset, Camera3DViewState } from "../render3d/pianoScene3d.ts";

export const MAX_CUSTOM_CAMERA_VIEWS = 10;
export const MAX_CUSTOM_CAMERA_NAME_LENGTH = 32;

const VALID_CAMERA_PRESETS = new Set<Camera3DPreset>([
  "concert",
  "overhead",
  "pov",
  "side_arch",
  "top_down",
]);

export interface CustomCameraView {
  id: string;
  name: string;
  view: Camera3DViewState;
}

export interface LearnCameraPreference {
  preset: Camera3DPreset;
  customCameraId: string | null;
}

export const DEFAULT_LEARN_CAMERA_VIEW: LearnCameraPreference = {
  preset: "top_down",
  customCameraId: null,
};

export function normalizeLearnCameraView(
  input: unknown,
  customCameraViews: readonly CustomCameraView[],
): LearnCameraPreference {
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_LEARN_CAMERA_VIEW };
  }
  const raw = input as Partial<LearnCameraPreference>;
  const preset: Camera3DPreset =
    typeof raw.preset === "string" && VALID_CAMERA_PRESETS.has(raw.preset as Camera3DPreset)
      ? (raw.preset as Camera3DPreset)
      : DEFAULT_LEARN_CAMERA_VIEW.preset;
  const rawId = typeof raw.customCameraId === "string" ? raw.customCameraId.trim() : "";
  const matched = rawId ? customCameraViews.find((view) => view.id === rawId) : undefined;
  if (matched) {
    return { preset: matched.view.preset, customCameraId: matched.id };
  }
  return { preset, customCameraId: null };
}

function isFiniteVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry) && Math.abs(entry) <= 2000)
  );
}

export function normalizeCamera3DViewState(input: unknown): Camera3DViewState | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Partial<Camera3DViewState>;
  if (!isFiniteVec3(raw.position) || !isFiniteVec3(raw.target)) return null;
  const dx = raw.position[0] - raw.target[0];
  const dy = raw.position[1] - raw.target[1];
  const dz = raw.position[2] - raw.target[2];
  if (Math.hypot(dx, dy, dz) < 0.5) return null;
  if (typeof raw.fov !== "number" || !Number.isFinite(raw.fov)) return null;

  const preset: Camera3DPreset =
    typeof raw.preset === "string" && VALID_CAMERA_PRESETS.has(raw.preset as Camera3DPreset)
      ? (raw.preset as Camera3DPreset)
      : "concert";
  const fov = Math.min(110, Math.max(10, raw.fov));
  const viewportWidth =
    typeof raw.viewportWidth === "number" && Number.isFinite(raw.viewportWidth) && raw.viewportWidth >= 2
      ? Math.round(raw.viewportWidth)
      : 960;
  const viewportHeight =
    typeof raw.viewportHeight === "number" && Number.isFinite(raw.viewportHeight) && raw.viewportHeight >= 2
      ? Math.round(raw.viewportHeight)
      : 540;

  return {
    preset,
    position: [raw.position[0], raw.position[1], raw.position[2]],
    target: [raw.target[0], raw.target[1], raw.target[2]],
    fov,
    viewportWidth,
    viewportHeight,
    ...(typeof raw.keyboardFocus === "boolean" ? { keyboardFocus: raw.keyboardFocus } : {}),
  };
}

export function normalizeCustomCameraName(name: unknown): string {
  if (typeof name !== "string") return "";
  return name.trim().replace(/\s+/g, " ").slice(0, MAX_CUSTOM_CAMERA_NAME_LENGTH);
}

export function normalizeCustomCameraViews(input: unknown): CustomCameraView[] {
  if (!Array.isArray(input)) return [];
  const seenIds = new Set<string>();
  const normalized: CustomCameraView[] = [];
  for (const entry of input) {
    if (normalized.length >= MAX_CUSTOM_CAMERA_VIEWS) break;
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Partial<CustomCameraView>;
    const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 64) : "";
    if (!id || seenIds.has(id)) continue;
    const name = normalizeCustomCameraName(raw.name);
    if (!name) continue;
    const view = normalizeCamera3DViewState(raw.view);
    if (!view) continue;
    seenIds.add(id);
    normalized.push({ id, name, view });
  }
  return normalized;
}

export function createCustomCameraViewId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cam-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `cam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
