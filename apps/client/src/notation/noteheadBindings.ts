import type { EngravedNoteheadAnchor } from "./osmdGeometry";
import type { StaffNotationModel } from "./staffNotationBuilder";
import { STAFF_NOTATION_DIVISIONS } from "./staffNotationBuilder";
import type { TempoTimeline } from "./tempoTimeline";

export interface NoteheadBinding {
  readonly measureNumber: number;
  readonly quarterPos: number;
  readonly midi: number;
  readonly staff: "treble" | "bass";
  readonly noteId: string | null;
  readonly editable: boolean;
  readonly authoredFinger?: number | null;
}

export interface OriginalXmlNoteEvent {
  readonly measureNumber: number;
  readonly quarterPos: number;
  readonly midi: number;
  readonly staff: "treble" | "bass";
  readonly tieStart: boolean;
  readonly tieStop: boolean;
  readonly authoredFinger?: number | null;
}

export interface StaffDocumentNoteIdentity {
  readonly noteId: string;
  readonly midi: number;
  readonly startSeconds: number;
  readonly hand: "left" | "right";
  readonly editable: boolean;
}

export interface XmlPerformanceTimeAnchor {
  readonly quarterPos: number;
  readonly timeSeconds: number;
}

export interface BoundEngravedNotehead extends EngravedNoteheadAnchor {
  readonly noteId: string | null;
  readonly editable: boolean;
  readonly authoredFinger?: number | null;
}

const QUARTER_POSITION_EPSILON = 1e-4;
const XML_EXACT_ONSET_MATCH_TOLERANCE_QUARTERS = 0.05;
// Swing eighths can move the offbeat attack by 1/6 of a quarter while the
// authored XML remains evenly spaced. Use this only after exact matches are
// reserved so dense straight rhythms keep their original one-to-one binding.
const XML_SWUNG_ONSET_MATCH_TOLERANCE_QUARTERS = 1 / 6 + 0.001;
const INTERACTION_OVERLAY_CLASS = "pm-note-interaction-overlay";

interface ModelNoteRow {
  readonly noteId: string;
  readonly midi: number;
  readonly startSeconds: number;
  readonly hand: "left" | "right";
  readonly measureNumber: number;
  readonly quarterPos: number;
  readonly staff: "treble" | "bass";
  readonly tieStart: boolean;
  readonly tieStop: boolean;
  readonly authoredFinger?: number | null;
}

/**
 * Returns one source identity per stable model note ID. Duplicate IDs and IDs
 * with inconsistent pitch, onset, or hand are omitted so MusicXML binding fails
 * closed instead of guessing.
 */
export function collectStaffDocumentNoteIdentities(
  model: StaffNotationModel,
): StaffDocumentNoteIdentity[] {
  const rowsById = new Map<string, ModelNoteRow[]>();
  for (const measure of model.measures) {
    for (const event of [...measure.trebleEvents, ...measure.bassEvents]) {
      if (event.isRest) continue;
      for (const head of event.notes) {
        if (!head.noteId) continue;
        const rows = rowsById.get(head.noteId) ?? [];
        rows.push({
          noteId: head.noteId,
          midi: head.midi,
          startSeconds: head.startSeconds,
          hand: head.hand,
          measureNumber: measure.number,
          quarterPos: event.startUnit / STAFF_NOTATION_DIVISIONS,
          staff: event.staff,
          tieStart: event.tieStart,
          tieStop: event.tieStop,
        });
        rowsById.set(head.noteId, rows);
      }
    }
  }

  const result: StaffDocumentNoteIdentity[] = [];
  for (const rows of rowsById.values()) {
    const origins = rows.filter((row) => !row.tieStop);
    if (origins.length !== 1) continue;
    const origin = origins[0]!;
    if (
      rows.some(
        (row) =>
          row.midi !== origin.midi ||
          row.hand !== origin.hand ||
          Math.abs(row.startSeconds - origin.startSeconds) > 1e-4,
      )
    ) {
      continue;
    }
    result.push({
      noteId: origin.noteId,
      midi: origin.midi,
      startSeconds: origin.startSeconds,
      hand: origin.hand,
      editable: !rows.some((row) => row.tieStart || row.tieStop),
    });
  }
  return result;
}

/** Build a score-position to performance-time map from proven XML/MIDI note bindings. */
export function buildXmlPerformanceTimeMap(
  bindings: readonly NoteheadBinding[],
  documentNotes: readonly StaffDocumentNoteIdentity[],
): XmlPerformanceTimeAnchor[] {
  const startByNoteId = new Map(documentNotes.map(note => [note.noteId, note.startSeconds]));
  const timesByQuarter = new Map<number, number[]>();
  for (const binding of bindings) {
    if (!binding.noteId) continue;
    const timeSeconds = startByNoteId.get(binding.noteId);
    if (timeSeconds === undefined || !Number.isFinite(timeSeconds) || !Number.isFinite(binding.quarterPos)) continue;
    const times = timesByQuarter.get(binding.quarterPos) ?? [];
    times.push(timeSeconds);
    timesByQuarter.set(binding.quarterPos, times);
  }
  return [...timesByQuarter.entries()]
    .map(([quarterPos, times]) => ({
      quarterPos,
      timeSeconds: times.reduce((sum, time) => sum + time, 0) / times.length,
    }))
    .sort((a, b) => a.quarterPos - b.quarterPos);
}

/** Resolve an XML score timestamp onto the MIDI performance clock. */
export function xmlQuarterToPerformanceSeconds(
  quarterPos: number,
  anchors: readonly XmlPerformanceTimeAnchor[],
  tempoTimeline: TempoTimeline,
): number {
  const baseline = tempoTimeline.quartersToSeconds(quarterPos);
  if (!Number.isFinite(quarterPos) || anchors.length === 0) return baseline;
  const first = anchors[0]!;
  const last = anchors[anchors.length - 1]!;
  if (quarterPos <= first.quarterPos) {
    return baseline + first.timeSeconds - tempoTimeline.quartersToSeconds(first.quarterPos);
  }
  if (quarterPos >= last.quarterPos) {
    return baseline + last.timeSeconds - tempoTimeline.quartersToSeconds(last.quarterPos);
  }
  let low = 0;
  let high = anchors.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (anchors[mid]!.quarterPos <= quarterPos) low = mid;
    else high = mid;
  }
  const left = anchors[low]!;
  const right = anchors[high]!;
  const span = right.quarterPos - left.quarterPos;
  if (span <= 1e-9) return left.timeSeconds;
  const fraction = Math.max(0, Math.min(1, (quarterPos - left.quarterPos) / span));
  return left.timeSeconds + fraction * (right.timeSeconds - left.timeSeconds);
}

/** Builds exact bindings for generated notation, whose XML is serialized from this model. */
export function buildGeneratedNoteheadBindings(
  model: StaffNotationModel,
): NoteheadBinding[] {
  const rows: NoteheadBinding[] = [];
  const originCountById = new Map<string, number>();
  const tiedIds = new Set<string>();

  for (const measure of model.measures) {
    for (const event of [...measure.trebleEvents, ...measure.bassEvents]) {
      if (event.isRest) continue;
      for (const head of event.notes) {
        if (!head.noteId) continue;
        if (!event.tieStop) {
          originCountById.set(head.noteId, (originCountById.get(head.noteId) ?? 0) + 1);
        }
        if (event.tieStart || event.tieStop) tiedIds.add(head.noteId);
        rows.push({
          measureNumber: measure.number,
          quarterPos: event.startUnit / STAFF_NOTATION_DIVISIONS,
          midi: head.midi,
          staff: event.staff,
          noteId: head.noteId,
          editable: !event.tieStart && !event.tieStop,
        });
      }
    }
  }

  return rows.map((row) => {
    const validId = (originCountById.get(row.noteId!) ?? 0) === 1;
    return {
      ...row,
      noteId: validId ? row.noteId : null,
      editable: validId && row.editable && !tiedIds.has(row.noteId!),
    };
  });
}

function pitchBucketKey(pitch: number, staffOrHand: string): string {
  return `${pitch}:${staffOrHand}`;
}

function bindingBucketKey(measure: number, staff: string, midi: number): string {
  return `${measure}:${staff}:${midi}`;
}

function lowerBound<T>(
  values: readonly T[],
  target: number,
  getPosition: (value: T) => number,
): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (getPosition(values[middle]!) < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function findNearOnsets<T>(
  sorted: readonly T[],
  target: number,
  tolerance: number,
  getPosition: (value: T) => number,
): T[] {
  const found: T[] = [];
  for (
    let index = lowerBound(sorted, target - tolerance, getPosition);
    index < sorted.length;
    index += 1
  ) {
    const candidate = sorted[index]!;
    const position = getPosition(candidate);
    if (position > target + tolerance) break;
    found.push(candidate);
  }
  return found;
}

/**
 * Binds original XML note events to model/document notes only when the mapping is
 * one-to-one on pitch, onset, and staff/hand. Tied events remain uneditable.
 */
export function bindOriginalXmlNoteEvents(
  events: readonly OriginalXmlNoteEvent[],
  documentNotes: readonly StaffDocumentNoteIdentity[],
  tempoTimeline: TempoTimeline,
): NoteheadBinding[] {
  const indexedNotes = documentNotes.map((note, noteIndex) => ({
    note,
    noteIndex,
    quarterPos: tempoTimeline.secondsToQuarters(note.startSeconds),
  }));
  const notesByPitchHand = new Map<string, typeof indexedNotes>();
  for (const indexed of indexedNotes) {
    const key = pitchBucketKey(indexed.note.midi, indexed.note.hand);
    const bucket = notesByPitchHand.get(key) ?? [];
    bucket.push(indexed);
    notesByPitchHand.set(key, bucket);
  }
  for (const bucket of notesByPitchHand.values()) {
    bucket.sort((a, b) => a.quarterPos - b.quarterPos);
  }

  const indexedEvents = events.map((event, eventIndex) => ({ event, eventIndex }));
  const eventsByPitchStaff = new Map<string, typeof indexedEvents>();
  for (const indexed of indexedEvents) {
    const key = pitchBucketKey(indexed.event.midi, indexed.event.staff);
    const bucket = eventsByPitchStaff.get(key) ?? [];
    bucket.push(indexed);
    eventsByPitchStaff.set(key, bucket);
  }
  for (const bucket of eventsByPitchStaff.values()) {
    bucket.sort((a, b) => a.event.quarterPos - b.event.quarterPos);
  }

  const noteIndexByEvent = new Map<number, number>();
  const matchedEventIndexes = new Set<number>();
  const matchedNoteIndexes = new Set<number>();
  const assignUnambiguousMatches = (tolerance: number) => {
    const eventCandidates = events.map((event) => {
      const hand = event.staff === "treble" ? "right" : "left";
      return findNearOnsets(
        notesByPitchHand.get(pitchBucketKey(event.midi, hand)) ?? [],
        event.quarterPos,
        tolerance,
        candidate => candidate.quarterPos,
      );
    });
    const noteCandidates = documentNotes.map((note, noteIndex) => {
      const staff = note.hand === "right" ? "treble" : "bass";
      return findNearOnsets(
        eventsByPitchStaff.get(pitchBucketKey(note.midi, staff)) ?? [],
        indexedNotes[noteIndex]!.quarterPos,
        tolerance,
        candidate => candidate.event.quarterPos,
      );
    });
    for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
      if (matchedEventIndexes.has(eventIndex)) continue;
      const candidates = eventCandidates[eventIndex]!.filter(candidate => !matchedNoteIndexes.has(candidate.noteIndex));
      if (candidates.length !== 1) continue;
      const noteIndex = candidates[0]!.noteIndex;
      const reverse = noteCandidates[noteIndex]!.filter(candidate => !matchedEventIndexes.has(candidate.eventIndex));
      if (reverse.length !== 1 || reverse[0]!.eventIndex !== eventIndex) continue;
      noteIndexByEvent.set(eventIndex, noteIndex);
      matchedEventIndexes.add(eventIndex);
      matchedNoteIndexes.add(noteIndex);
    }
  };
  assignUnambiguousMatches(XML_EXACT_ONSET_MATCH_TOLERANCE_QUARTERS);
  assignUnambiguousMatches(XML_SWUNG_ONSET_MATCH_TOLERANCE_QUARTERS);

  return events.map((event, eventIndex) => {
    const noteIndex = noteIndexByEvent.get(eventIndex);
    if (noteIndex === undefined) {
      return {
        measureNumber: event.measureNumber,
        quarterPos: event.quarterPos,
        midi: event.midi,
        staff: event.staff,
        noteId: null,
        editable: false,
        authoredFinger: event.authoredFinger ?? null,
      };
    }
    const note = documentNotes[noteIndex]!;
    return {
      measureNumber: event.measureNumber,
      quarterPos: event.quarterPos,
      midi: event.midi,
      staff: event.staff,
      noteId: note.noteId,
      editable: note.editable && !event.tieStart && !event.tieStop,
      authoredFinger: event.authoredFinger ?? null,
    };
  });
}

/** Joins OSMD's actual rendered geometry to proven source-note identities. */
export function bindRenderedNoteheads(
  anchors: readonly EngravedNoteheadAnchor[],
  bindings: readonly NoteheadBinding[],
): BoundEngravedNotehead[] {
  const bindingsByKey = new Map<string, NoteheadBinding[]>();
  for (const binding of bindings) {
    const key = bindingBucketKey(binding.measureNumber, binding.staff, binding.midi);
    const bucket = bindingsByKey.get(key) ?? [];
    bucket.push(binding);
    bindingsByKey.set(key, bucket);
  }
  for (const bucket of bindingsByKey.values()) {
    bucket.sort((a, b) => a.quarterPos - b.quarterPos);
  }

  const geometryCountsBySvg = new Map<SVGSVGElement, Map<string, number>>();
  for (const anchor of anchors) {
    const key = [anchor.cx, anchor.cy, anchor.rx, anchor.ry]
      .map((value) => Math.round(value * 1000))
      .join(":");
    const counts = geometryCountsBySvg.get(anchor.svg) ?? new Map<string, number>();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    geometryCountsBySvg.set(anchor.svg, counts);
  }

  return anchors.map((anchor) => {
    const bucket = bindingsByKey.get(
      bindingBucketKey(anchor.measureNumber, anchor.staff, anchor.midi),
    ) ?? [];
    const bindingMatches = findNearOnsets(
      bucket,
      anchor.quarterPos,
      QUARTER_POSITION_EPSILON,
      (binding) => binding.quarterPos,
    );
    const geometryKey = [anchor.cx, anchor.cy, anchor.rx, anchor.ry]
      .map((value) => Math.round(value * 1000))
      .join(":");
    const uniquePhysicalHead =
      !anchor.interactiveAmbiguous &&
      geometryCountsBySvg.get(anchor.svg)?.get(geometryKey) === 1;
    const binding = bindingMatches.length === 1 ? bindingMatches[0]! : null;
    const noteId = uniquePhysicalHead ? binding?.noteId ?? null : null;
    const editable = Boolean(uniquePhysicalHead && binding?.editable && noteId);

    if (anchor.headElement) {
      anchor.headElement.removeAttribute("data-pm-note-pitch");
      anchor.headElement.removeAttribute("data-pm-note-id");
      if (uniquePhysicalHead) {
        anchor.headElement.setAttribute("data-pm-note-pitch", String(anchor.midi));
      }
      if (editable && noteId) {
        anchor.headElement.setAttribute("data-pm-note-id", noteId);
      }
    }

    return {
      ...anchor,
      noteId,
      editable,
      authoredFinger: binding?.authoredFinger ?? null,
    };
  });
}

function removeInteractionOverlay(mount: HTMLElement): void {
  mount.querySelectorAll(`.${INTERACTION_OVERLAY_CLASS}`).forEach((el) => el.remove());
}

/** Renders selection and manual-fingering affordances beside strictly mapped heads. */
export function renderNoteheadInteractionOverlay(
  mount: HTMLElement,
  options: {
    readonly noteheads: readonly BoundEngravedNotehead[];
    readonly selectedNoteId?: string | null;
    readonly manualFingerByNoteId?: ReadonlyMap<string, number>;
    readonly showFingers: boolean;
    readonly theme: "paper" | "dark";
  },
): void {
  removeInteractionOverlay(mount);
  const { noteheads, selectedNoteId, manualFingerByNoteId, showFingers } = options;
  // Overlay lives inside the OSMD SVG, which applies CSS invert(90%) hue-rotate(180deg)
  // in dark theme. Using paper-space colors keeps both Paper and Dark themes high-contrast.
  const groups = new Map<SVGSVGElement, SVGGElement>();
  const getGroup = (svg: SVGSVGElement) => {
    let group = groups.get(svg);
    if (!group) {
      group = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "g");
      group.setAttribute("class", INTERACTION_OVERLAY_CLASS);
      group.setAttribute("pointer-events", "none");
      group.setAttribute("aria-hidden", "true");
      svg.appendChild(group);
      groups.set(svg, group);
    }
    return group;
  };

  for (const anchor of noteheads) {
    if (anchor.interactiveAmbiguous) continue;
    if (!anchor.noteId || !anchor.editable) continue;
    const selected = anchor.noteId === selectedNoteId;
    const finger = showFingers ? manualFingerByNoteId?.get(anchor.noteId) : undefined;
    const showManualOverride =
      Number.isInteger(finger) &&
      finger! >= 1 &&
      finger! <= 5 &&
      finger !== anchor.authoredFinger;
    if (!selected && !showManualOverride) continue;
    const group = getGroup(anchor.svg);

    if (selected) {
      const ring = anchor.svg.ownerDocument.createElementNS(
        "http://www.w3.org/2000/svg",
        "ellipse",
      );
      ring.setAttribute("data-pm-selected-note-id", anchor.noteId);
      ring.setAttribute("cx", String(anchor.cx));
      ring.setAttribute("cy", String(anchor.cy));
      ring.setAttribute("rx", String(anchor.rx + 4));
      ring.setAttribute("ry", String(anchor.ry + 4));
      ring.setAttribute("fill", "none");
      ring.setAttribute("stroke", "#7c3aed");
      ring.setAttribute("stroke-width", "2.5");
      group.appendChild(ring);
    }

    if (showManualOverride) {
      const badge = anchor.svg.ownerDocument.createElementNS(
        "http://www.w3.org/2000/svg",
        "g",
      );
      badge.setAttribute("data-pm-manual-finger-note-id", anchor.noteId);
      const x = anchor.cx + anchor.rx + 3;
      const y = anchor.cy + anchor.ry + 1;
      const plate = anchor.svg.ownerDocument.createElementNS(
        "http://www.w3.org/2000/svg",
        "rect",
      );
      plate.setAttribute("x", String(x));
      plate.setAttribute("y", String(y));
      plate.setAttribute("width", "13");
      plate.setAttribute("height", "13");
      plate.setAttribute("rx", "6.5");
      plate.setAttribute("fill", "#fff7ed");
      plate.setAttribute("stroke", "#c2410c");
      plate.setAttribute("stroke-width", "1");
      const label = anchor.svg.ownerDocument.createElementNS(
        "http://www.w3.org/2000/svg",
        "text",
      );
      label.setAttribute("x", String(x + 6.5));
      label.setAttribute("y", String(y + 9.5));
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("font-size", "9");
      label.setAttribute("font-weight", "700");
      label.setAttribute("fill", "#9a3412");
      label.textContent = String(finger);
      badge.append(plate, label);
      group.appendChild(badge);
    }
  }
}

/** Hit-tests exact OSMD notehead bounds and rejects overlapping/ambiguous heads. */
export function findUnambiguousRenderedNotehead(
  noteheads: readonly BoundEngravedNotehead[],
  clientX: number,
  clientY: number,
): BoundEngravedNotehead | null {
  const hits: BoundEngravedNotehead[] = [];
  const inverseBySvg = new Map<SVGSVGElement, DOMMatrix | null>();
  for (const anchor of noteheads) {
    if (anchor.interactiveAmbiguous) continue;
    let inverse = inverseBySvg.get(anchor.svg);
    if (inverse === undefined) {
      try {
        inverse = anchor.svg.getScreenCTM?.()?.inverse() ?? null;
      } catch {
        inverse = null;
      }
      inverseBySvg.set(anchor.svg, inverse);
    }
    if (!inverse) continue;
    let point: { x: number; y: number };
    if (typeof anchor.svg.createSVGPoint === "function") {
      const svgPoint = anchor.svg.createSVGPoint();
      svgPoint.x = clientX;
      svgPoint.y = clientY;
      const mapped = svgPoint.matrixTransform(inverse);
      point = { x: mapped.x, y: mapped.y };
    } else {
      point = {
        x: inverse.a * clientX + inverse.c * clientY + inverse.e,
        y: inverse.b * clientX + inverse.d * clientY + inverse.f,
      };
    }
    if (![point.x, point.y].every(Number.isFinite)) continue;
    const dx = (point.x - anchor.cx) / anchor.rx;
    const dy = (point.y - anchor.cy) / anchor.ry;
    if (dx * dx + dy * dy <= 1) hits.push(anchor);
  }
  return hits.length === 1 ? hits[0]! : null;
}
