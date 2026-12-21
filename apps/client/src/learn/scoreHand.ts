import { decodeXmlBytes, parseXmlDocument } from "../import/xmlDom";
import type { LessonHand } from "./types";

/** A clef alone describes register, not the hand. Only use explicit part names. */
export function scoreHand(bytes?: Uint8Array): LessonHand | undefined {
  if (!bytes) return;
  try {
    const parts = parseXmlDocument(decodeXmlBytes(bytes)).findAll("score-part");
    const hands = new Set<LessonHand>();
    for (const part of parts) {
      const label = part.textOf("part-name")?.trim() ?? "";
      const left = /\b(?:lh|left[ -]hand)\b|левая рука/i.test(label);
      const right = /\b(?:rh|right[ -]hand)\b|правая рука/i.test(label);
      if (!left && !right) return;
      if (left) hands.add("left");
      if (right) hands.add("right");
    }
    return hands.size === 2 ? "both" : hands.values().next().value;
  } catch {
    return undefined;
  }
}
