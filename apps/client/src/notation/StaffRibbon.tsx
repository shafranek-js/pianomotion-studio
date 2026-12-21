import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { PracticeLoop } from "@handthesia/contracts";
import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { analyzeScoreHarmony, type HarmonyNoteInput } from "../harmony/harmonyAnalyzer";
import type { PlayAlongStep } from "../player/playAlongEngine";
import type {
  StaffFingeringMode,
  StaffLayoutMode,
  StaffThemeMode,
  StaffZoomSetting,
} from "../studio/types";
import { applyFingeringOverlayToMusicXml } from "./musicXmlFingeringOverlay";
import {
  clearOsmdOverlays,
  computeGhostNotePlacement,
  locateOsmdMeasures,
  locateOsmdNoteheads,
  renderAbLoopOverlay,
  renderLiveNoteOverlay,
  type EngravedMeasureBox,
  type EngravedNoteheadAnchor,
} from "./osmdGeometry";
import type { SparseFingeringNote } from "./sparseFingering";
import {
  bindOriginalXmlNoteEvents,
  bindRenderedNoteheads,
  buildXmlPerformanceTimeMap,
  buildGeneratedNoteheadBindings,
  collectStaffDocumentNoteIdentities,
  findUnambiguousRenderedNotehead,
  renderNoteheadInteractionOverlay,
  xmlQuarterToPerformanceSeconds,
  type BoundEngravedNotehead,
} from "./noteheadBindings";
import {
  serializeStaffMusicXml,
  type StaffNotationModel,
  type StaffQuantizationMode,
} from "./staffNotationBuilder";
import type { StaffTimeSignatureOverride } from "./midiTimeSignature";
import { StaffToolbar } from "./StaffToolbar";
import { renderStaffHarmony, scoreHarmonyWindows } from "./staffHarmony";
import {
  renderGradedNotesOverlay,
  renderMeasureHeatmapOverlay,
  type StaffGradedNoteOverlayInput,
  type StaffMeasureHeatmapOverlayInput,
} from "./staffPracticeOverlays";
import {
  renderGuideNotesOverlay,
  renderIntervalArcsOverlay,
  renderStudyMaskOverlay,
  type StaffStudyMaskMode,
} from "./studyMasks";
import { TempoTimeline } from "./tempoTimeline";
import { getRibbonScrollLeft } from "./ribbonFollow";
import styles from "./StaffRibbon.module.css";

export interface StaffWrongNoteEvent {
  readonly pitch: number;
  readonly id: number;
}

export interface StaffRibbonProps {
  readonly model: StaffNotationModel;
  readonly showFingers: boolean;
  readonly showNoteNames: boolean;
  readonly currentTime: number;
  readonly getLiveTime?: () => number;
  readonly isPlaying?: boolean;
  readonly subscribeTime?: (listener: () => void) => () => void;
  readonly onSeek: (timeSeconds: number) => void;
  readonly layoutMode?: StaffLayoutMode;
  readonly onLayoutModeChange?: (mode: StaffLayoutMode) => void;
  readonly theme?: StaffThemeMode;
  readonly onThemeChange?: (theme: StaffThemeMode) => void;
  readonly zoom?: StaffZoomSetting;
  readonly onZoomChange?: (zoom: StaffZoomSetting) => void;
  readonly fingeringMode?: StaffFingeringMode;
  readonly onFingeringModeChange?: (mode: StaffFingeringMode) => void;
  readonly onShowNoteNamesChange?: (show: boolean) => void;
  readonly showFallingNotesInSplit?: boolean;
  readonly onShowFallingNotesInSplitChange?: (show: boolean) => void;
  readonly quantizationMode?: StaffQuantizationMode;
  readonly onQuantizationModeChange?: (mode: StaffQuantizationMode) => void;
  readonly timeSignatureOverride?: StaffTimeSignatureOverride;
  readonly detectedTimeSignatureLabel?: string;
  readonly onTimeSignatureOverrideChange?: (value: StaffTimeSignatureOverride) => void;
  readonly sourceMusicXml?: string | null;
  readonly sparseNotes?: readonly SparseFingeringNote[];
  readonly playAlongActive?: boolean;
  readonly playAlongStep?: PlayAlongStep | null;
  readonly completedPitches?: ReadonlySet<number>;
  readonly wrongNoteEvent?: StaffWrongNoteEvent | null;
  readonly practiceLoop?: PracticeLoop | null;
  readonly onLoopChange?: (
    startSeconds: number,
    endSeconds: number,
    enabled: boolean,
  ) => void;
  readonly onClearLoop?: () => void;
  readonly onNoteAudition?: (pitch: number) => void;
  readonly onNoteSelect?: (noteId: string | null) => void;
  readonly selectedNoteId?: string | null;
  readonly manualFingerByNoteId?: ReadonlyMap<string, number>;
  readonly toolbarAddon?: ReactNode;
  readonly harmonyNotes?: readonly HarmonyNoteInput[];
  readonly gradedNotes?: ReadonlyMap<string, StaffGradedNoteOverlayInput> | null;
  readonly measureHeatmap?: readonly StaffMeasureHeatmapOverlayInput[] | null;
  readonly countInBeat?: number | null;
  readonly studyMaskMode?: StaffStudyMaskMode;
  readonly studyMaskActive?: boolean;
  readonly showGuideNotes?: boolean;
  readonly showIntervalArcs?: boolean;
  readonly hideToolbar?: boolean;
}

const STUDY_MASK_TIME_EPSILON = 1e-4;
const STUDY_MASK_FLASH_HIDE_THRESHOLD = 0.35;

function findStudyMaskMeasureIndex(
  measures: readonly EngravedMeasureBox[],
  currentTimeSeconds: number,
): number {
  const maxIndex = measures.length - 1;
  if (maxIndex <= 0 || !Number.isFinite(currentTimeSeconds)) {
    return 0;
  }

  for (let i = 0; i < measures.length; i += 1) {
    const m = measures[i]!;
    if (
      currentTimeSeconds >= m.startSeconds - STUDY_MASK_TIME_EPSILON &&
      currentTimeSeconds < m.endSeconds - STUDY_MASK_TIME_EPSILON
    ) {
      return i;
    }
  }

  for (let i = 0; i < measures.length; i += 1) {
    const m = measures[i]!;
    if (
      currentTimeSeconds >= m.startSeconds - STUDY_MASK_TIME_EPSILON &&
      currentTimeSeconds < m.endSeconds + STUDY_MASK_TIME_EPSILON
    ) {
      return i;
    }
  }

  if (currentTimeSeconds < measures[0]!.startSeconds) {
    return 0;
  }
  if (currentTimeSeconds >= measures[maxIndex]!.endSeconds) {
    return maxIndex;
  }

  let fallback = 0;
  for (let i = 0; i < measures.length; i += 1) {
    if (measures[i]!.startSeconds <= currentTimeSeconds) {
      fallback = i;
    }
  }
  return Math.max(0, Math.min(maxIndex, fallback));
}

function computeStudyMaskKey(
  measures: readonly EngravedMeasureBox[],
  currentTimeSeconds: number,
  mode: StaffStudyMaskMode,
  active: boolean,
): string {
  if (mode === "off" || measures.length === 0) {
    return `${mode}|${active ? 1 : 0}|-1|0`;
  }
  const activeIdx = findStudyMaskMeasureIndex(measures, currentTimeSeconds);
  let flashHidden = false;
  if (mode === "flash_measure") {
    const activeMeasure = measures[activeIdx]!;
    const measureDuration = Math.max(
      0.05,
      activeMeasure.endSeconds - activeMeasure.startSeconds,
    );
    const progress = Number.isFinite(currentTimeSeconds)
      ? (currentTimeSeconds - activeMeasure.startSeconds) / measureDuration
      : 0;
    flashHidden =
      active && progress >= STUDY_MASK_FLASH_HIDE_THRESHOLD && progress < 1.0;
  }
  return `${mode}|${active ? 1 : 0}|${activeIdx}|${flashHidden ? 1 : 0}`;
}

const SINGLE_LINE_SHEET_MAX_WIDTH = 1_000_000;
const MIN_RIBBON_HEIGHT_PX = 120;
const MAX_RIBBON_HEIGHT_PX = 320;
const VERTICAL_PADDING_PX = 12;
const RIBBON_TOOLBAR_HEIGHT_PX = 34;
const RESIZE_DEBOUNCE_MS = 150;
const USER_SCROLL_GRACE_MS = 2200;
const LOOK_AHEAD_MARGIN_PX = 140;

interface CursorAnchor {
  readonly timeSeconds: number;
  readonly xPx: number;
  readonly yPx: number;
  readonly heightPx: number;
  readonly systemIndex: number;
  readonly svg: SVGSVGElement | null;
}

interface SystemBounds {
  readonly top: number;
  readonly bottom: number;
  readonly rightX: number;
}

interface PlayheadPose {
  readonly xPx: number;
  readonly yPx: number;
  readonly heightPx: number;
  readonly systemIndex: number;
}

interface DragLoopState {
  readonly pointerId: number;
  readonly startMeasure: EngravedMeasureBox | null;
  currentMeasure: EngravedMeasureBox | null;
  readonly startNoteheadId: string | null;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly renderGeneration: number;
  isDraggingLoop: boolean;
}

/**
 * Measures the actual rendered OSMD SVG height for the current melody (including
 * its high/low ledger lines, stems, and fingerings), ported from MelodicaTrainer's `getOsmdRenderedHeight`.
 */
function getOsmdRenderedHeight(container: HTMLElement): number {
  const renderedHeight = Math.max(
    0,
    ...Array.from(container.querySelectorAll("svg"))
      .filter((svg) => svg.childElementCount > 0)
      .map((svg) => svg.getBoundingClientRect().height),
  );
  if (renderedHeight <= 0) return 164;
  return Math.max(
    MIN_RIBBON_HEIGHT_PX,
    Math.min(MAX_RIBBON_HEIGHT_PX, Math.ceil(renderedHeight + VERTICAL_PADDING_PX)),
  );
}

function projectMeasureToStage(
  measure: EngravedMeasureBox,
  stageRect: DOMRect | null,
): { x: number; y: number; width: number; height: number } | null {
  if (!stageRect) return null;
  const ctm = measure.svg.getScreenCTM?.();
  if (!ctm) return null;
  const x1 = ctm.a * measure.x + ctm.c * measure.y + ctm.e - stageRect.left;
  const y1 = ctm.b * measure.x + ctm.d * measure.y + ctm.f - stageRect.top;
  const x2 =
    ctm.a * (measure.x + measure.width) +
    ctm.c * (measure.y + measure.height) +
    ctm.e -
    stageRect.left;
  const y2 =
    ctm.b * (measure.x + measure.width) +
    ctm.d * (measure.y + measure.height) +
    ctm.f -
    stageRect.top;
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.max(1, Math.abs(x2 - x1)),
    height: Math.max(24, Math.abs(y2 - y1)),
  };
}

function mapClientPointToSvg(
  svg: SVGSVGElement,
  inv: DOMMatrix,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  if (typeof svg.createSVGPoint === "function") {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const mapped = pt.matrixTransform(inv);
    return { x: mapped.x, y: mapped.y };
  }
  return {
    x: inv.a * clientX + inv.c * clientY + inv.e,
    y: inv.b * clientX + inv.d * clientY + inv.f,
  };
}

function interpolatePlayhead(
  anchors: readonly CursorAnchor[],
  timeSeconds: number,
  systemBounds: ReadonlyMap<number, SystemBounds>,
): PlayheadPose {
  if (anchors.length === 0) {
    return { xPx: 0, yPx: 0, heightPx: 110, systemIndex: 0 };
  }
  const first = anchors[0]!;
  if (timeSeconds <= first.timeSeconds) {
    return {
      xPx: first.xPx,
      yPx: first.yPx,
      heightPx: first.heightPx,
      systemIndex: first.systemIndex,
    };
  }
  const last = anchors[anchors.length - 1]!;
  if (timeSeconds >= last.timeSeconds) {
    return {
      xPx: last.xPx,
      yPx: last.yPx,
      heightPx: last.heightPx,
      systemIndex: last.systemIndex,
    };
  }

  let lo = 0;
  let hi = anchors.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid]!.timeSeconds <= timeSeconds) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const a0 = anchors[lo]!;
  const a1 = anchors[hi]!;
  const dt = a1.timeSeconds - a0.timeSeconds;
  if (dt <= 1e-6) {
    return {
      xPx: a0.xPx,
      yPx: a0.yPx,
      heightPx: a0.heightPx,
      systemIndex: a0.systemIndex,
    };
  }
  const frac = Math.max(0, Math.min(1, (timeSeconds - a0.timeSeconds) / dt));

  if (a0.systemIndex !== a1.systemIndex) {
    const sysRightX = systemBounds.get(a0.systemIndex)?.rightX;
    const targetEndX =
      sysRightX !== undefined && sysRightX > a0.xPx ? sysRightX : a0.xPx + 24;
    return {
      xPx: a0.xPx + frac * (targetEndX - a0.xPx),
      yPx: a0.yPx,
      heightPx: a0.heightPx,
      systemIndex: a0.systemIndex,
    };
  }

  return {
    xPx: a0.xPx + frac * (a1.xPx - a0.xPx),
    yPx: a0.yPx,
    heightPx: a0.heightPx,
    systemIndex: a0.systemIndex,
  };
}

function interpolateSeekTime(
  anchors: readonly CursorAnchor[],
  clickXPx: number,
): number {
  if (anchors.length === 0) return 0;
  if (clickXPx <= anchors[0]!.xPx) return anchors[0]!.timeSeconds;
  const last = anchors[anchors.length - 1]!;
  if (clickXPx >= last.xPx) return last.timeSeconds;

  let lo = 0;
  let hi = anchors.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid]!.xPx <= clickXPx) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const a0 = anchors[lo]!;
  const a1 = anchors[hi]!;
  const dx = a1.xPx - a0.xPx;
  if (dx <= 1e-6) return a0.timeSeconds;
  const frac = Math.max(0, Math.min(1, (clickXPx - a0.xPx) / dx));
  return a0.timeSeconds + frac * (a1.timeSeconds - a0.timeSeconds);
}

function colorizePaperClefs(container: HTMLElement): void {
  const clefs = container.querySelectorAll(".vf-clef");
  clefs.forEach((clef, idx) => {
    const color = idx % 2 === 0 ? "#0369a1" : "#7e22ce";
    clef.setAttribute("fill", color);
    clef.setAttribute("stroke", color);
    clef.querySelectorAll("path, polygon, rect").forEach((child) => {
      if (child.getAttribute("fill") !== "none") {
        child.setAttribute("fill", color);
      }
      const stroke = child.getAttribute("stroke");
      if (stroke && stroke !== "none") {
        child.setAttribute("stroke", color);
      }
    });
  });
}

export function StaffRibbon({
  model,
  showFingers,
  showNoteNames,
  currentTime,
  getLiveTime,
  isPlaying,
  subscribeTime,
  onSeek,
  layoutMode = "ribbon",
  onLayoutModeChange,
  theme,
  onThemeChange,
  zoom = "auto",
  onZoomChange,
  fingeringMode,
  onFingeringModeChange,
  onShowNoteNamesChange,
  showFallingNotesInSplit = true,
  onShowFallingNotesInSplitChange,
  quantizationMode = "auto",
  onQuantizationModeChange,
  timeSignatureOverride = "auto",
  detectedTimeSignatureLabel = "4/4",
  onTimeSignatureOverrideChange,
  sourceMusicXml = null,
  sparseNotes,
  playAlongActive = false,
  playAlongStep = null,
  completedPitches,
  wrongNoteEvent = null,
  practiceLoop = null,
  onLoopChange,
  onClearLoop,
  onNoteAudition,
  onNoteSelect,
  selectedNoteId,
  manualFingerByNoteId,
  toolbarAddon,
  harmonyNotes,
  gradedNotes = null,
  measureHeatmap = null,
  countInBeat = null,
  studyMaskMode = "off",
  studyMaskActive = false,
  showGuideNotes = false,
  showIntervalArcs = false,
  hideToolbar = false,
}: StaffRibbonProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sheetStageRef = useRef<HTMLDivElement | null>(null);
  const osmdHostRef = useRef<HTMLDivElement | null>(null);
  const osmdInstanceRef = useRef<OpenSheetMusicDisplay | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);

  const anchorsRef = useRef<CursorAnchor[]>([]);
  const systemBoundsRef = useRef<Map<number, SystemBounds>>(new Map());
  const measuresRef = useRef<EngravedMeasureBox[]>([]);
  const noteheadsRef = useRef<BoundEngravedNotehead[]>([]);

  const lastPlayheadXRef = useRef<number | null>(null);
  const lastPlayheadSystemRef = useRef<number | null>(null);
  const lastLiveHighlightKeyRef = useRef<string>("__init__");
  const userScrollUntilRef = useRef<number>(0);
  const lastAutoScrollAtRef = useRef<number>(0);
  const lastAutoScrollTargetRef = useRef<number>(-1);
  const renderGenerationRef = useRef(0);
  const lastBindingValidationVersionRef = useRef(0);

  const dragStateRef = useRef<DragLoopState | null>(null);
  const lastClickedMeasureRef = useRef<EngravedMeasureBox | null>(null);
  const practiceLoopRef = useRef<PracticeLoop | null>(practiceLoop);
  const wrongNoteEventRef = useRef<StaffWrongNoteEvent | null>(wrongNoteEvent);
  const studyMaskModeRef = useRef<StaffStudyMaskMode>(studyMaskMode);
  const studyMaskActiveRef = useRef<boolean>(studyMaskActive);
  const lastStudyMaskKeyRef = useRef<string>("__init__");
  const currentTimeRef = useRef<number>(currentTime);
  const getLiveTimeRef = useRef<(() => number) | undefined>(getLiveTime);

  useEffect(() => {
    currentTimeRef.current = currentTime;
    getLiveTimeRef.current = getLiveTime;
  }, [currentTime, getLiveTime]);

  useEffect(() => {
    wrongNoteEventRef.current = wrongNoteEvent;
    lastLiveHighlightKeyRef.current = "__dirty__";
  }, [wrongNoteEvent]);

  const [ribbonHeightPx, setRibbonHeightPx] = useState<number>(156);
  const [viewportWidth, setViewportWidth] = useState<number>(1000);
  const [renderVersion, setRenderVersion] = useState<number>(0);

  const isRibbon = layoutMode === "ribbon";
  const resolvedTheme: StaffThemeMode = theme ?? (isRibbon ? "dark" : "paper");
  const effectiveFingeringMode: StaffFingeringMode =
    fingeringMode ?? (showFingers ? "all" : "off");

  useEffect(() => {
    practiceLoopRef.current = practiceLoop;
  }, [practiceLoop]);

  const tempoTimeline = useMemo(
    () => TempoTimeline.fromTempoMap(model.tempoMap, model.bpm),
    [model.tempoMap, model.bpm],
  );

  const scorePayload = useMemo(() => {
    const hasOriginalXml = Boolean(
      sourceMusicXml && sourceMusicXml.trim().length > 0,
    );
    if (hasOriginalXml && sourceMusicXml) {
      const overlay = applyFingeringOverlayToMusicXml(
        sourceMusicXml,
        sparseNotes ?? [],
        tempoTimeline,
        effectiveFingeringMode,
        showNoteNames,
      );
      if (overlay.ok) {
        return {
          xml: overlay.xml,
          measureSpans: overlay.measureSpans,
          sourceKind: "musicxml" as const,
          noteBindings: bindOriginalXmlNoteEvents(
            overlay.noteEvents,
            collectStaffDocumentNoteIdentities(model),
            tempoTimeline,
          ),
          fallbackLinear: false,
          fallbackReason: null as string | null,
        };
      }
      const fallbackXml =
        model.measures.length > 0
          ? serializeStaffMusicXml(model, {
              showFingers: effectiveFingeringMode !== "off",
              fingeringMode: effectiveFingeringMode,
              showNoteNames,
            })
          : "";
      return {
        xml: fallbackXml,
        measureSpans: model.measureSpans,
        sourceKind: "midi" as const,
        noteBindings: buildGeneratedNoteheadBindings(model),
        fallbackLinear: true,
        fallbackReason: overlay.reason,
      };
    }

    const midiXml =
      model.measures.length > 0
        ? serializeStaffMusicXml(model, {
            showFingers: effectiveFingeringMode !== "off",
            fingeringMode: effectiveFingeringMode,
            showNoteNames,
          })
        : "";
    return {
      xml: midiXml,
      measureSpans: model.measureSpans,
      sourceKind: "midi" as const,
      noteBindings: buildGeneratedNoteheadBindings(model),
      fallbackLinear: false,
      fallbackReason: null as string | null,
    };
  }, [
    sourceMusicXml,
    sparseNotes,
    tempoTimeline,
    effectiveFingeringMode,
    showNoteNames,
    model,
  ]);

  const harmonyLabels = useMemo(() => harmonyNotes
    ? analyzeScoreHarmony(harmonyNotes, scoreHarmonyWindows(scorePayload.measureSpans, tempoTimeline))
    : [], [harmonyNotes, scorePayload.measureSpans, tempoTimeline]);
  const showHarmony = harmonyLabels.length > 0;

  const totalDurationSeconds = useMemo(() => {
    const lastSpan =
      scorePayload.measureSpans[scorePayload.measureSpans.length - 1];
    return Math.max(model.durationSeconds, lastSpan?.endSeconds ?? 0);
  }, [model.durationSeconds, scorePayload.measureSpans]);

  const hasContent = model.measures.length > 0 || Boolean(scorePayload.xml);

  // Debounced ResizeObserver (150ms) for multi-system responsive engraving in split/sheet modes
  useEffect(() => {
    if (isRibbon || !hasContent) return;
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    let timerId: number | null = null;
    const scheduleWidthUpdate = (rawWidth: number) => {
      if (!Number.isFinite(rawWidth) || rawWidth < 120) return;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      timerId = window.setTimeout(() => {
        timerId = null;
        setViewportWidth((prev) =>
          Math.abs(rawWidth - prev) >= 24 ? Math.round(rawWidth) : prev,
        );
      }, RESIZE_DEBOUNCE_MS);
    };

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const nextWidth = entry?.contentRect?.width ?? el.clientWidth;
      scheduleWidthUpdate(nextWidth);
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [isRibbon, hasContent]);

  const effectiveZoom = useMemo(() => {
    if (typeof zoom === "number" && Number.isFinite(zoom)) {
      return Math.max(0.5, Math.min(1.8, zoom));
    }
    if (isRibbon) {
      return 0.68;
    }
    if (viewportWidth >= 1200) return 0.92;
    if (viewportWidth >= 900) return 0.84;
    return 0.74;
  }, [zoom, isRibbon, viewportWidth]);

  const widthBucket = isRibbon ? 0 : Math.round(viewportWidth / 24) * 24;

  // Track manual user scroll so look-ahead auto-scroll yields smoothly
  useEffect(() => {
    if (!hasContent) return;
    const el = scrollRef.current;
    if (!el) return;
    const markUserScroll = () => {
      userScrollUntilRef.current = performance.now() + USER_SCROLL_GRACE_MS;
    };
    el.addEventListener("wheel", markUserScroll, { passive: true });
    el.addEventListener("touchmove", markUserScroll, { passive: true });
    return () => {
      el.removeEventListener("wheel", markUserScroll);
      el.removeEventListener("touchmove", markUserScroll);
    };
  }, [hasContent]);

  // Mount & render OpenSheetMusicDisplay across ribbon / split / sheet layouts
  useEffect(() => {
    const generation = ++renderGenerationRef.current;
    // Drop stale hit targets and shift-click measure anchor as soon as a new score render begins.
    anchorsRef.current = [];
    systemBoundsRef.current = new Map();
    measuresRef.current = [];
    noteheadsRef.current = [];
    lastClickedMeasureRef.current = null;
    const container = osmdHostRef.current;
    if (!container || !scorePayload.xml) {
      osmdInstanceRef.current?.clear();
      osmdInstanceRef.current = null;
      if (container) {
        clearOsmdOverlays(container);
        container.replaceChildren();
      }
      return;
    }

    osmdInstanceRef.current?.clear();
    container.replaceChildren();

    const osmd = new OpenSheetMusicDisplay(container, {
      backend: "svg",
      drawingParameters: isRibbon ? "compacttight" : "default",
      drawCredits: false,
      drawTitle: false,
      drawSubtitle: false,
      drawComposer: false,
      drawLyricist: false,
      drawMetronomeMarks: false,
      drawPartNames: false,
      drawPartAbbreviations: false,
      drawMeasureNumbers: true,
      drawLyrics: false,
      drawFingerings: effectiveFingeringMode !== "off" || showNoteNames,
      fingeringPosition: "aboveorbelow",
      autoResize: false,
      followCursor: false,
      renderSingleHorizontalStaffline: isRibbon,
    });

    if (isRibbon) {
      osmd.EngravingRules.SheetMaximumWidth = SINGLE_LINE_SHEET_MAX_WIDTH;
      osmd.EngravingRules.PageTopMargin = 1.8;
      osmd.EngravingRules.PageBottomMargin = 1.8;
    } else {
      osmd.EngravingRules.PageTopMargin = 2.0;
      osmd.EngravingRules.PageBottomMargin = 3.0;
      osmd.EngravingRules.PageLeftMargin = 2.0;
      osmd.EngravingRules.PageRightMargin = 2.0;
    }

    if (showHarmony) {
      osmd.EngravingRules.PageTopMargin += 2;
      osmd.EngravingRules.MinimumDistanceBetweenSystems += 2;
    }

    if (resolvedTheme === "paper") {
      osmd.EngravingRules.StaffLineWidth = 0.12;
      osmd.EngravingRules.StaffLineColor = "#334155";
      osmd.EngravingRules.LedgerLineWidth = 0.12;
      osmd.EngravingRules.LedgerLineColorDefault = "#334155";
      osmd.EngravingRules.SystemThinLineWidth = 0.12;
    } else {
      osmd.EngravingRules.StaffLineWidth = 0.1;
      osmd.EngravingRules.StaffLineColor = "#9ca3af";
      osmd.EngravingRules.LedgerLineWidth = 0.1;
      osmd.EngravingRules.LedgerLineColorDefault = "#9ca3af";
      osmd.EngravingRules.SystemThinLineWidth = 0.1;
    }

    osmdInstanceRef.current = osmd;

    // Parse MusicXML into a DOM Document before passing to OSMD so osmd.load()
    // never interprets short/unprefixed strings as URLs and issues network requests.
    const rawXml = scorePayload.xml.startsWith("\uFEFF")
      ? scorePayload.xml.slice(1)
      : scorePayload.xml;
    const parsedXmlDoc =
      typeof DOMParser !== "undefined"
        ? new DOMParser().parseFromString(rawXml, "application/xml")
        : null;
    if (!parsedXmlDoc || parsedXmlDoc.querySelector("parsererror")) {
      return () => {
        clearOsmdOverlays(container);
      };
    }

    void osmd
      .load(parsedXmlDoc)
      .then(() => {
        if (renderGenerationRef.current !== generation || !container.isConnected) return;
        // OSMD's load() internally calls clear(), which resets zoom back to 1.0,
        // so Zoom must be applied after load() resolves and right before render().
        osmd.Zoom = effectiveZoom;
        osmd.render();

        // 1. Remove empty SVG pages/nodes produced by OSMD
        Array.from(container.querySelectorAll("svg")).forEach((svg) => {
          if (svg.childElementCount === 0) svg.remove();
        });

        // 2. Colorize treble/bass clefs in paper theme (without CSS inversion)
        if (resolvedTheme === "paper") {
          colorizePaperClefs(container);
        }

        if (isRibbon) {
          const adaptiveHeight = getOsmdRenderedHeight(container);
          setRibbonHeightPx(adaptiveHeight);
        }

        // 3. Extract engraved measures and noteheads via osmdGeometry
        const { measures } = locateOsmdMeasures(
          osmd,
          container,
          scorePayload.measureSpans,
        );
        measuresRef.current = measures;

        const { noteheads } = locateOsmdNoteheads(
          osmd,
          container,
          tempoTimeline,
          measures,
        );
        noteheadsRef.current = bindRenderedNoteheads(
          noteheads,
          scorePayload.noteBindings,
        );

        // 4. Build TempoTimeline-accurate CursorAnchors and per-system bounds
        const stageRect = sheetStageRef.current?.getBoundingClientRect() ?? null;
        const hostRect = container.getBoundingClientRect();
        const hostOffsetX = stageRect ? hostRect.left - stageRect.left : 0;
        const hostOffsetY = stageRect ? hostRect.top - stageRect.top : 0;

        const projectedByIndex = new Map<
          number,
          { x: number; y: number; width: number; height: number }
        >();
        const sysBounds = new Map<number, SystemBounds>();
        for (const m of measures) {
          const box = projectMeasureToStage(m, stageRect);
          if (!box) continue;
          projectedByIndex.set(m.index, box);
          const existing = sysBounds.get(m.systemIndex);
          const boxBottom = box.y + box.height;
          const boxRight = box.x + box.width;
          if (!existing) {
            sysBounds.set(m.systemIndex, {
              top: box.y,
              bottom: boxBottom,
              rightX: boxRight,
            });
          } else {
            sysBounds.set(m.systemIndex, {
              top: Math.min(existing.top, box.y),
              bottom: Math.max(existing.bottom, boxBottom),
              rightX: Math.max(existing.rightX, boxRight),
            });
          }
        }
        systemBoundsRef.current = sysBounds;

        const firstSvg = container.querySelector("svg");
        const anchors: CursorAnchor[] = [];
        const xmlPerformanceTimeMap = scorePayload.sourceKind === "musicxml"
          ? buildXmlPerformanceTimeMap(scorePayload.noteBindings, collectStaffDocumentNoteIdentities(model))
          : [];
        const cursor = osmd.cursor;
        if (cursor) {
          cursor.show();
          cursor.reset();
          let safety = 0;
          while (!cursor.Iterator.EndReached && safety < 25_000) {
            safety += 1;
            const realVal =
              cursor.Iterator.CurrentSourceTimestamp?.RealValue ?? 0;
            const quarterPos = Math.max(0, realVal * 4);
            const timeSec = scorePayload.sourceKind === "musicxml"
              ? xmlQuarterToPerformanceSeconds(quarterPos, xmlPerformanceTimeMap, tempoTimeline)
              : tempoTimeline.quartersToSeconds(quarterPos);
            const leftPx = Number.parseFloat(
              cursor.cursorElement?.style?.left || "0",
            );
            const topPx = Number.parseFloat(
              cursor.cursorElement?.style?.top || "0",
            );
            const rawHeightPx = Number.parseFloat(
              cursor.cursorElement?.style?.height ||
                String(cursor.cursorElement?.height || 0),
            );

            if (
              Number.isFinite(leftPx) &&
              (anchors.length === 0 ||
                timeSec > anchors[anchors.length - 1]!.timeSeconds + 1e-4)
            ) {
              const matchedMeasure =
                measures.find(
                  (m) =>
                    timeSec >= m.startSeconds - 1e-4 &&
                    timeSec < m.endSeconds - 1e-4,
                ) ??
                measures.find(
                  (m) =>
                    timeSec >= m.startSeconds - 1e-4 &&
                    timeSec <= m.endSeconds + 1e-4,
                ) ??
                measures[measures.length - 1] ??
                null;
              const projected = matchedMeasure
                ? projectedByIndex.get(matchedMeasure.index)
                : undefined;

              anchors.push({
                timeSeconds: timeSec,
                xPx: hostOffsetX + leftPx,
                yPx: projected
                  ? projected.y
                  : hostOffsetY + (Number.isFinite(topPx) ? topPx : 0),
                heightPx: projected
                  ? projected.height
                  : Number.isFinite(rawHeightPx) && rawHeightPx > 16
                    ? rawHeightPx
                    : 110,
                systemIndex: matchedMeasure?.systemIndex ?? 0,
                svg: matchedMeasure?.svg ?? firstSvg,
              });
            }
            cursor.next();
          }
          cursor.hide();
        }

        const lastMeasure = measures[measures.length - 1] ?? null;
        const lastProjected = lastMeasure
          ? projectedByIndex.get(lastMeasure.index)
          : undefined;
        const svgEl = container.querySelector("svg");
        const svgWidth = svgEl ? svgEl.getBoundingClientRect().width : 0;

        if (
          (lastProjected || svgWidth > 0) &&
          (anchors.length === 0 ||
            totalDurationSeconds >
              anchors[anchors.length - 1]!.timeSeconds + 0.01)
        ) {
          const prevAnchor = anchors[anchors.length - 1];
          const endX = lastProjected
            ? lastProjected.x + lastProjected.width
            : Math.max(
                prevAnchor ? prevAnchor.xPx + 24 : hostOffsetX + 48,
                hostOffsetX + svgWidth - 20,
              );
          anchors.push({
            timeSeconds: totalDurationSeconds,
            xPx: endX,
            yPx: lastProjected?.y ?? prevAnchor?.yPx ?? hostOffsetY,
            heightPx:
              lastProjected?.height ?? prevAnchor?.heightPx ?? 110,
            systemIndex:
              lastMeasure?.systemIndex ?? prevAnchor?.systemIndex ?? 0,
            svg: lastMeasure?.svg ?? prevAnchor?.svg ?? firstSvg,
          });
        }

        anchorsRef.current = anchors;
        lastPlayheadXRef.current = null;
        lastPlayheadSystemRef.current = null;
        lastLiveHighlightKeyRef.current = "__dirty__";
        lastStudyMaskKeyRef.current = "__dirty__";

        // 5. Render active A-B loop overlay if configured
        renderAbLoopOverlay(
          container,
          measures,
          practiceLoopRef.current ?? null,
          resolvedTheme,
        );

        setRenderVersion((v) => v + 1);
      })
      .catch(() => {
        // Ignore transient OSMD load cancellation
      });

    return () => {
      renderGenerationRef.current += 1;
      clearOsmdOverlays(container);
    };
  }, [
    scorePayload.xml,
    scorePayload.measureSpans,
    scorePayload.noteBindings,
    scorePayload.sourceKind,
    model,
    tempoTimeline,
    totalDurationSeconds,
    isRibbon,
    resolvedTheme,
    effectiveZoom,
    effectiveFingeringMode,
    showNoteNames,
    showHarmony,
    widthBucket,
  ]);

  useEffect(() => {
    const container = osmdHostRef.current;
    if (container) renderStaffHarmony(container, measuresRef.current, harmonyLabels);
  }, [renderVersion, harmonyLabels]);

  // Keep A-B loop SVG overlay synced when practiceLoop or theme changes
  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container || measuresRef.current.length === 0) return;
    if (dragStateRef.current?.isDraggingLoop) return;
    renderAbLoopOverlay(
      container,
      measuresRef.current,
      practiceLoop ?? null,
      resolvedTheme,
    );
  }, [practiceLoop, resolvedTheme, renderVersion]);

  // Validate a parent selection only after OSMD has completed a new engraving.
  useEffect(() => {
    if (
      renderVersion === 0 ||
      lastBindingValidationVersionRef.current === renderVersion
    ) {
      return;
    }
    lastBindingValidationVersionRef.current = renderVersion;
    if (
      selectedNoteId &&
      !noteheadsRef.current.some(
        (head) => head.noteId === selectedNoteId && head.editable,
      )
    ) {
      onNoteSelect?.(null);
    }
  }, [renderVersion, selectedNoteId, onNoteSelect]);

  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container) return;
    renderNoteheadInteractionOverlay(container, {
      noteheads: noteheadsRef.current,
      selectedNoteId,
      manualFingerByNoteId,
      showFingers,
      theme: resolvedTheme,
    });
  }, [renderVersion, selectedNoteId, manualFingerByNoteId, showFingers, resolvedTheme]);

  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container) return;
    renderGradedNotesOverlay(container, noteheadsRef.current, gradedNotes);
  }, [gradedNotes, renderVersion]);

  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container) return;
    renderMeasureHeatmapOverlay(container, measuresRef.current, measureHeatmap);
  }, [measureHeatmap, renderVersion]);

  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container) return;
    renderGuideNotesOverlay(container, noteheadsRef.current, showGuideNotes);
  }, [showGuideNotes, renderVersion]);

  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container) return;
    renderIntervalArcsOverlay(container, noteheadsRef.current, showIntervalArcs);
  }, [showIntervalArcs, renderVersion]);

  useEffect(() => {
    studyMaskModeRef.current = studyMaskMode;
    studyMaskActiveRef.current = studyMaskActive;
    lastStudyMaskKeyRef.current = "__dirty__";
    const container = osmdHostRef.current;
    if (!container) return;
    const liveTime = Math.max(
      0,
      getLiveTimeRef.current ? getLiveTimeRef.current() : currentTimeRef.current,
    );
    const measures = measuresRef.current;
    lastStudyMaskKeyRef.current = computeStudyMaskKey(
      measures,
      liveTime,
      studyMaskMode,
      studyMaskActive,
    );
    renderStudyMaskOverlay(container, {
      measures,
      currentTimeSeconds: liveTime,
      maskMode: studyMaskMode,
      isPlayingOrActive: studyMaskActive,
    });
  }, [studyMaskMode, studyMaskActive, renderVersion]);

  // Play Along live notehead highlight + ghost red wrong-note overlay
  useEffect(() => {
    const container = osmdHostRef.current;
    if (!container) return;

    if (!playAlongActive) {
      lastLiveHighlightKeyRef.current = "__dirty__";
      return;
    }

    if (!playAlongStep) {
      renderLiveNoteOverlay(container, {
        active: [],
        completed: [],
        ghost: null,
        theme: resolvedTheme,
      });
      return;
    }

    const stepHeads = noteheadsRef.current.filter(
      (nh) =>
        Math.abs(nh.timeSeconds - playAlongStep.timeSeconds) <= 0.08 &&
        playAlongStep.targetPitches.has(nh.midi),
    );
    const completed: EngravedNoteheadAnchor[] = [];
    const active: EngravedNoteheadAnchor[] = [];
    for (const nh of stepHeads) {
      if (completedPitches?.has(nh.midi)) {
        completed.push(nh);
      } else {
        active.push(nh);
      }
    }

    let ghost = null;
    if (wrongNoteEvent) {
      const measures = measuresRef.current;
      const activeMeasure =
        (stepHeads[0]
          ? measures.find(
              (m) => m.measureNumber === stepHeads[0]!.measureNumber,
            )
          : undefined) ??
        measures.find(
          (m) =>
            playAlongStep.timeSeconds >= m.startSeconds - 1e-3 &&
            playAlongStep.timeSeconds <= m.endSeconds + 1e-3,
        ) ??
        measures[0] ??
        null;

      if (activeMeasure) {
        let activeX: number;
        if (stepHeads.length > 0) {
          activeX =
            stepHeads.reduce((sum, head) => sum + head.cx, 0) /
            stepHeads.length;
        } else {
          const dur = Math.max(
            1e-6,
            activeMeasure.endSeconds - activeMeasure.startSeconds,
          );
          const frac = Math.max(
            0.08,
            Math.min(
              0.92,
              (playAlongStep.timeSeconds - activeMeasure.startSeconds) / dur,
            ),
          );
          activeX = activeMeasure.x + frac * activeMeasure.width;
        }

        const handsInStep = new Set<"left" | "right">();
        for (const note of playAlongStep.notes) {
          if (playAlongStep.targetPitches.has(note.pitch)) {
            handsInStep.add(note.hand);
          }
        }
        const preferredHand: "left" | "right" | null =
          handsInStep.size === 1 ? ([...handsInStep][0] ?? null) : null;

        ghost = computeGhostNotePlacement(
          wrongNoteEvent.pitch,
          preferredHand,
          activeMeasure,
          activeX,
          model.fifths,
        );
      }
    }

    renderLiveNoteOverlay(container, {
      active,
      completed,
      ghost,
      theme: resolvedTheme,
    });
  }, [
    playAlongActive,
    playAlongStep,
    completedPitches,
    wrongNoteEvent,
    resolvedTheme,
    model.fifths,
    renderVersion,
  ]);

  // 60fps playhead tracking, look-ahead auto-scroll, and live playback notehead highlight.
  // Runs continuously only while playing (or when isPlaying is omitted by standalone callers);
  // while paused, updates once on mount/prop changes and on subscribeTime notifications.
  useEffect(() => {
    let rafId = 0;
    let disposed = false;
    const shouldAnimate = isPlaying !== false;
    const syncOnce = () => {
      if (disposed) return;
      const liveTime = Math.max(0, getLiveTime ? getLiveTime() : currentTimeRef.current);
      const pose = interpolatePlayhead(
        anchorsRef.current,
        liveTime,
        systemBoundsRef.current,
      );

      const playhead = playheadRef.current;
      if (playhead) {
        if (isRibbon) {
          playhead.style.transform = `translate3d(${pose.xPx.toFixed(2)}px, 0, 0)`;
          playhead.style.height = "";
        } else {
          playhead.style.transform = `translate3d(${pose.xPx.toFixed(2)}px, ${pose.yPx.toFixed(2)}px, 0)`;
          playhead.style.height = `${Math.max(32, pose.heightPx).toFixed(1)}px`;
        }
      }

      const prevX = lastPlayheadXRef.current;
      const prevSystem = lastPlayheadSystemRef.current;
      const moved =
        prevX === null ||
        Math.abs(pose.xPx - prevX) > 0.02 ||
        prevSystem !== pose.systemIndex;
      lastPlayheadXRef.current = pose.xPx;
      lastPlayheadSystemRef.current = pose.systemIndex;

      const scrollEl = scrollRef.current;
      const now = performance.now();
      if (
        scrollEl &&
        moved &&
        anchorsRef.current.length > 0 &&
        now >= userScrollUntilRef.current
      ) {
        if (isRibbon) {
          const width = scrollEl.clientWidth || 800;
          scrollEl.scrollLeft = getRibbonScrollLeft(pose.xPx, width);
        } else {
          const visibleTop = scrollEl.scrollTop;
          const visibleHeight = scrollEl.clientHeight || 400;
          const visibleBottom = visibleTop + visibleHeight;
          const nextSystemBounds = systemBoundsRef.current.get(
            pose.systemIndex + 1,
          );
          const currentBottom = pose.yPx + pose.heightPx;
          const lookAheadBottom = nextSystemBounds
            ? nextSystemBounds.bottom
            : currentBottom + LOOK_AHEAD_MARGIN_PX;

          const needsScrollUp = pose.yPx < visibleTop + 16;
          const needsScrollDown =
            lookAheadBottom > visibleBottom - 12 && pose.yPx > visibleTop + 48;

          if (needsScrollUp || needsScrollDown) {
            const desiredTop = Math.max(0, Math.round(pose.yPx - 28));
            if (
              Math.abs(desiredTop - lastAutoScrollTargetRef.current) > 12 &&
              now - lastAutoScrollAtRef.current > 240
            ) {
              lastAutoScrollTargetRef.current = desiredTop;
              lastAutoScrollAtRef.current = now;
              if (typeof scrollEl.scrollTo === "function") {
                scrollEl.scrollTo({ top: desiredTop, behavior: "smooth" });
              } else {
                scrollEl.scrollTop = desiredTop;
              }
            }
          }
        }
      }

      // Live playback notehead highlight + realtime wrong-note ghost (deduplicated)
      if (!playAlongActive && osmdHostRef.current) {
        const heads = noteheadsRef.current;
        const wrongEvent = wrongNoteEventRef.current;
        if (heads.length > 0 || wrongEvent) {
          const activeHeads: EngravedNoteheadAnchor[] = [];
          for (const nh of heads) {
            if (Math.abs(nh.timeSeconds - liveTime) <= 0.07) {
              activeHeads.push(nh);
            }
          }
          const nextKey = `${activeHeads.map((h) => h.id).join("|")}#${wrongEvent?.id ?? ""}`;
          if (nextKey !== lastLiveHighlightKeyRef.current) {
            lastLiveHighlightKeyRef.current = nextKey;
            let ghost = null;
            if (wrongEvent) {
              const measures = measuresRef.current;
              const activeMeasure =
                (activeHeads[0]
                  ? measures.find((m) => m.measureNumber === activeHeads[0]!.measureNumber)
                  : undefined) ??
                measures.find(
                  (m) =>
                    liveTime >= m.startSeconds - 1e-3 &&
                    liveTime <= m.endSeconds + 1e-3,
                ) ??
                measures[0] ??
                null;
              if (activeMeasure) {
                let activeX: number;
                if (activeHeads.length > 0) {
                  activeX =
                    activeHeads.reduce((sum, head) => sum + head.cx, 0) /
                    activeHeads.length;
                } else {
                  const dur = Math.max(
                    1e-6,
                    activeMeasure.endSeconds - activeMeasure.startSeconds,
                  );
                  const frac = Math.max(
                    0.08,
                    Math.min(
                      0.92,
                      (liveTime - activeMeasure.startSeconds) / dur,
                    ),
                  );
                  activeX = activeMeasure.x + frac * activeMeasure.width;
                }
                ghost = computeGhostNotePlacement(
                  wrongEvent.pitch,
                  null,
                  activeMeasure,
                  activeX,
                  model.fifths,
                );
              }
            }
            renderLiveNoteOverlay(osmdHostRef.current, {
              active: activeHeads,
              completed: [],
              ghost,
              theme: resolvedTheme,
            });
          }
        }
      }

      // Study mask overlay (lookahead / flash_measure), deduplicated by measure and 0.35 flash threshold
      const activeStudyMaskMode = studyMaskModeRef.current;
      if (activeStudyMaskMode !== "off" && osmdHostRef.current) {
        const measures = measuresRef.current;
        if (measures.length > 0) {
          const isMaskActive = studyMaskActiveRef.current;
          const nextStudyMaskKey = computeStudyMaskKey(
            measures,
            liveTime,
            activeStudyMaskMode,
            isMaskActive,
          );
          if (nextStudyMaskKey !== lastStudyMaskKeyRef.current) {
            lastStudyMaskKeyRef.current = nextStudyMaskKey;
            renderStudyMaskOverlay(osmdHostRef.current, {
              measures,
              currentTimeSeconds: liveTime,
              maskMode: activeStudyMaskMode,
              isPlayingOrActive: isMaskActive,
            });
          }
        }
      }

      if (shouldAnimate) {
        rafId = window.requestAnimationFrame(syncOnce);
      }
    };

    const scheduleSingleSync = () => {
      if (disposed || shouldAnimate) return;
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncOnce();
      });
    };

    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      syncOnce();
    });
    const unsubscribeTime = !shouldAnimate && subscribeTime
      ? subscribeTime(scheduleSingleSync)
      : undefined;
    return () => {
      disposed = true;
      unsubscribeTime?.();
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [getLiveTime, isPlaying, subscribeTime, isRibbon, model.fifths, playAlongActive, resolvedTheme, renderVersion, wrongNoteEvent, studyMaskMode, studyMaskActive]);

  // Hit-test an engraved measure at viewport client coordinates via SVG ScreenCTM inverse
  const findMeasureAtClientPoint = useCallback(
    (clientX: number, clientY: number): EngravedMeasureBox | null => {
      const measures = measuresRef.current;
      if (measures.length === 0) return null;

      const invCache = new Map<SVGSVGElement, DOMMatrix | null>();
      for (const m of measures) {
        let inv = invCache.get(m.svg);
        if (inv === undefined) {
          const ctm = m.svg.getScreenCTM?.();
          try {
            inv = ctm ? ctm.inverse() : null;
          } catch {
            inv = null;
          }
          invCache.set(m.svg, inv);
        }
        if (!inv) continue;
        const pt = mapClientPointToSvg(m.svg, inv, clientX, clientY);
        if (
          pt.x >= m.x - 4 &&
          pt.x <= m.x + m.width + 4 &&
          pt.y >= m.y - 16 &&
          pt.y <= m.y + m.height + 16
        ) {
          return m;
        }
      }
      return null;
    },
    [],
  );

  const findNoteheadAtClientPoint = useCallback(
    (clientX: number, clientY: number): BoundEngravedNotehead | null =>
      findUnambiguousRenderedNotehead(noteheadsRef.current, clientX, clientY),
    [],
  );

  const handleStagePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const hit = findMeasureAtClientPoint(event.clientX, event.clientY);
      const notehead = findNoteheadAtClientPoint(event.clientX, event.clientY);
      if (!hit && !notehead) return;

      dragStateRef.current = {
        pointerId: event.pointerId,
        startMeasure: hit,
        currentMeasure: hit,
        startNoteheadId: notehead?.id ?? null,
        startClientX: event.clientX,
        startClientY: event.clientY,
        renderGeneration: renderGenerationRef.current,
        isDraggingLoop: false,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    [findMeasureAtClientPoint, findNoteheadAtClientPoint],
  );

  const handleStagePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.startMeasure || !drag.currentMeasure) return;

      const hit = findMeasureAtClientPoint(event.clientX, event.clientY);
      if (!hit || hit.index === drag.currentMeasure.index) return;

      drag.currentMeasure = hit;
      drag.isDraggingLoop = true;

      const host = osmdHostRef.current;
      if (host) {
        const minM =
          drag.startMeasure.index <= hit.index ? drag.startMeasure : hit;
        const maxM =
          drag.startMeasure.index <= hit.index ? hit : drag.startMeasure;
        renderAbLoopOverlay(
          host,
          measuresRef.current,
          {
            startSeconds: minM.startSeconds,
            endSeconds: maxM.endSeconds,
            enabled: true,
          },
          resolvedTheme,
        );
      }
    },
    [findMeasureAtClientPoint, resolvedTheme],
  );

  const handleStagePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (drag && drag.pointerId === event.pointerId) {
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        dragStateRef.current = null;

        if (drag.renderGeneration !== renderGenerationRef.current) return;

        const hit =
          findMeasureAtClientPoint(event.clientX, event.clientY) ??
          drag.currentMeasure;

        if (
          drag.startMeasure &&
          drag.isDraggingLoop &&
          hit &&
          hit.index !== drag.startMeasure.index
        ) {
          const minM =
            drag.startMeasure.index <= hit.index ? drag.startMeasure : hit;
          const maxM =
            drag.startMeasure.index <= hit.index ? hit : drag.startMeasure;
          lastClickedMeasureRef.current = hit;
          if (onLoopChange) {
            onLoopChange(minM.startSeconds, maxM.endSeconds, true);
          } else if (osmdHostRef.current) {
            renderAbLoopOverlay(
              osmdHostRef.current,
              measuresRef.current,
              practiceLoop ?? null,
              resolvedTheme,
            );
          }
          return;
        }

        if (
          drag.startMeasure &&
          hit &&
          event.shiftKey &&
          lastClickedMeasureRef.current &&
          onLoopChange
        ) {
          const anchor = lastClickedMeasureRef.current;
          const minM = anchor.index <= hit.index ? anchor : hit;
          const maxM = anchor.index <= hit.index ? hit : anchor;
          onLoopChange(minM.startSeconds, maxM.endSeconds, true);
          return;
        }

        const clickHead =
          !event.shiftKey &&
          drag.startNoteheadId &&
          Math.hypot(
            event.clientX - drag.startClientX,
            event.clientY - drag.startClientY,
          ) <= 6
            ? findNoteheadAtClientPoint(event.clientX, event.clientY)
            : null;
        if (clickHead?.id === drag.startNoteheadId) {
          if (onNoteSelect) {
            if (clickHead.noteId && clickHead.editable) {
              onNoteSelect(clickHead.noteId);
              return;
            }
          } else if (onNoteAudition) {
            onNoteAudition(clickHead.midi);
            return;
          }
        }

        if (hit) lastClickedMeasureRef.current = hit;
        if (drag.isDraggingLoop && osmdHostRef.current) {
          renderAbLoopOverlay(
            osmdHostRef.current,
            measuresRef.current,
            practiceLoop ?? null,
            resolvedTheme,
          );
        }
        if (hit) {
          onSeek(Math.max(0, Math.min(totalDurationSeconds, hit.startSeconds)));
          return;
        }
      }

      // Fallback when engraved measure boxes aren't available
      if (event.button !== 0) return;
      const stage = sheetStageRef.current;
      if (!stage || anchorsRef.current.length === 0) return;
      const rect = stage.getBoundingClientRect();
      const clickX = Math.max(0, event.clientX - rect.left);
      const targetSeconds = interpolateSeekTime(anchorsRef.current, clickX);
      onSeek(Math.max(0, Math.min(totalDurationSeconds, targetSeconds)));
    },
    [
      findMeasureAtClientPoint,
      onLoopChange,
      onNoteAudition,
      onNoteSelect,
      onSeek,
      practiceLoop,
      resolvedTheme,
      totalDurationSeconds,
      findNoteheadAtClientPoint,
    ],
  );

  const handleStagePointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragStateRef.current = null;
      if (osmdHostRef.current) {
        renderAbLoopOverlay(
          osmdHostRef.current,
          measuresRef.current,
          practiceLoop ?? null,
          resolvedTheme,
        );
      }
    },
    [practiceLoop, resolvedTheme],
  );

  if (!hasContent) return null;

  const hasLoop = Boolean(
    practiceLoop &&
      practiceLoop.enabled &&
      practiceLoop.endSeconds > practiceLoop.startSeconds,
  );

  const rootLayoutClass =
    layoutMode === "ribbon"
      ? styles.ribbon
      : layoutMode === "split"
        ? styles.splitPane
        : styles.sheetPane;
  const rootThemeClass =
    resolvedTheme === "paper" ? styles.themePaper : styles.themeDark;
  const osmdClass =
    resolvedTheme === "paper"
      ? isRibbon
        ? styles.osmdPaper
        : styles.osmdPaperVertical
      : isRibbon
        ? styles.osmdDark
        : styles.osmdDarkVertical;

  const ribbonTotalHeightPx = ribbonHeightPx + (hideToolbar ? 0 : RIBBON_TOOLBAR_HEIGHT_PX);

  return (
    <div
      className={`${rootLayoutClass} ${rootThemeClass}`}
      style={
        isRibbon
          ? {
              height: `${ribbonTotalHeightPx}px`,
              minHeight: `${ribbonTotalHeightPx}px`,
            }
          : undefined
      }
      data-testid="staff-ribbon"
      data-layout-mode={layoutMode}
      data-theme={resolvedTheme}
      role="region"
      aria-label="Grand staff notation"
    >
      {!hideToolbar && (
        <StaffToolbar
          layoutMode={layoutMode}
          onLayoutModeChange={onLayoutModeChange}
          theme={resolvedTheme}
          onThemeChange={onThemeChange}
          zoom={zoom}
          effectiveZoom={effectiveZoom}
          onZoomChange={onZoomChange}
          fingeringMode={effectiveFingeringMode}
          onFingeringModeChange={onFingeringModeChange}
          showNoteNames={showNoteNames}
          onShowNoteNamesChange={onShowNoteNamesChange}
          showFallingNotesInSplit={showFallingNotesInSplit}
          onShowFallingNotesInSplitChange={onShowFallingNotesInSplitChange}
          sourceKind={scorePayload.sourceKind}
          fallbackLinear={scorePayload.fallbackLinear}
          fallbackReason={scorePayload.fallbackReason}
          quantizationMode={quantizationMode}
          resolvedQuantization={model.resolvedQuantization}
          onQuantizationModeChange={onQuantizationModeChange}
          timeSignatureOverride={timeSignatureOverride}
          detectedTimeSignatureLabel={detectedTimeSignatureLabel}
          onTimeSignatureOverrideChange={onTimeSignatureOverrideChange}
          hasLoop={hasLoop}
          onClearLoop={onClearLoop}
          addon={toolbarAddon}
        />
      )}
      <div
        ref={scrollRef}
        className={isRibbon ? styles.scrollTrack : styles.scrollTrackVertical}
        data-testid="staff-ribbon-scroll"
      >
        <div
          ref={sheetStageRef}
          className={isRibbon ? styles.sheetStage : styles.sheetStageVertical}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerCancel}
        >
          <div ref={osmdHostRef} className={osmdClass} />
          <div
            ref={playheadRef}
            className={isRibbon ? styles.playhead : styles.playheadVertical}
          />
        </div>
      </div>
      {countInBeat != null && Number.isFinite(countInBeat) && countInBeat > 0 ? (
        <div
          className={styles.countInBadge}
          data-testid="staff-count-in-badge"
          aria-live="polite"
        >
          {countInBeat}
        </div>
      ) : null}
    </div>
  );
}
