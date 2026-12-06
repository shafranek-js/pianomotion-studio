import { describe, expect, it } from "vitest";
import type { BoundEngravedNotehead } from "./noteheadBindings";
import { clearOsmdOverlays, type EngravedMeasureBox } from "./osmdGeometry";
import {
  GRADE_OVERLAY_CLASS,
  HEATMAP_OVERLAY_CLASS,
  renderGradedNotesOverlay,
  renderMeasureHeatmapOverlay,
  type StaffGradedNoteOverlayInput,
  type StaffMeasureHeatmapOverlayInput,
} from "./staffPracticeOverlays";

interface MockNode {
  readonly tagName: string;
  readonly namespaceURI: string | null;
  readonly ownerDocument: MockDocument;
  parentNode: MockNode | null;
  readonly children: MockNode[];
  readonly attributes: Map<string, string>;
  textContent: string;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  appendChild<T extends MockNode>(child: T): T;
  remove(): void;
  contains(target: unknown): boolean;
  querySelectorAll(selector: string): MockNode[];
}

interface MockDocument {
  createElementNS(ns: string, tagName: string): MockNode;
}

function createMockNode(
  tagName: string,
  ownerDocument: MockDocument,
  namespaceURI: string | null = null,
): MockNode {
  const node: MockNode = {
    tagName,
    namespaceURI,
    ownerDocument,
    parentNode: null,
    children: [],
    attributes: new Map<string, string>(),
    textContent: "",
    setAttribute(name: string, value: string) {
      node.attributes.set(name, value);
    },
    getAttribute(name: string) {
      return node.attributes.get(name) ?? null;
    },
    appendChild<T extends MockNode>(child: T): T {
      if (child.parentNode) {
        child.remove();
      }
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    remove() {
      if (!node.parentNode) return;
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) {
        node.parentNode.children.splice(idx, 1);
      }
      node.parentNode = null;
    },
    contains(target: unknown): boolean {
      if (target === node) return true;
      for (const child of node.children) {
        if (child.contains(target)) return true;
      }
      return false;
    },
    querySelectorAll(selector: string): MockNode[] {
      const results: MockNode[] = [];
      const isClassSelector = selector.startsWith(".");
      const classTarget = isClassSelector ? selector.slice(1) : null;
      const tagTarget = isClassSelector ? null : selector.toLowerCase();

      const walk = (curr: MockNode) => {
        for (const child of curr.children) {
          if (classTarget !== null) {
            const cls = child.attributes.get("class") ?? "";
            if (cls.split(/\s+/).includes(classTarget)) {
              results.push(child);
            }
          } else if (
            tagTarget !== null &&
            child.tagName.toLowerCase() === tagTarget
          ) {
            results.push(child);
          }
          walk(child);
        }
      };

      walk(node);
      return results;
    },
  };
  return node;
}

function createMockOsmdMount(svgCount = 1) {
  const doc: MockDocument = {
    createElementNS(ns: string, tagName: string): MockNode {
      return createMockNode(tagName, doc, ns);
    },
  };
  const mountNode = createMockNode("div", doc);
  const svgs: MockNode[] = [];
  for (let i = 0; i < svgCount; i += 1) {
    const svg = createMockNode("svg", doc, "http://www.w3.org/2000/svg");
    const engravedNote = createMockNode("g", doc, "http://www.w3.org/2000/svg");
    engravedNote.setAttribute("class", "vf-stavenote");
    svg.appendChild(engravedNote);
    mountNode.appendChild(svg);
    svgs.push(svg);
  }
  return {
    mount: mountNode as unknown as HTMLElement,
    mountNode,
    svgs: svgs as unknown as SVGSVGElement[],
    svgNodes: svgs,
  };
}

function makeNotehead(
  svg: SVGSVGElement,
  overrides: Partial<BoundEngravedNotehead> = {},
): BoundEngravedNotehead {
  return {
    id: "nh-0",
    timeSeconds: 0,
    quarterPos: 0,
    midi: 60,
    staff: "treble",
    measureNumber: 1,
    svg,
    cx: 100,
    cy: 60,
    rx: 5,
    ry: 4,
    noteId: "n-1",
    editable: true,
    authoredFinger: null,
    ...overrides,
  };
}

function makeMeasure(
  svg: SVGSVGElement,
  overrides: Partial<EngravedMeasureBox> = {},
): EngravedMeasureBox {
  return {
    index: 0,
    measureNumber: 1,
    systemIndex: 0,
    svg,
    x: 20,
    y: 30,
    width: 140,
    height: 150,
    trebleTopY: 40,
    trebleBottomY: 80,
    bassTopY: 130,
    bassBottomY: 170,
    startSeconds: 0,
    endSeconds: 2,
    ...overrides,
  };
}

describe("renderGradedNotesOverlay", () => {
  it("renders exact, early (←), late (→), and missed (dashed red) marks in paper-space colors and skips wrong notes", () => {
    const { mount, mountNode, svgs } = createMockOsmdMount(1);
    const svg = svgs[0]!;

    const noteheads: BoundEngravedNotehead[] = [
      makeNotehead(svg, { id: "nh-exact", noteId: "n-exact", midi: 60, timeSeconds: 0.0, cx: 40, cy: 60, rx: 5, ry: 4 }),
      makeNotehead(svg, { id: "nh-early", noteId: "n-early", midi: 62, timeSeconds: 0.5, cx: 80, cy: 55, rx: 5, ry: 4 }),
      makeNotehead(svg, { id: "nh-late", noteId: "n-late", midi: 64, timeSeconds: 1.0, cx: 120, cy: 50, rx: 6, ry: 4.5 }),
      makeNotehead(svg, { id: "nh-missed", noteId: "n-missed", midi: 65, timeSeconds: 1.5, cx: 160, cy: 45, rx: 5, ry: 4 }),
    ];

    const gradedMap = new Map<string, StaffGradedNoteOverlayInput>([
      ["n-exact", { noteId: "n-exact", pitch: 60, expectedTimeSeconds: 0.0, offsetMs: 12.4, grade: "exact" }],
      ["n-early", { noteId: "n-early", pitch: 62, expectedTimeSeconds: 0.5, offsetMs: -74.6, grade: "early" }],
      ["n-late", { noteId: "n-late", pitch: 64, expectedTimeSeconds: 1.0, offsetMs: 82.2, grade: "late" }],
      ["n-missed", { noteId: "n-missed", pitch: 65, expectedTimeSeconds: 1.5, offsetMs: null, grade: "missed" }],
      ["wrong-1", { noteId: "wrong-1", pitch: 61, expectedTimeSeconds: 0.5, offsetMs: 5, grade: "wrong" }],
    ]);

    renderGradedNotesOverlay(mount, noteheads, gradedMap);

    const groups = mountNode.querySelectorAll(`.${GRADE_OVERLAY_CLASS}`);
    expect(groups).toHaveLength(1);
    const group = groups[0]!;
    expect(group.getAttribute("pointer-events")).toBe("none");
    expect(group.getAttribute("aria-hidden")).toBe("true");

    const ellipses = group.querySelectorAll("ellipse");
    expect(ellipses).toHaveLength(4);

    const exact = ellipses.find((el) => el.getAttribute("data-note-id") === "n-exact")!;
    expect(exact.getAttribute("data-grade")).toBe("exact");
    expect(exact.getAttribute("data-offset-ms")).toBe("12");
    expect(exact.getAttribute("cx")).toBe("40");
    expect(exact.getAttribute("cy")).toBe("60");
    expect(exact.getAttribute("rx")).toBe("7.5");
    expect(exact.getAttribute("ry")).toBe("6.5");
    expect(exact.getAttribute("fill")).toBe("#16a34a");
    expect(exact.getAttribute("fill-opacity")).toBe("0.28");
    expect(exact.getAttribute("stroke")).toBe("#15803d");
    expect(exact.getAttribute("stroke-width")).toBe("1.6");

    const early = ellipses.find((el) => el.getAttribute("data-note-id") === "n-early")!;
    expect(early.getAttribute("data-grade")).toBe("early");
    expect(early.getAttribute("data-offset-ms")).toBe("-75");
    expect(early.getAttribute("fill")).toBe("#d97706");
    expect(early.getAttribute("fill-opacity")).toBe("0.26");
    expect(early.getAttribute("stroke")).toBe("#b45309");

    const late = ellipses.find((el) => el.getAttribute("data-note-id") === "n-late")!;
    expect(late.getAttribute("data-grade")).toBe("late");
    expect(late.getAttribute("data-offset-ms")).toBe("82");
    expect(late.getAttribute("rx")).toBe("8.5");
    expect(late.getAttribute("ry")).toBe("7");

    const missed = ellipses.find((el) => el.getAttribute("data-note-id") === "n-missed")!;
    expect(missed.getAttribute("data-grade")).toBe("missed");
    expect(missed.getAttribute("data-offset-ms")).toBeNull();
    expect(missed.getAttribute("fill")).toBe("#dc2626");
    expect(missed.getAttribute("fill-opacity")).toBe("0.14");
    expect(missed.getAttribute("stroke")).toBe("#dc2626");
    expect(missed.getAttribute("stroke-width")).toBe("1.8");
    expect(missed.getAttribute("stroke-dasharray")).toBe("3 2");

    // Arrows only for early (←) and late (→)
    const texts = group.querySelectorAll("text");
    expect(texts).toHaveLength(2);
    expect(texts[0]!.textContent).toBe("←");
    expect(texts[0]!.getAttribute("x")).toBe("80");
    expect(texts[0]!.getAttribute("y")).toBe("47"); // 55 - 4 - 4
    expect(texts[0]!.getAttribute("font-size")).toBe("9");
    expect(texts[0]!.getAttribute("font-weight")).toBe("700");
    expect(texts[0]!.getAttribute("fill")).toBe("#b45309");
    expect(texts[0]!.getAttribute("text-anchor")).toBe("middle");

    expect(texts[1]!.textContent).toBe("→");
    expect(texts[1]!.getAttribute("x")).toBe("120");
    expect(texts[1]!.getAttribute("y")).toBe("41.5"); // 50 - 4.5 - 4
  });

  it("does not paint an unbound or ambiguous head even when pitch and time agree", () => {
    const { mount, mountNode, svgs } = createMockOsmdMount(1);
    const svg = svgs[0]!;

    const noteheads: BoundEngravedNotehead[] = [
      // Nearby, unbound notehead
      makeNotehead(svg, { id: "nh-fb-ok", noteId: null, midi: 60, timeSeconds: 1.03, cx: 50, cy: 60 }),
      // Ambiguous pair: two unbound candidates within 0.08s of t=2.0 with same pitch 64
      makeNotehead(svg, { id: "nh-amb-a", noteId: null, midi: 64, timeSeconds: 1.98, cx: 100, cy: 50 }),
      makeNotehead(svg, { id: "nh-amb-b", noteId: null, midi: 64, timeSeconds: 2.02, cx: 112, cy: 50 }),
      // interactiveAmbiguous notehead (must never be colored even with matching noteId)
      makeNotehead(svg, { id: "nh-int-amb", noteId: "n-int-amb", midi: 67, timeSeconds: 3.0, cx: 150, cy: 40, interactiveAmbiguous: true }),
      // Unbound notehead contended by two graded notes (many-to-one ambiguity -> fail closed)
      makeNotehead(svg, { id: "nh-contended", noteId: null, midi: 69, timeSeconds: 4.0, cx: 190, cy: 35 }),
      // Bound notehead belonging to a different noteId -> must not be stolen by fallback
      makeNotehead(svg, { id: "nh-other-bound", noteId: "n-other", midi: 71, timeSeconds: 5.0, cx: 230, cy: 30 }),
    ];

    const gradedList: StaffGradedNoteOverlayInput[] = [
      { noteId: "n-fb-ok", pitch: 60, expectedTimeSeconds: 1.0, offsetMs: 10, grade: "exact" },
      { noteId: "n-amb", pitch: 64, expectedTimeSeconds: 2.0, offsetMs: 0, grade: "exact" },
      { noteId: "n-int-amb", pitch: 67, expectedTimeSeconds: 3.0, offsetMs: 0, grade: "exact" },
      { noteId: "n-contend-1", pitch: 69, expectedTimeSeconds: 3.98, offsetMs: 0, grade: "exact" },
      { noteId: "n-contend-2", pitch: 69, expectedTimeSeconds: 4.02, offsetMs: 0, grade: "late" },
      { noteId: "n-steal-attempt", pitch: 71, expectedTimeSeconds: 5.0, offsetMs: 0, grade: "missed" },
    ];

    renderGradedNotesOverlay(mount, noteheads, gradedList);

    const ellipses = mountNode.querySelectorAll("ellipse");
    expect(ellipses).toHaveLength(0);
  });

  it("cleans up previous grade overlays on re-render and when cleared via clearOsmdOverlays", () => {
    const { mount, mountNode, svgs, svgNodes } = createMockOsmdMount(1);
    const svg = svgs[0]!;
    const notehead = makeNotehead(svg, { id: "nh-1", noteId: "n-1", midi: 60, timeSeconds: 0 });

    renderGradedNotesOverlay(mount, [notehead], [
      { noteId: "n-1", pitch: 60, expectedTimeSeconds: 0, offsetMs: -60, grade: "early" },
    ]);
    expect(mountNode.querySelectorAll(`.${GRADE_OVERLAY_CLASS}`)).toHaveLength(1);
    expect(mountNode.querySelectorAll("ellipse")).toHaveLength(1);
    expect(mountNode.querySelectorAll("text")).toHaveLength(1);

    // Re-render with updated grade: old overlay removed, no duplicate groups
    renderGradedNotesOverlay(mount, [notehead], [
      { noteId: "n-1", pitch: 60, expectedTimeSeconds: 0, offsetMs: 5, grade: "exact" },
    ]);
    expect(mountNode.querySelectorAll(`.${GRADE_OVERLAY_CLASS}`)).toHaveLength(1);
    expect(mountNode.querySelectorAll("ellipse")).toHaveLength(1);
    expect(mountNode.querySelectorAll("ellipse")[0]!.getAttribute("data-grade")).toBe("exact");
    expect(mountNode.querySelectorAll("text")).toHaveLength(0);

    // clearOsmdOverlays removes grade overlay while preserving OSMD's engraved .vf-stavenote
    clearOsmdOverlays(mount);
    expect(mountNode.querySelectorAll(`.${GRADE_OVERLAY_CLASS}`)).toHaveLength(0);
    expect(svgNodes[0]!.querySelectorAll(".vf-stavenote")).toHaveLength(1);

    // Passing null also clears cleanly
    renderGradedNotesOverlay(mount, [notehead], [
      { noteId: "n-1", pitch: 60, expectedTimeSeconds: 0, offsetMs: null, grade: "missed" },
    ]);
    expect(mountNode.querySelectorAll(`.${GRADE_OVERLAY_CLASS}`)).toHaveLength(1);
    renderGradedNotesOverlay(mount, [notehead], null);
    expect(mountNode.querySelectorAll(`.${GRADE_OVERLAY_CLASS}`)).toHaveLength(0);
  });
});

describe("renderMeasureHeatmapOverlay", () => {
  it("renders rounded heatmap bars for good, warn, weak measures and skips unplayed measures", () => {
    const { mount, mountNode, svgs } = createMockOsmdMount(2);

    const measures: EngravedMeasureBox[] = [
      makeMeasure(svgs[0]!, { index: 0, measureNumber: 1, x: 10, y: 20, width: 100 }),
      makeMeasure(svgs[0]!, { index: 1, measureNumber: 2, x: 110, y: 20, width: 120 }),
      makeMeasure(svgs[1]!, { index: 2, measureNumber: 3, x: 10, y: 2, width: 90 }),
      makeMeasure(svgs[1]!, { index: 3, measureNumber: 4, x: 100, y: 20, width: 100 }),
    ];

    const stats: StaffMeasureHeatmapOverlayInput[] = [
      { measureNumber: 1, accuracyPercent: 96.4, status: "good", totalNotes: 8, wrongCount: 0 },
      { measureNumber: 2, accuracyPercent: 78.6, status: "warn", totalNotes: 8, wrongCount: 1 },
      { measureNumber: 3, accuracyPercent: 42.1, status: "weak", totalNotes: 6, wrongCount: 3 },
      { measureNumber: 4, accuracyPercent: 0, status: "unplayed", totalNotes: 4, wrongCount: 0 },
    ];

    renderMeasureHeatmapOverlay(mount, measures, stats);

    const groups = mountNode.querySelectorAll(`.${HEATMAP_OVERLAY_CLASS}`);
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      expect(group.getAttribute("pointer-events")).toBe("none");
      expect(group.getAttribute("aria-hidden")).toBe("true");
    }

    const rects = mountNode.querySelectorAll("rect");
    expect(rects).toHaveLength(3);

    const m1 = rects.find((r) => r.getAttribute("data-heatmap-measure") === "1")!;
    expect(m1.getAttribute("data-heatmap-status")).toBe("good");
    expect(m1.getAttribute("data-heatmap-accuracy")).toBe("96");
    expect(m1.getAttribute("x")).toBe("11");
    expect(m1.getAttribute("y")).toBe("18");
    expect(m1.getAttribute("width")).toBe("98");
    expect(m1.getAttribute("height")).toBe("4");
    expect(m1.getAttribute("rx")).toBe("2");
    expect(m1.getAttribute("fill")).toBe("#16a34a");
    expect(m1.getAttribute("fill-opacity")).toBe("0.85");

    const m2 = rects.find((r) => r.getAttribute("data-heatmap-measure") === "2")!;
    expect(m2.getAttribute("data-heatmap-status")).toBe("warn");
    expect(m2.getAttribute("data-heatmap-accuracy")).toBe("79");
    expect(m2.getAttribute("fill")).toBe("#d97706");
    expect(m2.getAttribute("fill-opacity")).toBe("0.88");

    const m3 = rects.find((r) => r.getAttribute("data-heatmap-measure") === "3")!;
    expect(m3.getAttribute("data-heatmap-status")).toBe("weak");
    expect(m3.getAttribute("data-heatmap-accuracy")).toBe("42");
    expect(m3.getAttribute("y")).toBe("1"); // clamped by Math.max(1, 2 - 2)
    expect(m3.getAttribute("fill")).toBe("#dc2626");
    expect(m3.getAttribute("fill-opacity")).toBe("0.90");

    // Unplayed measure 4 must not be rendered
    expect(rects.find((r) => r.getAttribute("data-heatmap-measure") === "4")).toBeUndefined();
  });

  it("clears previous heatmap overlays on re-render and via clearOsmdOverlays", () => {
    const { mount, mountNode, svgs, svgNodes } = createMockOsmdMount(1);
    const measure = makeMeasure(svgs[0]!, { index: 0, measureNumber: 1 });

    renderMeasureHeatmapOverlay(mount, [measure], [
      { measureNumber: 1, accuracyPercent: 50, status: "weak", totalNotes: 4, wrongCount: 2 },
    ]);
    expect(mountNode.querySelectorAll(`.${HEATMAP_OVERLAY_CLASS}`)).toHaveLength(1);

    // Re-render updates cleanly
    renderMeasureHeatmapOverlay(mount, [measure], [
      { measureNumber: 1, accuracyPercent: 100, status: "good", totalNotes: 4, wrongCount: 0 },
    ]);
    expect(mountNode.querySelectorAll(`.${HEATMAP_OVERLAY_CLASS}`)).toHaveLength(1);
    expect(mountNode.querySelectorAll("rect")).toHaveLength(1);
    expect(mountNode.querySelectorAll("rect")[0]!.getAttribute("data-heatmap-status")).toBe("good");

    // clearOsmdOverlays removes heatmap overlay without touching OSMD's engraved elements
    clearOsmdOverlays(mount);
    expect(mountNode.querySelectorAll(`.${HEATMAP_OVERLAY_CLASS}`)).toHaveLength(0);
    expect(svgNodes[0]!.querySelectorAll(".vf-stavenote")).toHaveLength(1);
  });
});
