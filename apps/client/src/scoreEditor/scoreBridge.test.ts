import { describe, expect, it } from "vitest";
import {
  compileEditedScoreToMidi,
  createBlankPianoScoreXml,
  normalizeRiffScoreMusicXml,
  prepareMusicXmlForRiffScore,
  spellMidiPitchForKey,
} from "./scoreBridge";
import { pitchNameToMidi } from "./riffscoreToneBridge";

describe("scoreBridge", () => {
  it("spells MIDI pitches with sharps or flats according to the key signature", () => {
    expect(spellMidiPitchForKey(60, "C")).toBe("C4");
    expect(spellMidiPitchForKey(70, "F")).toBe("Bb4");
    expect(spellMidiPitchForKey(70, "Bb")).toBe("Bb4");
    expect(spellMidiPitchForKey(66, "G")).toBe("F#4");
    expect(spellMidiPitchForKey(63, "Eb")).toBe("Eb4");
    expect(spellMidiPitchForKey(63, "E")).toBe("D#4");
  });

  it("converts pitch names and frequencies accurately in pitchNameToMidi", () => {
    expect(pitchNameToMidi("C4")).toBe(60);
    expect(pitchNameToMidi("A4")).toBe(69);
    expect(pitchNameToMidi("F#5")).toBe(78);
    expect(pitchNameToMidi("Bb3")).toBe(58);
    expect(pitchNameToMidi(440)).toBe(69);
    expect(pitchNameToMidi("invalid")).toBeNull();
  });

  it("injects <sound tempo> when preparing serialized MIDI MusicXML without tempo", () => {
    const xmlNoTempo = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
    </measure>
  </part>
</score-partwise>`;

    const prepared = prepareMusicXmlForRiffScore(xmlNoTempo, 114);
    expect(prepared).toContain('<sound tempo="114"/>');
    expect(prepared).toContain("<per-minute>114</per-minute>");

    // Preserves existing tempo without duplicating
    const alreadyHasTempo = prepareMusicXmlForRiffScore(prepared, 90);
    expect(alreadyHasTempo).toContain('<sound tempo="114"/>');
    expect(alreadyHasTempo).not.toContain('<sound tempo="90"/>');
  });

  it("normalizes RiffScore MusicXML by inserting explicit <voice> tags per staff and compiles to canonical MIDI", () => {
    const riffScoreLikeXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>My Etude</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <key><fifths>0</fifths><mode>major</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction><sound tempo="108"/></direction>
      <note>
        <pitch><step>C</step><octave>4</octave></pitch>
        <duration>4</duration>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <chord/>
        <pitch><step>E</step><octave>4</octave></pitch>
        <duration>4</duration>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <rest/>
        <duration>12</duration>
        <type>half</type>
        <dot/>
        <staff>1</staff>
      </note>
      <backup><duration>16</duration></backup>
      <note>
        <pitch><step>C</step><octave>3</octave></pitch>
        <duration>16</duration>
        <type>whole</type>
        <staff>2</staff>
      </note>
    </measure>
  </part>
</score-partwise>`;

    const normalized = normalizeRiffScoreMusicXml(riffScoreLikeXml);
    expect(normalized).toContain("<voice>1</voice>");
    expect(normalized).toContain("<voice>2</voice>");

    const compiled = compileEditedScoreToMidi(riffScoreLikeXml, "Fallback");
    expect(compiled.title).toBe("My Etude");
    expect(compiled.noteCount).toBe(3);
    expect(compiled.midiBytes.byteLength).toBeGreaterThan(32);

    const allNotes = compiled.canonicalScore.tracks.flatMap((t) =>
      t.notes.map((n) => ({ pitch: n.pitch, hand: n.hand })),
    );
    expect(allNotes).toContainEqual({ pitch: 60, hand: "right" });
    expect(allNotes).toContainEqual({ pitch: 64, hand: "right" });
    expect(allNotes).toContainEqual({ pitch: 48, hand: "left" });
  });

  it("rejects blank scores with no playable notes on compile", () => {
    const blank = createBlankPianoScoreXml({ title: "Blank", bpm: 100, measures: 4 });
    expect(blank).toContain("<staves>2</staves>");
    expect(blank).toContain('<sound tempo="100"/>');
    expect(() => compileEditedScoreToMidi(blank)).toThrow(/no playable notes/i);
  });
});
