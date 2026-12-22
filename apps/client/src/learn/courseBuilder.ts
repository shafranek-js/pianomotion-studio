import { strToU8, zipSync } from "fflate";
import type { Course, Exercise, LessonHand, Package, Variant } from "./types";

export interface CourseBuilderVariantDraft {
  id: string;
  bpm: number;
  filename: string;
  bytes: Uint8Array;
}

export interface CourseBuilderExerciseDraft {
  id: string;
  title: string;
  instructions: string;
  hand: LessonHand;
  repeats: number;
  variants: CourseBuilderVariantDraft[];
  scoreFilename?: string;
  scoreBytes?: Uint8Array;
}

export interface CourseBuilderModuleDraft {
  id: string;
  title: string;
  exercises: CourseBuilderExerciseDraft[];
}

export interface CourseBuilderDraft {
  title: string;
  guide: string;
  language: string;
  modules: CourseBuilderModuleDraft[];
}

function safeSlug(input: string, fallback: string, used: Set<string>): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .slice(0, 48);
  const base = cleaned || fallback;
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 40)}-${n}`;
    n += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * Extracts the first MIDI Set Tempo meta event (FF 51 03 tt tt tt) as BPM.
 * Falls back to 120 BPM if the file has no tempo meta event or cannot be parsed.
 */
export function detectMidiBpm(bytes: Uint8Array): number {
  for (let i = 0; i + 5 < bytes.length; i += 1) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0x51 && bytes[i + 2] === 0x03) {
      const mpqn = ((bytes[i + 3]! << 16) | (bytes[i + 4]! << 8) | bytes[i + 5]!) >>> 0;
      if (mpqn > 0) {
        const bpm = Math.round(60_000_000 / mpqn);
        if (Number.isFinite(bpm) && bpm >= 20 && bpm <= 300) {
          return bpm;
        }
      }
    }
  }
  return 120;
}

export function buildCoursePackage(draft: CourseBuilderDraft): Package {
  const lang = /^[a-z]{2,3}$/.test(draft.language) ? draft.language : "en";
  const courseTitle = draft.title.trim();
  if (!courseTitle) {
    throw new Error("Course title is required.");
  }
  if (!draft.modules.length) {
    throw new Error("Add at least one module.");
  }

  const courseIds = new Set<string>();
  const moduleIds = new Set<string>();
  const exerciseIds = new Set<string>();
  const files: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  const id = safeSlug(courseTitle, "custom-course", courseIds);

  const modules: Course["modules"] = [];
  for (const [mIdx, rawMod] of draft.modules.entries()) {
    const modTitle = rawMod.title.trim() || `Module ${mIdx + 1}`;
    const modId = safeSlug(modTitle, `module-${mIdx + 1}`, moduleIds);
    if (!rawMod.exercises.length) {
      throw new Error(`Module "${modTitle}" needs at least one exercise.`);
    }

    const exercises: Exercise[] = [];
    for (const [eIdx, rawEx] of rawMod.exercises.entries()) {
      const exTitle = rawEx.title.trim() || `Exercise ${eIdx + 1}`;
      const exId = safeSlug(exTitle, `exercise-${mIdx + 1}-${eIdx + 1}`, exerciseIds);
      if (!rawEx.variants.length) {
        throw new Error(`Exercise "${exTitle}" needs at least one MIDI file.`);
      }

      const seenBpms = new Set<number>();
      const variants: Variant[] = [];
      for (const rawVar of rawEx.variants) {
        const bpm = Math.round(rawVar.bpm);
        if (!Number.isInteger(bpm) || bpm < 20 || bpm > 300) {
          throw new Error(`Exercise "${exTitle}" has an invalid BPM (${rawVar.bpm}).`);
        }
        if (seenBpms.has(bpm)) {
          throw new Error(`Exercise "${exTitle}" has duplicate ${bpm} BPM variants. Set unique tempos.`);
        }
        seenBpms.add(bpm);
        const midiPath = `midi/${exId}_${bpm}bpm.mid`;
        files[midiPath] = rawVar.bytes;
        variants.push({ bpm, midi: midiPath });
      }
      variants.sort((a, b) => a.bpm - b.bpm);

      let scorePath: string | undefined;
      if (rawEx.scoreBytes && rawEx.scoreBytes.byteLength > 0) {
        scorePath = `scores/${exId}.musicxml`;
        files[scorePath] = rawEx.scoreBytes;
      }

      const repeats = Math.max(1, Math.min(20, Math.round(rawEx.repeats || 3)));
      exercises.push({
        id: exId,
        title: { [lang]: exTitle },
        instructions: rawEx.instructions.trim() ? { [lang]: rawEx.instructions.trim() } : {},
        hand: rawEx.hand,
        repeats,
        variants,
        ...(scorePath ? { score: scorePath } : {}),
      });
    }

    modules.push({
      id: modId,
      title: { [lang]: modTitle },
      exercises,
    });
  }

  const course: Course = {
    id,
    version: "1.0.0",
    title: { [lang]: courseTitle },
    guide: draft.guide.trim() ? { [lang]: draft.guide.trim() } : {},
    modules,
    backing: [],
  };

  return { course, files };
}

export function exportCourseArchive(pkg: Package): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    "course.json": strToU8(JSON.stringify(pkg.course, null, 2)),
  };
  for (const [entryPath, bytes] of Object.entries(pkg.files)) {
    entries[entryPath] = bytes;
  }
  return zipSync(entries, { level: 6 });
}
