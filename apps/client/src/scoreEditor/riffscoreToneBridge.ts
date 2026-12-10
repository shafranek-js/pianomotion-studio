import { PianoSampler, resumeAudioContext } from "../audio";

export type ScoreAuditionHandler = (pitch: number, durationSeconds: number) => void;

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

let activeAuditionHandler: ScoreAuditionHandler | null = null;
let fallbackSampler: PianoSampler | null = null;
let auditionSerial = 0;

/**
 * Registers the studio's active piano audition output (SoundFont or Synth) so
 * note clicks/edits inside RiffScore sound through the same instrument as the studio.
 */
export function setScoreAuditionHandler(handler: ScoreAuditionHandler | null): void {
  activeAuditionHandler = handler;
}

export function pitchNameToMidi(input: string | number): number | null {
  if (typeof input === "number" && Number.isFinite(input)) {
    if (input >= 0 && input <= 127 && Number.isInteger(input)) return input;
    if (input > 20) {
      return Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(input / 440))));
    }
    return null;
  }
  const match = /^([A-Ga-g])(##|#|bb|b|x)?(-?\d+)$/.exec(String(input).trim());
  if (!match) return null;
  const step = STEP_TO_SEMITONE[match[1]!.toUpperCase()];
  if (step === undefined) return null;
  const acc = match[2] ?? "";
  const alter =
    acc === "#" ? 1
    : acc === "##" || acc === "x" ? 2
    : acc === "b" ? -1
    : acc === "bb" ? -2
    : 0;
  const octave = Number.parseInt(match[3]!, 10);
  const midi = (octave + 1) * 12 + step + alter;
  return midi >= 0 && midi <= 127 ? midi : null;
}

function durationToSeconds(duration: string | number | undefined): number {
  if (typeof duration === "number" && Number.isFinite(duration) && duration > 0) {
    return Math.min(2.0, Math.max(0.08, duration));
  }
  switch (duration) {
    case "1n":
      return 1.0;
    case "2n":
      return 0.65;
    case "4n":
      return 0.4;
    case "8n":
      return 0.28;
    case "16n":
      return 0.2;
    default:
      return 0.3;
  }
}

function playAuditionNote(pitch: number, durationSeconds: number): void {
  if (activeAuditionHandler) {
    activeAuditionHandler(pitch, durationSeconds);
    return;
  }
  const id = `score-audition-${++auditionSerial}`;
  void resumeAudioContext()
    .then((ctx) => {
      fallbackSampler ??= new PianoSampler({ maxPolyphony: 12 });
      const now = ctx.currentTime;
      fallbackSampler.noteOn(id, pitch, 80, now);
      fallbackSampler.noteOff(id, now + durationSeconds);
    })
    .catch(() => {
      // Ignore blocked audio context before user gesture.
    });
}

function triggerNotes(noteOrNotes: string | number | Array<string | number>, duration?: string | number): void {
  const durSec = durationToSeconds(duration);
  const list = Array.isArray(noteOrNotes) ? noteOrNotes : [noteOrNotes];
  for (const item of list) {
    const midi = pitchNameToMidi(item);
    if (midi !== null) {
      playAuditionNote(midi, durSec);
    }
  }
}

/**
 * Lightweight Tone.js bridge aliased by Vite/Vitest for `riffscore`.
 * Avoids bundling Tone.js (~200 KB) and prevents `/audio/piano/*.mp3` 404 fetches,
 * routing all note audition directly through PianoMotion Studio's piano output.
 */
class BridgeVoice {
  public volume = { value: 0 };
  public maxPolyphony = 24;

  public toDestination(): this {
    return this;
  }

  public triggerAttackRelease(
    notes: string | number | Array<string | number>,
    duration?: string | number,
  ): this {
    triggerNotes(notes, duration);
    return this;
  }

  public releaseAll(): this {
    return this;
  }

  public dispose(): void {
    // No-op: studio owns the shared audio engine.
  }
}

export class Synth extends BridgeVoice {}
export class FMSynth extends BridgeVoice {}
export class PolySynth extends BridgeVoice {
  constructor(...args: unknown[]) {
    super();
    void args;
  }
}

export class Sampler extends BridgeVoice {
  constructor(options?: { onload?: () => void }) {
    super();
    if (typeof options?.onload === "function") {
      queueMicrotask(() => options.onload?.());
    }
  }
}

export async function start(): Promise<void> {
  try {
    await resumeAudioContext();
  } catch {
    // Ignore when called outside user gesture.
  }
}

export function Frequency(value: number | string) {
  const midi = pitchNameToMidi(value) ?? 60;
  return {
    toMidi: () => midi,
    toNote: () => {
      const octave = Math.floor(midi / 12) - 1;
      const name = SHARP_NAMES[((midi % 12) + 12) % 12]!;
      return `${name}${octave}`;
    },
  };
}

export const Transport = {
  bpm: { value: 120 },
  seconds: 0,
  state: "stopped" as "started" | "paused" | "stopped",
  start() {
    this.state = "started";
  },
  pause() {
    this.state = "paused";
  },
  stop() {
    this.state = "stopped";
    this.seconds = 0;
  },
  cancel() {
    // No-op
  },
};

export class Part {
  constructor(...args: unknown[]) {
    void args;
  }
  public start(): this {
    return this;
  }
  public stop(): this {
    return this;
  }
  public dispose(): void {}
}

export const Draw = {
  schedule(callback: () => void) {
    callback();
  },
  cancel() {},
};
