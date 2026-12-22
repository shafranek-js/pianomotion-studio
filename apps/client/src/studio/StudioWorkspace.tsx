import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { Camera3DPreset } from "../render";
import { usePlaybackTime, type PlaybackClock } from "../player/playbackClock";
import { CAMERA_PRESETS, type StaffLayoutMode, type StudioView } from "./types";
import { useI18n } from "../i18n";
import "./workspace.css";

interface NotationDictLike {
  readonly splitterLabel?: string;
}

export interface StudioWorkspaceProps {
  viewMode: StudioView;
  /** The single persistent Pixi/Three scene containing notes, piano, and hands. */
  scene: ReactNode;
  /** Optional chord timeline ribbon rendered above the scene. */
  chordRibbon?: ReactNode;
  /** Optional grand-staff notation ribbon rendered above the scene. */
  staffRibbon?: ReactNode;
  /** Optional full Sheet Music Editor mounted when viewMode === "score". */
  scoreEditor?: ReactNode;
  /** Sheet Studio layout mode for the notation pane. */
  staffLayout?: StaffLayoutMode;
  /** Vertical split ratio (0.35..0.80) occupied by the sheet pane in split mode. */
  staffSplitRatio?: number;
  /** Callback invoked when the user drags or keyboard-adjusts the split divider. */
  onStaffSplitRatioChange?: (ratio: number) => void;
  keyboardFocus?: boolean;
  onKeyboardFocusChange?: (active: boolean) => void;
  /** Persistent editor state host, kept mounted without adding a visible row. */
  editorState?: ReactNode;
  editorViewTime?: number | null;
  transportTime?: number;
  transportTimeClock?: PlaybackClock;
  onReturnToPlayhead?(): void;
  waveform?: ReactNode;
  is3DView?: boolean;
  onToggle3DView?: (enabled: boolean) => void;
  camera3DPreset?: Camera3DPreset;
  onCamera3DPresetChange?: (preset: Camera3DPreset) => void;
  showCameraHud?: boolean;
}

const MIN_STAFF_SPLIT_RATIO = 0.35;
const MAX_STAFF_SPLIT_RATIO = 0.8;
const DEFAULT_STAFF_SPLIT_RATIO = 0.6;
const SPLIT_KEYBOARD_STEP = 0.03;

function clampStaffSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_STAFF_SPLIT_RATIO;
  return Math.max(MIN_STAFF_SPLIT_RATIO, Math.min(MAX_STAFF_SPLIT_RATIO, ratio));
}

function formatAnchorTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const sign = seconds < 0 ? "−" : "";
  const value = Math.abs(seconds);
  return `${sign}${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}.${Math.floor((value % 1) * 10)}`;
}

function EditorPlayheadBadge({
  editorViewTime,
  transportTime,
  transportTimeClock,
}: {
  editorViewTime: number;
  transportTime: number;
  transportTimeClock?: PlaybackClock;
}) {
  return transportTimeClock ? (
    <LiveEditorPlayheadBadge editorViewTime={editorViewTime} clock={transportTimeClock} />
  ) : editorViewTime !== transportTime ? (
    <span className="studio-workspace-layout__playhead-time">
      Playhead {formatAnchorTime(transportTime)}
    </span>
  ) : null;
}

function LiveEditorPlayheadBadge({
  editorViewTime,
  clock,
}: {
  editorViewTime: number;
  clock: PlaybackClock;
}) {
  const liveTime = usePlaybackTime(clock);
  if (editorViewTime === liveTime) return null;
  return (
    <span className="studio-workspace-layout__playhead-time">
      Playhead {formatAnchorTime(liveTime)}
    </span>
  );
}

export function StudioWorkspace({
  viewMode,
  scene,
  chordRibbon,
  staffRibbon,
  scoreEditor,
  staffLayout = "ribbon",
  staffSplitRatio = DEFAULT_STAFF_SPLIT_RATIO,
  onStaffSplitRatioChange,
  keyboardFocus = false,
  onKeyboardFocusChange,
  editorState,
  editorViewTime = null,
  transportTime = 0,
  transportTimeClock,
  onReturnToPlayhead,
  waveform,
  is3DView = false,
  onToggle3DView,
  camera3DPreset = "concert",
  onCamera3DPresetChange,
  showCameraHud = true,
}: StudioWorkspaceProps) {
  const { dict } = useI18n();
  const notationDict = (dict as unknown as { readonly notation?: NotationDictLike }).notation;
  const splitterLabel = notationDict?.splitterLabel ?? "Resize sheet and piano split";

  const sceneContentRef = useRef<HTMLDivElement | null>(null);
  const dragPointerIdRef = useRef<number | null>(null);
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);

  const clampedRatio = clampStaffSplitRatio(staffSplitRatio);
  const isScoreView = viewMode === "score";
  const hasVisibleStaff = viewMode !== "editor" && !isScoreView && Boolean(staffRibbon);
  const isSplitStaffLayout = hasVisibleStaff && staffLayout === "split";
  const isSheetStaffLayout = hasVisibleStaff && staffLayout === "sheet";
  const isStackedStaffLayout = isSplitStaffLayout || isSheetStaffLayout;
  const showTopRibbons =
    viewMode !== "editor" && !isScoreView && Boolean(chordRibbon || staffRibbon) && !isStackedStaffLayout;

  useLayoutEffect(() => {
    onKeyboardFocusChange?.(isSplitStaffLayout && is3DView && keyboardFocus);
  }, [isSplitStaffLayout, is3DView, keyboardFocus, onKeyboardFocusChange]);

  const commitRatio = useCallback(
    (nextRatio: number) => {
      const clamped = Math.round(clampStaffSplitRatio(nextRatio) * 1000) / 1000;
      onStaffSplitRatioChange?.(clamped);
    },
    [onStaffSplitRatioChange],
  );

  const handleSplitterPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      dragPointerIdRef.current = event.pointerId;
      setIsDraggingSplitter(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    },
    [],
  );

  const handleSplitterPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (dragPointerIdRef.current !== event.pointerId) return;
      const container = sceneContentRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.height <= 0) return;
      commitRatio((event.clientY - rect.top) / rect.height);
    },
    [commitRatio],
  );

  const handleSplitterPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (dragPointerIdRef.current !== event.pointerId) return;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      dragPointerIdRef.current = null;
      setIsDraggingSplitter(false);
    },
    [],
  );

  const handleSplitterKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "ArrowUp") {
        event.preventDefault();
        commitRatio(clampedRatio - SPLIT_KEYBOARD_STEP);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        commitRatio(clampedRatio + SPLIT_KEYBOARD_STEP);
      } else if (event.key === "Home") {
        event.preventDefault();
        commitRatio(MIN_STAFF_SPLIT_RATIO);
      } else if (event.key === "End") {
        event.preventDefault();
        commitRatio(MAX_STAFF_SPLIT_RATIO);
      }
    },
    [clampedRatio, commitRatio],
  );

  const sceneContentClasses = [
    "studio-workspace-layout__scene-content",
    isSplitStaffLayout ? "is-staff-split" : "",
    isSheetStaffLayout ? "is-staff-sheet" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section
      className={`studio-workspace-layout studio-workspace-layout--${viewMode}`}
      data-testid="studio-workspace"
      data-view={viewMode}
      data-staff-layout={hasVisibleStaff ? staffLayout : "none"}
    >
      {editorState && (
        <div
          className="studio-workspace-layout__editor-state"
          data-testid="studio-editor-state"
          aria-hidden="true"
          hidden
        >
          {editorState}
        </div>
      )}
      <div
        ref={sceneContentRef}
        className={sceneContentClasses}
        data-testid="studio-scene-pane"
        aria-label={viewMode === "editor" ? dict.views.fingering : dict.views.performance}
      >
        {showTopRibbons && (
          <div className="studio-workspace-layout__top-ribbons" data-testid="studio-top-ribbons">
            {chordRibbon}
            {staffRibbon}
          </div>
        )}
        {isStackedStaffLayout && (
          <div
            className="studio-workspace-layout__staff-pane"
            data-testid="studio-staff-pane"
            style={isSplitStaffLayout ? { flex: `0 0 ${(clampedRatio * 100).toFixed(2)}%` } : undefined}
          >
            {chordRibbon}
            {staffRibbon}
          </div>
        )}
        {isSplitStaffLayout && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={splitterLabel}
            aria-valuemin={Math.round(MIN_STAFF_SPLIT_RATIO * 100)}
            aria-valuemax={Math.round(MAX_STAFF_SPLIT_RATIO * 100)}
            aria-valuenow={Math.round(clampedRatio * 100)}
            tabIndex={0}
            className={`studio-workspace-layout__staff-splitter${isDraggingSplitter ? " is-dragging" : ""}`}
            data-testid="studio-staff-splitter"
            onPointerDown={handleSplitterPointerDown}
            onPointerMove={handleSplitterPointerMove}
            onPointerUp={handleSplitterPointerEnd}
            onPointerCancel={handleSplitterPointerEnd}
            onKeyDown={handleSplitterKeyDown}
          />
        )}
        {scoreEditor && (
          <div
            className={`studio-workspace-layout__score-editor${isScoreView ? "" : " is-score-hidden"}`}
            data-testid="studio-score-editor-pane"
            hidden={!isScoreView}
          >
            {scoreEditor}
          </div>
        )}
        <div
          className={`studio-workspace-layout__scene-host${isSheetStaffLayout || isScoreView ? " is-sheet-hidden" : ""}`}
          data-testid="studio-scene-host"
        >
          <div className="studio-workspace-layout__scene-stage">
            {viewMode === "editor" && (
              <div className="studio-workspace-layout__time-anchor" data-testid="studio-time-anchor">
                <span>
                  {editorViewTime === null
                    ? dict.views.followingPlayhead
                    : `View ${formatAnchorTime(editorViewTime)}`}
                </span>
                <button
                  type="button"
                  onClick={onReturnToPlayhead}
                  disabled={editorViewTime === null}
                  aria-label={dict.views.returnToPlayhead}
                >
                  {dict.views.returnToPlayhead}
                </button>
                {editorViewTime !== null && (
                  <EditorPlayheadBadge
                    editorViewTime={editorViewTime}
                    transportTime={transportTime}
                    transportTimeClock={transportTimeClock}
                  />
                )}
              </div>
            )}
            {showCameraHud && viewMode !== "editor" && onToggle3DView && (
              <div
                className="studio-workspace-layout__camera-hud"
                data-testid="studio-camera-hud"
                role="toolbar"
                aria-label="Scene dimension and camera controls"
              >
                <div className="studio-camera-hud__mode-group" role="group" aria-label="Dimension mode">
                  <button
                    type="button"
                    className={`studio-camera-hud__btn ${!is3DView ? "is-active" : ""}`}
                    aria-pressed={!is3DView}
                    onClick={() => onToggle3DView(false)}
                    title={dict.views.view2D}
                  >
                    2D
                  </button>
                  <button
                    type="button"
                    className={`studio-camera-hud__btn ${is3DView ? "is-active" : ""}`}
                    aria-pressed={is3DView}
                    onClick={() => onToggle3DView(true)}
                    title={dict.views.view3D}
                  >
                    3D
                  </button>
                </div>
                {is3DView && onCamera3DPresetChange && (
                  <div className="studio-camera-hud__preset-group" role="group" aria-label="3D camera presets">
                    {CAMERA_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`studio-camera-hud__btn ${camera3DPreset === preset.id ? "is-active" : ""}`}
                        aria-pressed={camera3DPreset === preset.id}
                        onClick={() => onCamera3DPresetChange(preset.id)}
                        title={preset.title}
                      >
                        <span className="studio-camera-hud__btn-full">{preset.label}</span>
                        <span className="studio-camera-hud__btn-short">{preset.shortLabel}</span>
                      </button>
                    ))}
                  </div>
                )}
                {is3DView && onCamera3DPresetChange && (
                  <label className="studio-camera-hud__mobile-preset">
                    <span className="studio-sr-only">3D camera preset</span>
                    <select
                      name="workspace-camera-preset"
                      aria-label="3D camera preset"
                      value={camera3DPreset}
                      onChange={(event) => {
                        const preset = CAMERA_PRESETS.find(({ id }) => id === event.currentTarget.value)?.id;
                        if (preset) onCamera3DPresetChange(preset);
                      }}
                    >
                      {CAMERA_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
            {scene}
          </div>
          {waveform && <div className="studio-workspace-layout__waveform">{waveform}</div>}
        </div>
      </div>
    </section>
  );
}
