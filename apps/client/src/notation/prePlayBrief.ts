import type { FingeringPlan, Note } from "@handthesia/contracts";
import type { PieceHarmonyAnalysis } from "../harmony/harmonyAnalyzer";
import {
  getKeySignatureStepAlters,
  resolveKeySignatureFifths,
  spellMidiPitch,
} from "./staffNotationBuilder";
import { describeIntervalSemitones } from "./studyMasks";

export interface PrePlayBriefAlert {
  readonly kind: "leap" | "density" | "chord" | "hand_shift";
  readonly measureNumber: number;
  readonly startSeconds: number;
  readonly detail: string;
}

export interface PrePlayBriefData {
  readonly keyLabel: string;
  readonly fifths: number;
  readonly bpm: number;
  readonly timeSignature: string;
  readonly totalMeasures: number;
  readonly durationSeconds: number;
  readonly totalNotes: number;
  readonly rightHandRange: string | null;
  readonly leftHandRange: string | null;
  readonly accidentalCount: number;
  readonly chordSummary: readonly string[];
  readonly alerts: readonly PrePlayBriefAlert[];
}

export type PrePlayBriefMeasureInput =
  | {
      readonly measureNumber: number;
      readonly startSeconds: number;
      readonly endSeconds: number;
    }
  | {
      readonly number: number;
      readonly startSeconds: number;
      readonly endSeconds: number;
    };

export type PrePlayBriefHarmonyInput =
  | PieceHarmonyAnalysis
  | {
      readonly key?: { readonly tonic: string; readonly mode: "major" | "minor" } | null;
      readonly chords?: readonly { readonly symbol: string }[];
      readonly bars?: readonly {
        readonly symbol?: string | null;
        readonly chord?: string | null;
      }[];
    };

export interface BuildPrePlayBriefInput {
  readonly notes: readonly Note[];
  readonly measures: readonly PrePlayBriefMeasureInput[];
  readonly harmony?: PrePlayBriefHarmonyInput | null;
  readonly fingeringPlan?: FingeringPlan | null;
  readonly bpm: number;
  readonly beatsPerBar: number;
  readonly beatType?: number;
  readonly fifths?: number;
}

interface NormalizedMeasure {
  readonly measureNumber: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

interface CandidateAlert extends PrePlayBriefAlert {
  readonly severity: number;
}

const STEP_SEMITONE: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const FIFTHS_TO_MAJOR_KEY: Readonly<Record<number, string>> = {
  [-7]: "Cb major",
  [-6]: "Gb major",
  [-5]: "Db major",
  [-4]: "Ab major",
  [-3]: "Eb major",
  [-2]: "Bb major",
  [-1]: "F major",
  0: "C major",
  1: "G major",
  2: "D major",
  3: "A major",
  4: "E major",
  5: "B major",
  6: "F# major",
  7: "C# major",
};

const ONSET_CLUSTER_TOLERANCE_SECONDS = 0.03;
const MEASURE_BOUNDARY_EPSILON = 1e-3;
const LEAP_SEMITONE_THRESHOLD = 7;
const CHORD_SIZE_THRESHOLD = 3;
const BAR_DENSITY_THRESHOLD = 10;
const MAX_CHORD_SUMMARY = 6;
const MAX_ALERTS = 4;

function normalizeMeasures(
  measures: readonly PrePlayBriefMeasureInput[],
): NormalizedMeasure[] {
  return measures
    .map((m, idx) => ({
      measureNumber: "measureNumber" in m ? m.measureNumber : m.number ?? idx + 1,
      startSeconds: m.startSeconds,
      endSeconds: m.endSeconds,
    }))
    .filter(
      (m) =>
        Number.isFinite(m.startSeconds) &&
        Number.isFinite(m.endSeconds) &&
        m.endSeconds >= m.startSeconds,
    )
    .sort((a, b) => a.startSeconds - b.startSeconds || a.measureNumber - b.measureNumber);
}

function getDiatonicPitchClasses(fifths: number): ReadonlySet<number> {
  const alters = getKeySignatureStepAlters(fifths);
  const pcs = new Set<number>();
  for (const [step, alter] of alters.entries()) {
    const base = STEP_SEMITONE[step];
    if (base === undefined) continue;
    pcs.add((((base + alter) % 12) + 12) % 12);
  }
  return pcs;
}

function formatPitchRange(
  pitches: readonly number[],
  fifths: number,
  staff: "treble" | "bass",
): string | null {
  if (pitches.length === 0) return null;
  let min = pitches[0]!;
  let max = pitches[0]!;
  for (const p of pitches) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  const lowLabel = spellMidiPitch(min, fifths, staff).label;
  if (min === max) return lowLabel;
  const highLabel = spellMidiPitch(max, fifths, staff).label;
  return `${lowLabel}–${highLabel}`;
}

function extractChordSummary(
  harmony: PrePlayBriefHarmonyInput | null | undefined,
): string[] {
  if (!harmony) return [];
  const rawSymbols: string[] = [];

  if ("chords" in harmony && Array.isArray(harmony.chords)) {
    for (const chord of harmony.chords) {
      if (typeof chord?.symbol === "string") {
        rawSymbols.push(chord.symbol);
      }
    }
  }
  if ("bars" in harmony && Array.isArray(harmony.bars)) {
    for (const bar of harmony.bars) {
      const sym = bar?.symbol ?? bar?.chord;
      if (typeof sym === "string") {
        rawSymbols.push(sym);
      }
    }
  }

  const seen = new Set<string>();
  const summary: string[] = [];
  for (const raw of rawSymbols) {
    const cleaned = raw.trim();
    if (!cleaned || cleaned === "N.C." || seen.has(cleaned)) continue;
    seen.add(cleaned);
    summary.push(cleaned);
    if (summary.length >= MAX_CHORD_SUMMARY) break;
  }
  return summary;
}

function locateMeasureForTime(
  timeSeconds: number,
  measures: readonly NormalizedMeasure[],
  barDurationSeconds: number,
): { measureNumber: number; startSeconds: number } {
  if (measures.length > 0) {
    for (const m of measures) {
      if (
        timeSeconds >= m.startSeconds - MEASURE_BOUNDARY_EPSILON &&
        timeSeconds < m.endSeconds - MEASURE_BOUNDARY_EPSILON
      ) {
        return { measureNumber: m.measureNumber, startSeconds: m.startSeconds };
      }
    }
    const first = measures[0]!;
    if (timeSeconds < first.startSeconds) {
      return { measureNumber: first.measureNumber, startSeconds: first.startSeconds };
    }
    const last = measures[measures.length - 1]!;
    return { measureNumber: last.measureNumber, startSeconds: last.startSeconds };
  }

  const barIndex = Math.max(0, Math.floor(Math.max(0, timeSeconds) / barDurationSeconds));
  return {
    measureNumber: barIndex + 1,
    startSeconds: barIndex * barDurationSeconds,
  };
}

interface OnsetCluster {
  readonly startSeconds: number;
  readonly pitches: number[];
}

function buildOnsetClusters(notes: readonly { startSeconds: number; pitch: number }[]): OnsetCluster[] {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort(
    (a, b) => a.startSeconds - b.startSeconds || a.pitch - b.pitch,
  );
  const clusters: OnsetCluster[] = [];
  for (const note of sorted) {
    const prev = clusters[clusters.length - 1];
    if (prev && Math.abs(note.startSeconds - prev.startSeconds) <= ONSET_CLUSTER_TOLERANCE_SECONDS) {
      if (!prev.pitches.includes(note.pitch)) {
        prev.pitches.push(note.pitch);
      }
    } else {
      clusters.push({
        startSeconds: note.startSeconds,
        pitches: [note.pitch],
      });
    }
  }
  return clusters;
}

/**
 * Computes a concise, deterministic 30-second pre-play sight-reading brief:
 * key & tempo summary, per-hand pitch ranges, out-of-key accidental count,
 * harmony chord chips, and up to 4 prioritized watch-out bars.
 */
export function buildPrePlayBrief(input: BuildPrePlayBriefInput): PrePlayBriefData {
  const bpm = Number.isFinite(input.bpm) && input.bpm > 0 ? Math.round(input.bpm) : 120;
  const beatsPerBar =
    Number.isFinite(input.beatsPerBar) && input.beatsPerBar > 0
      ? Math.round(input.beatsPerBar)
      : 4;
  const beatType =
    typeof input.beatType === "number" &&
    Number.isFinite(input.beatType) &&
    input.beatType > 0
      ? Math.round(input.beatType)
      : 4;
  const timeSignature = `${beatsPerBar}/${beatType}`;
  const barDurationSeconds = (60 / bpm) * ((beatsPerBar * 4) / beatType);

  const harmonyKey = input.harmony?.key ?? null;
  const fifths =
    typeof input.fifths === "number" && Number.isFinite(input.fifths)
      ? Math.max(-7, Math.min(7, Math.round(input.fifths)))
      : harmonyKey
        ? resolveKeySignatureFifths({ tonic: harmonyKey.tonic, mode: harmonyKey.mode })
        : 0;

  const keyLabel = harmonyKey
    ? `${harmonyKey.tonic} ${harmonyKey.mode}`
    : (FIFTHS_TO_MAJOR_KEY[fifths] ?? "C major");

  const normalizedMeasures = normalizeMeasures(input.measures);

  const handOverrideByNoteId = new Map<string, "left" | "right">();
  if (input.fingeringPlan?.assignments) {
    for (const assignment of input.fingeringPlan.assignments) {
      handOverrideByNoteId.set(assignment.noteId, assignment.hand);
    }
  }

  const rightHandNotes: Array<{ startSeconds: number; pitch: number }> = [];
  const leftHandNotes: Array<{ startSeconds: number; pitch: number }> = [];
  const diatonicPcs = getDiatonicPitchClasses(fifths);
  let accidentalCount = 0;
  let maxNoteEnd = 0;

  const measureNoteCounts = new Map<number, { count: number; startSeconds: number }>();

  for (const note of input.notes) {
    const hand = handOverrideByNoteId.get(note.noteId) ?? note.hand;
    if (hand === "right") {
      rightHandNotes.push({ startSeconds: note.startSeconds, pitch: note.pitch });
    } else {
      leftHandNotes.push({ startSeconds: note.startSeconds, pitch: note.pitch });
    }

    const pc = ((Math.round(note.pitch) % 12) + 12) % 12;
    if (!diatonicPcs.has(pc)) {
      accidentalCount += 1;
    }

    if (Number.isFinite(note.endSeconds) && note.endSeconds > maxNoteEnd) {
      maxNoteEnd = note.endSeconds;
    }

    const loc = locateMeasureForTime(
      note.startSeconds,
      normalizedMeasures,
      barDurationSeconds,
    );
    const existing = measureNoteCounts.get(loc.measureNumber);
    if (existing) {
      existing.count += 1;
    } else {
      measureNoteCounts.set(loc.measureNumber, {
        count: 1,
        startSeconds: loc.startSeconds,
      });
    }
  }

  const maxMeasureEnd =
    normalizedMeasures.length > 0
      ? normalizedMeasures[normalizedMeasures.length - 1]!.endSeconds
      : 0;
  const durationSeconds = Math.max(maxMeasureEnd, maxNoteEnd);

  const totalMeasures =
    normalizedMeasures.length > 0
      ? normalizedMeasures.length
      : input.notes.length > 0
        ? Math.max(1, Math.ceil(durationSeconds / barDurationSeconds))
        : 0;

  const rightHandRange = formatPitchRange(
    rightHandNotes.map((n) => n.pitch),
    fifths,
    "treble",
  );
  const leftHandRange = formatPitchRange(
    leftHandNotes.map((n) => n.pitch),
    fifths,
    "bass",
  );

  const chordSummary = extractChordSummary(input.harmony);

  const candidates: CandidateAlert[] = [];

  const analyzeHand = (
    handNotes: readonly { startSeconds: number; pitch: number }[],
    hand: "right" | "left",
  ) => {
    const clusters = buildOnsetClusters(handNotes);
    const handTag = hand === "right" ? "RH" : "LH";
    const staff: "treble" | "bass" = hand === "right" ? "treble" : "bass";

    for (let i = 0; i < clusters.length; i += 1) {
      const curr = clusters[i]!;
      const loc = locateMeasureForTime(
        curr.startSeconds,
        normalizedMeasures,
        barDurationSeconds,
      );

      if (curr.pitches.length >= CHORD_SIZE_THRESHOLD) {
        candidates.push({
          kind: "chord",
          measureNumber: loc.measureNumber,
          startSeconds: loc.startSeconds,
          detail: `${handTag} ${curr.pitches.length}-note chord`,
          severity: curr.pitches.length * 25,
        });
      }

      if (i > 0) {
        const prev = clusters[i - 1]!;
        const prevAnchorPitch =
          hand === "right"
            ? prev.pitches[prev.pitches.length - 1]!
            : prev.pitches[0]!;
        const currAnchorPitch =
          hand === "right"
            ? curr.pitches[curr.pitches.length - 1]!
            : curr.pitches[0]!;
        const diff = currAnchorPitch - prevAnchorPitch;
        const absDiff = Math.abs(diff);

        if (absDiff >= LEAP_SEMITONE_THRESHOLD) {
          const fromLabel = spellMidiPitch(prevAnchorPitch, fifths, staff).label;
          const toLabel = spellMidiPitch(currAnchorPitch, fifths, staff).label;
          const intervalLabel = describeIntervalSemitones(diff) ?? `${absDiff}st`;
          candidates.push({
            kind: "leap",
            measureNumber: loc.measureNumber,
            startSeconds: loc.startSeconds,
            detail: `${handTag} ${fromLabel} → ${toLabel} (${intervalLabel})`,
            severity: absDiff * 10,
          });
        }
      }
    }
  };

  analyzeHand(rightHandNotes, "right");
  analyzeHand(leftHandNotes, "left");

  for (const [measureNumber, info] of measureNoteCounts.entries()) {
    if (info.count >= BAR_DENSITY_THRESHOLD) {
      candidates.push({
        kind: "density",
        measureNumber,
        startSeconds: info.startSeconds,
        detail: `${info.count} notes`,
        severity: info.count * 8,
      });
    }
  }

  // Deduplicate by (measureNumber, kind), keeping highest severity per pair.
  const bestByKey = new Map<string, CandidateAlert>();
  for (const candidate of candidates) {
    const key = `${candidate.measureNumber}:${candidate.kind}`;
    const existing = bestByKey.get(key);
    if (!existing || candidate.severity > existing.severity) {
      bestByKey.set(key, candidate);
    }
  }

  const alerts: PrePlayBriefAlert[] = Array.from(bestByKey.values())
    .sort(
      (a, b) =>
        b.severity - a.severity ||
        a.measureNumber - b.measureNumber ||
        a.kind.localeCompare(b.kind),
    )
    .slice(0, MAX_ALERTS)
    .map(({ kind, measureNumber, startSeconds, detail }) => ({
      kind,
      measureNumber,
      startSeconds,
      detail,
    }));

  return {
    keyLabel,
    fifths,
    bpm,
    timeSignature,
    totalMeasures,
    durationSeconds,
    totalNotes: input.notes.length,
    rightHandRange,
    leftHandRange,
    accidentalCount,
    chordSummary,
    alerts,
  };
}
