// Velocity calibration and damper decay adapted from Open Grand's Lune II
// sampler (MIT). See public/lune/NOTICE.txt for credits and change notes.
import { getAudioContext, getMasterGain, setMasterVolume } from "../audioContext.ts";
import type { PerformanceOutput, PlaybackState } from "../output/performanceOutput.ts";
import type { LuneBank } from "./bank.ts";
import { selectHammerLayerIndex } from "../hammerVoicing.ts";
import type { HammerVoicing } from "../../settings/types.ts";

interface Voice {
  id: string;
  pitch: number;
  start: number;
  end: number;
  source: AudioBufferSourceNode;
  amp: GainNode;
  down: boolean;
  caught: boolean;
}

interface Options {
  audioContext?: BaseAudioContext;
  destinationNode?: AudioNode;
}

type Undo = () => void;
type Action = (at: number) => Undo;
interface Scheduled {
  at: number;
  action: Action;
  undo: Undo;
}
const noop = () => {};

/** A bank is immutable and shared across live and offline instances. Only the
 * source nodes, envelopes, pedals and short lookahead belong to this player. */
export class LunePerformanceOutput implements PerformanceOutput {
  readonly id = "lune";
  readonly quality: LuneBank["quality"];
  private readonly bank: LuneBank;
  private readonly context: BaseAudioContext;
  private readonly destination: AudioNode;
  private readonly voices = new Map<string, Voice>();
  private readonly sounding = new Set<Voice>();
  private readonly future: Scheduled[] = [];
  private pedals = { 64: 0, 66: 0, 67: 0 };
  private hammerVoicing: HammerVoicing = "natural";
  private disposed = false;

  constructor(bank: LuneBank, options: Options = {}) {
    this.bank = bank;
    this.quality = bank.quality;
    this.context = options.audioContext ?? getAudioContext();
    this.destination = options.destinationNode ?? (options.audioContext ? this.context.destination : getMasterGain());
  }

  // A live strike may arrive AFTER future pedal/loop changes have already
  // been scheduled. Roll back only that suffix, insert in time order, then
  // reapply. Equal timestamps preserve the plan's event order.
  private schedule(time: number, action: Action) {
    if (this.disposed) return;
    const now = this.context.currentTime;
    const at = Number.isFinite(time) ? Math.max(now, time) : now;
    while (this.future.length && this.future[0].at <= now) this.future.shift();
    const later: Scheduled[] = [];
    while (this.future.length && this.future[this.future.length - 1].at > at) {
      const event = this.future.pop()!;
      event.undo();
      later.push(event);
    }
    const undo = action(at);
    if (at > now) this.future.push({ at, action, undo });
    for (const event of later.reverse()) {
      event.undo = event.action(event.at);
      this.future.push(event);
    }
  }

  private disconnect(voice: Voice) {
    if (!this.sounding.delete(voice)) return;
    if (this.voices.get(voice.id) === voice) this.voices.delete(voice.id);
    voice.source.onended = null;
    voice.source.disconnect();
    voice.amp.disconnect();
  }

  private silence(voice: Voice) {
    voice.source.stop(this.context.currentTime);
    this.disconnect(voice);
  }

  private release(voice: Voice, time: number, choke = false): Undo {
    this.voices.delete(voice.id);
    // The top undamped strings ring to the natural end of their sample.
    if (!choke && voice.pitch > 91) {
      return () => { if (this.sounding.has(voice)) this.voices.set(voice.id, voice); };
    }
    const at = Math.max(voice.start + 0.006, time);
    const decay = choke ? 0.012 :
      (0.022 + 0.062 * ((92 - voice.pitch) / 71) ** 2) * (1 + 5 * this.pedals[64] / 127);
    voice.amp.gain.setTargetAtTime(0, at, decay);
    voice.source.stop(Math.min(voice.end, at + 8 * decay));
    return () => {
      if (!this.sounding.has(voice)) return;
      voice.amp.gain.cancelScheduledValues(at);
      // A subsequent stop replaces the earlier stop without a fresh attack.
      voice.source.stop(voice.end);
      this.voices.set(voice.id, voice);
    };
  }

  private strike(id: string, pitch: number, velocity: number, at: number, soft: number, elapsedSeconds = 0): Voice | undefined {
    const index = pitch - 21;
    const v = Math.max(1, Math.min(127, Math.round(velocity * (1 - 0.17 * soft / 127))));
    const layerIndex = selectHammerLayerIndex(this.bank.layers.map(layer => layer.keys[index].velocity), v, this.hammerVoicing);
    const layer = this.bank.layers[layerIndex]!;
    const key = layer.keys[index];
    if (elapsedSeconds >= key.duration) return;
    const source = this.context.createBufferSource();
    const amp = this.context.createGain();
    source.buffer = layer.buffer;
    const targetGain = key.gain * 10 ** (key.levels[v - 1] / 20);
    const elapsed = Math.max(0, elapsedSeconds);
    if (elapsed > 0) {
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.exponentialRampToValueAtTime(targetGain, at + 0.012);
    } else {
      amp.gain.value = targetGain;
    }
    source.connect(amp);
    amp.connect(this.destination);
    const voice = { id, pitch, start: at, end: at + Math.max(0, key.duration - elapsed), source, amp, down: true, caught: false };
    this.voices.set(id, voice);
    this.sounding.add(voice);
    source.onended = () => this.disconnect(voice);
    source.start(at, key.offset + elapsed, Math.max(0.001, key.duration - elapsed));
    return voice;
  }

  noteOn(id: string, pitch: number, velocity: number, time = 0) {
    this.resumeNote(id, pitch, velocity, time, 0);
  }

  resumeNote(id: string, pitch: number, velocity: number, time: number, elapsed: number) {
    if (this.disposed || !Number.isInteger(pitch) || pitch < 21 || pitch > 108 || !Number.isFinite(velocity)) return;
    if (this.context.state === "suspended" && !("startRendering" in this.context) && "resume" in this.context) {
      void (this.context as AudioContext).resume().catch(noop);
    }
    this.schedule(time, at => {
      const prior = this.voices.get(id);
      const restore = prior ? this.release(prior, at, true) : noop;
      const voice = this.strike(id, pitch, velocity, at, this.pedals[67], elapsed);
      if (!voice) return restore;
      return () => {
        this.silence(voice);
        restore();
      };
    });
  }

  setHammerVoicing(voicing: HammerVoicing): void {
    this.hammerVoicing = voicing;
  }

  noteOff(id: string, _pitch?: number, time = 0) {
    this.schedule(time, at => {
      const voice = this.voices.get(id);
      if (!voice?.down) return noop;
      voice.down = false;
      const restore = this.pedals[64] >= 64 || voice.caught ? noop : this.release(voice, at);
      return () => {
        restore();
        voice.down = true;
      };
    });
  }

  pedal(controller: 64 | 66 | 67, value: number, time = 0) {
    if (!Number.isFinite(value)) return;
    this.schedule(time, at => {
      const before = this.pedals[controller];
      this.pedals[controller] = Math.max(0, Math.min(127, value));
      const undo: Undo[] = [];
      if (controller !== 67 && (before >= 64) !== (value >= 64)) {
        for (const voice of this.voices.values()) {
          if (controller === 66) {
            const caught = voice.caught;
            voice.caught = value >= 64 && voice.down;
            undo.push(() => { voice.caught = caught; });
          }
          if (!voice.down && !voice.caught && this.pedals[64] < 64) {
            undo.push(this.release(voice, at));
          }
        }
      }
      return () => {
        this.pedals[controller] = before;
        for (const restore of undo.reverse()) restore();
      };
    });
  }

  cancelScheduledFutureEvents(time: number) {
    const cutoff = Math.max(this.context.currentTime, time);
    while (this.future.length && this.future[this.future.length - 1].at > cutoff) this.future.pop()!.undo();
    while (this.future.length && this.future[0].at <= this.context.currentTime) this.future.shift();
  }

  restoreState({ pedals, pedalValues, voices }: PlaybackState) {
    if (this.disposed) return;
    this.panic();
    this.pedals = {
      64: pedalValues?.[64] ?? (pedals.sustain ? 127 : 0),
      66: pedalValues?.[66] ?? (pedals.sostenuto ? 127 : 0),
      67: pedalValues?.[67] ?? (pedals.soft ? 127 : 0),
    };
    const now = this.context.currentTime;
    for (const note of voices) {
      const down = note.keyState === "down";
      const caught = note.heldBySostenuto && pedals.sostenuto;
      if (!down && !caught && !(note.sustainedBySustain && pedals.sustain)) continue;
      if (!Number.isInteger(note.pitch) || note.pitch < 21 || note.pitch > 108 || !Number.isFinite(note.velocity)) continue;
      const elapsedSeconds = Math.max(0, note.elapsedSeconds ?? 0);
      const voice = this.strike(note.noteId, note.pitch, note.velocity, now, note.softPedalAtPress ? 127 : 0, elapsedSeconds);
      if (!voice) continue;
      voice.down = down;
      voice.caught = caught;
    }
  }

  panic() {
    this.future.length = 0;
    for (const voice of this.sounding) this.silence(voice);
    this.voices.clear();
    this.pedals = { 64: 0, 66: 0, 67: 0 };
  }

  setVolume(volume: number) { setMasterVolume(volume); }

  dispose() {
    this.disposed = true;
    this.panic();
  }
}
