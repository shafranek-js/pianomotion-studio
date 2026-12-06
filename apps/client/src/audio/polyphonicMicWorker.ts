import {
  PolyphonicCqtAnalyzer,
  type ScoreInformedContext,
} from "./polyphonicCqt";
import {
  PolyphonicMicTracker,
  type MicSensitivityPreset,
  type NoiseCalibrationResult,
  type PolyphonicMicTelemetry,
} from "./polyphonicMicTracker";

export type PolyphonicMicWorkerRequest =
  | {
      readonly type: "init";
      readonly sensitivity?: MicSensitivityPreset;
      readonly tuningA4Hz?: number;
      readonly minMidi?: number;
      readonly maxMidi?: number;
    }
  | {
      readonly type: "audio";
      readonly samples: Float32Array;
      readonly sampleRate: number;
    }
  | {
      readonly type: "scoreContext";
      readonly context: ScoreInformedContext | null;
    }
  | {
      readonly type: "calibration";
      readonly sensitivity?: MicSensitivityPreset;
      readonly tuningA4Hz?: number;
    }
  | {
      readonly type: "startNoiseCalibration";
      readonly durationSec?: number;
    }
  | {
      readonly type: "notifyMetronomeClick";
    }
  | {
      readonly type: "reset";
    };

export type PolyphonicMicWorkerResponse =
  | {
      readonly type: "noteOn";
      readonly pitch: number;
      readonly velocity: number;
      readonly timeSeconds: number;
    }
  | {
      readonly type: "noteOff";
      readonly pitch: number;
      readonly timeSeconds: number;
    }
  | {
      readonly type: "telemetry";
      readonly telemetry: PolyphonicMicTelemetry;
    }
  | {
      readonly type: "calibrationComplete";
      readonly result: NoiseCalibrationResult;
    };

let analyzer: PolyphonicCqtAnalyzer | null = null;
let tracker: PolyphonicMicTracker | null = null;
let telemetryCounter = 0;

function postWorkerMessage(message: PolyphonicMicWorkerResponse): void {
  self.postMessage(message);
}

function ensureEngine(options?: {
  sensitivity?: MicSensitivityPreset;
  tuningA4Hz?: number;
  minMidi?: number;
  maxMidi?: number;
}): { analyzer: PolyphonicCqtAnalyzer; tracker: PolyphonicMicTracker } {
  if (!analyzer) {
    analyzer = new PolyphonicCqtAnalyzer({
      tuningA4Hz: options?.tuningA4Hz,
    });
  }
  if (!tracker) {
    tracker = new PolyphonicMicTracker({
      sensitivity: options?.sensitivity,
      minMidi: options?.minMidi,
      maxMidi: options?.maxMidi,
      onNoteOn: (pitch, velocity, timeSeconds) => {
        postWorkerMessage({ type: "noteOn", pitch, velocity, timeSeconds });
      },
      onNoteOff: (pitch, timeSeconds) => {
        postWorkerMessage({ type: "noteOff", pitch, timeSeconds });
      },
      onTelemetry: (telemetry) => {
        telemetryCounter += 1;
        // Throttle UI level telemetry to ~15 Hz (every 3rd hop) unless calibrating
        if (telemetry.isCalibrating || telemetryCounter % 3 === 0) {
          postWorkerMessage({ type: "telemetry", telemetry });
        }
      },
      onCalibrationComplete: (result) => {
        postWorkerMessage({ type: "calibrationComplete", result });
      },
    });
  }
  return { analyzer, tracker };
}

self.onmessage = (event: MessageEvent<PolyphonicMicWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  switch (msg.type) {
    case "init": {
      analyzer = new PolyphonicCqtAnalyzer({
        tuningA4Hz: msg.tuningA4Hz,
      });
      tracker = new PolyphonicMicTracker({
        sensitivity: msg.sensitivity,
        minMidi: msg.minMidi,
        maxMidi: msg.maxMidi,
        onNoteOn: (pitch, velocity, timeSeconds) => {
          postWorkerMessage({ type: "noteOn", pitch, velocity, timeSeconds });
        },
        onNoteOff: (pitch, timeSeconds) => {
          postWorkerMessage({ type: "noteOff", pitch, timeSeconds });
        },
        onTelemetry: (telemetry) => {
          telemetryCounter += 1;
          if (telemetry.isCalibrating || telemetryCounter % 3 === 0) {
            postWorkerMessage({ type: "telemetry", telemetry });
          }
        },
        onCalibrationComplete: (result) => {
          postWorkerMessage({ type: "calibrationComplete", result });
        },
      });
      telemetryCounter = 0;
      break;
    }

    case "audio": {
      const engine = ensureEngine();
      engine.analyzer.processSamples(msg.samples, msg.sampleRate, (frame) => {
        engine.tracker.pushFrame(frame);
      });
      break;
    }

    case "scoreContext": {
      const engine = ensureEngine();
      engine.analyzer.setScoreContext(msg.context);
      engine.tracker.setScoreContext(msg.context);
      break;
    }

    case "calibration": {
      const engine = ensureEngine();
      if (msg.tuningA4Hz !== undefined) {
        engine.analyzer.setTuningA4Hz(msg.tuningA4Hz);
      }
      if (msg.sensitivity !== undefined) {
        engine.tracker.setSensitivity(msg.sensitivity);
      }
      break;
    }

    case "startNoiseCalibration": {
      const engine = ensureEngine();
      engine.tracker.startNoiseCalibration(
        msg.durationSec ?? 1.5,
        engine.analyzer.getHopDurationMs(),
      );
      break;
    }

    case "notifyMetronomeClick": {
      const engine = ensureEngine();
      engine.tracker.notifyMetronomeClick();
      break;
    }

    case "reset": {
      analyzer?.reset();
      tracker?.reset();
      break;
    }
  }
};
