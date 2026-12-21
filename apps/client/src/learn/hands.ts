import type { Course, Exercise, LessonHand } from "./types";
import bluesHands from "./bluesHands.json";

const names: Record<string, [string, string, string, string]> = {
  en: ["Left hand", "Right hand", "Both hands", "Auto"],
  ru: ["Левая рука", "Правая рука", "Обе руки", "Авто"],
  cs: ["Levá ruka", "Pravá ruka", "Obě ruce", "Automaticky"],
  uk: ["Ліва рука", "Права рука", "Обидві руки", "Автоматично"],
  de: ["Linke Hand", "Rechte Hand", "Beide Hände", "Automatisch"],
  es: ["Mano izquierda", "Mano derecha", "Ambas manos", "Automático"],
  it: ["Mano sinistra", "Mano destra", "Entrambe le mani", "Automatico"],
};

export function handLabel(lang: string, hand?: LessonHand) {
  return (names[lang] ?? names.en)[
    hand === "left" ? 0 : hand === "right" ? 1 : hand === "both" ? 2 : 3
  ];
}

// Installed v1 archives predate the hand field. Keep their IDs and progress intact.
export function exerciseHand(
  course: Course,
  exercise: Exercise,
): LessonHand | undefined {
  if (exercise.hand) return exercise.hand;
  if (course.id !== "blues") return undefined;
  const hand = (bluesHands as Record<string, string>)[exercise.id];
  return hand === "left" || hand === "right" || hand === "both"
    ? hand
    : undefined;
}
