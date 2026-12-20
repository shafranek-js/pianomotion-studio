export type PedalController = 64 | 66 | 67;

/** Preserve CC64 depth when continuous mode is on; otherwise use the MIDI damper threshold. */
export function normalizePedalValue(controller: PedalController, value: number, continuousPedal: boolean): number {
  const bounded = Math.max(0, Math.min(127, Math.round(Number.isFinite(value) ? value : 0)));
  return controller === 64 && !continuousPedal ? (bounded >= 64 ? 127 : 0) : bounded;
}
