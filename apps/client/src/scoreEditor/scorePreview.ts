import type { CanonicalScore } from "../import/scoreToMidiBytes";
import type { Score } from "riffscore";

export interface ScorePreviewEvent {
  noteId: string;
  /** RiffScore note identities for exact engraving alignment; empty when unmatched. */
  anchorNoteIds: string[];
  /** Best available measure/quant anchor when note identity is unavailable. */
  positionAnchor: ScorePreviewPositionAnchor | null;
  pitch: number;
  velocity: number;
  startSeconds: number;
  durationSeconds: number;
  measureIndex: number | null;
  quant: number | null;
}

export interface ScorePreviewPositionAnchor {
  staffId: string;
  measureId: string;
  quant: number;
}

export interface ScorePreviewTransport {
  startAt: number;
  getCurrentTime: () => number;
}

const RIFFSCORE_QUANTS_PER_WHOLE = 64;
const RIFFSCORE_QUANTS_PER_QUARTER = RIFFSCORE_QUANTS_PER_WHOLE / 4;
const PITCH_STEP_TO_SEMITONE: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function pitchStringToMidi(pitch: string): number | null {
  const match = /^([A-Ga-g])(##|#|bb|b|x)?(-?\d+)$/.exec(pitch.trim());
  if (!match) return null;
  const step = PITCH_STEP_TO_SEMITONE[match[1]!.toUpperCase()];
  if (step === undefined) return null;
  const accidental = match[2] ?? "";
  const alter = accidental === "#" ? 1
    : accidental === "##" || accidental === "x" ? 2
      : accidental === "b" ? -1
        : accidental === "bb" ? -2
          : 0;
  const octave = Number.parseInt(match[3]!, 10);
  const midi = (octave + 1) * 12 + step + alter;
  return midi >= 0 && midi <= 127 ? midi : null;
}

const NOTE_DURATION_QUANTS: Readonly<Record<string, number>> = {
  whole: 64,
  half: 32,
  quarter: 16,
  eighth: 8,
  sixteenth: 4,
  thirtysecond: 2,
  sixtyfourth: 1,
};

function getEventDurationQuants(
  event: Score["staves"][number]["measures"][number]["events"][number],
): number {
  const base = NOTE_DURATION_QUANTS[event.duration] ?? 0;
  const dottedDuration = event.dotted ? base * 1.5 : base;
  if (!event.tuplet) return dottedDuration;
  return dottedDuration * (event.tuplet.ratio[1] / event.tuplet.ratio[0]);
}

function getMeasureQuantSpans(score: Score): number[] {
  const measureCount = Math.max(0, ...score.staves.map((staff) => staff.measures.length));
  let nominalSpan = RIFFSCORE_QUANTS_PER_WHOLE;
  if (score.timeSignature !== "none") {
    const [numerator, denominator] = score.timeSignature.split("/").map(Number);
    const capacity = numerator * RIFFSCORE_QUANTS_PER_WHOLE / denominator;
    nominalSpan = Number.isInteger(capacity) && capacity > 0 ? capacity : RIFFSCORE_QUANTS_PER_WHOLE;
  }

  return Array.from({ length: measureCount }, (_, measureIndex) =>
    Math.max(
      nominalSpan,
      0,
      ...score.staves.map((staff) =>
        (staff.measures[measureIndex]?.events ?? []).reduce(
          (sum, event) => sum + getEventDurationQuants(event),
          0,
        ),
      ),
    ),
  );
}

function getCursorPositionAtTick(
  tick: number,
  ppq: number,
  measureSpans: readonly number[],
): { measureIndex: number; quant: number } | null {
  const globalQuant = Math.max(0, tick) * RIFFSCORE_QUANTS_PER_QUARTER / ppq;
  let measureStart = 0;
  for (let measureIndex = 0; measureIndex < measureSpans.length; measureIndex += 1) {
    const span = measureSpans[measureIndex] ?? 0;
    if (span <= 0) continue;
    // Strictly less keeps an event exactly on a barline at the start of the next measure.
    if (globalQuant < measureStart + span) {
      return { measureIndex, quant: globalQuant - measureStart };
    }
    measureStart += span;
  }
  return null;
}

interface ScoreNoteheadAnchor {
  noteId: string;
  pitch: number;
  startTick: number;
}

function getScoreNoteheadAnchors(
  score: Score,
  ppq: number,
  measureSpans: readonly number[],
): ScoreNoteheadAnchor[] {
  const anchors: ScoreNoteheadAnchor[] = [];
  let measureStartQuant = 0;

  measureSpans.forEach((measureSpan, measureIndex) => {
    score.staves.forEach((staff) => {
      const measure = staff.measures[measureIndex];
      if (!measure) return;
      let eventStartQuant = 0;
      for (const event of measure.events) {
        if (!event.isRest && !event.reserved) {
          for (const note of event.notes) {
            if (note.isRest || note.reserved || !note.id || !note.pitch) continue;
            const pitch = pitchStringToMidi(note.pitch);
            if (pitch === null) continue;
            anchors.push({
              noteId: note.id,
              pitch,
              startTick: (measureStartQuant + eventStartQuant) * ppq / RIFFSCORE_QUANTS_PER_QUARTER,
            });
          }
        }
        eventStartQuant += getEventDurationQuants(event);
      }
    });
    measureStartQuant += measureSpan;
  });

  return anchors;
}

function indexNoteheadAnchors(anchors: readonly ScoreNoteheadAnchor[]): Map<string, ScoreNoteheadAnchor[]> {
  const index = new Map<string, ScoreNoteheadAnchor[]>();
  for (const anchor of anchors) {
    const key = `${Math.round(anchor.startTick)}:${anchor.pitch}`;
    const matches = index.get(key);
    if (matches) matches.push(anchor);
    else index.set(key, [anchor]);
  }
  return index;
}

function findNoteheadIds(
  index: ReadonlyMap<string, readonly ScoreNoteheadAnchor[]>,
  startTick: number,
  pitch: number,
): string[] {
  const candidateTicks = new Set([Math.floor(startTick), Math.round(startTick), Math.ceil(startTick)]);
  return [...candidateTicks]
    .flatMap((tick) => index.get(`${tick}:${pitch}`) ?? [])
    .filter((anchor) => Math.abs(anchor.startTick - startTick) <= 0.51)
    .map((anchor) => anchor.noteId);
}

/**
 * Turns canonical score ticks into a stable, seconds-based sequence for the
 * studio output. Tempo changes are integrated across both note onsets and ends.
 */
export function createScorePreviewEvents(score: CanonicalScore, riffScore: Score): ScorePreviewEvent[] {
  const ppq = Number.isFinite(score.ppq) && (score.ppq ?? 0) > 0 ? score.ppq! : 480;
  const measureSpans = getMeasureQuantSpans(riffScore);
  const noteheadAnchorIndex = indexNoteheadAnchors(getScoreNoteheadAnchors(riffScore, ppq, measureSpans));
  const tempos = (score.tempos ?? [])
    .filter((event) => Number.isFinite(event.tick) && Number.isFinite(event.bpm) && event.tick >= 0 && event.bpm > 0)
    .map((event) => ({ tick: event.tick, bpm: event.bpm }))
    .sort((a, b) => a.tick - b.tick);

  const secondsAtTick = (tick: number): number => {
    const targetTick = Math.max(0, tick);
    let elapsed = 0;
    let cursor = 0;
    let bpm = 120;
    for (const tempo of tempos) {
      if (tempo.tick > targetTick) break;
      elapsed += ((tempo.tick - cursor) * 60) / (ppq * bpm);
      cursor = tempo.tick;
      bpm = tempo.bpm;
    }
    return elapsed + ((targetTick - cursor) * 60) / (ppq * bpm);
  };

  const events: ScorePreviewEvent[] = [];
  const getPositionAnchor = (measureIndex: number | null, quant: number | null, hand?: "left" | "right") => {
    if (measureIndex === null || quant === null) return null;
    const preferredIndex = hand === "left" ? 1 : hand === "right" ? 0 : -1;
    const preferredStaff = preferredIndex >= 0 ? riffScore.staves[preferredIndex] : undefined;
    const staff = preferredStaff?.measures[measureIndex]
      ? preferredStaff
      : riffScore.staves.find((candidate) => candidate.measures[measureIndex] !== undefined);
    const measure = staff?.measures[measureIndex];
    if (!measure) return null;
    return staff ? { staffId: staff.id, measureId: measure.id, quant } : null;
  };
  score.tracks.forEach((track, trackIndex) => {
    track.notes.forEach((note, noteIndex) => {
      if (!Number.isFinite(note.pitch) || !Number.isFinite(note.startTick) || !Number.isFinite(note.durationTicks)) return;
      if (note.pitch < 0 || note.pitch > 127 || note.durationTicks <= 0) return;
      const startTick = Math.max(0, note.startTick);
      const cursorPosition = getCursorPositionAtTick(startTick, ppq, measureSpans);
      const endTick = Math.max(startTick + 1, note.startTick + note.durationTicks);
      const startSeconds = secondsAtTick(startTick);
      const durationSeconds = secondsAtTick(endTick) - startSeconds;
      if (!Number.isFinite(startSeconds) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
      events.push({
        noteId: `score-preview-${trackIndex}-${noteIndex}`,
        anchorNoteIds: findNoteheadIds(noteheadAnchorIndex, startTick, Math.round(note.pitch)),
        positionAnchor: getPositionAnchor(cursorPosition?.measureIndex ?? null, cursorPosition?.quant ?? null, note.hand ?? track.hand),
        pitch: Math.round(note.pitch),
        velocity: Math.max(1, Math.min(127, Math.round(note.velocity ?? 80))),
        startSeconds,
        durationSeconds,
        measureIndex: cursorPosition?.measureIndex ?? null,
        quant: cursorPosition?.quant ?? null,
      });
    });
  });

  return events.sort((a, b) => a.startSeconds - b.startSeconds || a.noteId.localeCompare(b.noteId));
}
