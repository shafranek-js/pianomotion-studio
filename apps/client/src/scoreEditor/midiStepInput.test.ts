import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MidiStepInputController,
  type StepInputEditorApi,
  type StepInputScoreLike,
  type StepInputSelectionLike,
} from "./midiStepInput";

interface RecordedCall {
  method: string;
  args: unknown[];
}

function createFakeApi(options: {
  keySignature?: string;
  timeSignature?: string;
  stavesCount?: number;
  initialMeasures?: number;
  overflowFirstAdd?: boolean;
} = {}) {
  const calls: RecordedCall[] = [];
  const stavesCount = options.stavesCount ?? 2;
  const initialMeasures = options.initialMeasures ?? 2;

  const score: {
    keySignature: string;
    timeSignature: string;
    staves: Array<{
      measures: Array<{
        events: Array<{ id: string; duration: string; dotted: boolean; isRest?: boolean }>;
      }>;
    }>;
  } = {
    keySignature: options.keySignature ?? "C",
    timeSignature: options.timeSignature ?? "4/4",
    staves: Array.from({ length: stavesCount }, () => ({
      measures: Array.from({ length: initialMeasures }, () => ({ events: [] })),
    })),
  };

  let selection: StepInputSelectionLike = { staffIndex: 0, measureIndex: 0, eventId: null };
  let lastOk = true;
  let lastResult: { code?: string; message?: string } = {};
  let overflowPending = Boolean(options.overflowFirstAdd);

  const api: StepInputEditorApi = {
    get ok() {
      return lastOk;
    },
    get result() {
      return lastResult;
    },
    getScore(): StepInputScoreLike {
      return score;
    },
    getSelection(): StepInputSelectionLike {
      return selection;
    },
    select(measureIndex: number, staffIndex = 0, eventIndex = 0) {
      calls.push({ method: "select", args: [measureIndex, staffIndex, eventIndex] });
      const ev = score.staves[staffIndex]?.measures[measureIndex]?.events[eventIndex] ?? null;
      selection = { staffIndex, measureIndex, eventId: ev?.id ?? null };
      lastOk = true;
      return this;
    },
    selectAtQuant(measureIndex: number, quant: number, staffIndex = 0) {
      calls.push({ method: "selectAtQuant", args: [measureIndex, quant, staffIndex] });
      selection = { staffIndex, measureIndex, eventId: null };
      lastOk = true;
      return this;
    },
    selectById(eventId: string) {
      calls.push({ method: "selectById", args: [eventId] });
      selection = { ...selection, eventId };
      lastOk = true;
      return this;
    },
    move(direction: "left" | "right" | "up" | "down") {
      calls.push({ method: "move", args: [direction] });
      if (direction === "right") {
        selection = { ...selection, eventId: null };
      }
      lastOk = true;
      return this;
    },
    addNote(pitch: string, duration = "quarter", dotted = false, opts?: { mode?: "overwrite" | "insert" }) {
      calls.push({ method: "addNote", args: [pitch, duration, dotted, opts] });
      if (overflowPending) {
        overflowPending = false;
        lastOk = false;
        lastResult = { code: "MEASURE_FULL", message: "Measure full" };
        return this;
      }
      const m = score.staves[selection.staffIndex]!.measures[selection.measureIndex ?? 0]!;
      const id = `ev-${calls.length}`;
      m.events.push({ id, duration, dotted });
      // Match real RiffScore: addNote advances selection to the next event (or null append cursor)
      selection = { ...selection, eventId: null };
      lastOk = true;
      lastResult = {};
      return this;
    },
    addTone(pitch: string) {
      calls.push({ method: "addTone", args: [pitch] });
      if (!selection.eventId) {
        lastOk = false;
        lastResult = { code: "NO_SELECTION", message: "No event selected to add tone to" };
        return this;
      }
      lastOk = true;
      return this;
    },
    addRest(duration = "quarter", dotted = false) {
      calls.push({ method: "addRest", args: [duration, dotted] });
      lastOk = true;
      return this;
    },
    addMeasure(atIndex?: number) {
      calls.push({ method: "addMeasure", args: [atIndex] });
      for (const staff of score.staves) {
        staff.measures.push({ events: [] });
      }
      lastOk = true;
      return this;
    },
    beginTransaction() {
      calls.push({ method: "beginTransaction", args: [] });
      return this;
    },
    commitTransaction(label?: string) {
      calls.push({ method: "commitTransaction", args: [label] });
      return this;
    },
  };

  return { api, calls, score };
}

describe("MidiStepInputController", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("groups simultaneous MIDI noteOn hits within 50ms into a single atomic chord transaction", () => {
    const { api, calls } = createFakeApi({ keySignature: "F" });
    const committed = vi.fn();
    const controller = new MidiStepInputController({
      getApi: () => api,
      config: { enabled: true, handRouting: "treble", duration: "quarter", dotted: false, chordWindowMs: 50 },
      onCommitted: committed,
    });

    // Press F major triad + Bb4 (spelled Bb4 in F major!) within 20ms
    controller.handleMidiEvent({ type: "noteOn", pitch: 65, velocity: 90, timestampMs: 100 });
    vi.advanceTimersByTime(15);
    controller.handleMidiEvent({ type: "noteOn", pitch: 69, velocity: 88, timestampMs: 115 });
    controller.handleMidiEvent({ type: "noteOn", pitch: 70, velocity: 85, timestampMs: 120 });
    // NoteOff and zero-velocity noteOn must be ignored
    controller.handleMidiEvent({ type: "noteOff", pitch: 65, velocity: 0, timestampMs: 125 });
    controller.handleMidiEvent({ type: "noteOn", pitch: 72, velocity: 0, timestampMs: 126 });

    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(50);

    expect(calls.map((c) => c.method)).toEqual([
      "beginTransaction",
      "select",
      "addNote",
      "select",
      "addTone",
      "addTone",
      "move",
      "commitTransaction",
    ]);
    expect(calls[2]!.args).toEqual(["F4", "quarter", false, { mode: "overwrite" }]);
    expect(calls[4]!.args).toEqual(["A4"]);
    expect(calls[5]!.args).toEqual(["Bb4"]);
    expect(api.ok).toBe(true);
    expect(committed).toHaveBeenCalledWith({ pitches: ["F4", "A4", "Bb4"], staffIndices: [0] });
    controller.dispose();
  });

  it("splits two-hand MIDI chords across treble (staff 0) and bass (staff 1) around C4 in split mode", () => {
    const { api, calls, score } = createFakeApi({ keySignature: "C", stavesCount: 2 });
    const controller = new MidiStepInputController({
      getApi: () => api,
      config: { enabled: true, handRouting: "split", splitPitch: 60, duration: "half", dotted: true, chordWindowMs: 40 },
    });

    // LH: C3 (48) + G3 (55); RH: C4 (60) + E4 (64)
    controller.handleMidiEvent({ type: "noteOn", pitch: 48, velocity: 80, timestampMs: 10 });
    controller.handleMidiEvent({ type: "noteOn", pitch: 55, velocity: 80, timestampMs: 15 });
    controller.handleMidiEvent({ type: "noteOn", pitch: 60, velocity: 90, timestampMs: 20 });
    controller.handleMidiEvent({ type: "noteOn", pitch: 64, velocity: 90, timestampMs: 22 });
    vi.advanceTimersByTime(45);

    const addNotes = calls.filter((c) => c.method === "addNote");
    const addTones = calls.filter((c) => c.method === "addTone");
    expect(addNotes.map((n) => n.args[0])).toEqual(["C4", "C3"]);
    expect(addTones.map((t) => t.args[0])).toEqual(["E4", "G3"]);
    expect(score.staves[0]!.measures[0]!.events).toHaveLength(1);
    expect(score.staves[1]!.measures[0]!.events).toHaveLength(1);
    controller.dispose();
  });

  it("rolls over to the next measure and auto-appends measures when the last measure is full", () => {
    const { api, calls, score } = createFakeApi({ initialMeasures: 1, overflowFirstAdd: true });
    const controller = new MidiStepInputController({
      getApi: () => api,
      config: { enabled: true, handRouting: "treble", duration: "quarter", dotted: false, chordWindowMs: 0 },
    });

    controller.handleMidiEvent({ type: "noteOn", pitch: 67, velocity: 92, timestampMs: 10 });
    expect(score.staves[0]!.measures.length).toBe(2);
    expect(calls.some((c) => c.method === "addMeasure")).toBe(true);
    expect(score.staves[0]!.measures[1]!.events).toHaveLength(1);
    controller.dispose();
  });

  it("does nothing when disabled", () => {
    const { api, calls } = createFakeApi();
    const controller = new MidiStepInputController({
      getApi: () => api,
      config: { enabled: false, chordWindowMs: 0 },
    });
    controller.handleMidiEvent({ type: "noteOn", pitch: 60, velocity: 100, timestampMs: 0 });
    expect(calls).toHaveLength(0);
    controller.dispose();
  });
});
