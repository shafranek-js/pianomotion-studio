export type Texts = Record<string, string>;

export type Variant = {
  bpm: number;
  midi: string;
};

export type LessonHand = "left" | "right" | "both";

export type Exercise = {
  hand?: LessonHand;
  id: string;
  title: Texts;
  instructions: Texts;
  score?: string;
  variants: Variant[];
  repeats: number;
  manual?: boolean;
};

export type Course = {
  id: string;
  version: string;
  title: Texts;
  guide: Texts;
  modules: { id: string; title: Texts; exercises: Exercise[] }[];
  backing: Variant[];
};

export type Package = {
  course: Course;
  files: Record<string, Uint8Array>;
};