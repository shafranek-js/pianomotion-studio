export { ScoreEditorPane, type ScoreEditorPaneProps } from "./ScoreEditorPane";
export {
  MidiStepInputController,
  DEFAULT_MIDI_STEP_INPUT_CONFIG,
  type MidiHandRouting,
  type MidiStepInputConfig,
  type StepDuration,
  type StepInputEditorApi,
} from "./midiStepInput";
export {
  compileEditedScoreToMidi,
  createBlankPianoScoreXml,
  normalizeRiffScoreMusicXml,
  prepareMusicXmlForRiffScore,
  spellMidiPitchForKey,
  type BlankScoreOptions,
  type CompiledScoreResult,
} from "./scoreBridge";
export { setScoreAuditionHandler, pitchNameToMidi } from "./riffscoreToneBridge";
