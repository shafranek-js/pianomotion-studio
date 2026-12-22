import type { Note } from "@handthesia/contracts";
import { describe, expect, it, vi } from "vitest";
import { parseMusicXmlToCanonicalScore } from "../import/musicXmlImporter";
import {
  advanceTempoRamp,
  createInitialTempoRampState,
  type GradedNoteEvent,
  type MeasureSpan,
  type PracticeRunSummary,
  type TempoRampConfig,
} from "./practiceScoring";
import {
  RealtimePracticeEngine,
  type RealtimePracticeLoopPassResult,
  type RealtimePracticeState,
} from "./realtimePracticeEngine";

function createNote(
  id: string,
  pitch: number,
  start: number,
  end: number,
  hand: "left" | "right" = "right",
  finger = 1,
): Note {
  return {
    noteId: id,
    trackId: "track-0",
    pitch,
    velocity: 80,
    startSeconds: start,
    endSeconds: end,
    hand,
    finger,
    glissando: false,
  };
}

function importMusicXmlNotes(xml: string): Note[] {
  const score = parseMusicXmlToCanonicalScore(xml);
  const ppq = score.ppq ?? 480;
  const secondsPerQuarter = 0.5; // The fixture uses the importer's default 120 BPM.
  return score.tracks.flatMap((track, trackIndex) =>
    track.notes.map((note, noteIndex) => {
      const startSeconds = note.startTick / ppq * secondsPerQuarter;
      const endSeconds = (note.startTick + note.durationTicks) / ppq * secondsPerQuarter;
      return createNote(
        `musicxml-${trackIndex}-${noteIndex}`,
        note.pitch,
        startSeconds,
        endSeconds,
        track.hand ?? note.hand ?? "right",
        note.finger ?? 1,
      );
    }),
  );
}

const MEASURES: MeasureSpan[] = [
  { measureNumber: 1, startSeconds: 0, endSeconds: 2 },
  { measureNumber: 2, startSeconds: 2, endSeconds: 4 },
];

describe("RealtimePracticeEngine", () => {
  it("runs count-in beats, accepts an early downbeat hit on the final count-in beat, and transitions to playing", () => {
    let clockMs = 1000;
    const notes: Note[] = [
      createNote("n1", 60, 0.0, 0.5, "right", 1),
      createNote("n2", 64, 1.0, 1.5, "right", 3),
    ];

    const countInBeats: Array<number | null> = [];
    const states: RealtimePracticeState[] = [];
    const graded: GradedNoteEvent[] = [];
    const wrongNotes: number[] = [];

    // 120 BPM @ 1.0x -> 500ms per beat, 4 beats = 2000ms count-in
    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "flow",
      bpm: 120,
      beatsPerBar: 4,
      speed: 1,
      countInEnabled: true,
      now: () => clockMs,
      onCountInBeat: (b) => countInBeats.push(b),
      onStateChange: (s) => states.push(s),
      onNoteGraded: (e) => graded.push(e),
      onWrongNote: (p) => wrongNotes.push(p),
    });

    engine.start();
    expect(engine.getState()).toBe("count_in");
    expect(countInBeats).toEqual([1]);

    // Pressing a key on beat 1 of count-in does not penalize or grade
    engine.noteOn(61);
    engine.noteOff(61);
    expect(wrongNotes).toEqual([]);
    expect(graded).toHaveLength(0);

    // Advance through beats 2, 3, 4
    clockMs += 500;
    engine.tick(clockMs);
    expect(countInBeats).toEqual([1, 2]);

    clockMs += 500;
    engine.tick(clockMs);
    expect(countInBeats).toEqual([1, 2, 3]);

    clockMs += 500;
    engine.tick(clockMs);
    expect(countInBeats).toEqual([1, 2, 3, 4]);

    // 60ms before downbeat (clockMs = 2940 -> 440ms into beat 4, 60ms remaining -> exact window is 80ms)
    clockMs += 440;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("count_in");

    engine.noteOn(60);
    expect(graded).toHaveLength(1);
    expect(graded[0]).toMatchObject({
      noteId: "n1",
      pitch: 60,
      grade: "exact",
      offsetMs: -60,
      measureNumber: 1,
    });

    // Finish final 60ms of count-in -> transitions to playing at t = 0.0
    clockMs += 60;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("playing");
    expect(countInBeats).toEqual([1, 2, 3, 4, null]);
    expect(states).toEqual(["count_in", "playing"]);

    engine.dispose();
  });

  it("grades exact, early, late, missed, and wrong notes accurately and completes run with PracticeRunSummary", () => {
    let clockMs = 0;
    // 120 BPM @ 1.0x -> exact = 80ms, tolerance = 225ms
    const notes: Note[] = [
      createNote("n1", 60, 0.5, 0.9, "right", 1), // hit exact (+20ms)
      createNote("n2", 62, 1.0, 1.4, "right", 2), // hit early (-120ms)
      createNote("n3", 64, 1.5, 1.9, "right", 3), // hit late (+150ms)
      createNote("n4", 65, 2.5, 2.9, "right", 4), // missed
    ];

    const graded: GradedNoteEvent[] = [];
    const wrongEvents: Array<{ pitch: number; time: number; measure: number }> = [];
    let summary: PracticeRunSummary | null = null;

    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "perform",
      bpm: 120,
      speed: 1,
      countInEnabled: false,
      now: () => clockMs,
      onNoteGraded: (e) => graded.push(e),
      onWrongNote: (pitch, time, measure) => wrongEvents.push({ pitch, time, measure }),
      onRunComplete: (s) => {
        summary = s;
      },
    });

    engine.start();
    expect(engine.getState()).toBe("playing");

    // n1 at 0.50s -> hit at 0.52s (+20ms => exact)
    clockMs = 520;
    engine.tick(clockMs);
    engine.noteOn(60);
    engine.noteOff(60);

    // n2 at 1.00s -> hit at 0.88s (-120ms => early)
    clockMs = 880;
    engine.tick(clockMs);
    engine.noteOn(62);
    engine.noteOff(62);

    // Wrong note at 1.20s (measure 1)
    clockMs = 1200;
    engine.tick(clockMs);
    engine.noteOn(61);
    engine.noteOff(61);

    // n3 at 1.50s -> hit at 1.65s (+150ms => late)
    clockMs = 1650;
    engine.tick(clockMs);
    engine.noteOn(64);
    engine.noteOff(64);

    // Advance past n4 tolerance (2.50 + 0.225 = 2.725s) -> n4 swept as missed
    clockMs = 2800;
    engine.tick(clockMs);
    expect(engine.getGradedNotes().get("n4")?.grade).toBe("missed");

    // Advance past pieceEndTime (2.9) + 0.35 = 3.25s -> completes run!
    clockMs = 3300;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("completed");
    expect(summary).not.toBeNull();
    expect(wrongEvents).toEqual([{ pitch: 61, time: 1.2, measure: 1 }]);
    expect(graded.map((e) => [e.noteId, e.grade])).toEqual([
      ["n1", "exact"],
      ["n2", "early"],
      ["n3", "late"],
      ["n4", "missed"],
    ]);

    expect(summary!).toMatchObject({
      mode: "perform",
      totalExpected: 4,
      hitCount: 3,
      exactCount: 1,
      earlyCount: 1,
      lateCount: 1,
      missedCount: 1,
      wrongCount: 1,
      // pitchAccuracy = 3 / (4 + 1) = 60%
      pitchAccuracyPercent: 60,
      // rhythmAccuracy = (1 + 2 * 0.5) / 4 = 50%
      rhythmAccuracyPercent: 50,
      // meanOffsetMs = (20 - 120 + 150) / 3 = 17
      meanOffsetMs: 17,
    });

    engine.dispose();
  });

  it("grades a fresh repeated attack after the MusicXML importer merges a tie", () => {
    let clockMs = 0;
    const xml = `
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1">
            <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
            <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><tie type="start"/><voice>1</voice></note>
          </measure>
          <measure number="2">
            <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><tie type="stop"/><voice>1</voice></note>
          </measure>
          <measure number="3">
            <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
          </measure>
        </part>
      </score-partwise>
    `;
    const notes = importMusicXmlNotes(xml);
    expect(notes).toHaveLength(2);
    expect(notes.map((note) => [note.startSeconds, note.endSeconds])).toEqual([
      [0, 4],
      [4, 4.5],
    ]);

    const onWrongNote = vi.fn();
    const graded: GradedNoteEvent[] = [];
    let summary: PracticeRunSummary | null = null;
    const engine = new RealtimePracticeEngine({
      notes,
      measures: [
        { measureNumber: 1, startSeconds: 0, endSeconds: 2 },
        { measureNumber: 2, startSeconds: 2, endSeconds: 4 },
        { measureNumber: 3, startSeconds: 4, endSeconds: 6 },
      ],
      mode: "flow",
      bpm: 120,
      countInEnabled: false,
      now: () => clockMs,
      onWrongNote,
      onNoteGraded: (event) => graded.push(event),
      onRunComplete: (s) => {
        summary = s;
      },
    });

    engine.start();
    engine.noteOn(60); // hit c-start at t=0
    engine.noteOff(60);

    // At the tie-chain end, the adjacent C4 is a new expected attack.
    clockMs = 4000;
    engine.tick(clockMs);
    engine.noteOn(60);
    expect(onWrongNote).not.toHaveBeenCalled();
    engine.noteOff(60);

    // Finish piece (end=4.5 -> complete at >= 4.85)
    clockMs = 5000;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("completed");
    // One tied chain and one following repeat are two expected attacks.
    expect(summary!).toMatchObject({
      totalExpected: 2,
      hitCount: 2,
      missedCount: 0,
      wrongCount: 0,
      pitchAccuracyPercent: 100,
    });
    expect(graded.map((event) => event.noteId)).toEqual([
      "musicxml-0-0",
      "musicxml-0-1",
    ]);
    engine.dispose();
  });

  it("plays companion hand automatically and stops voices on pause, seek, and dispose", () => {
    let clockMs = 0;
    const notes: Note[] = [
      createNote("r1", 60, 0.0, 1.0, "right", 1),
      createNote("l1", 48, 0.0, 0.6, "left", 5),
      createNote("l2", 52, 0.8, 1.8, "left", 3),
    ];

    const onPlayNote = vi.fn();
    const onStopNote = vi.fn();
    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "flow",
      handMode: "right",
      autoPlayOtherHand: true,
      countInEnabled: false,
      now: () => clockMs,
      onPlayNote,
      onStopNote,
    });

    engine.start();
    // l1 starts right at t = 0.0
    expect(onPlayNote).toHaveBeenCalledWith(48, 75, "realtime-companion-1");

    // Advance to 0.65s -> l1 released at 0.6s
    clockMs = 650;
    engine.tick(clockMs);
    expect(onStopNote).toHaveBeenCalledWith(48, "realtime-companion-1");

    // Advance to 0.85s -> l2 starts
    clockMs = 850;
    engine.tick(clockMs);
    expect(onPlayNote).toHaveBeenCalledWith(52, 75, "realtime-companion-2");

    // Pause immediately stops active companion voice l2
    engine.pause();
    expect(engine.getState()).toBe("paused");
    expect(onStopNote).toHaveBeenCalledWith(52, "realtime-companion-2");

    // Resume continues from 0.85s without replaying l2
    engine.resume();
    expect(engine.getState()).toBe("playing");
    clockMs = 950;
    engine.tick(clockMs);
    expect(onPlayNote).toHaveBeenCalledTimes(2);

    // Seek back to 0.0 allows l1 to trigger on next tick
    engine.seek(0.0);
    clockMs = 1000;
    engine.tick(clockMs);
    expect(onPlayNote).toHaveBeenCalledWith(48, 75, "realtime-companion-3");

    // Stop releases active companion voice and transitions to idle
    engine.stop();
    expect(engine.getState()).toBe("idle");
    expect(onStopNote).toHaveBeenCalledWith(48, "realtime-companion-3");

    engine.dispose();
  });

  it("stops a sustained companion voice at the loop boundary and retriggers it in the next pass", () => {
    let clockMs = 0;
    const onPlayNote = vi.fn();
    const onStopNote = vi.fn();
    const engine = new RealtimePracticeEngine({
      notes: [
        createNote("target", 60, 0, 0.4, "right", 1),
        createNote("companion", 48, 0.1, 0.6, "left", 5),
      ],
      measures: MEASURES,
      mode: "flow",
      handMode: "right",
      autoPlayOtherHand: true,
      countInEnabled: false,
      loopRange: { startSeconds: 0, endSeconds: 0.5 },
      now: () => clockMs,
      onPlayNote,
      onStopNote,
    });

    engine.start();
    clockMs = 200;
    engine.tick(clockMs);
    expect(onPlayNote).toHaveBeenCalledWith(48, 75, "realtime-companion-1");

    clockMs = 500;
    engine.tick(clockMs);
    expect(onStopNote).toHaveBeenCalledWith(48, "realtime-companion-1");

    clockMs = 600;
    engine.tick(clockMs);
    expect(onPlayNote).toHaveBeenCalledWith(48, 75, "realtime-companion-2");

    engine.dispose();
    expect(onStopNote).toHaveBeenCalledWith(48, "realtime-companion-2");
  });

  it("wraps A-B loops, emits clean/dirty onLoopPassComplete, and supports Tempo Ramp speed updates", () => {
    let clockMs = 0;
    const notes: Note[] = [
      createNote("before", 55, 0.0, 0.5, "right", 1),
      createNote("in1", 60, 1.0, 1.4, "right", 1),
      createNote("in2", 64, 1.5, 1.9, "right", 3),
      createNote("after", 67, 2.5, 3.0, "right", 5),
    ];

    const rampConfig: TempoRampConfig = {
      enabled: true,
      startSpeed: 0.8,
      targetSpeed: 1.0,
      stepSpeed: 0.1,
      requiredCleanPasses: 1,
    };
    let rampState = createInitialTempoRampState(rampConfig, 0.8);
    const passes: RealtimePracticeLoopPassResult[] = [];

    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "flow",
      bpm: 120,
      speed: rampState.currentSpeed,
      countInEnabled: false,
      loopRange: { startSeconds: 1.0, endSeconds: 2.0 },
      now: () => clockMs,
      onLoopPassComplete: (res) => {
        passes.push(res);
        const advanced = advanceTempoRamp(rampState, rampConfig, res.clean);
        rampState = advanced.nextState;
        if (advanced.speedChanged) {
          engine.setSpeed(rampState.currentSpeed);
        }
      },
    });

    engine.start();
    expect(engine.getCurrentTime()).toBe(1.0);

    // Pass 1 (clean): speed = 0.8 -> 0.5 musical seconds = 625ms real time
    engine.noteOn(60); // hit in1 at t = 1.0
    engine.noteOff(60);
    clockMs += 625; // currentTime = 1.5
    engine.tick(clockMs);
    engine.noteOn(64); // hit in2 at t = 1.5
    engine.noteOff(64);
    clockMs += 625; // currentTime hits 2.0 -> wraps to 1.0!
    engine.tick(clockMs);

    expect(passes).toHaveLength(1);
    expect(passes[0]!.clean).toBe(true);
    expect(passes[0]!.wrongInPass).toBe(0);
    expect(passes[0]!.gradedInPass).toHaveLength(2);
    // Tempo ramp bumped speed from 0.8 -> 0.9!
    expect(engine.getSpeed()).toBe(0.9);
    // Loop wrapped cleanly and cleared loop-window grading
    expect(engine.getCurrentTime()).toBeCloseTo(1.0, 5);
    expect(engine.getGradedNotes().size).toBe(0);

    // Pass 2 (dirty: skip in1 & in2) at speed 0.9 -> 1.0 musical second = 1112ms real time
    clockMs += 1112;
    engine.tick(clockMs);
    expect(passes).toHaveLength(2);
    expect(passes[1]!.clean).toBe(false);
    expect(passes[1]!.gradedInPass.every((e) => e.grade === "missed")).toBe(true);
    // Dirty pass keeps speed at 0.9
    expect(engine.getSpeed()).toBe(0.9);
    expect(engine.getState()).toBe("playing");

    engine.dispose();
  });

  it("defaults metronome to enabled in flow mode and disabled in perform mode, and emits active targets", () => {
    let clockMs = 0;
    const notes: Note[] = [
      createNote("n1", 60, 0.0, 0.4, "right", 1),
      createNote("n2", 64, 1.0, 1.4, "right", 3),
    ];

    const flowBeats: Array<[boolean, number]> = [];
    const targetSnapshots: Array<number[]> = [];
    const flowEngine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "flow",
      bpm: 120,
      beatsPerBar: 4,
      countInEnabled: false,
      now: () => clockMs,
      onMetronomeBeat: (accent, beatIndex) => flowBeats.push([accent, beatIndex]),
      onActiveTargetsChange: (targets) => targetSnapshots.push(Array.from(targets.keys())),
    });

    flowEngine.start();
    expect(flowBeats).toEqual([[true, 0]]);
    expect(targetSnapshots.at(-1)).toEqual([60]);

    clockMs = 500;
    flowEngine.tick(clockMs);
    expect(flowBeats).toEqual([[true, 0], [false, 1]]);

    clockMs = 1000;
    flowEngine.tick(clockMs);
    expect(flowBeats).toEqual([[true, 0], [false, 1], [false, 2]]);
    expect(targetSnapshots.at(-1)).toEqual([64]);
    flowEngine.dispose();

    // Perform mode defaults metronomeEnabled = false
    const performBeats: Array<[boolean, number]> = [];
    clockMs = 0;
    const performEngine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "perform",
      bpm: 120,
      countInEnabled: false,
      now: () => clockMs,
      onMetronomeBeat: (accent, beatIndex) => performBeats.push([accent, beatIndex]),
    });
    performEngine.start();
    clockMs = 1000;
    performEngine.tick(clockMs);
    expect(performBeats).toEqual([]);

    // Enabling metronome dynamically starts emitting subsequent beats
    performEngine.setMetronomeEnabled(true);
    clockMs = 1500;
    performEngine.tick(clockMs);
    expect(performBeats).toEqual([[false, 3]]);
    performEngine.dispose();
  });

  it("emits audible count-in clicks in Perform mode even when ongoing metronome is disabled", () => {
    let clockMs = 0;
    const notes: Note[] = [createNote("n1", 60, 0.0, 0.5, "right", 1)];
    const beats: Array<[boolean, number]> = [];
    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "perform",
      bpm: 120,
      beatsPerBar: 4,
      countInEnabled: true,
      metronomeEnabled: false,
      now: () => clockMs,
      onMetronomeBeat: (accent, beatIndex) => beats.push([accent, beatIndex]),
    });

    engine.start();
    expect(beats).toEqual([[true, 0]]);
    for (let i = 1; i <= 3; i += 1) {
      clockMs = i * 500;
      engine.tick(clockMs);
    }
    expect(beats).toEqual([[true, 0], [false, 1], [false, 2], [false, 3]]);

    // Entering playing mode must NOT emit ongoing metronome beats while metronomeEnabled is false
    clockMs = 2000;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("playing");
    clockMs = 3000;
    engine.tick(clockMs);
    expect(beats).toEqual([[true, 0], [false, 1], [false, 2], [false, 3]]);
    engine.dispose();
  });

  it("supports silentPlayback and latencyCompensationMs for acoustic microphone input in Perform mode", () => {
    let clockMs = 0;
    const onPlayNote = vi.fn();
    const graded: Array<{ pitch: number; grade: string; offsetMs: number | null }> = [];
    const notes: Note[] = [
      createNote("lh", 48, 1.0, 1.5, "left", 5),
      createNote("rh", 64, 1.0, 1.5, "right", 3),
    ];

    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "perform",
      handMode: "both",
      bpm: 120,
      countInEnabled: false,
      metronomeEnabled: false,
      now: () => clockMs,
      onPlayNote,
      onNoteGraded: (ev) => graded.push({ pitch: ev.pitch, grade: ev.grade, offsetMs: ev.offsetMs }),
    });

    engine.start();
    // Simulate acoustic mic delivering a two-hand chord 50 ms after the beat (would be borderline late without compensation)
    clockMs = 1050;
    engine.tick(clockMs);
    engine.noteOn(48, 85, { silentPlayback: true, latencyCompensationMs: 50 });
    engine.noteOn(64, 88, { silentPlayback: true, latencyCompensationMs: 50 });

    // Must never echo user's acoustic piano back out the speakers
    expect(onPlayNote).not.toHaveBeenCalled();
    expect(graded).toEqual([
      { pitch: 48, grade: "exact", offsetMs: 0 },
      { pitch: 64, grade: "exact", offsetMs: 0 },
    ]);
    engine.dispose();
  });
});

describe("Learn full-tempo eligibility", () => {
  it("rejects partial, edited and slowed runs until a fresh start", () => {
    const engine = new RealtimePracticeEngine({
      notes: [createNote("a", 60, 0, 0.4), createNote("b", 64, 1, 1.4)],
      measures: MEASURES,
      mode: "perform",
      bpm: 120,
      countInEnabled: false,
      now: () => 0,
    });
    engine.start();
    expect(engine.isFullTempoPass(2)).toBe(true);
    engine.pause();
    engine.resume();
    expect(engine.isFullTempoPass(2)).toBe(false);
    engine.start();
    expect(engine.isFullTempoPass(2)).toBe(true);
    expect(engine.isFullTempoPass(1)).toBe(false);
    engine.seek(0.5);
    expect(engine.isFullTempoPass(2)).toBe(false);
    engine.start(0.5);
    expect(engine.isFullTempoPass(2)).toBe(false);
    engine.start();
    engine.setSpeed(0.7);
    engine.setSpeed(1);
    expect(engine.isFullTempoPass(2)).toBe(false);
    engine.start();
    engine.setHandMode("right");
    engine.setHandMode("both");
    expect(engine.isFullTempoPass(2)).toBe(false);
    engine.start();
    expect(engine.isFullTempoPass(2)).toBe(true);
    engine.setLoopRange({ startSeconds: 0, endSeconds: 2 });
    expect(engine.isFullTempoPass(2)).toBe(false);
    engine.dispose();
  });
});

describe("RealtimePracticeEngine in-place measure updates", () => {
  it("preserves an active count-in when measure spans are updated in place", () => {
    let clockMs = 0;
    const notes: Note[] = [createNote("n1", 60, 0.0, 0.5, "right", 1)];
    const beats: Array<[boolean, number]> = [];
    const engine = new RealtimePracticeEngine({
      notes,
      measures: MEASURES,
      mode: "flow",
      bpm: 60,
      beatsPerBar: 4,
      countInEnabled: true,
      metronomeEnabled: true,
      now: () => clockMs,
      onMetronomeBeat: (accent, beatIndex) => beats.push([accent, beatIndex]),
    });

    engine.start(0);
    expect(engine.getState()).toBe("count_in");
    expect(beats).toEqual([[true, 0]]);

    // Simulates async studio layout preferences updating measure spans right after beat 1.
    engine.setMeasures(MEASURES.map((m) => ({ ...m })));
    expect(engine.getState()).toBe("count_in");

    for (let i = 1; i <= 3; i += 1) {
      clockMs = i * 1000;
      engine.tick(clockMs);
    }
    expect(beats).toEqual([[true, 0], [false, 1], [false, 2], [false, 3]]);

    clockMs = 4000;
    engine.tick(clockMs);
    expect(engine.getState()).toBe("playing");
    engine.dispose();
  });
});
