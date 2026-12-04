import { describe, expect, it, vi } from "vitest";
import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import {
  computeGhostNotePlacement,
  locateOsmdMeasures,
  locateOsmdNoteheads,
  type EngravedMeasureBox,
} from "./osmdGeometry";
import { TempoTimeline } from "./tempoTimeline";

const MOCK_SVG = { tagName: "svg" } as unknown as SVGSVGElement;

function createMockMeasureBox(): EngravedMeasureBox {
  // Treble lines at y = 40, 50, 60, 70, 80 (lineSpacing = 10, halfStep = 5)
  // Bass lines at y = 140, 150, 160, 170, 180 (lineSpacing = 10, halfStep = 5)
  return {
    index: 0,
    measureNumber: 1,
    systemIndex: 0,
    svg: MOCK_SVG,
    x: 20,
    y: 28,
    width: 180,
    height: 164,
    trebleTopY: 40,
    trebleBottomY: 80,
    bassTopY: 140,
    bassBottomY: 180,
    startSeconds: 0,
    endSeconds: 2,
  };
}

describe("computeGhostNotePlacement", () => {
  it("places middle C (C4) on 1st lower ledger line in treble (-2) and 1st upper ledger line in bass (+10)", () => {
    const measure = createMockMeasureBox();

    const trebleC4 = computeGhostNotePlacement(60, "right", measure, 100, 0);
    expect(trebleC4.staff).toBe("treble");
    expect(trebleC4.y).toBe(90); // 80 - (-2 * 5)
    expect(trebleC4.ledgerLinesY).toEqual([90]);
    expect(trebleC4.accidental).toBeNull();
    expect(trebleC4.label).toBe("C4");

    const bassC4 = computeGhostNotePlacement(60, "left", measure, 100, 0);
    expect(bassC4.staff).toBe("bass");
    expect(bassC4.y).toBe(130); // 180 - (10 * 5)
    expect(bassC4.ledgerLinesY).toEqual([130]);
    expect(bassC4.accidental).toBeNull();
    expect(bassC4.label).toBe("C4");
  });

  it("computes high treble ledger lines for A5 (+10) and C6 (+12)", () => {
    const measure = createMockMeasureBox();

    const a5 = computeGhostNotePlacement(81, "right", measure, 120, 0);
    expect(a5.staff).toBe("treble");
    expect(a5.y).toBe(30); // 80 - (10 * 5)
    expect(a5.ledgerLinesY).toEqual([30]);
    expect(a5.label).toBe("A5");

    const c6 = computeGhostNotePlacement(84, "right", measure, 120, 0);
    expect(c6.staff).toBe("treble");
    expect(c6.y).toBe(20); // 80 - (12 * 5)
    expect(c6.ledgerLinesY).toEqual([30, 20]);
    expect(c6.label).toBe("C6");
  });

  it("computes low bass ledger lines for E2 (-2) and C2 (-4)", () => {
    const measure = createMockMeasureBox();

    const e2 = computeGhostNotePlacement(40, null, measure, 80, 0);
    expect(e2.staff).toBe("bass");
    expect(e2.y).toBe(190); // 180 - (-2 * 5)
    expect(e2.ledgerLinesY).toEqual([190]);
    expect(e2.label).toBe("E2");

    const c2 = computeGhostNotePlacement(36, "left", measure, 80, 0);
    expect(c2.staff).toBe("bass");
    expect(c2.y).toBe(200); // 180 - (-4 * 5)
    expect(c2.ledgerLinesY).toEqual([190, 200]);
    expect(c2.label).toBe("C2");
  });

  it("respects key signature fifths for sharp vs flat accidental spelling", () => {
    const measure = createMockMeasureBox();

    // MIDI 66 = F#4 in sharp keys (fifths >= 0) or Gb4 in flat keys (fifths < 0)
    const sharpSpelling = computeGhostNotePlacement(66, "right", measure, 90, 1);
    expect(sharpSpelling.accidental).toBe("sharp");
    expect(sharpSpelling.label).toBe("F♯4");
    expect(sharpSpelling.ledgerLinesY).toEqual([]);

    const flatSpelling = computeGhostNotePlacement(66, "right", measure, 90, -2);
    expect(flatSpelling.accidental).toBe("flat");
    expect(flatSpelling.label).toBe("G♭4");
    expect(flatSpelling.y).toBe(70); // G4 = step +2 => 80 - 10 = 70
  });
});

describe("locateOsmdMeasures", () => {
  it("extracts treble and bass bounds across multi-system layout and fails closed on mismatch", () => {
    const svg = { tagName: "svg" } as unknown as SVGSVGElement;
    const mount = {
      querySelectorAll: (selector: string) => (selector === "svg" ? [svg] : []),
    } as unknown as HTMLElement;

    const makeStave = (x: number, width: number, y0: number, y4: number) => ({
      getVFStave: () => ({
        getX: () => x,
        getWidth: () => width,
        getYForLine: (line: number) => (line === 0 ? y0 : y4),
      }),
    });

    const mockOsmd = {
      GraphicSheet: {
        MusicPages: [
          {
            MusicSystems: [
              {
                StaffLines: [
                  { Measures: [makeStave(10, 100, 40, 80), makeStave(110, 100, 40, 80)] },
                  { Measures: [makeStave(10, 100, 140, 180), makeStave(110, 100, 140, 180)] },
                ],
              },
              {
                StaffLines: [
                  { Measures: [makeStave(10, 120, 240, 280)] },
                  { Measures: [makeStave(10, 120, 340, 380)] },
                ],
              },
            ],
          },
        ],
      },
    } as unknown as OpenSheetMusicDisplay;

    const spans = [
      { number: 1, startSeconds: 0, endSeconds: 2 },
      { number: 2, startSeconds: 2, endSeconds: 4 },
      { number: 3, startSeconds: 4, endSeconds: 6 },
    ];

    const res = locateOsmdMeasures(mockOsmd, mount, spans);
    expect(res.reason).toBeNull();
    expect(res.measures).toHaveLength(3);
    expect(res.measures[0]).toMatchObject({
      index: 0,
      measureNumber: 1,
      systemIndex: 0,
      x: 10,
      width: 100,
      trebleTopY: 40,
      trebleBottomY: 80,
      bassTopY: 140,
      bassBottomY: 180,
      startSeconds: 0,
      endSeconds: 2,
    });
    expect(res.measures[2]).toMatchObject({
      index: 2,
      measureNumber: 3,
      systemIndex: 1,
      trebleTopY: 240,
      bassBottomY: 380,
    });

    // Fail-closed when span count does not match engraved measure count
    const mismatch = locateOsmdMeasures(mockOsmd, mount, spans.slice(0, 2));
    expect(mismatch.measures).toEqual([]);
    expect(mismatch.reason).toBe("osmd-measure-count-exceeds-spans");
  });
});

describe("locateOsmdNoteheads", () => {
  it("walks cursor, converts screen rects via inverse CTM, computes MIDI & time, and hides cursor", () => {
    // Scale 2x + translate(10, 20) screen CTM => inverse maps (x, y) -> ((x - 10)/2, (y - 20)/2)
    const invMatrix = { a: 0.5, b: 0, c: 0, d: 0.5, e: -5, f: -10 };
    const svg = {
      tagName: "svg",
      getScreenCTM: () => ({
        a: 2,
        b: 0,
        c: 0,
        d: 2,
        e: 10,
        f: 20,
        inverse: () => invMatrix,
      }),
    } as unknown as SVGSVGElement;

    const head1 = {
      closest: (sel: string) => (sel === "svg" ? svg : null),
      getBoundingClientRect: () => ({
        left: 90,
        top: 150,
        right: 110,
        bottom: 170,
        width: 20,
        height: 20,
      }),
    };
    const head2 = {
      closest: (sel: string) => (sel === "svg" ? svg : null),
      getBoundingClientRect: () => ({
        left: 210,
        top: 310,
        right: 230,
        bottom: 330,
        width: 20,
        height: 20,
      }),
    };

    const group1 = { querySelector: (sel: string) => (sel === ".vf-notehead" ? head1 : null) };
    const group2 = { querySelector: (sel: string) => (sel === ".vf-notehead" ? head2 : null) };

    const mount = {
      contains: (node: unknown) => node === group1 || node === group2,
    } as unknown as HTMLElement;

    const stepsData = [
      {
        realValue: 0, // 0 quarters -> 0.0s
        measureIndex: 0,
        gNotes: [
          {
            sourceNote: {
              halfTone: 48, // MIDI 60 (C4)
              isRest: () => false,
              ParentStaff: { idInMusicSheet: 0 },
            },
            getSVGGElement: () => group1,
          },
          {
            sourceNote: {
              halfTone: 0,
              isRest: () => true, // rests must be skipped
              ParentStaff: { idInMusicSheet: 1 },
            },
            getSVGGElement: () => group1,
          },
        ],
      },
      {
        realValue: 0.5, // 2 quarters -> 1.0s @ 120 BPM
        measureIndex: 0,
        gNotes: [
          {
            sourceNote: {
              halfTone: 36, // MIDI 48 (C3)
              isRest: () => false,
              ParentStaff: { idInMusicSheet: 1 },
            },
            getSVGGElement: () => group2,
          },
        ],
      },
    ];

    let cursorIdx = 0;
    const hideSpy = vi.fn();
    const mockOsmd = {
      cursor: {
        reset: () => {
          cursorIdx = 0;
        },
        next: () => {
          cursorIdx += 1;
        },
        hide: hideSpy,
        GNotesUnderCursor: () => stepsData[cursorIdx]?.gNotes ?? [],
        get Iterator() {
          const item = stepsData[cursorIdx];
          return {
            EndReached: cursorIdx >= stepsData.length,
            CurrentSourceTimestamp: item ? { RealValue: item.realValue } : undefined,
            CurrentMeasureIndex: item?.measureIndex,
          };
        },
      },
    } as unknown as OpenSheetMusicDisplay;

    const measure: EngravedMeasureBox = {
      ...createMockMeasureBox(),
      svg,
    };
    const timeline = TempoTimeline.fromTempoMap([], 120);

    const result = locateOsmdNoteheads(mockOsmd, mount, timeline, [measure]);
    expect(result.reason).toBeNull();
    expect(hideSpy).toHaveBeenCalledTimes(1);
    expect(result.noteheads).toHaveLength(2);

    expect(result.noteheads[0]).toMatchObject({
      midi: 60,
      staff: "treble",
      quarterPos: 0,
      timeSeconds: 0,
      measureNumber: 1,
      cx: 45, // ((90+110)/2 - 10)/2 = 45
      cy: 70, // ((150+170)/2 - 20)/2 = 70
      rx: 5,
      ry: 5,
    });
    expect(result.noteheads[1]).toMatchObject({
      midi: 48,
      staff: "bass",
      quarterPos: 2,
      timeSeconds: 1,
      measureNumber: 1,
      cx: 105,
      cy: 150,
      rx: 5,
      ry: 5,
    });
  });
});
