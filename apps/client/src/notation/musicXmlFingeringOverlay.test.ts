import { describe, expect, it } from "vitest";
import { parseXmlDocument } from "../import/xmlDom";
import { applyFingeringOverlayToMusicXml } from "./musicXmlFingeringOverlay";
import type { SparseFingeringNote } from "./sparseFingering";
import { TempoTimeline } from "./tempoTimeline";

const SAMPLE_PIANO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list>
    <score-part id="P1">
      <part-name>Piano</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
      </attributes>
      <note>
        <pitch><step>C</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
        <notations>
          <technical><fingering>1</fingering></technical>
        </notations>
      </note>
      <note>
        <pitch><step>D</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>E</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>F</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <tie type="start"/>
        <staff>1</staff>
        <notations><tied type="start"/></notations>
      </note>
    </measure>
    <measure number="2">
      <note>
        <pitch><step>F</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <tie type="stop"/>
        <staff>1</staff>
        <notations><tied type="stop"/></notations>
      </note>
      <note>
        <pitch><step>G</step><octave>4</octave></pitch>
        <duration>12</duration>
        <voice>1</voice>
        <type>half</type>
        <dot/>
        <staff>1</staff>
      </note>
    </measure>
  </part>
</score-partwise>`;

const SAMPLE_NOTES: SparseFingeringNote[] = [
  // 120 BPM => 1 quarter = 0.5s
  { noteId: "n0", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 5 }, // authored=1 must win!
  { noteId: "n1", pitch: 62, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
  { noteId: "n2", pitch: 64, startSeconds: 1.0, endSeconds: 1.5, hand: "right", finger: 3 },
  { noteId: "n3", pitch: 65, startSeconds: 1.5, endSeconds: 2.5, hand: "right", finger: 1 }, // thumb-under on F4, tied across barline
  { noteId: "n4", pitch: 67, startSeconds: 2.5, endSeconds: 4.0, hand: "right", finger: 2 },
];

describe("applyFingeringOverlayToMusicXml", () => {
  it("computes exact measureSpans using TempoTimeline and preserves original XML in off mode", () => {
    const timeline = TempoTimeline.fromTempoMap(
      [
        { timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 }, // 120 BPM
        { timeSeconds: 2.0, microsecondsPerQuarterNote: 1_000_000, eventOrdinal: 1 }, // 60 BPM
      ],
      120,
    );

    const result = applyFingeringOverlayToMusicXml(
      SAMPLE_PIANO_XML,
      SAMPLE_NOTES,
      timeline,
      "off",
    );

    expect(result.ok).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.xml).toBe(SAMPLE_PIANO_XML);
    expect(result.appliedCount).toBe(0);
    expect(result.authoredCount).toBe(1);
    expect(result.noteEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ measureNumber: 1, quarterPos: 0, midi: 60, staff: "treble", authoredFinger: 1 }),
        expect.objectContaining({ measureNumber: 1, quarterPos: 3, midi: 65, tieStart: true, tieStop: false }),
        expect.objectContaining({ measureNumber: 2, quarterPos: 4, midi: 65, tieStop: true }),
      ]),
    );
    expect(result.measureSpans).toEqual([
      { number: 1, startQuarters: 0, endQuarters: 4, startSeconds: 0, endSeconds: 2 },
      { number: 2, startQuarters: 4, endQuarters: 8, startSeconds: 2, endSeconds: 6 },
    ]);
  });

  it("injects only key fingerings in key mode, skips tie-stop continuations, and never overwrites authored fingerings", () => {
    const timeline = TempoTimeline.fromTempoMap([], 120);
    // Input note n0 has finger=5, while XML has authored <fingering>1</fingering>
    // Also n3 (F4) has thumb-under finger=1 (shown in key mode), while D4/E4/G4 are normal steps (hidden in key mode)
    const notesForKey: SparseFingeringNote[] = [
      { noteId: "n0", pitch: 60, startSeconds: 0.0, endSeconds: 0.5, hand: "right", finger: 1 },
      { noteId: "n1", pitch: 62, startSeconds: 0.5, endSeconds: 1.0, hand: "right", finger: 2 },
      { noteId: "n2", pitch: 64, startSeconds: 1.0, endSeconds: 1.5, hand: "right", finger: 3 },
      { noteId: "n3", pitch: 65, startSeconds: 1.5, endSeconds: 2.5, hand: "right", finger: 1 },
      { noteId: "n4", pitch: 67, startSeconds: 2.5, endSeconds: 4.0, hand: "right", finger: 2 },
    ];

    const result = applyFingeringOverlayToMusicXml(
      SAMPLE_PIANO_XML,
      notesForKey,
      timeline,
      "key",
    );

    expect(result.ok).toBe(true);
    expect(result.authoredCount).toBe(1);
    expect(result.appliedCount).toBe(1); // Only F4 thumb-under injected

    // Ensure resulting XML parses cleanly
    const parsed = parseXmlDocument(result.xml);
    const fingerings = parsed.findAll("fingering").map((f) => ({
      text: f.text.trim(),
      color: f.getAttribute("color"),
    }));
    expect(fingerings).toEqual([
      { text: "1", color: null }, // original authored fingering preserved untouched
      { text: "1", color: "#d97706" }, // computed thumb-under injected inside existing <notations>
    ]);
  });

  it("injects all non-authored, non-tie-stop fingerings in all mode without overwriting authored ones", () => {
    const timeline = TempoTimeline.fromTempoMap([], 120);
    const result = applyFingeringOverlayToMusicXml(
      SAMPLE_PIANO_XML,
      SAMPLE_NOTES,
      timeline,
      "all",
    );

    expect(result.ok).toBe(true);
    expect(result.authoredCount).toBe(1);
    expect(result.appliedCount).toBe(4); // D4, E4, F4 (tie-start), G4; C4 authored kept, F4 tie-stop skipped

    const parsed = parseXmlDocument(result.xml);
    const fingerings = parsed.findAll("fingering").map((f) => f.text.trim());
    // C4 keeps authored "1" (NOT overridden by n0.finger=5), then D4=2, E4=3, F4=1, G4=2
    expect(fingerings).toEqual(["1", "2", "3", "1", "2"]);
  });

  it("fails closed with repeats-not-linear when score contains repeat or ending barlines", () => {
    const repeatXml = SAMPLE_PIANO_XML.replace(
      "</measure>",
      '      <barline location="right"><repeat direction="backward"/></barline>\n    </measure>',
    );
    const timeline = TempoTimeline.fromTempoMap([], 120);
    const result = applyFingeringOverlayToMusicXml(
      repeatXml,
      SAMPLE_NOTES,
      timeline,
      "key",
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("repeats-not-linear");
    expect(result.measureSpans).toEqual([]);
    expect(result.xml).toBe(repeatXml);

    const endingXml = SAMPLE_PIANO_XML.replace(
      "</measure>",
      '      <barline location="right"><ending number="1" type="stop"/></barline>\n    </measure>',
    );
    const endingResult = applyFingeringOverlayToMusicXml(
      endingXml,
      SAMPLE_NOTES,
      timeline,
      "all",
    );
    expect(endingResult.ok).toBe(false);
    expect(endingResult.reason).toBe("repeats-not-linear");
  });

  it("handles out-of-range numeric XML entities and excessive nesting depth safely", () => {
    const timeline = TempoTimeline.fromTempoMap([], 120);
    const entityXml = SAMPLE_PIANO_XML.replace("<part-name>Piano</part-name>", "<part-name>Piano &#9999999;</part-name>");
    const entityResult = applyFingeringOverlayToMusicXml(entityXml, SAMPLE_NOTES, timeline, "all");
    expect(entityResult.ok).toBe(true);

    const deepXml = `${"<a>".repeat(300)}x${"</a>".repeat(300)}`;
    const deepResult = applyFingeringOverlayToMusicXml(deepXml, SAMPLE_NOTES, timeline, "all");
    expect(deepResult.ok).toBe(false);
    expect(deepResult.reason).toBe("malformed-musicxml");
  });
});
