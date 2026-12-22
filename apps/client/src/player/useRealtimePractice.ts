import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  advanceTempoRamp,
  buildWeakMeasureQueue,
  buildPracticeRunSummary,
  computeMeasureHeatmap,
  createInitialTempoRampState,
  DEFAULT_TEMPO_RAMP_CONFIG,
  type GradedNoteEvent,
  type PracticeRunSummary,
  type TempoRampState,
} from "./practiceScoring";
import { RealtimePracticeEngine, type RealtimePracticeEngineOptions, type RealtimePracticeState } from "./realtimePracticeEngine";

const ACTIVE_TEMPO_RAMP_CONFIG = { ...DEFAULT_TEMPO_RAMP_CONFIG, enabled: true };

type RuntimeCallbacks = Pick<RealtimePracticeEngineOptions,
  "onTimeChange" | "onPlayNote" | "onStopNote" | "onActiveTargetsChange" | "onMetronomeBeat" | "onWrongNote" | "onNoteGraded"> & {
    onLessonPassComplete?: (summary: PracticeRunSummary) => void;
  };

interface RealtimePracticeSettings {
  projectId?: string;
  enabled: boolean;
  mode: "wait" | "flow" | "perform";
  notes: RealtimePracticeEngineOptions["notes"] | undefined;
  fingeringPlan: RealtimePracticeEngineOptions["fingeringPlan"];
  performancePlan: RealtimePracticeEngineOptions["performancePlan"];
  measures: RealtimePracticeEngineOptions["measures"];
  handMode: RealtimePracticeEngineOptions["handMode"];
  autoPlayOtherHand: boolean;
  bpm: number;
  tempoTimeline: RealtimePracticeEngineOptions["tempoTimeline"];
  loopRange: RealtimePracticeEngineOptions["loopRange"];
  callbacks: RuntimeCallbacks;
}

export function useRealtimePractice(
  engineRef: RefObject<RealtimePracticeEngine | null>,
  { projectId, enabled, mode, notes, fingeringPlan, performancePlan, measures, handMode,
    autoPlayOtherHand, bpm, tempoTimeline, loopRange, callbacks }: RealtimePracticeSettings,
) {
  const [trackedProjectId, setTrackedProjectId] = useState(projectId);
  const [state, setState] = useState<RealtimePracticeState>("idle");
  const [speed, setSpeed] = useState(1);
  const [metronome, setMetronome] = useState(true);
  const [countIn, setCountIn] = useState(true);
  const [beat, setBeat] = useState<number | null>(null);
  const [rampEnabled, setRampEnabled] = useState(false);
  const [rampState, setRampState] = useState<TempoRampState | null>(null);
  const [grades, setGrades] = useState<ReadonlyMap<string, GradedNoteEvent>>(() => new Map());
  const [wrongByMeasure, setWrongByMeasure] = useState<ReadonlyMap<number, number>>(() => new Map());
  const [summary, setSummary] = useState<PracticeRunSummary | null>(null);
  const callbackRef = useRef(callbacks);
  const rampRef = useRef<TempoRampState | null>(null);
  const configRef = useRef({ speed, countIn, metronome, handMode, autoPlayOtherHand, loopRange, rampEnabled, measures });

  if (trackedProjectId !== projectId) {
    setTrackedProjectId(projectId);
    setState("idle");
    setBeat(null);
    setRampState(null);
    setGrades(new Map());
    setWrongByMeasure(new Map());
    setSummary(null);
  }
  if (!loopRange && rampState !== null) {
    setRampState(null);
  }

  useEffect(() => {
    rampRef.current = null;
  }, [projectId]);

  useLayoutEffect(() => {
    callbackRef.current = callbacks;
    configRef.current = { speed, countIn, metronome, handMode, autoPlayOtherHand, loopRange, rampEnabled, measures };
  }, [callbacks, speed, countIn, metronome, handMode, autoPlayOtherHand, loopRange, rampEnabled, measures]);

  const clearResults = useCallback(() => {
    setGrades(new Map());
    setWrongByMeasure(new Map());
    setSummary(null);
    rampRef.current = null;
    setRampState(null);
  }, []);

  useEffect(() => {
    if (!enabled || mode === "wait" || !notes?.length) return;
    const config = configRef.current;
    const engine = new RealtimePracticeEngine({
      notes, fingeringPlan, performancePlan, measures: config.measures, mode, bpm, tempoTimeline,
      speed: config.speed,
      countInEnabled: config.countIn,
      metronomeEnabled: config.metronome,
      handMode: config.handMode,
      autoPlayOtherHand: config.autoPlayOtherHand,
      loopRange: config.loopRange,
      onTimeChange: (time) => callbackRef.current.onTimeChange?.(time),
      onStateChange: setState,
      onCountInBeat: (value) => setBeat(value === null ? null : 5 - value),
      onPlayNote: (...args) => callbackRef.current.onPlayNote?.(...args),
      onStopNote: (...args) => callbackRef.current.onStopNote?.(...args),
      onActiveTargetsChange: (targets) => callbackRef.current.onActiveTargetsChange?.(targets),
      onMetronomeBeat: (...args) => callbackRef.current.onMetronomeBeat?.(...args),
      lessonHints: !!callbackRef.current.onLessonPassComplete,
      onNoteGraded: (grade) => {
        callbackRef.current.onNoteGraded?.(grade);
        setGrades((old) => new Map(old).set(grade.noteId, grade));
      },
      onGradesReset: (nextGrades, nextWrongByMeasure) => {
        setGrades(nextGrades);
        setWrongByMeasure(nextWrongByMeasure);
      },
      onWrongNote: (pitch, time, measure, expected) => {
        setWrongByMeasure((old) => new Map(old).set(measure, (old.get(measure) ?? 0) + 1));
        callbackRef.current.onWrongNote?.(pitch, time, measure, expected);
      },
      onLoopPassComplete: (result) => {
        callbackRef.current.onLessonPassComplete?.(
          buildPracticeRunSummary(mode, result.gradedInPass, result.wrongInPass, []),
        );
        if (rampRef.current) {
          const { nextState, speedChanged } = advanceTempoRamp(
            rampRef.current, ACTIVE_TEMPO_RAMP_CONFIG, result.clean,
          );
          rampRef.current = nextState;
          setRampState(nextState);
          if (speedChanged) {
            setSpeed(nextState.currentSpeed);
          }
        }
      },
      onRunComplete: (runSummary) => {
        setSummary(runSummary);
        callbackRef.current.onLessonPassComplete?.(runSummary);
      },
    });
    engineRef.current = engine;
    return () => {
      engine.stop();
      engine.dispose();
      engineRef.current = null;
    };
  }, [enabled, mode, notes, fingeringPlan, performancePlan, bpm, tempoTimeline, engineRef]);

  useEffect(() => { engineRef.current?.setMeasures(measures); }, [engineRef, measures]);

  useEffect(() => {
    engineRef.current?.setHandMode(handMode ?? "both");
    engineRef.current?.setAutoPlayOtherHand(autoPlayOtherHand);
  }, [engineRef, handMode, autoPlayOtherHand]);
  useEffect(() => {
    engineRef.current?.setLoopRange(loopRange ?? null);
    if (!loopRange) rampRef.current = null;
  }, [engineRef, loopRange]);
  useEffect(() => { engineRef.current?.setCountInEnabled(countIn); }, [engineRef, countIn]);
  useEffect(() => { engineRef.current?.setMetronomeEnabled(metronome); }, [engineRef, metronome]);
  useEffect(() => { engineRef.current?.setSpeed(speed); }, [engineRef, speed]);

  const start = useCallback((time?: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.stop();
    clearResults();
    const config = configRef.current;
    const ramp = config.rampEnabled && Boolean(engine.getLoopRange()) && mode === "flow";
    rampRef.current = ramp
      ? createInitialTempoRampState({ ...ACTIVE_TEMPO_RAMP_CONFIG, startSpeed: config.speed }, config.speed)
      : null;
    setRampState(rampRef.current);
    if (rampRef.current) {
      engine.setSpeed(rampRef.current.currentSpeed);
      setSpeed(rampRef.current.currentSpeed);
    }
    engine.start(time);
  }, [clearResults, engineRef, mode]);

  const seek = useCallback((time: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.seek(time);
    setSummary(null);
  }, [engineRef]);

  const changeSpeed = useCallback((value: number) => {
    rampRef.current = rampRef.current
      ? createInitialTempoRampState({ ...ACTIVE_TEMPO_RAMP_CONFIG, startSpeed: value }, value)
      : null;
    setRampState(rampRef.current);
    setSpeed(value);
  }, []);

  const toggleRamp = useCallback(() => {
    const nextEnabled = !rampEnabled;
    setRampEnabled(nextEnabled);
    const engine = engineRef.current;
    const state = engine?.getState();
    if (nextEnabled && mode === "flow" && engine?.getLoopRange() &&
        (state === "playing" || state === "count_in" || state === "paused")) {
      const currentSpeed = engine.getSpeed();
      rampRef.current = createInitialTempoRampState({ ...ACTIVE_TEMPO_RAMP_CONFIG, startSpeed: currentSpeed }, currentSpeed);
    } else {
      rampRef.current = null;
    }
    setRampState(rampRef.current);
  }, [engineRef, mode, rampEnabled]);

  const heatmap = useMemo(() => computeMeasureHeatmap(measures, [...grades.values()], wrongByMeasure),
    [measures, grades, wrongByMeasure]);
  const weakQueue = useMemo(() => buildWeakMeasureQueue(heatmap), [heatmap]);

  return {
    state, speed, metronome, countIn, beat, rampEnabled, rampState, grades, summary, heatmap, weakQueue,
    start, seek, clearResults, setSummary, setCountIn, setMetronome, changeSpeed, toggleRamp,
  };
}
