import { Download, FileMusic, Plus, Trash2 } from "lucide-react";
import { useState, type ChangeEvent } from "react";
import {
  buildCoursePackage,
  detectMidiBpm,
  exportCourseArchive,
  type CourseBuilderDraft,
  type CourseBuilderExerciseDraft,
  type CourseBuilderModuleDraft,
} from "./courseBuilder";
import { parseCourse } from "./data";
import type { LessonHand, Package } from "./types";

export interface CourseBuilderModalProps {
  language: string;
  onInstall: (pkg: Package) => Promise<void>;
  onCancel: () => void;
}

let uid = 1;
const nextId = (prefix: string) => `${prefix}-${uid++}`;

function createEmptyExercise(): CourseBuilderExerciseDraft {
  return {
    id: nextId("ex"),
    title: "",
    instructions: "",
    hand: "both",
    repeats: 3,
    variants: [],
  };
}

function createEmptyModule(index: number): CourseBuilderModuleDraft {
  return {
    id: nextId("mod"),
    title: `Module ${index}`,
    exercises: [createEmptyExercise()],
  };
}

function titleFromFilename(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function CourseBuilderModal({ language, onInstall, onCancel }: CourseBuilderModalProps) {
  const [title, setTitle] = useState("");
  const [guide, setGuide] = useState("");
  const [modules, setModules] = useState<CourseBuilderModuleDraft[]>(() => [createEmptyModule(1)]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const updateModule = (modId: string, updater: (mod: CourseBuilderModuleDraft) => CourseBuilderModuleDraft) => {
    setModules((prev) => prev.map((mod) => (mod.id === modId ? updater(mod) : mod)));
  };

  const updateExercise = (
    modId: string,
    exId: string,
    updater: (ex: CourseBuilderExerciseDraft) => CourseBuilderExerciseDraft,
  ) => {
    updateModule(modId, (mod) => ({
      ...mod,
      exercises: mod.exercises.map((ex) => (ex.id === exId ? updater(ex) : ex)),
    }));
  };

  const handleAddMidiFiles = async (modId: string, exId: string, event: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!fileList.length) return;
    setError("");

    const loaded = await Promise.all(
      fileList.map(async (file) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        return {
          id: nextId("var"),
          bpm: detectMidiBpm(bytes),
          filename: file.name,
          bytes,
        };
      }),
    );

    updateExercise(modId, exId, (ex) => {
      const usedBpms = new Set(ex.variants.map((v) => v.bpm));
      const adjusted = loaded.map((item) => {
        let bpm = item.bpm;
        while (usedBpms.has(bpm) && bpm < 300) bpm += 10;
        usedBpms.add(bpm);
        return { ...item, bpm };
      });
      return {
        ...ex,
        title: ex.title || titleFromFilename(loaded[0]!.filename),
        variants: [...ex.variants, ...adjusted],
      };
    });
  };

  const handleAttachScore = async (modId: string, exId: string, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    updateExercise(modId, exId, (ex) => ({
      ...ex,
      scoreFilename: file.name,
      scoreBytes: bytes,
    }));
  };

  const buildAndValidate = async (): Promise<{ pkg: Package; archive: Uint8Array }> => {
    const draft: CourseBuilderDraft = {
      title,
      guide,
      language,
      modules,
    };
    const built = buildCoursePackage(draft);
    const archive = exportCourseArchive(built);
    // Validate through the canonical importer so exported archives are guaranteed installable.
    const verified = await parseCourse([new File([new Uint8Array(archive)], `${built.course.id}.pmcourse`)]);
    return { pkg: verified, archive };
  };

  const handleInstallClick = async () => {
    setBusy(true);
    setError("");
    try {
      const { pkg } = await buildAndValidate();
      await onInstall(pkg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportClick = async () => {
    setBusy(true);
    setError("");
    try {
      const { pkg, archive } = await buildAndValidate();
      const blob = new Blob([new Uint8Array(archive)], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${pkg.course.id}.pmcourse`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="learn-builder" data-testid="learn-course-builder" aria-label="Course builder">
      <div className="learn-row">
        <h2>Create course (.pmcourse)</h2>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}

      <div className="learn-builder-meta">
        <label htmlFor="course-builder-title">
          <span>Course title</span>
          <input
            id="course-builder-title"
            name="courseTitle"
            type="text"
            placeholder="e.g. Hanon Warmups"
            value={title}
            maxLength={80}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
        </label>
        <label htmlFor="course-builder-guide">
          <span>Study guide (optional)</span>
          <textarea
            id="course-builder-guide"
            name="courseGuide"
            rows={2}
            placeholder="Short practice goals or instructions"
            value={guide}
            onChange={(event) => setGuide(event.currentTarget.value)}
          />
        </label>
      </div>

      {modules.map((mod, mIdx) => (
        <div key={mod.id} className="learn-builder-module">
          <div className="learn-row">
            <input
              name={`module-title-${mIdx}`}
              aria-label={`Module ${mIdx + 1} title`}
              type="text"
              value={mod.title}
              maxLength={80}
              onChange={(event) =>
                updateModule(mod.id, (current) => ({ ...current, title: event.currentTarget.value }))
              }
            />
            {modules.length > 1 && (
              <button
                type="button"
                aria-label="Remove module"
                onClick={() => setModules((prev) => prev.filter((item) => item.id !== mod.id))}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>

          {mod.exercises.map((ex, eIdx) => (
            <div key={ex.id} className="learn-builder-exercise">
              <div className="learn-builder-ex-grid">
                <input
                  name={`exercise-title-${mIdx}-${eIdx}`}
                  aria-label={`Exercise ${eIdx + 1} title`}
                  type="text"
                  placeholder={`Exercise ${eIdx + 1} title`}
                  value={ex.title}
                  maxLength={80}
                  onChange={(event) =>
                    updateExercise(mod.id, ex.id, (current) => ({ ...current, title: event.currentTarget.value }))
                  }
                />
                <select
                  name={`exercise-hand-${mIdx}-${eIdx}`}
                  aria-label={`Exercise ${eIdx + 1} hand`}
                  value={ex.hand}
                  onChange={(event) =>
                    updateExercise(mod.id, ex.id, (current) => ({
                      ...current,
                      hand: event.currentTarget.value as LessonHand,
                    }))
                  }
                >
                  <option value="both">Both hands</option>
                  <option value="right">Right hand</option>
                  <option value="left">Left hand</option>
                </select>
                <label className="learn-builder-inline">
                  <span>Repeats</span>
                  <input
                    name={`exercise-repeats-${mIdx}-${eIdx}`}
                    type="number"
                    min={1}
                    max={20}
                    value={ex.repeats}
                    onChange={(event) =>
                      updateExercise(mod.id, ex.id, (current) => ({
                        ...current,
                        repeats: Math.max(1, Math.min(20, Number(event.currentTarget.value) || 1)),
                      }))
                    }
                  />
                </label>
                {mod.exercises.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove exercise"
                    onClick={() =>
                      updateModule(mod.id, (current) => ({
                        ...current,
                        exercises: current.exercises.filter((item) => item.id !== ex.id),
                      }))
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>

              <div className="learn-row">
                <label className="learn-picker">
                  <FileMusic size={15} />
                  Add MIDI
                  <input
                    name={`exercise-midi-${mIdx}-${eIdx}`}
                    type="file"
                    multiple
                    accept=".mid,.midi"
                    onChange={(event) => void handleAddMidiFiles(mod.id, ex.id, event)}
                  />
                </label>
                <label className="learn-picker">
                  <Plus size={15} />
                  {ex.scoreFilename ? `Score: ${ex.scoreFilename}` : "Optional MusicXML"}
                  <input
                    name={`exercise-score-${mIdx}-${eIdx}`}
                    type="file"
                    accept=".musicxml,.xml"
                    onChange={(event) => void handleAttachScore(mod.id, ex.id, event)}
                  />
                </label>
              </div>

              {ex.variants.length > 0 && (
                <div className="learn-builder-variants">
                  {ex.variants.map((variant, vIdx) => (
                    <div key={variant.id} className="learn-builder-variant">
                      <span>{variant.filename}</span>
                      <input
                        name={`variant-bpm-${mIdx}-${eIdx}-${vIdx}`}
                        aria-label={`${variant.filename} BPM`}
                        type="number"
                        min={20}
                        max={300}
                        value={variant.bpm}
                        onChange={(event) => {
                          const nextBpm = Math.max(20, Math.min(300, Number(event.currentTarget.value) || 60));
                          updateExercise(mod.id, ex.id, (current) => ({
                            ...current,
                            variants: current.variants.map((item) =>
                              item.id === variant.id ? { ...item, bpm: nextBpm } : item,
                            ),
                          }));
                        }}
                      />
                      <small>BPM</small>
                      <button
                        type="button"
                        aria-label="Remove MIDI variant"
                        onClick={() =>
                          updateExercise(mod.id, ex.id, (current) => ({
                            ...current,
                            variants: current.variants.filter((item) => item.id !== variant.id),
                          }))
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={() =>
              updateModule(mod.id, (current) => ({
                ...current,
                exercises: [...current.exercises, createEmptyExercise()],
              }))
            }
          >
            <Plus size={15} /> Add exercise
          </button>
        </div>
      ))}

      <div className="learn-row">
        <button
          type="button"
          onClick={() => setModules((prev) => [...prev, createEmptyModule(prev.length + 1)])}
        >
          <Plus size={15} /> Add module
        </button>
        <button
          type="button"
          onClick={() => void handleExportClick()}
          disabled={busy}
          data-testid="course-builder-export-btn"
        >
          <Download size={15} /> Download .pmcourse
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => void handleInstallClick()}
          disabled={busy}
          data-testid="course-builder-install-btn"
        >
          Install into Learn
        </button>
      </div>
    </section>
  );
}
