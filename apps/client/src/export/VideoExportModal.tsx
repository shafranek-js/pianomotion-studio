import { releaseAssetUrl } from "../pwa/urls";
import React, { useState, useRef, useEffect } from "react";
import {
  getVideoDimensions,
  RESOLUTION_PRESETS,
} from "./videoDimensions";
import {
  VideoExporter,
  queryVideoCodecCapabilities,
  type VideoExportResult,
  type VideoCodecCapability,
} from "./videoExporter";
import type {
  ExportResolutionPreset,
  ExportSceneDataSource,
  VideoExportOptions,
  VideoExportProgress,
} from "./types";
import { useI18n } from "../i18n";
import { CAMERA_PRESETS } from "../studio/types";
import type { Camera3DPreset } from "../render";

export interface VideoExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  dataSource: ExportSceneDataSource | null;
}

function idleProgress(): VideoExportProgress {
  return {
    phase: "idle", doneFrames: 0, totalFrames: 0, frameProgress: 0,
    audioProgress: 0, muxProgress: 0, overallProgress: 0,
    statusText: "Ready to export.", etaSeconds: null,
  };
}

export function VideoExportModal({ isOpen, onClose, dataSource }: VideoExportModalProps) {
  const { dict, t } = useI18n();
  const [preset, setPreset] = useState<ExportResolutionPreset>("1080p");
  const [fps, setFps] = useState<30 | 60>(30);
  const [format, setFormat] = useState<"mp4" | "webm">("mp4");
  const [audioOnly, setAudioOnly] = useState(false);
  const [encoding, setEncoding] = useState<"wav16" | "wav24" | "flac24">("wav16");
  const [audioRate, setAudioRate] = useState<44100 | 48000>(48000);
  const [loudness, setLoudness] = useState<"normalize" | "playback" | "custom">("normalize");
  const [gainDb, setGainDb] = useState(0);
  const audioFormat = encoding === "flac24" ? "flac" : "wav";
  const audioBits = encoding === "wav16" ? 16 : 24;
  const [exportSpeed, setExportSpeed] = useState(1);
  const [cameraSelection, setCameraSelection] = useState<string>("live");
  const directSave = audioOnly && (dataSource?.document.durationSeconds ?? 0) / exportSpeed >= 60 &&
    typeof window !== "undefined" && "showSaveFilePicker" in window;
  const [includeAudio, setIncludeAudio] = useState(true);
  const [audioSource, setAudioSource] = useState<Exclude<VideoExportOptions["audioSource"], "none">>("synth");
  const [progress, setProgress] = useState<VideoExportProgress>(idleProgress);
  const [exportResult, setExportResult] = useState<VideoExportResult | null>(null);
  const [codecCapabilities, setCodecCapabilities] = useState<Record<"mp4" | "webm", VideoCodecCapability> | null>(null);
  const [isExportStarting, setIsExportStarting] = useState(false);

  const exporterRef = useRef<VideoExporter | null>(null);
  const exportInFlightRef = useRef(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const hasLune = dataSource?.sourceIdentity?.activeOutputId === "lune";
  const hasRecording = Boolean(dataSource?.audioRecording);
  const hasSoundFont = Boolean(
    dataSource?.sourceIdentity?.activeOutputId === "soundfont" &&
    dataSource.sourceIdentity.soundFontAssetId &&
    ((dataSource.sourceIdentity.soundFontAssetBlob?.size ?? 0) > 0 ||
      (dataSource.sourceIdentity.soundFontAssetBytes?.byteLength ?? 0) > 0),
  );

  const dims = getVideoDimensions(preset, window.innerWidth, window.innerHeight);

  // Set default audio source depending on whether recorded audio is loaded
  useEffect(() => {
    if (isOpen) {
      setAudioSource(hasLune ? "lune" : hasSoundFont ? "soundfont" : hasRecording ? "recording" : "synth");
      setCameraSelection("live");
    }
  }, [isOpen, hasRecording, hasSoundFont, hasLune]);

  // Mirror preview canvas frames onto thumbnail
  useEffect(() => {
    if (progress.previewCanvas && previewCanvasRef.current) {
      const thumb = previewCanvasRef.current;
      const ctx = thumb.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, thumb.width, thumb.height);
        ctx.drawImage(progress.previewCanvas, 0, 0, thumb.width, thumb.height);
      }
    }
  }, [progress.previewCanvas, progress.doneFrames]);

  useEffect(() => {
    if (!isOpen || audioOnly) {
      setCodecCapabilities(null);
      return;
    }
    let current = true;
    setCodecCapabilities(null);
    void queryVideoCodecCapabilities({ width: dims.width, height: dims.height, fps, includeAudio })
      .then((capabilities) => {
        if (!current) return;
        setCodecCapabilities(capabilities);
        setFormat((selected) => capabilities[selected].supported
          ? selected
          : capabilities.mp4.supported ? "mp4" : "webm");
      });
    return () => { current = false; };
  }, [isOpen, audioOnly, dims.width, dims.height, fps, includeAudio]);

  useEffect(() => {
    if (!isOpen) return;
    setProgress(idleProgress());
    setExportResult(null);
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = modalRef.current;
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? []);
    queueMicrotask(() => focusables()[0]?.focus({ preventScroll: true }));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (exporterRef.current?.isRunning()) exporterRef.current.cancel();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) { event.preventDefault(); return; }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (!dialog?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    // A disabled/replaced Start button can move focus to body during export.
    // Capture at document level so Escape and the focus trap still work there.
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      exporterRef.current?.cancel();
      exporterRef.current = null;
      exportInFlightRef.current = false;
      setIsExportStarting(false);
      if (returnFocus?.isConnected && returnFocus !== document.body) returnFocus.focus({ preventScroll: true });
      else document.querySelector<HTMLButtonElement>('button[aria-label="Export"]')?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isRunning = isExportStarting ||
                    progress.phase === "preparing" ||
                    progress.phase === "rendering_frames" ||
                    progress.phase === "rendering_audio" ||
                    progress.phase === "multiplexing";

  const handleStartExport = async () => {
    if (!dataSource || isRunning || exportInFlightRef.current) return;

    exportInFlightRef.current = true;
    setIsExportStarting(true);
    setExportResult(null);
    const exporter = new VideoExporter();
    exporterRef.current = exporter;

    const options: VideoExportOptions = {
      preset,
      width: dims.width,
      height: dims.height,
      fps,
      speed: exportSpeed,
      format,
      audioFormat, audioBits, audioRate, loudness, gainDb,
      outputMode: audioOnly && !directSave ? "bounded-blob" : "auto",
      includeAudio: audioOnly || includeAudio,
      audioSource: audioOnly || includeAudio ? audioSource : "none",
    };

    const customViews = dataSource.settings.customCameraViews ?? [];
    let effectiveDataSource = dataSource;
    if (!audioOnly && dataSource.sceneView?.dimension === "3d" && cameraSelection !== "live") {
      if (cameraSelection.startsWith("custom:")) {
        const customId = cameraSelection.slice(7);
        const matched = customViews.find((view) => view.id === customId);
        if (matched) {
          effectiveDataSource = {
            ...dataSource,
            sceneView: {
              dimension: "3d",
              cameraPreset: matched.view.preset,
              camera: matched.view,
            },
          };
        }
      } else {
        const presetMatch = CAMERA_PRESETS.find((entry) => entry.id === cameraSelection)?.id as Camera3DPreset | undefined;
        if (presetMatch) {
          effectiveDataSource = {
            ...dataSource,
            sceneView: {
              dimension: "3d",
              cameraPreset: presetMatch,
            },
          };
        }
      }
    }

    try {
      const update = (p: VideoExportProgress) => {
        if (exporterRef.current === exporter) setProgress(p);
      };
      const result = audioOnly
        ? await exporter.exportAudio(effectiveDataSource, options, update)
        : await exporter.exportVideo(effectiveDataSource, options, update);
      if (exporterRef.current === exporter) setExportResult(result);
    } catch (err: unknown) {
      if (exporterRef.current !== exporter) return;
      const isCancelled =
        exporter.isCancelled() ||
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError");
      if (isCancelled) {
        setProgress((prev) => ({
          ...prev,
          phase: "cancelled",
          statusText: "Export cancelled by user.",
          error: null,
        }));
      } else {
        setProgress((prev) => ({
          ...prev,
          phase: "error",
          statusText: `Export failed: ${err instanceof Error ? err.message : String(err)}`,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    } finally {
      if (exporterRef.current === exporter) {
        exporterRef.current = null;
        exportInFlightRef.current = false;
        setIsExportStarting(false);
      }
    }
  };

  const handleCancelExport = () => {
    if (exporterRef.current) {
      exporterRef.current.cancel();
    }
  };

  const handleDownloadVideo = () => {
    if (!exportResult?.boundedBlob) return;
    const url = URL.createObjectURL(exportResult.boundedBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportResult.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handleClose = () => {
    if (isRunning) {
      handleCancelExport();
    }
    onClose();
  };

  const selectedCapability = codecCapabilities?.[format] ?? null;
  const capabilityContext = `${dims.width} × ${dims.height} at ${fps} FPS${includeAudio ? " with audio" : " without audio"}`;
  const canStart = Boolean(dataSource && (audioOnly || selectedCapability?.supported) && !isRunning);
  const hasMix = (audioOnly || includeAudio) && audioSource !== "recording";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-export-modal-title"
      ref={modalRef}
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.75)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: "1rem",
      }}
    >
      <div
        className="modal-content"
        style={{
          background: "var(--panel, #19211d)",
          border: "1px solid var(--border, #33423a)",
          borderRadius: "0.85rem",
          width: "100%",
          maxWidth: "600px",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          color: "#edf2ed",
          boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "1rem 1.25rem",
            borderBottom: "1px solid var(--border, #33423a)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <h2
            id="video-export-modal-title"
            style={{ margin: 0, fontSize: "1.15rem", color: "var(--mint, #a9d3bb)" }}
          >
            <span
              style={{
                position: "absolute",
                width: "1px",
                height: "1px",
                padding: 0,
                margin: "-1px",
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
                whiteSpace: "nowrap",
                border: 0,
              }}
            >
              Export Performance Video
            </span>
            🎥 {dict.export.title}
          </h2>
          <button
            type="button"
            id="export-close-x-btn"
            onClick={handleClose}
            aria-label={dict.common.close}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--muted, #9fac9f)",
              fontSize: "1.25rem",
              cursor: "pointer",
            }}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: "1.25rem", overflowY: "auto", display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Options Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))",
              gap: "0.75rem",
              background: "var(--panel-raised, #202b25)",
              padding: "1rem",
              borderRadius: "0.6rem",
              border: "1px solid var(--border, #33423a)",
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", gridColumn: "1 / -1" }}>
              <input
                id="export-audio-only"
                type="checkbox"
                checked={audioOnly}
                disabled={isRunning}
                onChange={(e) => {
                  setAudioOnly(e.target.checked);
                  setProgress(idleProgress());
                  setExportResult(null);
                }}
              />
              Audio only (WAV / FLAC)
            </label>
            {audioOnly && <>
              <label>Audio format
                <select id="export-audio-format" style={{ display: "block", width: "100%", marginTop: 5, padding: "7px 10px", color: "inherit", background: "var(--bg, #121815)", border: "1px solid var(--border, #33423a)", borderRadius: 6 }} value={encoding} disabled={isRunning}
                  onChange={e => setEncoding(e.target.value as typeof encoding)}>
                  <option value="wav16">WAV · 16-bit PCM</option>
                  <option value="wav24">WAV · 24-bit PCM</option>
                  <option value="flac24">FLAC · 24-bit</option>
                </select>
              </label>
              <label>Sample rate
                <select id="export-audio-rate" style={{ display: "block", width: "100%", marginTop: 5, padding: "7px 10px", color: "inherit", background: "var(--bg, #121815)", border: "1px solid var(--border, #33423a)", borderRadius: 6 }} value={audioRate} disabled={isRunning}
                  onChange={e => setAudioRate(Number(e.target.value) as typeof audioRate)}>
                  <option value={44100}>44.1 kHz</option>
                  <option value={48000}>48 kHz</option>
                </select>
              </label>
              {directSave && <small style={{ gridColumn: "1 / -1" }}>Choose a file when you start. Audio will be written directly to disk.</small>}
            </>}
            {!audioOnly && <>
            {/* Resolution */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
              <label htmlFor="export-resolution-select" style={{ fontSize: "0.85rem", color: "var(--muted, #9fac9f)" }}>
                {dict.export.resolution}
              </label>
              <select
                id="export-resolution-select"
                disabled={isRunning}
                value={preset}
                onChange={(e) => setPreset(e.target.value as ExportResolutionPreset)}
                style={{
                  background: "var(--bg, #121815)",
                  color: "#edf2ed",
                  border: "1px solid var(--border, #33423a)",
                  borderRadius: "0.4rem",
                  padding: "0.4rem 0.6rem",
                  fontSize: "0.85rem",
                }}
              >
                {Object.entries(RESOLUTION_PRESETS).map(([key, val]) => (
                  <option key={key} value={key}>
                    {key === "window" ? "Window / Custom" : val.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Frame Rate */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
              <label htmlFor="export-fps-select" style={{ fontSize: "0.85rem", color: "var(--muted, #9fac9f)" }}>
                {dict.export.framerate}
              </label>
              <select
                id="export-fps-select"
                disabled={isRunning}
                value={fps}
                onChange={(e) => setFps(parseInt(e.target.value, 10) as 30 | 60)}
                style={{
                  background: "var(--bg, #121815)",
                  color: "#edf2ed",
                  border: "1px solid var(--border, #33423a)",
                  borderRadius: "0.4rem",
                  padding: "0.4rem 0.6rem",
                  fontSize: "0.85rem",
                }}
              >
                <option value={30}>30 FPS (Recommended)</option>
                <option value={60}>60 FPS (Fluid / High Quality)</option>
              </select>
            </div>

            {/* 3D Camera Angle */}
            {dataSource?.sceneView?.dimension === "3d" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
                <label htmlFor="export-camera-view" style={{ fontSize: "0.85rem", color: "var(--muted, #9fac9f)" }}>
                  {dict.views.exportCameraAngle}
                </label>
                <select
                  id="export-camera-view"
                  disabled={isRunning}
                  value={cameraSelection}
                  onChange={(e) => setCameraSelection(e.target.value)}
                  style={{
                    background: "var(--bg, #121815)",
                    color: "#edf2ed",
                    border: "1px solid var(--border, #33423a)",
                    borderRadius: "0.4rem",
                    padding: "0.4rem 0.6rem",
                    fontSize: "0.85rem",
                  }}
                >
                  <option value="live">{dict.views.exportCameraCurrent}</option>
                  {CAMERA_PRESETS.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                  {(dataSource.settings.customCameraViews?.length ?? 0) > 0 && (
                    <optgroup label={dict.views.customViews}>
                      {dataSource.settings.customCameraViews.map((view) => (
                        <option key={view.id} value={`custom:${view.id}`}>
                          {view.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}

            {/* Video Format */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
              <label htmlFor="export-format-select" style={{ fontSize: "0.85rem", color: "var(--muted, #9fac9f)" }}>
                {dict.export.format}
              </label>
              <select
                id="export-format-select"
                disabled={isRunning || !codecCapabilities}
                value={format}
                onChange={(e) => setFormat(e.target.value as "mp4" | "webm")}
                style={{
                  background: "var(--bg, #121815)",
                  color: "#edf2ed",
                  border: "1px solid var(--border, #33423a)",
                  borderRadius: "0.4rem",
                  padding: "0.4rem 0.6rem",
                  fontSize: "0.85rem",
                }}
              >
                <option value="mp4" disabled={codecCapabilities !== null && !codecCapabilities.mp4.supported}>
                  {dict.export.mp4}{codecCapabilities?.mp4.supported ? " — supported" : ""}
                </option>
                <option value="webm" disabled={codecCapabilities !== null && !codecCapabilities.webm.supported}>
                  {dict.export.webm}{codecCapabilities?.webm.supported ? " — supported" : ""}
                </option>
              </select>
              <span id="export-format-capability" role="status" style={{ fontSize: "0.72rem", color: "var(--muted, #9fac9f)" }}>
                {!codecCapabilities
                  ? "Checking encoder support for these dimensions, frame rate, and audio settings…"
                  : selectedCapability?.supported
                    ? `${format.toUpperCase()} encoding is available for ${capabilityContext}.`
                    : `Checked ${format.toUpperCase()} for ${capabilityContext}: ${selectedCapability?.reason ?? "This video format is unsupported."}`}
                {codecCapabilities && !codecCapabilities[format === "mp4" ? "webm" : "mp4"].supported && (
                  ` ${format === "mp4" ? "WebM" : "MP4"} unavailable: ${codecCapabilities[format === "mp4" ? "webm" : "mp4"].reason}`
                )}
              </span>
            </div>

            {/* Audio Toggle */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}>
              <input
                type="checkbox"
                id="export-audio-checkbox"
                disabled={isRunning}
                checked={includeAudio}
                onChange={(e) => setIncludeAudio(e.target.checked)}
                style={{ width: "1rem", height: "1rem", accentColor: "var(--accent, #3b82f6)" }}
              />
              <label htmlFor="export-audio-checkbox" style={{ fontSize: "0.85rem", cursor: "pointer" }}>
                {dict.settings.audio} (Master)
              </label>
            </div>

            </>}
            {/* Audio Source */}
            {(audioOnly || includeAudio) && (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", marginTop: "0.2rem" }}>
                <select
                  id="export-audio-source-select"
                  aria-label="Audio source"
                  disabled={isRunning}
                  value={audioSource}
                  onChange={(e) => setAudioSource(e.target.value as typeof audioSource)}
                  style={{
                    background: "var(--bg, #121815)",
                    color: "#edf2ed",
                    border: "1px solid var(--border, #33423a)",
                    borderRadius: "0.4rem",
                    padding: "0.35rem 0.5rem",
                    fontSize: "0.8rem",
                  }}
                >
                  <option value="synth">{dict.settings.synth} (Pianist Voice)</option>
                  {hasLune && <option value="lune">Lune II Live ({dataSource?.sourceIdentity?.activeLuneQuality ?? dataSource?.settings.luneQuality})</option>}
                  {hasSoundFont && <option value="soundfont">{dict.settings.soundfont}</option>}
                  {dataSource?.audioRecording && (
                    <option value="recording">Synchronized Audio Recording</option>
                  )}
                </select>
              </div>
            )}
            <label>Export speed
              <select id="export-speed" disabled={isRunning} value={exportSpeed}
                style={{ display: "block", width: "100%", marginTop: 5, padding: "7px 10px", color: "inherit", background: "var(--bg, #121815)", border: "1px solid var(--border, #33423a)", borderRadius: 6 }}
                onChange={e => setExportSpeed(Number(e.target.value))}>
                {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map(speed =>
                  <option key={speed} value={speed}>{speed}×</option>)}
              </select>
            </label>
            {(audioOnly || includeAudio) && <>
              <label>Export level
                <select id="export-loudness" style={{ display: "block", width: "100%", marginTop: 5, padding: "7px 10px", color: "inherit", background: "var(--bg, #121815)", border: "1px solid var(--border, #33423a)", borderRadius: 6 }} disabled={isRunning} value={loudness}
                  onChange={e => setLoudness(e.target.value as typeof loudness)}>
                  <option value="normalize">Normalize peak (−1 dBFS)</option>
                  <option value="playback">Use playback volume</option>
                  <option value="custom">Custom gain</option>
                </select>
              </label>
              {loudness === "custom" && <label>Gain · {gainDb} dB
                <input name="export-gain-db" type="range" min={-60} max={12} step={0.5} disabled={isRunning}
                  value={gainDb} onChange={e => setGainDb(Number(e.target.value))} />
                <small>Unnormalized audio may clip.</small>
              </label>}
            </>}
          </div>

          {/* Export Dimensions & Viewport Summary Badge */}
          <div style={{ fontSize: "0.8rem", color: "var(--muted, #9fac9f)", display: "flex", flexWrap: "wrap", gap: "0.5rem 1rem" }}>
            {!audioOnly && <span>Target Size: <strong>{dims.width} × {dims.height}</strong></span>}
            <span>{dict.export.format}: <strong>{audioOnly ? `${audioFormat.toUpperCase()} · ${audioBits}-bit · ${audioRate / 1000} kHz` : format.toUpperCase()}</strong></span>
            <span>Speed: <strong>{exportSpeed}×</strong></span>
            <span>Tail <strong>{hasMix ? "Auto (1.5–10 s)" : "1.5 s"}</strong></span>
            {hasMix && dataSource && <>
              {Boolean(dataSource.accompanimentPlan?.notes.length) && <span>Backing <strong>
                {dataSource.accompanimentEnabled === false ? "Muted" : `${Math.round((dataSource.accompanimentVolume ?? 0.65) * 100)}%`}
              </strong></span>}
              {(audioSource === "lune" || dataSource.settings.hallEnabled) && (
                <a href={releaseAssetUrl("lune/NOTICE.txt").href} download="PianoMotion-credits.txt">
                  Download piano and room credits (CC BY 4.0)
                </a>
              )}
              <span>Hall <strong>{dataSource.settings.hallEnabled ? "On" : "Off"}</strong></span>
            </>}
            {!audioOnly && dataSource?.sceneView && (
              <span id="export-viewport-summary">
                Viewport: <strong>
                  {dataSource.viewport?.staff?.enabled && dataSource.viewport.staff.layout === "sheet"
                    ? `Sheet (${dataSource.viewport.staff.theme === "dark" ? "Dark" : "Paper"})`
                    : dataSource.sceneView.dimension === "3d"
                      ? cameraSelection !== "live"
                        ? cameraSelection.startsWith("custom:")
                          ? `3D (${dataSource.settings.customCameraViews?.find((view) => view.id === cameraSelection.slice(7))?.name ?? "Custom"})`
                          : `3D (${CAMERA_PRESETS.find((entry) => entry.id === cameraSelection)?.label ?? cameraSelection})`
                        : dataSource.sceneView.camera
                          ? "3D (Current camera)"
                          : `3D (${dataSource.sceneView.cameraPreset})`
                      : "2D"}
                  {dataSource.viewport?.staff?.enabled && dataSource.viewport.staff.layout !== "sheet"
                    ? ` + Sheet ${dataSource.viewport.staff.layout === "split" ? "Split" : "Ribbon"}`
                    : ""}
                  {dataSource.viewport?.chordRibbon?.enabled ? " + Chords" : ""}
                </strong>
              </span>
            )}
          </div>

          {/* Progress & Live Preview */}
          <div
            style={{
              background: "var(--panel-raised, #202b25)",
              padding: "1rem",
              borderRadius: "0.6rem",
              border: "1px solid var(--border, #33423a)",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span id="export-status-text" style={{ fontSize: "0.85rem", fontWeight: 500 }}>
                {progress.statusText}
              </span>
              {progress.etaSeconds !== null && progress.etaSeconds > 0 && (
                <span id="export-eta-text" style={{ fontSize: "0.8rem", color: "var(--muted, #9fac9f)" }}>
                  {t("export.estimatedTime", { time: `${progress.etaSeconds}s` })}
                </span>
              )}
            </div>

            {/* Progress bar */}
            <progress
              id="export-progress-bar"
              value={progress.overallProgress}
              max={1}
              style={{
                width: "100%",
                height: "10px",
                accentColor: "var(--accent, #3b82f6)",
                borderRadius: "5px",
              }}
            />

            {/* Live frame thumbnail */}
            {!audioOnly && <div style={{ display: "flex", justifyContent: "center" }}>
              <canvas
                id="export-preview-canvas"
                ref={previewCanvasRef}
                width={240}
                height={135}
                style={{
                  width: "240px",
                  height: "135px",
                  background: "#121216",
                  borderRadius: "0.4rem",
                  border: "1px solid var(--border, #33423a)",
                }}
              />
            </div>}
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: "1rem 1.25rem",
            borderTop: "1px solid var(--border, #33423a)",
            display: "flex",
            justifyContent: "flex-end",
            gap: "0.75rem",
          }}
        >
          {isRunning ? (
            <button
              type="button"
              id="cancel-export-btn"
              onClick={handleCancelExport}
              style={{
                padding: "0.45rem 1rem",
                borderRadius: "0.4rem",
                fontSize: "0.85rem",
                background: "#ef4444",
                border: "none",
                color: "#ffffff",
                cursor: "pointer",
                fontWeight: 600,
              }}
            >
              ✕ {dict.export.cancel}
            </button>
          ) : progress.phase === "completed" && exportResult ? (
            <>
              {exportResult.boundedBlob ? (
                <button
                  type="button" id="download-video-btn" onClick={handleDownloadVideo}
                  style={{
                    padding: "0.45rem 1.2rem",
                    borderRadius: "0.4rem",
                    fontSize: "0.85rem",
                    background: "#10b981",
                    border: "none",
                    color: "#ffffff",
                    cursor: "pointer",
                    fontWeight: 600,
                  }}
                >
                  ⬇ {dict.export.download}
                </button>
              ) : (
                <span id="saved-video-file">Saved {exportResult.savedFile?.name} ({Math.ceil(exportResult.sizeBytes / (1024 * 1024))} MiB)</span>
              )}
              <button
                type="button"
                id="export-close-btn"
                onClick={handleClose}
                style={{
                  padding: "0.45rem 1rem",
                  borderRadius: "0.4rem",
                  fontSize: "0.85rem",
                  background: "transparent",
                  border: "1px solid var(--border, #33423a)",
                  color: "#edf2ed",
                  cursor: "pointer",
                }}
              >
                {dict.common.close}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                id="export-close-btn"
                onClick={handleClose}
                style={{
                  padding: "0.45rem 1rem",
                  borderRadius: "0.4rem",
                  fontSize: "0.85rem",
                  background: "transparent",
                  border: "1px solid var(--border, #33423a)",
                  color: "#edf2ed",
                  cursor: "pointer",
                }}
              >
                {dict.common.cancel}
              </button>
              <button
                type="button"
                id="start-export-btn"
                disabled={!canStart}
                onClick={() => void handleStartExport()}
                style={{
                  padding: "0.45rem 1.2rem",
                  borderRadius: "0.4rem",
                  fontSize: "0.85rem",
                  background: canStart ? "#3b82f6" : "#4b5563",
                  border: "none",
                  color: "#ffffff",
                  cursor: canStart ? "pointer" : "not-allowed",
                  fontWeight: 600,
                }}
              >
                {audioOnly ? audioFormat.toUpperCase() : "🎥"} {dict.export.exportButton}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
