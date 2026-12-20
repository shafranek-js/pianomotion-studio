import { loadLuneImpulse } from "./lune/bank";

export interface HallSettings {
  hallEnabled: boolean;
  pianoHall: number;
  backingHall: number;
}

/** One stereo room shared by two independently adjustable, post-fader sends. */
export class HallMix {
  readonly piano: GainNode;
  readonly backing: GainNode;
  private readonly sends: GainNode[];
  private room?: ConvolverNode;
  private impulse?: AudioBuffer;
  private generation = 0;

  constructor(private readonly context: BaseAudioContext, private readonly destination: AudioNode) {
    this.piano = context.createGain();
    this.backing = context.createGain();
    this.sends = [this.piano, this.backing].map(input => {
      input.connect(destination);
      const send = context.createGain();
      send.gain.value = 0;
      input.connect(send);
      return send;
    });
  }

  async configure(settings: HallSettings, signal?: AbortSignal): Promise<void> {
    const generation = ++this.generation;
    if (!settings.hallEnabled) {
      this.impulse = undefined;
      this.disconnectRoom();
      return;
    }
    const impulse = this.impulse ?? await loadLuneImpulse(this.context.sampleRate, signal);
    signal?.throwIfAborted();
    if (generation !== this.generation) return;
    this.impulse = impulse;
    if (!this.room) this.reset();
    for (const [index, amount] of [settings.pianoHall, settings.backingHall].entries()) {
      const gain = this.sends[index]!.gain;
      const level = Math.min(1, Math.max(0, amount));
      if (this.context.currentTime === 0) gain.value = level;
      else gain.setTargetAtTime(level, this.context.currentTime, 0.012);
    }
  }

  private disconnectRoom() {
    this.room?.disconnect();
    this.room = undefined;
    for (const send of this.sends) send.disconnect();
  }

  reset() {
    if (!this.impulse) return;
    this.disconnectRoom();
    const room = this.context.createConvolver();
    room.normalize = false;
    room.buffer = this.impulse;
    for (const send of this.sends) send.connect(room);
    room.connect(this.destination);
    this.room = room;
  }

  dispose() {
    ++this.generation;
    this.disconnectRoom();
    this.impulse = undefined;
    this.piano.disconnect();
    this.backing.disconnect();
  }
}

export async function createHallMix(context: BaseAudioContext, destination: AudioNode, settings: HallSettings, signal?: AbortSignal) {
  const mix = new HallMix(context, destination);
  try {
    await mix.configure(settings, signal);
    return mix;
  } catch (error) {
    mix.dispose();
    throw error;
  }
}
