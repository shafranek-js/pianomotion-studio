import { resumeAudioContext, SynthPerformanceOutput, type PerformanceOutput } from "../audio";
import type { ScorePreviewEvent, ScorePreviewTransport } from "./scorePreview";

const SCHEDULER_INTERVAL_MS = 25;
const SCHEDULER_LOOKAHEAD_SECONDS = 0.1;
const START_LEAD_SECONDS = 0.12;
const FINISH_GRACE_SECONDS = 0.2;

type ScheduledNoteEvent = {
  at: number;
  noteId: string;
  pitch: number;
  velocity: number;
  kind: "noteOff" | "noteOn";
};

interface ScorePreviewOptions {
  events: readonly ScorePreviewEvent[];
  getOutput?: () => PerformanceOutput | undefined;
  signal: AbortSignal;
  onComplete: () => void;
  onError: (error: Error) => void;
  onTransportStart: (transport: ScorePreviewTransport) => void;
}

/** Schedules a score through the studio output with a bounded audio lookahead. */
export async function startScorePreview({
  events,
  getOutput,
  signal,
  onComplete,
  onError,
  onTransportStart,
}: ScorePreviewOptions): Promise<void> {
  const audioContext = await resumeAudioContext();
  if (signal.aborted) return;
  if (audioContext.state !== "running") throw new Error("Audio output could not be started.");

  const startAt = audioContext.currentTime + START_LEAD_SECONDS;
  onTransportStart({ startAt, getCurrentTime: () => audioContext.currentTime });
  const prefix = `score-preview-${crypto.randomUUID()}`;
  const scheduledEvents = events.flatMap<ScheduledNoteEvent>((event) => {
    const noteId = `${prefix}-${event.noteId}`;
    const noteOnAt = startAt + Math.max(0, event.startSeconds);
    const noteOffAt = noteOnAt + Math.max(0.04, event.durationSeconds);
    return [
      { at: noteOnAt, noteId, pitch: event.pitch, velocity: event.velocity, kind: "noteOn" },
      { at: noteOffAt, noteId, pitch: event.pitch, velocity: event.velocity, kind: "noteOff" },
    ];
  }).sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === "noteOff" ? -1 : 1));

  const studioOutput = getOutput?.();
  const output = studioOutput ?? new SynthPerformanceOutput();
  const finalEventTime = scheduledEvents.at(-1)?.at ?? startAt;
  let eventIndex = 0;
  let interval = 0;

  const finish = (interrupted: boolean) => {
    window.clearInterval(interval);
    signal.removeEventListener("abort", stop);
    try {
      if (!studioOutput) {
        output.dispose();
      } else if (interrupted) {
        try {
          output.cancelScheduledFutureEvents(audioContext.currentTime);
        } finally {
          output.panic();
        }
      }
    } catch {
      // The selected output may have been replaced or disposed during teardown.
    }
  };
  const stop = () => finish(true);

  const pump = () => {
    if (audioContext.state === "closed") throw new Error("Audio output closed during score preview.");
    const now = audioContext.currentTime;
    const scheduleThrough = now + SCHEDULER_LOOKAHEAD_SECONDS;
    while (eventIndex < scheduledEvents.length && scheduledEvents[eventIndex]!.at <= scheduleThrough) {
      const event = scheduledEvents[eventIndex]!;
      if (event.kind === "noteOn") {
        output.noteOn(event.noteId, event.pitch, event.velocity, event.at);
      } else {
        output.noteOff(event.noteId, event.pitch, event.at);
      }
      eventIndex += 1;
    }
    if (eventIndex === scheduledEvents.length && now >= finalEventTime + FINISH_GRACE_SECONDS) {
      finish(false);
      onComplete();
    }
  };

  signal.addEventListener("abort", stop, { once: true });
  interval = window.setInterval(() => {
    try {
      pump();
    } catch (error: unknown) {
      stop();
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  }, SCHEDULER_INTERVAL_MS);
}
