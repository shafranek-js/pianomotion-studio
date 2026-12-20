import type { PerformancePlan, SongDocument, M1KeyStyle, MotionPlan, FingeringPlan, M1RawBaseline, ProjectSourceContext, ResourceDescriptor } from "@handthesia/contracts";
import type { AccompanimentPlan } from "../audio/accompaniment";
import type { DecodedAudioRecording } from "../audio";
import type { AppSettings } from "../settings";
import type { PianistProfile } from "../profiles";
import type { Camera3DPreset, Camera3DViewState } from "../render3d";
import type { StaffQuantizationMode } from "../notation/staffNotationBuilder";
import type { StaffTimeSignatureOverride } from "../notation/midiTimeSignature";
import type { StaffFingeringMode, StaffLayoutMode, StaffThemeMode, StaffZoomSetting } from "../studio/types";

export type ExportResolutionPreset = "1080p" | "720p" | "4k" | "window";

export interface VideoExportDimensions {
  width: number;
  height: number;
  label: string;
}

export interface VideoExportOptions {
  preset: ExportResolutionPreset;
  width: number;
  height: number;
  fps: 30 | 60;
  speed: number;
  format?: "mp4" | "webm";
  includeAudio: boolean;
  audioFormat?: "wav" | "flac";
  audioBits?: 16 | 24;
  audioRate?: 44100 | 48000;
  loudness?: "normalize" | "playback" | "custom";
  gainDb?: number;
  audioSource: "lune" | "synth" | "soundfont" | "recording" | "none";
  tailSeconds?: number; // Explicit fixed tail. Synthesized mixes default to measured decay.
  /** Tests may force the bounded in-memory output. Normal exports use a save-file stream when available. */
  outputMode?: "auto" | "file" | "bounded-blob";
  /** Override the normal 128 MiB Blob cap for focused unit tests only. */
  blobLimitBytes?: number;
}

export type ExportPhase =
  | "idle"
  | "preparing"
  | "rendering_frames"
  | "rendering_audio"
  | "multiplexing"
  | "completed"
  | "cancelled"
  | "error";

export interface VideoExportProgress {
  phase: ExportPhase;
  doneFrames: number;
  totalFrames: number;
  frameProgress: number; // 0.0 .. 1.0
  audioProgress: number; // 0.0 .. 1.0
  muxProgress: number; // 0.0 .. 1.0
  overallProgress: number; // 0.0 .. 1.0
  statusText: string;
  etaSeconds: number | null;
  previewCanvas?: HTMLCanvasElement | null;
  error?: string | null;
  outputBlob?: Blob | null;
  outputSavedFile?: { name: string; sizeBytes: number; mimeType: string } | null;
  outputFilename?: string | null;
  audioWavBlob?: Blob | null;
  outputMimeType?: string | null;
}

export interface ExportStaffViewportConfig {
  enabled: boolean;
  layout: StaffLayoutMode;
  /** User split ratio (0.35..0.80) in split mode. */
  splitRatio: number;
  /** Measured live score strip height (excluding toolbar) in CSS pixels, when available. */
  liveContentHeightPx?: number;
  /** Measured live score strip width in CSS pixels, when available. */
  liveContentWidthPx?: number;
  /** Measured combined live viewport height (overlays + scene, excluding toolbars) in CSS pixels. */
  liveWorkspaceHeightPx?: number;
  theme: StaffThemeMode;
  zoom: StaffZoomSetting;
  fingeringMode: StaffFingeringMode;
  showNoteNames: boolean;
  quantization: StaffQuantizationMode;
  timeSignatureOverride: StaffTimeSignatureOverride;
  sourceMusicXml?: string | null;
  showHarmony: boolean;
  showGuideNotes: boolean;
  showIntervalArcs: boolean;
}

export interface ExportChordRibbonViewportConfig {
  enabled: boolean;
  liveHeightPx?: number;
}

export interface ExportViewportConfig {
  showFallingNotes: boolean;
  showHands: boolean;
  staff?: ExportStaffViewportConfig | null;
  chordRibbon?: ExportChordRibbonViewportConfig | null;
}

export interface ExportSceneView {
  dimension: "2d" | "3d";
  cameraPreset: Camera3DPreset;
  /** Exact captured live 3D camera pose (orbit, pan, zoom, FOV, viewport size, keyboard focus). */
  camera?: Camera3DViewState | null;
}

export interface ExportSceneDataSource {
  /** Frozen renderer, camera preset, and optional custom 3D camera pose; independent of subsequent workspace changes. */
  sceneView?: ExportSceneView;
  /** Frozen viewport layout and display overlays (sheet music ribbon/split/sheet, chord ribbon, falling notes, hands). */
  viewport?: ExportViewportConfig;
  /** Required by the production exporter; optional only for legacy view/test callers. */
  sourceIdentity?: ExportSourceIdentity;
  document: SongDocument;
  performancePlan: PerformancePlan;
  motionPlan?: MotionPlan | null;
  keyStyle: M1KeyStyle;
  profile: PianistProfile;
  settings: AppSettings;
  accompanimentPlan?: AccompanimentPlan | null;
  accompanimentEnabled?: boolean;
  accompanimentVolume?: number;
  audioRecording?: DecodedAudioRecording | null;
  audioOffset?: number;
}

export interface ExportSourceIdentity {
  projectId: string;
  revision: number;
  engineVersion: string;
  originalMidiBytes: ArrayBuffer;
  fingeringPlan: FingeringPlan;
  rawBaseline: M1RawBaseline;
  sourceContext: ProjectSourceContext;
  resource: ResourceDescriptor;
  activeLuneQuality?: "compact" | "full" | null;
  activeOutputId: "lune" | "synth" | "soundfont" | "webmidi";
  soundFontAssetId: string | null;
  /** Immutable loaded SF2 file retained by reference for this export; never written to a project package. */
  soundFontAssetBlob?: Blob | null;
  /** @deprecated Compatibility for tests and legacy adapters. Production exports use the immutable Blob above. */
  soundFontAssetBytes?: ArrayBuffer | null;
}
