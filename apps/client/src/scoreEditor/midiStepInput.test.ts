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

interface FakeNote {
  id: string;
  pitch: string | null;
  tied?: boolean;
  isRest?: boolean;
}

interface FakeEvent {
  id: string;
  duration: string;
  dotted: boolean;
  isRest?: boolean;
  reserved?: boolean;
  tuplet?: { ratio: readonly [number, number] };
  notes: FakeNote[];
}

function createFakeApi(options: {
  keySignature?: string;
  timeSignature?: string;
  stavesCount?: number;
  initialMeasures?: number;
  overflowFirstAdd?: boolean;
  splitAtBeat4?: boolean;
} = {}) {
  const calls: RecordedCall[] = [];
  const stavesCount = options.stavesCount ?? 2;
  const initialMeasures = options.initialMeasures ?? 2;
  const score = {
    keySignature: options.keySignature ?? "C",
    timeSignature: options.timeSignature ?? "4/4",
    staves: Array.from({ length: stavesCount }, () => ({
      measures: Array.from({ length: initialMeasures }, () => ({ events: [] as FakeEvent[] })),
    })),
  };
  let selection: StepInputSelectionLike = {
    staffIndex: 0,
    measureIndex: 0,
    eventId: null,
    noteId: null,
  };
  let lastOk = true;
  let lastResult: { code?: string; message?: string } = {};
  let overflowPending = Boolean(options.overflowFirstAdd);
  let nextId = 0;

  const findEvent = (eventId: string) => {
    for (let measureIndex = 0; measureIndex < score.staves[selection.staffIndex]!.measures.length; measureIndex += 1) {
      const measure = score.staves[selection.staffIndex]!.measures[measureIndex]!;
      const event = measure.events.find((entry) => entry.id === eventId);
      if (event) return { event, measureIndex };
    }
    return null;
  };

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
      const event = score.staves[staffIndex]?.measures[measureIndex]?.events[eventIndex];
      selection = { staffIndex, measureIndex, eventId: event?.id ?? null, noteId: event?.notes[0]?.id ?? null };
      lastOk = true;
      return this;
    },
    selectAtQuant(measureIndex: number, quant: number, staffIndex = 0) {
      calls.push({ method: "selectAtQuant", args: [measureIndex, quant, staffIndex] });
      const events = score.staves[staffIndex]?.measures[measureIndex]?.events ?? [];
      const event = quant === 0 ? events[0] : undefined;
      selection = { staffIndex, measureIndex, eventId: event?.id ?? null, noteId: event?.notes[0]?.id ?? null };
      lastOk = true;
      return this;
    },
    selectById(eventId: string, noteId?: string) {
      calls.push({ method: "selectById", args: [eventId, noteId] });
      const event = findEvent(eventId);
      if (!event) {
        lastOk = false;
        lastResult = { code: "EVENT_NOT_FOUND", message: "Event not found" };
        return this;
      }
      selection = {
        ...selection,
        measureIndex: event.measureIndex,
        eventId,
        noteId: noteId ?? event.event.notes[0]?.id ?? null,
      };
      lastOk = true;
      lastResult = {};
      return this;
    },
    move(direction: "left" | "right" | "up" | "down") {
      calls.push({ method: "move", args: [direction] });
      if (direction === "right") selection = { ...selection, eventId: null, noteId: null };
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

      const staffIndex = selection.staffIndex;
      const targetMeasureIndex = selection.measureIndex ?? 0;
      if (options.splitAtBeat4 && duration === "half" && targetMeasureIndex === 0) {
        while (score.staves[staffIndex]!.measures.length < 2) this.addMeasure();
        const headId = `ev-${nextId++}`;
        const continuationId = `ev-${nextId++}`;
        score.staves[staffIndex]!.measures[0]!.events.push({
          id: headId,
          duration: "quarter",
          dotted: false,
          notes: [{ id: `${headId}-note`, pitch, tied: true }],
        });
        score.staves[staffIndex]!.measures[1]!.events.push({
          id: continuationId,
          duration: "quarter",
          dotted: false,
          notes: [{ id: `${continuationId}-note`, pitch, tied: false }],
        });
        selection = { staffIndex, measureIndex: 1, eventId: null, noteId: null };
      } else {
        const eventId = `ev-${nextId++}`;
        const event: FakeEvent = {
          id: eventId,
          duration,
          dotted,
          notes: [{ id: `${eventId}-note`, pitch, tied: false }],
        };
        const measureEvents = score.staves[staffIndex]!.measures[targetMeasureIndex]!.events;
        const selectedIndex = selection.eventId ? measureEvents.findIndex((entry) => entry.id === selection.eventId) : -1;
        if (selectedIndex >= 0) measureEvents[selectedIndex] = event;
        else measureEvents.push(event);
        selection = { staffIndex, measureIndex: targetMeasureIndex, eventId: null, noteId: null };
      }
      lastOk = true;
      lastResult = {};
      return this;
    },
    addTone(pitch: string) {
      calls.push({ method: "addTone", args: [pitch] });
      const found = selection.eventId ? findEvent(selection.eventId) : null;
      if (!found) {
        lastOk = false;
        lastResult = { code: "NO_SELECTION", message: "No event selected to add tone to" };
        return this;
      }
      const id = `${found.event.id}-tone-${found.event.notes.length}`;
      found.event.notes.push({ id, pitch, tied: false });
      selection = { ...selection, noteId: id };
      lastOk = true;
      lastResult = {};
      return this;
    },
    setTie(tied: boolean) {
      calls.push({ method: "setTie", args: [tied] });
      const found = selection.eventId ? findEvent(selection.eventId) : null;
      const note = found?.event.notes.find((entry) => entry.id === selection.noteId);
      if (!note) {
        lastOk = false;
        lastResult = { code: "NO_NOTE_SELECTED", message: "No note selected" };
        return this;
      }
      note.tied = tied;
      lastOk = true;
      lastResult = {};
      return this;
    },
    addRest(duration = "quarter", dotted = false) {
      calls.push({ method: "addRest", args: [duration, dotted] });
      lastOk = true;
      return this;
    },
    addMeasure(atIndex?: number) {
      calls.push({ method: "addMeasure", args: [atIndex] });
      for (const staff of score.staves) staff.measures.push({ events: [] });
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
    const { api, calls, score } = createFakeApi({ keySignature: "F" });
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

    expect(calls.filter((c) => c.method === "addNote").map((c) => c.args)).toEqual([
      ["F4", "quarter", false, { mode: "overwrite" }],
    ]);
    expect(calls.filter((c) => c.method === "addTone").map((c) => c.args[0])).toEqual(["A4", "Bb4"]);
    expect(calls.filter((c) => c.method === "beginTransaction")).toHaveLength(1);
    expect(calls.filter((c) => c.method === "commitTransaction")).toHaveLength(1);
    expect(score.staves[0]!.measures[0]!.events[0]!.notes.map((note) => note.pitch)).toEqual([
      "F4",
      "A4",
      "Bb4",
    ]);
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
    expect(score.staves[0]!.measures[0]!.events[0]!.notes.map((note) => note.pitch)).toEqual(["C4", "E4"]);
    expect(score.staves[1]!.measures[0]!.events[0]!.notes.map((note) => note.pitch)).toEqual(["C3", "G3"]);
    controller.dispose();
  });

  it("keeps chord tones tied across an overflow split and restores the cursor after the final fragment", () => {
    const { api, score } = createFakeApi({ stavesCount: 1, initialMeasures: 3, splitAtBeat4: true });
    const staff = score.staves[0]!;
    staff.measures[0]!.events.push(
      ...["A4", "D4", "F4"].map((pitch, index) => ({
        id: `before-${index}`,
        duration: "quarter",
        dotted: false,
        notes: [{ id: `before-${index}-note`, pitch, tied: false }],
      })),
    );
    staff.measures[2]!.events.push({
      id: "unrelated-root-pitch",
      duration: "quarter",
      dotted: false,
      notes: [{ id: "unrelated-root-note", pitch: "C5", tied: false }],
    });

    const controller = new MidiStepInputController({
      getApi: () => api,
      config: { enabled: true, handRouting: "treble", duration: "half", dotted: false, chordWindowMs: 50 },
    });
    controller.handleMidiEvent({ type: "noteOn", pitch: 72, velocity: 90, timestampMs: 0 }); // C5
    controller.handleMidiEvent({ type: "noteOn", pitch: 76, velocity: 90, timestampMs: 10 }); // E5
    controller.handleMidiEvent({ type: "noteOn", pitch: 79, velocity: 90, timestampMs: 20 }); // G5
    vi.advanceTimersByTime(50);

    const first = staff.measures[0]!.events[3]!;
    const continuation = staff.measures[1]!.events[0]!;
    expect(first.duration).toBe("quarter");
    expect(first.notes.map((note) => note.pitch)).toEqual(["C5", "E5", "G5"]);
    expect(first.notes.map((note) => note.tied)).toEqual([true, true, true]);
    expect(continuation.duration).toBe("quarter");
    expect(continuation.notes.map((note) => note.pitch)).toEqual(["C5", "E5", "G5"]);
    expect(continuation.notes.map((note) => note.tied)).toEqual([false, false, false]);
    expect(staff.measures[2]!.events[0]!.notes).toEqual([
      { id: "unrelated-root-note", pitch: "C5", tied: false },
    ]);

    controller.updateConfig({ duration: "quarter" });
    controller.handleMidiEvent({ type: "noteOn", pitch: 74, velocity: 90, timestampMs: 100 }); // D5
    vi.advanceTimersByTime(50);
    expect(staff.measures[1]!.events[1]!.notes.map((note) => note.pitch)).toEqual(["D5"]);
    expect(staff.measures[2]!.events[0]!.notes).toEqual([
      { id: "unrelated-root-note", pitch: "C5", tied: false },
    ]);
    controller.dispose();
  });

  it("uses tuplet-adjusted quants so nine eighth triplets leave the fourth beat available", () => {
    const { api, calls, score } = createFakeApi({ stavesCount: 1, initialMeasures: 2 });
    const triplets = Array.from({ length: 9 }, (_, position) => {
      const eventId = `triplet-${position}`;
      return {
        id: eventId,
        duration: "eighth",
        dotted: false,
        tuplet: {
          ratio: [3, 2] as const,
          groupSize: 3,
          position: position % 3,
          id: `group-${Math.floor(position / 3)}`,
        },
        notes: [{ id: `${eventId}-note`, pitch: "A4", tied: false }],
      };
    });
    score.staves[0]!.measures[0]!.events.push(...triplets);

    const controller = new MidiStepInputController({
      getApi: () => api,
      config: { enabled: true, handRouting: "treble", duration: "quarter", dotted: false, chordWindowMs: 0 },
    });
    controller.handleMidiEvent({ type: "noteOn", pitch: 72, velocity: 90, timestampMs: 0 }); // C5

    const firstMeasure = score.staves[0]!.measures[0]!;
    expect(firstMeasure.events).toHaveLength(10);
    expect(firstMeasure.events.slice(0, 9)).toEqual(triplets);
    expect(firstMeasure.events[9]!.notes.map((note) => note.pitch)).toEqual(["C5"]);
    expect(firstMeasure.events[9]!.duration).toBe("quarter");
    expect(score.staves[0]!.measures[1]!.events).toHaveLength(0);
    expect(calls.some((call) => call.method === "selectAtQuant")).toBe(false);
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
