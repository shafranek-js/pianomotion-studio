import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { PianoScene3D, type Camera3DPreset } from "./pianoScene3d";

type TestScene = {
  target: { clientWidth: number; clientHeight: number };
  fixedViewport: { width: number; height: number; resolution: 1 } | undefined;
  isDestroyed: boolean;
  currentPreset: Camera3DPreset;
  presetCameraDistance: number;
  lastViewportFitDistance: number | null;
  keyboardFocusActive: boolean;
  keyboardFocusRestoreState: unknown;
  cameraTarget: THREE.Vector3;
  camera: THREE.PerspectiveCamera;
  controls: null;
  canvas: { style: { display: string }; setAttribute: (name: string, value: string) => void };
  renderer: { setSize: (...args: number[]) => void };
  stage3D: { setViewportWidth: (width: number) => void };
  renderFrame: () => void;
  isUpdatingControlsInternally: boolean;
  currentTransportTime: number;
  lastActiveNotes: number[];
  update: (...args: unknown[]) => void;
  resize: () => void;
  setVisible: (visible: boolean) => void;
  setKeyboardFocus: (enabled: boolean) => void;
  getCameraPreset: () => Camera3DPreset;
  setCameraPreset: (preset: Camera3DPreset) => void;
};

function makeScene(width: number, height: number): TestScene {
  const scene = Object.create(PianoScene3D.prototype) as unknown as TestScene;
  scene.target = { clientWidth: width, clientHeight: height };
  scene.fixedViewport = undefined;
  scene.isDestroyed = false;
  scene.currentPreset = "concert";
  scene.presetCameraDistance = 0;
  scene.lastViewportFitDistance = null;
  scene.keyboardFocusActive = false;
  scene.keyboardFocusRestoreState = null;
  scene.cameraTarget = new THREE.Vector3(0, 0.2, -4.2);
  scene.camera = new THREE.PerspectiveCamera(38, width / height, 0.5, 360);
  scene.camera.position.set(0, 25.5, 20.5);
  scene.canvas = { style: { display: "block" }, setAttribute: vi.fn() };
  scene.controls = null;
  scene.renderer = { setSize: vi.fn() };
  scene.stage3D = { setViewportWidth: vi.fn() };
  scene.renderFrame = vi.fn();
  scene.isUpdatingControlsInternally = false;
  scene.currentTransportTime = 0;
  scene.lastActiveNotes = [];
  scene.update = vi.fn();
  return scene;
}

describe("PianoScene3D Keyboard Focus", () => {
  it("restores the user's camera and preset after focus is disabled", () => {
    const scene = makeScene(480, 270);
    scene.resize();
    const originalPosition = scene.camera.position.clone();
    const originalFov = scene.camera.fov;
    const originalDistance = scene.camera.position.distanceTo(scene.cameraTarget);
    const originalPreset = scene.getCameraPreset();

    scene.setKeyboardFocus(true);
    expect(scene.camera.position.distanceTo(scene.cameraTarget)).toBeGreaterThan(originalDistance);
    expect(scene.canvas.setAttribute).toHaveBeenLastCalledWith("data-keyboard-focus", "true");

    scene.setKeyboardFocus(false);
    expect(scene.camera.position.distanceTo(originalPosition)).toBeLessThan(1e-6);
    expect(scene.camera.fov).toBeCloseTo(originalFov, 8);
    expect(scene.getCameraPreset()).toBe(originalPreset);
    expect(scene.canvas.setAttribute).toHaveBeenLastCalledWith("data-keyboard-focus", "false");
  });

  it("keeps an explicit camera preset selected while focus is active", () => {
    const scene = makeScene(480, 270);
    scene.resize();
    scene.setKeyboardFocus(true);
    scene.setCameraPreset("side_arch");
    scene.setKeyboardFocus(false);

    expect(scene.getCameraPreset()).toBe("side_arch");
  });

  it("ignores zero-sized hidden panes and resizes to the actual measured aspect", () => {
    const scene = makeScene(0, 0);
    const originalAspect = scene.camera.aspect;
    scene.resize();
    expect(scene.camera.aspect).toBe(originalAspect);
    expect(scene.renderer.setSize).not.toHaveBeenCalled();

    scene.target.clientWidth = 355;
    scene.target.clientHeight = 767;
    scene.resize();
    expect(scene.camera.aspect).toBeCloseTo(355 / 767, 8);
    expect(scene.renderer.setSize).toHaveBeenLastCalledWith(355, 767);
  });

  it("does not alter fixed export cameras", () => {
    const scene = makeScene(480, 270);
    scene.fixedViewport = { width: 1920, height: 1080, resolution: 1 };
    const originalPosition = scene.camera.position.clone();
    scene.setKeyboardFocus(true);

    expect(scene.camera.position.distanceTo(originalPosition)).toBe(0);
    expect(scene.keyboardFocusActive).toBe(false);
  });

  it("preserves a manually zoomed camera when visibility is unchanged", () => {
    const scene = makeScene(355, 767);
    scene.cameraTarget.set(0.35, 0.12, -6.8);
    scene.camera.position.set(1.7, 0.4, -5.5);
    scene.camera.fov = 46;
    const originalPosition = scene.camera.position.clone();
    const originalTarget = scene.cameraTarget.clone();
    const originalFov = scene.camera.fov;

    scene.setVisible(true);

    expect(scene.camera.position.distanceTo(originalPosition)).toBe(0);
    expect(scene.cameraTarget.distanceTo(originalTarget)).toBe(0);
    expect(scene.camera.fov).toBe(originalFov);
    expect(scene.renderer.setSize).not.toHaveBeenCalled();
    expect(scene.update).not.toHaveBeenCalled();
  });

  it("still resizes and updates when shown after being hidden", () => {
    const scene = makeScene(480, 270);
    const resize = vi.spyOn(scene, "resize");

    scene.setVisible(false);
    expect(scene.canvas.style.display).toBe("none");
    expect(resize).not.toHaveBeenCalled();

    scene.setVisible(true);
    expect(scene.canvas.style.display).toBe("block");
    expect(resize).toHaveBeenCalledOnce();
    expect(scene.update).toHaveBeenCalledOnce();
  });
});
