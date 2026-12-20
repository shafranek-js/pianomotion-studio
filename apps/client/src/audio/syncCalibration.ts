import { getMasterGain } from "./audioContext.ts";
import { visualAudioTime } from "./audioSync.ts";
import { getSharedWebMidiOutputManager } from "../midi/webMidiOutput.ts";

/** Use the same output bus and clock as playback, including the limiter. */
function scheduleClick(context: AudioContext, at: number): () => void {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.frequency.setValueAtTime(1200, at);
  osc.frequency.exponentialRampToValueAtTime(450, at + 0.035);
  gain.gain.setValueAtTime(0.001, at);
  gain.gain.linearRampToValueAtTime(0.28, at + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.035);
  osc.connect(gain);
  gain.connect(getMasterGain());
  const disconnect = () => { osc.disconnect(); gain.disconnect(); };
  osc.onended = disconnect;
  osc.start(at);
  osc.stop(at + 0.04);
  return disconnect;
}

export function startCalibration(
  context: AudioContext,
  midi: { deviceId: string; channel: number } | null,
  trim: () => number,
  flash: (active: boolean) => void,
  failed: () => void,
): () => void {
  const manager = midi ? getSharedWebMidiOutputManager() : null;
  let frame = 0;
  let stopClick: (() => void) | undefined;
  const first = context.currentTime + 0.5;
  let next = first;
  let lastFlash = -1;
  let lit = false;
  const stop = () => {
    cancelAnimationFrame(frame);
    stopClick?.();
    flash(false);
  };
  const tick = () => {
    try {
      if (context.state !== "running" || (midi && manager?.getStatus().activeDeviceId !== midi.deviceId)) {
        stop();
        failed();
        return;
      }
      const now = context.currentTime;
      if (next < now) next += Math.ceil(now - next);
      if (next <= now + 0.1) {
        if (midi && manager) {
          // Queue both commands together so closing Preferences cannot leave a note held.
          const at = performance.now() + (next - now) * 1000;
          manager.sendNoteOn(84, 65, midi.channel, at);
          manager.sendNoteOff(84, midi.channel, at + 40);
        } else {
          stopClick = scheduleClick(context, next);
        }
        next += 1;
      }
      const elapsed = visualAudioTime(context, !!midi, trim()) - first;
      const beat = Math.floor(elapsed);
      const active = beat >= 0 && elapsed - beat < 0.09 && (beat > lastFlash || (beat === lastFlash && lit));
      if (active !== lit) {
        if (active) lastFlash = beat;
        lit = active;
        flash(lit);
      }
      frame = requestAnimationFrame(tick);
    } catch {
      stop();
      failed();
    }
  };
  frame = requestAnimationFrame(tick);
  return stop;
}
