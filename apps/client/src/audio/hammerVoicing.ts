import type { HammerVoicing } from "../settings/types.ts";

/** Layer offset from the velocity-nearest sample, clamped to the available bank. */
export const HAMMER_VOICING_LAYER_OFFSET: Readonly<Record<HammerVoicing, number>> = {
  warm: -1,
  natural: 0,
  bright: 1,
  brilliant: 2,
};

/** Pick the velocity layer used by a newly struck note. */
export function selectHammerLayerIndex(
  layerVelocities: readonly number[],
  velocity: number,
  voicing: HammerVoicing,
): number {
  if (layerVelocities.length === 0) throw new Error("At least one sample velocity layer is required.");
  const boundedVelocity = Math.max(1, Math.min(127, Math.round(velocity)));
  let nearest = 0;
  for (let index = 1; index < layerVelocities.length; index += 1) {
    if (Math.abs(layerVelocities[index]! - boundedVelocity) < Math.abs(layerVelocities[nearest]! - boundedVelocity)) {
      nearest = index;
    }
  }
  return Math.max(0, Math.min(layerVelocities.length - 1, nearest + HAMMER_VOICING_LAYER_OFFSET[voicing]));
}
