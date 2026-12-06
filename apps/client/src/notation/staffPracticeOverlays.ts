import type { BoundEngravedNotehead } from "./noteheadBindings";
import type { EngravedMeasureBox } from "./osmdGeometry";

export type StaffNoteGrade = "exact" | "early" | "late" | "missed" | "wrong";

export interface StaffGradedNoteOverlayInput {
  readonly noteId: string;
  readonly pitch: number;
  readonly expectedTimeSeconds: number;
  readonly offsetMs: number | null;
  readonly grade: StaffNoteGrade;
}

export interface StaffMeasureHeatmapOverlayInput {
  readonly measureNumber: number;
  readonly accuracyPercent: number;
  readonly status: "good" | "warn" | "weak" | "unplayed";
  readonly totalNotes: number;
  readonly wrongCount: number;
}

export const GRADE_OVERLAY_CLASS = "pm-osmd-grade-overlay";
export const HEATMAP_OVERLAY_CLASS = "pm-osmd-heatmap-overlay";

const SVG_NS = "http://www.w3.org/2000/svg";
const FALLBACK_TIME_TOLERANCE_SECONDS = 0.08;

function removeOverlayByClass(mount: HTMLElement, className: string): void {
  mount.querySelectorAll(`.${className}`).forEach((el) => el.remove());
}

function isSvgMounted(mount: HTMLElement, svg: SVGSVGElement): boolean {
  return typeof mount.contains !== "function" || mount.contains(svg);
}

function createSvgElement(svg: SVGSVGElement, tagName: string): SVGElement {
  const doc =
    svg.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) {
    throw new Error("No document available to create SVG overlay elements.");
  }
  return doc.createElementNS(SVG_NS, tagName);
}

function getOrCreateOverlayLayer(
  layers: Map<SVGSVGElement, SVGElement>,
  svg: SVGSVGElement,
  className: string,
): SVGElement {
  let group = layers.get(svg);
  if (!group) {
    group = createSvgElement(svg, "g");
    group.setAttribute("class", className);
    group.setAttribute("pointer-events", "none");
    group.setAttribute("aria-hidden", "true");
    svg.appendChild(group);
    layers.set(svg, group);
  }
  return group;
}

function normalizeGradedNotes(
  gradedNotes:
    | ReadonlyMap<string, StaffGradedNoteOverlayInput>
    | readonly StaffGradedNoteOverlayInput[]
    | null,
): readonly StaffGradedNoteOverlayInput[] {
  if (!gradedNotes) return [];
  if (Array.isArray(gradedNotes)) return gradedNotes;
  return Array.from(
    (gradedNotes as ReadonlyMap<string, StaffGradedNoteOverlayInput>).values(),
  );
}

/**
 * Renders per-notehead practice grading marks inside `<g class="pm-osmd-grade-overlay">`
 * appended to each OSMD SVG. Uses paper-space colors so `.osmdDark`'s CSS filter
 * (`invert(90%) hue-rotate(180deg) brightness(1.2)`) inverts them cleanly without
 * double inversion.
 *
 * A grade needs a proven note ID. A nearby head of the same pitch can belong
 * to another voice or attack.
 */
export function renderGradedNotesOverlay(
  mount: HTMLElement,
  noteheads: readonly BoundEngravedNotehead[],
  gradedNotes:
    | ReadonlyMap<string, StaffGradedNoteOverlayInput>
    | readonly StaffGradedNoteOverlayInput[]
    | null,
): void {
  removeOverlayByClass(mount, GRADE_OVERLAY_CLASS);

  const rawEntries = normalizeGradedNotes(gradedNotes);
  if (rawEntries.length === 0 || noteheads.length === 0) {
    return;
  }

  const gradable = rawEntries.filter((entry) => entry.grade !== "wrong");
  if (gradable.length === 0) {
    return;
  }

  const eligibleNoteheads = noteheads.filter(
    (nh) => !nh.interactiveAmbiguous && isSvgMounted(mount, nh.svg),
  );
  if (eligibleNoteheads.length === 0) {
    return;
  }

  const byNoteId = new Map<string, BoundEngravedNotehead[]>();
  for (const nh of eligibleNoteheads) {
    if (!nh.noteId) continue;
    const list = byNoteId.get(nh.noteId) ?? [];
    list.push(nh);
    byNoteId.set(nh.noteId, list);
  }

  const usedNoteheads = new Set<BoundEngravedNotehead>();
  const matched: Array<{
    readonly graded: StaffGradedNoteOverlayInput;
    readonly notehead: BoundEngravedNotehead;
  }> = [];
  for (const graded of gradable) {
    const idCandidates = graded.noteId ? byNoteId.get(graded.noteId) : undefined;
    if (idCandidates && idCandidates.length > 0) {
      const available = idCandidates.filter((nh) => nh.midi === graded.pitch && !usedNoteheads.has(nh));
      if (available.length === 1) {
        const chosen = available[0]!;
        usedNoteheads.add(chosen);
        matched.push({ graded, notehead: chosen });
      } else if (available.length > 1) {
        // E.g. tied continuation heads sharing the same noteId: bind only if a single head matches onset time.
        const onsetMatches = available.filter(
          (nh) =>
            Math.abs(nh.timeSeconds - graded.expectedTimeSeconds) <=
            FALLBACK_TIME_TOLERANCE_SECONDS,
        );
        if (onsetMatches.length === 1) {
          const chosen = onsetMatches[0]!;
          usedNoteheads.add(chosen);
          matched.push({ graded, notehead: chosen });
        }
      }
    }
  }

  if (matched.length === 0) {
    return;
  }

  const layers = new Map<SVGSVGElement, SVGElement>();

  for (const { graded, notehead } of matched) {
    const group = getOrCreateOverlayLayer(
      layers,
      notehead.svg,
      GRADE_OVERLAY_CLASS,
    );

    const ellipse = createSvgElement(notehead.svg, "ellipse");
    ellipse.setAttribute("cx", String(notehead.cx));
    ellipse.setAttribute("cy", String(notehead.cy));
    ellipse.setAttribute("rx", String(notehead.rx + 2.5));
    ellipse.setAttribute("ry", String(notehead.ry + 2.5));
    ellipse.setAttribute("data-grade", graded.grade);
    ellipse.setAttribute("data-note-id", graded.noteId);
    if (graded.offsetMs !== null && Number.isFinite(graded.offsetMs)) {
      ellipse.setAttribute("data-offset-ms", String(Math.round(graded.offsetMs)));
    }

    if (graded.grade === "exact") {
      ellipse.setAttribute("fill", "#16a34a");
      ellipse.setAttribute("fill-opacity", "0.28");
      ellipse.setAttribute("stroke", "#15803d");
      ellipse.setAttribute("stroke-width", "1.6");
      group.appendChild(ellipse);
    } else if (graded.grade === "early" || graded.grade === "late") {
      ellipse.setAttribute("fill", "#d97706");
      ellipse.setAttribute("fill-opacity", "0.26");
      ellipse.setAttribute("stroke", "#b45309");
      ellipse.setAttribute("stroke-width", "1.6");
      group.appendChild(ellipse);

      const arrow = createSvgElement(notehead.svg, "text");
      arrow.setAttribute("x", String(notehead.cx));
      arrow.setAttribute("y", String(notehead.cy - notehead.ry - 4));
      arrow.setAttribute("font-size", "9");
      arrow.setAttribute("font-weight", "700");
      arrow.setAttribute("fill", "#b45309");
      arrow.setAttribute("text-anchor", "middle");
      arrow.setAttribute("data-grade-arrow", graded.grade);
      arrow.textContent = graded.grade === "early" ? "←" : "→";
      group.appendChild(arrow);
    } else if (graded.grade === "missed") {
      ellipse.setAttribute("fill", "#dc2626");
      ellipse.setAttribute("fill-opacity", "0.14");
      ellipse.setAttribute("stroke", "#dc2626");
      ellipse.setAttribute("stroke-width", "1.8");
      ellipse.setAttribute("stroke-dasharray", "3 2");
      group.appendChild(ellipse);
    }
  }
}

const HEATMAP_STYLE_BY_STATUS: Readonly<
  Record<
    Exclude<StaffMeasureHeatmapOverlayInput["status"], "unplayed">,
    { readonly fill: string; readonly fillOpacity: string }
  >
> = {
  good: { fill: "#16a34a", fillOpacity: "0.85" },
  warn: { fill: "#d97706", fillOpacity: "0.88" },
  weak: { fill: "#dc2626", fillOpacity: "0.90" },
};

/**
 * Renders per-measure accuracy heatmap bars along the top of each engraved measure
 * inside `<g class="pm-osmd-heatmap-overlay">` using paper-space colors.
 */
export function renderMeasureHeatmapOverlay(
  mount: HTMLElement,
  measures: readonly EngravedMeasureBox[],
  stats: readonly StaffMeasureHeatmapOverlayInput[] | null,
): void {
  removeOverlayByClass(mount, HEATMAP_OVERLAY_CLASS);

  if (!stats || stats.length === 0 || measures.length === 0) {
    return;
  }

  const statsByMeasure = new Map<number, StaffMeasureHeatmapOverlayInput>();
  for (const stat of stats) {
    statsByMeasure.set(stat.measureNumber, stat);
  }

  const layers = new Map<SVGSVGElement, SVGElement>();

  for (const measure of measures) {
    if (!isSvgMounted(mount, measure.svg)) continue;
    const stat = statsByMeasure.get(measure.measureNumber);
    if (!stat || stat.status === "unplayed") continue;

    const palette = HEATMAP_STYLE_BY_STATUS[stat.status];
    const group = getOrCreateOverlayLayer(
      layers,
      measure.svg,
      HEATMAP_OVERLAY_CLASS,
    );

    const bar = createSvgElement(measure.svg, "rect");
    bar.setAttribute("x", String(measure.x + 1));
    bar.setAttribute("y", String(Math.max(1, measure.y - 2)));
    bar.setAttribute("width", String(Math.max(4, measure.width - 2)));
    bar.setAttribute("height", "4");
    bar.setAttribute("rx", "2");
    bar.setAttribute("fill", palette.fill);
    bar.setAttribute("fill-opacity", palette.fillOpacity);
    bar.setAttribute("data-heatmap-measure", String(measure.measureNumber));
    bar.setAttribute("data-heatmap-status", stat.status);
    bar.setAttribute(
      "data-heatmap-accuracy",
      String(Math.round(stat.accuracyPercent)),
    );
    group.appendChild(bar);
  }
}
