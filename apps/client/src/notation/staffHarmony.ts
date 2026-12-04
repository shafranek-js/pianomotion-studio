import type { ScoreHarmonyLabel, ScoreHarmonyWindow } from "../harmony/harmonyAnalyzer";
import type { EngravedMeasureBox, OsmdMeasureSpanInput } from "./osmdGeometry";
import type { TempoTimeline } from "./tempoTimeline";

const SVG_NS = "http://www.w3.org/2000/svg";
const HARMONY_LAYER_CLASS = "pm-osmd-harmony-overlay";

/** Split full four-quarter bars at their musical midpoint, including tempo changes. */
export function scoreHarmonyWindows(
  spans: readonly OsmdMeasureSpanInput[],
  timeline: TempoTimeline,
): ScoreHarmonyWindow[] {
  const windows: ScoreHarmonyWindow[] = [];
  for (const [measureIndex, { startSeconds, endSeconds }] of spans.entries()) {
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || endSeconds <= startSeconds) return [];
    const start = timeline.secondsToQuarters(startSeconds);
    const end = timeline.secondsToQuarters(endSeconds);
    const mid = (start + end) / 2;
    const split = end - start >= 4 - 1e-6 ? timeline.quartersToSeconds(mid) : null;
    if (split === null || split <= startSeconds || split >= endSeconds) {
      windows.push({ measureIndex, startSeconds, endSeconds, startFraction: 0, widthFraction: 1 });
    } else {
      windows.push(
        { measureIndex, startSeconds, endSeconds: split, startFraction: 0, widthFraction: 0.5 },
        { measureIndex, startSeconds: split, endSeconds, startFraction: 0.5, widthFraction: 0.5 },
      );
    }
  }
  return windows;
}

export function renderStaffHarmony(
  mount: HTMLElement,
  measures: readonly EngravedMeasureBox[],
  labels: readonly ScoreHarmonyLabel[],
): void {
  mount.querySelectorAll(`.${HARMONY_LAYER_CLASS}`).forEach((layer) => layer.remove());
  if (!measures.length || !labels.length) return;
  const byIndex = new Map(measures.map((measure) => [measure.index, measure]));
  const layers = new Map<SVGSVGElement, SVGGElement>();
  const owner = mount.ownerDocument;

  for (const label of labels) {
    const measure = byIndex.get(label.measureIndex);
    if (!measure || !mount.contains(measure.svg)) continue;
    const width = measure.width * label.widthFraction;
    if (width <= 10) continue;

    let layer = layers.get(measure.svg);
    if (!layer) {
      layer = owner.createElementNS(SVG_NS, "g");
      layer.setAttribute("class", HARMONY_LAYER_CLASS);
      layer.setAttribute("pointer-events", "none");
      layers.set(measure.svg, layer);
      measure.svg.append(layer);
    }

    const text = owner.createElementNS(SVG_NS, "text");
    const fontSize = Math.max(9, Math.min(16, (measure.trebleBottomY - measure.trebleTopY) * 0.35));
    text.setAttribute("x", String(measure.x + measure.width * label.startFraction + 4));
    text.setAttribute("y", String(Math.max(fontSize, measure.y - 4)));
    text.setAttribute("fill", "#263a59");
    text.setAttribute("font-size", String(fontSize));
    text.setAttribute("font-weight", "600");
    text.setAttribute("font-family", "system-ui, sans-serif");
    text.setAttribute("data-harmony-measure", String(measure.measureNumber));
    text.setAttribute("data-harmony-symbol", label.symbol);
    if (label.numeral) text.setAttribute("data-harmony-numeral", label.numeral);
    text.textContent = label.numeral ? `${label.symbol} · ${label.numeral}` : label.symbol;
    layer.append(text);
    if (text.getComputedTextLength?.() > width - 8) {
      text.setAttribute("textLength", String(width - 8));
      text.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
  }
}
