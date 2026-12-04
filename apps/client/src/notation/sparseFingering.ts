export type StaffFingeringMode = "off" | "key" | "all";

export interface SparseFingeringNote {
  readonly noteId: string;
  readonly pitch: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly hand: "left" | "right";
  readonly finger: number | null;
  readonly isManual?: boolean;
}

const CHORD_CLUSTER_WINDOW_SECONDS = 0.035;
const LARGE_LEAP_SEMITONES = 7;

/**
 * Continuous diatonic position within an octave (white keys at integer steps 0..6,
 * black keys at midpoints 0.5..5.5). Gives exact integer diatonic deltas for all
 * white-key intervals while handling chromatic/black-key steps smoothly.
 */
const CHROMATIC_TO_DIATONIC_IN_OCTAVE: readonly number[] = [
  0, // C
  0.5, // C# / Db
  1, // D
  1.5, // D# / Eb
  2, // E
  3, // F
  3.5, // F# / Gb
  4, // G
  4.5, // G# / Ab
  5, // A
  5.5, // A# / Bb
  6, // B
];

function isValidFinger(finger: number | null): finger is number {
  return finger !== null && Number.isInteger(finger) && finger >= 1 && finger <= 5;
}

function midiToDiatonicPosition(midi: number): number {
  const rounded = Math.round(midi);
  const octave = Math.floor(rounded / 12);
  const pc = ((rounded % 12) + 12) % 12;
  return octave * 7 + CHROMATIC_TO_DIATONIC_IN_OCTAVE[pc]!;
}

interface HandOnsetCluster {
  readonly startSeconds: number;
  readonly maxEndSeconds: number;
  readonly notes: readonly SparseFingeringNote[];
}

function clusterHandNotes(handNotes: readonly SparseFingeringNote[]): HandOnsetCluster[] {
  const sorted = [...handNotes].sort(
    (a, b) =>
      a.startSeconds - b.startSeconds ||
      a.pitch - b.pitch ||
      a.noteId.localeCompare(b.noteId),
  );

  const clusters: HandOnsetCluster[] = [];
  let currentNotes: SparseFingeringNote[] = [];
  let anchorStart = 0;
  let maxEnd = 0;

  const flush = () => {
    if (currentNotes.length === 0) return;
    currentNotes.sort((a, b) => a.pitch - b.pitch || a.noteId.localeCompare(b.noteId));
    clusters.push({
      startSeconds: anchorStart,
      maxEndSeconds: maxEnd,
      notes: currentNotes,
    });
    currentNotes = [];
  };

  for (const note of sorted) {
    if (
      currentNotes.length === 0 ||
      note.startSeconds - anchorStart > CHORD_CLUSTER_WINDOW_SECONDS
    ) {
      flush();
      anchorStart = note.startSeconds;
      maxEnd = note.endSeconds;
      currentNotes.push(note);
    } else {
      currentNotes.push(note);
      if (note.endSeconds > maxEnd) {
        maxEnd = note.endSeconds;
      }
    }
  }
  flush();
  return clusters;
}

function shouldShowSequentialFinger(
  prevNote: SparseFingeringNote | null,
  prevEndSeconds: number,
  currNote: SparseFingeringNote,
  clusterStartSeconds: number,
  hand: "left" | "right",
  phraseGapSeconds: number,
): boolean {
  if (!isValidFinger(currNote.finger)) {
    return false;
  }

  // Rule 2: first note of the hand or first note after a phrase gap
  if (prevNote === null || !isValidFinger(prevNote.finger)) {
    return true;
  }
  if (clusterStartSeconds - prevEndSeconds > phraseGapSeconds) {
    return true;
  }

  const pitchDelta = currNote.pitch - prevNote.pitch;

  // Rule 3: finger substitution on repeated pitch
  if (pitchDelta === 0) {
    return currNote.finger !== prevNote.finger;
  }

  // Rule 4: large leap (fifth or wider, >= 7 semitones)
  if (Math.abs(pitchDelta) >= LARGE_LEAP_SEMITONES) {
    return true;
  }

  // Rule 5: hand position shift / thumb-under / finger-over
  // Right hand: ascending pitch aligns with increasing finger (1 -> 5).
  // Left hand: ascending pitch aligns with decreasing finger (5 -> 1).
  const signedFingerDelta =
    hand === "right"
      ? currNote.finger - prevNote.finger
      : prevNote.finger - currNote.finger;

  // Same finger reused on a different pitch
  if (signedFingerDelta === 0) {
    return true;
  }

  // Direction of finger motion contradicts direction of pitch motion
  // (e.g. thumb-under 3->1 ascending RH, or finger-over 1->3 descending RH / ascending LH)
  if (
    (pitchDelta > 0 && signedFingerDelta < 0) ||
    (pitchDelta < 0 && signedFingerDelta > 0)
  ) {
    return true;
  }

  // Hand span stretch or contraction deviating by >= 2 diatonic steps from natural 5-finger position
  const signedDiatonicDelta =
    midiToDiatonicPosition(currNote.pitch) - midiToDiatonicPosition(prevNote.pitch);
  if (Math.abs(signedDiatonicDelta - signedFingerDelta) >= 2) {
    return true;
  }

  return false;
}

/**
 * Selects which notes should display fingerings according to `mode`:
 * - `"off"`: none
 * - `"all"`: every note with a valid finger (1..5)
 * - `"key"`: Smart Sparse Fingering (Urtext/Henle-style) showing only key
 *   hand-position anchors, phrase starts, thumb-under/over transitions,
 *   leaps, finger substitutions, chord spans, and manual edits.
 */
export function selectVisibleFingerings(
  notes: readonly SparseFingeringNote[],
  mode: StaffFingeringMode,
  quarterSeconds = 0.5,
): ReadonlyMap<string, number> {
  const visible = new Map<string, number>();

  if (mode === "off" || notes.length === 0) {
    return visible;
  }

  if (mode === "all") {
    for (const note of notes) {
      if (isValidFinger(note.finger)) {
        visible.set(note.noteId, note.finger);
      }
    }
    return visible;
  }

  const safeQuarterSec =
    Number.isFinite(quarterSeconds) && quarterSeconds > 0 ? quarterSeconds : 0.5;
  const phraseGapSeconds = safeQuarterSec * 1.5;

  for (const hand of ["right", "left"] as const) {
    const handNotes = notes.filter((n) => n.hand === hand);
    if (handNotes.length === 0) continue;

    const clusters = clusterHandNotes(handNotes);
    let prevAnchor: SparseFingeringNote | null = null;
    let prevMaxEnd = 0;

    for (const cluster of clusters) {
      // Rule 1: manual edits are always included
      for (const note of cluster.notes) {
        if (note.isManual === true && isValidFinger(note.finger)) {
          visible.set(note.noteId, note.finger);
        }
      }

      const fingeredNotes = cluster.notes.filter((n) => isValidFinger(n.finger));
      if (fingeredNotes.length === 0) {
        prevMaxEnd = Math.max(prevMaxEnd, cluster.maxEndSeconds);
        continue;
      }

      const lowest = fingeredNotes[0]!;
      const highest = fingeredNotes[fingeredNotes.length - 1]!;
      // Melodic anchor: top note for right hand, bottom note for left hand
      const anchor = hand === "right" ? highest : lowest;

      if (cluster.notes.length >= 3) {
        // Rule 6 (3+ note chord): show lowest and highest notes to define hand span
        visible.set(lowest.noteId, lowest.finger!);
        visible.set(highest.noteId, highest.finger!);
      } else if (
        cluster.notes.length === 2 &&
        cluster.notes[1]!.pitch - cluster.notes[0]!.pitch >= LARGE_LEAP_SEMITONES
      ) {
        // Rule 6 (wide 2-note interval >= fifth): show both outer notes
        visible.set(lowest.noteId, lowest.finger!);
        visible.set(highest.noteId, highest.finger!);
      } else if (
        shouldShowSequentialFinger(
          prevAnchor,
          prevMaxEnd,
          anchor,
          cluster.startSeconds,
          hand,
          phraseGapSeconds,
        )
      ) {
        visible.set(anchor.noteId, anchor.finger!);
      }

      prevAnchor = anchor;
      prevMaxEnd = cluster.maxEndSeconds;
    }
  }

  return visible;
}
