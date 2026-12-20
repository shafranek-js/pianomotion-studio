/** Local display calibration. Never used by the scheduler or offline renderer. */
export interface AudioSync {
  selectedProfile: string;
  offsetsMs: Readonly<Record<string, number>>;
}

export const MAX_SYNC_MS = 300;
export const MAX_PROFILE_NAME = 48;
export const DEFAULT_AUDIO_SYNC: AudioSync = { selectedProfile: "", offsetsMs: {} };
export const PROFILE_PREFIX = "profile:";
export const DEFAULT_OUTPUT = "audio:";

export function sanitizeAudioSync(input: unknown): AudioSync {
  const { offsetsMs, selectedProfile } = (input ?? {}) as Partial<AudioSync>;
  const offsets: Record<string, number> = {};
  if (offsetsMs && typeof offsetsMs === "object") {
    for (const [key, ms] of Object.entries(offsetsMs)) {
      if (!Number.isFinite(ms)) continue;
      if (key.startsWith(PROFILE_PREFIX)) {
        const name = key.slice(PROFILE_PREFIX.length);
        if (!name || name !== name.trim() || name.length > MAX_PROFILE_NAME) continue;
      } else if (!key.startsWith(DEFAULT_OUTPUT) && !key.startsWith("midi:")) continue;
      offsets[key] = Math.round(Math.max(-MAX_SYNC_MS, Math.min(MAX_SYNC_MS, ms)));
    }
  }
  return {
    selectedProfile: typeof selectedProfile === "string" && selectedProfile.startsWith(PROFILE_PREFIX) && Object.hasOwn(offsets, selectedProfile)
      ? selectedProfile : "",
    offsetsMs: offsets,
  };
}

export function syncOutputKey(
  sync: AudioSync,
  context: AudioContext | null,
  midi: boolean,
  midiDeviceId?: string | null,
): string {
  if (midi) return `midi:${midiDeviceId ?? ""}`;
  const sink = (context as (AudioContext & { sinkId?: unknown }) | null)?.sinkId;
  if (typeof sink === "string" && sink && sink !== "default") return DEFAULT_OUTPUT + sink;
  return sync.selectedProfile || DEFAULT_OUTPUT;
}

/** Fixed lookahead of the DynamicsCompressor on the managed master bus. */
const PROCESSING_SECONDS = 0.006;

/** Estimate which render sample has reached the listener. A fresh timestamp
 * already includes device latency. Ignore render-head echoes and stale stamps. */
export function heardTime(context: AudioContext): number {
  const now = context.currentTime;
  const validDelay = (value: number) => value > 0 && value < 1 ? value : 0;
  const latency = validDelay(context.outputLatency) || validDelay(context.baseLatency);
  if (context.state === "running") {
    try {
      const stamp = context.getOutputTimestamp?.();
      if (stamp?.contextTime && stamp.contextTime > 0 && stamp.performanceTime && stamp.performanceTime > 0) {
        const age = (performance.now() - stamp.performanceTime) / 1000;
        const sample = stamp.contextTime + age;
        const delay = now - sample;
        if (age >= -0.01 && age < 0.1 && delay >= latency - 0.012 && delay < 1) {
          return Math.min(now, sample) - PROCESSING_SECONDS;
        }
      }
    } catch { /* Some implementations expose the API before the device is ready. */ }
  }
  return now - latency - PROCESSING_SECONDS;
}

export function visualAudioTime(context: AudioContext, midi: boolean, trimMs: number): number {
  return (midi ? context.currentTime : heardTime(context)) - trimMs / 1000;
}

interface Segment {
  audio: number;
  song: number;
  speed: number;
}

/** Rate changes only reach the listener after the old output buffer drains.
 * Stay in unwrapped song time until after mapping the monotonic audio clock. */
export class VisualClock {
  private segments: Segment[] = [];
  private lastAudio = 0;
  private lastSong = 0;

  get position(): number { return this.lastSong; }

  reset(audio: number, song: number, speed: number): void {
    this.segments = [{ audio, song, speed }];
    this.lastAudio = audio;
    this.lastSong = song;
  }

  changeSpeed(audio: number, speed: number): void {
    const last = this.segments.at(-1)!;
    this.segments.push({ audio, song: last.song + (audio - last.audio) * last.speed, speed });
  }

  read(audio: number): number {
    this.lastAudio = Math.max(audio, this.lastAudio);
    while (this.segments.length > 1 && this.segments[1]!.audio <= this.lastAudio) this.segments.shift();
    const segment = this.segments[0]!;
    // A negative trim can already have displayed the new segment at its old speed.
    this.lastSong = Math.max(this.lastSong, segment.song + (this.lastAudio - segment.audio) * segment.speed);
    return this.lastSong;
  }
}
