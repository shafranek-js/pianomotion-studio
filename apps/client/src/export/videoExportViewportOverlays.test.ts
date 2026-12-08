import { describe, expect, it, vi } from "vitest";
import type { SongDocument } from "@handthesia/contracts";
import {
  computeExportCompositeLayout,
  createExportChordRenderer,
} from "./videoExportViewportOverlays";
import type { ExportStaffViewportConfig } from "./types";

function makeStaffConfig(overrides: Partial<ExportStaffViewportConfig> = {}): ExportStaffViewportConfig {
  return {
    enabled: true,
    layout: "ribbon",
    splitRatio: 0.55,
    theme: "dark",
    zoom: 1.2,
    fingeringMode: "off",
    showNoteNames: false,
    quantization: "eighth",
    timeSignatureOverride: "auto",
    sourceMusicXml: null,
    showHarmony: false,
    showGuideNotes: false,
    showIntervalArcs: false,
    ...overrides,
  };
}

describe("computeExportCompositeLayout", () => {
  it("returns direct full-frame scene layout when no overlays are active", () => {
    const layout = computeExportCompositeLayout(1920, 1080, {
      showFallingNotes: true,
      showHands: true,
      staff: null,
      chordRibbon: null,
    });
    expect(layout.needsCompositing).toBe(false);
    expect(layout.chordRect).toBeNull();
    expect(layout.staffRect).toBeNull();
    expect(layout.sceneRect).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it("allocates proportional even-height ribbon strip above the piano scene", () => {
    const layout = computeExportCompositeLayout(1920, 1080, {
      showFallingNotes: true,
      showHands: true,
      staff: makeStaffConfig({
        layout: "ribbon",
        liveContentHeightPx: 200,
        liveWorkspaceHeightPx: 800,
      }),
    });
    expect(layout.needsCompositing).toBe(true);
    expect(layout.chordRect).toBeNull();
    expect(layout.staffRect).toEqual({ x: 0, y: 0, width: 1920, height: 270 });
    expect(layout.sceneRect).toEqual({ x: 0, y: 270, width: 1920, height: 810 });
    expect(layout.staffRect!.height % 2).toBe(0);
    expect(layout.sceneRect!.height % 2).toBe(0);
  });

  it("respects splitRatio in split mode", () => {
    const layout = computeExportCompositeLayout(1920, 1080, {
      showFallingNotes: false,
      showHands: true,
      staff: makeStaffConfig({ layout: "split", splitRatio: 0.6 }),
    });
    expect(layout.needsCompositing).toBe(true);
    expect(layout.staffRect).toEqual({ x: 0, y: 0, width: 1920, height: 648 });
    expect(layout.sceneRect).toEqual({ x: 0, y: 648, width: 1920, height: 432 });
  });

  it("allocates the full frame to sheet music in sheet-only mode", () => {
    const layout = computeExportCompositeLayout(1920, 1080, {
      showFallingNotes: true,
      showHands: true,
      staff: makeStaffConfig({ layout: "sheet" }),
    });
    expect(layout.needsCompositing).toBe(true);
    expect(layout.staffRect).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(layout.sceneRect).toBeNull();
  });

  it("stacks chord ribbon, staff ribbon, and piano scene without overlap", () => {
    const layout = computeExportCompositeLayout(1280, 720, {
      showFallingNotes: true,
      showHands: true,
      chordRibbon: { enabled: true, liveHeightPx: 40 },
      staff: makeStaffConfig({
        layout: "ribbon",
        liveContentHeightPx: 180,
        liveWorkspaceHeightPx: 800,
      }),
    });
    expect(layout.needsCompositing).toBe(true);
    expect(layout.chordRect).not.toBeNull();
    expect(layout.staffRect).not.toBeNull();
    expect(layout.sceneRect).not.toBeNull();
    expect(layout.chordRect!.y).toBe(0);
    expect(layout.staffRect!.y).toBe(layout.chordRect!.height);
    expect(layout.sceneRect!.y).toBe(layout.chordRect!.height + layout.staffRect!.height);
    expect(layout.chordRect!.height + layout.staffRect!.height + layout.sceneRect!.height).toBe(720);
  });
});

describe("createExportChordRenderer", () => {
  it("draws active chord progression onto a 2D canvas context", () => {
    const songDocument: SongDocument = {
      schemaVersion: 1,
      projectId: "p1",
      revision: 1,
      title: "Chord Test",
      durationSeconds: 4,
      sourceMidiResourceId: "src",
      tracks: [{ trackId: "t1", instrumentIndex: 0, name: "Piano", program: 0, hand: null }],
      notes: [
        { noteId: "n1", trackId: "t1", pitch: 60, startSeconds: 0, endSeconds: 2, velocity: 90, hand: "right", finger: 1, glissando: false },
        { noteId: "n2", trackId: "t1", pitch: 64, startSeconds: 0, endSeconds: 2, velocity: 90, hand: "right", finger: 3, glissando: false },
        { noteId: "n3", trackId: "t1", pitch: 67, startSeconds: 0, endSeconds: 2, velocity: 90, hand: "right", finger: 5, glissando: false },
      ],
      tempoMap: [{ timeSeconds: 0, microsecondsPerQuarterNote: 500_000, eventOrdinal: 0 }],
      pedalControls: [],
    };
    const renderer = createExportChordRenderer({
      songDocument,
      originalMidiBytes: new ArrayBuffer(0),
      rect: { x: 0, y: 0, width: 1280, height: 42 },
    });
    expect(renderer).not.toBeNull();
    const fillText = vi.fn();
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText,
      measureText: vi.fn(() => ({ width: 48 })),
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textBaseline: "middle",
    } as unknown as CanvasRenderingContext2D;
    renderer!.renderAt(ctx, 0.5);
    expect(fillText).toHaveBeenCalled();
    renderer!.destroy();
  });
});
