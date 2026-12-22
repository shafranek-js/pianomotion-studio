/**
 * Lightweight WebAudio synthesized metronome & count-in click generator.
 */

export const METRONOME_TIMBRES = ["classic", "woodblock", "soft", "hihat"] as const;
export type MetronomeTimbre = (typeof METRONOME_TIMBRES)[number];

let sharedMetronomeContext: AudioContext | null = null;
let cachedNoiseBuffer: { ctx: AudioContext; buffer: AudioBuffer } | null = null;

function getMetronomeAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedMetronomeContext && sharedMetronomeContext.state !== "closed") {
    return sharedMetronomeContext;
  }
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedMetronomeContext = new Ctor();
    return sharedMetronomeContext;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoiseBuffer && cachedNoiseBuffer.ctx === ctx) {
    return cachedNoiseBuffer.buffer;
  }
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.08));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    channel[i] = Math.random() * 2 - 1;
  }
  cachedNoiseBuffer = { ctx, buffer };
  return buffer;
}

export function computeEffectiveMetronomeVolume(
  masterVolume: number,
  metronomeVolume: number,
): number {
  const safeMaster = Number.isFinite(masterVolume) ? Math.max(0, Math.min(1, masterVolume)) : 0.8;
  const safeMetro = Number.isFinite(metronomeVolume) ? Math.max(0, Math.min(1, metronomeVolume)) : 0.65;
  if (safeMaster <= 0.001 || safeMetro <= 0.001) return 0;
  return Math.max(0.01, Math.min(1, safeMetro * Math.max(0.35, safeMaster) * 0.65));
}

export function playMetronomeClick(options?: {
  accent?: boolean;
  volume?: number;
  timbre?: MetronomeTimbre;
}): void {
  const rawVolume = options?.volume ?? 0.28;
  if (!Number.isFinite(rawVolume) || rawVolume <= 0.001) return;
  const ctx = getMetronomeAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const accent = options?.accent ?? false;
    const volume = Math.max(0.01, Math.min(1, rawVolume));
    const timbre: MetronomeTimbre = options?.timbre ?? "classic";

    if (timbre === "hihat") {
      const src = ctx.createBufferSource();
      src.buffer = getNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(accent ? 6800 : 8200, now);
      const gain = ctx.createGain();
      const decay = accent ? 0.068 : 0.036;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(accent ? volume * 0.9 : volume * 0.65, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + decay + 0.005);
      return;
    }

    if (timbre === "woodblock") {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = "triangle";
      const baseFreq = accent ? 940 : 700;
      osc.frequency.setValueAtTime(baseFreq * 1.08, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.025);
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(baseFreq * 1.1, now);
      filter.Q.setValueAtTime(4.2, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(accent ? volume * 1.1 : volume * 0.82, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.044);
      return;
    }

    if (timbre === "soft") {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(accent ? 760 : 540, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(accent ? volume * 0.78 : volume * 0.56, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.054);
      return;
    }

    // Classic crisp triangle click
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(accent ? 1180 : 840, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 590 : 420, now + 0.042);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(accent ? volume : volume * 0.72, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.052);
  } catch {
    // Audio playback is best-effort in restricted/headless contexts.
  }
}
