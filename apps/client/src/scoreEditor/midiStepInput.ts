import type { MidiInputEvent } from "../midi";
import { spellMidiPitchForKey } from "./scoreBridge";

export type MidiHandRouting = "active" | "split" | "treble" | "bass";

export type StepDuration = "whole" | "half" | "quarter" | "eighth" | "sixteenth";

export interface StepInputScoreLike {
  keySignature?: string;
  timeSignature?: string;
  staves: ReadonlyArray<{
    measures: ReadonlyArray<{
      events: ReadonlyArray<{
        id: string;
        duration: string;
        dotted: boolean;
        isRest?: boolean;
        reserved?: boolean;
      }>;
    }>;
  }>;
}

export interface StepInputSelectionLike {
  staffIndex: number;
  measureIndex: number | null;
  eventId: string | null;
}

export interface StepInputEditorApi {
  readonly ok: boolean;
  readonly result?: { code?: string; message?: string };
  getScore(): StepInputScoreLike;
  getSelection(): StepInputSelectionLike;
  select(measureIndex: number, staffIndex?: number, eventIndex?: number, noteIndex?: number): this;
  selectAtQuant(measureIndex: number, quant: number, staffIndex?: number): this;
  selectById?(eventId: string, noteId?: string): this;
  move?(direction: "left" | "right" | "up" | "down"): this;
  addNote(
    pitch: string,
    duration?: string,
    dotted?: boolean,
    options?: { mode?: "overwrite" | "insert" },
  ): this;
  addTone(pitch: string): this;
  addRest(duration?: string, dotted?: boolean, options?: { mode?: "overwrite" | "insert" }): this;
  addMeasure(atIndex?: number): this;
  beginTransaction(): this;
  commitTransaction(label?: string): this;
}

export interface MidiStepInputConfig {
  enabled: boolean;
  handRouting: MidiHandRouting;
  /** Notes >= splitPitch go to treble (staff 0), notes < splitPitch go to bass (staff 1) in "split" mode. */
  splitPitch: number;
  duration: StepDuration;
  dotted: boolean;
  /** Simultaneous chord grouping window in milliseconds (default 50ms). */
  chordWindowMs?: number;
}

export const DEFAULT_MIDI_STEP_INPUT_CONFIG: MidiStepInputConfig = {
  enabled: true,
  handRouting: "split",
  splitPitch: 60, // Middle C (C4)
  duration: "quarter",
  dotted: false,
  chordWindowMs: 50,
};

const DURATION_QUANTS: Record<string, number> = {
  whole: 64,
  half: 32,
  quarter: 16,
  eighth: 8,
  sixteenth: 4,
  thirtysecond: 2,
};

function eventQuants(duration: string, dotted: boolean): number {
  const base = DURATION_QUANTS[duration] ?? 16;
  return dotted ? Math.round(base * 1.5) : base;
}

function measureCapacityQuants(timeSignature?: string): number {
  if (!timeSignature || timeSignature === "none") return 64;
  const [beatsStr, beatTypeStr] = timeSignature.split("/");
  const beats = Number.parseInt(beatsStr ?? "4", 10);
  const beatType = Number.parseInt(beatTypeStr ?? "4", 10);
  if (!Number.isFinite(beats) || !Number.isFinite(beatType) || beats <= 0 || beatType <= 0) {
    return 64;
  }
  return Math.round((beats * 64) / beatType);
}

/**
 * Computes the rhythmic start quant of the currently selected event, or the end quant
 * of the selected measure when no specific event is selected.
 */
function resolveCursorAnchor(
  score: StepInputScoreLike,
  selection: StepInputSelectionLike,
): { measureIndex: number; quant: number; activeStaffIndex: number } {
  const staffCount = score.staves.length;
  const activeStaffIndex =
    staffCount > 0 ? Math.max(0, Math.min(staffCount - 1, selection.staffIndex || 0)) : 0;
  const staff = score.staves[activeStaffIndex];
  if (!staff || staff.measures.length === 0) {
    return { measureIndex: 0, quant: 0, activeStaffIndex };
  }
  const measureIndex =
    selection.measureIndex !== null &&
    selection.measureIndex >= 0 &&
    selection.measureIndex < staff.measures.length
      ? selection.measureIndex
      : 0;
  const measure = staff.measures[measureIndex]!;
  if (!selection.eventId) {
    let endQuant = 0;
    for (const ev of measure.events) {
      endQuant += eventQuants(ev.duration, ev.dotted);
    }
    const capacity = measureCapacityQuants(score.timeSignature);
    if (endQuant >= capacity) {
      return { measureIndex: measureIndex + 1, quant: 0, activeStaffIndex };
    }
    return { measureIndex, quant: endQuant, activeStaffIndex };
  }

  let quant = 0;
  for (const ev of measure.events) {
    if (ev.id === selection.eventId) {
      return { measureIndex, quant, activeStaffIndex };
    }
    quant += eventQuants(ev.duration, ev.dotted);
  }
  return { measureIndex, quant: 0, activeStaffIndex };
}

function sumMeasureQuants(
  events: ReadonlyArray<{ duration: string; dotted: boolean }>,
): number {
  let total = 0;
  for (const ev of events) {
    total += eventQuants(ev.duration, ev.dotted);
  }
  return total;
}

function writeChordToStaff(
  api: StepInputEditorApi,
  staffIndex: number,
  targetMeasure: number,
  targetQuant: number,
  pitches: readonly string[],
  duration: StepDuration,
  dotted: boolean,
): { placedMeasure: number; ok: boolean } {
  if (pitches.length === 0) return { placedMeasure: targetMeasure, ok: true };

  let measureIndex = targetMeasure;
  let quant = targetQuant;
  const initialScore = api.getScore();
  const staff = initialScore.staves[staffIndex];
  if (!staff) return { placedMeasure: measureIndex, ok: false };

  const capacity = measureCapacityQuants(initialScore.timeSignature);
  if (quant >= capacity) {
    measureIndex += 1;
    quant = 0;
  }

  // Ensure target measure exists (auto-append measure when reaching the end of the score)
  while (measureIndex >= api.getScore().staves[staffIndex]!.measures.length) {
    api.addMeasure();
  }

  const measure = api.getScore().staves[staffIndex]!.measures[measureIndex]!;
  const measureEndQuant = sumMeasureQuants(measure.events);

  if (measure.events.length === 0) {
    api.select(measureIndex, staffIndex, 0);
  } else if (quant < measureEndQuant) {
    api.selectAtQuant(measureIndex, quant, staffIndex);
    if (!api.ok) {
      api.select(measureIndex, staffIndex, 0);
    }
  } else {
    // Append after the last existing event in this measure
    api.select(measureIndex, staffIndex, measure.events.length - 1);
    api.move?.("right");
  }

  let existingIds = new Set(
    api.getScore().staves[staffIndex]!.measures[measureIndex]!.events.map((e) => e.id),
  );

  api.addNote(pitches[0]!, duration, dotted, { mode: "overwrite" });

  // If current measure has no room left, automatically roll over to the start of the next measure
  if (!api.ok && (api.result?.code === "MEASURE_FULL" || api.result?.code === "DURATION_OVERFLOW")) {
    measureIndex += 1;
    while (measureIndex >= api.getScore().staves[staffIndex]!.measures.length) {
      api.addMeasure();
    }
    existingIds = new Set(
      api.getScore().staves[staffIndex]!.measures[measureIndex]!.events.map((e) => e.id),
    );
    api.select(measureIndex, staffIndex, 0);
    api.addNote(pitches[0]!, duration, dotted, { mode: "overwrite" });
  }

  if (!api.ok) {
    return { placedMeasure: measureIndex, ok: false };
  }

  // RiffScore's `addNote` advances selection to the NEXT event (or null append cursor).
  // To stack chord tones onto the newly inserted note, re-select the inserted event first,
  // call `addTone` for each remaining pitch, then restore the post-insert cursor.
  if (pitches.length > 1) {
    const selectionAfterInsert = api.getSelection();
    const updatedEvents = api.getScore().staves[staffIndex]!.measures[measureIndex]!.events;
    let insertedEventIndex = updatedEvents.findIndex(
      (ev) => !existingIds.has(ev.id) && !ev.isRest,
    );
    if (insertedEventIndex < 0 && updatedEvents.length > 0) {
      insertedEventIndex = updatedEvents.length - 1;
    }

    if (insertedEventIndex >= 0) {
      api.select(measureIndex, staffIndex, insertedEventIndex);
      for (let i = 1; i < pitches.length; i += 1) {
        api.addTone(pitches[i]!);
      }

      if (selectionAfterInsert.eventId) {
        if (api.selectById) {
          api.selectById(selectionAfterInsert.eventId);
        } else {
          const nextIdx = updatedEvents.findIndex((ev) => ev.id === selectionAfterInsert.eventId);
          if (nextIdx >= 0) {
            api.select(measureIndex, staffIndex, nextIdx);
          }
        }
      } else {
        api.move?.("right");
      }
    }
  }

  return { placedMeasure: measureIndex, ok: true };
}

/**
 * Buffers simultaneous noteOn events from a physical MIDI keyboard (~50ms chord window)
 * and writes single notes or chords into RiffScore via atomic transactions.
 */
export class MidiStepInputController {
  private readonly getApi: () => StepInputEditorApi | null;
  private readonly onCommitted?: (summary: { pitches: string[]; staffIndices: number[] }) => void;
  private config: MidiStepInputConfig;
  private pendingPitches = new Set<number>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    getApi: () => StepInputEditorApi | null;
    config?: Partial<MidiStepInputConfig>;
    onCommitted?: (summary: { pitches: string[]; staffIndices: number[] }) => void;
  }) {
    this.getApi = options.getApi;
    this.onCommitted = options.onCommitted;
    this.config = { ...DEFAULT_MIDI_STEP_INPUT_CONFIG, ...options.config };
  }

  public updateConfig(patch: Partial<MidiStepInputConfig>): void {
    this.config = { ...this.config, ...patch };
    if (!this.config.enabled) {
      this.clearPending();
    }
  }

  public getConfig(): MidiStepInputConfig {
    return { ...this.config };
  }

  public handleMidiEvent(event: MidiInputEvent): void {
    if (!this.config.enabled) return;
    if (event.type !== "noteOn" || event.velocity <= 0) return;
    if (!Number.isInteger(event.pitch) || event.pitch < 0 || event.pitch > 127) return;

    this.pendingPitches.add(event.pitch);
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
    }
    const windowMs = Math.max(0, this.config.chordWindowMs ?? 50);
    if (windowMs === 0) {
      this.flushNow();
    } else {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushNow();
      }, windowMs);
    }
  }

  public flushNow(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pendingPitches.size === 0) return;

    const midiNotes = [...this.pendingPitches].sort((a, b) => a - b);
    this.pendingPitches.clear();

    const api = this.getApi();
    if (!api) return;

    const score = api.getScore();
    const staffCount = score.staves.length;
    if (staffCount === 0) return;

    const keySig = score.keySignature ?? "C";
    const selection = api.getSelection();
    const anchor = resolveCursorAnchor(score, selection);

    const trebleNotes: number[] = [];
    const bassNotes: number[] = [];

    if (staffCount === 1 || this.config.handRouting === "treble") {
      trebleNotes.push(...midiNotes);
    } else if (this.config.handRouting === "bass") {
      bassNotes.push(...midiNotes);
    } else if (this.config.handRouting === "active") {
      if (anchor.activeStaffIndex === 1) bassNotes.push(...midiNotes);
      else trebleNotes.push(...midiNotes);
    } else {
      // "split" mode: divide hands cleanly at splitPitch (default C4 = 60)
      for (const pitch of midiNotes) {
        if (pitch >= this.config.splitPitch) trebleNotes.push(pitch);
        else bassNotes.push(pitch);
      }
    }

    const treblePitches = trebleNotes.map((p) => spellMidiPitchForKey(p, keySig));
    const bassPitches = bassNotes.map((p) => spellMidiPitchForKey(p, keySig));
    const staffIndices: number[] = [];

    api.beginTransaction();
    try {
      let placedMeasure = anchor.measureIndex;
      if (treblePitches.length > 0) {
        const res = writeChordToStaff(
          api,
          0,
          placedMeasure,
          anchor.quant,
          treblePitches,
          this.config.duration,
          this.config.dotted,
        );
        if (res.ok) {
          placedMeasure = res.placedMeasure;
          staffIndices.push(0);
        }
      }
      if (bassPitches.length > 0) {
        const res = writeChordToStaff(
          api,
          1,
          placedMeasure,
          anchor.quant,
          bassPitches,
          this.config.duration,
          this.config.dotted,
        );
        if (res.ok) {
          staffIndices.push(1);
        }
      }
      api.commitTransaction(midiNotes.length > 1 ? "MIDI Chord" : "MIDI Note");
    } catch {
      api.commitTransaction("MIDI Input");
    }

    if (staffIndices.length > 0) {
      this.onCommitted?.({
        pitches: [...bassPitches, ...treblePitches],
        staffIndices,
      });
    }
  }

  public insertRest(): void {
    const api = this.getApi();
    if (!api) return;
    api.beginTransaction();
    api.addRest(this.config.duration, this.config.dotted, { mode: "overwrite" });
    if (!api.ok && (api.result?.code === "MEASURE_FULL" || api.result?.code === "DURATION_OVERFLOW")) {
      const sel = api.getSelection();
      const staffIdx = Math.max(0, sel.staffIndex || 0);
      const nextMeasure = (sel.measureIndex ?? 0) + 1;
      while (nextMeasure >= api.getScore().staves[staffIdx]!.measures.length) {
        api.addMeasure();
      }
      api.select(nextMeasure, staffIdx, 0);
      api.addRest(this.config.duration, this.config.dotted, { mode: "overwrite" });
    }
    api.commitTransaction("Insert Rest");
  }

  public clearPending(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.pendingPitches.clear();
  }

  public dispose(): void {
    this.clearPending();
  }
}
