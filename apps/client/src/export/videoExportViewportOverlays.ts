import type { FingeringPlan, SongDocument } from "@handthesia/contracts";
import {
  analyzePieceHarmony,
  analyzeScoreHarmony,
  type PieceHarmonyAnalysis,
} from "../harmony/harmonyAnalyzer";
import {
  extractMidiTimeSignature,
  quarterNotesPerBar,
  resolveEffectiveTimeSignature,
  type StaffTimeSignatureOverride,
} from "../notation/midiTimeSignature";
import { applyFingeringOverlayToMusicXml } from "../notation/musicXmlFingeringOverlay";
import {
  locateOsmdMeasures,
  locateOsmdNoteheads,
  type EngravedMeasureBox,
} from "../notation/osmdGeometry";
import type { SparseFingeringNote } from "../notation/sparseFingering";
import { renderStaffHarmony, scoreHarmonyWindows } from "../notation/staffHarmony";
import {
  buildStaffNotation,
  serializeStaffMusicXml,
} from "../notation/staffNotationBuilder";
import { renderGuideNotesOverlay, renderIntervalArcsOverlay } from "../notation/studyMasks";
import { TempoTimeline } from "../notation/tempoTimeline";
import type {
  ExportStaffViewportConfig,
  ExportViewportConfig,
} from "./types";

export interface ExportPixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExportCompositeLayout {
  chordRect: ExportPixelRect | null;
  staffRect: ExportPixelRect | null;
  sceneRect: ExportPixelRect | null;
  needsCompositing: boolean;
}

export interface ExportOverlayRenderer {
  renderAt(ctx: CanvasRenderingContext2D, songTime: number): void;
  destroy(): void;
}

const SINGLE_LINE_SHEET_MAX_WIDTH = 200_000;
const MAX_RASTER_TILE_PX = 4096;
const MIN_SCENE_HEIGHT_PX = 64;
const DEFAULT_RIBBON_RATIO = 0.24;
const LOOK_AHEAD_MARGIN_PX = 96;

function toEvenPx(value: number, min = 2): number {
  const rounded = Math.max(min, Math.round(value));
  return rounded - (rounded % 2);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * Computes deterministic, even-dimension layout rectangles for compositing
 * Chord Ribbon, Sheet Music (Ribbon / Split / Sheet), and the 2D/3D Piano Scene
 * into the target video frame.
 */
export function computeExportCompositeLayout(
  outputWidth: number,
  outputHeight: number,
  viewport?: ExportViewportConfig | null,
): ExportCompositeLayout {
  const width = toEvenPx(outputWidth);
  const height = toEvenPx(outputHeight);
  const hasChord = Boolean(viewport?.chordRibbon?.enabled);
  const staff = viewport?.staff?.enabled ? viewport.staff : null;

  if (!hasChord && !staff) {
    return {
      chordRect: null,
      staffRect: null,
      sceneRect: { x: 0, y: 0, width, height },
      needsCompositing: false,
    };
  }

  let cursorY = 0;
  let chordRect: ExportPixelRect | null = null;
  if (hasChord) {
    const liveWorkspaceH = staff?.liveWorkspaceHeightPx;
    const liveChordH = viewport?.chordRibbon?.liveHeightPx;
    const rawChordH =
      liveChordH && liveChordH > 0 && liveWorkspaceH && liveWorkspaceH > 0
        ? (liveChordH / liveWorkspaceH) * height
        : (38 / 900) * height;
    const chordH = toEvenPx(clamp(rawChordH, 30, Math.min(76, Math.floor(height * 0.12))));
    chordRect = { x: 0, y: cursorY, width, height: chordH };
    cursorY += chordH;
  }

  const remaining = Math.max(0, height - cursorY);
  let staffRect: ExportPixelRect | null = null;
  let sceneRect: ExportPixelRect | null = null;

  if (!staff) {
    sceneRect = remaining > 0 ? { x: 0, y: cursorY, width, height: remaining } : null;
  } else if (staff.layout === "sheet") {
    staffRect = remaining > 0 ? { x: 0, y: cursorY, width, height: remaining } : null;
  } else {
    let ratio: number;
    if (staff.layout === "split") {
      ratio = clamp(staff.splitRatio, 0.35, 0.8);
    } else if (
      staff.liveContentHeightPx &&
      staff.liveContentHeightPx > 0 &&
      staff.liveWorkspaceHeightPx &&
      staff.liveWorkspaceHeightPx > 0
    ) {
      const liveChordH = hasChord ? (viewport?.chordRibbon?.liveHeightPx ?? 0) : 0;
      const denom = Math.max(1, staff.liveWorkspaceHeightPx - liveChordH);
      ratio = clamp(staff.liveContentHeightPx / denom, 0.14, 0.48);
    } else {
      ratio = DEFAULT_RIBBON_RATIO;
    }

    const maxStaffH = Math.max(2, remaining - MIN_SCENE_HEIGHT_PX);
    const staffH = toEvenPx(Math.min(maxStaffH, Math.max(2, Math.round(remaining * ratio))));
    const sceneH = Math.max(0, remaining - staffH);
    staffRect = { x: 0, y: cursorY, width, height: staffH };
    sceneRect = sceneH > 0 ? { x: 0, y: cursorY + staffH, width, height: sceneH } : null;
  }

  return {
    chordRect,
    staffRect,
    sceneRect,
    needsCompositing: true,
  };
}

interface CursorAnchor {
  readonly timeSeconds: number;
  readonly xPx: number;
  readonly yPx: number;
  readonly heightPx: number;
  readonly systemIndex: number;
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

interface ProjectedNotehead {
  readonly timeSeconds: number;
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
}

interface RasterizedTile {
  readonly canvas: HTMLCanvasElement;
  /** Destination coordinates in scaled stage space (relative to score origin). */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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
    if (anchors[mid]!.timeSeconds <= timeSeconds) lo = mid;
    else hi = mid;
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

function resolveDocumentBpm(songDoc: SongDocument): number {
  const firstTempo = songDoc.tempoMap?.[0]?.microsecondsPerQuarterNote;
  if (typeof firstTempo === "number" && Number.isFinite(firstTempo) && firstTempo > 0) {
    return 60_000_000 / firstTempo;
  }
  return 120;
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

function projectMeasureToStage(
  measure: EngravedMeasureBox,
  stageRect: DOMRect,
): { x: number; y: number; width: number; height: number } | null {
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

const DARK_SVG_INLINE_STYLE = `
path[fill="none"]:not(.vf-note *):not(.vf-stavenote *):not(.vf-stem *):not(.vf-notehead *):not(.vf-flag *):not(.pm-osmd-study-mask-overlay *):not(.pm-osmd-guide-overlay *):not(.pm-osmd-interval-overlay *) {
  stroke: #9ca3af !important;
  stroke-width: 1px !important;
}
rect[width="1"]:not(.vf-note *):not(.vf-stavenote *):not(.vf-stem *):not(.vf-notehead *):not(.vf-flag *):not(.pm-osmd-heatmap-overlay *):not(.pm-osmd-grade-overlay *):not(.pm-osmd-study-mask-overlay *):not(.pm-osmd-guide-overlay *):not(.pm-osmd-interval-overlay *) {
  fill: #9ca3af !important;
  width: 1px !important;
  stroke: none !important;
  stroke-width: 0px !important;
}
rect:not([width="1"]):not(.vf-note *):not(.vf-stavenote *):not(.vf-stem *):not(.vf-notehead *):not(.vf-flag *):not(.pm-osmd-heatmap-overlay *):not(.pm-osmd-grade-overlay *):not(.pm-osmd-study-mask-overlay *):not(.pm-osmd-guide-overlay *):not(.pm-osmd-interval-overlay *) {
  fill: #9ca3af !important;
  stroke: none !important;
  stroke-width: 0px !important;
}
`;

function loadSvgImage(svgMarkup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = "sync";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to rasterize exported sheet music SVG."));
    };
    img.src = url;
  });
}

function parseSvgViewBox(
  svg: SVGSVGElement,
  fallbackW: number,
  fallbackH: number,
): { x: number; y: number; width: number; height: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && Number.isFinite(vb.width) && vb.width > 0 && Number.isFinite(vb.height) && vb.height > 0) {
    return { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
  }
  const attr = svg.getAttribute("viewBox");
  if (attr) {
    const parts = attr.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2]! > 0 && parts[3]! > 0) {
      return { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! };
    }
  }
  const wAttr = Number.parseFloat(svg.getAttribute("width") || "");
  const hAttr = Number.parseFloat(svg.getAttribute("height") || "");
  return {
    x: 0,
    y: 0,
    width: Number.isFinite(wAttr) && wAttr > 0 ? wAttr : Math.max(1, fallbackW),
    height: Number.isFinite(hAttr) && hAttr > 0 ? hAttr : Math.max(1, fallbackH),
  };
}

async function rasterizeSvgIntoTiles(
  svg: SVGSVGElement,
  stageOffsetX: number,
  stageOffsetY: number,
  cssWidth: number,
  cssHeight: number,
  scale: number,
  isDark: boolean,
): Promise<RasterizedTile[]> {
  const scaledW = Math.max(1, Math.ceil(cssWidth * scale));
  const scaledH = Math.max(1, Math.ceil(cssHeight * scale));
  const vb = parseSvgViewBox(svg, cssWidth, cssHeight);

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  if (isDark) {
    const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
    styleEl.textContent = DARK_SVG_INLINE_STYLE;
    clone.insertBefore(styleEl, clone.firstChild);
  }

  const serializer = new XMLSerializer();
  const tiles: RasterizedTile[] = [];
  const stepX = MAX_RASTER_TILE_PX;
  const stepY = MAX_RASTER_TILE_PX;

  for (let ty = 0; ty < scaledH; ty += stepY) {
    const tileH = Math.min(stepY, scaledH - ty);
    const vbY = vb.y + (ty / scaledH) * vb.height;
    const vbH = (tileH / scaledH) * vb.height;

    for (let tx = 0; tx < scaledW; tx += stepX) {
      const tileW = Math.min(stepX, scaledW - tx);
      const vbX = vb.x + (tx / scaledW) * vb.width;
      const vbW = (tileW / scaledW) * vb.width;

      clone.setAttribute("viewBox", `${vbX} ${vbY} ${vbW} ${vbH}`);
      clone.setAttribute("width", String(tileW));
      clone.setAttribute("height", String(tileH));

      const markup = serializer.serializeToString(clone);
      const img = await loadSvgImage(markup);

      const tileCanvas = document.createElement("canvas");
      tileCanvas.width = tileW;
      tileCanvas.height = tileH;
      const tileCtx = tileCanvas.getContext("2d");
      if (tileCtx) {
        tileCtx.clearRect(0, 0, tileW, tileH);
        if (isDark) {
          tileCtx.filter = "invert(90%) hue-rotate(180deg) brightness(1.2)";
        }
        tileCtx.drawImage(img, 0, 0, tileW, tileH);
        tileCtx.filter = "none";
      }

      tiles.push({
        canvas: tileCanvas,
        x: stageOffsetX * scale + tx,
        y: stageOffsetY * scale + ty,
        width: tileW,
        height: tileH,
      });
    }
  }

  return tiles;
}

/**
 * Renders the frozen engraved sheet music (Ribbon / Split / Sheet) once via
 * OpenSheetMusicDisplay into pre-rasterized vector-crisp tiles, then blits the
 * scrolled viewport, live active notehead highlights, and playhead per frame.
 */
export async function createExportStaffRenderer(options: {
  songDocument: SongDocument;
  fingeringPlan: FingeringPlan;
  originalMidiBytes: ArrayBuffer;
  staff: ExportStaffViewportConfig;
  rect: ExportPixelRect;
  hasSceneBelow: boolean;
}): Promise<ExportOverlayRenderer | null> {
  if (typeof document === "undefined" || typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    return null;
  }

  const { songDocument, fingeringPlan, originalMidiBytes, staff, rect, hasSceneBelow } = options;
  const isRibbon = staff.layout === "ribbon";
  const isDark = staff.theme === "dark";

  const pieceBpm = resolveDocumentBpm(songDocument);
  const detectedSig = extractMidiTimeSignature(originalMidiBytes);
  const effectiveSig = resolveEffectiveTimeSignature(staff.timeSignatureOverride, detectedSig);
  const qPerBar = quarterNotesPerBar(effectiveSig);
  const pieceHarmony = analyzePieceHarmony(songDocument.notes, {
    bpm: pieceBpm,
    beatsPerBar: qPerBar,
  });

  const model = buildStaffNotation(songDocument.notes, {
    bpm: pieceBpm,
    beatsPerBar: effectiveSig.beatsPerBar,
    beatType: effectiveSig.beatType,
    key: pieceHarmony.key ? { tonic: pieceHarmony.key.tonic, mode: pieceHarmony.key.mode } : null,
    quantizationMode: staff.quantization,
    tempoMap: songDocument.tempoMap,
    fingeringMode: staff.fingeringMode,
    fingeringAssignments: fingeringPlan.assignments.map((assignment) => ({
      noteId: assignment.noteId,
      hand: assignment.hand,
      finger: assignment.finger,
      isManual: assignment.fingerMode === "manual",
    })),
  });

  const tempoTimeline = TempoTimeline.fromTempoMap(model.tempoMap, model.bpm);

  const assignmentById = new Map(
    fingeringPlan.assignments.map((assignment) => [assignment.noteId, assignment]),
  );
  const sparseNotes: SparseFingeringNote[] = songDocument.notes.map((note) => {
    const assignment = assignmentById.get(note.noteId);
    return {
      noteId: note.noteId,
      pitch: note.pitch,
      startSeconds: note.startSeconds,
      endSeconds: note.endSeconds,
      hand: assignment?.hand ?? note.hand,
      finger: assignment ? assignment.finger : note.finger,
      isManual: assignment?.fingerMode === "manual",
    };
  });

  let xml = "";
  let measureSpans = model.measureSpans;
  const hasOriginalXml = Boolean(staff.sourceMusicXml && staff.sourceMusicXml.trim().length > 0);
  if (hasOriginalXml && staff.sourceMusicXml) {
    const overlay = applyFingeringOverlayToMusicXml(
      staff.sourceMusicXml,
      sparseNotes,
      tempoTimeline,
      staff.fingeringMode,
      staff.showNoteNames,
    );
    if (overlay.ok) {
      xml = overlay.xml;
      measureSpans = overlay.measureSpans;
    }
  }
  if (!xml && model.measures.length > 0) {
    xml = serializeStaffMusicXml(model, {
      showFingers: staff.fingeringMode !== "off",
      fingeringMode: staff.fingeringMode,
      showNoteNames: staff.showNoteNames,
    });
  }
  if (!xml) return null;

  const rawXml = xml.startsWith("\uFEFF") ? xml.slice(1) : xml;
  const parsedXmlDoc = new DOMParser().parseFromString(rawXml, "application/xml");
  if (!parsedXmlDoc || parsedXmlDoc.querySelector("parsererror")) return null;

  const liveLogicalWidth =
    staff.liveContentWidthPx && staff.liveContentWidthPx >= 240
      ? Math.round(staff.liveContentWidthPx)
      : rect.width;

  const effectiveZoom =
    typeof staff.zoom === "number" && Number.isFinite(staff.zoom)
      ? clamp(staff.zoom, 0.5, 1.8)
      : isRibbon
        ? 0.68
        : liveLogicalWidth >= 1200
          ? 0.92
          : liveLogicalWidth >= 900
            ? 0.84
            : 0.74;

  const harmonyLabels = staff.showHarmony
    ? analyzeScoreHarmony(songDocument.notes, scoreHarmonyWindows(measureSpans, tempoTimeline))
    : [];
  const showHarmony = harmonyLabels.length > 0;

  const stageHost = document.createElement("div");
  stageHost.style.position = "fixed";
  stageHost.style.left = "-100000px";
  stageHost.style.top = "0";
  stageHost.style.pointerEvents = "none";
  stageHost.style.visibility = "hidden";
  stageHost.style.zIndex = "-1";
  stageHost.style.boxSizing = "border-box";
  if (isRibbon) {
    stageHost.style.display = "inline-flex";
    stageHost.style.alignItems = "center";
    stageHost.style.padding = "0 16px";
    stageHost.style.width = "max-content";
  } else {
    stageHost.style.width = `${liveLogicalWidth}px`;
    stageHost.style.padding = "6px 14px 28px";
  }

  const osmdContainer = document.createElement("div");
  if (isRibbon) {
    osmdContainer.style.display = "flex";
    osmdContainer.style.alignItems = "center";
    osmdContainer.style.minWidth = "max-content";
  } else {
    osmdContainer.style.width = "100%";
  }
  stageHost.appendChild(osmdContainer);
  document.body.appendChild(stageHost);

  const tiles: RasterizedTile[] = [];
  const anchors: CursorAnchor[] = [];
  const systemBounds = new Map<number, SystemBounds>();
  const projectedNoteheads: ProjectedNotehead[] = [];

  let scale = 1;
  let contentOffsetY = 0;
  let totalStageWidth = liveLogicalWidth;
  let totalStageHeight = rect.height;

  try {
    const { OpenSheetMusicDisplay } = await import("opensheetmusicdisplay");
    const osmd = new OpenSheetMusicDisplay(osmdContainer, {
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
      drawFingerings: staff.fingeringMode !== "off" || staff.showNoteNames,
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

    if (!isDark) {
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

    await osmd.load(parsedXmlDoc);
    osmd.Zoom = effectiveZoom;
    osmd.render();

    const svgs = Array.from(osmdContainer.querySelectorAll("svg")).filter((svg) => {
      if (svg.childElementCount === 0) {
        svg.remove();
        return false;
      }
      return true;
    });

    if (svgs.length === 0) return null;

    if (!isDark) {
      colorizePaperClefs(osmdContainer);
    }

    const { measures } = locateOsmdMeasures(osmd, osmdContainer, measureSpans);
    const { noteheads } = locateOsmdNoteheads(osmd, osmdContainer, tempoTimeline, measures);

    if (showHarmony) {
      renderStaffHarmony(osmdContainer, measures, harmonyLabels);
    }
    if (staff.showGuideNotes) {
      renderGuideNotesOverlay(osmdContainer, noteheads, true);
    }
    if (staff.showIntervalArcs) {
      renderIntervalArcsOverlay(osmdContainer, noteheads, true);
    }

    const stageRect = stageHost.getBoundingClientRect();
    const hostRect = osmdContainer.getBoundingClientRect();
    const hostOffsetX = hostRect.left - stageRect.left;
    const hostOffsetY = hostRect.top - stageRect.top;

    // Project measures and system bounds into stage CSS pixels
    const projectedByIndex = new Map<
      number,
      { x: number; y: number; width: number; height: number }
    >();
    for (const m of measures) {
      const box = projectMeasureToStage(m, stageRect);
      if (!box) continue;
      projectedByIndex.set(m.index, box);
      const existing = systemBounds.get(m.systemIndex);
      const boxBottom = box.y + box.height;
      const boxRight = box.x + box.width;
      if (!existing) {
        systemBounds.set(m.systemIndex, {
          top: box.y,
          bottom: boxBottom,
          rightX: boxRight,
        });
      } else {
        systemBounds.set(m.systemIndex, {
          top: Math.min(existing.top, box.y),
          bottom: Math.max(existing.bottom, boxBottom),
          rightX: Math.max(existing.rightX, boxRight),
        });
      }
    }

    // Project noteheads into stage CSS pixels for live per-frame highlighting
    const ctmCache = new Map<SVGSVGElement, DOMMatrix | null>();
    for (const nh of noteheads) {
      let ctm = ctmCache.get(nh.svg);
      if (ctm === undefined) {
        ctm = nh.svg.getScreenCTM?.() ?? null;
        ctmCache.set(nh.svg, ctm);
      }
      if (!ctm) continue;
      const cx = ctm.a * nh.cx + ctm.c * nh.cy + ctm.e - stageRect.left;
      const cy = ctm.b * nh.cx + ctm.d * nh.cy + ctm.f - stageRect.top;
      const rx = Math.max(2.5, Math.abs(ctm.a * nh.rx));
      const ry = Math.max(2.5, Math.abs(ctm.d * nh.ry));
      if ([cx, cy, rx, ry].every(Number.isFinite)) {
        projectedNoteheads.push({ timeSeconds: nh.timeSeconds, cx, cy, rx, ry });
      }
    }

    // Walk OSMD cursor to build TempoTimeline-accurate playhead anchors
    const cursor = osmd.cursor;
    if (cursor) {
      cursor.show();
      cursor.reset();
      let safety = 0;
      while (!cursor.Iterator.EndReached && safety < 25_000) {
        safety += 1;
        const realVal = cursor.Iterator.CurrentSourceTimestamp?.RealValue ?? 0;
        const timeSec = tempoTimeline.quartersToSeconds(Math.max(0, realVal * 4));
        const leftPx = Number.parseFloat(cursor.cursorElement?.style?.left || "0");
        const topPx = Number.parseFloat(cursor.cursorElement?.style?.top || "0");
        const rawHeightPx = Number.parseFloat(
          cursor.cursorElement?.style?.height || String(cursor.cursorElement?.height || 0),
        );
        if (
          Number.isFinite(leftPx) &&
          (anchors.length === 0 || timeSec > anchors[anchors.length - 1]!.timeSeconds + 1e-4)
        ) {
          const matchedMeasure =
            measures.find(
              (m) => timeSec >= m.startSeconds - 1e-4 && timeSec < m.endSeconds - 1e-4,
            ) ??
            measures.find(
              (m) => timeSec >= m.startSeconds - 1e-4 && timeSec <= m.endSeconds + 1e-4,
            ) ??
            measures[measures.length - 1] ??
            null;
          const projected = matchedMeasure ? projectedByIndex.get(matchedMeasure.index) : undefined;
          anchors.push({
            timeSeconds: timeSec,
            xPx: hostOffsetX + leftPx,
            yPx: projected ? projected.y : hostOffsetY + (Number.isFinite(topPx) ? topPx : 0),
            heightPx: projected
              ? projected.height
              : Number.isFinite(rawHeightPx) && rawHeightPx > 16
                ? rawHeightPx
                : 110,
            systemIndex: matchedMeasure?.systemIndex ?? 0,
          });
        }
        cursor.next();
      }
      cursor.hide();
    }

    const lastMeasure = measures[measures.length - 1] ?? null;
    const lastProjected = lastMeasure ? projectedByIndex.get(lastMeasure.index) : undefined;
    const lastSpan = measureSpans[measureSpans.length - 1];
    const totalDurationSeconds = Math.max(
      model.durationSeconds,
      songDocument.durationSeconds,
      lastSpan?.endSeconds ?? 0,
    );
    const firstSvgWidth = svgs[0]!.getBoundingClientRect().width;
    if (
      (lastProjected || firstSvgWidth > 0) &&
      (anchors.length === 0 || totalDurationSeconds > anchors[anchors.length - 1]!.timeSeconds + 0.01)
    ) {
      const prevAnchor = anchors[anchors.length - 1];
      const endX = lastProjected
        ? lastProjected.x + lastProjected.width
        : Math.max(
            prevAnchor ? prevAnchor.xPx + 24 : hostOffsetX + 48,
            hostOffsetX + firstSvgWidth - 20,
          );
      anchors.push({
        timeSeconds: totalDurationSeconds,
        xPx: endX,
        yPx: lastProjected?.y ?? prevAnchor?.yPx ?? hostOffsetY,
        heightPx: lastProjected?.height ?? prevAnchor?.heightPx ?? 110,
        systemIndex: lastMeasure?.systemIndex ?? prevAnchor?.systemIndex ?? 0,
      });
    }

    // Measure SVG bounds relative to stageHost
    let maxRight = 0;
    let maxBottom = 0;
    const svgMetrics = svgs.map((svg) => {
      const r = svg.getBoundingClientRect();
      const offsetX = r.left - stageRect.left;
      const offsetY = r.top - stageRect.top;
      const cssW = Math.max(1, r.width);
      const cssH = Math.max(1, r.height);
      maxRight = Math.max(maxRight, offsetX + cssW);
      maxBottom = Math.max(maxBottom, offsetY + cssH);
      return { svg, offsetX, offsetY, cssW, cssH };
    });

    if (isRibbon) {
      const widthScale = rect.width / Math.max(240, liveLogicalWidth);
      const heightFitScale = (rect.height - 8) / Math.max(1, maxBottom);
      const liveHeightScale =
        staff.liveContentHeightPx && staff.liveContentHeightPx > 0
          ? rect.height / staff.liveContentHeightPx
          : widthScale;
      scale = clamp(Math.min(Math.max(widthScale, liveHeightScale * 0.95), heightFitScale), 0.35, 4);
      contentOffsetY = Math.max(0, (rect.height - maxBottom * scale) * 0.5);
      totalStageWidth = (maxRight + 16) * scale;
      totalStageHeight = rect.height;
    } else {
      scale = clamp(rect.width / Math.max(240, liveLogicalWidth), 0.35, 4);
      contentOffsetY = 0;
      totalStageWidth = rect.width;
      totalStageHeight = (maxBottom + 28) * scale;
    }

    for (const item of svgMetrics) {
      const itemTiles = await rasterizeSvgIntoTiles(
        item.svg,
        item.offsetX,
        item.offsetY,
        item.cssW,
        item.cssH,
        scale,
        isDark,
      );
      tiles.push(...itemTiles);
    }

    osmd.clear();
  } finally {
    stageHost.remove();
  }

  let currentScrollY = 0;

  return {
    renderAt(ctx: CanvasRenderingContext2D, songTime: number) {
      const liveTime = Math.max(0, songTime);
      const pose = interpolatePlayhead(anchors, liveTime, systemBounds);
      const playheadX = pose.xPx * scale;
      const playheadY = pose.yPx * scale;
      const playheadH = Math.max(24 * scale, pose.heightPx * scale);

      let scrollX = 0;
      let scrollY = 0;
      if (isRibbon) {
        const maxScrollX = Math.max(0, totalStageWidth - rect.width);
        scrollX = clamp(playheadX - rect.width * 0.35, 0, maxScrollX);
      } else {
        const maxScrollY = Math.max(0, totalStageHeight - rect.height);
        const visibleTop = currentScrollY;
        const visibleBottom = visibleTop + rect.height;
        const nextSys = systemBounds.get(pose.systemIndex + 1);
        const currentBottom = playheadY + playheadH;
        const lookAheadBottom = nextSys
          ? nextSys.bottom * scale
          : currentBottom + LOOK_AHEAD_MARGIN_PX * scale;

        const needsScrollUp = playheadY < visibleTop + 16 * scale;
        const needsScrollDown =
          lookAheadBottom > visibleBottom - 12 * scale &&
          playheadY > visibleTop + 48 * scale;

        if (needsScrollUp || needsScrollDown) {
          currentScrollY = clamp(Math.round(playheadY - 28 * scale), 0, maxScrollY);
        } else {
          currentScrollY = clamp(currentScrollY, 0, maxScrollY);
        }
        scrollY = currentScrollY;
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width, rect.height);
      ctx.clip();

      // 1. Background
      ctx.fillStyle = isDark ? "#0b0f17" : "#faf8f3";
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

      // 2. Visible pre-rasterized score tiles
      for (const tile of tiles) {
        const drawX = rect.x + tile.x - scrollX;
        const drawY = rect.y + contentOffsetY + tile.y - scrollY;
        if (
          drawX + tile.width < rect.x ||
          drawX > rect.x + rect.width ||
          drawY + tile.height < rect.y ||
          drawY > rect.y + rect.height
        ) {
          continue;
        }
        ctx.drawImage(tile.canvas, drawX, drawY);
      }

      // 3. Live active notehead highlight rings
      if (projectedNoteheads.length > 0 && songTime >= -0.07) {
        for (const nh of projectedNoteheads) {
          if (Math.abs(nh.timeSeconds - liveTime) > 0.07) continue;
          const drawCx = rect.x + nh.cx * scale - scrollX;
          const drawCy = rect.y + contentOffsetY + nh.cy * scale - scrollY;
          if (
            drawCx < rect.x - 24 ||
            drawCx > rect.x + rect.width + 24 ||
            drawCy < rect.y - 24 ||
            drawCy > rect.y + rect.height + 24
          ) {
            continue;
          }
          const rx = (nh.rx + 3.5) * scale;
          const ry = (nh.ry + 3.5) * scale;
          ctx.beginPath();
          ctx.ellipse(drawCx, drawCy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = isDark ? "rgba(251, 191, 36, 0.30)" : "rgba(245, 158, 11, 0.26)";
          ctx.fill();
          ctx.lineWidth = Math.max(1.5, 2.2 * scale);
          ctx.strokeStyle = isDark ? "#fde68a" : "#b45309";
          ctx.stroke();
        }
      }

      // 4. Playhead line
      if (anchors.length > 0) {
        const barW = Math.max(2, Math.round(3 * scale));
        const barX = rect.x + playheadX - scrollX;
        const barY = isRibbon ? rect.y + Math.round(8 * scale) : rect.y + contentOffsetY + playheadY - scrollY;
        const barH = isRibbon ? Math.max(8, rect.height - Math.round(16 * scale)) : playheadH;

        ctx.save();
        ctx.fillStyle = isDark ? "rgba(16, 185, 129, 0.90)" : "rgba(2, 132, 199, 0.88)";
        ctx.shadowColor = isDark ? "rgba(16, 185, 129, 0.65)" : "rgba(2, 132, 199, 0.42)";
        ctx.shadowBlur = Math.max(6, 12 * scale);
        ctx.beginPath();
        const radius = barW * 0.5;
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(barX, barY, barW, barH, radius);
        } else {
          ctx.rect(barX, barY, barW, barH);
        }
        ctx.fill();
        ctx.restore();
      }

      // 5. Crisp bottom separator when piano scene sits below
      if (hasSceneBelow) {
        ctx.fillStyle = isDark ? "rgba(148, 163, 184, 0.22)" : "#d6d0c4";
        ctx.fillRect(rect.x, rect.y + rect.height - 1, rect.width, 1);
      }

      ctx.restore();
    },
    destroy() {
      for (const tile of tiles) {
        tile.canvas.width = 0;
        tile.canvas.height = 0;
      }
      tiles.length = 0;
    },
  };
}

/**
 * Renders a clean, non-interactive Chord Ribbon strip at the top of the video frame
 * when the user enabled the chord timeline in their viewport.
 */
export function createExportChordRenderer(options: {
  songDocument: SongDocument;
  originalMidiBytes: ArrayBuffer;
  timeSignatureOverride?: StaffTimeSignatureOverride;
  rect: ExportPixelRect;
}): ExportOverlayRenderer | null {
  const { songDocument, originalMidiBytes, timeSignatureOverride = "auto", rect } = options;
  const bpm = resolveDocumentBpm(songDocument);
  const detectedSig = extractMidiTimeSignature(originalMidiBytes);
  const effectiveSig = resolveEffectiveTimeSignature(timeSignatureOverride, detectedSig);
  const harmony: PieceHarmonyAnalysis = analyzePieceHarmony(songDocument.notes, {
    bpm,
    beatsPerBar: quarterNotesPerBar(effectiveSig),
  });
  if (harmony.chords.length === 0) return null;

  const scale = rect.height / 38;
  const padX = Math.round(12 * scale);
  const gap = Math.round(6 * scale);
  const cellW = Math.round(86 * scale);
  const cellH = Math.max(20, rect.height - Math.round(10 * scale));
  const cellY = rect.y + Math.round((rect.height - cellH) * 0.5);
  const fontFamily = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

  return {
    renderAt(ctx: CanvasRenderingContext2D, songTime: number) {
      let activeIndex = 0;
      for (let i = harmony.chords.length - 1; i >= 0; i -= 1) {
        if (songTime >= harmony.chords[i]!.startSeconds - 0.02) {
          activeIndex = i;
          break;
        }
      }
      const activeChord = harmony.chords[activeIndex] ?? harmony.chords[0]!;

      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width, rect.height);
      ctx.clip();

      ctx.fillStyle = "#101622";
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

      let metaRightX = rect.x + padX;
      ctx.textBaseline = "middle";
      const centerY = rect.y + rect.height * 0.5;

      if (harmony.key) {
        const keyText = `Key: ${harmony.key.tonic} ${harmony.key.mode === "minor" ? "Minor" : "Major"}`;
        ctx.font = `600 ${Math.round(11.5 * scale)}px ${fontFamily}`;
        const keyW = Math.ceil(ctx.measureText(keyText).width + 16 * scale);
        ctx.fillStyle = "rgba(148, 163, 184, 0.14)";
        ctx.fillRect(metaRightX, cellY, keyW, cellH);
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText(keyText, metaRightX + 8 * scale, centerY);
        metaRightX += keyW + gap * 1.5;
      }

      if (activeChord.symbol !== "N.C.") {
        const label = activeChord.slashSymbol;
        const numeral = activeChord.numeral ? ` (${activeChord.numeral})` : "";
        ctx.font = `700 ${Math.round(13 * scale)}px ${fontFamily}`;
        const readout = `${label}${numeral}`;
        const readoutW = Math.ceil(ctx.measureText(readout).width + 18 * scale);
        ctx.fillStyle = "rgba(16, 185, 129, 0.16)";
        ctx.fillRect(metaRightX, cellY, readoutW, cellH);
        ctx.fillStyle = "#73d4bc";
        ctx.fillText(readout, metaRightX + 9 * scale, centerY);
        metaRightX += readoutW + gap * 2;
      }

      const trackX = metaRightX;
      const trackW = Math.max(0, rect.x + rect.width - padX - trackX);
      if (trackW > 40) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(trackX, rect.y, trackW, rect.height);
        ctx.clip();

        const step = cellW + gap;
        const totalTrackW = harmony.chords.length * step;
        const activeCenter = activeIndex * step;
        const maxScroll = Math.max(0, totalTrackW - trackW);
        const scrollX = clamp(activeCenter - trackW * 0.25, 0, maxScroll);

        for (let i = 0; i < harmony.chords.length; i += 1) {
          const chord = harmony.chords[i]!;
          const cx = trackX + i * step - scrollX;
          if (cx + cellW < trackX || cx > trackX + trackW) continue;
          const isActive = i === activeIndex;
          ctx.fillStyle = isActive ? "rgba(115, 212, 188, 0.22)" : "rgba(30, 41, 59, 0.65)";
          ctx.fillRect(cx, cellY, cellW, cellH);
          ctx.strokeStyle = isActive ? "rgba(115, 212, 188, 0.72)" : "rgba(148, 163, 184, 0.20)";
          ctx.lineWidth = 1;
          ctx.strokeRect(cx + 0.5, cellY + 0.5, cellW - 1, cellH - 1);

          ctx.font = `500 ${Math.round(9.5 * scale)}px ${fontFamily}`;
          ctx.fillStyle = isActive ? "#a7f3d0" : "#94a3b8";
          ctx.fillText(`m.${chord.bar}`, cx + 6 * scale, centerY);

          ctx.font = `700 ${Math.round(11.5 * scale)}px ${fontFamily}`;
          ctx.fillStyle = isActive ? "#ecfdf5" : "#e2e8f0";
          ctx.fillText(chord.slashSymbol, cx + 32 * scale, centerY);
        }

        ctx.restore();
      }

      ctx.fillStyle = "rgba(148, 163, 184, 0.22)";
      ctx.fillRect(rect.x, rect.y + rect.height - 1, rect.width, 1);
      ctx.restore();
    },
    destroy() {
      // No GPU/canvas resources to free.
    },
  };
}
