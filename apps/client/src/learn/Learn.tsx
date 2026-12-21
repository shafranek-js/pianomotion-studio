import {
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
} from "lucide-react";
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
  journal,
  credit,
  attemptKey,
  offlineReady,
  type Journal,
  type Progress,
} from "./progress";
import type { Course, Exercise, Package, Texts, Variant } from "./types";
import { languages, words } from "./labels";
import { exerciseHand, handLabel } from "./hands";
import { scoreHand } from "./scoreHand";
import "./learn.css";

const all = (c: Course) => c.modules.flatMap((m) => m.exercises);
const blank = (): Progress => ({ attempts: {} });
const empty: Journal = { courses: {} };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const complete = (p: Progress, e: Exercise) =>
  e.variants.some((v) => p.attempts[attemptKey(e.id, v.bpm)]?.method);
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
    window.addEventListener(LEARN_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(LEARN_STATUS_EVENT, onStatus);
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
  function mark(manual = false) {
    if (!course || !ex || !session || (!manual && ex.manual)) return;
    const key = attemptKey(ex.id, session.variant.bpm);
    const a = latest.current.courses[JSON.stringify(course.id)]?.attempts ?? {};
    update(course, {
      attempts: { ...a, [key]: credit(a[key], ex.repeats, true, manual) },
    });
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
      setShow(true);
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
    if (detail.success) mark();
    const j = latest.current;
    if (j.soundCues !== false) sendLearnAction(detail.success ? "success-cue" : "retry-cue");
    const saved = j.courses[JSON.stringify(course.id)]?.attempts[attemptKey(ex.id, session.variant.bpm)];
    if (saved?.method || j.autoRepeat === false || document.hidden || detail.loop) return;
    setSeconds(2);
    timers.current = [
      window.setTimeout(() => setSeconds(1), 1000),
      window.setTimeout(() => {
        cancelRepeat();
        sendLearnAction("repeat");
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
  function exit() {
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
      exit();
      await openLesson(
        localFile(p, variant.midi),
        e?.score ? localFile(p, e.score) : undefined,
        e ? exerciseHand(c, e) : undefined,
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
  const resume = (c: Course) =>
    run(async () => {
      const p = await loadCourse(c.id);
      await start(p, next(p.course), undefined, true);
    });
  const current =
    course && ex && session
      ? progress(course).attempts[attemptKey(ex.id, session.variant.bpm)]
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
  const nextTempo = ex?.variants
    .filter((v) => v.bpm > (session?.variant.bpm ?? 0))
    .sort((a, b) => a.bpm - b.bpm)[0];
  const nextExercise = idx >= 0 ? items[idx + 1] : undefined;
  const scoreWait = passResult?.mode === "wait";
  const lessonComplete = !!current?.method;
  const courseComplete =
    !!course && items.every((item) => complete(progress(course), item));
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
      setError("");
    }
  };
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
          {preview ? (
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
                {picker(true)}
                {picker(false)}
              </div>
              {last && (
                <section className="learn-hero">
                  <small>{tr(last.title)}</small>
                  <h2>{tr(next(last).title)}</h2>
                  <button className="primary" onClick={() => void resume(last)}>
                    {w[1]} <ChevronRight size={16} />
                  </button>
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
                        {complete(progress(course), e) ? "✓" : "○"}{" "}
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
              {tab === 10 &&
                items.map((e) => (
                  <div key={e.id} className="learn-row">
                    <strong>{tr(e.title)}</strong>
                    {e.variants.map((v) => {
                      const a =
                        progress(course).attempts[attemptKey(e.id, v.bpm)];
                      return (
                        <button key={v.midi} onClick={() => start(pkg, e, v)}>
                          {v.bpm} BPM · {a?.count ?? 0}/{e.repeats}{" "}
                          {a?.method === "manual" ? "✓*" : a?.method ? "✓" : ""}
                        </button>
                      );
                    })}
                  </div>
                ))}
              {tab === 10 && <small>✓* {w[11]}</small>}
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
          {!collapsed && (
            <fieldset disabled={busy}>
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
                      onClick={() => sendLearnAction("listen")}
                    >
                      {w[28]}
                    </button>
                    <button
                      aria-pressed={learnStatus.mode === "wait"}
                      onClick={() => sendLearnAction("practice")}
                    >
                      {w[29]}
                    </button>
                    <button
                      aria-pressed={learnStatus.mode === "perform"}
                      onClick={() => sendLearnAction("assess")}
                    >
                      {w[30]}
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
                  {learnStatus.mode !== "listen" && (
                    <small className="learn-criteria">
                      {ex.manual ? w[11] : learnStatus.mode === "wait" ? w[50] : w[36]}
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
                        {(passResult?.success ?? lessonComplete) ? w[37] : w[38]}
                      </strong>
                      {(passResult?.notes !== undefined ||
                        (passResult?.rhythm !== undefined && !scoreWait)) && (
                        <div className="learn-result-metrics">
                          {passResult?.notes !== undefined && (
                            <span data-pass={passResult.notes >= 90}>
                              {w[34]} <b>{Math.round(passResult.notes)}%</b>
                            </span>
                          )}
                          {passResult?.rhythm !== undefined && !scoreWait && (
                            <span data-pass={passResult.rhythm >= 80}>
                              {w[35]} <b>{Math.round(passResult.rhythm)}%</b>
                            </span>
                          )}
                        </div>
                      )}

                      {lessonComplete && nextTempo && (
                        <button
                          className="learn-advance"
                          onClick={() => start(pkg, ex, nextTempo)}
                        >
                          {w[46]} · {nextTempo.bpm} BPM
                        </button>
                      )}
                      {lessonComplete && !nextTempo && nextExercise && (
                        <button
                          className="learn-advance"
                          onClick={() => start(pkg, nextExercise)}
                        >
                          {w[47]} · {tr(nextExercise.title)}
                        </button>
                      )}
                      {lessonComplete && !nextTempo && !nextExercise && (
                        <small className="learn-course-done">
                          {courseComplete ? w[48] : w[51]}
                        </small>
                      )}
                    </div>
                  )}
                  <div className="learn-row">
                    {ex.variants.map((v) => (
                      <button
                        key={v.midi}
                        aria-pressed={v === session.variant}
                        onClick={() => start(pkg, ex, v)}
                      >
                        {v.bpm} BPM
                      </button>
                    ))}
                  </div>
                  <div className="learn-row">
                    {w[21]}
                    <strong>
                      {current?.count ?? 0} / {ex.repeats}
                    </strong>
                  </div>
                  <progress value={current?.count ?? 0} max={ex.repeats} />
                  {!lessonComplete && (
                    <button className="learn-manual" onClick={() => {
                      cancelRepeat();
                      setPassResult(undefined);
                      mark(true);
                    }}>
                      {w[11]}
                    </button>
                  )}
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
          )}
        </aside>
      )}
    </>
  );
}
