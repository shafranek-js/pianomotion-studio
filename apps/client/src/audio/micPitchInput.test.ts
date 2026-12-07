import { describe, expect, it, vi } from "vitest";
import {
  detectMonophonicPitch,
  frequencyToMidi,
  MicrophonePitchInput,
  MicPitchTracker,
  type DetectedPitch,
  type MicInputStatus,
} from "./micPitchInput.ts";

function synthesizeTone(
  frequencyHz: number,
  sampleRate: number,
  length: number,
  harmonics: readonly number[] = [1.0],
  amplitude = 0.5,
): Float32Array<ArrayBuffer> {
  const buffer = new Float32Array(new ArrayBuffer(length * 4));
  let norm = 0;
  for (const h of harmonics) norm += Math.abs(h);
  const scale = norm > 0 ? amplitude / norm : amplitude;

  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    let value = 0;
    for (let h = 0; h < harmonics.length; h += 1) {
      value += harmonics[h]! * Math.sin(2 * Math.PI * frequencyHz * (h + 1) * t);
    }
    buffer[i] = value * scale;
  }
  return buffer;
}

function synthesizeDeterministicNoise(length: number, amplitude = 0.35): Float32Array<ArrayBuffer> {
  const buffer = new Float32Array(new ArrayBuffer(length * 4));
  let state = 0x12345678;
  for (let i = 0; i < length; i += 1) {
    // xorshift32
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const unit = ((state >>> 0) / 0xffffffff) * 2 - 1;
    buffer[i] = unit * amplitude;
  }
  return buffer;
}

function makeDetected(midiPitch: number, rms = 0.15): DetectedPitch {
  const frequencyHz = 440 * Math.pow(2, (midiPitch - 69) / 12);
  return {
    frequencyHz,
    midiPitch,
    centsOffset: 0,
    clarity: 0.98,
    rms,
  };
}

describe("micPitchInput", () => {
  describe("frequencyToMidi", () => {
    it("maps standard equal-temperament frequencies and cents offsets accurately", () => {
      expect(frequencyToMidi(440)).toEqual({ midiPitch: 69, centsOffset: 0 });
      expect(frequencyToMidi(261.6256)).toEqual({ midiPitch: 60, centsOffset: 0 });
      expect(frequencyToMidi(391.9954)).toEqual({ midiPitch: 67, centsOffset: 0 });
      expect(frequencyToMidi(130.8128)).toEqual({ midiPitch: 48, centsOffset: 0 });
      // Slightly sharp A4 (+20 cents)
      const sharpA4 = frequencyToMidi(440 * Math.pow(2, 20 / 1200));
      expect(sharpA4).toEqual({ midiPitch: 69, centsOffset: 20 });
      expect(frequencyToMidi(0)).toEqual({ midiPitch: 0, centsOffset: 0 });
    });
  });

  describe("detectMonophonicPitch (YIN)", () => {
    const sampleRate = 44_100;
    const frameLength = 2048;

    it("accurately detects pure and harmonic-rich piano tones across octaves without octave errors", () => {
      const pianoHarmonics = [1.0, 0.55, 0.3, 0.15, 0.08];
      const testCases = [
        { name: "A4", hz: 440.0, expectedMidi: 69 },
        { name: "C4", hz: 261.6256, expectedMidi: 60 },
        { name: "G4", hz: 391.9954, expectedMidi: 67 },
        { name: "C3", hz: 130.8128, expectedMidi: 48 },
      ];

      for (const tc of testCases) {
        const pure = detectMonophonicPitch(
          synthesizeTone(tc.hz, sampleRate, frameLength, [1.0]),
          sampleRate,
        );
        expect(pure, `${tc.name} pure`).not.toBeNull();
        expect(pure!.midiPitch).toBe(tc.expectedMidi);
        expect(Math.abs(pure!.centsOffset)).toBeLessThanOrEqual(5);
        expect(pure!.clarity).toBeGreaterThanOrEqual(0.85);
        expect(pure!.rms).toBeGreaterThan(0.015);

        const rich = detectMonophonicPitch(
          synthesizeTone(tc.hz, sampleRate, frameLength, pianoHarmonics),
          sampleRate,
        );
        expect(rich, `${tc.name} harmonic-rich`).not.toBeNull();
        expect(rich!.midiPitch).toBe(tc.expectedMidi);
        expect(Math.abs(rich!.centsOffset)).toBeLessThanOrEqual(5);
        expect(rich!.clarity).toBeGreaterThanOrEqual(0.85);
      }
    });

    it("rejects silence, sub-threshold signals, and white noise", () => {
      const silence = new Float32Array(frameLength);
      expect(detectMonophonicPitch(silence, sampleRate)).toBeNull();

      const quietTone = synthesizeTone(440, sampleRate, frameLength, [1.0], 0.005);
      expect(detectMonophonicPitch(quietTone, sampleRate)).toBeNull();

      const whiteNoise = synthesizeDeterministicNoise(frameLength, 0.35);
      expect(detectMonophonicPitch(whiteNoise, sampleRate)).toBeNull();
    });
  });

  describe("MicPitchTracker", () => {
    it("debounces 1-frame glitches, fires noteOn on stable onset, transitions cleanly, and releases on silence/reset", () => {
      const events: string[] = [];
      const velocities: number[] = [];
      const telemetry: Array<DetectedPitch | null> = [];

      const tracker = new MicPitchTracker({
        requiredStableFrames: 2,
        releaseSilentFrames: 3,
        onNoteOn: (pitch, velocity) => {
          events.push(`on:${pitch}`);
          velocities.push(velocity);
        },
        onNoteOff: (pitch) => {
          events.push(`off:${pitch}`);
        },
        onPitchTelemetry: (detected) => {
          telemetry.push(detected);
        },
      });

      // 1-frame glitch is ignored
      tracker.pushFrame(makeDetected(72, 0.2));
      tracker.pushFrame(null);
      expect(events).toEqual([]);
      expect(tracker.getActivePitch()).toBeNull();

      // C4 onset requires 2 consecutive frames
      tracker.pushFrame(makeDetected(60, 0.2));
      expect(events).toEqual([]);
      tracker.pushFrame(makeDetected(60, 0.2));
      expect(events).toEqual(["on:60"]);
      expect(velocities[0]).toBeGreaterThanOrEqual(45);
      expect(velocities[0]).toBeLessThanOrEqual(115);
      expect(tracker.getActivePitch()).toBe(60);

      // Continued C4 and a 1-frame glitch do not retrigger or drop C4
      tracker.pushFrame(makeDetected(60, 0.2));
      tracker.pushFrame(makeDetected(79, 0.2));
      tracker.pushFrame(makeDetected(60, 0.2));
      expect(events).toEqual(["on:60"]);

      // Transition C4 -> D4 fires noteOff(60) before noteOn(62)
      tracker.pushFrame(makeDetected(62, 0.1));
      expect(events).toEqual(["on:60"]);
      tracker.pushFrame(makeDetected(62, 0.1));
      expect(events).toEqual(["on:60", "off:60", "on:62"]);
      expect(tracker.getActivePitch()).toBe(62);

      // 2 silent frames keep note held; 3rd releases D4
      tracker.pushFrame(null);
      tracker.pushFrame(null);
      expect(events).toEqual(["on:60", "off:60", "on:62"]);
      tracker.pushFrame(null);
      expect(events).toEqual(["on:60", "off:60", "on:62", "off:62"]);
      expect(tracker.getActivePitch()).toBeNull();

      // reset() releases an active note immediately
      tracker.pushFrame(makeDetected(64, 0.3));
      tracker.pushFrame(makeDetected(64, 0.3));
      expect(events).toEqual(["on:60", "off:60", "on:62", "off:62", "on:64"]);
      tracker.reset();
      expect(events).toEqual(["on:60", "off:60", "on:62", "off:62", "on:64", "off:64"]);
      expect(tracker.getActivePitch()).toBeNull();
      expect(telemetry.length).toBeGreaterThan(0);
    });
  });

  describe("MicrophonePitchInput", () => {
    it("is strictly opt-in, captures frames on start(), and releases tracks/nodes/active notes on stop()", async () => {
      const a4Tone = synthesizeTone(440, 44_100, 2048, [1.0, 0.4], 0.4);
      const trackStop = vi.fn();
      const sourceDisconnect = vi.fn();
      const analyserDisconnect = vi.fn();
      const contextClose = vi.fn().mockResolvedValue(undefined);

      const mockStream = {
        getTracks: () => [{ stop: trackStop }],
      } as unknown as MediaStream;

      const mockSource = {
        connect: vi.fn(),
        disconnect: sourceDisconnect,
      } as unknown as MediaStreamAudioSourceNode;

      const mockAnalyser = {
        fftSize: 2048,
        smoothingTimeConstant: 0,
        disconnect: analyserDisconnect,
        getFloatTimeDomainData: (target: Float32Array) => {
          target.set(a4Tone.subarray(0, target.length));
        },
      } as unknown as AnalyserNode;

      const mockContext = {
        state: "running",
        sampleRate: 44_100,
        resume: vi.fn().mockResolvedValue(undefined),
        close: contextClose,
        createMediaStreamSource: vi.fn(() => mockSource),
        createAnalyser: vi.fn(() => mockAnalyser),
      } as unknown as AudioContext;

      const getUserMedia = vi.fn().mockResolvedValue(mockStream);
      const pendingFrames: FrameRequestCallback[] = [];
      const statuses: MicInputStatus[] = [];
      const noteEvents: string[] = [];

      const mic = new MicrophonePitchInput({
        getUserMedia,
        audioContextFactory: () => mockContext,
        requestAnimationFrame: (cb) => {
          pendingFrames.push(cb);
          return pendingFrames.length;
        },
        cancelAnimationFrame: vi.fn(),
        onStatusChange: (status) => statuses.push(status),
        onNoteOn: (pitch) => noteEvents.push(`on:${pitch}`),
        onNoteOff: (pitch) => noteEvents.push(`off:${pitch}`),
      });

      // Constructor must never request microphone permissions
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(mic.getStatus()).toBe("idle");

      const started = await mic.start();
      expect(started).toBe(true);
      expect(mic.isListening()).toBe(true);
      expect(getUserMedia).toHaveBeenCalledWith({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      // Pump 2 frames -> A4 (69) noteOn
      pendingFrames.shift()?.(16);
      pendingFrames.shift()?.(32);
      expect(noteEvents).toEqual(["on:69"]);

      // stop() disconnects nodes, stops tracks, resets tracker (no stuck notes), does NOT close borrowed factory context
      mic.stop();
      expect(mic.getStatus()).toBe("idle");
      expect(trackStop).toHaveBeenCalledTimes(1);
      expect(sourceDisconnect).toHaveBeenCalledTimes(1);
      expect(analyserDisconnect).toHaveBeenCalledTimes(1);
      expect(contextClose).not.toHaveBeenCalled();
      expect(noteEvents).toEqual(["on:69", "off:69"]);
      expect(statuses).toEqual(["requesting", "listening", "idle"]);
    });

    it("reports denied status cleanly when user rejects microphone permission", async () => {
      const deniedError = Object.assign(new Error("Permission denied"), {
        name: "NotAllowedError",
      });
      const mic = new MicrophonePitchInput({
        getUserMedia: vi.fn().mockRejectedValue(deniedError),
        audioContextFactory: () => ({}) as AudioContext,
      });

      const started = await mic.start();
      expect(started).toBe(false);
      expect(mic.getStatus()).toBe("denied");
      expect(mic.getErrorMessage()).toContain("Permission denied");
    });

    it("streams polyphonic AudioWorklet chunks into Web Worker and tears down cleanly without stuck notes", async () => {
      const workerMessages: unknown[] = [];
      const workerTerminate = vi.fn();
      const workerHooks: { onMessage: ((event: MessageEvent) => void) | null } = { onMessage: null };

      const mockWorker = {
        postMessage: vi.fn((msg: unknown) => {
          workerMessages.push(msg);
        }),
        terminate: workerTerminate,
        set onmessage(handler: ((event: MessageEvent) => void) | null) {
          workerHooks.onMessage = handler;
        },
        get onmessage() {
          return workerHooks.onMessage;
        },
      } as unknown as Worker;

      const workletPortMessages: unknown[] = [];
      const workletHooks: { onMessage: ((event: MessageEvent) => void) | null } = { onMessage: null };
      const workletDisconnect = vi.fn();
      const gainDisconnect = vi.fn();
      const sourceDisconnect = vi.fn();
      const trackStop = vi.fn();

      const OriginalAudioWorkletNode = globalThis.AudioWorkletNode;
      class MockAudioWorkletNode {
        port = {
          postMessage: (msg: unknown) => workletPortMessages.push(msg),
          set onmessage(fn: ((event: MessageEvent) => void) | null) {
            workletHooks.onMessage = fn;
          },
          get onmessage() {
            return workletHooks.onMessage;
          },
        };
        connect = vi.fn();
        disconnect = workletDisconnect;
      }
      (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = MockAudioWorkletNode;

      try {
        const mockStream = {
          getTracks: () => [{ stop: trackStop }],
        } as unknown as MediaStream;
        const mockSource = { connect: vi.fn(), disconnect: sourceDisconnect } as unknown as MediaStreamAudioSourceNode;
        const mockGain = {
          gain: { value: 1 },
          connect: vi.fn(),
          disconnect: gainDisconnect,
        } as unknown as GainNode;
        const mockContext = {
          state: "running",
          sampleRate: 48_000,
          destination: {},
          audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
          resume: vi.fn().mockResolvedValue(undefined),
          close: vi.fn().mockResolvedValue(undefined),
          createMediaStreamSource: vi.fn(() => mockSource),
          createGain: vi.fn(() => mockGain),
        } as unknown as AudioContext;

        const events: string[] = [];
        const mic = new MicrophonePitchInput({
          mode: "polyphonic",
          sensitivity: "high",
          tuningA4Hz: 442,
          getUserMedia: vi.fn().mockResolvedValue(mockStream),
          audioContextFactory: () => mockContext,
          workerFactory: () => mockWorker,
          loadBasicPitchWeights: vi.fn().mockResolvedValue(new Uint8Array(16)),
          onNoteOn: (pitch) => events.push(`on:${pitch}`),
          onNoteOff: (pitch) => events.push(`off:${pitch}`),
        });

        const started = await mic.start();
        expect(started).toBe(true);
        expect(mockGain.gain.value).toBe(0);
        expect(workerMessages[0]).toEqual({
          type: "init",
          engine: "dsp",
          switchToken: 0,
          sensitivity: "high",
          tuningA4Hz: 442,
          minMidi: 21,
          maxMidi: 108,
        });

        // Score context, calibration, metronome click forward cleanly to worker
        mic.setScoreContext({ expectedPitches: [48, 60, 64] });
        mic.setCalibration({ sensitivity: "balanced", tuningA4Hz: 440 });
        mic.startNoiseCalibration(1.5);
        mic.notifyMetronomeClick();

        expect(workerMessages.some((m) => (m as { type: string }).type === "scoreContext")).toBe(true);
        expect(workerMessages.some((m) => (m as { type: string }).type === "calibration")).toBe(true);
        expect(workerMessages.some((m) => (m as { type: string }).type === "startNoiseCalibration")).toBe(true);
        expect(workerMessages.some((m) => (m as { type: string }).type === "notifyMetronomeClick")).toBe(true);

        // Simulate audio chunk arriving from AudioWorklet -> transferred to Worker
        const chunk = new Float32Array(1024);
        workletHooks.onMessage?.({ data: { type: "audio", samples: chunk, sampleRate: 48_000 } } as MessageEvent);
        expect(workerMessages.some((m) => (m as { type: string }).type === "audio")).toBe(true);

        // Simulate polyphonic chord noteOn arriving from Worker
        workerHooks.onMessage?.({ data: { type: "noteOn", pitch: 48, velocity: 84, timeSeconds: 0.1 } } as MessageEvent);
        workerHooks.onMessage?.({ data: { type: "noteOn", pitch: 64, velocity: 90, timeSeconds: 0.1 } } as MessageEvent);
        expect(events).toEqual(["on:48", "on:64"]);

        // Live-switch engine to AI -> loads weights lazily & posts setEngine with transferable weightsBuffer
        const engineChangeCalls: Array<{ engine: string; loading: boolean }> = [];
        await mic.setEngine("ai");
        const setEngineMsg = workerMessages.find((m) => (m as { type: string }).type === "setEngine") as
          | { type: string; engine: string; switchToken?: number; weightsBuffer?: ArrayBuffer }
          | undefined;
        expect(setEngineMsg?.engine).toBe("ai");
        expect(setEngineMsg?.switchToken).toBe(1);
        expect(setEngineMsg?.weightsBuffer?.byteLength).toBe(16);

        // Stale engineChanged from initial init (switchToken=0) must be ignored
        workerHooks.onMessage?.({ data: { type: "engineChanged", engine: "dsp", switchToken: 0 } } as MessageEvent);
        expect(mic.getActiveEngine()).toBe("dsp");
        // Matching switchToken=1 transitions active engine to "ai"
        workerHooks.onMessage?.({ data: { type: "engineChanged", engine: "ai", switchToken: 1 } } as MessageEvent);
        expect(mic.getActiveEngine()).toBe("ai");
        void engineChangeCalls;

        // stop() releases all active worker pitches so nothing sticks, terminates worker, stops worklet & tracks
        mic.stop();
        expect(events).toEqual(["on:48", "on:64", "off:48", "off:64"]);
        expect(workerTerminate).toHaveBeenCalledTimes(1);
        expect(workletDisconnect).toHaveBeenCalledTimes(1);
        expect(gainDisconnect).toHaveBeenCalledTimes(1);
        expect(sourceDisconnect).toHaveBeenCalledTimes(1);
        expect(trackStop).toHaveBeenCalledTimes(1);
        expect(workletPortMessages).toContainEqual({ type: "stop" });
      } finally {
        (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = OriginalAudioWorkletNode;
      }
    });

    it("transitions to error status and cleans up when the polyphonic worker emits onerror", async () => {
      const workerTerminate = vi.fn();
      const trackStop = vi.fn();
      let workerOnError: ((ev: ErrorEvent) => void) | null = null;
      const mockWorker = {
        postMessage: vi.fn(),
        terminate: workerTerminate,
        set onmessage(_fn: ((ev: MessageEvent) => void) | null) {},
        set onerror(fn: ((ev: ErrorEvent) => void) | null) {
          workerOnError = fn;
        },
        set onmessageerror(_fn: ((ev: MessageEvent) => void) | null) {},
      } as unknown as Worker;

      const OriginalAudioWorkletNode = globalThis.AudioWorkletNode;
      class MockWorkletNode {
        port = { postMessage: vi.fn(), onmessage: null };
        connect = vi.fn();
        disconnect = vi.fn();
      }
      (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = MockWorkletNode;
      try {
        const mockStream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
        const mockContext = {
          state: "running",
          sampleRate: 48_000,
          destination: {},
          audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
          resume: vi.fn().mockResolvedValue(undefined),
          close: vi.fn().mockResolvedValue(undefined),
          createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
          createGain: vi.fn(() => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() })),
        } as unknown as AudioContext;

        const statuses: string[] = [];
        const mic = new MicrophonePitchInput({
          mode: "polyphonic",
          getUserMedia: vi.fn().mockResolvedValue(mockStream),
          audioContextFactory: () => mockContext,
          workerFactory: () => mockWorker,
          onStatusChange: (status) => statuses.push(status),
        });

        expect(await mic.start()).toBe(true);
        expect(mic.getStatus()).toBe("listening");
        expect(workerOnError).not.toBeNull();

        workerOnError!({ message: "WASM trap" } as ErrorEvent);

        expect(mic.getStatus()).toBe("error");
        expect(mic.getErrorMessage()).toContain("WASM trap");
        expect(statuses).toContain("error");
        expect(workerTerminate).toHaveBeenCalledTimes(1);
        expect(trackStop).toHaveBeenCalledTimes(1);
      } finally {
        (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = OriginalAudioWorkletNode;
      }
    });
  });
});
