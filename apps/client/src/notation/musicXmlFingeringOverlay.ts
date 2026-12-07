import { decodeXmlEntities, MAX_XML_DEPTH } from "../import/xmlDom";
import {
  selectVisibleFingerings,
  type SparseFingeringNote,
  type StaffFingeringMode,
} from "./sparseFingering";
import type { TempoTimeline } from "./tempoTimeline";
import type { OriginalXmlNoteEvent } from "./noteheadBindings";

export interface OriginalXmlMeasureSpan {
  readonly number: number;
  readonly startQuarters: number;
  readonly endQuarters: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

export interface MusicXmlOverlayResult {
  readonly ok: boolean;
  readonly xml: string;
  readonly measureSpans: readonly OriginalXmlMeasureSpan[];
  readonly noteEvents: readonly OriginalXmlNoteEvent[];
  readonly appliedCount: number;
  readonly authoredCount: number;
  readonly reason: string | null;
}

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const ONSET_MATCH_TOLERANCE_QUARTERS = 0.05;
const COMPUTED_FINGERING_COLOR = "#d97706";

class SpanXmlNode {
  readonly tagName: string;
  readonly localName: string;
  readonly attributes: Record<string, string>;
  readonly openStart: number;
  readonly openEnd: number;
  closeStart: number;
  closeEnd: number;
  readonly selfClosing: boolean;
  readonly children: SpanXmlNode[] = [];
  readonly textParts: string[] = [];

  constructor(
    tagName: string,
    attributes: Record<string, string>,
    openStart: number,
    openEnd: number,
    selfClosing: boolean,
  ) {
    this.tagName = tagName;
    const colonIdx = tagName.indexOf(":");
    this.localName = colonIdx >= 0 ? tagName.slice(colonIdx + 1) : tagName;
    this.attributes = attributes;
    this.openStart = openStart;
    this.openEnd = openEnd;
    this.selfClosing = selfClosing;
    this.closeStart = openEnd;
    this.closeEnd = openEnd;
  }

  get text(): string {
    if (this.children.length === 0) {
      return this.textParts.join("");
    }
    const parts: string[] = [];
    const stack: SpanXmlNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop()!;
      for (let i = 0; i < node.textParts.length; i++) {
        parts.push(node.textParts[i]!);
      }
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
    return parts.join("");
  }

  getAttribute(name: string): string | null {
    if (Object.prototype.hasOwnProperty.call(this.attributes, name)) {
      return this.attributes[name]!;
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(this.attributes)) {
      if (k.toLowerCase() === lower) return v;
    }
    return null;
  }

  child(localName: string): SpanXmlNode | undefined {
    for (const c of this.children) {
      if (c.localName === localName || c.tagName === localName) return c;
    }
    return undefined;
  }

  childrenNamed(localName: string): SpanXmlNode[] {
    const out: SpanXmlNode[] = [];
    for (const c of this.children) {
      if (c.localName === localName || c.tagName === localName) {
        out.push(c);
      }
    }
    return out;
  }

  findFirst(localName: string): SpanXmlNode | undefined {
    const stack: SpanXmlNode[] = [];
    for (let i = this.children.length - 1; i >= 0; i--) {
      stack.push(this.children[i]!);
    }
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.localName === localName || node.tagName === localName) {
        return node;
      }
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
    return undefined;
  }

  textOf(localName: string): string | null {
    const found = this.child(localName);
    return found ? found.text.trim() : null;
  }
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const name = match[1]!;
    const val = match[2] ?? match[3] ?? "";
    attrs[name] = decodeXmlEntities(val);
  }
  return attrs;
}

function parseSpanXml(xmlText: string): SpanXmlNode | null {
  const rootWrapper = new SpanXmlNode("#document", {}, 0, 0, false);
  const stack: SpanXmlNode[] = [rootWrapper];

  let i = 0;
  const len = xmlText.length;
  if (len > 0 && xmlText.charCodeAt(0) === 0xfeff) {
    i = 1;
  }

  while (i < len) {
    const lt = xmlText.indexOf("<", i);
    if (lt === -1) {
      const trailing = xmlText.slice(i);
      if (trailing.trim().length > 0) {
        stack[stack.length - 1]!.textParts.push(decodeXmlEntities(trailing));
      }
      break;
    }

    if (lt > i) {
      const textChunk = xmlText.slice(i, lt);
      if (textChunk.length > 0) {
        stack[stack.length - 1]!.textParts.push(decodeXmlEntities(textChunk));
      }
    }

    if (xmlText.startsWith("<!--", lt)) {
      const endComment = xmlText.indexOf("-->", lt + 4);
      if (endComment === -1) return null;
      i = endComment + 3;
      continue;
    }

    if (xmlText.startsWith("<![CDATA[", lt)) {
      const endCdata = xmlText.indexOf("]]>", lt + 9);
      if (endCdata === -1) return null;
      stack[stack.length - 1]!.textParts.push(xmlText.slice(lt + 9, endCdata));
      i = endCdata + 3;
      continue;
    }

    if (xmlText.startsWith("<?", lt)) {
      const endPi = xmlText.indexOf("?>", lt + 2);
      if (endPi === -1) return null;
      i = endPi + 2;
      continue;
    }

    if (xmlText.startsWith("<!", lt)) {
      let depth = 1;
      let pos = lt + 2;
      let inQuote: string | null = null;
      while (pos < len && depth > 0) {
        const ch = xmlText[pos]!;
        if (inQuote) {
          if (ch === inQuote) inQuote = null;
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === "<") {
          depth += 1;
        } else if (ch === ">") {
          depth -= 1;
        }
        pos += 1;
      }
      if (depth !== 0) return null;
      i = pos;
      continue;
    }

    let gt = lt + 1;
    let inQuote: string | null = null;
    while (gt < len) {
      const ch = xmlText[gt]!;
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === ">") {
        break;
      }
      gt += 1;
    }
    if (gt >= len) return null;

    const rawTag = xmlText.slice(lt + 1, gt).trim();
    const tagEnd = gt + 1;
    i = tagEnd;

    if (rawTag.length === 0) continue;

    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim();
      const closeLocal = closeName.includes(":")
        ? closeName.slice(closeName.indexOf(":") + 1)
        : closeName;
      if (stack.length > 1) {
        const top = stack[stack.length - 1]!;
        if (top.tagName === closeName || top.localName === closeLocal) {
          top.closeStart = lt;
          top.closeEnd = tagEnd;
          stack.pop();
        } else {
          for (let s = stack.length - 1; s >= 1; s -= 1) {
            if (
              stack[s]!.tagName === closeName ||
              stack[s]!.localName === closeLocal
            ) {
              stack[s]!.closeStart = lt;
              stack[s]!.closeEnd = tagEnd;
              stack.length = s;
              break;
            }
          }
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceMatch = /\s/.exec(tagBody);
    const tagName = spaceMatch ? tagBody.slice(0, spaceMatch.index) : tagBody;
    const attrStr = spaceMatch ? tagBody.slice(spaceMatch.index) : "";
    const attrs = attrStr.length > 0 ? parseAttributes(attrStr) : {};

    const node = new SpanXmlNode(tagName, attrs, lt, tagEnd, selfClosing);
    stack[stack.length - 1]!.children.push(node);
    if (!selfClosing) {
      if (stack.length >= MAX_XML_DEPTH + 1) {
        return null;
      }
      stack.push(node);
    }
  }

  return rootWrapper.children[0] ?? null;
}

function escapeXmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function formatPitchLabel(step: string, alter: number, octave: number): string {
  const acc = alter > 0 ? "♯" : alter < 0 ? "♭" : "";
  return `${step}${acc}${octave}`;
}

interface PartSelectionMeta {
  readonly id: string;
  readonly isPiano: boolean;
  readonly isPercussion: boolean;
}

function selectPrimaryPianoPart(root: SpanXmlNode): SpanXmlNode | null {
  const parts = root.childrenNamed("part");
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0]!;

  const metaById = new Map<string, PartSelectionMeta>();
  const partList = root.child("part-list");
  if (partList) {
    for (const sp of partList.childrenNamed("score-part")) {
      const id = sp.getAttribute("id") ?? "";
      const name = (
        sp.textOf("part-name") ||
        sp.textOf("instrument-name") ||
        id
      ).toLowerCase();
      const midiInstr = sp.findFirst("midi-instrument");
      const rawChannel = Number.parseInt(
        midiInstr?.textOf("midi-channel") ?? "1",
        10,
      );
      const rawProgram = Number.parseInt(
        midiInstr?.textOf("midi-program") ?? "",
        10,
      );
      const unpitched = sp.findFirst("midi-unpitched") !== undefined;
      const isPercussion =
        rawChannel === 10 ||
        unpitched ||
        /\b(drum|percussion|timpani|cymbal|snare)\b/i.test(name);
      const isPianoByName =
        /\b(piano|pianoforte|klavier|grand|keyboard|harpsichord|clavier|rh|lh|right hand|left hand)\b/i.test(
          name,
        ) || name.includes("фортепиано");
      const isPianoByProgram =
        Number.isFinite(rawProgram) && rawProgram >= 1 && rawProgram <= 8;
      metaById.set(id, {
        id,
        isPiano: !isPercussion && (isPianoByName || isPianoByProgram),
        isPercussion,
      });
    }
  }

  const hasTwoStaves = (part: SpanXmlNode): boolean => {
    const stavesText = part.findFirst("staves")?.text.trim();
    return stavesText ? Number.parseInt(stavesText, 10) >= 2 : false;
  };

  const explicitPiano = parts.find((p) => {
    const id = p.getAttribute("id") ?? "";
    const meta = metaById.get(id);
    if (meta?.isPercussion) return false;
    return meta?.isPiano || hasTwoStaves(p);
  });
  if (explicitPiano) return explicitPiano;

  const nonPercussion = parts.find((p) => {
    const id = p.getAttribute("id") ?? "";
    return !metaById.get(id)?.isPercussion;
  });
  return nonPercussion ?? parts[0]!;
}

interface CandidateXmlNote {
  readonly node: SpanXmlNode;
  readonly onsetQuarters: number;
  readonly midiPitch: number;
  readonly staff: number;
  readonly label: string;
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

interface IndexedInputNote {
  readonly note: SparseFingeringNote;
  readonly onsetQuarters: number;
}

function failResult(originalXml: string, reason: string): MusicXmlOverlayResult {
  return {
    ok: false,
    xml: originalXml,
    measureSpans: [],
    noteEvents: [],
    appliedCount: 0,
    authoredCount: 0,
    reason,
  };
}

/**
 * Applies computed fingerings (and optional note names) onto an original MusicXML string
 * without mutating the input or overwriting authored `<fingering>` elements, and extracts
 * linear measure timing spans.
 *
 * Fail-closed when the score contains `<repeat>` / `<ending>` elements so the caller can
 * fall back to a synchronized quantized view without measure desynchronization.
 */
export function applyFingeringOverlayToMusicXml(
  originalXml: string,
  notes: readonly SparseFingeringNote[],
  tempoTimeline: TempoTimeline,
  fingeringMode: StaffFingeringMode,
  showNoteNames = false,
): MusicXmlOverlayResult {
  if (!originalXml || originalXml.trim().length === 0) {
    return failResult(originalXml, "empty-musicxml");
  }

  const root = parseSpanXml(originalXml);
  if (!root) {
    return failResult(originalXml, "malformed-musicxml");
  }
  if (root.localName !== "score-partwise") {
    return failResult(originalXml, "unsupported-score-format");
  }

  const selectedPart = selectPrimaryPianoPart(root);
  if (!selectedPart) {
    return failResult(originalXml, "no-parts");
  }

  // Fail-closed on repeats / alternate endings (non-linear playback timeline).
  if (
    selectedPart.findFirst("repeat") !== undefined ||
    selectedPart.findFirst("ending") !== undefined
  ) {
    return failResult(originalXml, "repeats-not-linear");
  }

  const measureNodes = selectedPart.childrenNamed("measure");
  if (measureNodes.length === 0) {
    return failResult(originalXml, "no-measures");
  }

  let divisions = 1;
  let timeBeats = 4;
  let timeBeatType = 4;
  let transposeSemitones = 0;
  let measureStartQuarters = 0;

  const measureSpans: OriginalXmlMeasureSpan[] = [];
  const noteEvents: OriginalXmlNoteEvent[] = [];
  const candidates: CandidateXmlNote[] = [];
  let authoredCount = 0;

  for (let mIdx = 0; mIdx < measureNodes.length; mIdx += 1) {
    const measure = measureNodes[mIdx]!;
    const rawMeasureNum = Number.parseInt(measure.getAttribute("number") ?? "", 10);
    const measureNumber = Number.isFinite(rawMeasureNum) ? rawMeasureNum : mIdx + 1;

    let cursorQuarters = measureStartQuarters;
    let maxQuartersInMeasure = measureStartQuarters;
    const lastNoteOnsetByVoiceStaff = new Map<string, number>();

    for (const child of measure.children) {
      const tag = child.localName;

      if (tag === "attributes") {
        const divText = child.textOf("divisions");
        if (divText) {
          const parsed = Number.parseFloat(divText);
          if (Number.isFinite(parsed) && parsed > 0) {
            divisions = parsed;
          }
        }
        const timeNode = child.child("time");
        if (timeNode) {
          const beats = Number.parseInt(timeNode.textOf("beats") ?? "", 10);
          const beatType = Number.parseInt(timeNode.textOf("beat-type") ?? "", 10);
          if (
            Number.isFinite(beats) &&
            beats >= 1 &&
            Number.isFinite(beatType) &&
            beatType >= 1
          ) {
            timeBeats = beats;
            timeBeatType = beatType;
          }
        }
        const transposeNode = child.child("transpose");
        if (transposeNode) {
          const chrom = Number.parseInt(
            transposeNode.textOf("chromatic") ?? "0",
            10,
          );
          const oct = Number.parseInt(
            transposeNode.textOf("octave-change") ?? "0",
            10,
          );
          transposeSemitones =
            (Number.isFinite(chrom) ? chrom : 0) +
            (Number.isFinite(oct) ? oct * 12 : 0);
        }
        continue;
      }

      if (tag === "backup") {
        const dur = Number.parseFloat(child.textOf("duration") ?? "0");
        if (Number.isFinite(dur) && dur > 0) {
          cursorQuarters = Math.max(
            measureStartQuarters,
            cursorQuarters - dur / divisions,
          );
        }
        continue;
      }

      if (tag === "forward") {
        const dur = Number.parseFloat(child.textOf("duration") ?? "0");
        if (Number.isFinite(dur) && dur > 0) {
          cursorQuarters += dur / divisions;
          if (cursorQuarters > maxQuartersInMeasure) {
            maxQuartersInMeasure = cursorQuarters;
          }
        }
        continue;
      }

      if (tag === "note") {
        const isGrace = child.child("grace") !== undefined;
        const isChord = child.child("chord") !== undefined;
        const isRest = child.child("rest") !== undefined;
        const voice = child.textOf("voice") ?? "1";
        const staffNum = Number.parseInt(child.textOf("staff") ?? "1", 10);
        const staff = Number.isFinite(staffNum) && staffNum >= 1 ? staffNum : 1;

        const rawDur = Number.parseFloat(child.textOf("duration") ?? "0");
        const durQuarters =
          isGrace || !Number.isFinite(rawDur) || rawDur <= 0 ? 0 : rawDur / divisions;

        const voiceStaffKey = `${staff}:${voice}`;
        const onsetQuarters = isChord
          ? (lastNoteOnsetByVoiceStaff.get(voiceStaffKey) ?? cursorQuarters)
          : cursorQuarters;

        if (!isChord && !isGrace) {
          lastNoteOnsetByVoiceStaff.set(voiceStaffKey, onsetQuarters);
          cursorQuarters += durQuarters;
          if (cursorQuarters > maxQuartersInMeasure) {
            maxQuartersInMeasure = cursorQuarters;
          }
        }

        if (isRest || isGrace) continue;

        const pitchNode = child.child("pitch");
        if (!pitchNode) continue;

        const step = (pitchNode.textOf("step") ?? "").toUpperCase();
        const semitone = STEP_TO_SEMITONE[step];
        const alterRaw = Number.parseFloat(pitchNode.textOf("alter") ?? "0");
        const alter = Number.isFinite(alterRaw) ? alterRaw : 0;
        const octave = Number.parseInt(pitchNode.textOf("octave") ?? "", 10);
        if (semitone === undefined || !Number.isFinite(octave)) continue;

        const midiPitch = Math.max(
          0,
          Math.min(
            127,
            Math.round((octave + 1) * 12 + semitone + alter + transposeSemitones),
          ),
        );

        let tieStart = false;
        let tieStop = false;
        for (const tie of child.childrenNamed("tie")) {
          const tieType = tie.getAttribute("type")?.toLowerCase();
          if (tieType === "start") tieStart = true;
          if (tieType === "stop") tieStop = true;
        }
        const notations = child.child("notations");
        if (notations) {
          for (const tied of notations.childrenNamed("tied")) {
            const tieType = tied.getAttribute("type")?.toLowerCase();
            if (tieType === "start") tieStart = true;
            if (tieType === "stop") tieStop = true;
          }
        }

        const existingFingering = notations
          ?.child("technical")
          ?.child("fingering");
        const hasAuthoredFingering =
          existingFingering !== undefined && existingFingering.text.trim().length > 0;
        const rawAuthoredFinger = Number.parseInt(
          existingFingering?.text.trim() ?? "",
          10,
        );
        const authoredFinger =
          hasAuthoredFingering && Number.isInteger(rawAuthoredFinger) &&
          rawAuthoredFinger >= 1 && rawAuthoredFinger <= 5
            ? rawAuthoredFinger
            : null;
        noteEvents.push({
          measureNumber,
          quarterPos: onsetQuarters,
          midi: midiPitch,
          staff: staff === 1 ? "treble" : "bass",
          tieStart,
          tieStop,
          authoredFinger,
        });
        if (hasAuthoredFingering) {
          authoredCount += 1;
          continue;
        }

        if (tieStop || child.selfClosing) continue;

        candidates.push({
          node: child,
          onsetQuarters,
          midiPitch,
          staff,
          label: formatPitchLabel(step, alter, octave),
        });
      }
    }

    const nominalQuarters = (timeBeats * 4) / Math.max(1, timeBeatType);
    const measureEndQuarters = Math.max(
      maxQuartersInMeasure,
      measureStartQuarters + nominalQuarters,
    );

    measureSpans.push({
      number: measureNumber,
      startQuarters: measureStartQuarters,
      endQuarters: measureEndQuarters,
      startSeconds: tempoTimeline.quartersToSeconds(measureStartQuarters),
      endSeconds: tempoTimeline.quartersToSeconds(measureEndQuarters),
    });

    measureStartQuarters = measureEndQuarters;
  }

  if (fingeringMode === "off" && !showNoteNames) {
    return {
      ok: true,
      xml: originalXml,
      measureSpans,
      noteEvents,
      appliedCount: 0,
      authoredCount,
      reason: null,
    };
  }

  const quarterSeconds = 60 / Math.max(20, tempoTimeline.initialBpm || 120);
  const visibleFingerings = selectVisibleFingerings(
    notes,
    fingeringMode,
    quarterSeconds,
  );

  const indexedByPitch = new Map<number, IndexedInputNote[]>();
  for (const note of notes) {
    const pitch = Math.round(note.pitch);
    const bucket = indexedByPitch.get(pitch) ?? [];
    bucket.push({
      note,
      onsetQuarters: tempoTimeline.secondsToQuarters(note.startSeconds),
    });
    indexedByPitch.set(pitch, bucket);
  }

  const edits: TextEdit[] = [];
  let appliedCount = 0;

  for (const cand of candidates) {
    let labelText = "";

    if (fingeringMode !== "off") {
      const bucket = indexedByPitch.get(cand.midiPitch);
      if (bucket && bucket.length > 0) {
        let matches = bucket.filter(
          (entry) =>
            Math.abs(entry.onsetQuarters - cand.onsetQuarters) <=
            ONSET_MATCH_TOLERANCE_QUARTERS,
        );
        if (matches.length > 1) {
          const expectedHand: "left" | "right" = cand.staff === 1 ? "right" : "left";
          const handMatches = matches.filter(
            (entry) => entry.note.hand === expectedHand,
          );
          if (handMatches.length === 1) {
            matches = handMatches;
          }
        }

        if (matches.length === 1) {
          const matchedNote = matches[0]!.note;
          const visibleFinger = visibleFingerings.get(matchedNote.noteId);
          if (visibleFinger !== undefined) {
            labelText = showNoteNames
              ? `${visibleFinger}·${cand.label}`
              : String(visibleFinger);
          }
        }
      }
    }

    if (!labelText && showNoteNames) {
      labelText = cand.label;
    }

    if (!labelText) continue;

    const placement = cand.staff === 1 ? "above" : "below";
    const fingeringTag = `<fingering color="${COMPUTED_FINGERING_COLOR}" placement="${placement}">${escapeXmlText(labelText)}</fingering>`;

    const notations = cand.node.child("notations");
    if (notations) {
      if (notations.selfClosing) {
        edits.push({
          start: notations.openStart,
          end: notations.closeEnd,
          replacement: `<notations><technical>${fingeringTag}</technical></notations>`,
        });
      } else {
        const technical = notations.child("technical");
        if (technical) {
          if (technical.selfClosing) {
            edits.push({
              start: technical.openStart,
              end: technical.closeEnd,
              replacement: `<technical>${fingeringTag}</technical>`,
            });
          } else {
            edits.push({
              start: technical.closeStart,
              end: technical.closeStart,
              replacement: fingeringTag,
            });
          }
        } else {
          edits.push({
            start: notations.closeStart,
            end: notations.closeStart,
            replacement: `<technical>${fingeringTag}</technical>`,
          });
        }
      }
    } else {
      edits.push({
        start: cand.node.closeStart,
        end: cand.node.closeStart,
        replacement: `<notations><technical>${fingeringTag}</technical></notations>`,
      });
    }

    appliedCount += 1;
  }

  if (edits.length === 0) {
    return {
      ok: true,
      xml: originalXml,
      measureSpans,
      noteEvents,
      appliedCount: 0,
      authoredCount,
      reason: null,
    };
  }

  // Apply splices from end to start so character offsets remain valid.
  edits.sort((a, b) => b.start - a.start);
  let outputXml = originalXml;
  for (const edit of edits) {
    outputXml =
      outputXml.slice(0, edit.start) +
      edit.replacement +
      outputXml.slice(edit.end);
  }

  return {
    ok: true,
    xml: outputXml,
    measureSpans,
    noteEvents,
    appliedCount,
    authoredCount,
    reason: null,
  };
}
