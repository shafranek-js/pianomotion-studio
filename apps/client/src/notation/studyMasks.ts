import type { EngravedMeasureBox, EngravedNoteheadAnchor } from "./osmdGeometry";

export const STUDY_MASK_OVERLAY_CLASS = "pm-osmd-study-mask-overlay";
export const GUIDE_NOTES_OVERLAY_CLASS = "pm-osmd-guide-overlay";
export const INTERVAL_ARCS_OVERLAY_CLASS = "pm-osmd-interval-overlay";

export type StaffStudyMaskMode = "off" | "lookahead" | "flash_measure";

export interface StaffStudyMaskRenderInput {
  readonly measures: readonly EngravedMeasureBox[];
  readonly currentTimeSeconds: number;
  readonly maskMode: StaffStudyMaskMode;
  readonly isPlayingOrActive: boolean;
}

export const LANDMARK_PITCHES: ReadonlyMap<number, string> = new Map<number, string>([
  [48, "C3"],
  [53, "F3"],
  [60, "C4"],
  [67, "G4"],
  [72, "C5"],
]);

const SVG_NS = "http://www.w3.org/2000/svg";
const MEASURE_TIME_EPSILON = 1e-4;
const FLASH_HIDE_THRESHOLD = 0.35;

const INTERVAL_LABELS_BY_ABS_SEMITONES: Readonly<Record<number, string>> = {
  3: "3",
  4: "3",
  5: "4",
  6: "TT",
  7: "5",
  8: "6",
  9: "6",
  10: "7",
  11: "7",
  12: "8va",
  13: "9",
  14: "9",
  15: "10",
  16: "10",
  17: "11",
  18: "11+",
  19: "12",
  20: "13",
  21: "13",
  22: "14",
  23: "14",
  24: "15ma",
};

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

function findActiveMeasureIndex(
  measures: readonly EngravedMeasureBox[],
  currentTimeSeconds: number,
): number {
  const maxIndex = measures.length - 1;
  if (maxIndex <= 0 || !Number.isFinite(currentTimeSeconds)) {
    return 0;
  }

  // Prefer half-open [start, end) match so exact measure boundaries advance cleanly.
  for (let i = 0; i < measures.length; i += 1) {
    const m = measures[i]!;
    if (
      currentTimeSeconds >= m.startSeconds - MEASURE_TIME_EPSILON &&
      currentTimeSeconds < m.endSeconds - MEASURE_TIME_EPSILON
    ) {
      return i;
    }
  }

  for (let i = 0; i < measures.length; i += 1) {
    const m = measures[i]!;
    if (
      currentTimeSeconds >= m.startSeconds - MEASURE_TIME_EPSILON &&
      currentTimeSeconds < m.endSeconds + MEASURE_TIME_EPSILON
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

/**
 * Renders methodological study masks (`lookahead` or `flash_measure`) inside
 * `<g class="pm-osmd-study-mask-overlay" pointer-events="none" aria-hidden="true">`.
 *
 * Uses paper-space colors so `.osmdDark`'s CSS filter inverts them cleanly
 * without double inversion.
 */
export function renderStudyMaskOverlay(
  mount: HTMLElement,
  input: StaffStudyMaskRenderInput,
): void {
  removeOverlayByClass(mount, STUDY_MASK_OVERLAY_CLASS);

  const { measures, currentTimeSeconds, maskMode, isPlayingOrActive } = input;
  if (maskMode === "off" || measures.length === 0) {
    return;
  }

  const activeIdx = findActiveMeasureIndex(measures, currentTimeSeconds);
  const layers = new Map<SVGSVGElement, SVGElement>();

  if (maskMode === "lookahead") {
    for (let idx = 0; idx < measures.length; idx += 1) {
      const m = measures[idx]!;
      if (!isSvgMounted(mount, m.svg)) continue;

      if (idx < activeIdx) {
        const group = getOrCreateOverlayLayer(layers, m.svg, STUDY_MASK_OVERLAY_CLASS);
        const veil = createSvgElement(m.svg, "rect");
        veil.setAttribute("x", String(m.x - 1));
        veil.setAttribute("y", String(m.y - 1));
        veil.setAttribute("width", String(m.width + 2));
        veil.setAttribute("height", String(m.height + 2));
        veil.setAttribute("rx", "2");
        veil.setAttribute("fill", "#faf8f3");
        veil.setAttribute("fill-opacity", "0.62");
        veil.setAttribute("data-study-mask", "past");
        veil.setAttribute("data-measure-number", String(m.measureNumber));
        group.appendChild(veil);
      } else if (idx === activeIdx + 1) {
        const group = getOrCreateOverlayLayer(layers, m.svg, STUDY_MASK_OVERLAY_CLASS);
        const bar = createSvgElement(m.svg, "rect");
        bar.setAttribute("x", String(m.x + 1));
        bar.setAttribute("y", String(Math.max(1, m.y - 1)));
        bar.setAttribute("width", String(Math.max(4, m.width - 2)));
        bar.setAttribute("height", "2.5");
        bar.setAttribute("rx", "1.25");
        bar.setAttribute("fill", "#0284c7");
        bar.setAttribute("fill-opacity", "0.35");
        bar.setAttribute("data-study-mask", "lookahead-focus");
        bar.setAttribute("data-measure-number", String(m.measureNumber));
        group.appendChild(bar);
      } else if (idx > activeIdx + 1) {
        const group = getOrCreateOverlayLayer(layers, m.svg, STUDY_MASK_OVERLAY_CLASS);
        const veil = createSvgElement(m.svg, "rect");
        veil.setAttribute("x", String(m.x - 1));
        veil.setAttribute("y", String(m.y - 1));
        veil.setAttribute("width", String(m.width + 2));
        veil.setAttribute("height", String(m.height + 2));
        veil.setAttribute("rx", "2");
        veil.setAttribute("fill", "#faf8f3");
        veil.setAttribute("fill-opacity", "0.72");
        veil.setAttribute("data-study-mask", "future");
        veil.setAttribute("data-measure-number", String(m.measureNumber));
        group.appendChild(veil);
      }
    }
    return;
  }

  // flash_measure mode
  const activeMeasure = measures[activeIdx]!;
  if (!isSvgMounted(mount, activeMeasure.svg)) {
    return;
  }

  const measureDuration = Math.max(0.05, activeMeasure.endSeconds - activeMeasure.startSeconds);
  const progress = Number.isFinite(currentTimeSeconds)
    ? (currentTimeSeconds - activeMeasure.startSeconds) / measureDuration
    : 0;
  const shouldHide = isPlayingOrActive && progress >= FLASH_HIDE_THRESHOLD && progress < 1.0;

  const group = getOrCreateOverlayLayer(layers, activeMeasure.svg, STUDY_MASK_OVERLAY_CLASS);
  const rect = createSvgElement(activeMeasure.svg, "rect");
  rect.setAttribute("x", String(activeMeasure.x - 1));
  rect.setAttribute("y", String(activeMeasure.y - 2));
  rect.setAttribute("width", String(activeMeasure.width + 2));
  rect.setAttribute("height", String(activeMeasure.height + 4));
  rect.setAttribute("rx", "4");
  rect.setAttribute("stroke", "#0284c7");
  rect.setAttribute("stroke-width", "1.2");
  rect.setAttribute("data-measure-number", String(activeMeasure.measureNumber));

  if (shouldHide) {
    rect.setAttribute("fill", "#faf8f3");
    rect.setAttribute("fill-opacity", "0.96");
    rect.setAttribute("stroke-dasharray", "4 3");
    rect.setAttribute("data-study-mask", "flash-hidden");
  } else {
    rect.setAttribute("fill", "none");
    rect.setAttribute("stroke-opacity", "0.45");
    rect.setAttribute("data-study-mask", "flash-preview");
  }

  group.appendChild(rect);
}

/**
 * Highlights landmark reference pitches (C3, F3, C4, G4, C5) with sky-blue halos
 * and compact pitch labels inside `<g class="pm-osmd-guide-overlay">`.
 */
export function renderGuideNotesOverlay(
  mount: HTMLElement,
  noteheads: readonly EngravedNoteheadAnchor[],
  enabled: boolean,
): void {
  removeOverlayByClass(mount, GUIDE_NOTES_OVERLAY_CLASS);

  if (!enabled || noteheads.length === 0) {
    return;
  }

  const layers = new Map<SVGSVGElement, SVGElement>();

  for (const nh of noteheads) {
    if (nh.interactiveAmbiguous) continue;
    if (!isSvgMounted(mount, nh.svg)) continue;

    const label = LANDMARK_PITCHES.get(nh.midi);
    if (!label) continue;

    const group = getOrCreateOverlayLayer(layers, nh.svg, GUIDE_NOTES_OVERLAY_CLASS);

    const halo = createSvgElement(nh.svg, "ellipse");
    halo.setAttribute("cx", String(nh.cx));
    halo.setAttribute("cy", String(nh.cy));
    halo.setAttribute("rx", String(nh.rx + 2.5));
    halo.setAttribute("ry", String(nh.ry + 2.5));
    halo.setAttribute("fill", "#0284c7");
    halo.setAttribute("fill-opacity", "0.16");
    halo.setAttribute("stroke", "#0369a1");
    halo.setAttribute("stroke-width", "1.2");
    halo.setAttribute("data-guide-pitch", label);
    halo.setAttribute("data-note-id", nh.id);
    group.appendChild(halo);

    const text = createSvgElement(nh.svg, "text");
    text.setAttribute("x", String(nh.cx));
    text.setAttribute(
      "y",
      String(nh.staff === "bass" ? nh.cy + nh.ry + 10 : nh.cy - nh.ry - 4),
    );
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("font-size", "8.5");
    text.setAttribute("font-weight", "700");
    text.setAttribute("font-family", "system-ui, sans-serif");
    text.setAttribute("fill", "#0369a1");
    text.setAttribute("data-guide-label", label);
    text.textContent = label;
    group.appendChild(text);
  }
}

/**
 * Pure helper mapping a signed semitone delta (`3..24` in absolute magnitude)
 * to a compact, language-neutral directional interval label (e.g. `↑5`, `↓6`, `↑8va`).
 * Returns `null` for unisons, seconds (`|semitones| < 3`), or intervals beyond 2 octaves.
 */
export function describeIntervalSemitones(semitones: number): string | null {
  if (!Number.isFinite(semitones)) return null;
  const rounded = Math.round(semitones);
  const abs = Math.abs(rounded);
  if (abs < 3 || abs > 24) return null;

  const base = INTERVAL_LABELS_BY_ABS_SEMITONES[abs];
  if (!base) return null;

  const arrow = rounded > 0 ? "↑" : "↓";
  return `${arrow}${base}`;
}

/**
 * Renders quadratic Bezier interval arcs between adjacent monophonic notes
 * (`3..19` semitones apart) on the same staff and measure, failing closed on chords
 * and ambiguous noteheads.
 */
export function renderIntervalArcsOverlay(
  mount: HTMLElement,
  noteheads: readonly EngravedNoteheadAnchor[],
  enabled: boolean,
): void {
  removeOverlayByClass(mount, INTERVAL_ARCS_OVERLAY_CLASS);

  if (!enabled || noteheads.length < 2) {
    return;
  }

  // Group mounted noteheads by (svg, measureNumber, staff) while keeping svg identity exact.
  interface StaffMeasureBucket {
    readonly svg: SVGSVGElement;
    readonly staff: "treble" | "bass";
    readonly byTimestamp: Map<number, EngravedNoteheadAnchor[]>;
  }

  const bucketsBySvg = new Map<SVGSVGElement, Map<string, StaffMeasureBucket>>();

  for (const nh of noteheads) {
    if (!isSvgMounted(mount, nh.svg)) continue;

    let svgMap = bucketsBySvg.get(nh.svg);
    if (!svgMap) {
      svgMap = new Map<string, StaffMeasureBucket>();
      bucketsBySvg.set(nh.svg, svgMap);
    }

    const key = `${nh.measureNumber}:${nh.staff}`;
    let bucket = svgMap.get(key);
    if (!bucket) {
      bucket = {
        svg: nh.svg,
        staff: nh.staff,
        byTimestamp: new Map<number, EngravedNoteheadAnchor[]>(),
      };
      svgMap.set(key, bucket);
    }

    const tsKey = Math.round(nh.quarterPos * 1000);
    const list = bucket.byTimestamp.get(tsKey) ?? [];
    list.push(nh);
    bucket.byTimestamp.set(tsKey, list);
  }

  const layers = new Map<SVGSVGElement, SVGElement>();

  for (const svgMap of bucketsBySvg.values()) {
    for (const bucket of svgMap.values()) {
      const sortedEntries = Array.from(bucket.byTimestamp.entries()).sort(
        (a, b) => a[0] - b[0],
      );
      if (sortedEntries.length < 2) continue;

      for (let i = 0; i < sortedEntries.length - 1; i += 1) {
        const leftCluster = sortedEntries[i]![1];
        const rightCluster = sortedEntries[i + 1]![1];

        // Fail closed on polyphony (chords) or ambiguous noteheads.
        if (leftCluster.length !== 1 || rightCluster.length !== 1) continue;

        const a = leftCluster[0]!;
        const b = rightCluster[0]!;
        if (a.interactiveAmbiguous || b.interactiveAmbiguous) continue;
        if (b.cx <= a.cx + 6) continue;

        const diff = b.midi - a.midi;
        const absDiff = Math.abs(diff);
        if (absDiff < 3 || absDiff > 19) continue;

        const label = describeIntervalSemitones(diff);
        if (!label) continue;

        const midX = (a.cx + b.cx) / 2;
        const ctrlY =
          bucket.staff === "bass"
            ? Math.max(a.cy, b.cy) + 18
            : Math.min(a.cy, b.cy) - 18;
        const apexY = 0.25 * a.cy + 0.5 * ctrlY + 0.25 * b.cy;
        const labelY = bucket.staff === "bass" ? apexY + 9 : apexY - 3;

        const group = getOrCreateOverlayLayer(
          layers,
          bucket.svg,
          INTERVAL_ARCS_OVERLAY_CLASS,
        );

        const path = createSvgElement(bucket.svg, "path");
        path.setAttribute("d", `M ${a.cx} ${a.cy} Q ${midX} ${ctrlY} ${b.cx} ${b.cy}`);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#4f46e5");
        path.setAttribute("stroke-width", "1.2");
        path.setAttribute("stroke-opacity", "0.72");
        path.setAttribute("data-interval-arc", label);
        group.appendChild(path);

        const text = createSvgElement(bucket.svg, "text");
        text.setAttribute("x", String(midX));
        text.setAttribute("y", String(labelY));
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("font-size", "8.5");
        text.setAttribute("font-weight", "700");
        text.setAttribute("font-family", "system-ui, sans-serif");
        text.setAttribute("fill", "#3730a3");
        text.setAttribute("data-interval-label", label);
        text.textContent = label;
        group.appendChild(text);
      }
    }
  }
}
