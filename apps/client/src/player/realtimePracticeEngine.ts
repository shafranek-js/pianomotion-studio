import type { FingeringPlan, Note, PerformancePlan } from "@handthesia/contracts";
import {
  CLUSTER_WINDOW_SECONDS,
  resolvePlayableNotes,
  type PlayAlongHandMode,
  type PlayAlongLoopRange,
  type PlayAlongNote,
} from "./playAlongEngine";
import {
  buildPracticeRunSummary,
  computeMeasureHeatmap,
  computeTimingWindowsMs,
  gradeTimingOffsetMs,
  resolveMeasureNumberForTime,
  type GradedNoteEvent,
  type MeasureSpan,
  type PracticeRunSummary,
} from "./practiceScoring";
import type { TempoTimeline } from "../notation/tempoTimeline";

export type RealtimePracticeState = "idle" | "count_in" | "playing" | "paused" | "completed";

export interface RealtimePracticeLoopPassResult {
  clean: boolean;
  gradedInPass: GradedNoteEvent[];
  wrongInPass: number;
}

export interface RealtimePracticeEngineOptions {
  notes: Note[];
  fingeringPlan?: FingeringPlan | null;
  performancePlan?: Pick<PerformancePlan, "events"> | null;
  measures: readonly MeasureSpan[];
  mode: "flow" | "perform";
  handMode?: PlayAlongHandMode;
  autoPlayOtherHand?: boolean;
  speed?: number;
  bpm?: number;
  beatsPerBar?: number;
  tempoTimeline?: TempoTimeline;
  metronomeEnabled?: boolean;
  countInEnabled?: boolean;
  loopRange?: PlayAlongLoopRange | null;
  now?: () => number;
  onTimeChange?: (timeSeconds: number) => void;
  onStateChange?: (state: RealtimePracticeState) => void;
  onCountInBeat?: (beat: number | null) => void;
  onMetronomeBeat?: (accent: boolean, beatIndex: number) => void;
  onPlayNote?: (pitch: number, velocity: number, voiceId?: string) => void;
  onStopNote?: (pitch: number, voiceId?: string) => void;
  onNoteGraded?: (event: GradedNoteEvent) => void;
  onGradesReset?: (
    grades: ReadonlyMap<string, GradedNoteEvent>,
    wrongByMeasure: ReadonlyMap<number, number>,
  ) => void;
  lessonHints?: boolean;
  onWrongNote?: (pitch: number, timeSeconds: number, measureNumber: number, expectedPitch?: number) => void;
  onLoopPassComplete?: (result: RealtimePracticeLoopPassResult) => void;
  onRunComplete?: (summary: PracticeRunSummary) => void;
  onActiveTargetsChange?: (targets: Map<number, { hand: "left" | "right"; finger: number | null }>) => void;
}

const END_OF_PIECE_TAIL_SECONDS = 0.35;

interface WrongInputEvent {
  timeSeconds: number;
  measureNumber: number;
}

const safeRaf = typeof requestAnimationFrame !== "undefined"
  ? requestAnimationFrame
  : (cb: (time: number) => void) => setTimeout(() => cb(Date.now()), 16) as unknown as number;

const safeCaf = typeof cancelAnimationFrame !== "undefined"
  ? cancelAnimationFrame
  : (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>);

function normalizeLoopRange(range?: PlayAlongLoopRange | null): PlayAlongLoopRange | null {
  if (
    range &&
    Number.isFinite(range.startSeconds) &&
    Number.isFinite(range.endSeconds) &&
    range.startSeconds >= 0 &&
    range.endSeconds - range.startSeconds >= 0.1 - 1e-9
  ) {
    return { startSeconds: range.startSeconds, endSeconds: range.endSeconds };
  }
  return null;
}

function mapsEqualTargets(
  a: Map<number, { hand: "left" | "right"; finger: number | null }>,
  b: Map<number, { hand: "left" | "right"; finger: number | null }>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [pitch, valA] of a) {
    const valB = b.get(pitch);
    if (!valB || valB.hand !== valA.hand || valB.finger !== valA.finger) {
      return false;
    }
  }
  return true;
}

export interface RealtimeNoteInputOptions {
  /** Skip playing back the user's own note through speakers (prevents echo/feedback with acoustic mic). */
  readonly silentPlayback?: boolean;
  /** Shift note evaluation backward by microphone pipeline latency in wall-clock milliseconds. */
  readonly latencyCompensationMs?: number;
}

export class RealtimePracticeEngine {
  private readonly options: RealtimePracticeEngineOptions;
  private readonly now: () => number;
  private measures: readonly MeasureSpan[];

  private allPlayableNotes: PlayAlongNote[] = [];
  private targetNotes: PlayAlongNote[] = [];
  private companionNotes: PlayAlongNote[] = [];
  private pieceEndTime = 0;

  private state: RealtimePracticeState = "idle";
  private handMode: PlayAlongHandMode;
  private autoPlayOtherHand: boolean;
  private speed: number;
  private readonly bpm: number;
  private readonly beatsPerBar: number;
  private readonly tempoTimeline?: TempoTimeline;
  private metronomeEnabled: boolean;
  private countInEnabled: boolean;
  private loopRange: PlayAlongLoopRange | null;

  private currentTime = 0;
  private runStartTime = 0;
  private passStartTime = 0;
  private lastTickMs = 0;
  private rafId: number | null = null;

  // Count-in tracking
  private countInTotalBeats = 4;
  private countInBeat: number | null = null;
  private countInProgressBeats = 0;
  private countInStartTimeSeconds = 0;
  private pausedFromCountIn = false;

  // Metronome tracking (global integer beat index since t = 0)
  private lastMetronomeBeatIndex = -1;

  // Grading & error tracking
  private readonly gradedNotes = new Map<string, GradedNoteEvent>();
  private wrongInputEvents: WrongInputEvent[] = [];
  private wrongCount = 0;
  private readonly wrongByMeasure = new Map<number, number>();
  private passGradedEvents: GradedNoteEvent[] = [];
  private passWrongCount = 0;
  private passDirty = false;
  // Separate transport edits from playing errors, which are graded by the lesson.
  private passInterrupted = false;

  public isFullTempoPass(expected: number, requestedSpeed = 1): boolean {
    return !this.passInterrupted && !this.loopRange && this.speed === requestedSpeed &&
      expected > 0 && expected === this.targetNotes.length;
  }

  // Audio voice tracking
  private readonly heldUserPitches = new Set<number>();
  private companionVoiceSequence = 0;
  private readonly triggeredCompanionNoteIds = new Set<string>();
  private readonly activeCompanionVoices = new Map<string, { pitch: number; endSeconds: number }>();

  // Active target highlight tracking
  private lastEmittedTargets = new Map<number, { hand: "left" | "right"; finger: number | null }>();

  constructor(options: RealtimePracticeEngineOptions) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
    this.measures = options.measures;
    this.handMode = options.handMode ?? "both";
    this.autoPlayOtherHand = options.autoPlayOtherHand ?? true;
    this.speed = this.clampSpeed(options.speed ?? 1);
    this.bpm = Number.isFinite(options.bpm) && (options.bpm ?? 0) > 0 ? Math.max(20, options.bpm!) : 120;
    this.beatsPerBar = Number.isFinite(options.beatsPerBar) && (options.beatsPerBar ?? 0) >= 1
      ? Math.max(1, Math.round(options.beatsPerBar!))
      : 4;
    this.tempoTimeline = options.tempoTimeline;
    this.metronomeEnabled = options.metronomeEnabled ?? (options.mode === "flow");
    this.countInEnabled = options.countInEnabled ?? true;
    this.loopRange = normalizeLoopRange(options.loopRange);

    this.rebuildNoteLists();
  }

  private clampSpeed(speed: number): number {
    if (!Number.isFinite(speed) || speed <= 0) return 1;
    return Math.max(0.1, Math.min(4.0, speed));
  }

  private rebuildNoteLists(): void {
    this.allPlayableNotes = resolvePlayableNotes(
      this.options.notes,
      this.options.fingeringPlan,
      this.options.performancePlan,
    ).sort((a, b) => a.startSeconds - b.startSeconds || a.pitch - b.pitch);

    this.rebuildHandPartitions();

    let maxEnd = 0;
    for (const n of this.allPlayableNotes) {
      if (n.endSeconds > maxEnd) maxEnd = n.endSeconds;
    }
    if (maxEnd === 0 && this.measures.length > 0) {
      for (const m of this.measures) {
        if (m.endSeconds > maxEnd) maxEnd = m.endSeconds;
      }
    }
    this.pieceEndTime = maxEnd;
  }

  private bpmAt(timeSeconds: number): number {
    const timelineBpm = this.tempoTimeline?.bpmAtSeconds(timeSeconds);
    return Number.isFinite(timelineBpm) && (timelineBpm ?? 0) > 0
      ? timelineBpm!
      : this.bpm;
  }

  private beatPositionAt(timeSeconds: number): number {
    return this.tempoTimeline
      ? this.tempoTimeline.secondsToQuarters(timeSeconds)
      : (timeSeconds * this.bpm) / 60;
  }

  private beatIndexAt(timeSeconds: number, epsilon = 1e-6): number {
    return Math.floor(this.beatPositionAt(timeSeconds) + epsilon);
  }

  private beatIndexBefore(timeSeconds: number): number {
    return Math.floor(this.beatPositionAt(timeSeconds) - 1e-6);
  }

  private beatTimeAt(beatIndex: number): number {
    return this.tempoTimeline
      ? this.tempoTimeline.quartersToSeconds(beatIndex)
      : (beatIndex * 60) / this.bpm;
  }

  private measureAt(timeSeconds: number): MeasureSpan | null {
    return this.measures.find(
      (measure) =>
        timeSeconds >= measure.startSeconds - 1e-9 &&
        timeSeconds < measure.endSeconds - 1e-9,
    ) ?? null;
  }

  private metronomeBeat(beatIndex: number, beatTimeSeconds: number): { accent: boolean; beatInBar: number } {
    const measure = this.measureAt(beatTimeSeconds);
    if (!measure) {
      const beatInBar = ((beatIndex % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
      return { accent: beatInBar === 0, beatInBar };
    }

    const measureStartBeat = Math.ceil(this.beatPositionAt(measure.startSeconds) - 1e-6);
    const beatInMeasure = Math.max(0, beatIndex - measureStartBeat);
    return {
      accent: beatInMeasure === 0,
      beatInBar: beatInMeasure % this.beatsPerBar,
    };
  }

  private inputTimeAt(nowMs: number): { timeSeconds: number; allowWrongNote: boolean } | null {
    if (this.state === "playing") {
      const elapsedMs = Math.max(0, nowMs - this.lastTickMs);
      return {
        timeSeconds: this.currentTime + (elapsedMs / 1000) * this.speed,
        allowWrongNote: true,
      };
    }

    if (this.state !== "count_in") return null;

    const countInBpm = this.bpmAt(this.countInStartTimeSeconds);
    const beatDurationMs = (60000 / countInBpm) / this.speed;
    const elapsedMs = Math.max(0, nowMs - this.lastTickMs);
    const progressBeats = this.countInProgressBeats + elapsedMs / beatDurationMs;
    if (progressBeats + 1e-9 < this.countInTotalBeats - 1) return null;

    return {
      timeSeconds: this.countInStartTimeSeconds +
        ((progressBeats - this.countInTotalBeats) * 60) / countInBpm,
      allowWrongNote: progressBeats + 1e-9 >= this.countInTotalBeats,
    };
  }

  private rebuildHandPartitions(): void {
    if (this.handMode === "both") {
      this.targetNotes = this.allPlayableNotes;
      this.companionNotes = [];
    } else if (this.handMode === "right") {
      this.targetNotes = this.allPlayableNotes.filter((n) => n.hand === "right");
      this.companionNotes = this.allPlayableNotes.filter((n) => n.hand === "left");
    } else {
      this.targetNotes = this.allPlayableNotes.filter((n) => n.hand === "left");
      this.companionNotes = this.allPlayableNotes.filter((n) => n.hand === "right");
    }
  }

  public start(fromTimeSeconds?: number): void {
    this.cancelRaf();
    this.stopCompanionVoices();
    this.gradedNotes.clear();
    this.wrongInputEvents = [];
    this.wrongCount = 0;
    this.wrongByMeasure.clear();
    this.passGradedEvents = [];
    this.passWrongCount = 0;
    this.passDirty = false;
    this.triggeredCompanionNoteIds.clear();

    const startTime = fromTimeSeconds !== undefined && Number.isFinite(fromTimeSeconds)
      ? Math.max(0, fromTimeSeconds)
      : this.loopRange
        ? this.loopRange.startSeconds
        : 0;

    this.currentTime = startTime;
    this.runStartTime = startTime;
    this.passInterrupted = startTime > (this.targetNotes[0]?.startSeconds ?? 0) + 1e-6;
    this.passStartTime = this.loopRange ? this.loopRange.startSeconds : startTime;
    this.passDirty = !!this.loopRange && Math.abs(startTime - this.loopRange.startSeconds) > 1e-6;
    this.lastTickMs = this.now();

    this.options.onTimeChange?.(this.currentTime);
    this.emitActiveTargetsIfChanged();

    if (this.countInEnabled) {
      this.countInTotalBeats = this.beatsPerBar;
      this.countInBeat = 1;
      this.countInProgressBeats = 0;
      this.countInStartTimeSeconds = startTime;
      this.pausedFromCountIn = false;
      this.setState("count_in");
      this.options.onCountInBeat?.(1);
      // Count-in clicks are audible even when the ongoing metronome is off (e.g. Perform mode).
      this.options.onMetronomeBeat?.(true, 0);
      this.scheduleRaf();
    } else {
      this.countInBeat = null;
      this.enterPlayingFrom(startTime);
      this.scheduleRaf();
    }
  }

  private enterPlayingFrom(startTime: number): void {
    this.currentTime = startTime;
    this.lastMetronomeBeatIndex = this.beatIndexBefore(startTime);
    this.setState("playing");
    this.sweepMetronomeBeats(this.currentTime);
    this.advanceCompanionAudio(startTime, this.currentTime);
    this.emitActiveTargetsIfChanged();
  }

  public pause(): void {
    if (this.state !== "playing" && this.state !== "count_in") return;
    this.tick(this.now());
    if (this.state !== "playing" && this.state !== "count_in") return;
    // Pausing breaks the continuous pass required for Learn assessment. A fresh
    // start resets this flag and can be assessed normally.
    this.passInterrupted = true;
    const wasCountIn = this.state === "count_in";
    this.cancelRaf();
    this.stopCompanionVoices();
    if (this.countInBeat !== null) {
      this.countInBeat = null;
      this.options.onCountInBeat?.(null);
    }
    this.pausedFromCountIn = wasCountIn;
    this.setState("paused");
  }

  public resume(): void {
    if (this.state !== "paused") return;
    this.lastTickMs = this.now();
    const resumeBeforeFirstBeat = this.pausedFromCountIn;
    this.pausedFromCountIn = false;
    this.lastMetronomeBeatIndex = resumeBeforeFirstBeat
      ? this.beatIndexBefore(this.currentTime)
      : this.beatIndexAt(this.currentTime);
    this.setState("playing");
    if (resumeBeforeFirstBeat) {
      this.sweepMetronomeBeats(this.currentTime);
    }
    this.scheduleRaf();
  }

  public stop(): void {
    this.cancelRaf();
    this.stopCompanionVoices();
    this.stopUserVoices();
    this.heldUserPitches.clear();
    this.pausedFromCountIn = false;
    if (this.countInBeat !== null) {
      this.countInBeat = null;
      this.options.onCountInBeat?.(null);
    }
    this.setState("idle");
    this.clearActiveTargets();
  }

  public seek(timeSeconds: number): void {
    this.passInterrupted = true;
    this.seekInternal(timeSeconds, true);
  }

  private seekInternal(timeSeconds: number, notifyGradesReset: boolean): boolean {
    const safeTime = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
    if (this.loopRange && (this.state === "playing" || this.state === "paused")) {
      const restartsFullPass = Math.abs(safeTime - this.loopRange.startSeconds) <= 1e-6;
      this.passDirty = !restartsFullPass;
      if (restartsFullPass) {
        this.passGradedEvents = [];
        this.passWrongCount = 0;
      }
    }
    this.stopCompanionVoices();
    this.triggeredCompanionNoteIds.clear();

    // Mark earlier companion notes as already passed so seeking doesn't replay past notes
    for (const n of this.companionNotes) {
      if (n.startSeconds < safeTime - 1e-6) {
        this.triggeredCompanionNoteIds.add(n.noteId);
      }
    }

    // Clear grading for notes at or after the seek point so user can replay them
    let gradesRemoved = false;
    for (const [noteId, graded] of Array.from(this.gradedNotes.entries())) {
      if (graded.expectedTimeSeconds >= safeTime - 1e-6) {
        this.gradedNotes.delete(noteId);
        gradesRemoved = true;
      }
    }
    this.passGradedEvents = this.passGradedEvents.filter((e) => e.expectedTimeSeconds < safeTime - 1e-6);
    const wrongRemoved = this.removeWrongInputs((event) => event.timeSeconds >= safeTime - 1e-6);
    if (this.loopRange && (this.state === "playing" || this.state === "paused")) {
      this.passWrongCount = Math.max(0, this.passWrongCount - wrongRemoved);
    }

    this.currentTime = safeTime;
    this.passStartTime = safeTime;
    if (this.state === "idle" || safeTime < this.runStartTime) {
      this.runStartTime = safeTime;
    }
    if (this.state === "completed") {
      this.setState("idle");
    }
    this.lastMetronomeBeatIndex = this.beatIndexBefore(safeTime);
    this.lastTickMs = this.now();

    if (notifyGradesReset && (gradesRemoved || wrongRemoved > 0)) {
      this.emitGradesReset();
    }
    this.options.onTimeChange?.(this.currentTime);
    this.emitActiveTargetsIfChanged();
    return gradesRemoved || wrongRemoved > 0;
  }

  public setSpeed(speed: number): void {
    if (this.state === "playing" || this.state === "count_in") {
      this.tick(this.now());
    }
    if (this.speed !== this.clampSpeed(speed)) this.passInterrupted = true;
    this.speed = this.clampSpeed(speed);
  }

  public getSpeed(): number {
    return this.speed;
  }

  public setLoopRange(range: PlayAlongLoopRange | null): void {
    const nextLoop = normalizeLoopRange(range);
    const loopChanged =
      this.loopRange?.startSeconds !== nextLoop?.startSeconds ||
      this.loopRange?.endSeconds !== nextLoop?.endSeconds;
    if (loopChanged) this.passInterrupted = true;
    this.loopRange = nextLoop;
    let resultsPruned = false;
    if (loopChanged && this.loopRange && (this.state === "playing" || this.state === "paused")) {
      this.passGradedEvents = [];
      this.passWrongCount = 0;
      this.passDirty = Math.abs(this.currentTime - this.loopRange.startSeconds) > 1e-6;
      for (const note of this.targetNotes) {
        if (
          note.startSeconds >= this.loopRange.startSeconds &&
          note.startSeconds < this.loopRange.endSeconds
        ) {
          resultsPruned = this.gradedNotes.delete(note.noteId) || resultsPruned;
        }
      }
      resultsPruned = this.removeWrongInputs((event) =>
        event.timeSeconds >= this.loopRange!.startSeconds - 1e-6 &&
        event.timeSeconds < this.loopRange!.endSeconds - 1e-6,
      ) > 0 || resultsPruned;
    }
    if (
      this.loopRange &&
      (this.state === "playing" || this.state === "paused") &&
      (this.currentTime < this.loopRange.startSeconds || this.currentTime >= this.loopRange.endSeconds)
    ) {
      this.passGradedEvents = [];
      this.passWrongCount = 0;
      this.passDirty = false;
      resultsPruned = this.seekInternal(this.loopRange.startSeconds, false) || resultsPruned;
    }
    if (resultsPruned) {
      this.emitGradesReset();
    }
  }

  public getLoopRange(): PlayAlongLoopRange | null {
    return this.loopRange ? { ...this.loopRange } : null;
  }

  public setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    if (enabled && this.state === "playing") {
      this.lastMetronomeBeatIndex = this.beatIndexAt(this.currentTime);
    }
  }

  public setCountInEnabled(enabled: boolean): void {
    this.countInEnabled = enabled;
  }

  public setMeasures(measures: readonly MeasureSpan[]): void {
    this.measures = measures;
    if (this.allPlayableNotes.length === 0) {
      let maxEnd = 0;
      for (const m of this.measures) {
        if (m.endSeconds > maxEnd) maxEnd = m.endSeconds;
      }
      this.pieceEndTime = maxEnd;
    }
  }

  public setAutoPlayOtherHand(enabled: boolean): void {
    if (this.autoPlayOtherHand && !enabled) {
      this.stopCompanionVoices();
    }
    this.autoPlayOtherHand = enabled;
  }

  public setHandMode(mode: PlayAlongHandMode): void {
    if (this.handMode === mode) return;
    this.stopCompanionVoices();
    this.triggeredCompanionNoteIds.clear();
    this.passInterrupted = true;
    this.handMode = mode;
    this.rebuildHandPartitions();
    for (const n of this.companionNotes) {
      if (n.startSeconds < this.currentTime - 1e-6) {
        this.triggeredCompanionNoteIds.add(n.noteId);
      }
    }
    this.emitActiveTargetsIfChanged();
  }

  public getHandMode(): PlayAlongHandMode {
    return this.handMode;
  }

  public getGradedNotes(): ReadonlyMap<string, GradedNoteEvent> {
    return this.gradedNotes;
  }

  public getCurrentTime(): number {
    return this.currentTime;
  }

  public getState(): RealtimePracticeState {
    return this.state;
  }

  public getWrongCount(): number {
    return this.wrongCount;
  }

  public tick(nowMs?: number): void {
    if (this.state !== "count_in" && this.state !== "playing") return;

    const currentNow = nowMs ?? this.now();
    const deltaMs = Math.max(0, currentNow - this.lastTickMs);
    this.lastTickMs = currentNow;

    if (this.state === "count_in") {
      this.tickCountIn(deltaMs);
      return;
    }

    this.tickPlaying(deltaMs);
  }

  private tickCountIn(deltaMs: number): void {
    if (deltaMs <= 0) return;

    const beatDurationMs = (60000 / this.bpmAt(this.countInStartTimeSeconds)) / this.speed;
    this.countInProgressBeats += deltaMs / beatDurationMs;

    const currentBeat = this.countInBeat ?? 1;
    let beatCursor = currentBeat;
    while (this.countInProgressBeats + 1e-9 >= beatCursor && beatCursor < this.countInTotalBeats) {
      beatCursor += 1;
      this.countInBeat = beatCursor;
      this.options.onCountInBeat?.(beatCursor);
      this.options.onMetronomeBeat?.(beatCursor === 1, beatCursor - 1);
    }

    if (this.countInProgressBeats + 1e-9 >= this.countInTotalBeats) {
      const overflowBeats = Math.max(0, this.countInProgressBeats - this.countInTotalBeats);
      const overflowMs = overflowBeats * beatDurationMs;
      this.countInBeat = null;
      this.options.onCountInBeat?.(null);
      this.enterPlayingFrom(this.countInStartTimeSeconds);
      if (overflowMs > 1e-6 && this.state === "playing") {
        this.tickPlaying(overflowMs);
      }
    }
  }

  private tickPlaying(deltaMs: number): void {
    const prevTime = this.currentTime;
    const nextTime = prevTime + (deltaMs / 1000) * this.speed;

    // Loop wrap check
    if (this.loopRange && nextTime >= this.loopRange.endSeconds) {
      const loopStart = this.loopRange.startSeconds;
      const loopEnd = this.loopRange.endSeconds;

      // Sweep any remaining metronome beats strictly before loopEnd
      this.sweepMetronomeBeats(loopEnd - 1e-6);
      this.stopCompanionVoices();

      // Finalize remaining ungraded target notes inside [loopStart, loopEnd) as missed
      for (const note of this.targetNotes) {
        if (note.startSeconds < loopStart || note.startSeconds >= loopEnd) continue;
        if (this.gradedNotes.has(note.noteId)) continue;
        this.recordMissedNote(note);
      }

      const gradedInPass = [...this.passGradedEvents];
      const wrongInPass = this.passWrongCount;
      const expectedInPass = this.targetNotes.filter(
        (note) => note.startSeconds >= loopStart && note.startSeconds < loopEnd,
      ).length;
      const clean =
        expectedInPass > 0 &&
        gradedInPass.length === expectedInPass &&
        !this.passDirty &&
        wrongInPass === 0 &&
        gradedInPass.every(
          (event) => event.grade === "exact" || event.grade === "early" || event.grade === "late",
        );

      this.options.onLoopPassComplete?.({
        clean,
        gradedInPass,
        wrongInPass,
      });

      // Callback may have stopped, paused, or cleared the loop
      if (this.state !== "playing") return;

      const activeLoop = this.loopRange;
      if (!activeLoop) {
        this.currentTime = nextTime;
        this.options.onTimeChange?.(this.currentTime);
        this.emitActiveTargetsIfChanged();
        return;
      }

      // Reset loop-window target grading for the new pass
      let resultsPruned = false;
      for (const note of this.targetNotes) {
        if (note.startSeconds >= activeLoop.startSeconds && note.startSeconds < activeLoop.endSeconds) {
          resultsPruned = this.gradedNotes.delete(note.noteId) || resultsPruned;
        }
      }
      resultsPruned = this.removeWrongInputs((event) =>
        event.timeSeconds >= activeLoop.startSeconds - 1e-6 &&
        event.timeSeconds < activeLoop.endSeconds - 1e-6,
      ) > 0 || resultsPruned;
      this.passGradedEvents = [];
      this.passWrongCount = 0;
      this.passDirty = false;
      this.triggeredCompanionNoteIds.clear();

      const loopDuration = activeLoop.endSeconds - activeLoop.startSeconds;
      const overflow = Math.max(0, nextTime - loopEnd);
      this.currentTime = activeLoop.startSeconds + (loopDuration > 0 ? overflow % loopDuration : 0);
      this.passInterrupted = false;
      this.passStartTime = activeLoop.startSeconds;

      this.lastMetronomeBeatIndex = this.beatIndexBefore(activeLoop.startSeconds);
      this.sweepMetronomeBeats(this.currentTime);
      this.advanceCompanionAudio(activeLoop.startSeconds, this.currentTime);
      this.options.onTimeChange?.(this.currentTime);
      this.emitActiveTargetsIfChanged();
      if (resultsPruned) {
        this.emitGradesReset();
      }
      return;
    }

    this.currentTime = nextTime;
    if (nextTime !== prevTime) {
      this.options.onTimeChange?.(this.currentTime);
    }

    this.sweepMetronomeBeats(this.currentTime);
    this.advanceCompanionAudio(prevTime, this.currentTime);
    this.sweepMissedNotes();
    this.emitActiveTargetsIfChanged();

    // End of piece (only when not looping)
    if (!this.loopRange && this.currentTime >= this.pieceEndTime + END_OF_PIECE_TAIL_SECONDS) {
      this.completeRun();
    }
  }

  private completeRun(): void {
    this.cancelRaf();
    this.stopCompanionVoices();

    for (const note of this.targetNotes) {
      if (note.startSeconds < this.runStartTime - 1e-6) continue;
      if (this.gradedNotes.has(note.noteId)) continue;
      this.recordMissedNote(note);
    }

    const allGraded = Array.from(this.gradedNotes.values());
    const measureStats = computeMeasureHeatmap(this.measures, allGraded, this.wrongByMeasure);
    const summary = buildPracticeRunSummary(
      this.options.mode,
      allGraded,
      this.wrongCount,
      measureStats,
    );

    this.clearActiveTargets();
    this.setState("completed");
    this.options.onRunComplete?.(summary);
  }

  public noteOn(pitch: number, velocity = 80, options?: RealtimeNoteInputOptions): void {
    if (this.heldUserPitches.has(pitch)) return;
    // Apply any clock movement before assigning this attack to a loop pass.
    // The animation tick may not have run yet when a key event arrives at B.
    if (this.state === "playing") {
      this.tick(this.now());
    }
    const input = this.inputTimeAt(this.now());
    this.heldUserPitches.add(pitch);
    if (!options?.silentPlayback) {
      this.options.onPlayNote?.(pitch, velocity, this.userVoiceId(pitch));
    }

    if (!input) return;
    const latencyCompMs =
      options?.latencyCompensationMs !== undefined &&
      Number.isFinite(options.latencyCompensationMs) &&
      options.latencyCompensationMs > 0
        ? options.latencyCompensationMs
        : 0;
    const evalTime = input.timeSeconds - (latencyCompMs / 1000) * this.speed;
    const { allowWrongNote } = input;

    const { exactWindowMs, toleranceWindowMs } = computeTimingWindowsMs(
      this.bpmAt(evalTime),
      this.speed,
    );

    let bestNote: PlayAlongNote | null = null;
    let bestOffsetMs = 0;
    let bestAbsOffsetMs = Infinity;

    for (const note of this.targetNotes) {
      if (note.pitch !== pitch) continue;
      if (this.gradedNotes.has(note.noteId)) continue;
      if (
        this.loopRange &&
        (note.startSeconds < this.loopRange.startSeconds || note.startSeconds >= this.loopRange.endSeconds)
      ) {
        continue;
      }

      const offsetMs = ((evalTime - note.startSeconds) * 1000) / this.speed;
      const absOffsetMs = Math.abs(offsetMs);
      if (absOffsetMs > toleranceWindowMs) continue;

      if (
        absOffsetMs < bestAbsOffsetMs ||
        (absOffsetMs === bestAbsOffsetMs && bestNote && note.startSeconds < bestNote.startSeconds)
      ) {
        bestAbsOffsetMs = absOffsetMs;
        bestOffsetMs = offsetMs;
        bestNote = note;
      }
    }

    if (bestNote) {
      const grade = gradeTimingOffsetMs(bestOffsetMs, exactWindowMs, toleranceWindowMs);
      if (grade) {
        const roundedOffset = Math.round(bestOffsetMs);
        const event: GradedNoteEvent = {
          noteId: bestNote.noteId,
          pitch: bestNote.pitch,
          hand: bestNote.hand,
          expectedTimeSeconds: bestNote.startSeconds,
          actualTimeSeconds: evalTime,
          offsetMs: roundedOffset === 0 ? 0 : roundedOffset,
          grade,
          measureNumber: resolveMeasureNumberForTime(this.measures, bestNote.startSeconds),
        };
        this.gradedNotes.set(bestNote.noteId, event);
        this.passGradedEvents.push(event);
        this.options.onNoteGraded?.(event);
        this.emitActiveTargetsIfChanged();
        return;
      }
    }

    if (!allowWrongNote) return;

    if (this.isPitchSustained(pitch, evalTime)) {
      return;
    }

    const measureNumber = resolveMeasureNumberForTime(this.measures, evalTime);
    this.wrongCount += 1;
    this.passWrongCount += 1;
    this.passDirty = true;
    this.wrongInputEvents.push({ timeSeconds: evalTime, measureNumber });
    this.wrongByMeasure.set(measureNumber, (this.wrongByMeasure.get(measureNumber) ?? 0) + 1);
    const nearest = this.options.lessonHints
      ? this.targetNotes.reduce<PlayAlongNote | undefined>((best, n) =>
          !this.gradedNotes.has(n.noteId) && (!best ||
            Math.abs(n.startSeconds - evalTime) < Math.abs(best.startSeconds - evalTime)) ? n : best,
        undefined)
      : undefined;
    this.options.onWrongNote?.(pitch, evalTime, measureNumber, nearest?.pitch);
  }

  public noteOff(pitch: number): void {
    this.heldUserPitches.delete(pitch);
    this.options.onStopNote?.(pitch, this.userVoiceId(pitch));
  }

  private recordMissedNote(note: PlayAlongNote): void {
    const event: GradedNoteEvent = {
      noteId: note.noteId,
      pitch: note.pitch,
      hand: note.hand,
      expectedTimeSeconds: note.startSeconds,
      actualTimeSeconds: null,
      offsetMs: null,
      grade: "missed",
      measureNumber: resolveMeasureNumberForTime(this.measures, note.startSeconds),
    };
    this.gradedNotes.set(note.noteId, event);
    this.passGradedEvents.push(event);
    this.passDirty = true;
    this.options.onNoteGraded?.(event);
  }

  private removeWrongInputs(shouldRemove: (event: WrongInputEvent) => boolean): number {
    const retainedEvents = this.wrongInputEvents.filter((event) => !shouldRemove(event));
    const removedCount = this.wrongInputEvents.length - retainedEvents.length;
    if (removedCount === 0) return 0;

    this.wrongInputEvents = retainedEvents;
    this.wrongCount = retainedEvents.length;
    this.wrongByMeasure.clear();
    for (const event of retainedEvents) {
      this.wrongByMeasure.set(
        event.measureNumber,
        (this.wrongByMeasure.get(event.measureNumber) ?? 0) + 1,
      );
    }
    return removedCount;
  }

  private emitGradesReset(): void {
    this.options.onGradesReset?.(new Map(this.gradedNotes), new Map(this.wrongByMeasure));
  }

  private sweepMissedNotes(): void {
    for (const note of this.targetNotes) {
      if (this.gradedNotes.has(note.noteId)) continue;
      if (this.loopRange) {
        if (note.startSeconds < this.loopRange.startSeconds || note.startSeconds >= this.loopRange.endSeconds) {
          continue;
        }
      } else if (note.startSeconds < this.runStartTime - 1e-6) {
        continue;
      }

      const { toleranceWindowMs } = computeTimingWindowsMs(
        this.bpmAt(note.startSeconds),
        this.speed,
      );
      const offsetMs = ((this.currentTime - note.startSeconds) * 1000) / this.speed;
      if (offsetMs > toleranceWindowMs) {
        this.recordMissedNote(note);
      }
    }
  }

  private sweepMetronomeBeats(upToTimeSeconds: number): void {
    if (!this.metronomeEnabled) return;
    const currentBeatIndex = this.beatIndexAt(upToTimeSeconds);
    if (currentBeatIndex > this.lastMetronomeBeatIndex) {
      for (let b = this.lastMetronomeBeatIndex + 1; b <= currentBeatIndex; b += 1) {
        const beat = this.metronomeBeat(b, this.beatTimeAt(b));
        this.options.onMetronomeBeat?.(beat.accent, beat.beatInBar);
      }
      this.lastMetronomeBeatIndex = currentBeatIndex;
    }
  }

  private advanceCompanionAudio(prevTime: number, currentTime: number): void {
    // Release any active companion voices whose endSeconds has been reached
    for (const [voiceId, voice] of Array.from(this.activeCompanionVoices.entries())) {
      if (voice.endSeconds <= currentTime) {
        this.activeCompanionVoices.delete(voiceId);
        this.options.onStopNote?.(voice.pitch, voiceId);
      }
    }

    if (!this.autoPlayOtherHand || this.handMode === "both") return;

    for (const note of this.companionNotes) {
      if (this.triggeredCompanionNoteIds.has(note.noteId)) continue;
      if (this.loopRange) {
        if (note.startSeconds < this.loopRange.startSeconds || note.startSeconds >= this.loopRange.endSeconds) {
          continue;
        }
      } else if (note.startSeconds < this.passStartTime - 1e-6) {
        continue;
      }

      if (note.startSeconds <= currentTime) {
        this.triggeredCompanionNoteIds.add(note.noteId);
        const voiceId = `realtime-companion-${++this.companionVoiceSequence}`;
        if (note.endSeconds > currentTime) {
          this.activeCompanionVoices.set(voiceId, { pitch: note.pitch, endSeconds: note.endSeconds });
          this.options.onPlayNote?.(note.pitch, 75, voiceId);
        } else if (note.startSeconds >= prevTime - 1e-6) {
          this.options.onPlayNote?.(note.pitch, 75, voiceId);
          this.options.onStopNote?.(note.pitch, voiceId);
        }
      }
    }
  }

  private isPitchSustained(pitch: number, timeSeconds: number): boolean {
    return this.allPlayableNotes.some((n) => {
      if (this.handMode === "right" && n.hand !== "right") return false;
      if (this.handMode === "left" && n.hand !== "left") return false;
      if (n.pitch !== pitch) return false;
      return n.startSeconds < timeSeconds - CLUSTER_WINDOW_SECONDS && n.endSeconds > timeSeconds + 0.05;
    });
  }

  private emitActiveTargetsIfChanged(): void {
    if (!this.options.onActiveTargetsChange) return;

    const { toleranceWindowMs } = computeTimingWindowsMs(
      this.bpmAt(this.currentTime),
      this.speed,
    );
    const nextTargets = new Map<number, { hand: "left" | "right"; finger: number | null }>();

    for (const note of this.targetNotes) {
      if (
        this.loopRange &&
        (note.startSeconds < this.loopRange.startSeconds || note.startSeconds >= this.loopRange.endSeconds)
      ) {
        continue;
      }

      const isSounding = note.startSeconds <= this.currentTime + 0.05 && note.endSeconds > this.currentTime;
      const offsetMs = ((this.currentTime - note.startSeconds) * 1000) / this.speed;
      const isWithinGradingWindow = !this.gradedNotes.has(note.noteId) && Math.abs(offsetMs) <= toleranceWindowMs;

      if (isSounding || isWithinGradingWindow) {
        if (!nextTargets.has(note.pitch)) {
          nextTargets.set(note.pitch, { hand: note.hand, finger: note.finger });
        }
      }
    }

    if (!mapsEqualTargets(this.lastEmittedTargets, nextTargets)) {
      this.lastEmittedTargets = nextTargets;
      this.options.onActiveTargetsChange(new Map(nextTargets));
    }
  }

  private clearActiveTargets(): void {
    if (this.lastEmittedTargets.size === 0) return;
    this.lastEmittedTargets = new Map();
    this.options.onActiveTargetsChange?.(new Map());
  }

  private userVoiceId(pitch: number): string {
    return `realtime-user-${pitch}`;
  }

  private stopUserVoices(): void {
    for (const pitch of this.heldUserPitches) {
      this.options.onStopNote?.(pitch, this.userVoiceId(pitch));
    }
  }

  private stopCompanionVoices(): void {
    const active = Array.from(this.activeCompanionVoices.entries());
    this.activeCompanionVoices.clear();
    for (const [voiceId, voice] of active) {
      this.options.onStopNote?.(voice.pitch, voiceId);
    }
  }

  private scheduleRaf(): void {
    if (this.rafId !== null) return;
    this.rafId = safeRaf(() => {
      this.rafId = null;
      if (this.state !== "playing" && this.state !== "count_in") return;
      this.tick(this.now());
      if (this.state === "playing" || this.state === "count_in") {
        this.scheduleRaf();
      }
    });
  }

  private cancelRaf(): void {
    if (this.rafId !== null) {
      safeCaf(this.rafId);
      this.rafId = null;
    }
  }

  private setState(next: RealtimePracticeState): void {
    if (this.state === next) return;
    this.state = next;
    this.options.onStateChange?.(next);
  }

  public dispose(): void {
    this.cancelRaf();
    this.stopCompanionVoices();
    this.stopUserVoices();
    this.heldUserPitches.clear();
    this.triggeredCompanionNoteIds.clear();
    this.lastEmittedTargets = new Map();
  }
}
