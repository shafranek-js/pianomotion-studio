import { describe, expect, it } from "vitest";
import { HAMMER_VOICING_LAYER_OFFSET, selectHammerLayerIndex } from "./hammerVoicing.ts";

describe("Lune hammer voicing layer selection", () => {
  const velocities = [18, 45, 68, 91, 115];

  it("keeps natural on the nearest velocity layer and biases other presets", () => {
    expect(selectHammerLayerIndex(velocities, 68, "natural")).toBe(2);
    expect(selectHammerLayerIndex(velocities, 68, "warm")).toBe(1);
    expect(selectHammerLayerIndex(velocities, 68, "bright")).toBe(3);
    expect(selectHammerLayerIndex(velocities, 68, "brilliant")).toBe(4);
  });

  it("clamps the voice bias to the bank limits and keeps stable velocity ties", () => {
    expect(selectHammerLayerIndex(velocities, 20, "warm")).toBe(0);
    expect(selectHammerLayerIndex(velocities, 120, "brilliant")).toBe(4);
    expect(selectHammerLayerIndex([18, 68], 43, "natural")).toBe(0);
  });

  it("uses the approved layer offsets", () => {
    expect(HAMMER_VOICING_LAYER_OFFSET).toEqual({ warm: -1, natural: 0, bright: 1, brilliant: 2 });
  });
});
