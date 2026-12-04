import { describe, expect, it } from "vitest";
import type { EngravedNoteheadAnchor } from "./osmdGeometry";
import {
  bindOriginalXmlNoteEvents,
  bindRenderedNoteheads,
  buildGeneratedNoteheadBindings,
  collectStaffDocumentNoteIdentities,
  type NoteheadBinding,
} from "./noteheadBindings";
import { buildStaffNotation } from "./staffNotationBuilder";
import { TempoTimeline } from "./tempoTimeline";

const SVG = { tagName: "svg" } as unknown as SVGSVGElement;

function makeAnchor(overrides: Partial<EngravedNoteheadAnchor> = {}): EngravedNoteheadAnchor {
  return {
    id: "nh-1",
    timeSeconds: 0,
    quarterPos: 0,
    midi: 60,
    staff: "treble",
    measureNumber: 1,
    svg: SVG,
    cx: 20,
    cy: 30,
    rx: 5,
    ry: 4,
    ...overrides,
  };
}

function makeHeadElement() {
  const attributes = new Map<string, string>();
  return {
    attributes,
    element: {
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    } as unknown as Element,
  };
}

describe("strict notehead bindings", () => {
  it("maps generated notation by exact quantized event and disables every tied note", () => {
    const model = buildStaffNotation(
      [
        { noteId: "plain", pitch: 60, startSeconds: 0, endSeconds: 0.5, hand: "right", finger: 1 },
        { noteId: "tied", pitch: 65, startSeconds: 0.5, endSeconds: 3.5, hand: "right", finger: 5 },
      ],
      { bpm: 120, beatsPerBar: 4, beatType: 4, quantizationMode: "sixteenth" },
    );

    const bindings = buildGeneratedNoteheadBindings(model);
    const plain = bindings.find((binding) => binding.noteId === "plain");
    const tied = bindings.filter((binding) => binding.noteId === "tied");
    expect(plain).toMatchObject({ measureNumber: 1, quarterPos: 0, midi: 60, staff: "treble", editable: true });
    expect(tied.length).toBeGreaterThan(1);
    expect(tied.every((binding) => !binding.editable)).toBe(true);
    expect(collectStaffDocumentNoteIdentities(model)).toContainEqual({
      noteId: "tied",
      midi: 65,
      startSeconds: 0.5,
      hand: "right",
      editable: false,
    });
  });

  it("binds original XML events one-to-one and preserves authored digits", () => {
    const bindings = bindOriginalXmlNoteEvents(
      [
        { measureNumber: 7, quarterPos: 0, midi: 60, staff: "treble", tieStart: false, tieStop: false, authoredFinger: 3 },
        { measureNumber: 7, quarterPos: 1, midi: 60, staff: "treble", tieStart: false, tieStop: false },
      ],
      [{ noteId: "doc-c4", midi: 60, startSeconds: 0, hand: "right", editable: true }],
      TempoTimeline.fromTempoMap([], 120),
    );

    expect(bindings).toEqual([
      { measureNumber: 7, quarterPos: 0, midi: 60, staff: "treble", noteId: "doc-c4", editable: true, authoredFinger: 3 },
      { measureNumber: 7, quarterPos: 1, midi: 60, staff: "treble", noteId: null, editable: false, authoredFinger: null },
    ]);
  });

  it("rejects duplicate XML or document candidates instead of selecting by order", () => {
    const event = { measureNumber: 1, quarterPos: 0, midi: 60, staff: "treble" as const, tieStart: false, tieStop: false };
    const timeline = TempoTimeline.fromTempoMap([], 120);
    const duplicatedEvents = bindOriginalXmlNoteEvents(
      [event, event],
      [{ noteId: "doc-c4", midi: 60, startSeconds: 0, hand: "right", editable: true }],
      timeline,
    );
    const duplicatedNotes = bindOriginalXmlNoteEvents(
      [event],
      [
        { noteId: "doc-c4-a", midi: 60, startSeconds: 0, hand: "right", editable: true },
        { noteId: "doc-c4-b", midi: 60, startSeconds: 0, hand: "right", editable: true },
      ],
      timeline,
    );

    expect(duplicatedEvents.every((binding) => binding.noteId === null)).toBe(true);
    expect(duplicatedNotes[0]?.noteId).toBeNull();
  });

  it("adds pitch hooks to unique rendered heads and note IDs only to editable heads", () => {
    const attrs = makeHeadElement();
    const anchor = makeAnchor({ headElement: attrs.element });
    const bindings: NoteheadBinding[] = [
      { measureNumber: 1, quarterPos: 0, midi: 60, staff: "treble", noteId: "doc-c4", editable: true },
    ];
    const [bound] = bindRenderedNoteheads([anchor], bindings);
    expect(bound).toMatchObject({ noteId: "doc-c4", editable: true });
    expect(attrs.attributes).toEqual(new Map([["data-pm-note-pitch", "60"], ["data-pm-note-id", "doc-c4"]]));

    const [unproven] = bindRenderedNoteheads([makeAnchor({ headElement: attrs.element })], []);
    expect(unproven).toMatchObject({ noteId: null, editable: false });
    expect(attrs.attributes).toEqual(new Map([["data-pm-note-pitch", "60"]]));
  });

  it("invalidates two OSMD source heads that share the same physical geometry", () => {
    const attrs = makeHeadElement();
    const anchors = [
      makeAnchor({ id: "nh-1", headElement: attrs.element }),
      makeAnchor({ id: "nh-2", headElement: attrs.element }),
    ];
    const bindings: NoteheadBinding[] = [
      { measureNumber: 1, quarterPos: 0, midi: 60, staff: "treble", noteId: "doc-c4", editable: true },
    ];
    const bound = bindRenderedNoteheads(anchors, bindings);

    expect(bound.every((head) => head.noteId === null && !head.editable)).toBe(true);
    expect(attrs.attributes.size).toBe(0);
  });
});
