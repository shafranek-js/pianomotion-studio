import { describe, expect, it, vi } from "vitest";
import type { MotionPlan, MotionPose } from "@handthesia/contracts";
import { HandsView } from "./handsView";
import type { KeyboardLayout } from "./keyboardView";

const leftPose = {
  hand: "left",
  transportTimeSeconds: 0,
  layerOrder: 0,
  bones: [],
  joints: [],
} as MotionPose;
const rightPose = { ...leftPose, hand: "right" as const };

describe("HandsView lesson hand mask", () => {
  it("clears the inactive hand and restores both hands when switched back", () => {
    const view = new HandsView();
    view.setKeyboardLayout({} as KeyboardLayout);
    view.setMotionPlan({ poses: [leftPose, rightPose] } as MotionPlan);
    const leftRender = vi.spyOn(view.leftRenderer, "render").mockImplementation(() => {});
    const rightRender = vi.spyOn(view.rightRenderer, "render").mockImplementation(() => {});
    const rightClear = vi.spyOn(view.rightRenderer, "clear");

    view.update(0);
    expect(leftRender).toHaveBeenCalledOnce();
    expect(rightRender).toHaveBeenCalledOnce();

    view.setLessonHand("left");
    expect(rightClear).toHaveBeenCalled();
    expect(view.rightRenderer.container.visible).toBe(false);
    expect(leftRender).toHaveBeenCalledTimes(2);
    expect(rightRender).toHaveBeenCalledOnce();

    view.setLessonHand("both");
    expect(view.leftRenderer.container.visible).toBe(true);
    expect(view.rightRenderer.container.visible).toBe(true);
    expect(leftRender).toHaveBeenCalledTimes(3);
    expect(rightRender).toHaveBeenCalledTimes(2);
    view.destroy();
  });
});
