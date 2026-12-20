import {
  AccompanimentSampler, type AccompanimentBackend, type AccompanimentPlan,
} from "../audio/accompaniment";
import { SoundFontAccompanimentSampler } from "../audio/soundfont/soundfontAccompaniment";
import { loadParsedBuiltinSoundFont } from "../audio/soundfont/parsedBuiltinSoundfont";
import { BUILTIN_SOUNDFONT_ID } from "../audio/soundfont/builtinSoundfont";
import type { Sf2SoundFont } from "../audio/soundfont/types";

export async function createOfflineBacking(
  audioContext: OfflineAudioContext,
  destinationNode: AudioNode,
  plan: AccompanimentPlan,
  initialVolume: number | undefined,
  soundFont: Sf2SoundFont | null | undefined,
  lune: boolean,
  signal?: AbortSignal,
): Promise<AccompanimentBackend> {
  const options = { audioContext, destinationNode, initialVolume };
  let builtin: Sf2SoundFont | undefined;
  const missingPrograms = soundFont && soundFont.sampleSource?.assetId !== BUILTIN_SOUNDFONT_ID &&
    plan.notes.some(note => !soundFont.presets.some(preset =>
      preset.bankNumber === 0 && preset.presetNumber === note.program &&
      preset.zones.some(zone => soundFont.samples[zone.sampleIndex] !== undefined)));
  if (lune || missingPrograms) {
    try {
      builtin = (await loadParsedBuiltinSoundFont(signal)).soundFont;
    } catch (error) {
      // The live backing route allows oscillator fallback when GM is unavailable.
      if (lune || signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    }
  }
  const bank = soundFont ?? builtin;
  return bank
    ? new SoundFontAccompanimentSampler({ ...options, soundFont: bank, fallbackSoundFont: soundFont ? builtin : undefined })
    : new AccompanimentSampler(options);
}
