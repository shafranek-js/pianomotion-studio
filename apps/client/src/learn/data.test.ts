import { afterEach, describe, expect, it, vi } from "vitest";
import { zipSync } from "fflate";
import { installCourse, listCourses, loadCourse, parseCourse } from "./data";
import type { Course } from "./types";

function makeFile(path: string, value: string): File {
  const file = new File([value], path.split("/").at(-1) ?? "file.bin");
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
}

function makeBinaryFile(path: string, value: Uint8Array): File {
  const file = new File([value.slice().buffer as ArrayBuffer], path.split("/").at(-1) ?? "file.bin");
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
}

const archiveCourse: Course = {
  id: "sample-course",
  version: "1.0.0",
  title: { en: "Sample Course" },
  guide: {},
  modules: [{
    id: "module-one",
    title: { en: "Module One" },
    exercises: [{
      id: "exercise-one",
      title: { en: "Exercise One" },
      instructions: {},
      score: "module-one/exercise.musicxml",
      variants: [{ bpm: 40, midi: "module-one/exercise_40BPM.mid" }],
      repeats: 2,
    }],
  }],
  backing: [],
};

function archive(entries: Record<string, string>, name = "sample.pmcourse"): File {
  const zipped = zipSync(Object.fromEntries(Object.entries(entries).map(([path, value]) => [path, new TextEncoder().encode(value)])));
  return new File([zipped.slice().buffer as ArrayBuffer], name, { type: "application/zip" });
}

function installMemoryIndexedDb(): Map<string, unknown> {
  const records = new Map<string, unknown>();
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    close: vi.fn(),
    transaction: () => {
      const transaction: {
        oncomplete?: () => void;
        onerror?: () => void;
        onabort?: () => void;
        error?: Error;
        objectStore: () => {
          get: (id: string) => { result?: unknown; onsuccess?: () => void; onerror?: () => void };
          getAll: () => { result?: unknown[]; onsuccess?: () => void; onerror?: () => void };
          put: (record: { id: string }) => { onsuccess?: () => void; onerror?: () => void };
        };
      } = {
        objectStore: () => ({
          get: id => {
            const request: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              request.result = records.get(id);
              request.onsuccess?.();
              transaction.oncomplete?.();
            });
            return request;
          },
          getAll: () => {
            const request: { result?: unknown[]; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              request.result = [...records.values()];
              request.onsuccess?.();
              transaction.oncomplete?.();
            });
            return request;
          },
          put: record => {
            const request: { onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              records.set(record.id, record);
              request.onsuccess?.();
              transaction.oncomplete?.();
            });
            return request;
          },
        }),
      };
      return transaction;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: () => {
      const request: { result?: typeof database; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void; error?: Error } = { result: database };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  });
  return records;
}

afterEach(() => vi.unstubAllGlobals());

describe("learn course data", () => {
  it("groups folder MIDI tempo variants with their MusicXML score and backing tracks", async () => {
    const pkg = await parseCourse([
      makeFile("Blues_Piano/01_Rhythm/01_Quarter_Notes_40BPM.mid", "midi-40"),
      makeFile("Blues_Piano/01_Rhythm/01_Quarter_Notes_60BPM.mid", "midi-60"),
      makeFile("Blues_Piano/01_Rhythm/01_Quarter_Notes.musicxml", "<score-partwise />"),
      makeFile("Blues_Piano/Backing_Tracks/BT01_50BPM.mid", "backing"),
      makeFile("Blues_Piano/README.txt", "ignored separately"),
    ]);

    expect(pkg.course.id).toBe("blues-piano");
    expect(pkg.course.modules).toHaveLength(1);
    expect(pkg.course.modules[0].exercises[0]).toMatchObject({
      title: { en: "01 Quarter Notes" },
      score: "01_Rhythm/01_Quarter_Notes.musicxml",
      variants: [
        { bpm: 40, midi: "01_Rhythm/01_Quarter_Notes_40BPM.mid" },
        { bpm: 60, midi: "01_Rhythm/01_Quarter_Notes_60BPM.mid" },
      ],
    });
    expect(pkg.course.backing).toEqual([{ bpm: 50, midi: "Backing_Tracks/BT01_50BPM.mid" }]);
    expect(Object.keys(pkg.files)).toHaveLength(4);
  });

  it("loads and validates course.json from a .pmcourse ZIP", async () => {
    const pkg = await parseCourse([archive({
      "course.json": JSON.stringify(archiveCourse),
      "module-one/": "",
      "module-one/exercise_40BPM.mid": "midi",
      "module-one/exercise.musicxml": "<score-partwise />",
    })]);

    expect(pkg.course).toEqual(archiveCourse);
    expect(new TextDecoder().decode(pkg.files["module-one/exercise_40BPM.mid"])).toBe("midi");
  });

  it("uses course.json when importing a folder that already has a manifest", async () => {
    const pkg = await parseCourse([
      makeFile("Folder_Name/course.json", JSON.stringify(archiveCourse)),
      makeFile("Folder_Name/module-one/exercise_40BPM.mid", "midi"),
      makeFile("Folder_Name/module-one/exercise.musicxml", "<score-partwise />"),
    ]);
    expect(pkg.course).toEqual(archiveCourse);
    expect(Object.keys(pkg.files).sort()).toEqual(["module-one/exercise.musicxml", "module-one/exercise_40BPM.mid"].sort());
  });

  it("detects tempo from an untagged MIDI paired with MusicXML", async () => {
    const midi = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0,
      0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 11,
      0, 0xff, 0x51, 3, 7, 0xa1, 0x20, 0, 0xff, 0x2f, 0,
    ]);
    const pkg = await parseCourse([
      makeFile("Course/01_Basics/01_First_Song.musicxml", "<score-partwise />"),
      makeBinaryFile("Course/01_Basics/01_First_Song.mid", midi),
    ]);
    expect(pkg.course.modules[0].exercises[0]).toMatchObject({
      title: { en: "01 First Song" },
      score: "01_Basics/01_First_Song.musicxml",
      variants: [{ bpm: 120, midi: "01_Basics/01_First_Song.mid" }],
    });
  });

  it("rejects unsafe ZIP paths and broken manifest references", async () => {
    await expect(parseCourse([archive({
      "course.json": JSON.stringify(archiveCourse),
      "../outside.mid": "bad",
    })])).rejects.toThrow(/unsafe file path/);

    const broken = structuredClone(archiveCourse);
    broken.modules[0].exercises[0].variants[0].midi = "module-one/missing.mid";
    await expect(parseCourse([archive({
      "course.json": JSON.stringify(broken),
      "module-one/exercise.musicxml": "<score-partwise />",
    })])).rejects.toThrow(/references missing file/);
  });

  it("atomically installs to IndexedDB fallback and lists and reloads the package", async () => {
    installMemoryIndexedDb();
    const pkg = await parseCourse([archive({
      "course.json": JSON.stringify(archiveCourse),
      "module-one/exercise_40BPM.mid": "midi bytes",
      "module-one/exercise.musicxml": "<score-partwise />",
    })]);
    await installCourse(pkg);
    expect(await listCourses()).toEqual([archiveCourse]);
    expect(await loadCourse("sample-course")).toEqual(pkg);
  });

  it("rejects a ZIP archive whose actual decompressed stream exceeds the per-file limit despite forged headers", async () => {
    // 33 MiB of zeroes compresses to ~33 KiB, exceeding MAX_FILE_BYTES (32 MiB) when decompressed.
    const huge = new Uint8Array(33 * 1024 * 1024);
    const zipped = zipSync({
      "course.json": new TextEncoder().encode(JSON.stringify(archiveCourse)),
      "module-one/exercise_40BPM.mid": huge,
    });
    // Forge both local-header and central-directory uncompressed sizes to 10 bytes to simulate a zip-bomb header lie.
    const view = new DataView(zipped.buffer, zipped.byteOffset, zipped.byteLength);
    for (let offset = 0; offset + 30 <= zipped.byteLength; offset++) {
      const sig = view.getUint32(offset, true);
      if (sig === 0x04034b50 && view.getUint32(offset + 22, true) === huge.byteLength) {
        view.setUint32(offset + 22, 10, true);
      } else if (sig === 0x02014b50 && view.getUint32(offset + 24, true) === huge.byteLength) {
        view.setUint32(offset + 24, 10, true);
      }
    }
    const forged = new File([zipped.slice().buffer as ArrayBuffer], "bomb.pmcourse", { type: "application/zip" });
    await expect(parseCourse([forged])).rejects.toThrow(/exceeds maximum uncompressed/);
  });
});
