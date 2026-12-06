import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { spellMidiPitch } from "./staffNotationBuilder";
import type { TempoTimeline } from "./tempoTimeline";

export interface EngravedMeasureBox {
  readonly index: number;
  readonly measureNumber: number;
  readonly systemIndex: number;
  readonly svg: SVGSVGElement;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly trebleTopY: number;
  readonly trebleBottomY: number;
  readonly bassTopY: number | null;
  readonly bassBottomY: number | null;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

export interface EngravedNoteheadAnchor {
  readonly id: string;
  readonly timeSeconds: number;
  readonly quarterPos: number;
  readonly midi: number;
  readonly staff: "treble" | "bass";
  readonly measureNumber: number;
  readonly svg: SVGSVGElement;
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  /** The rendered VexFlow notehead SVG element, used only for hit hooks. */
  readonly headElement?: Element;
  /** True when multiple OSMD source notes claim the same rendered head. */
  readonly interactiveAmbiguous?: boolean;
}

export interface GhostNotePlacement {
  readonly svg: SVGSVGElement;
  readonly x: number;
  readonly y: number;
  readonly staff: "treble" | "bass";
  readonly ledgerLinesY: number[];
  readonly accidental: "sharp" | "flat" | null;
  readonly label: string;
}

export interface OsmdMeasureSpanInput {
  readonly number: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

export interface OsmdAbLoopOverlayConfig {
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly enabled: boolean;
}

export interface OsmdLiveNoteOverlayOptions {
  readonly active: readonly EngravedNoteheadAnchor[];
  readonly completed: readonly EngravedNoteheadAnchor[];
  readonly ghost: GhostNotePlacement | null;
  readonly theme: "paper" | "dark";
}

type VexStaveLike = {
  getX(): number;
  getWidth(): number;
  getYForLine(line: number): number;
};

type VexMeasureLike = {
  getVFStave?: () => VexStaveLike | undefined;
};

type StaffLineLike = {
  readonly Measures?: readonly VexMeasureLike[];
};

type MusicSystemLike = {
  readonly StaffLines?: readonly StaffLineLike[];
};

type MusicPageLike = {
  readonly MusicSystems?: readonly MusicSystemLike[];
};

type GraphicSheetLike = {
  readonly MusicPages?: readonly MusicPageLike[];
};

type GraphicalNoteLike = {
  readonly sourceNote?: {
    readonly halfTone?: number;
    isRest?: () => boolean;
    readonly ParentStaff?: {
      readonly idInMusicSheet?: number;
    };
  };
  getSVGGElement?: () => SVGElement | undefined;
};

type CursorIteratorLike = {
  readonly EndReached: boolean;
  readonly CurrentSourceTimestamp?: { readonly RealValue: number };
  readonly currentTimeStamp?: { readonly RealValue: number };
  readonly CurrentMeasureIndex?: number;
};

type CursorLike = {
  readonly Iterator?: CursorIteratorLike;
  reset(): void;
  next(): void;
  hide(): void;
  GNotesUnderCursor?: () => readonly GraphicalNoteLike[];
};

type OsmdInternalLike = {
  readonly GraphicSheet?: GraphicSheetLike;
  readonly cursor?: CursorLike;
};

const SVG_NS = "http://www.w3.org/2000/svg";
const NOTEHEAD_SELECTOR = ".vf-notehead";
const AB_OVERLAY_CLASS = "pm-osmd-ab-overlay";
const LIVE_OVERLAY_CLASS = "pm-osmd-live-overlay";
const MAX_CURSOR_STEPS = 25_000;
const VERTICAL_MEASURE_PAD = 12;

function isSvgRootElement(value: unknown): value is SVGSVGElement {
  if (!value || typeof value !== "object") return false;
  if (typeof SVGSVGElement !== "undefined") {
    return value instanceof SVGSVGElement;
  }
  const tagName = (value as { tagName?: unknown }).tagName;
  return typeof tagName === "string" && tagName.toLowerCase() === "svg";
}

function createSvgElement(
  svg: SVGSVGElement,
  tagName: string,
): SVGElement {
  const doc = svg.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) {
    throw new Error("No document available to create SVG overlay elements.");
  }
  return doc.createElementNS(SVG_NS, tagName);
}

/**
 * Extracts exact engraved measure bounding boxes and treble/bass staff-line Y coordinates
 * from OSMD's `GraphicSheet` (`MusicPages -> MusicSystems -> StaffLines -> Measures`).
 * Supports both single horizontal staffline and multi-system page layouts.
 *
 * Fail-closed: returns `{ measures: [], reason }` if geometry is invalid or the
 * engraved measure count does not match `measureSpans.length`.
 */
export function locateOsmdMeasures(
  osmd: OpenSheetMusicDisplay,
  mount: HTMLElement,
  measureSpans: readonly OsmdMeasureSpanInput[],
): { measures: EngravedMeasureBox[]; reason: string | null } {
  const fail = (reason: string) => ({ measures: [] as EngravedMeasureBox[], reason });

  if (measureSpans.length === 0) {
    return fail("no-measure-spans");
  }

  const internal = osmd as unknown as OsmdInternalLike;
  const pages = internal.GraphicSheet?.MusicPages;
  if (!pages || pages.length === 0) {
    return fail("osmd-graphic-sheet-unavailable");
  }

  const svgPages = Array.from(mount.querySelectorAll("svg"));
  const found: EngravedMeasureBox[] = [];
  let systemIndex = 0;

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const page = pages[pageIdx]!;
    const svg = svgPages[pageIdx];
    if (!isSvgRootElement(svg)) {
      return fail("missing-svg-for-page");
    }

    const systems = page.MusicSystems ?? [];
    for (const system of systems) {
      const lines = system.StaffLines ?? [];
      if (lines.length === 0 || !lines[0]?.Measures || lines[0].Measures.length === 0) {
        return fail("empty-music-system");
      }

      const columnCount = lines[0].Measures.length;
      if (lines.some((line) => (line.Measures?.length ?? 0) !== columnCount)) {
        return fail("mismatched-staff-measure-columns");
      }

      for (let col = 0; col < columnCount; col += 1) {
        if (found.length >= measureSpans.length) {
          return fail("osmd-measure-count-exceeds-spans");
        }

        const staveBoxes: { x: number; width: number; top: number; bottom: number }[] = [];
        for (const line of lines) {
          const stave = line.Measures?.[col]?.getVFStave?.();
          if (!stave) {
            return fail("missing-vexflow-stave");
          }
          const x = stave.getX();
          const width = stave.getWidth();
          const y0 = stave.getYForLine(0);
          const y4 = stave.getYForLine(4);
          if (![x, width, y0, y4].every(Number.isFinite) || width < 2) {
            return fail("invalid-stave-geometry");
          }
          staveBoxes.push({
            x,
            width,
            top: Math.min(y0, y4),
            bottom: Math.max(y0, y4),
          });
        }

        const treble = staveBoxes[0]!;
        const bass = staveBoxes.length >= 2 ? staveBoxes[1]! : null;

        const left = Math.min(...staveBoxes.map((b) => b.x));
        const right = Math.max(...staveBoxes.map((b) => b.x + b.width));
        const top = Math.min(...staveBoxes.map((b) => b.top)) - VERTICAL_MEASURE_PAD;
        const bottom = Math.max(...staveBoxes.map((b) => b.bottom)) + VERTICAL_MEASURE_PAD;
        const width = right - left;
        const height = bottom - top;

        if (![left, top, width, height].every(Number.isFinite) || width < 2 || height < 2) {
          return fail("invalid-measure-box");
        }

        const span = measureSpans[found.length]!;
        found.push({
          index: found.length,
          measureNumber: span.number,
          systemIndex,
          svg,
          x: left,
          y: top,
          width,
          height,
          trebleTopY: treble.top,
          trebleBottomY: treble.bottom,
          bassTopY: bass ? bass.top : null,
          bassBottomY: bass ? bass.bottom : null,
          startSeconds: span.startSeconds,
          endSeconds: span.endSeconds,
        });
      }

      systemIndex += 1;
    }
  }

  if (found.length !== measureSpans.length) {
    return fail("osmd-measure-count-mismatch");
  }

  return { measures: found, reason: null };
}

interface MatrixLike {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
  inverse(): MatrixLike;
}

function mapScreenPointToSvg(
  svg: SVGSVGElement,
  inv: MatrixLike,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  if (typeof svg.createSVGPoint === "function") {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const mapped = pt.matrixTransform(inv as unknown as DOMMatrix);
    return { x: mapped.x, y: mapped.y };
  }
  return {
    x: inv.a * clientX + inv.c * clientY + inv.e,
    y: inv.b * clientX + inv.d * clientY + inv.f,
  };
}

function extractNoteheadCenter(headEl: Element): {
  svg: SVGSVGElement;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
} | null {
  const svg = typeof headEl.closest === "function" ? headEl.closest("svg") : null;
  if (!isSvgRootElement(svg)) return null;

  const rect = headEl.getBoundingClientRect();
  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.right) ||
    !Number.isFinite(rect.bottom) ||
    rect.width < 0.5 ||
    rect.height < 0.5
  ) {
    return null;
  }

  const ctm = svg.getScreenCTM?.() as unknown as MatrixLike | null | undefined;
  if (!ctm || typeof ctm.inverse !== "function") return null;

  try {
    const inv = ctm.inverse();
    const p1 = mapScreenPointToSvg(svg, inv, rect.left, rect.top);
    const p2 = mapScreenPointToSvg(svg, inv, rect.right, rect.bottom);
    const cx = (p1.x + p2.x) / 2;
    const cy = (p1.y + p2.y) / 2;
    const rx = Math.abs(p2.x - p1.x) / 2;
    const ry = Math.abs(p2.y - p1.y) / 2;
    if (![cx, cy, rx, ry].every(Number.isFinite) || rx <= 0 || ry <= 0) {
      return null;
    }
    return { svg, cx, cy, rx, ry };
  } catch {
    return null;
  }
}

function resolveMeasureNumberForNotehead(
  measures: readonly EngravedMeasureBox[],
  svg: SVGSVGElement,
  cx: number,
  cy: number,
  timeSeconds: number,
  iteratorMeasureIndex?: number,
): number {
  const byBox = measures.find(
    (m) =>
      m.svg === svg &&
      cx >= m.x - 8 &&
      cx <= m.x + m.width + 8 &&
      cy >= m.y - 24 &&
      cy <= m.y + m.height + 24,
  );
  if (byBox) return byBox.measureNumber;

  if (
    typeof iteratorMeasureIndex === "number" &&
    iteratorMeasureIndex >= 0 &&
    iteratorMeasureIndex < measures.length
  ) {
    return measures[iteratorMeasureIndex]!.measureNumber;
  }

  const byTime = measures.find(
    (m) => timeSeconds >= m.startSeconds - 1e-3 && timeSeconds <= m.endSeconds + 1e-3,
  );
  if (byTime) return byTime.measureNumber;

  return measures[0]?.measureNumber ?? 1;
}

/**
 * Walks `osmd.cursor` (capped at 25,000 steps) to map every rendered notehead
 * (`.vf-notehead`) to its SVG coordinates `(cx, cy, rx, ry)`, MIDI pitch, staff,
 * and `TempoTimeline`-derived time in seconds. Always hides the cursor in `finally`.
 */
export function locateOsmdNoteheads(
  osmd: OpenSheetMusicDisplay,
  mount: HTMLElement,
  tempoTimeline: TempoTimeline,
  measures: readonly EngravedMeasureBox[],
): { noteheads: EngravedNoteheadAnchor[]; reason: string | null } {
  const fail = (reason: string) => ({
    noteheads: [] as EngravedNoteheadAnchor[],
    reason,
  });

  const internal = osmd as unknown as OsmdInternalLike;
  const cursor = internal.cursor;
  if (!cursor?.Iterator) {
    return fail("osmd-cursor-unavailable");
  }

  const noteheads: EngravedNoteheadAnchor[] = [];
  const usedHeadElements = new Map<Element, number>();
  let steps = 0;

  try {
    cursor.reset();
    while (!cursor.Iterator.EndReached && steps < MAX_CURSOR_STEPS) {
      steps += 1;
      const ts =
        cursor.Iterator.CurrentSourceTimestamp ?? cursor.Iterator.currentTimeStamp;
      const realValue = ts?.RealValue;
      if (typeof realValue !== "number" || !Number.isFinite(realValue)) {
        return fail("invalid-cursor-timestamp");
      }

      const quarterPos = Math.max(0, realValue * 4);
      const timeSeconds = tempoTimeline.quartersToSeconds(quarterPos);
      const gNotes = cursor.GNotesUnderCursor?.() ?? [];

      for (const gNote of gNotes) {
        const sourceNote = gNote.sourceNote;
        if (!sourceNote || sourceNote.isRest?.()) continue;

        const halfTone = sourceNote.halfTone;
        if (typeof halfTone !== "number" || !Number.isFinite(halfTone)) continue;

        const midi = Math.round(halfTone + 12);
        const staffZero = sourceNote.ParentStaff?.idInMusicSheet ?? 0;
        const staff: "treble" | "bass" = staffZero === 0 ? "treble" : "bass";

        const group = gNote.getSVGGElement?.();
        if (!group) continue;
        if (typeof mount.contains === "function" && !mount.contains(group)) {
          continue;
        }

        const headEl =
          group.querySelector(NOTEHEAD_SELECTOR) ??
          (typeof group.matches === "function" && group.matches(NOTEHEAD_SELECTOR)
            ? group
            : null);
        if (!headEl) continue;

        const coords = extractNoteheadCenter(headEl);
        if (!coords) continue;

        const existingAnchorIndex = usedHeadElements.get(headEl);
        if (existingAnchorIndex !== undefined) {
          const existingAnchor = noteheads[existingAnchorIndex]!;
          // Keep W1's original single geometry anchor for live highlights, but
          // fail closed for interaction when a second source note claims it.
          noteheads[existingAnchorIndex] = {
            ...existingAnchor,
            interactiveAmbiguous: true,
          };
          continue;
        }
        const measureNumber = resolveMeasureNumberForNotehead(
          measures,
          coords.svg,
          coords.cx,
          coords.cy,
          timeSeconds,
          cursor.Iterator.CurrentMeasureIndex,
        );

        noteheads.push({
          id: `nh-${noteheads.length}-m${measureNumber}-${staff}-${midi}-${Math.round(quarterPos * 1000)}`,
          timeSeconds,
          quarterPos,
          midi,
          staff,
          measureNumber,
          svg: coords.svg,
          cx: coords.cx,
          cy: coords.cy,
          rx: coords.rx,
          ry: coords.ry,
          headElement: headEl,
        });
        usedHeadElements.set(headEl, noteheads.length - 1);
      }

      cursor.next();
    }

    if (steps >= MAX_CURSOR_STEPS && !cursor.Iterator.EndReached) {
      return fail("cursor-step-limit-exceeded");
    }
  } catch {
    return fail("osmd-cursor-traversal-failed");
  } finally {
    try {
      cursor.hide();
    } catch {
      // Cursor may not be mounted in headless/test environments.
    }
  }

  return { noteheads, reason: null };
}

/**
 * Pure math helper computing exact SVG placement, ledger lines, and accidental
 * for a live/wrong-note ghost notehead relative to an engraved measure's staff lines.
 */
export function computeGhostNotePlacement(
  pitch: number,
  preferredHand: "left" | "right" | null,
  measure: EngravedMeasureBox,
  x: number,
  fifths: number,
): GhostNotePlacement {
  const hasBass = measure.bassTopY !== null && measure.bassBottomY !== null;
  const staff: "treble" | "bass" =
    hasBass && (preferredHand === "left" || (preferredHand === null && pitch < 60))
      ? "bass"
      : "treble";

  const spelled = spellMidiPitch(pitch, fifths, staff);
  const topY = staff === "bass" && measure.bassTopY !== null ? measure.bassTopY : measure.trebleTopY;
  const bottomY =
    staff === "bass" && measure.bassBottomY !== null
      ? measure.bassBottomY
      : measure.trebleBottomY;

  const lineSpacing = (bottomY - topY) / 4;
  const halfStepY = lineSpacing / 2;
  const y = bottomY - spelled.staffStepOffset * halfStepY;

  const ledgerLinesY: number[] = [];
  if (spelled.staffStepOffset <= -2) {
    for (let step = -2; step >= spelled.staffStepOffset; step -= 2) {
      ledgerLinesY.push(bottomY - step * halfStepY);
    }
  } else if (spelled.staffStepOffset >= 10) {
    for (let step = 10; step <= spelled.staffStepOffset; step += 2) {
      ledgerLinesY.push(bottomY - step * halfStepY);
    }
  }

  const accidental: "sharp" | "flat" | null =
    spelled.alter === 1 ? "sharp" : spelled.alter === -1 ? "flat" : null;

  return {
    svg: measure.svg,
    x,
    y,
    staff,
    ledgerLinesY,
    accidental,
    label: spelled.label,
  };
}

function removeOverlayByClass(mount: HTMLElement, className: string): void {
  mount.querySelectorAll(`.${className}`).forEach((el) => el.remove());
}

/**
 * Removes all PianoMotion SVG overlay groups without touching OSMD's engraving.
 */
export function clearOsmdOverlays(mount: HTMLElement): void {
  removeOverlayByClass(mount, AB_OVERLAY_CLASS);
  removeOverlayByClass(mount, LIVE_OVERLAY_CLASS);
  removeOverlayByClass(mount, "pm-note-interaction-overlay");
  removeOverlayByClass(mount, "pm-osmd-harmony-overlay");
  removeOverlayByClass(mount, "pm-osmd-grade-overlay");
  removeOverlayByClass(mount, "pm-osmd-heatmap-overlay");
  removeOverlayByClass(mount, "pm-osmd-study-mask-overlay");
  removeOverlayByClass(mount, "pm-osmd-guide-overlay");
  removeOverlayByClass(mount, "pm-osmd-interval-overlay");
}

/**
 * Renders an A-B practice loop highlight band over engraved measures inside
 * `<g pointer-events="none" aria-hidden="true">`.
 */
export function renderAbLoopOverlay(
  mount: HTMLElement,
  measures: readonly EngravedMeasureBox[],
  loop: OsmdAbLoopOverlayConfig | null,
  theme: "paper" | "dark",
): void {
  removeOverlayByClass(mount, AB_OVERLAY_CLASS);

  if (
    !loop ||
    !loop.enabled ||
    !Number.isFinite(loop.startSeconds) ||
    !Number.isFinite(loop.endSeconds) ||
    loop.endSeconds <= loop.startSeconds
  ) {
    return;
  }

  const overlapping = measures.filter(
    (m) =>
      m.endSeconds > loop.startSeconds + 1e-4 &&
      m.startSeconds < loop.endSeconds - 1e-4,
  );
  if (overlapping.length === 0) return;

  const isPaper = theme === "paper";
  const fill = isPaper ? "#0284c7" : "#38bdf8";
  const fillOpacity = isPaper ? "0.13" : "0.20";
  const stroke = isPaper ? "#0369a1" : "#7dd3fc";
  const labelFill = isPaper ? "#075985" : "#e0f2fe";

  const layers = new Map<SVGSVGElement, SVGElement>();

  overlapping.forEach((measure, idx) => {
    let group = layers.get(measure.svg);
    if (!group) {
      group = createSvgElement(measure.svg, "g");
      group.setAttribute("class", AB_OVERLAY_CLASS);
      group.setAttribute("pointer-events", "none");
      group.setAttribute("aria-hidden", "true");
      measure.svg.appendChild(group);
      layers.set(measure.svg, group);
    }

    const dur = Math.max(1e-6, measure.endSeconds - measure.startSeconds);
    const startFrac = Math.max(
      0,
      Math.min(1, (loop.startSeconds - measure.startSeconds) / dur),
    );
    const endFrac = Math.max(
      0,
      Math.min(1, (loop.endSeconds - measure.startSeconds) / dur),
    );
    const segX = measure.x + startFrac * measure.width;
    const segW = Math.max(2, (endFrac - startFrac) * measure.width);

    const rect = createSvgElement(measure.svg, "rect");
    rect.setAttribute("data-ab-measure", String(measure.measureNumber));
    rect.setAttribute("x", String(segX));
    rect.setAttribute("y", String(measure.y));
    rect.setAttribute("width", String(segW));
    rect.setAttribute("height", String(measure.height));
    rect.setAttribute("rx", "3");
    rect.setAttribute("fill", fill);
    rect.setAttribute("fill-opacity", fillOpacity);
    rect.setAttribute("stroke", stroke);
    rect.setAttribute("stroke-opacity", "0.65");
    rect.setAttribute("stroke-width", "1.5");
    group.appendChild(rect);

    if (idx === 0) {
      const markerA = createSvgElement(measure.svg, "text");
      markerA.setAttribute("data-ab-boundary", "A");
      markerA.setAttribute("x", String(segX + 5));
      markerA.setAttribute("y", String(measure.y + 13));
      markerA.setAttribute("text-anchor", "start");
      markerA.setAttribute("font-size", "12");
      markerA.setAttribute("font-weight", "700");
      markerA.setAttribute("fill", labelFill);
      markerA.textContent = "A";
      group.appendChild(markerA);
    }

    if (idx === overlapping.length - 1) {
      const markerB = createSvgElement(measure.svg, "text");
      markerB.setAttribute("data-ab-boundary", "B");
      markerB.setAttribute("x", String(segX + segW - 5));
      markerB.setAttribute("y", String(measure.y + 13));
      markerB.setAttribute("text-anchor", "end");
      markerB.setAttribute("font-size", "12");
      markerB.setAttribute("font-weight", "700");
      markerB.setAttribute("fill", labelFill);
      markerB.textContent = "B";
      group.appendChild(markerB);
    }
  });
}

/**
 * Renders live notehead highlights (active, completed) and an optional ghost notehead
 * (with ledger lines & accidental) inside `<g pointer-events="none" aria-hidden="true">`.
 */
export function renderLiveNoteOverlay(
  mount: HTMLElement,
  options: OsmdLiveNoteOverlayOptions,
): void {
  removeOverlayByClass(mount, LIVE_OVERLAY_CLASS);

  const { active, completed, ghost, theme } = options;
  if (active.length === 0 && completed.length === 0 && !ghost) {
    return;
  }

  const isPaper = theme === "paper";
  const layers = new Map<SVGSVGElement, SVGElement>();

  const getLayer = (svg: SVGSVGElement): SVGElement => {
    let group = layers.get(svg);
    if (!group) {
      group = createSvgElement(svg, "g");
      group.setAttribute("class", LIVE_OVERLAY_CLASS);
      group.setAttribute("pointer-events", "none");
      group.setAttribute("aria-hidden", "true");
      svg.appendChild(group);
      layers.set(svg, group);
    }
    return group;
  };

  for (const anchor of completed) {
    const group = getLayer(anchor.svg);
    const halo = createSvgElement(anchor.svg, "ellipse");
    halo.setAttribute("data-live-state", "completed");
    halo.setAttribute("data-note-id", anchor.id);
    halo.setAttribute("cx", String(anchor.cx));
    halo.setAttribute("cy", String(anchor.cy));
    halo.setAttribute("rx", String(anchor.rx + 2));
    halo.setAttribute("ry", String(anchor.ry + 2));
    halo.setAttribute("fill", isPaper ? "#16a34a" : "#4ade80");
    halo.setAttribute("fill-opacity", isPaper ? "0.24" : "0.28");
    halo.setAttribute("stroke", isPaper ? "#15803d" : "#86efac");
    halo.setAttribute("stroke-width", "1.5");
    group.appendChild(halo);
  }

  for (const anchor of active) {
    const group = getLayer(anchor.svg);
    const ring = createSvgElement(anchor.svg, "ellipse");
    ring.setAttribute("data-live-state", "active");
    ring.setAttribute("data-note-id", anchor.id);
    ring.setAttribute("cx", String(anchor.cx));
    ring.setAttribute("cy", String(anchor.cy));
    ring.setAttribute("rx", String(anchor.rx + 3.5));
    ring.setAttribute("ry", String(anchor.ry + 3.5));
    ring.setAttribute("fill", isPaper ? "#f59e0b" : "#fbbf24");
    ring.setAttribute("fill-opacity", isPaper ? "0.26" : "0.32");
    ring.setAttribute("stroke", isPaper ? "#b45309" : "#fde68a");
    ring.setAttribute("stroke-width", "2.2");
    group.appendChild(ring);
  }

  if (ghost) {
    const group = getLayer(ghost.svg);
    const ghostColor = isPaper ? "#dc2626" : "#f87171";

    for (const ledgerY of ghost.ledgerLinesY) {
      const line = createSvgElement(ghost.svg, "line");
      line.setAttribute("data-ghost-ledger", "true");
      line.setAttribute("x1", String(ghost.x - 11));
      line.setAttribute("x2", String(ghost.x + 11));
      line.setAttribute("y1", String(ledgerY));
      line.setAttribute("y2", String(ledgerY));
      line.setAttribute("stroke", ghostColor);
      line.setAttribute("stroke-width", "1.4");
      line.setAttribute("stroke-opacity", "0.85");
      group.appendChild(line);
    }

    if (ghost.accidental) {
      const accText = createSvgElement(ghost.svg, "text");
      accText.setAttribute("data-ghost-accidental", ghost.accidental);
      accText.setAttribute("x", String(ghost.x - 12));
      accText.setAttribute("y", String(ghost.y + 4));
      accText.setAttribute("text-anchor", "end");
      accText.setAttribute("font-size", "14");
      accText.setAttribute("font-weight", "700");
      accText.setAttribute("fill", ghostColor);
      accText.textContent = ghost.accidental === "sharp" ? "♯" : "♭";
      group.appendChild(accText);
    }

    const head = createSvgElement(ghost.svg, "ellipse");
    head.setAttribute("data-ghost-note", ghost.label);
    head.setAttribute("cx", String(ghost.x));
    head.setAttribute("cy", String(ghost.y));
    head.setAttribute("rx", "6");
    head.setAttribute("ry", "4.3");
    head.setAttribute("transform", `rotate(-18 ${ghost.x} ${ghost.y})`);
    head.setAttribute("fill", ghostColor);
    head.setAttribute("fill-opacity", "0.78");
    head.setAttribute("stroke", isPaper ? "#991b1b" : "#fecaca");
    head.setAttribute("stroke-width", "1.2");
    group.appendChild(head);
  }
}
