import { equivalentVariant } from "../../apps/client/src/learn/variantEquivalence";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseCourse } from "../../apps/client/src/learn/data";
import { languages } from "../../apps/client/src/learn/labels";
import { load_midi } from "../../packages/engine-ts/src/midiLoader";
import { convertMusicXmlBytesToMidi } from "../../apps/client/src/import/musicXmlImporter";

it("loads every published Blues exercise with the studio's MIDI and notation parsers", async () => {
  const bytes = new Uint8Array(
    readFileSync("apps/client/public/courses/blues.pmcourse"),
  );
  const { course, files } = await parseCourse([
    new File([bytes], "blues.pmcourse"),
  ]);
  expect(course.id).toBe("blues");
  expect(course.modules).toHaveLength(15);
  const items = course.modules.flatMap((m) => m.exercises);
  expect(items).toHaveLength(69);
  expect(course.backing).toHaveLength(4);
  const variants = items.flatMap((e) => e.variants);
  expect(variants).toHaveLength(125);
  for (const exercise of items) {
    for (const v of exercise.variants) {
      expect(equivalentVariant(files, exercise.variants[0]!, v), v.midi).toBe(true);
    }
  }
  expect(equivalentVariant(files, items[0]!.variants[0]!, items[20]!.variants[0]!)).toBe(false);
  for (const text of [
    course.title,
    course.guide,
    ...course.modules.map((m) => m.title),
    ...items.flatMap((e) => [e.title, e.instructions]),
  ]) {
    for (const lang of Object.keys(languages))
      expect(text[lang]?.trim()).toBeTruthy();
  }
  for (const ex of items) {
    expect(ex.score).toBeTruthy();
    expect(
      convertMusicXmlBytesToMidi(files[ex.score!]!).sourceMusicXml,
    ).toContain("score-partwise");
  }
  for (const v of [...variants, ...course.backing]) {
    expect(load_midi(files[v.midi]!).notes.length, v.midi).toBeGreaterThan(0);
  }
}, 30000);
import {
  analyze_midi,
  _engine_version,
} from "../../packages/engine-ts/src/api";
import { exerciseHand } from "../../apps/client/src/learn/hands";
import { scoreHand } from "../../apps/client/src/learn/scoreHand";

it("honors the course assignment before fingering and for installed legacy lessons", async () => {
  const bytes = new Uint8Array(
    readFileSync("apps/client/public/courses/blues.pmcourse"),
  );
  const { course, files } = await parseCourse([
    new File([bytes], "blues.pmcourse"),
  ]);
  const exercises = course.modules.flatMap((m) => m.exercises);
  for (const exercise of exercises) {
    expect(["left", "right", "both"]).toContain(exercise.hand);
    expect(exerciseHand(course, { ...exercise, hand: undefined })).toBe(
      exercise.hand,
    );
    const explicit = scoreHand(files[exercise.score!]);
    if (explicit) expect(exercise.hand, exercise.id).toBe(explicit);
    if (exercise.hand === "both") continue;
    for (const v of exercise.variants) {
      const notes = load_midi(files[v.midi]!, {
        lesson_hand: exercise.hand,
      }).notes;
      expect(new Set(notes.map((n) => n.hand)), v.midi).toEqual(
        new Set([exercise.hand === "right" ? "R" : "L"]),
      );
    }
  }
  for (const [id, hand] of [
    ["m04-e05", "right"],
    ["m04-e06", "right"],
    ["m03-e05", "left"],
    ["m01-e06", "both"],
  ] as const) {
    const exercise = exercises.find((e) => e.id === id)!;
    expect(exercise.hand).toBe(hand);
    const res = analyze_midi(files[exercise.variants[0]!.midi], {
      fixtureId: "imported-midi",
      projectId: "lesson",
      revision: 0,
      requestId: id,
      engineVersion: _engine_version(),
      sampleDense: false,
      lessonHand: hand,
    });
    const expected = new Set(hand === "both" ? ["left", "right"] : [hand]);
    for (const rows of [res.document.notes, res.fingeringPlan.assignments]) {
      expect(new Set(rows.map((n: { hand: string }) => n.hand)), id).toEqual(
        expected,
      );
    }
  }
}, 60000);
