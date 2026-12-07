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
import { parseBasicPitchWeights } from "./basicPitchWeights";
import {
  StreamingBasicPitchEngine,
  type MicPolyphonicEngine,
} from "./basicPitchEngine";

export type PolyphonicMicWorkerRequest =
  | {
      readonly type: "init";
      readonly engine?: MicPolyphonicEngine;
      readonly switchToken?: number;
      readonly weightsBuffer?: ArrayBuffer;
      readonly sensitivity?: MicSensitivityPreset;
      readonly tuningA4Hz?: number;
      readonly minMidi?: number;
      readonly maxMidi?: number;
    }
  | {
      readonly type: "setEngine";
      readonly engine: MicPolyphonicEngine;
      readonly switchToken?: number;
      readonly weightsBuffer?: ArrayBuffer;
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
    }
  | {
      readonly type: "engineChanged";
      readonly engine: MicPolyphonicEngine;
      readonly switchToken?: number;
      readonly fallbackReason?: string;
    };

let activeEngine: MicPolyphonicEngine = "dsp";
let dspAnalyzer: PolyphonicCqtAnalyzer | null = null;
let dspTracker: PolyphonicMicTracker | null = null;
let aiEngine: StreamingBasicPitchEngine | null = null;

let currentSensitivity: MicSensitivityPreset = "balanced";
let currentTuningA4Hz = 440;
let currentMinMidi: number | undefined;
let currentMaxMidi: number | undefined;
let currentScoreContext: ScoreInformedContext | null = null;
let dspTelemetryCounter = 0;

function postWorkerMessage(message: PolyphonicMicWorkerResponse): void {
  self.postMessage(message);
}

function ensureDspEngine(): {
  analyzer: PolyphonicCqtAnalyzer;
  tracker: PolyphonicMicTracker;
} {
  if (!dspAnalyzer) {
    dspAnalyzer = new PolyphonicCqtAnalyzer({
      tuningA4Hz: currentTuningA4Hz,
    });
    if (currentScoreContext) {
      dspAnalyzer.setScoreContext(currentScoreContext);
    }
  }
  if (!dspTracker) {
    dspTracker = new PolyphonicMicTracker({
      sensitivity: currentSensitivity,
      minMidi: currentMinMidi,
      maxMidi: currentMaxMidi,
      onNoteOn: (pitch, velocity, timeSeconds) => {
        postWorkerMessage({ type: "noteOn", pitch, velocity, timeSeconds });
      },
      onNoteOff: (pitch, timeSeconds) => {
        postWorkerMessage({ type: "noteOff", pitch, timeSeconds });
      },
      onTelemetry: (telemetry) => {
        dspTelemetryCounter += 1;
        if (telemetry.isCalibrating || dspTelemetryCounter % 3 === 0) {
          postWorkerMessage({
            type: "telemetry",
            telemetry: { ...telemetry, activeEngine: "dsp" },
          });
        }
      },
      onCalibrationComplete: (result) => {
        postWorkerMessage({ type: "calibrationComplete", result });
      },
    });
    if (currentScoreContext) {
      dspTracker.setScoreContext(currentScoreContext);
    }
  }
  return { analyzer: dspAnalyzer, tracker: dspTracker };
}

function activateEngine(
  requested: MicPolyphonicEngine,
  weightsBuffer?: ArrayBuffer,
  switchToken?: number,
): void {
  // Release any held notes from previous engine cleanly before switching
  dspTracker?.reset();
  aiEngine?.reset();

  if (requested === "ai") {
    try {
      if (!aiEngine) {
        if (!weightsBuffer) {
          throw new Error("Basic Pitch weights buffer is missing.");
        }
        const weights = parseBasicPitchWeights(weightsBuffer);
        aiEngine = new StreamingBasicPitchEngine({
          weights,
          sensitivity: currentSensitivity,
          tuningA4Hz: currentTuningA4Hz,
          minMidi: currentMinMidi,
          maxMidi: currentMaxMidi,
          onNoteOn: (pitch, velocity, timeSeconds) => {
            postWorkerMessage({ type: "noteOn", pitch, velocity, timeSeconds });
          },
          onNoteOff: (pitch, timeSeconds) => {
            postWorkerMessage({ type: "noteOff", pitch, timeSeconds });
          },
          onTelemetry: (telemetry) => {
            postWorkerMessage({ type: "telemetry", telemetry });
          },
          onCalibrationComplete: (result) => {
            postWorkerMessage({ type: "calibrationComplete", result });
          },
        });
      } else {
        aiEngine.setSensitivity(currentSensitivity);
        aiEngine.setTuningA4Hz(currentTuningA4Hz);
      }
      if (currentScoreContext) {
        aiEngine.setScoreContext(currentScoreContext);
      }
      activeEngine = "ai";
      postWorkerMessage({ type: "engineChanged", engine: "ai", switchToken });
      return;
    } catch (err) {
      activeEngine = "dsp";
      ensureDspEngine();
      postWorkerMessage({
        type: "engineChanged",
        engine: "dsp",
        switchToken,
        fallbackReason: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  activeEngine = "dsp";
  ensureDspEngine();
  postWorkerMessage({ type: "engineChanged", engine: "dsp", switchToken });
}

self.onmessage = (event: MessageEvent<PolyphonicMicWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  switch (msg.type) {
    case "init": {
      currentSensitivity = msg.sensitivity ?? "balanced";
      currentTuningA4Hz = msg.tuningA4Hz ?? 440;
      currentMinMidi = msg.minMidi;
      currentMaxMidi = msg.maxMidi;
      dspAnalyzer = null;
      dspTracker = null;
      aiEngine = null;
      dspTelemetryCounter = 0;
      activateEngine(msg.engine ?? "dsp", msg.weightsBuffer, msg.switchToken);
      break;
    }

    case "setEngine": {
      activateEngine(msg.engine, msg.weightsBuffer, msg.switchToken);
      break;
    }

    case "audio": {
      if (activeEngine === "ai" && aiEngine) {
        aiEngine.processSamples(msg.samples, msg.sampleRate);
      } else {
        const dsp = ensureDspEngine();
        dsp.analyzer.processSamples(msg.samples, msg.sampleRate, (frame) => {
          dsp.tracker.pushFrame(frame);
        });
      }
      break;
    }

    case "scoreContext": {
      currentScoreContext = msg.context;
      dspAnalyzer?.setScoreContext(msg.context);
      dspTracker?.setScoreContext(msg.context);
      aiEngine?.setScoreContext(msg.context);
      break;
    }

    case "calibration": {
      if (msg.tuningA4Hz !== undefined) {
        currentTuningA4Hz = msg.tuningA4Hz;
        dspAnalyzer?.setTuningA4Hz(msg.tuningA4Hz);
        aiEngine?.setTuningA4Hz(msg.tuningA4Hz);
      }
      if (msg.sensitivity !== undefined) {
        currentSensitivity = msg.sensitivity;
        dspTracker?.setSensitivity(msg.sensitivity);
        aiEngine?.setSensitivity(msg.sensitivity);
      }
      break;
    }

    case "startNoiseCalibration": {
      if (activeEngine === "ai" && aiEngine) {
        aiEngine.startNoiseCalibration(msg.durationSec ?? 1.5);
      } else {
        const dsp = ensureDspEngine();
        dsp.tracker.startNoiseCalibration(
          msg.durationSec ?? 1.5,
          dsp.analyzer.getHopDurationMs(),
        );
      }
      break;
    }

    case "notifyMetronomeClick": {
      dspTracker?.notifyMetronomeClick();
      aiEngine?.notifyMetronomeClick();
      break;
    }

    case "reset": {
      dspAnalyzer?.reset();
      dspTracker?.reset();
      aiEngine?.reset();
      break;
    }
  }
};
