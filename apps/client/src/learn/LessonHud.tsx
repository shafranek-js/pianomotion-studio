import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  appendPendingReviewHit,
  clearPendingReviewHits,
  createReviewLedger,
  finishPendingReview,
} from "./lessonHudState";
import "./lesson-hud.css";

type Grade = "exact" | "early" | "late" | "wrong" | "missed";

type LessonHudDetail = {
  title: string;
  lang: string;
  bpm: number;
  mode: string;
  count: number;
  total: number;
  seconds: number | null;
  success?: boolean;
  notes?: number;
  rhythm?: number;
};

type LessonHitDetail = {
  grade: Grade;
  pitch: number;
  expected?: number;
  offset?: number;
  bar: number;
};

type BarDetail = { bar: number; total: number };
type HitRecord = LessonHitDetail & { id: number };

type Copy = {
  lesson: string;
  repeat: string;
  bar: string;
  notes: string;
  timing: string;
  exact: string;
  early: string;
  late: string;
  wrong: string;
  missed: string;
  expected: string;
  played: string;
  ms: string;
  review: string;
  reviewHint: string;
  noErrors: string;
  issues: string;
  passed: string;
  retry: string;
  nextIn: string;
  drill: string;
  exit: string;
  stopDrill: string;
  wait: string;
};

const copy: Record<string, Copy> = {
  en: {
    lesson: "Lesson",
    repeat: "Repeat",
    bar: "Bar",
    notes: "Notes",
    timing: "Timing",
    exact: "Exact",
    early: "Early",
    late: "Late",
    wrong: "Wrong note",
    missed: "Missed note",
    expected: "Expected",
    played: "Played",
    ms: "ms",
    review: "Review errors",
    reviewHint: "Problem bars from this attempt",
    noErrors: "No missed or incorrect notes in this pass.",
    issues: "issues",
    passed: "Passed",
    retry: "Try again",
    nextIn: "Next in",
    drill: "Drill bar",
    exit: "Close review",
    stopDrill: "Stop drill",
    wait: "Wait",
  },
  cs: {
    lesson: "Lekce",
    repeat: "Opakování",
    bar: "Takt",
    notes: "Noty",
    timing: "Rytmus",
    exact: "Přesně",
    early: "Brzy",
    late: "Pozdě",
    wrong: "Špatná nota",
    missed: "Vynechaná nota",
    expected: "Očekáváno",
    played: "Zahráno",
    ms: "ms",
    review: "Rozbor chyb",
    reviewHint: "Problematické takty v tomto pokusu",
    noErrors: "V tomto průchodu nebyly vynechány ani chybné noty.",
    issues: "chyby",
    passed: "Splněno",
    retry: "Zkuste to znovu",
    nextIn: "Další za",
    drill: "Procvičit takt",
    exit: "Zavřít rozbor",
    stopDrill: "Ukončit procvičování",
    wait: "Čekání",
  },
  uk: {
    lesson: "Урок",
    repeat: "Повтор",
    bar: "Такт",
    notes: "Ноти",
    timing: "Ритм",
    exact: "Точно",
    early: "Рано",
    late: "Пізно",
    wrong: "Неправильна нота",
    missed: "Пропущена нота",
    expected: "Очікується",
    played: "Зіграно",
    ms: "мс",
    review: "Розбір помилок",
    reviewHint: "Проблемні такти цієї спроби",
    noErrors: "У цьому проході немає пропущених чи неправильних нот.",
    issues: "помилки",
    passed: "Зараховано",
    retry: "Спробуйте ще раз",
    nextIn: "Наступна спроба через",
    drill: "Розібрати такт",
    exit: "Закрити розбір",
    stopDrill: "Завершити розбір",
    wait: "Очікування",
  },
  de: {
    lesson: "Lektion",
    repeat: "Wiederholung",
    bar: "Takt",
    notes: "Noten",
    timing: "Timing",
    exact: "Genau",
    early: "Zu früh",
    late: "Zu spät",
    wrong: "Falsche Note",
    missed: "Verpasste Note",
    expected: "Erwartet",
    played: "Gespielt",
    ms: "ms",
    review: "Fehler ansehen",
    reviewHint: "Problematische Takte in diesem Durchlauf",
    noErrors: "In diesem Durchlauf fehlen keine Noten und es gibt keine falschen Noten.",
    issues: "Fehler",
    passed: "Bestanden",
    retry: "Noch einmal versuchen",
    nextIn: "Weiter in",
    drill: "Takt üben",
    exit: "Ansicht schließen",
    stopDrill: "Üben beenden",
    wait: "Warten",
  },
  es: {
    lesson: "Lección",
    repeat: "Repetición",
    bar: "Compás",
    notes: "Notas",
    timing: "Ritmo",
    exact: "Exacto",
    early: "Antes",
    late: "Tarde",
    wrong: "Nota incorrecta",
    missed: "Nota omitida",
    expected: "Esperada",
    played: "Tocada",
    ms: "ms",
    review: "Revisar errores",
    reviewHint: "Compases con problemas en este intento",
    noErrors: "No hay notas omitidas ni incorrectas en esta pasada.",
    issues: "errores",
    passed: "Superado",
    retry: "Inténtalo otra vez",
    nextIn: "Siguiente en",
    drill: "Practicar compás",
    exit: "Cerrar revisión",
    stopDrill: "Terminar práctica",
    wait: "Espera",
  },
  it: {
    lesson: "Lezione",
    repeat: "Ripetizione",
    bar: "Battuta",
    notes: "Note",
    timing: "Ritmo",
    exact: "Preciso",
    early: "In anticipo",
    late: "In ritardo",
    wrong: "Nota errata",
    missed: "Nota mancata",
    expected: "Prevista",
    played: "Suonata",
    ms: "ms",
    review: "Rivedi errori",
    reviewHint: "Battute problematiche in questo tentativo",
    noErrors: "In questo passaggio non ci sono note mancate o errate.",
    issues: "errori",
    passed: "Superato",
    retry: "Riprova",
    nextIn: "Prossimo tra",
    drill: "Esercitati sulla battuta",
    exit: "Chiudi revisione",
    stopDrill: "Termina esercizio",
    wait: "Attesa",
  },
  ru: {
    lesson: "Урок",
    repeat: "Повтор",
    bar: "Такт",
    notes: "Ноты",
    timing: "Ритм",
    exact: "Точно",
    early: "Рано",
    late: "Поздно",
    wrong: "Неверная нота",
    missed: "Пропущенная нота",
    expected: "Ожидалась",
    played: "Сыграна",
    ms: "мс",
    review: "Разбор ошибок",
    reviewHint: "Проблемные такты этой попытки",
    noErrors: "В этом проходе нет пропущенных или неверных нот.",
    issues: "ошибки",
    passed: "Зачтено",
    retry: "Попробуйте ещё раз",
    nextIn: "Следующая попытка через",
    drill: "Разобрать такт",
    exit: "Закрыть разбор",
    stopDrill: "Завершить разбор",
    wait: "Ожидание",
  },
};

const textFor = (lang: string) => copy[lang] ?? copy.en;
const pitchNames = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const gradeKey: Record<Grade, keyof Copy> = {
  exact: "exact",
  early: "early",
  late: "late",
  wrong: "wrong",
  missed: "missed",
};

function pitchName(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const midi = Math.round(value);
  return `${pitchNames[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function modeName(mode: string, labels: Copy) {
  if (mode.toLowerCase() === "wait") return labels.wait;
  return mode ? `${mode[0].toLocaleUpperCase()}${mode.slice(1)}` : mode;
}

function readDetail<T>(event: Event): T {
  return (event as CustomEvent<T>).detail;
}

function Timing({ hit, labels }: { hit: LessonHitDetail; labels: Copy }) {
  if (hit.offset === undefined || !Number.isFinite(hit.offset)) {
    return null;
  }
  const offset = Math.round(hit.offset);
  const position = `${50 + Math.max(-100, Math.min(100, offset)) / 2}%`;
  const direction = offset < 0 ? labels.early : offset > 0 ? labels.late : labels.exact;
  return (
    <span
      className="lesson-hud__timing"
      aria-label={`${direction} ${Math.abs(offset)} ${labels.ms}`}
    >
      <span className="lesson-hud__timing-track" aria-hidden="true">
        <span className="lesson-hud__timing-center" />
        <span className="lesson-hud__timing-dot" style={{ left: position }} />
      </span>
      <span>{offset > 0 ? "+" : ""}{offset} {labels.ms}</span>
    </span>
  );
}

function Feedback({ hit, labels }: { hit: LessonHitDetail; labels: Copy }) {
  const expected = hit.grade === "missed" ? (hit.expected ?? hit.pitch) : hit.expected;
  const played = hit.grade === "missed" ? "—" : pitchName(hit.pitch);
  return (
    <div
      className={`lesson-hud__feedback lesson-hud__feedback--${hit.grade}`}
      role="status"
      aria-live="polite"
    >
      <span className="lesson-hud__pitch" aria-label={`${labels.played}: ${played}`}>
        {played}
      </span>
      <span className="lesson-hud__grade">{labels[gradeKey[hit.grade]]}</span>
      {expected !== undefined && (
        <span className="lesson-hud__expected">
          {labels.expected} {pitchName(expected)}
        </span>
      )}
      <Timing hit={hit} labels={labels} />
    </div>
  );
}

export function LessonHud({ focus }: { focus: boolean }) {
  const [detail, setDetail] = useState<LessonHudDetail>({
    title: "",
    lang: "en",
    bpm: 0,
    mode: "",
    count: 0,
    total: 0,
    seconds: null,
  });
  const [bar, setBar] = useState<BarDetail>({ bar: 1, total: 1 });
  const [lastHit, setLastHit] = useState<HitRecord>();
  const nextId = useRef(0);

  useLayoutEffect(() => {
    const onHud = (event: Event) => setDetail(readDetail<LessonHudDetail>(event));
    const onBar = (event: Event) => setBar(readDetail<BarDetail>(event));
    const onHit = (event: Event) => {
      const hit = readDetail<LessonHitDetail>(event);
      setLastHit({ ...hit, id: ++nextId.current });
    };
    const onClear = () => {
      setLastHit(undefined);
    };
    window.addEventListener("lesson-hud", onHud);
    window.addEventListener("lesson-bar", onBar);
    window.addEventListener("lesson-hit", onHit);
    window.addEventListener("lesson-clear", onClear);
    return () => {
      window.removeEventListener("lesson-hud", onHud);
      window.removeEventListener("lesson-bar", onBar);
      window.removeEventListener("lesson-hit", onHit);
      window.removeEventListener("lesson-clear", onClear);
    };
  }, []);

  useEffect(() => {
    if (!lastHit) return;
    const timeout = window.setTimeout(() => setLastHit(undefined), focus ? 4800 : 2400);
    return () => window.clearTimeout(timeout);
  }, [focus, lastHit]);

  const labels = textFor(detail.lang);
  if (!focus && !lastHit) return null;

  return (
    <aside
      className={`lesson-hud${focus ? " lesson-hud--focus" : " lesson-hud--transient"}`}
      lang={detail.lang}
      aria-label={focus ? `${labels.lesson} HUD` : undefined}
      data-testid="lesson-hud"
    >
      {focus && (
        <div className="lesson-hud__main">
          <strong className="lesson-hud__title">{detail.title || labels.lesson}</strong>
          <span className="lesson-hud__meta">
            {detail.mode !== "wait" && detail.bpm > 0 && <span>{detail.bpm} BPM</span>}
            {detail.mode && <span>{modeName(detail.mode, labels)}</span>}
            {detail.total > 0 && (
              <span>{labels.repeat} {detail.count}/{detail.total}</span>
            )}
            <span>{labels.bar} {bar.bar}/{bar.total}</span>
            {detail.seconds !== null && <span>{labels.nextIn} {detail.seconds}</span>}
          </span>
          {(detail.success !== undefined || detail.notes !== undefined || detail.rhythm !== undefined) && (
            <span className="lesson-hud__score">
              {detail.notes !== undefined && <span>{labels.notes} {Math.round(detail.notes)}%</span>}
              {detail.success !== undefined && <span>{detail.success ? labels.passed : labels.retry}</span>}
              {detail.rhythm !== undefined && detail.mode.toLowerCase() !== "wait" && (
                <span>{labels.timing} {Math.round(detail.rhythm)}%</span>
              )}
            </span>
          )}
        </div>
      )}
      {lastHit && (
        <Feedback key={lastHit.id} hit={lastHit} labels={labels} />
      )}
    </aside>
  );
}

export type LessonReviewProps = {
  lang: string;
  onDrill: (measure: number) => void;
  onExit: () => void;
  drilling: boolean;
  modeKey?: string;
};

export function LessonReview({ lang, onDrill, onExit, drilling, modeKey }: LessonReviewProps) {
  const [hits, setHits] = useState<HitRecord[]>([]);
  const [visible, setVisible] = useState(false);
  const [trackedModeKey, setTrackedModeKey] = useState(modeKey);
  const nextId = useRef(0);
  const ledger = useRef(createReviewLedger<HitRecord>());

  if (modeKey !== trackedModeKey) {
    setTrackedModeKey(modeKey);
    if (!drilling) {
      setVisible(false);
      setHits([]);
    }
  }

  useEffect(() => {
    const onHit = (event: Event) => {
      const hit = readDetail<LessonHitDetail>(event);
      appendPendingReviewHit(ledger.current, { ...hit, id: ++nextId.current });
    };
    const onClear = () => clearPendingReviewHits(ledger.current);
    const onFinish = () => {
      setHits(finishPendingReview(ledger.current));
      setVisible(true);
    };
    window.addEventListener("lesson-hit", onHit);
    window.addEventListener("lesson-clear", onClear);
    window.addEventListener("lesson-finish", onFinish);
    return () => {
      window.removeEventListener("lesson-hit", onHit);
      window.removeEventListener("lesson-clear", onClear);
      window.removeEventListener("lesson-finish", onFinish);
    };
  }, []);

  if (!visible && !drilling) return null;
  const labels = textFor(lang);
  const byBar = new Map<number, HitRecord[]>();
  for (const hit of hits) {
    if (hit.grade === "exact") continue;
    const list = byBar.get(hit.bar) ?? [];
    list.push(hit);
    byBar.set(hit.bar, list);
  }
  const errorBars = [...byBar.entries()].sort(([a], [b]) => a - b);

  if (!errorBars.length && !drilling) return null;
  return (
    <section className="lesson-review" lang={lang} aria-label={labels.review} data-testid="lesson-review">
      <header className="lesson-review__header">
        <div>
          <h3>{labels.review}</h3>
          <small>{labels.reviewHint}</small>
        </div>
        <button
          type="button"
          className="lesson-review__exit"
          onClick={() => (drilling ? onExit() : setVisible(false))}
        >
          {drilling ? labels.stopDrill : labels.exit}
        </button>
      </header>
      {errorBars.length === 0 ? (
        <p className="lesson-review__empty" role="status">{labels.noErrors}</p>
      ) : (
        <div className="lesson-review__bars">
          {errorBars.map(([measure, barHits]) => (
            <article className="lesson-review__bar" key={measure}>
              <div className="lesson-review__bar-head">
                <strong>{labels.bar} {measure}</strong>
                <small>{barHits.length} {labels.issues}</small>
                <button
                  type="button"
                  disabled={drilling}
                  aria-label={`${labels.drill} ${measure}`}
                  onClick={() => onDrill(measure)}
                >
                  {labels.drill} {measure}
                </button>
              </div>
              <ul>
                {barHits.map((hit) => {
                  const expected = hit.grade === "missed" ? (hit.expected ?? hit.pitch) : hit.expected;
                  const played = hit.grade === "missed" ? "—" : pitchName(hit.pitch);
                  return (
                    <li key={hit.id} className={`lesson-review__hit lesson-review__hit--${hit.grade}`}>
                      <span className="lesson-review__hit-grade">{labels[gradeKey[hit.grade]]}</span>
                      <span>{labels.expected}: {pitchName(expected)}</span>
                      <span>{labels.played}: {played}</span>
                      {hit.offset !== undefined && Number.isFinite(hit.offset) && (
                        <span className="lesson-review__offset">
                          {hit.offset > 0 ? "+" : ""}{Math.round(hit.offset)} {labels.ms}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
