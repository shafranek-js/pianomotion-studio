import { z } from "zod";
import { DEFAULT_AUDIO_SYNC, sanitizeAudioSync, type AudioSync } from "../audio/audioSync.ts";
import { METRONOME_TIMBRES, type MetronomeTimbre } from "../audio/metronomeAudio.ts";
import { BUILTIN_SOUNDFONT_ID } from "../audio/soundfont/builtinSoundfont.ts";
import { HammerVoicingSchema, M1KeyStyleSchema, type HammerVoicing, type M1KeyStyle, type PlaybackOverrides } from "@handthesia/contracts";
import { normalizeStageAppearance, type StageAppearance } from "./stageAppearance";
import {
  DEFAULT_LEARN_CAMERA_VIEW,
  normalizeCustomCameraViews,
  normalizeLearnCameraView,
  type CustomCameraView,
  type LearnCameraPreference,
} from "./customCameraViews.ts";

export const SETTINGS_STORAGE_KEY = "handthesia:settings";
export const MIN_UI_SCALE = 0.75;
export const MAX_UI_SCALE = 1.15;
export const UI_SCALE_STEP = 0.05;

export function normalizeUiScale(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1.0;
  const clamped = Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, value));
  return Math.round(Math.round(clamped / UI_SCALE_STEP) * UI_SCALE_STEP * 100) / 100;
}

export type AppLanguage = "en" | "cs" | "uk" | "de" | "es" | "it";
export const AppLanguageSchema = z.enum(["en", "cs", "uk", "de", "es", "it"]);

export const KeyStyleSchema = M1KeyStyleSchema;
export type KeyStyle = M1KeyStyle;

export const SoundTimbreSchema = z.enum(["acoustic", "bright", "warm"]);
export type SoundTimbre = z.infer<typeof SoundTimbreSchema>;

export const MetronomeTimbreSchema = z.enum(METRONOME_TIMBRES);
export type { MetronomeTimbre };

export const RenderCapFpsSchema = z.union([
  z.literal(0),
  z.literal(30),
  z.literal(60),
  z.literal(120),
]);
export type RenderCapFps = z.infer<typeof RenderCapFpsSchema>;

export const SkinStyleSchema = z.enum([
  "cartoon",
  "gloves",
  "robot",
  "skeleton",
  "realistic",
  "photo-segmented",
  "photo-mesh",
  "photo-3d",
]);
export type SkinStyleSetting = z.infer<typeof SkinStyleSchema>;

export const SoundOutputSchema = z.enum(["synth", "soundfont", "webmidi", "lune"]);
export type SoundOutputSetting = z.infer<typeof SoundOutputSchema>;
export const LuneQualitySchema = z.enum(["auto", "compact", "full"]);
export type LuneQuality = z.infer<typeof LuneQualitySchema>;
export { HammerVoicingSchema };
export type { HammerVoicing };
export type { PlaybackOverrides };

export const CalculationEngineSchema = z.enum(["python", "typescript"]);
export type CalculationEngine = z.infer<typeof CalculationEngineSchema>;

export const MicEngineSchema = z.enum(["dsp", "ai"]);
export type MicEngineSetting = z.infer<typeof MicEngineSchema>;

export const MicSensitivitySchema = z.enum(["low", "balanced", "high"]);
export type MicSensitivitySetting = z.infer<typeof MicSensitivitySchema>;

export const MIN_MIC_TUNING_A4_HZ = 430;
export const MAX_MIC_TUNING_A4_HZ = 450;
export const DEFAULT_MIC_TUNING_A4_HZ = 440;
export const MIN_MIC_LATENCY_COMP_MS = 0;
export const MAX_MIC_LATENCY_COMP_MS = 180;
export const DEFAULT_MIC_LATENCY_COMP_MS = 45;
export const DEFAULT_MIC_LATENCY_DSP_MS = 45;
export const DEFAULT_MIC_LATENCY_AI_MS = 115;
export const MIN_MIC_LATENCY_OFFSET_MS = -40;
export const MAX_MIC_LATENCY_OFFSET_MS = 120;
export const DEFAULT_MIC_LATENCY_OFFSET_MS = 0;

export function resolveEffectiveMicLatencyMs(
  engine: MicEngineSetting,
  offsetMs = DEFAULT_MIC_LATENCY_OFFSET_MS,
): number {
  const base = engine === "ai" ? DEFAULT_MIC_LATENCY_AI_MS : DEFAULT_MIC_LATENCY_DSP_MS;
  const safeOffset = Number.isFinite(offsetMs) ? offsetMs : 0;
  return Math.max(0, Math.round(base + safeOffset));
}

export const HandModelSchema = z.enum(["anatomical", "anatomical-improved", "webxr", "testing", "testing2", "rigged-experimental"]);
export type HandModel = z.infer<typeof HandModelSchema>;

export const TestingHandMaterialSchema = z.enum(["original", "no-normal", "no-albedo", "clay"]);
export type TestingHandMaterial = z.infer<typeof TestingHandMaterialSchema>;
/** Research-only, never applied to WebXR or Anatomical Improved. */
export const TestingThumbStrengthSchema = z.union([
  z.literal(0), z.literal(0.25), z.literal(0.5), z.literal(0.75), z.literal(1),
]);
export type TestingThumbStrength = z.infer<typeof TestingThumbStrengthSchema>;

export interface Settings {
  /** Visual environment preference; absent in settings saved by older versions. */
  stageAppearance?: StageAppearance;
  language: AppLanguage;
  uiScale: number;
  keyStyle: "realistic" | "equal";
  calculationEngine: "python" | "typescript";
  playbackSpeed: number;
  masterVolume: number;
  leadInSeconds: number;
  showFpsOverlay: boolean;
  showFingerLabels: boolean;
  showNoteNames: boolean;
  soundTimbre: "acoustic" | "bright" | "warm";
  renderCapFps: number;
  skinStyle:
    | "cartoon"
    | "gloves"
    | "robot"
    | "skeleton"
    | "realistic"
    | "photo-segmented"
    | "photo-mesh"
    | "photo-3d";
  handModel: HandModel;
  testingHandMaterial: TestingHandMaterial;
  testingThumbStrength: TestingThumbStrength;
  testingKeyContact: boolean;
  testingShowBindAlignment: boolean;
  showHandShadow: boolean;
  hammerVoicing: HammerVoicing;
  continuousPedal: boolean;
  soundOutput: SoundOutputSetting;
  audioSync: AudioSync;
  luneQuality: LuneQuality;
  hallEnabled: boolean;
  pianoHall: number;
  backingHall: number;
  soundfontAssetId?: string | null;
  webMidiDeviceId?: string | null;
  /** MIDI wire channel 0..15; the UI displays 1..16. */
  webMidiChannel?: number;
  /** Polyphonic acoustic microphone engine ("dsp" fast CQT+NNLS or "ai" streaming Basic Pitch). */
  micEngine?: MicEngineSetting;
  /** Polyphonic acoustic microphone sensitivity preset. */
  micSensitivity?: MicSensitivitySetting;
  /** Acoustic piano A4 reference tuning in Hz (430..450, default 440). */
  micTuningA4Hz?: number;
  /** Legacy absolute latency compensation field (migrated into micLatencyOffsetMs when absent). */
  micLatencyCompensationMs?: number;
  /** Fine latency trim relative to engine base (45ms DSP / 115ms AI), -40..+120 ms. */
  micLatencyOffsetMs?: number;
  /** User-saved custom 3D camera views. */
  customCameraViews: CustomCameraView[];
  /** Preferred 3D camera view remembered across Learn exercises and tempos. */
  learnCameraView: LearnCameraPreference;
  /** Automatically frame the 3D camera horizontally around the active piece's played keys. */
  autoFitActiveKeys: boolean;
  /** Independent metronome & count-in click volume (0..1). */
  metronomeVolume: number;
  /** Synthesized metronome & count-in click sound timbre. */
  metronomeTimbre: MetronomeTimbre;
}
export type AppSettings = Settings;

export function resolvePlaybackSettings(
  settings: Pick<Settings, "hammerVoicing" | "continuousPedal">,
  overrides?: PlaybackOverrides,
): Pick<Settings, "hammerVoicing" | "continuousPedal"> {
  return {
    hammerVoicing: overrides?.hammerVoicing ?? settings.hammerVoicing,
    continuousPedal: overrides?.continuousPedal ?? settings.continuousPedal,
  };
}

export const SettingsSchema = z.object({
  stageAppearance: z.unknown().transform(normalizeStageAppearance).default(() => normalizeStageAppearance(undefined)),
  language: AppLanguageSchema.default("en"),
  uiScale: z.number().min(MIN_UI_SCALE).max(MAX_UI_SCALE).default(1.0),
  keyStyle: KeyStyleSchema.default("realistic"),
  calculationEngine: CalculationEngineSchema.default("typescript"),
  playbackSpeed: z.number().min(0.25).max(2.0).default(1.0),
  masterVolume: z.number().min(0.0).max(1.0).default(0.8),
  leadInSeconds: z.number().min(-2.0).max(0.0).default(-2.0),
  showFpsOverlay: z.boolean().default(false),
  showFingerLabels: z.boolean().default(false),
  showNoteNames: z.boolean().default(false),
  soundTimbre: SoundTimbreSchema.default("acoustic"),
  renderCapFps: z
    .number()
    .refine((fps) => [0, 30, 60, 120].includes(fps), {
      message: "renderCapFps must be 0, 30, 60, or 120",
    })
    .default(60),
  skinStyle: SkinStyleSchema.default("realistic"),
  handModel: HandModelSchema.default("rigged-experimental"),
  testingHandMaterial: TestingHandMaterialSchema.default("original"),
  testingThumbStrength: TestingThumbStrengthSchema.default(0),
  testingKeyContact: z.boolean().default(true),
  testingShowBindAlignment: z.boolean().default(false),
  showHandShadow: z.boolean().default(true),
  hammerVoicing: HammerVoicingSchema.default("natural"),
  continuousPedal: z.boolean().default(true),
  soundOutput: SoundOutputSchema.default("soundfont"),
  audioSync: z.unknown().transform(sanitizeAudioSync).default(DEFAULT_AUDIO_SYNC),
  luneQuality: LuneQualitySchema.default("auto"),
  hallEnabled: z.boolean().default(false),
  pianoHall: z.number().min(0).max(1).default(0.25),
  backingHall: z.number().min(0).max(1).default(0.25),
  soundfontAssetId: z.string().nullable().default(BUILTIN_SOUNDFONT_ID),
  webMidiDeviceId: z.string().nullable().optional(),
  webMidiChannel: z.number().int().min(0).max(15).default(0),
  micEngine: MicEngineSchema.default("dsp"),
  micSensitivity: MicSensitivitySchema.default("balanced"),
  micTuningA4Hz: z.number().min(MIN_MIC_TUNING_A4_HZ).max(MAX_MIC_TUNING_A4_HZ).default(DEFAULT_MIC_TUNING_A4_HZ),
  micLatencyCompensationMs: z.number().int().min(MIN_MIC_LATENCY_COMP_MS).max(MAX_MIC_LATENCY_COMP_MS).default(DEFAULT_MIC_LATENCY_COMP_MS),
  micLatencyOffsetMs: z.number().int().min(MIN_MIC_LATENCY_OFFSET_MS).max(MAX_MIC_LATENCY_OFFSET_MS).default(DEFAULT_MIC_LATENCY_OFFSET_MS),
  customCameraViews: z.unknown().transform(normalizeCustomCameraViews).default([]),
  learnCameraView: z.unknown().transform((value) => normalizeLearnCameraView(value, [])).default(() => ({ ...DEFAULT_LEARN_CAMERA_VIEW })),
  autoFitActiveKeys: z.boolean().default(false),
  metronomeVolume: z.number().min(0).max(1).default(0.65),
  metronomeTimbre: MetronomeTimbreSchema.default("classic"),
});

export const DEFAULT_SETTINGS: Settings = {
  stageAppearance: normalizeStageAppearance(undefined),
  language: "en",
  uiScale: 1.0,
  keyStyle: "realistic",
  calculationEngine: "typescript",
  playbackSpeed: 1.0,
  masterVolume: 0.8,
  leadInSeconds: -2.0,
  showFpsOverlay: false,
  showFingerLabels: false,
  showNoteNames: false,
  soundTimbre: "acoustic",
  renderCapFps: 60,
  skinStyle: "realistic",
  handModel: "rigged-experimental",
  testingHandMaterial: "original",
  testingThumbStrength: 0,
  testingKeyContact: true,
  testingShowBindAlignment: false,
  showHandShadow: true,
  hammerVoicing: "natural",
  continuousPedal: true,
  soundOutput: "soundfont",
  audioSync: DEFAULT_AUDIO_SYNC,
  luneQuality: "auto",
  hallEnabled: false,
  pianoHall: 0.25,
  backingHall: 0.25,
  soundfontAssetId: BUILTIN_SOUNDFONT_ID,
  webMidiDeviceId: null,
  webMidiChannel: 0,
  micEngine: "dsp",
  micSensitivity: "balanced",
  micTuningA4Hz: DEFAULT_MIC_TUNING_A4_HZ,
  micLatencyCompensationMs: DEFAULT_MIC_LATENCY_COMP_MS,
  micLatencyOffsetMs: DEFAULT_MIC_LATENCY_OFFSET_MS,
  customCameraViews: [],
  learnCameraView: { ...DEFAULT_LEARN_CAMERA_VIEW },
  autoFitActiveKeys: false,
  metronomeVolume: 0.65,
  metronomeTimbre: "classic",
};

export type SettingsListener = (settings: Settings) => void;

/**
 * Sanitizes and clamps partial settings input against valid domain bounds.
 */
export function sanitizeSettings(input: Partial<Settings> | unknown): Settings {
  if (!input || typeof input !== "object") {
    return {
      ...DEFAULT_SETTINGS,
      stageAppearance: normalizeStageAppearance(undefined),
      customCameraViews: [],
      learnCameraView: { ...DEFAULT_LEARN_CAMERA_VIEW },
      autoFitActiveKeys: false,
      metronomeVolume: DEFAULT_SETTINGS.metronomeVolume,
      metronomeTimbre: DEFAULT_SETTINGS.metronomeTimbre,
    };
  }
  const raw = input as Partial<Settings>;

  const language: AppLanguage =
    raw.language && AppLanguageSchema.safeParse(raw.language).success
      ? (raw.language as AppLanguage)
      : DEFAULT_SETTINGS.language;

  const uiScale = normalizeUiScale(raw.uiScale);

  const keyStyle: "realistic" | "equal" =
    raw.keyStyle === "equal" || raw.keyStyle === "realistic"
      ? raw.keyStyle
      : DEFAULT_SETTINGS.keyStyle;

  // Browser runtime uses the native TypeScript engine exclusively; migrate any legacy "python" setting.
  const calculationEngine: "python" | "typescript" = "typescript";

  const playbackSpeed =
    typeof raw.playbackSpeed === "number" && Number.isFinite(raw.playbackSpeed)
      ? Math.min(2.0, Math.max(0.25, raw.playbackSpeed))
      : DEFAULT_SETTINGS.playbackSpeed;

  const masterVolume =
    typeof raw.masterVolume === "number" && Number.isFinite(raw.masterVolume)
      ? Math.min(1.0, Math.max(0.0, raw.masterVolume))
      : DEFAULT_SETTINGS.masterVolume;

  const leadInSeconds =
    typeof raw.leadInSeconds === "number" && Number.isFinite(raw.leadInSeconds)
      ? Math.min(0.0, Math.max(-2.0, raw.leadInSeconds))
      : DEFAULT_SETTINGS.leadInSeconds;

  const showFpsOverlay =
    typeof raw.showFpsOverlay === "boolean"
      ? raw.showFpsOverlay
      : DEFAULT_SETTINGS.showFpsOverlay;

  const showFingerLabels =
    typeof raw.showFingerLabels === "boolean"
      ? raw.showFingerLabels
      : DEFAULT_SETTINGS.showFingerLabels;

  const showNoteNames =
    typeof raw.showNoteNames === "boolean"
      ? raw.showNoteNames
      : DEFAULT_SETTINGS.showNoteNames;

  const soundTimbre: "acoustic" | "bright" | "warm" =
    raw.soundTimbre === "acoustic" || raw.soundTimbre === "bright" || raw.soundTimbre === "warm"
      ? raw.soundTimbre
      : DEFAULT_SETTINGS.soundTimbre;

  const validFps = [0, 30, 60, 120];
  const renderCapFps =
    typeof raw.renderCapFps === "number" && validFps.includes(raw.renderCapFps)
      ? raw.renderCapFps
      : DEFAULT_SETTINGS.renderCapFps;

  const VALID_SKIN_STYLES = [
    "cartoon",
    "gloves",
    "robot",
    "skeleton",
    "realistic",
    "photo-segmented",
    "photo-mesh",
    "photo-3d",
  ] as const;

  const storedSkinStyle: (typeof VALID_SKIN_STYLES)[number] =
    typeof raw.skinStyle === "string" && (VALID_SKIN_STYLES as readonly string[]).includes(raw.skinStyle)
      ? (raw.skinStyle as (typeof VALID_SKIN_STYLES)[number])
      : DEFAULT_SETTINGS.skinStyle;
  const skinStyle = storedSkinStyle === "photo-segmented" || storedSkinStyle === "photo-mesh"
    ? "realistic" : storedSkinStyle;

  const handModel: HandModel =
    raw.handModel === "webxr" || raw.handModel === "rigged-experimental"
      ? raw.handModel
      : DEFAULT_SETTINGS.handModel;

  const testingHandMaterial = TestingHandMaterialSchema.safeParse(raw.testingHandMaterial).success
    ? raw.testingHandMaterial as TestingHandMaterial
    : DEFAULT_SETTINGS.testingHandMaterial;

  const testingThumbStrength = TestingThumbStrengthSchema.safeParse(raw.testingThumbStrength).success
    ? raw.testingThumbStrength as TestingThumbStrength : DEFAULT_SETTINGS.testingThumbStrength;

  const testingKeyContact = typeof raw.testingKeyContact === "boolean"
    ? raw.testingKeyContact : DEFAULT_SETTINGS.testingKeyContact;

  const testingShowBindAlignment = typeof raw.testingShowBindAlignment === "boolean"
    ? raw.testingShowBindAlignment : DEFAULT_SETTINGS.testingShowBindAlignment;

  const showHandShadow =
    typeof raw.showHandShadow === "boolean"
      ? raw.showHandShadow
      : DEFAULT_SETTINGS.showHandShadow;

  const soundOutput = SoundOutputSchema.safeParse(raw.soundOutput).data ?? DEFAULT_SETTINGS.soundOutput;
  const hallAmount = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;

  const soundfontAssetId =
    typeof raw.soundfontAssetId === "string" && raw.soundfontAssetId.trim().length > 0
      ? raw.soundfontAssetId.trim()
      : BUILTIN_SOUNDFONT_ID;

  const webMidiDeviceId =
    typeof raw.webMidiDeviceId === "string" && raw.webMidiDeviceId.trim().length > 0
      ? raw.webMidiDeviceId.trim()
      : null;

  const micEngine: MicEngineSetting =
    raw.micEngine === "ai" || raw.micEngine === "dsp" ? raw.micEngine : "dsp";
  const migrationBaseLatencyMs =
    micEngine === "ai" ? DEFAULT_MIC_LATENCY_AI_MS : DEFAULT_MIC_LATENCY_DSP_MS;
  const customCameraViews = normalizeCustomCameraViews(raw.customCameraViews);
  const learnCameraView = normalizeLearnCameraView(raw.learnCameraView, customCameraViews);
  const autoFitActiveKeys = raw.autoFitActiveKeys === true;
  const metronomeVolume =
    typeof raw.metronomeVolume === "number" && Number.isFinite(raw.metronomeVolume)
      ? Math.min(1, Math.max(0, raw.metronomeVolume))
      : DEFAULT_SETTINGS.metronomeVolume;
  const metronomeTimbre: MetronomeTimbre =
    MetronomeTimbreSchema.safeParse(raw.metronomeTimbre).data ?? DEFAULT_SETTINGS.metronomeTimbre;

  return {
    stageAppearance: normalizeStageAppearance(raw.stageAppearance),
    language,
    uiScale,
    keyStyle,
    calculationEngine,
    playbackSpeed,
    masterVolume,
    leadInSeconds,
    showFpsOverlay,
    showFingerLabels,
    showNoteNames,
    soundTimbre,
    renderCapFps,
    skinStyle,
    handModel,
    testingHandMaterial,
    testingThumbStrength,
    testingKeyContact,
    testingShowBindAlignment,
    showHandShadow,
    hammerVoicing: HammerVoicingSchema.safeParse(raw.hammerVoicing).data ?? DEFAULT_SETTINGS.hammerVoicing,
    continuousPedal: typeof raw.continuousPedal === "boolean" ? raw.continuousPedal : DEFAULT_SETTINGS.continuousPedal,
    soundOutput,
    audioSync: sanitizeAudioSync(raw.audioSync),
    luneQuality: LuneQualitySchema.safeParse(raw.luneQuality).data ?? DEFAULT_SETTINGS.luneQuality,
    hallEnabled: raw.hallEnabled === true,
    pianoHall: hallAmount(raw.pianoHall, DEFAULT_SETTINGS.pianoHall),
    backingHall: hallAmount(raw.backingHall, DEFAULT_SETTINGS.backingHall),
    soundfontAssetId,
    webMidiDeviceId,
    webMidiChannel: typeof raw.webMidiChannel === "number" && Number.isInteger(raw.webMidiChannel)
      ? Math.max(0, Math.min(15, raw.webMidiChannel)) : 0,
    micEngine,
    micSensitivity:
      raw.micSensitivity === "low" || raw.micSensitivity === "balanced" || raw.micSensitivity === "high"
        ? raw.micSensitivity
        : "balanced",
    micTuningA4Hz:
      typeof raw.micTuningA4Hz === "number" && Number.isFinite(raw.micTuningA4Hz)
        ? Math.min(MAX_MIC_TUNING_A4_HZ, Math.max(MIN_MIC_TUNING_A4_HZ, Math.round(raw.micTuningA4Hz * 10) / 10))
        : DEFAULT_MIC_TUNING_A4_HZ,
    micLatencyCompensationMs:
      typeof raw.micLatencyCompensationMs === "number" && Number.isFinite(raw.micLatencyCompensationMs)
        ? Math.min(MAX_MIC_LATENCY_COMP_MS, Math.max(MIN_MIC_LATENCY_COMP_MS, Math.round(raw.micLatencyCompensationMs)))
        : DEFAULT_MIC_LATENCY_COMP_MS,
    micLatencyOffsetMs:
      typeof raw.micLatencyOffsetMs === "number" && Number.isFinite(raw.micLatencyOffsetMs)
        ? Math.min(MAX_MIC_LATENCY_OFFSET_MS, Math.max(MIN_MIC_LATENCY_OFFSET_MS, Math.round(raw.micLatencyOffsetMs)))
        : typeof raw.micLatencyCompensationMs === "number" && Number.isFinite(raw.micLatencyCompensationMs)
          ? Math.min(
              MAX_MIC_LATENCY_OFFSET_MS,
              Math.max(MIN_MIC_LATENCY_OFFSET_MS, Math.round(raw.micLatencyCompensationMs - migrationBaseLatencyMs)),
            )
          : DEFAULT_MIC_LATENCY_OFFSET_MS,
    customCameraViews,
    learnCameraView,
    autoFitActiveKeys,
    metronomeVolume,
    metronomeTimbre,
  };
}
