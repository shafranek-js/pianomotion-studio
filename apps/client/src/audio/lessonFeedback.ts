import { getAudioContext, getMasterGain } from "./audioContext.ts";

const SUCCESS_FREQUENCIES = [523.25, 783.99] as const;
const RETRY_FREQUENCIES = [440, 329.63] as const;
const NOTE_DURATION_SECONDS = 0.11;
const NOTE_GAP_SECONDS = 0.025;
const MAX_PEAK_GAIN = 0.075;

/** Plays a short, quiet lesson result cue through the app's managed audio output. */
export function playLessonFeedback(success: boolean, volume: number): void {
  const safeVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0;
  if (safeVolume === 0) return;

  try {
    const context = getAudioContext();
    if (context.state === "closed") return;

    if (context.state === "suspended") {
      void context.resume().catch(() => {
        // Audio feedback is best-effort when autoplay policy blocks resuming.
      });
    }

    const output = getMasterGain();
    const frequencies = success ? SUCCESS_FREQUENCIES : RETRY_FREQUENCIES;
    const startAt = context.currentTime + 0.005;
    const peakGain = MAX_PEAK_GAIN * safeVolume;

    for (let index = 0; index < frequencies.length; index += 1) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const noteStart = startAt + index * (NOTE_DURATION_SECONDS + NOTE_GAP_SECONDS);
      const noteEnd = noteStart + NOTE_DURATION_SECONDS;

      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequencies[index], noteStart);
      envelope.gain.setValueAtTime(0.0001, noteStart);
      envelope.gain.linearRampToValueAtTime(peakGain, noteStart + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

      oscillator.connect(envelope);
      envelope.connect(output);
      oscillator.onended = () => {
        try {
          oscillator.disconnect();
          envelope.disconnect();
        } catch {
          // Nodes may already have been disconnected by the browser.
        }
      };
      oscillator.start(noteStart);
      oscillator.stop(noteEnd + 0.005);
    }
  } catch {
    // Lesson feedback should never interrupt the lesson in restricted contexts.
  }
}
