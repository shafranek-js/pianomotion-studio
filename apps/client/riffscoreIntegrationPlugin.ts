import type { Plugin } from "vite";

const RIFFSCORE_INDEX_PATTERN = /[\\/]node_modules[\\/]riffscore[\\/]dist[\\/]index\.m?js$/;
const REQUEST_MIDI_ANCHOR = "var requestMIDIAccess = async () => {";
const REQUEST_MIDI_DISABLED =
  "var requestMIDIAccess = async () => { return { inputs: [], access: null, error: null };";

/**
 * Prevents RiffScore's internal `useMIDI` hook from calling `navigator.requestMIDIAccess()`
 * on mount or overwriting PianoMotion Studio's shared `WebMidiInputManager` listeners.
 * All physical MIDI keyboard input is routed through PianoMotion's `MidiStepInputController`.
 */
export function riffscoreIntegrationPlugin(): Plugin {
  return {
    name: "pianomotion-riffscore-integration",
    enforce: "pre",
    transform(code, id) {
      const cleanId = id.split("?")[0] ?? id;
      if (!RIFFSCORE_INDEX_PATTERN.test(cleanId)) return null;
      if (!code.includes(REQUEST_MIDI_ANCHOR)) {
        throw new Error(
          `[riffscoreIntegrationPlugin] Expected "${REQUEST_MIDI_ANCHOR}" in ${cleanId} to disable RiffScore internal WebMIDI access.`,
        );
      }
      return {
        code: code.replace(REQUEST_MIDI_ANCHOR, REQUEST_MIDI_DISABLED),
        map: null,
      };
    },
  };
}
