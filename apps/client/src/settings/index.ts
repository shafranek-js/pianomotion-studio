export {
  MAX_CUSTOM_CAMERA_VIEWS,
  MAX_CUSTOM_CAMERA_NAME_LENGTH,
  normalizeCamera3DViewState,
  normalizeCustomCameraName,
  normalizeCustomCameraViews,
  createCustomCameraViewId,
  type CustomCameraView,
} from "./customCameraViews.ts";

export {
  DEFAULT_SETTINGS,
  MIN_UI_SCALE,
  MAX_UI_SCALE,
  UI_SCALE_STEP,
  SETTINGS_STORAGE_KEY,
  SettingsSchema,
  KeyStyleSchema,
  CalculationEngineSchema,
  SoundTimbreSchema,
  RenderCapFpsSchema,
  SkinStyleSchema,
  MicEngineSchema,
  normalizeUiScale,
  sanitizeSettings,
  resolveEffectiveMicLatencyMs,
  type Settings,
  type AppSettings,
  type KeyStyle,
  type CalculationEngine,
  type SoundTimbre,
  type RenderCapFps,
  type SkinStyleSetting,
  type MicEngineSetting,
  type SettingsListener,
} from "./types.ts";

export {
  SETTINGS_DB_KEY,
  applyUiScaleToDocument,
  SettingsStore,
  settingsStore,
  initializeSettings,
  getSettings,
  updateSettings,
  updateSettingsPersisted,
  resetToDefaults,
  resetToDefaultsPersisted,
  subscribeSettings,
  setSettingsStorage,
} from "./settingsStore.ts";

export { SettingsModal, type SettingsModalProps } from "./SettingsModal.tsx";
