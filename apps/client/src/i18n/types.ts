import type { AppLanguage } from "../settings/types.ts";

export type { AppLanguage };

export interface CommonTranslations {
  save: string;
  cancel: string;
  close: string;
  closePanel: string;
  delete: string;
  open: string;
  edit: string;
  loading: string;
  error: string;
  ready: string;
  yes: string;
  no: string;
  retry: string;
  search: string;
  reset: string;
  back: string;
  next: string;
  done: string;
  apply: string;
  warning: string;
  success: string;
  info: string;
  actions: string;
  version: string;
  none: string;
  all: string;
  workspacePanel: string;
}

export interface WelcomeTranslations {
  eyebrow: string;
  title: string;
  subtitle: string;
  openMidi: string;
  browseMelodies: string;
  openProject: string;
  playDemo: string;
  recentProjects: string;
  noRecentProjects: string;
  dropPrompt: string;
}

export interface HeaderTranslations {
  file: string;
  edit: string;
  view: string;
  settings: string;
  help: string;
  undo: string;
  redo: string;
  preferences: string;
  pianistProfile: string;
  focusMode: string;
  fullscreen: string;
  exitFullscreen: string;
  inspector: string;
  saveProject: string;
  exportPackage: string;
  exportMidi: string;
  exportVideo: string;
  keyboardShortcuts: string;
  about: string;
  aboutDescription: string;
  aboutLicense: string;
  documentation: string;
  openMidi: string;
  openPackage: string;
  builtinMelodies: string;
  projects: string;
  toggleProjects: string;
  toggleInspector: string;
  pinPanel: string;
  unpinPanel: string;
  pinNamedPanel: string;
  unpinNamedPanel: string;
}

export interface ViewsTranslations {
  performance: string;
  pianoRoll: string;
  fingering: string;
  score: string;
  sheet: string;
  split: string;
  view2D: string;
  view3D: string;
  cameraConcert: string;
  cameraPianist: string;
  cameraTopDown: string;
  cameraSide: string;
  followingPlayhead: string;
  returnToPlayhead: string;
  customViews: string;
  customViewsShort: string;
  customViewsHint: string;
  customViewsEmpty: string;
  customViewNamePlaceholder: string;
  saveCurrentView: string;
  updateCustomView: string;
  renameCustomView: string;
  customViewLimitReached: string;
  customViewDefaultPrefix: string;
  fitActiveKeys: string;
  fitActiveKeysShort: string;
  fitActiveKeysHint: string;
  resetToTopDown: string;
  exportCameraAngle: string;
  exportCameraCurrent: string;
}

export interface PlaybackTranslations {
  play: string;
  pause: string;
  stop: string;
  speed: string;
  volume: string;
  metronome: string;
  loop: string;
  loopStart: string;
  loopEnd: string;
  seek: string;
  leadIn: string;
  playAlong: string;
  timeRemaining: string;
  tempo: string;
  mute: string;
  unmute: string;
  controls: string;
  currentTime: string;
  duration: string;
  seekPosition: string;
}

export interface EditorTranslations {
  leftHand: string;
  rightHand: string;
  bothHands: string;
  finger1: string;
  finger2: string;
  finger3: string;
  finger4: string;
  finger5: string;
  clearFinger: string;
  unplayable: string;
  glissando: string;
  recalculate: string;
  autoAdvance: string;
  selectAll: string;
  deselectAll: string;
  handAssignment: string;
  fingerAssignment: string;
  confidence: string;
  cost: string;
  replanning: string;
}

export interface SettingsTranslations {
  title: string;
  general: string;
  visual: string;
  audio: string;
  engine: string;
  storage: string;
  language: string;
  languageEn: string;
  languageCs: string;
  languageUk: string;
  languageDe: string;
  languageEs: string;
  languageIt: string;
  uiScale: string;
  uiScaleHint: string;
  uiScaleReset: string;
  micPolyphonicTitle: string;
  micEngine: string;
  micEngineDsp: string;
  micEngineAi: string;
  micSensitivity: string;
  micSensitivityLow: string;
  micSensitivityBalanced: string;
  micSensitivityHigh: string;
  micTuningA4: string;
  micLatencyComp: string;
  micHeadphonesHint: string;
  keyStyle: string;
  realisticKeys: string;
  equalKeys: string;
  skinStyle: string;
  skinRealistic: string;
  skinCartoon: string;
  skinGloves: string;
  skinRobot: string;
  skinSkeleton: string;
  handModel: string;
  handModelAnatomical: string;
  handModelAnatomicalImproved: string;
  handModelTesting: string;
  handModelTesting2: string;
  handModelTesting2Description: string;
  handModelWebxr: string;
  showShadow: string;
  showFingerLabels: string;
  showNoteNames: string;
  showFps: string;
  frameCap: string;
  soundOutput: string;
  synth: string;
  soundfont: string;
  webMidi: string;
  timbre: string;
  acoustic: string;
  bright: string;
  warm: string;
  calculationEngine: string;
  pythonEngine: string;
  tsEngine: string;
  storageQuota: string;
  clearCache: string;
  resetDefaults: string;
  uploadSoundfont: string;
  customSoundfonts: string;
  webMidiOutputDevice: string;
  webMidiChannel: string;
}

export interface PianistTranslations {
  title: string;
  subtitle: string;
  presets: string;
  defaultPreset: string;
  smallHandsPreset: string;
  virtuosoPreset: string;
  leftDominantPreset: string;
  customPreset: string;
  handDimensions: string;
  palmWidth: string;
  wristHeight: string;
  fingerLengths: string;
  thumb: string;
  index: string;
  middle: string;
  ring: string;
  pinky: string;
  speed: string;
  flexibility: string;
  duplicate: string;
  delete: string;
  reset: string;
  importProfile: string;
  exportProfile: string;
  profileName: string;
}

export interface ExportTranslations {
  title: string;
  format: string;
  mp4: string;
  webm: string;
  wav: string;
  resolution: string;
  framerate: string;
  quality: string;
  exportButton: string;
  rendering: string;
  cancelling: string;
  cancel: string;
  download: string;
  unavailable: string;
  exportComplete: string;
  estimatedTime: string;
}

export interface MelodiesTranslations {
  title: string;
  searchPlaceholder: string;
  allTags: string;
  difficulty: string;
  composer: string;
  duration: string;
  play: string;
  openMelody: string;
  favourites: string;
  addToFavourites: string;
  removeFromFavourites: string;
  noMelodiesFound: string;
  filterByTag: string;
}

export interface ProjectsTranslations {
  title: string;
  savedInBrowser: string;
  lastModified: string;
  open: string;
  delete: string;
  export: string;
  noProjects: string;
  confirmDelete: string;
  currentProject: string;
}

export interface DiagnosticsTranslations {
  title: string;
  eventLog: string;
  clearLog: string;
  copyLog: string;
  downloadLog: string;
  engineHash: string;
  developerTools: string;
  systemInfo: string;
  activeWorker: string;
  memoryUsage: string;
  logCopied: string;
}

export interface DialogsTranslations {
  unsavedTitle: string;
  unsavedDescription: string;
  saveAndOpen: string;
  discardAndOpen: string;
  legacyTitle: string;
  legacyDescription: string;
  verifyAndOpen: string;
  updateReady: string;
  updateDescription: string;
  reloadNow: string;
  dismiss: string;
  fingeringImportTitle: string;
  fingeringImportDescription: string;
  useFileFingering: string;
  recalculateFingering: string;
}

export interface StageAppearanceTranslations {
  title: string;
  preset: string;
  concert: string;
  studio: string;
  brightness: string;
  reflectionStrength: string;
  quality: string;
  qualityAuto: string;
  qualityLow: string;
  qualityHigh: string;
  storageHint: string;
}

export interface RailTranslations {
  label: string;
  library: string;
  importMidi: string;
  audioRecording: string;
  openAudioRecording: string;
  audioUnavailable: string;
  practice: string;
  openPractice: string;
  practiceUnavailable: string;
  focus: string;
}

export interface PracticeTranslations {
  title: string;
  panelDescription: string;
  loopSection: string;
  loopStart: string;
  loopEnd: string;
  setStartAtPlayhead: string;
  setEndAtPlayhead: string;
  repeatEnabled: string;
  resetRepeat: string;
  invalidLoopRange: string;
  loopPointOutsideDuration: string;
  invalidLoopTime: string;
  loopUnavailable: string;
  secondsUnit: string;
  bookmarkSection: string;
  bookmarkRepeatHint: string;
  bookmarkName: string;
  bookmarkNamePlaceholder: string;
  defaultBookmarkName: string;
  addBookmark: string;
  addBookmarkAtCurrentTime: string;
  noBookmarks: string;
  jumpToBookmark: string;
  renameBookmark: string;
  saveBookmarkName: string;
  cancelRename: string;
  deleteBookmark: string;
  clearBookmarks: string;
  bookmarkNameRequired: string;
  invalidSavedState: string;
  unsavedChanges: string;
  modeWait: string;
  modeLabel: string;
  statusPlaying: string;
  statusPaused: string;
  statusCompleted: string;
  heatmapLabel: string;
  modeFlow: string;
  modePerform: string;
  strictMatching: string;
  strictMatchingHint: string;
  autoRamp: string;
  autoRampHint: string;
  autoRampProgress: string;
  autoRampReached: string;
  countIn: string;
  metronome: string;
  practiceWeakMeasures: string;
  weakQueueProgress: string;
  nextWeakFragment: string;
  exitWeakQueue: string;
  runSummaryTitle: string;
  pitchAccuracy: string;
  rhythmAccuracy: string;
  meanOffset: string;
  gradeExact: string;
  gradeEarly: string;
  gradeLate: string;
  gradeMissed: string;
  gradeWrong: string;
  weakMeasuresLabel: string;
  retryRun: string;
  dismissSummary: string;
  gradeBreakdown: string;
  measureLabel: string;
  measureHeatmapBar: string;
  noWeakMeasures: string;
  scaffoldingLabel: string;
  scaffoldingGuided: string;
  scaffoldingBridge: string;
  scaffoldingSheet: string;
  scaffoldingSightRead: string;
  scaffoldingHintBadge: string;
  scaffoldingHintAction: string;
  studyMaskLabel: string;
  studyMaskOff: string;
  studyMaskLookahead: string;
  studyMaskFlash: string;
  studyGuideNotes: string;
  studyIntervalArcs: string;
  prePlayBriefButton: string;
  prePlayBriefTitle: string;
  prePlayBriefKey: string;
  prePlayBriefRange: string;
  prePlayBriefHarmony: string;
  prePlayBriefWatchOut: string;
  prePlayBriefNoAlerts: string;
  prePlayBriefStart: string;
  prePlayBriefPauseTimer: string;
  prePlayBriefResumeTimer: string;
  prePlayBriefResetTimer: string;
  prePlayBriefRightHand: string;
  prePlayBriefLeftHand: string;
  prePlayBriefAccidentals: string;
  prePlayBriefClose: string;
  fsrsSectionTitle: string;
  fsrsDueBadge: string;
  fsrsUpcomingBadge: string;
  fsrsEmpty: string;
  fsrsPracticeCard: string;
  fsrsRemoveCard: string;
  micInputLabel: string;
  micInputHint: string;
  micInputListening: string;
  micInputDenied: string;
  micInputUnsupported: string;
  micInputMonoNotice: string;
  micCalibrate: string;
  micCalibrating: string;
  micCalibrateHint: string;
  micEngineDspShort: string;
  micEngineAiShort: string;
  micEngineLoadingShort: string;
  micEngineSwitchHint: string;
  micPerfDegradedHint: string;
}

export interface InspectorTranslations {
  sceneSettings: string;
  sceneTitle: string;
  keyboardGeometry: string;
  realisticWidths: string;
  equalWidths: string;
  handStyle: string;
  realistic: string;
  cartoon: string;
  gloves: string;
  robot: string;
  skeleton: string;
  sceneHint: string;
  pianistProfile: string;
  pianistTitle: string;
  revision: string;
  calculationEngine: string;
  typescriptNativeDefault: string;
  pythonPyodide: string;
  typescriptNative: string;
  pianistHint: string;
  editPianist: string;
  audioSettings: string;
  audioTitle: string;
  replaceRecording: string;
  importRecording: string;
  audioFormats: string;
  audioRecording: string;
  audioOffset: string;
  removeRecording: string;
  audioHint: string;
  audioSessionOnly: string;
  diagnosticsTitle: string;
  source: string;
  notes: string;
  tracks: string;
  analysisState: string;
  activeEngine: string;
  requestedEngine: string;
  noProject: string;
  idle: string;
  noComputedProject: string;
  calculationError: string;
  retryCalculation: string;
  noEngineDiagnostics: string;
  developerTools: string;
}

export interface NotationTranslations {
  editFingering: string;
  selectHead: string;
  manualFinger: string;
  automaticFinger: string;
  harmony: string;
  keyboardFocus: string;
  includeSourceMusicXml: string;
  packageOptions: string;
  downloadPackage: string;
  packageExported: string;
  packageExportFailed: string;
  packageTooLarge: string;
  packageTooLargeWithScore: string;
  auditionFailed: string;
  ribbon: string;
  split: string;
  sheet: string;
  paperTheme: string;
  darkTheme: string;
  zoomOut: string;
  zoomAuto: string;
  zoomIn: string;
  fingersOff: string;
  fingersKey: string;
  fingersAll: string;
  noteNames: string;
  fallingNotes: string;
  originalScore: string;
  quantizedMidi: string;
  quantization: string;
  timeSignature: string;
  timeSignatureAuto: string;
  loopHint: string;
  clearLoop: string;
  splitterLabel: string;
  fallbackLinearHint: string;
}

export interface ShellTranslations {
  projectMenuLabel: string;
  openSavedProject: string;
  untitledProject: string;
  view3DShort: string;
  statusSaved: string;
  statusModified: string;
  statusSaving: string;
  statusLoading: string;
  statusCalculating: string;
  statusWarning: string;
  statusError: string;
  statusReady: string;
  settingsGroupLabel: string;
  export: string;
  exportProject: string;
  exportFingeredMidi: string;
  exportProjectPackage: string;
  exportPerformanceVideo: string;
  profile: string;
  focusExitHint: string;
  focusExit: string;
  focusExitWithShortcut: string;
  layoutNotSaved: string;
  layoutNotSavedTitle: string;
  allChangesSaved: string;
  unsavedChanges: string;
  needsAttention: string;
  shortcutsDescription: string;
  shortcutSelectAll: string;
  shortcutClearSelection: string;
  shortcutPrevNextNote: string;
  shortcutAssignFinger: string;
  shortcutClearFingering: string;
  shortcutMarkUnplayable: string;
  shortcutAssignHand: string;
  shortcutToggleGlissando: string;
  shortcutUndo: string;
  shortcutRedo: string;
}

export interface ChordsTranslations {
  timelineLabel: string;
  keyLabel: string;
  major: string;
  minor: string;
  smoothVoicing: string;
  smoothVoicingTitle: string;
  barTooltip: string;
}

export interface ScoreEditorTranslations {
  title: string;
  toolbarLabel: string;
  applyToStudio: string;
  applying: string;
  newBlankScore: string;
  newStudyTitle: string;
  resetToProject: string;
  connectMidi: string;
  midiConnected: string;
  midiStepOn: string;
  midiStepOff: string;
  handRoutingLabel: string;
  routingSplit: string;
  routingActive: string;
  routingTreble: string;
  routingBass: string;
  stepDurationLabel: string;
  dottedNote: string;
  insertRest: string;
  lastMidiEntry: string;
  importWarningsPrefix: string;
  lossyImportBlocked: string;
  draftNotAppliedStatus: string;
  playScore: string;
  stopScore: string;
  scorePreviewPlaying: string;
  scorePreviewStarting: string;
  scorePreviewUnavailable: string;
  editorNotReady: string;
}

export interface TranslationDictionary {
  common: CommonTranslations;
  welcome: WelcomeTranslations;
  header: HeaderTranslations;
  views: ViewsTranslations;
  playback: PlaybackTranslations;
  editor: EditorTranslations;
  settings: SettingsTranslations;
  pianist: PianistTranslations;
  export: ExportTranslations;
  melodies: MelodiesTranslations;
  projects: ProjectsTranslations;
  diagnostics: DiagnosticsTranslations;
  dialogs: DialogsTranslations;
  stageAppearance: StageAppearanceTranslations;
  rail: RailTranslations;
  practice: PracticeTranslations;
  inspector: InspectorTranslations;
  notation: NotationTranslations;
  shell: ShellTranslations;
  chords: ChordsTranslations;
  scoreEditor: ScoreEditorTranslations;
}

export type TranslationKey = {
  [K in keyof TranslationDictionary]: `${K}.${Extract<keyof TranslationDictionary[K], string>}`;
}[keyof TranslationDictionary];

export type TranslationParams = Record<string, string | number>;

export type TranslateFunction = (path: string, params?: TranslationParams) => string;

export interface I18nContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: TranslateFunction;
  dict: TranslationDictionary;
}
