import { EVENT_PRIORITY, type PerformancePlan, type SongDocument } from "@handthesia/contracts";

// Saved analysis plans deliberately contain only switch transitions. Rebuild
// the audio timeline from the raw controller lane without changing plan IDs.
export function withPedalDepth(plan: PerformancePlan, song: Pick<SongDocument, "pedalControls">): PerformancePlan {
  if (!song.pedalControls?.some(c => c.controller === 64 && c.value !== 0 && c.value !== 127)) return plan;
  const events: PerformancePlan["events"] = plan.events.filter(e => e.type !== "pedal" || e.controller !== 64);
  for (const control of song.pedalControls) {
    if (control.controller !== 64) continue;
    events.push({ type: "pedal", controller: 64, timeSeconds: control.timeSeconds,
      value: control.value >= 64 ? 127 : 0, depth: control.value });
  }
  events.sort((a, b) => a.timeSeconds - b.timeSeconds || EVENT_PRIORITY[a.type] - EVENT_PRIORITY[b.type]);
  return { ...plan, events };
}
import type { PedalState, PedalValueState, RestoredPianoVoice } from "./sampler.ts";

export interface PerformancePlaybackState {
  voices: RestoredPianoVoice[];
  pedals: PedalState;
  pedalValues: PedalValueState;
}

export interface PerformanceNoteInterval {
  noteId: string;
  pitch: number;
  velocity: number;
  pressTimeSeconds: number;
  releaseTimeSeconds: number;
  softPedalAtPress: boolean;
}

function initialPedals(): PedalState {
  return { sustain: false, sostenuto: false, soft: false };
}

/** Replays the ordered plan prefix to determine sounding keys and pedal state. */
export function derivePerformanceStateAt(
  plan: PerformancePlan | null | undefined,
  songTimeSeconds: number,
): PerformancePlaybackState {
  const pedals = initialPedals();
  const pedalValues: { 64: number; 66: number; 67: number } = { 64: 0, 66: 0, 67: 0 };
  const voices = new Map<string, RestoredPianoVoice>();
  if (!plan || !Number.isFinite(songTimeSeconds)) return { voices: [], pedals, pedalValues };

  for (const event of plan.events) {
    if (event.timeSeconds > songTimeSeconds) break;

    if (event.type === "press") {
      voices.set(event.noteId, {
        noteId: event.noteId,
        pitch: event.pitch,
        velocity: event.velocity,
        keyState: "down",
        heldBySostenuto: false,
        sustainedBySustain: false,
        softPedalAtPress: pedals.soft,
        pressTimeSeconds: event.timeSeconds,
      });
      continue;
    }

    if (event.type === "release") {
      const voice = voices.get(event.noteId);
      if (!voice) continue;
      voice.keyState = "up";
      if (pedals.sustain) {
        voice.sustainedBySustain = true;
      } else if (!(voice.heldBySostenuto && pedals.sostenuto)) {
        voices.delete(event.noteId);
      }
      continue;
    }

    const engaged = event.value >= 64;
    pedalValues[event.controller] = event.depth ?? event.value;
    if (event.controller === 64) {
      const wasEngaged = pedals.sustain;
      pedals.sustain = engaged;
      if (wasEngaged && !engaged) {
        for (const [noteId, voice] of voices) {
          if (voice.keyState !== "up") continue;
          voice.sustainedBySustain = false;
          if (voice.heldBySostenuto && pedals.sostenuto) continue;
          voices.delete(noteId);
        }
      }
    } else if (event.controller === 66) {
      const wasEngaged = pedals.sostenuto;
      pedals.sostenuto = engaged;
      if (!wasEngaged && engaged) {
        for (const voice of voices.values()) {
          if (voice.keyState === "down") voice.heldBySostenuto = true;
        }
      } else if (wasEngaged && !engaged) {
        for (const [noteId, voice] of voices) {
          if (!voice.heldBySostenuto) continue;
          voice.heldBySostenuto = false;
          if (voice.keyState !== "up") continue;
          if (pedals.sustain) voice.sustainedBySustain = true;
          else voices.delete(noteId);
        }
      }
    } else {
      pedals.soft = engaged;
    }
  }

  const restoredVoices = [...voices.values()];
  for (const voice of restoredVoices) {
    voice.elapsedSeconds = Math.max(0, songTimeSeconds - (voice.pressTimeSeconds ?? songTimeSeconds));
  }
  return { voices: restoredVoices, pedals, pedalValues };
}

/**
 * Reduces the plan once into note intervals whose end is the effective damper
 * release after sustain and sostenuto have both lifted.
 */
export function extractPerformanceNotes(
  plan: PerformancePlan | null | undefined,
  songDurationSeconds: number,
): PerformanceNoteInterval[] {
  if (!plan || plan.events.length === 0) return [];

  const completed: PerformanceNoteInterval[] = [];
  const pedals = initialPedals();
  const voices = new Map<
    string,
    Omit<PerformanceNoteInterval, "releaseTimeSeconds"> & {
      keyDown: boolean;
      heldBySostenuto: boolean;
    }
  >();

  const finish = (noteId: string, releaseTimeSeconds: number) => {
    const voice = voices.get(noteId);
    if (!voice) return;
    completed.push({
      noteId: voice.noteId,
      pitch: voice.pitch,
      velocity: voice.velocity,
      pressTimeSeconds: voice.pressTimeSeconds,
      releaseTimeSeconds,
      softPedalAtPress: voice.softPedalAtPress,
    });
    voices.delete(noteId);
  };

  for (const event of plan.events) {
    if (event.type === "press") {
      const voice = {
        noteId: event.noteId,
        pitch: event.pitch,
        velocity: event.velocity,
        pressTimeSeconds: event.timeSeconds,
        softPedalAtPress: pedals.soft,
        keyDown: true,
        heldBySostenuto: false,
      };
      voices.set(event.noteId, voice);
      continue;
    }

    if (event.type === "release") {
      const voice = voices.get(event.noteId);
      if (!voice) continue;
      voice.keyDown = false;
      if (!pedals.sustain && !(voice.heldBySostenuto && pedals.sostenuto)) {
        finish(event.noteId, event.timeSeconds);
      }
      continue;
    }

    const engaged = event.value >= 64;
    if (event.controller === 64) {
      const wasEngaged = pedals.sustain;
      pedals.sustain = engaged;
      if (wasEngaged && !engaged) {
        for (const [noteId, voice] of voices) {
          if (!voice.keyDown && !(voice.heldBySostenuto && pedals.sostenuto)) {
            finish(noteId, event.timeSeconds);
          }
        }
      }
    } else if (event.controller === 66) {
      const wasEngaged = pedals.sostenuto;
      pedals.sostenuto = engaged;
      if (!wasEngaged && engaged) {
        for (const voice of voices.values()) {
          if (voice.keyDown) voice.heldBySostenuto = true;
        }
      } else if (wasEngaged && !engaged) {
        for (const [noteId, voice] of voices) {
          if (!voice.heldBySostenuto) continue;
          voice.heldBySostenuto = false;
          if (!voice.keyDown && !pedals.sustain) finish(noteId, event.timeSeconds);
        }
      }
    } else {
      pedals.soft = engaged;
    }
  }

  const endTime = Math.max(0, Number.isFinite(songDurationSeconds) ? songDurationSeconds : 0);
  for (const noteId of voices.keys()) finish(noteId, endTime);
  return completed;
}
