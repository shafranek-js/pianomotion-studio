import {
  lazy,
  Suspense,
  useState,
  useRef,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
} from "react";
import {
  GraduationCap,
  ChevronRight,
  X,
  BookOpen,
  FolderOpen,
  PackageOpen,
  Music2,
  Plus,
} from "lucide-react";
import { MidiShortcuts } from "./MidiShortcuts";
import { LessonCoach, type LessonCoachHandle } from "./LessonCoach";
import { LessonReview } from "./LessonHud";
import type { LessonHand } from "./types";
import { RepeatControls } from "./RepeatControls";
import { useI18n } from "../i18n";
import { releaseAssetUrl } from "../pwa/urls";
import { parseCourse, installCourse, listCourses, loadCourse } from "./data";
import {
  openLesson,
  closeLesson,
  restoreLesson,
  sendLearnAction,
  LEARN_STATUS_EVENT,
  type LearnPassDetail,
  type LearnStatusDetail,
} from "./bridge";
import {
  appendHistoryEntry,
  journal,
  credit,
  attemptKey,
  lessonDone,
  offlineReady,
  type Journal,
  type Progress,
} from "./progress";
import {
  computeDailyPractice,
  computeRecentSummary,
  computeStreakDays,
  computeWeakExercises,
} from "./analytics";

const LazyCourseBuilderModal = lazy(() =>
  import("./CourseBuilderModal").then((mod) => ({ default: mod.CourseBuilderModal })),
);
import { equivalentVariant } from "./variantEquivalence";
import { getLessonPassThresholds } from "../player/lessonScoring";
import type { Course, Exercise, Package, Texts, Variant } from "./types";
import { languages, words } from "./labels";
import { exerciseHand, handLabel } from "./hands";
import { scoreHand } from "./scoreHand";
import "./learn.css";

const all = (c: Course) => c.modules.flatMap((m) => m.exercises);
const blank = (): Progress => ({ attempts: {} });
const empty: Journal = { courses: {} };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const complete = (p: Progress, e: Exercise) => lessonDone(p, e);
const scoredMode = (mode: LearnStatusDetail["mode"]) =>
  mode === "wait" || mode === "flow" || mode === "perform" ? mode : undefined;
const attempt = (p: Progress, e: Exercise, mode: "wait" | "flow" | "perform", variant?: Variant) => {
  if (mode === "wait") return p.attempts[attemptKey(e.id, "wait")];
  return variant ? p.attempts[attemptKey(e.id, mode, variant.bpm)] : undefined;
};
const actionFor = (mode: string) =>
  mode === "listen" ? "listen" : mode === "flow" ? "flow" : mode === "perform" ? "assess" : "practice";
const localFile = (pkg: Package, name: string) =>
  new File([new Uint8Array(pkg.files[name])], name.split("/").pop()!);

export function Learn() {
  const { language } = useI18n();
  const [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [onlineReady, setReady] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [pkg, setPkg] = useState<Package>(),
    [preview, setPreview] = useState<Package>();
  const [builderOpen, setBuilderOpen] = useState(false);
  const [analyticsNowMs, setAnalyticsNowMs] = useState(() => Date.now());
  const [tab, setTab] = useState(6),
    [collapsed, collapse] = useState(false);
  const [session, setSession] = useState<{
    exercise?: Exercise;
    variant: Variant;
  }>();
  const [learnStatus, setLearnStatus] = useState<LearnStatusDetail>({
    mode: "other",
    midiConnected: false,
    completed: false,
  });
  const coach = useRef<LessonCoachHandle>(null);
  const coached = useRef<{mode:string; hand:LessonHand; bpm:number} | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const timers = useRef<number[]>([]);
  function cancelRepeat() {
    timers.current.forEach(id => window.clearTimeout(id));
    timers.current = [];
    setSeconds(null);
  }
  const [passResult, setPassResult] = useState<LearnPassDetail>();
  const [record, setRecord] = useState<Journal>(empty);
  const latest = useRef(record),
    modal = useRef<HTMLDialogElement>(null);
  const position = useRef({ seconds: 0, mode: "" });
  const course = pkg?.course,
    ex = session?.exercise;
  const lang = record.language || language,
    w = words(lang);

  // Subscribe before any user action can open or restore the player lesson.
  useLayoutEffect(() => {
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<LearnStatusDetail>).detail;
      if (!status.completed) cancelRepeat();
      setLearnStatus(status);
    };
    const onClear = () => {
      cancelRepeat();
      setPassResult(undefined);
    };
    window.addEventListener(LEARN_STATUS_EVENT, onStatus);
    window.addEventListener("lesson-clear", onClear);
    return () => {
      window.removeEventListener(LEARN_STATUS_EVENT, onStatus);
      window.removeEventListener("lesson-clear", onClear);
    };
  }, []);

  const tr = (o: Texts) => o[lang] || o.en || Object.values(o)[0] || "";
  const progress = (c: Course) =>
    record.courses[JSON.stringify(c.id)] ?? blank();
  const items = course ? all(course) : [];
  const idx = ex ? items.indexOf(ex) : -1;
  const save = (value: Journal) => {
    latest.current = value;
    setRecord(value);
    void journal(value).catch((e) => setError(errorText(e)));
  };
  function update(c: Course, patch: Partial<Progress>) {
    const j = latest.current,
      k = JSON.stringify(c.id);
    save({
      ...j,
      last: c.id,
      courses: {
        ...j.courses,
        [k]: { ...(j.courses[k] ?? blank()), ...patch },
      },
    });
  }
  function markSuccess(mode: "wait" | "flow" | "perform", variant?: Variant) {
    if (!course || !ex || ex.manual || (mode !== "wait" && !variant)) return;
    const key = mode === "wait"
      ? attemptKey(ex.id, "wait")
      : attemptKey(ex.id, mode, variant!.bpm);
    const attempts = latest.current.courses[JSON.stringify(course.id)]?.attempts ?? {};
    update(course, {
      attempts: { ...attempts, [key]: credit(attempts[key], ex.repeats, true) },
    });
  }
  function markManually() {
    if (!course || !ex) return;
    const manual = latest.current.courses[JSON.stringify(course.id)]?.manual ?? {};
    update(course, { manual: { ...manual, [JSON.stringify(ex.id)]: true } });
  }
  async function run(task: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      await task();
      return true;
    } catch (e) {
      setError(errorText(e));
      setShow(true);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    const ready = await offlineReady().catch(() => false);
    setReady(ready);
    if (!ready && import.meta.env.PROD && navigator.serviceWorker) {
      void navigator.serviceWorker.ready
        .then(() => offlineReady())
        .then(setReady)
        .catch(() => setReady(false));
    }
  }
  function exit() {
    coached.current = null;
    cancelRepeat();
    if (course && ex) update(course, position.current);
    if (session) closeLesson();
    setSession(undefined);
    collapse(false);
  }
  function back() {
    exit();
    setShow(true);
  }
  const returnToCourse = useEffectEvent(() => back());
  useEffect(() => {
    const launch = () => {
      if (session) {
        returnToCourse();
        return;
      }
      setPkg(undefined);
      setShow(true);
      void run(async () => {
        const [list, j] = await Promise.all([listCourses(), journal()]);
        setCourses(list);
        latest.current = j;
        setRecord(j);
        void check();
      });
    };
    window.addEventListener("learn-catalog", launch);
    return () => window.removeEventListener("learn-catalog", launch);
  }, [session, course]);
  useEffect(() => {
    if (show) modal.current?.showModal();
    else modal.current?.close();
  }, [show]);
  const finishPass = useEffectEvent((detail: LearnPassDetail) => {
    if (!course || !ex || !session || ex.manual || busy) return;
    cancelRepeat();
    setPassResult(detail);
    window.dispatchEvent(new Event("lesson-finish"));
    const mode = scoredMode(detail.mode ?? "other");
    const actualBpm = session.variant.bpm * (detail.speed ?? 1);
    const exactVariant = mode && mode !== "wait"
      ? ex.variants.find((variant) =>
          Math.abs(variant.bpm - actualBpm) < 0.0001 &&
          equivalentVariant(pkg?.files ?? {}, session.variant, variant),
        )
      : undefined;
    const canCredit = !!detail.success && !detail.partial && !!mode &&
      (mode === "wait" || !!exactVariant);
    const key = mode === "wait"
      ? attemptKey(ex.id, "wait")
      : mode && exactVariant
        ? attemptKey(ex.id, mode, exactVariant.bpm)
        : undefined;
    const attempts = latest.current.courses[JSON.stringify(course.id)]?.attempts ?? {};
    const previous = key ? attempts[key] : undefined;
    const completesTarget = canCredit &&
      ((previous?.count ?? 0) >= ex.repeats || (previous?.count ?? 0) + 1 >= ex.repeats);
    const tracksJournal = mode === "wait" || !!exactVariant;
    const result = detail.mode && coached.current?.mode === detail.mode
      ? coach.current?.pass(detail.success, detail.mode, completesTarget, tracksJournal) : null;
    if (result && coached.current) {
      if (result.repeat) coached.current.bpm = result.bpm;
      else coached.current = null;
    }
    if (canCredit && mode) markSuccess(mode, mode === "wait" ? undefined : exactVariant);
    if (mode) {
      const nowMs = Date.now();
      setAnalyticsNowMs(nowMs);
      save(appendHistoryEntry(latest.current, {
        at: nowMs,
        courseId: course.id,
        exerciseId: ex.id,
        mode,
        bpm: Math.round(actualBpm),
        success: Boolean(detail.success),
        ...(detail.notes !== undefined ? { notesPercent: detail.notes } : {}),
        ...(detail.rhythm !== undefined ? { rhythmPercent: detail.rhythm } : {}),
      }));
    }
    const j = latest.current;
    if (j.soundCues !== false) sendLearnAction(detail.success ? "success-cue" : "retry-cue");
    const saved = key ? j.courses[JSON.stringify(course.id)]?.attempts[key] : undefined;
    if ((result ? !result.repeat : !!saved?.method || detail.partial) ||
        j.autoRepeat === false || document.hidden || detail.loop) return;
    setSeconds(2);
    timers.current = [
      window.setTimeout(() => setSeconds(1), 1000),
      window.setTimeout(() => {
        cancelRepeat();
        sendLearnAction("repeat", result ? { speed: result.bpm / session.variant.bpm } : {});
      }, 2000),
    ];
  });
  useEffect(() => {
    const hide = () => { if (document.hidden) cancelRepeat(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      timers.current.forEach(id => window.clearTimeout(id));
    };
  }, []);
  const savePosition = useEffectEvent(update);
  useEffect(() => {
    if (!course || !ex) return;
    const pass = (e: Event) => {
      const detail = (e as CustomEvent<LearnPassDetail>).detail;
      finishPass(detail);
    };
    const onPosition = (e: Event) => {
      position.current = (e as CustomEvent).detail;
    };
    const flush = () => {
      const p = latest.current.courses[JSON.stringify(course.id)],
        v = position.current;
      if (
        p?.current === ex.id &&
        p.bpm === session?.variant.bpm &&
        (p.seconds !== v.seconds || p.mode !== v.mode)
      )
        savePosition(course, v);
    };
    window.addEventListener("learn-pass", pass);
    window.addEventListener("learn-position", onPosition);
    window.addEventListener("pagehide", flush);
    const timer = setInterval(flush, 1500);
    return () => {
      clearInterval(timer);
      window.removeEventListener("learn-pass", pass);
      window.removeEventListener("learn-position", onPosition);
      window.removeEventListener("pagehide", flush);
    };
  }, [course, session, ex]);
  function start(p: Package, e?: Exercise, v?: Variant, resume = false) {
    const c = p.course,
      previous = progress(c);
    const variant =
      v ??
      e?.variants.find(
        (x) => previous.current === e.id && x.bpm === previous.bpm,
      ) ??
      e?.variants[0];
    if (!variant) return;
    setPassResult(undefined);
    return run(async () => {
      coached.current = null;
      cancelRepeat();
      if (course && ex) update(course, position.current);
      await openLesson(
        localFile(p, variant.midi),
        e?.score ? localFile(p, e.score) : undefined,
        e ? exerciseHand(c, e) ?? "both" : undefined,
      );
      const pos =
        resume && previous.current === e?.id
          ? { seconds: previous.seconds ?? 0, mode: previous.mode ?? "" }
          : { seconds: 0, mode: "" };
      position.current = pos;
      if (e) update(c, { current: e.id, bpm: variant.bpm, ...pos });
      setPkg(p);
      setSession({ exercise: e, variant });
      setShow(false);
      collapse(false);
      if (!e) restoreLesson(0, "performance");
      else if (resume && pos.mode) restoreLesson(pos.seconds, pos.mode);
    });
  }
  async function select(p: Package) {
    setPkg(p);
    setTab(6);
    setPreview(undefined);
    setCourses(await listCourses());
    void check();
  }
  async function install(p: Package) {
    await installCourse(p);
    await select(await loadCourse(p.course.id));
  }
  const download = () =>
    run(async () => {
      const response = await fetch(releaseAssetUrl("courses/blues.pmcourse"));
      if (!response.ok) throw Error("Blues Piano · HTTP " + response.status);
      const p = await parseCourse([
        new File([await response.blob()], "blues.pmcourse"),
      ]);
      if (p.course.id !== "blues") throw Error("Invalid Blues Piano package");
      await install(p);
    });
  function picker(folder: boolean) {
    return (
      <label className="learn-picker">
        {folder ? <FolderOpen size={16} /> : <PackageOpen size={16} />}
        {w[folder ? 3 : 4]}
        <input
          name={folder ? "learn-import-folder" : "learn-import-package"}
          type="file"
          disabled={busy}
          multiple={folder}
          accept={folder ? undefined : ".pmcourse"}
          {...(folder ? { webkitdirectory: "" } : {})}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length)
              void run(async () => setPreview(await parseCourse(files)));
          }}
        />
      </label>
    );
  }
  const selector = (
    <select
      name="learn-language"
      aria-label={w[20]}
      value={lang}
      onChange={(event) =>
        save({ ...latest.current, language: event.target.value })
      }
    >
      {Object.entries(languages).map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
  const count = (c: Course) =>
    all(c).filter((e) => complete(progress(c), e)).length;
  const summary = (c: Course) => (
    <>
      <small>
        {c.modules.length} {w[26]} · {w[16]} {count(c)} / {all(c).length}
      </small>
      <progress max={all(c).length} value={count(c)} />
    </>
  );
  const next = (c: Course) =>
    all(c).find((e) => e.id === progress(c).current) ?? all(c)[0];
  const last = courses.find((c) => c.id === record.last);
  const lastItem = last ? next(last) : undefined;
  const lastNextUnfinished = last && lastItem && complete(progress(last), lastItem)
    ? all(last).find((item) => !complete(progress(last), item))
    : undefined;
  const resume = (c: Course) =>
    run(async () => {
      const p = await loadCourse(c.id);
      await start(p, next(p.course), undefined, true);
    });
  const activeMode = scoredMode(learnStatus.mode);
  const activeProgress = course ? progress(course) : blank();
  const actualBpm = (session?.variant.bpm ?? 0) * (learnStatus.speed ?? 1);
  const displayVariant = learnStatus.mode === "listen" ? session?.variant : ex && session && activeMode && activeMode !== "wait"
    ? ex.variants.find((variant) =>
        Math.abs(variant.bpm - actualBpm) < 0.0001 &&
        equivalentVariant(pkg?.files ?? {}, session.variant, variant),
      )
    : undefined;
  const current = course && ex && activeMode
    ? attempt(activeProgress, ex, activeMode, activeMode === "wait" ? undefined : displayVariant)
    : undefined;
  const modeLabel =
    learnStatus.mode === "listen"
      ? w[39]
      : learnStatus.mode === "wait"
        ? w[40]
        : learnStatus.mode === "flow"
          ? w[41]
          : learnStatus.mode === "perform"
            ? w[42]
            : w[43];
  const nextExercise = idx >= 0 ? items[idx + 1] : undefined;
  const sortedVariants = ex ? [...ex.variants].sort((a, b) => a.bpm - b.bpm) : [];
  const firstIncomplete = (mode: "flow" | "perform") =>
    ex && sortedVariants.find((variant) =>
      (attempt(activeProgress, ex, mode, variant)?.count ?? 0) < ex.repeats,
    );
  const nextFlow = firstIncomplete("flow");
  const nextPerform = firstIncomplete("perform");
  const nextTargetMode = activeMode === "perform"
    ? nextPerform ? "perform" : undefined
    : nextFlow ? "flow" : nextPerform ? "perform" : undefined;
  const nextTargetVariant = nextTargetMode === "flow" ? nextFlow : nextTargetMode === "perform" ? nextPerform : undefined;
  const scoreWait = passResult?.mode === "wait";
  const resultMode = scoredMode(passResult?.mode ?? learnStatus.mode);
  const resultThresholds = resultMode ? getLessonPassThresholds(resultMode) : undefined;
  const waitAttempt = ex ? attempt(activeProgress, ex, "wait") : undefined;
  const variantFlowAttempt = ex && session ? attempt(activeProgress, ex, "flow", session.variant) : undefined;
  const variantPerformAttempt = ex && session ? attempt(activeProgress, ex, "perform", session.variant) : undefined;
  const manuallyComplete = !!(ex && activeProgress.manual?.[JSON.stringify(ex.id)]);
  const lessonComplete = !!(course && ex && lessonDone(progress(course), ex));
  const completedModes = ex ? [
    ...(waitAttempt && waitAttempt.count >= ex.repeats ? ["wait" as const] : []),
    ...(variantFlowAttempt && variantFlowAttempt.count >= ex.repeats ? ["flow" as const] : []),
    ...(variantPerformAttempt && variantPerformAttempt.count >= ex.repeats ? ["perform" as const] : []),
  ] : [];
  const canAdvanceTarget = !!ex && !lessonComplete && (current?.count ?? 0) >= ex.repeats;
  const courseComplete =
    !!course && items.every((item) => lessonDone(progress(course), item));
  const exerciseTitle = ex ? tr(ex.title) : "";
  const practiceOnly = !!activeMode && activeMode !== "wait" && !displayVariant;
  const displayBpm = learnStatus.mode === "wait" ? 0 : Math.round(actualBpm);
  useEffect(() => {
    if (!session || !ex) return;
    window.dispatchEvent(new CustomEvent("lesson-hud", { detail: {
      title: exerciseTitle, lang, bpm: displayBpm, mode: learnStatus.mode === "wait" ? "wait" : modeLabel, count: current?.count ?? 0,
      total: practiceOnly || !activeMode ? 0 : ex.repeats, seconds, success: passResult?.success, notes: passResult?.notes,
      rhythm: passResult?.rhythm,
    } }));
  }, [session, ex, practiceOnly, activeMode, exerciseTitle, lang, displayBpm, modeLabel, learnStatus.mode, current, seconds, passResult]);

  function resetCoach() {
    cancelRepeat();
    coached.current = null;
    coach.current?.reset();
    setPassResult(undefined);
  }
  function launch(mode: string, hand?: LessonHand, bpm?: number) {
    if (!session) return;
    cancelRepeat();
    setPassResult(undefined);
    sendLearnAction(actionFor(mode), { hand, speed: (bpm ?? session.variant.bpm) / session.variant.bpm });
  }
  function choose(mode: string) {
    resetCoach();
    launch(mode);
  }
  function changeVariant(variant: Variant) {
    if (!pkg || !ex || learnStatus.mode === "wait") return;
    const selectedMode = learnStatus.mode;
    resetCoach();
    void start(pkg, ex, variant)?.then((opened) => {
      if (opened && selectedMode !== "other") sendLearnAction(actionFor(selectedMode), { speed: 1 });
    });
  }
  function startTarget(mode: "flow" | "perform", variant: Variant) {
    if (!pkg || !ex) return;
    resetCoach();
    void start(pkg, ex, variant)?.then((opened) => {
      if (opened) sendLearnAction(actionFor(mode), { speed: 1 });
    });
  }
  const shortcut = useEffectEvent((command: string) => {
    if (!session || !course || !ex || !pkg || busy || show) return;
    if (command === "next") {
      if (nextExercise) void start(pkg, nextExercise);
    } else if (command === "slower" || command === "faster") {
      if (learnStatus.mode === "wait") return;
      const delta = command === "slower" ? -1 : 1;
      if (coach.current?.shift(delta)) return;
      const variants = [...ex.variants].sort((a, b) => a.bpm - b.bpm);
      const variant = variants[variants.indexOf(session.variant) + delta];
      if (variant) {
        const selectedMode = learnStatus.mode;
        resetCoach();
        void start(pkg, ex, variant)?.then((opened) => {
          if (opened && selectedMode !== "other") sendLearnAction(actionFor(selectedMode), { speed: 1 });
        });
      }
    } else if (command === "restart") {
      const active = coached.current;
      const targetMode = active?.mode ?? learnStatus.mode;
      if (targetMode === "other") return;
      launch(targetMode, active?.hand, active?.bpm);
    } else if (command === "listen" || command === "practice" || command === "flow" || command === "assess") {
      choose(command === "assess" ? "perform" : command === "practice" ? "wait" : command);
    }
  });
  const manualMode = useEffectEvent(resetCoach);
  useEffect(() => {
    const runShortcut = (event: Event) => shortcut((event as CustomEvent<string>).detail);
    const reset = () => manualMode();
    window.addEventListener("lesson-shortcut", runShortcut);
    window.addEventListener("lesson-manual-mode", reset);
    return () => {
      window.removeEventListener("lesson-shortcut", runShortcut);
      window.removeEventListener("lesson-manual-mode", reset);
    };
  }, []);
  function editPreview(
    id: string,
    patch: Partial<Pick<Exercise, "score" | "hand">>,
  ) {
    if (!preview) return;
    const modules = preview.course.modules.map((m) => ({
      ...m,
      exercises: m.exercises.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    }));
    setPreview({ ...preview, course: { ...preview.course, modules } });
  }
  const scores = preview
    ? Object.keys(preview.files).filter((f) => /\.(?:musicxml|xml)$/i.test(f))
    : [];
  const dismiss = () => {
    if (!busy) {
      setShow(false);
      setPreview(undefined);
      setBuilderOpen(false);
      setError("");
    }
  };
  const allHistory = record.history ?? [];
  const courseHistory = course ? allHistory.filter((entry) => entry.courseId === course.id) : [];
  const streakDays = computeStreakDays(allHistory, analyticsNowMs);
  const recentSummary = computeRecentSummary(courseHistory, 7, analyticsNowMs);
  const dailyActivity = computeDailyPractice(courseHistory, 14, analyticsNowMs);
  const maxDailyPasses = Math.max(1, ...dailyActivity.map((d) => d.passes));
  const weakItems = course ? computeWeakExercises(courseHistory, course, progress(course)) : [];
  return (
    <>
      <dialog
        ref={modal}
        className="learn"
        aria-label="Learn"
        onCancel={(e) => {
          e.preventDefault();
          dismiss();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <header>
          <GraduationCap size={24} />
          <strong>Learn</strong>
          <span style={{ flex: 1 }} />
          {selector}
          <button disabled={busy} onClick={dismiss} aria-label={w[17]}>
            <X size={18} />
          </button>
        </header>
        {busy && <progress aria-label="Loading" />}
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={busy}>
          {builderOpen ? (
            <Suspense fallback={<progress aria-label="Loading" />}>
              <LazyCourseBuilderModal
                language={lang}
                onCancel={() => setBuilderOpen(false)}
                onInstall={async (builtPkg) => {
                  await install(builtPkg);
                  setBuilderOpen(false);
                }}
              />
            </Suspense>
          ) : preview ? (
            <>
              <h2>
                {w[24]} · {tr(preview.course.title)}
              </h2>
              {summary(preview.course)}
              <p>
                {w[8]} · {preview.course.backing.length}
              </p>
              <div className="learn-row">
                <button
                  className="primary"
                  onClick={() => void run(() => install(preview))}
                >
                  {w[5]}
                </button>
                <button onClick={() => setPreview(undefined)}>{w[25]}</button>
              </div>
              {preview.course.modules.map((m) => (
                <details key={m.id}>
                  <summary>
                    {tr(m.title)} · {m.exercises.length}
                  </summary>
                  {m.exercises.map((e) => (
                    <p key={e.id}>
                      {tr(e.title)} · {e.variants.map((v) => v.bpm).join(" / ")}{" "}
                      BPM
                      <select
                        name={`learn-preview-hand-${e.id}`}
                        aria-label={
                          tr(e.title) + " · " + handLabel(lang, e.hand)
                        }
                        value={e.hand ?? ""}
                        onChange={(event) =>
                          editPreview(e.id, {
                            hand: (event.target.value ||
                              undefined) as Exercise["hand"],
                          })
                        }
                      >
                        {([undefined, "left", "right", "both"] as const).map(
                          (hand) => (
                            <option key={hand ?? "auto"} value={hand ?? ""}>
                              {handLabel(lang, hand)}
                            </option>
                          ),
                        )}
                      </select>
                      {scores.length > 0 && (
                        <select
                          name={`learn-preview-score-${e.id}`}
                          aria-label={"MusicXML - " + tr(e.title)}
                          value={e.score ?? ""}
                          onChange={(event) =>
                            editPreview(e.id, {
                              score: event.target.value || undefined,
                              hand: scoreHand(
                                preview.files[event.target.value],
                              ),
                            })
                          }
                        >
                          <option value="">MIDI</option>
                          {scores.map((path) => (
                            <option key={path} value={path}>
                              {path}
                            </option>
                          ))}
                        </select>
                      )}
                    </p>
                  ))}
                </details>
              ))}
            </>
          ) : !course || !pkg ? (
            <>
              <div className="learn-row">
                <h2>{w[0]}</h2>
                <button
                  type="button"
                  data-testid="learn-create-course-btn"
                  onClick={() => setBuilderOpen(true)}
                >
                  <Plus size={16} /> Create course
                </button>
                {picker(true)}
                {picker(false)}
              </div>
              {last && lastItem && (
                <section className="learn-hero">
                  <small>{tr(last.title)}</small>
                  <h2>{tr(lastItem.title)}</h2>
                  <div className="learn-row">
                    <button className="primary" onClick={() => void resume(last)}>
                      {w[1]} <ChevronRight size={16} />
                    </button>
                    {lastNextUnfinished && (
                      <button
                        onClick={() =>
                          void run(async () => {
                            const loaded = await loadCourse(last.id);
                            const target = all(loaded.course).find((item) => item.id === lastNextUnfinished.id);
                            if (target) await start(loaded, target);
                          })
                        }
                      >
                        {w[47]} · {tr(lastNextUnfinished.title)} <ChevronRight size={16} />
                      </button>
                    )}
                  </div>
                </section>
              )}
              <div className="learn-cards">
                {!courses.some((c) => c.id === "blues") && (
                  <article>
                    <div className="learn-cover">
                      <Music2 /> BLUES PIANO
                    </div>
                    <h3>From Zero to Improvisation</h3>
                    <small>
                      15 {w[26]} · {w[16]} 69 · {w[8]} 4
                    </small>
                    <button className="primary" onClick={() => void download()}>
                      {w[18]}
                    </button>
                  </article>
                )}
                {courses.map((c) => (
                  <article key={c.id}>
                    <div className="learn-cover">
                      <BookOpen />
                      {tr(c.title)}
                    </div>
                    {summary(c)}
                    <button
                      onClick={() =>
                        void run(async () => select(await loadCourse(c.id)))
                      }
                    >
                      {w[27]} <ChevronRight size={16} />
                    </button>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="learn-row">
                <button
                  onClick={() => {
                    setPkg(undefined);
                    setError("");
                  }}
                >
                  ‹ {w[0]}
                </button>
                <button onClick={() => void check()}>
                  {onlineReady ? "✓ " + w[14] : w[15]}
                </button>
              </div>
              <div className="learn-row">
                <h2>{tr(course.title)}</h2>
                <button
                  className="primary"
                  onClick={() => start(pkg, next(course), undefined, true)}
                >
                  {progress(course).current ? w[1] : w[2]}{" "}
                  <ChevronRight size={16} />
                </button>
              </div>
              {summary(course)}
              <nav>
                {[6, 7, 8, 9, 10].map((i) => (
                  <button
                    key={i}
                    aria-pressed={tab === i}
                    onClick={() => setTab(i)}
                  >
                    {w[i]}
                  </button>
                ))}
              </nav>
              {tab === 6 &&
                course.modules.map((m) => (
                  <details key={m.id} open={m.exercises.includes(next(course))}>
                    <summary>
                      {tr(m.title)}{" "}
                      <small>
                        {
                          m.exercises.filter((e) =>
                            complete(progress(course), e),
                          ).length
                        }{" "}
                        / {m.exercises.length}
                      </small>
                    </summary>
                    {m.exercises.map((e) => (
                      <button
                        key={e.id}
                        className="learn-entry"
                        onClick={() => start(pkg, e)}
                      >
                        {progress(course).manual?.[JSON.stringify(e.id)] ? "✓*" : complete(progress(course), e) ? "✓" : "○"}{" "}
                        {tr(e.title)}
                        <small>
                          {handLabel(lang, exerciseHand(course, e))} ·{" "}
                          {e.variants.map((v) => v.bpm).join(" / ")} BPM
                        </small>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </details>
                ))}
              {tab === 7 && (
                <>
                  <h3>{w[7]}</h3>
                  <p>{tr(course.guide)}</p>
                  <ol>
                    {course.modules.map((m) => (
                      <li key={m.id}>
                        <button onClick={() => start(pkg, m.exercises[0])}>
                          {tr(m.title)}
                        </button>
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {tab === 8 && (
                <div className="learn-row">
                  {course.backing.length === 0
                    ? "—"
                    : course.backing.map((v) => (
                        <button
                          key={v.midi}
                          onClick={() => start(pkg, undefined, v)}
                        >
                          <Music2 size={16} />
                          {v.bpm} BPM
                        </button>
                      ))}
                </div>
              )}
              {tab === 9 && (
                <>
                  <h3>{w[23]}</h3>
                  <p>{tr(course.guide)}</p>
                  {course.modules.map((m) => (
                    <details key={m.id}>
                      <summary>{tr(m.title)}</summary>
                      {m.exercises.map((e) => (
                        <section key={e.id}>
                          <h4>{tr(e.title)}</h4>
                          <p>{tr(e.instructions)}</p>
                        </section>
                      ))}
                    </details>
                  ))}
                </>
              )}
              {tab === 10 && (
                <div className="learn-analytics" data-testid="learn-analytics">
                  <div className="learn-kpi-grid">
                    <div className="learn-kpi-card">
                      <small>Streak</small>
                      <strong>{streakDays}d</strong>
                    </div>
                    <div className="learn-kpi-card">
                      <small>Passes (7d)</small>
                      <strong>{recentSummary.totalPasses}</strong>
                    </div>
                    <div className="learn-kpi-card">
                      <small>Pass rate (7d)</small>
                      <strong>{recentSummary.passRatePercent !== null ? `${recentSummary.passRatePercent}%` : "—"}</strong>
                    </div>
                    <div className="learn-kpi-card">
                      <small>Avg rhythm (7d)</small>
                      <strong>{recentSummary.avgRhythmPercent !== null ? `${recentSummary.avgRhythmPercent}%` : "—"}</strong>
                    </div>
                  </div>

                  <div className="learn-chart-box">
                    <small>Last 14 days activity ({courseHistory.length} recorded passes)</small>
                    <svg
                      viewBox="0 0 280 68"
                      className="learn-activity-chart"
                      role="img"
                      aria-label="14 day practice activity"
                    >
                      {dailyActivity.map((bucket, idx) => {
                        const x = idx * 20 + 3;
                        const totalH = bucket.passes > 0 ? Math.max(4, Math.round((bucket.passes / maxDailyPasses) * 44)) : 2;
                        const passH = bucket.passed > 0 ? Math.max(3, Math.round((bucket.passed / maxDailyPasses) * 44)) : 0;
                        return (
                          <g key={bucket.dateKey}>
                            <title>{`${bucket.label}: ${bucket.passed}/${bucket.passes} passed${bucket.avgRhythm !== null ? ` · ${bucket.avgRhythm}% rhythm` : ""}`}</title>
                            <rect
                              x={x}
                              y={48 - totalH}
                              width={13}
                              height={totalH}
                              rx={2}
                              fill={bucket.passes > 0 ? "#3c4d5b" : "#222b33"}
                            />
                            {passH > 0 && (
                              <rect
                                x={x}
                                y={48 - passH}
                                width={13}
                                height={passH}
                                rx={2}
                                fill="#70d2bc"
                              />
                            )}
                            {idx % 3 === 0 && (
                              <text x={x + 6.5} y={62} textAnchor="middle" fontSize="7.5" fill="#8999a8">
                                {bucket.label}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {weakItems.length > 0 && (
                    <div className="learn-weak-box">
                      <small>Focus next</small>
                      {weakItems.map((item) => (
                        <div key={item.exercise.id} className="learn-row">
                          <span>
                            <strong>{tr(item.exercise.title)}</strong>
                            {" · "}
                            <small>
                              {item.passRatePercent}% pass ({item.attempts})
                              {item.avgRhythmPercent !== null ? ` · ${item.avgRhythmPercent}% rhythm` : ""}
                            </small>
                          </span>
                          <button type="button" onClick={() => void start(pkg, item.exercise)}>
                            {w[2]}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {items.map((e) => (
                    <div key={e.id} className="learn-row">
                      <strong>{tr(e.title)}</strong>
                      <small>
                        {progress(course).manual?.[JSON.stringify(e.id)] ? "✓* · " : ""}
                        {w[40]} {attempt(progress(course), e, "wait")?.count ?? 0}/{e.repeats}
                        {e.variants.map((v) => (
                          <span key={v.midi}> · {v.bpm} BPM: {w[41]} {attempt(progress(course), e, "flow", v)?.count ?? 0}/{e.repeats}, {w[42]} {attempt(progress(course), e, "perform", v)?.count ?? 0}/{e.repeats}</span>
                        ))}
                      </small>
                    </div>
                  ))}
                  <small>✓* {w[11]}</small>
                </div>
              )}
            </>
          )}
        </fieldset>
      </dialog>
      {session && course && pkg && !show && (
        <aside
          className={"learn learn-panel" + (collapsed ? " mini" : "")}
          aria-label="Learn"
        >
          <header>
            <button title={w[22]} onClick={back}>
              <GraduationCap size={18} />
              {!collapsed && w[22]}
            </button>
            <button
              onClick={() => collapse(!collapsed)}
              aria-label={collapsed ? w[2] : w[17]}
            >
              {collapsed ? "‹" : "›"}
            </button>
          </header>
          <fieldset hidden={collapsed} disabled={busy}>
              {busy && <progress />}
              {error && <p role="alert">{error}</p>}
              <div
                className={
                  "learn-status " +
                  (learnStatus.midiConnected ? "connected" : "disconnected")
                }
                role="status"
                aria-live="polite"
              >
                <strong>{modeLabel}</strong>
                {learnStatus.mode !== "wait" && <span>♩ {displayBpm}</span>}
                <span className="learn-status-divider" aria-hidden="true">
                  ·
                </span>
                <span>
                  {learnStatus.midiConnected ? w[32] : w[33]}
                </span>
              </div>
              {ex ? (
                <>
                  <small>
                    {idx + 1} / {items.length}
                  </small>
                  <h2>{tr(ex.title)}</h2>
                  <strong
                    className="learn-hand"
                    data-hand={exerciseHand(course, ex)}
                  >
                    {handLabel(lang, exerciseHand(course, ex))}
                  </strong>
                  <div
                    className="learn-controls"
                    role="group"
                    aria-label={w[49]}
                  >
                    <button
                      aria-pressed={learnStatus.mode === "listen"}
                      onClick={() => choose("listen")}
                    >
                      {w[28]}
                    </button>
                    <button
                      aria-pressed={learnStatus.mode === "wait"}
                      onClick={() => choose("wait")}
                    >
                      {w[40]}
                    </button>
                    <button
                      aria-pressed={learnStatus.mode === "flow"}
                      onClick={() => choose("flow")}
                    >
                      {w[41]}
                    </button>
                    <button
                      aria-pressed={learnStatus.mode === "perform"}
                      onClick={() => choose("perform")}
                    >
                      {w[42]}
                    </button>
                  </div>
                  {!ex.manual && (
                    <RepeatControls
                      lang={lang}
                      autoRepeat={record.autoRepeat !== false}
                      soundCues={record.soundCues !== false}
                      seconds={seconds}
                      onRepeat={(autoRepeat) => {
                        if (!autoRepeat) cancelRepeat();
                        save({ ...latest.current, autoRepeat });
                      }}
                      onSound={(soundCues) => save({ ...latest.current, soundCues })}
                    />
                  )}
                  {!learnStatus.midiConnected && (
                    <div className="learn-midi-hint">
                      <small>{w[44]}</small>
                      <button
                        className="learn-connect"
                        onClick={() => sendLearnAction("connect")}
                      >
                        {w[31]}
                      </button>
                    </div>
                  )}
                  {!ex.manual && (
                    <LessonReview
                      key={`review:${course.id}:${ex.id}:${session.variant.midi}`}
                      lang={lang}
                      drilling={!!learnStatus.drilling}
                      modeKey={learnStatus.drilling ? "drill" : (activeMode ?? "none")}
                      onDrill={measure => {
                        cancelRepeat();
                        sendLearnAction("drill", { measure });
                      }}
                      onExit={() => sendLearnAction("exit-drill")}
                    />
                  )}
                  {learnStatus.mode !== "listen" && (
                    <small className="learn-criteria">
                      {ex.manual ? w[11] : learnStatus.mode === "wait"
                        ? w[50]
                        : resultThresholds?.rhythm !== null && resultThresholds
                          ? `${w[34]} ≥${resultThresholds.notes}% · ${w[35]} ≥${resultThresholds.rhythm}%`
                          : undefined}
                    </small>
                  )}
                  {(passResult || lessonComplete) && (
                    <div
                      className={
                        "learn-result " +
                        ((passResult?.success ?? lessonComplete)
                          ? "success"
                          : "retry")
                      }
                      role="status"
                      aria-live="polite"
                    >
                      <strong>
                        {passResult ? (passResult.success ? w[37] : w[38]) : w[51]}
                      </strong>
                      {(passResult?.notes !== undefined ||
                        (passResult?.rhythm !== undefined && !scoreWait)) && (
                        <div className="learn-result-metrics">
                          {passResult?.notes !== undefined && (
                            <span data-pass={passResult.notes >= (resultThresholds?.notes ?? 100)}>
                              {w[34]} <b>{Math.round(passResult.notes)}%</b>
                            </span>
                          )}
                          {passResult?.rhythm !== undefined && !scoreWait && (
                            <span data-pass={passResult.rhythm >= (resultThresholds?.rhythm ?? 100)}>
                              {w[35]} <b>{Math.round(passResult.rhythm)}%</b>
                            </span>
                          )}
                        </div>
                      )}

                      {lessonComplete && nextExercise && (
                        <button
                          className="learn-advance"
                          onClick={() => start(pkg, nextExercise)}
                        >
                          {w[47]} · {tr(nextExercise.title)}
                        </button>
                      )}
                      {lessonComplete && !nextExercise && (
                        <small className="learn-course-done">
                          {courseComplete ? w[48] : w[51]}
                        </small>
                      )}
                    </div>
                  )}
                  <section className="learn-progress" aria-label={w[16]}>
                    <div className="learn-progress-row learn-progress-wait">
                      <strong>{w[40]}</strong>
                      <span data-testid={activeMode === "wait" ? "learn-attempt-count" : undefined}>
                        {waitAttempt?.count ?? 0} / {ex.repeats}
                      </span>
                      <progress value={waitAttempt?.count ?? 0} max={ex.repeats} />
                    </div>
                    {activeMode !== "wait" && sortedVariants.map((variant) => {
                      const flow = attempt(activeProgress, ex, "flow", variant);
                      const perform = attempt(activeProgress, ex, "perform", variant);
                      return (
                        <div className="learn-progress-tempo" key={variant.midi}>
                          <button
                            aria-pressed={variant === displayVariant}
                            onClick={() => changeVariant(variant)}
                          >
                            {variant.bpm} BPM
                          </button>
                          <span>
                            {w[41]} <b data-testid={activeMode === "flow" && variant === displayVariant ? "learn-attempt-count" : undefined}>
                              {flow?.count ?? 0} / {ex.repeats}
                            </b>
                          </span>
                          <span>
                            {w[42]} <b data-testid={activeMode === "perform" && variant === displayVariant ? "learn-attempt-count" : undefined}>
                              {perform?.count ?? 0} / {ex.repeats}
                            </b>
                          </span>
                        </div>
                      );
                    })}
                    {practiceOnly && (
                      <div className="learn-progress-unmatched">
                        <span>{w[52]}</span>
                        <strong>{displayBpm} BPM</strong>
                      </div>
                    )}
                    {!ex.manual && !lessonComplete && ex.variants.length > 0 && (
                      <small className="learn-criteria">{w[54]}</small>
                    )}
                  </section>
                  {canAdvanceTarget && nextTargetMode && nextTargetVariant && (
                    <button
                      className="learn-advance"
                      onClick={() => startTarget(nextTargetMode, nextTargetVariant)}
                    >
                      {w[nextTargetMode === "flow" ? 41 : 42]} · {nextTargetVariant.bpm} BPM
                    </button>
                  )}
                  {manuallyComplete && <small className="learn-manual-done">✓* {w[53]}</small>}
                  {!lessonComplete && (
                    <button className="learn-manual" onClick={() => {
                      cancelRepeat();
                      setPassResult(undefined);
                      markManually();
                    }}>
                      {w[11]}
                    </button>
                  )}
                  {!ex.manual && (
                    <LessonCoach
                      ref={coach}
                      key={JSON.stringify([course.id, ex.id, session.variant.bpm])}
                      id={JSON.stringify([course.id, ex.id, session.variant.bpm])}
                      lang={lang}
                      bpm={session.variant.bpm}
                      hand={exerciseHand(course, ex) ?? "both"}
                      completedModes={completedModes}
                      onStart={(mode, hand, bpm) => {
                        coached.current = { mode, hand, bpm };
                        launch(mode, hand, bpm);
                      }}
                      onStop={resetCoach}
                    />
                  )}
                  <MidiShortcuts lang={lang} />
                  {tr(ex.instructions) && <p>{tr(ex.instructions)}</p>}
                  <div className="learn-row">
                    <button
                      disabled={idx <= 0}
                      onClick={() => start(pkg, items[idx - 1])}
                    >
                      ‹ {w[13]}
                    </button>
                    <button
                      disabled={idx >= items.length - 1}
                      onClick={() => start(pkg, items[idx + 1])}
                    >
                      {w[12]} ›
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h2>{w[8]}</h2>
                  {course.backing.map((v) => (
                    <button
                      key={v.midi}
                      aria-pressed={v === session.variant}
                      onClick={() => start(pkg, undefined, v)}
                    >
                      {v.bpm} BPM
                    </button>
                  ))}
                </>
              )}
              <div className="learn-row">
                {selector}
                <button onClick={exit}>{w[17]}</button>
              </div>
          </fieldset>
        </aside>
      )}
    </>
  );
}
