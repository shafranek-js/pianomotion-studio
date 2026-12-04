import { useCallback, useEffect, useRef } from "react";
import { PianoSampler, resumeAudioContext } from "../audio";

/** One local preview voice, separate from transport and practice input. */
export function useNoteAudition(enabled: boolean, onError: () => void): (pitch: number) => void {
  const sampler = useRef<PianoSampler | null>(null);
  const generation = useRef(0);

  useEffect(() => () => {
    generation.current += 1;
    sampler.current?.dispose();
    sampler.current = null;
  }, [enabled]);

  return useCallback((pitch: number) => {
    if (!enabled || !Number.isInteger(pitch) || pitch < 0 || pitch > 127) return;
    const request = ++generation.current;
    void resumeAudioContext().then((context) => {
      if (request !== generation.current) return;
      sampler.current ??= new PianoSampler({ maxPolyphony: 1 });
      const time = context.currentTime;
      const id = `sheet-preview-${request}`;
      sampler.current.noteOn(id, pitch, 78, time);
      sampler.current.noteOff(id, time + 0.24);
    }).catch(() => {
      if (request === generation.current) onError();
    });
  }, [enabled, onError]);
}
