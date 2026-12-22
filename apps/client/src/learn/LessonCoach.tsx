import {
  forwardRef,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import type { LessonHand } from "./types";
import {
  beginCoachStep,
  buildGuidedSteps,
  coachPass,
  completeCoachStep,
  createLessonCoachState,
  firstIncompleteStep,
  normalizeLessonCoachState,
  setAdaptiveTempo,
  shiftAdaptiveTempo,
  tempoBounds,
  type CoachPassResult,
  type CoachRunMode,
  type CoachScoredMode,
  type CoachStep,
  type LessonCoachState,
} from "./lessonCoachModel";
import "./lesson-coach.css";

export type LessonCoachHandle = {
  pass: (
    success: boolean,
    mode: "wait" | "flow" | "perform",
    completes: boolean,
    tracksJournal?: boolean,
  ) => CoachPassResult | null;
  shift: (delta: number) => boolean;
  reset: () => void;
};

export type LessonCoachProps = {
  completedModes: readonly CoachScoredMode[];
  id: string;
  lang: string;
  bpm: number;
  hand: LessonHand;
  onStart: (mode: CoachRunMode, hand: LessonHand, bpm: number) => void;
  onStop?: () => void;
};

const messages: Record<string, {
  title: string;
  adaptive: string;
  adaptiveHint: string;
  enabled: string;
  start: string;
  goal: string;
  current: string;
  successCount: string;
  errors: string;
  begin: string;
  next: string;
  startStep: string;
  restartStep: string;
  stopStep: string;
  running: string;
  markListen: string;
  listen: string;
  right: string;
  left: string;
  wait: string;
  waitGeneric: string;
  flow: string;
  flowGeneric: string;
  perform: string;
  complete: string;
  resetHint: string;
}> = {
  en: {
    title: "Guided route", adaptive: "Adaptive tempo",
    adaptiveHint: "3 clean passes: +5 BPM · 2 errors: −5 BPM",
    enabled: "Enable adaptive tempo", start: "Start", goal: "Goal", current: "Current",
    successCount: "Clean passes at this tempo", errors: "Consecutive errors",
    begin: "Start guided route", next: "Start next step", running: "Step in progress",
    startStep: "Start step", restartStep: "Restart step", stopStep: "Stop step",
    markListen: "I finished listening", listen: "Listen to the exercise",
    right: "Right hand with left part", left: "Left hand with right part",
    wait: "Both hands · Wait", waitGeneric: "Wait", flow: "Both hands · Flow", flowGeneric: "Flow", perform: "Full performance",
    complete: "Complete", resetHint: "Starting a step is manual; completed steps are saved.",
  },
  ru: {
    title: "Маршрут занятия", adaptive: "Адаптивный темп",
    adaptiveHint: "3 чистых повтора: +5 BPM · 2 ошибки: −5 BPM",
    enabled: "Включить адаптивный темп", start: "Начало", goal: "Цель", current: "Сейчас",
    successCount: "Чистые повторы в этом темпе", errors: "Ошибки подряд",
    begin: "Начать маршрут", next: "Начать следующий шаг", running: "Шаг выполняется",
    startStep: "Начать шаг", restartStep: "Повторить шаг", stopStep: "Остановить шаг",
    markListen: "Я прослушал", listen: "Прослушать упражнение",
    right: "Правая рука с партией левой", left: "Левая рука с партией правой",
    wait: "Обе руки · Ожидание", waitGeneric: "Ожидание", flow: "Обе руки · Поток", flowGeneric: "Поток", perform: "Полное исполнение",
    complete: "Готово", resetHint: "Шаги запускаются вручную; завершённые шаги сохраняются.",
  },
  cs: {
    title: "Plán cvičení", adaptive: "Adaptivní tempo",
    adaptiveHint: "3 čisté průchody: +5 BPM · 2 chyby: −5 BPM",
    enabled: "Zapnout adaptivní tempo", start: "Začátek", goal: "Cíl", current: "Nyní",
    successCount: "Čisté průchody v tomto tempu", errors: "Chyby za sebou",
    begin: "Spustit plán", next: "Spustit další krok", running: "Krok probíhá",
    startStep: "Spustit krok", restartStep: "Opakovat krok", stopStep: "Zastavit krok",
    markListen: "Poslech dokončen", listen: "Poslechnout cvičení",
    right: "Pravá ruka s levou linkou", left: "Levá ruka s pravou linkou",
    wait: "Obě ruce · Čekání", waitGeneric: "Čekání", flow: "Obě ruce · Plynule", flowGeneric: "Plynule", perform: "Celé provedení",
    complete: "Hotovo", resetHint: "Kroky spouštíte ručně; dokončené kroky se ukládají.",
  },
  uk: {
    title: "Маршрут заняття", adaptive: "Адаптивний темп",
    adaptiveHint: "3 чисті проходи: +5 BPM · 2 помилки: −5 BPM",
    enabled: "Увімкнути адаптивний темп", start: "Початок", goal: "Ціль", current: "Зараз",
    successCount: "Чисті проходи в цьому темпі", errors: "Помилки поспіль",
    begin: "Почати маршрут", next: "Почати наступний крок", running: "Крок триває",
    startStep: "Почати крок", restartStep: "Повторити крок", stopStep: "Зупинити крок",
    markListen: "Прослуховування завершено", listen: "Прослухати вправу",
    right: "Права рука з партією лівої", left: "Ліва рука з партією правої",
    wait: "Обидві руки · Очікування", waitGeneric: "Очікування", flow: "Обидві руки · Потік", flowGeneric: "Потік", perform: "Повне виконання",
    complete: "Готово", resetHint: "Кроки запускаються вручну; завершені кроки зберігаються.",
  },
  de: {
    title: "Lernroute", adaptive: "Adaptives Tempo",
    adaptiveHint: "3 fehlerfreie Durchgänge: +5 BPM · 2 Fehler: −5 BPM",
    enabled: "Adaptives Tempo aktivieren", start: "Start", goal: "Ziel", current: "Aktuell",
    successCount: "Fehlerfreie Durchgänge bei diesem Tempo", errors: "Fehler in Folge",
    begin: "Lernroute starten", next: "Nächsten Schritt starten", running: "Schritt läuft",
    startStep: "Schritt starten", restartStep: "Schritt wiederholen", stopStep: "Schritt stoppen",
    markListen: "Anhören abgeschlossen", listen: "Übung anhören",
    right: "Rechte Hand mit linker Stimme", left: "Linke Hand mit rechter Stimme",
    wait: "Beide Hände · Warten", waitGeneric: "Warten", flow: "Beide Hände · Flow", flowGeneric: "Flow", perform: "Vollständiges Spiel",
    complete: "Erledigt", resetHint: "Schritte starten manuell; erledigte Schritte werden gespeichert.",
  },
  es: {
    title: "Ruta guiada", adaptive: "Tempo adaptable",
    adaptiveHint: "3 pasadas limpias: +5 BPM · 2 errores: −5 BPM",
    enabled: "Activar tempo adaptable", start: "Inicio", goal: "Objetivo", current: "Actual",
    successCount: "Pasadas limpias a este tempo", errors: "Errores seguidos",
    begin: "Iniciar ruta", next: "Iniciar siguiente paso", running: "Paso en curso",
    startStep: "Iniciar paso", restartStep: "Repetir paso", stopStep: "Detener paso",
    markListen: "He terminado de escuchar", listen: "Escuchar el ejercicio",
    right: "Mano derecha con parte izquierda", left: "Mano izquierda con parte derecha",
    wait: "Ambas manos · Espera", waitGeneric: "Espera", flow: "Ambas manos · Flujo", flowGeneric: "Flujo", perform: "Interpretación completa",
    complete: "Completado", resetHint: "Los pasos se inician manualmente; se guardan los completados.",
  },
  it: {
    title: "Percorso guidato", adaptive: "Tempo adattivo",
    adaptiveHint: "3 passaggi puliti: +5 BPM · 2 errori: −5 BPM",
    enabled: "Attiva il tempo adattivo", start: "Inizio", goal: "Obiettivo", current: "Attuale",
    successCount: "Passaggi puliti a questo tempo", errors: "Errori consecutivi",
    begin: "Avvia il percorso", next: "Avvia il passo successivo", running: "Passo in corso",
    startStep: "Avvia passo", restartStep: "Ripeti passo", stopStep: "Ferma passo",
    markListen: "Ascolto completato", listen: "Ascolta l'esercizio",
    right: "Mano destra con parte sinistra", left: "Mano sinistra con parte destra",
    wait: "Entrambe · Attesa", waitGeneric: "Attesa", flow: "Entrambe · Flow", flowGeneric: "Flow", perform: "Esecuzione completa",
    complete: "Completato", resetHint: "Avvia i passi manualmente; quelli completati vengono salvati.",
  },
};

function storageKey(id: string) {
  return `pianomotion:learn-coach:${id}`;
}

function readState(id: string, bpm: number) {
  try {
    const raw = window.localStorage.getItem(storageKey(id));
    return normalizeLessonCoachState(raw ? JSON.parse(raw) : undefined, bpm);
  } catch {
    return createLessonCoachState(bpm);
  }
}

function writeState(id: string, value: LessonCoachState) {
  try {
    window.localStorage.setItem(storageKey(id), JSON.stringify(value));
  } catch {
    // Keep the in-memory lesson controls usable when storage is unavailable.
  }
}

function stageText(step: CoachStep, text: (key: string) => string) {
  if (step.id === "wait" && step.hand !== "both") return text("waitGeneric");
  if (step.id === "flow" && step.hand !== "both") return text("flowGeneric");
  return text(step.id);
}

export const LessonCoach = forwardRef<LessonCoachHandle, LessonCoachProps>(
  function LessonCoach({ id, lang, bpm, hand, onStart, onStop, completedModes }, ref) {
    const labels = messages[lang] ?? messages.en;
    const steps = useMemo(() => buildGuidedSteps(hand), [hand]);
    // Learn keys the component by course, exercise and source tempo.
    const [state, setState] = useState(() => readState(id, bpm));
    const [draftStart, setDraftStart] = useState(() => String(state.adaptive.startBpm));
    const [draftGoal, setDraftGoal] = useState(() => String(state.adaptive.goalBpm));
    const latest = useRef(state);
    const commit = useCallback((next: LessonCoachState) => {
      latest.current = next;
      setState(next);
      writeState(id, next);
    }, [id]);

    const configure = (patch: Partial<Pick<LessonCoachState["adaptive"], "enabled" | "startBpm" | "goalBpm">>) => {
      const next = setAdaptiveTempo(latest.current, bpm, patch);
      commit(next);
      setDraftStart(String(next.adaptive.startBpm));
      setDraftGoal(String(next.adaptive.goalBpm));
    };

    const start = (step: CoachStep) => {
      const next = beginCoachStep(latest.current, steps, step.id);
      if (!next) return;
      commit(next);
      const startBpm = step.adaptive && next.adaptive.enabled
        ? next.adaptive.currentBpm
        : bpm;
      onStart(step.mode, step.hand, startBpm);
    };

    const route = { ...state, completed: [...state.completed, ...completedModes] };
    const startNext = () => {
      if (latest.current.activeStep) return;
      const step = firstIncompleteStep(route, steps) ?? steps[steps.length - 1];
      if (step) start(step);
    };

    const markListenDone = () => {
      if (latest.current.activeStep !== "listen") return;
      commit(completeCoachStep(latest.current, "listen"));
    };

    useImperativeHandle(ref, () => ({
      pass(
        success: boolean,
        passMode: CoachScoredMode,
        completes: boolean,
        tracksJournal = false,
      ): CoachPassResult | null {

        const processed = coachPass(latest.current, steps, bpm, success, passMode, completes, tracksJournal);
        if (processed.result) commit(processed.state);
        return processed.result;
      },
      shift(delta: number) {

        const next = shiftAdaptiveTempo(latest.current, bpm, delta);
        if (!next) return latest.current.adaptive.enabled && ["flow", "perform"].includes(latest.current.activeStep ?? "");
        const step = steps.find((candidate) => candidate.id === next.activeStep);
        if (!step || (step.mode !== "flow" && step.mode !== "perform")) return false;
        commit(next);
        onStart(step.mode, step.hand, next.adaptive.currentBpm);
        return true;
      },
      reset() {
        if (latest.current.activeStep) {
          commit({ ...latest.current, activeStep: undefined });
        }
      },
    }), [bpm, commit, onStart, steps]);

    const text = (key: string) => {
      const step = labels[key as keyof typeof labels];
      return typeof step === "string" ? step : key;
    };
    const bounds = tempoBounds(bpm);
    const adaptiveStep = state.activeStep === "flow" || state.activeStep === "perform";
    const currentBpm = state.adaptive.enabled
      ? state.adaptive.currentBpm
      : bpm;
    const activeStep = steps.find((step) => step.id === state.activeStep);
    const nextStep = firstIncompleteStep(route, steps);

    return (
      <section className="learn-coach">
        <details className="learn-coach-details">
          <summary aria-label={labels.title}>{labels.title}</summary>
          <div className="learn-coach-content">
            <small className="learn-coach-hint">{labels.resetHint}</small>
            <ol className="learn-coach-steps">
              {steps.map((step, index) => {
                const done = route.completed.includes(step.id);
                const active = state.activeStep === step.id;
                return (
                  <li key={step.id} data-done={done} data-active={active}>
                    <span className="learn-coach-step-index" aria-hidden="true">
                      {done ? "✓" : index + 1}
                    </span>
                    <span className="learn-coach-step-name">{stageText(step, text)}</span>
                    <button
                      type="button"
                      aria-label={`${done ? labels.restartStep : labels.startStep}: ${stageText(step, text)}`}
                      aria-pressed={active}

                      onClick={() => start(step)}
                    >
                      {done ? labels.restartStep : labels.startStep}
                    </button>
                  </li>
                );
              })}
            </ol>
            {activeStep?.id === "listen" && (
              <button type="button" className="learn-coach-secondary" onClick={markListenDone}>
                {labels.markListen}
              </button>
            )}
            {!state.activeStep && (
              <button type="button" className="learn-coach-start" onClick={startNext}>
                {nextStep ? (route.completed.length ? labels.next : labels.begin) : labels.next}
              </button>
            )}
            {activeStep && (
              <div className="learn-coach-running" role="status">
                <span>{labels.running}: {stageText(activeStep, text)}</span>
                <button
                  type="button"
                  className="learn-coach-secondary"
                  onClick={() => {
                    commit({ ...latest.current, activeStep: undefined });
                    onStop?.();
                  }}
                >
                  {labels.stopStep}
                </button>
              </div>
            )}
            <div className="learn-coach-adaptive">
          <div className="learn-coach-adaptive-head">
            <strong>{labels.adaptive}</strong>
            <label>
              <input
                name="coach-adaptive-enabled"
                type="checkbox"
                checked={state.adaptive.enabled}
                disabled={!!state.activeStep}
                onChange={(event) => configure({ enabled: event.target.checked })}
              />
              {labels.enabled}
            </label>
          </div>
          <small>{labels.adaptiveHint}</small>
          <div className="learn-coach-tempos">
            <label>
              {labels.start}
              <input
                name="coach-adaptive-start-bpm"
                aria-label={labels.start}
                type="number"
                min={bounds.min}
                max={bounds.max}
                step={1}
                value={draftStart}
                disabled={!!state.activeStep || !state.adaptive.enabled}
                onChange={(event) => setDraftStart(event.target.value)}
                onBlur={() => {
                  if (draftStart !== "") configure({ startBpm: Number(draftStart) });
                  else setDraftStart(String(state.adaptive.startBpm));
                }}
              />
            </label>
            <label>
              {labels.goal}
              <input
                name="coach-adaptive-goal-bpm"
                aria-label={labels.goal}
                type="number"
                min={state.adaptive.startBpm}
                max={bounds.max}
                step={1}
                value={draftGoal}
                disabled={!!state.activeStep || !state.adaptive.enabled}
                onChange={(event) => setDraftGoal(event.target.value)}
                onBlur={() => {
                  if (draftGoal !== "") configure({ goalBpm: Number(draftGoal) });
                  else setDraftGoal(String(state.adaptive.goalBpm));
                }}
              />
            </label>
          </div>
          <div className="learn-coach-tempo-status">
            <span>{labels.current}: <strong>♩ {currentBpm}</strong></span>
            {adaptiveStep && state.adaptive.enabled && (
              <>
                <span>{labels.successCount}: {state.adaptive.successStreak}/3</span>
                <span>{labels.errors}: {state.adaptive.errorStreak}</span>
              </>
            )}
          </div>
            </div>
          </div>
        </details>
      </section>
    );
  },
);
