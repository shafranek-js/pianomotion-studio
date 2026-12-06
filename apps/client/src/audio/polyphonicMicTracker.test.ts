import { describe, expect, it, vi } from "vitest";
import {
  CQT_BIN_COUNT,
  PIANO_KEY_COUNT,
  PIANO_MIN_MIDI,
  type PolyphonicFrameAnalysis,
} from "./polyphonicCqt";
import { PolyphonicMicTracker } from "./polyphonicMicTracker";

function makeFrame(
  timeSeconds: number,
  activeMap: Record<number, { act: number; flux?: number }>,
  options?: { rms?: number; activeJumpBinCount?: number },
): PolyphonicFrameAnalysis {
  const activations = new Float32Array(PIANO_KEY_COUNT);
  const onsetFlux = new Float32Array(PIANO_KEY_COUNT);
  const cqtMagnitudes = new Float32Array(CQT_BIN_COUNT);

  for (const [midiStr, values] of Object.entries(activeMap)) {
    const idx = Number(midiStr) - PIANO_MIN_MIDI;
    if (idx >= 0 && idx < PIANO_KEY_COUNT) {
      activations[idx] = values.act;
      onsetFlux[idx] = values.flux ?? values.act * 0.5;
      cqtMagnitudes[idx] = values.act;
    }
  }

  return {
    timeSeconds,
    rms: options?.rms ?? (Object.keys(activeMap).length > 0 ? 0.12 : 0.001),
    spectralNorm: 0.3,
    broadbandFlux: 0.1,
    activeJumpBinCount: options?.activeJumpBinCount ?? Object.keys(activeMap).length,
    cqtMagnitudes,
    activations,
    onsetFlux,
  };
}

describe("PolyphonicMicTracker", () => {
  it("tracks simultaneous 4-note two-hand chords independently and releases cleanly", () => {
    const noteOn = vi.fn();
    const noteOff = vi.fn();
    const tracker = new PolyphonicMicTracker({ onNoteOn: noteOn, onNoteOff: noteOff });

    const chord = [48, 55, 64, 67];
    const map: Record<number, { act: number; flux: number }> = {};
    for (const p of chord) map[p] = { act: 0.22, flux: 0.12 };

    tracker.pushFrame(makeFrame(0.02, map));
    tracker.pushFrame(makeFrame(0.04, map));

    const triggered = noteOn.mock.calls.map((c) => c[0] as number).sort((a, b) => a - b);
    expect(triggered).toEqual(chord);
    expect(tracker.getActivePitches().sort((a, b) => a - b)).toEqual(chord);

    // Release 3 silent frames -> all 4 notes release
    tracker.pushFrame(makeFrame(0.08, {}));
    tracker.pushFrame(makeFrame(0.10, {}));
    tracker.pushFrame(makeFrame(0.12, {}));

    const released = noteOff.mock.calls.map((c) => c[0] as number).sort((a, b) => a - b);
    expect(released).toEqual(chord);
    expect(tracker.getActivePitches()).toEqual([]);
  });

  it("detects re-strikes (repetitions) of an already ringing note under sustain pedal", () => {
    const events: string[] = [];
    const tracker = new PolyphonicMicTracker({
      retriggerCooldownSec: 0.1,
      onNoteOn: (pitch) => events.push(`on:${pitch}`),
      onNoteOff: (pitch) => events.push(`off:${pitch}`),
    });

    // Initial strike of C4 (60) while C3 (48) sustains
    tracker.pushFrame(makeFrame(0.02, { 48: { act: 0.25, flux: 0.14 }, 60: { act: 0.24, flux: 0.14 } }));
    tracker.pushFrame(makeFrame(0.04, { 48: { act: 0.24, flux: 0.04 }, 60: { act: 0.23, flux: 0.04 } }));

    // Natural decay while pedal holds both notes active
    tracker.pushFrame(makeFrame(0.09, { 48: { act: 0.20, flux: 0 }, 60: { act: 0.15, flux: 0 } }));
    tracker.pushFrame(makeFrame(0.14, { 48: { act: 0.18, flux: 0 }, 60: { act: 0.11, flux: 0 } }));

    // Re-strike C4 (60) at t=0.20 -> should emit off:60 then on:60 without touching C3 (48)
    tracker.pushFrame(makeFrame(0.20, { 48: { act: 0.17, flux: 0 }, 60: { act: 0.26, flux: 0.15 } }));

    expect(events).toEqual(["on:48", "on:60", "off:60", "on:60"]);
  });

  it("rejects broadband percussive knocks / desk bumps", () => {
    const noteOn = vi.fn();
    const tracker = new PolyphonicMicTracker({ onNoteOn: noteOn });

    tracker.pushFrame({
      ...makeFrame(
        0.02,
        { 60: { act: 0.2, flux: 0.18 }, 62: { act: 0.19, flux: 0.17 } },
        { rms: 0.3, activeJumpBinCount: 78 },
      ),
      spectralNorm: 1.4,
    });
    tracker.pushFrame(
      makeFrame(
        0.04,
        { 60: { act: 0.18, flux: 0.08 } },
        { rms: 0.15, activeJumpBinCount: 8 },
      ),
    );

    expect(noteOn).not.toHaveBeenCalled();
  });

  it("ducks brief metronome clicks without blocking loud chords", () => {
    const noteOn = vi.fn();
    const tracker = new PolyphonicMicTracker({
      requiredAttackFrames: 1,
      onNoteOn: noteOn,
    });

    tracker.notifyMetronomeClick();
    // Faint click bleed (~0.05) should be suppressed during ducking window
    tracker.pushFrame(makeFrame(0.02, { 72: { act: 0.052, flux: 0.02 } }, { rms: 0.03 }));
    expect(noteOn).not.toHaveBeenCalled();

    // After ducking expires (2 hops), a normal note triggers cleanly
    tracker.pushFrame(makeFrame(0.05, {}, { rms: 0.001 }));
    tracker.pushFrame(makeFrame(0.08, { 60: { act: 0.15, flux: 0.09 } }, { rms: 0.09 }));
    expect(noteOn).toHaveBeenCalledWith(60, expect.any(Number), 0.08);
  });

  it("calibrates room noise floor and adapts detection threshold", () => {
    const onCalibrationComplete = vi.fn();
    const noteOn = vi.fn();
    const tracker = new PolyphonicMicTracker({
      onNoteOn: noteOn,
      onCalibrationComplete,
    });

    tracker.startNoiseCalibration(0.2, 20); // 10 frames
    expect(tracker.isCalibrating()).toBe(true);

    for (let i = 0; i < 10; i += 1) {
      tracker.pushFrame(
        makeFrame(i * 0.02, { 60: { act: 0.03, flux: 0.01 } }, { rms: 0.025 }),
      );
    }

    expect(tracker.isCalibrating()).toBe(false);
    expect(onCalibrationComplete).toHaveBeenCalledTimes(1);
    expect(noteOn).not.toHaveBeenCalled();
    expect(tracker.getNoiseFloor().noiseFloorRms).toBeGreaterThanOrEqual(0.02);

    // Background noise at calibrated level should NOT fire notes
    tracker.pushFrame(makeFrame(0.24, { 60: { act: 0.035, flux: 0.015 } }, { rms: 0.026 }));
    tracker.pushFrame(makeFrame(0.26, { 60: { act: 0.035, flux: 0.015 } }, { rms: 0.026 }));
    expect(noteOn).not.toHaveBeenCalled();

    // Real loud piano note above calibrated floor fires cleanly
    tracker.pushFrame(makeFrame(0.30, { 60: { act: 0.25, flux: 0.16 } }, { rms: 0.15 }));
    tracker.pushFrame(makeFrame(0.32, { 60: { act: 0.24, flux: 0.10 } }, { rms: 0.14 }));
    expect(noteOn).toHaveBeenCalledWith(60, expect.any(Number), expect.any(Number));
  });
});
