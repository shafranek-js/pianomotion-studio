import { describe, expect, it, vi } from "vitest";
import type { MotionPose } from "@handthesia/contracts";
import { filterLessonHandPoses, PianoScene3D } from "./pianoScene3d";

const leftPose = {
  hand: "left",
  transportTimeSeconds: 0,
  layerOrder: 0,
  bones: [],
  joints: [],
} as MotionPose;
const rightPose = { ...leftPose, hand: "right" as const };

describe("PianoScene3D lesson hand mask", () => {
  it("keeps both pose streams in both-hand mode and masks the inactive stream in single-hand modes", () => {
    expect(filterLessonHandPoses("both", leftPose, rightPose)).toEqual({ left: leftPose, right: rightPose });
    expect(filterLessonHandPoses("left", leftPose, rightPose)).toEqual({ left: leftPose, right: null });
    expect(filterLessonHandPoses("right", leftPose, rightPose)).toEqual({ left: null, right: rightPose });
  });

  it("clears the hidden rig immediately when the requested hand changes", () => {
    const scene = Object.create(PianoScene3D.prototype) as {
      setLessonHand: (hand: "left" | "right" | "both") => void;
      lessonHand: "left" | "right" | "both";
      leftHandContactTargets: unknown[];
      rightHandContactTargets: unknown[];
      leftHand3D: { clear: () => void };
      rightHand3D: { clear: () => void };
      currentTransportTime: number;
      lastActiveNotes: number[];
      update: (...args: unknown[]) => void;
    };
    const leftClear = vi.fn();
    const rightClear = vi.fn();
    scene.lessonHand = "both";
    scene.leftHandContactTargets = [{}];
    scene.rightHandContactTargets = [{}];
    scene.leftHand3D = { clear: leftClear };
    scene.rightHand3D = { clear: rightClear };
    scene.currentTransportTime = 0;
    scene.lastActiveNotes = [];
    scene.update = vi.fn();

    scene.setLessonHand("left");
    expect(rightClear).toHaveBeenCalledOnce();
    expect(scene.rightHandContactTargets).toEqual([]);
    expect(scene.leftHandContactTargets).toHaveLength(1);
    expect(scene.update).toHaveBeenCalledOnce();
  });
});
