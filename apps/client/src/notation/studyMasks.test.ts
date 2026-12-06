import { describe, expect, it } from "vitest";
import {
  clearOsmdOverlays,
  type EngravedMeasureBox,
  type EngravedNoteheadAnchor,
} from "./osmdGeometry";
import {
  describeIntervalSemitones,
  GUIDE_NOTES_OVERLAY_CLASS,
  INTERVAL_ARCS_OVERLAY_CLASS,
  renderGuideNotesOverlay,
  renderIntervalArcsOverlay,
  renderStudyMaskOverlay,
  STUDY_MASK_OVERLAY_CLASS,
} from "./studyMasks";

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
    width: 120,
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

function makeNotehead(
  svg: SVGSVGElement,
  overrides: Partial<EngravedNoteheadAnchor> = {},
): EngravedNoteheadAnchor {
  return {
    id: "nh-0",
    timeSeconds: 0,
    quarterPos: 0,
    midi: 60,
    staff: "treble",
    measureNumber: 1,
    svg,
    cx: 60,
    cy: 60,
    rx: 5,
    ry: 4,
    ...overrides,
  };
}

describe("renderStudyMaskOverlay", () => {
  it("renders lookahead veils for past and future bars while keeping active and next bars clear", () => {
    const { mount, mountNode, svgs } = createMockOsmdMount(1);
    const svg = svgs[0]!;
    const measures: EngravedMeasureBox[] = [
      makeMeasure(svg, { index: 0, measureNumber: 1, x: 10, startSeconds: 0, endSeconds: 2 }),
      makeMeasure(svg, { index: 1, measureNumber: 2, x: 130, startSeconds: 2, endSeconds: 4 }),
      makeMeasure(svg, { index: 2, measureNumber: 3, x: 250, startSeconds: 4, endSeconds: 6 }),
      makeMeasure(svg, { index: 3, measureNumber: 4, x: 370, startSeconds: 6, endSeconds: 8 }),
    ];

    renderStudyMaskOverlay(mount, {
      measures,
      currentTimeSeconds: 2.5, // activeIdx = 1 (measure 2)
      maskMode: "lookahead",
      isPlayingOrActive: true,
    });

    const groups = mountNode.querySelectorAll(`.${STUDY_MASK_OVERLAY_CLASS}`);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.getAttribute("pointer-events")).toBe("none");
    expect(groups[0]!.getAttribute("aria-hidden")).toBe("true");

    const rects = groups[0]!.querySelectorAll("rect");
    expect(rects).toHaveLength(3);

    const past = rects.find((r) => r.getAttribute("data-study-mask") === "past")!;
    expect(past.getAttribute("data-measure-number")).toBe("1");
    expect(past.getAttribute("fill")).toBe("#faf8f3");
    expect(past.getAttribute("fill-opacity")).toBe("0.62");

    // Measure 2 (active) has no rect at all
    expect(rects.find((r) => r.getAttribute("data-measure-number") === "2")).toBeUndefined();

    // Measure 3 (active + 1) gets only the thin top-bar indicator
    const focus = rects.find((r) => r.getAttribute("data-study-mask") === "lookahead-focus")!;
    expect(focus.getAttribute("data-measure-number")).toBe("3");
    expect(focus.getAttribute("fill")).toBe("#0284c7");
    expect(focus.getAttribute("fill-opacity")).toBe("0.35");
    expect(focus.getAttribute("height")).toBe("2.5");

    const future = rects.find((r) => r.getAttribute("data-study-mask") === "future")!;
    expect(future.getAttribute("data-measure-number")).toBe("4");
    expect(future.getAttribute("fill")).toBe("#faf8f3");
    expect(future.getAttribute("fill-opacity")).toBe("0.72");

    // Turning mode off removes existing mask cleanly
    renderStudyMaskOverlay(mount, {
      measures,
      currentTimeSeconds: 2.5,
      maskMode: "off",
      isPlayingOrActive: true,
    });
    expect(mountNode.querySelectorAll(`.${STUDY_MASK_OVERLAY_CLASS}`)).toHaveLength(0);
  });

  it("shows preview frame during first 35% or when paused, and opaque curtain from 35% to 100% in flash_measure mode", () => {
    const { mount, mountNode, svgs } = createMockOsmdMount(1);
    const svg = svgs[0]!;
    const measures: EngravedMeasureBox[] = [
      makeMeasure(svg, { index: 0, measureNumber: 1, x: 20, y: 30, width: 120, height: 150, startSeconds: 0, endSeconds: 4 }),
    ];

    // Early in bar (progress = 0.2 < 0.35) -> preview frame
    renderStudyMaskOverlay(mount, {
      measures,
      currentTimeSeconds: 0.8,
      maskMode: "flash_measure",
      isPlayingOrActive: true,
    });
    let rect = mountNode.querySelectorAll("rect")[0]!;
    expect(rect.getAttribute("data-study-mask")).toBe("flash-preview");
    expect(rect.getAttribute("fill")).toBe("none");
    expect(rect.getAttribute("stroke")).toBe("#0284c7");
    expect(rect.getAttribute("stroke-opacity")).toBe("0.45");

    // Mid-bar while playing (progress = 0.5 >= 0.35) -> opaque paper-space curtain
    renderStudyMaskOverlay(mount, {
      measures,
      currentTimeSeconds: 2.0,
      maskMode: "flash_measure",
      isPlayingOrActive: true,
    });
    rect = mountNode.querySelectorAll("rect")[0]!;
    expect(rect.getAttribute("data-study-mask")).toBe("flash-hidden");
    expect(rect.getAttribute("data-measure-number")).toBe("1");
    expect(rect.getAttribute("x")).toBe("19");
    expect(rect.getAttribute("y")).toBe("28");
    expect(rect.getAttribute("width")).toBe("122");
    expect(rect.getAttribute("height")).toBe("154");
    expect(rect.getAttribute("rx")).toBe("4");
    expect(rect.getAttribute("fill")).toBe("#faf8f3");
    expect(rect.getAttribute("fill-opacity")).toBe("0.96");
    expect(rect.getAttribute("stroke")).toBe("#0284c7");
    expect(rect.getAttribute("stroke-dasharray")).toBe("4 3");

    // Same timestamp when paused -> reveals preview frame again
    renderStudyMaskOverlay(mount, {
      measures,
      currentTimeSeconds: 2.0,
      maskMode: "flash_measure",
      isPlayingOrActive: false,
    });
    rect = mountNode.querySelectorAll("rect")[0]!;
    expect(rect.getAttribute("data-study-mask")).toBe("flash-preview");
  });
});

describe("renderGuideNotesOverlay", () => {
  it("highlights landmark pitches (C3, F3, C4, G4, C5) and skips non-landmarks and ambiguous heads", () => {
    const { mount, mountNode, svgs } = createMockOsmdMount(1);
    const svg = svgs[0]!;
    const noteheads: EngravedNoteheadAnchor[] = [
      makeNotehead(svg, { id: "c3", midi: 48, staff: "bass", cx: 40, cy: 150 }),
      makeNotehead(svg, { id: "f3", midi: 53, staff: "bass", cx: 70, cy: 140 }),
      makeNotehead(svg, { id: "c4", midi: 60, staff: "treble", cx: 100, cy: 90 }),
      makeNotehead(svg, { id: "e4", midi: 64, staff: "treble", cx: 130, cy: 80 }), // non-landmark
      makeNotehead(svg, { id: "g4", midi: 67, staff: "treble", cx: 160, cy: 70 }),
      makeNotehead(svg, { id: "c5-amb", midi: 72, staff: "treble", cx: 190, cy: 55, interactiveAmbiguous: true }),
    ];

    renderGuideNotesOverlay(mount, noteheads, true);

    const groups = mountNode.querySelectorAll(`.${GUIDE_NOTES_OVERLAY_CLASS}`);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.getAttribute("pointer-events")).toBe("none");
    expect(groups[0]!.getAttribute("aria-hidden")).toBe("true");

    const ellipses = groups[0]!.querySelectorAll("ellipse");
    expect(ellipses.map((e) => e.getAttribute("data-guide-pitch"))).toEqual([
      "C3",
      "F3",
      "C4",
      "G4",
    ]);
    expect(ellipses[0]!.getAttribute("fill")).toBe("#0284c7");
    expect(ellipses[0]!.getAttribute("stroke")).toBe("#0369a1");

    const labels = groups[0]!.querySelectorAll("text");
    expect(labels.map((t) => t.textContent)).toEqual(["C3", "F3", "C4", "G4"]);
    // Bass labels sit below notehead; treble labels sit above
    expect(Number(labels[0]!.getAttribute("y"))).toBeGreaterThan(150);
    expect(Number(labels[2]!.getAttribute("y"))).toBeLessThan(90);

    // Disabled clears overlay
    renderGuideNotesOverlay(mount, noteheads, false);
    expect(mountNode.querySelectorAll(`.${GUIDE_NOTES_OVERLAY_CLASS}`)).toHaveLength(0);
  });
});

describe("describeIntervalSemitones", () => {
  it("maps signed semitones 3..24 to directional interval labels and returns null outside range", () => {
    expect(describeIntervalSemitones(0)).toBeNull();
    expect(describeIntervalSemitones(2)).toBeNull();
    expect(describeIntervalSemitones(-2)).toBeNull();
    expect(describeIntervalSemitones(3)).toBe("↑3");
    expect(describeIntervalSemitones(4)).toBe("↑3");
    expect(describeIntervalSemitones(5)).toBe("↑4");
    expect(describeIntervalSemitones(6)).toBe("↑TT");
    expect(describeIntervalSemitones(7)).toBe("↑5");
    expect(describeIntervalSemitones(-7)).toBe("↓5");
    expect(describeIntervalSemitones(9)).toBe("↑6");
    expect(describeIntervalSemitones(-10)).toBe("↓7");
    expect(describeIntervalSemitones(12)).toBe("↑8va");
    expect(describeIntervalSemitones(-12)).toBe("↓8va");
    expect(describeIntervalSemitones(19)).toBe("↑12");
    expect(describeIntervalSemitones(25)).toBeNull();
    expect(describeIntervalSemitones(Number.NaN)).toBeNull();
  });
});

describe("renderIntervalArcsOverlay & clearOsmdOverlays", () => {
  it("draws Bezier arcs for monophonic leaps (3..19st), skips chords and steps, and clears via clearOsmdOverlays", () => {
    const { mount, mountNode, svgs, svgNodes } = createMockOsmdMount(1);
    const svg = svgs[0]!;

    const noteheads: EngravedNoteheadAnchor[] = [
      // Treble measure 1: C4 -> G4 (↑5), then G4 -> A4 (step, skipped), then chord at q=2, then C5 at q=3
      makeNotehead(svg, { id: "t1", staff: "treble", measureNumber: 1, quarterPos: 0, midi: 60, cx: 40, cy: 80 }),
      makeNotehead(svg, { id: "t2", staff: "treble", measureNumber: 1, quarterPos: 1, midi: 67, cx: 90, cy: 60 }),
      makeNotehead(svg, { id: "t3", staff: "treble", measureNumber: 1, quarterPos: 1.5, midi: 69, cx: 120, cy: 55 }),
      // Chord at quarterPos = 2 (must fail closed and not link to adjacent notes)
      makeNotehead(svg, { id: "t4a", staff: "treble", measureNumber: 1, quarterPos: 2, midi: 60, cx: 155, cy: 80 }),
      makeNotehead(svg, { id: "t4b", staff: "treble", measureNumber: 1, quarterPos: 2, midi: 64, cx: 155, cy: 70 }),
      makeNotehead(svg, { id: "t5", staff: "treble", measureNumber: 1, quarterPos: 3, midi: 72, cx: 200, cy: 45 }),
      // Bass measure 1: G3 -> C3 (↓5) arches downward
      makeNotehead(svg, { id: "b1", staff: "bass", measureNumber: 1, quarterPos: 0, midi: 55, cx: 40, cy: 140 }),
      makeNotehead(svg, { id: "b2", staff: "bass", measureNumber: 1, quarterPos: 1, midi: 48, cx: 90, cy: 160 }),
    ];

    renderIntervalArcsOverlay(mount, noteheads, true);

    const groups = mountNode.querySelectorAll(`.${INTERVAL_ARCS_OVERLAY_CLASS}`);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.getAttribute("pointer-events")).toBe("none");
    expect(groups[0]!.getAttribute("aria-hidden")).toBe("true");

    const paths = groups[0]!.querySelectorAll("path");
    expect(paths).toHaveLength(2);
    expect(paths.map((p) => p.getAttribute("data-interval-arc"))).toEqual(["↑5", "↓5"]);
    expect(paths[0]!.getAttribute("stroke")).toBe("#4f46e5");
    // Treble control point arches above min(80, 60) - 18 = 42
    expect(paths[0]!.getAttribute("d")).toBe("M 40 80 Q 65 42 90 60");
    // Bass control point arches below max(140, 160) + 18 = 178
    expect(paths[1]!.getAttribute("d")).toBe("M 40 140 Q 65 178 90 160");

    const texts = groups[0]!.querySelectorAll("text");
    expect(texts.map((t) => t.textContent)).toEqual(["↑5", "↓5"]);
    expect(texts[0]!.getAttribute("fill")).toBe("#3730a3");

    // Also render study mask & guide notes and verify clearOsmdOverlays wipes all three cleanly
    renderStudyMaskOverlay(mount, {
      measures: [makeMeasure(svg)],
      currentTimeSeconds: 0.2,
      maskMode: "flash_measure",
      isPlayingOrActive: true,
    });
    renderGuideNotesOverlay(mount, noteheads, true);

    expect(mountNode.querySelectorAll(`.${STUDY_MASK_OVERLAY_CLASS}`)).toHaveLength(1);
    expect(mountNode.querySelectorAll(`.${GUIDE_NOTES_OVERLAY_CLASS}`)).toHaveLength(1);
    expect(mountNode.querySelectorAll(`.${INTERVAL_ARCS_OVERLAY_CLASS}`)).toHaveLength(1);

    clearOsmdOverlays(mount);

    expect(mountNode.querySelectorAll(`.${STUDY_MASK_OVERLAY_CLASS}`)).toHaveLength(0);
    expect(mountNode.querySelectorAll(`.${GUIDE_NOTES_OVERLAY_CLASS}`)).toHaveLength(0);
    expect(mountNode.querySelectorAll(`.${INTERVAL_ARCS_OVERLAY_CLASS}`)).toHaveLength(0);
    // Engraved OSMD DOM stays untouched
    expect(svgNodes[0]!.querySelectorAll(".vf-stavenote")).toHaveLength(1);
  });
});
