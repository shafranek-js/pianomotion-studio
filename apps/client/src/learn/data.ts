import { scoreHand } from "./scoreHand";
import { unzipArchiveEntries } from "../import/xmlDom";
import type { Course, Exercise, Package, Variant } from "./types";

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_FILES = 2_000;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const DB_NAME = "handthesia-learn-courses";
const DB_VERSION = 1;
const DB_STORE = "courses";
const OPFS_DIRECTORY = "learn-courses";

type StoredCourse = {
  id: string;
  course: Course;
  opfsFile?: string;
  files?: Record<string, Uint8Array>;
};

type DirectoryHandleLike = {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }>;
    getFile(): Promise<Blob>;
  }>;
  removeEntry(name: string): Promise<void>;
};

function fail(message: string): never {
  throw new Error(`Invalid course package: ${message}`);
}

function normalizePath(path: string): string {
  if (!path || path.includes("\0") || path.includes("\\") || path.startsWith("/") || /^[a-z]:/i.test(path)) {
    fail(`unsafe file path "${path}"`);
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) fail(`unsafe file path "${path}"`);
  return parts.join("/");
}

function courseId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(value);
}

function titleFromName(value: string): string {
  return value
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slug(value: string): string {
  const base = value.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  if (base && base.length <= 30 && /^[ -~]+$/.test(value)) return base;
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(value)) hash = Math.imul(hash ^ byte, 16777619);
  return (base.slice(0, 20) || "course") + "-" + (hash >>> 0).toString(36);
}

function validateTexts(value: unknown, label: string, allowEmpty = false): asserts value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be a language map`);
  const entries = Object.entries(value as Record<string, unknown>);
  if (!allowEmpty && !entries.length) fail(`${label} must contain at least one language`);
  for (const [language, text] of entries) {
    if (!/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(language) || typeof text !== "string") fail(`${label} has an invalid language entry`);
  }
}

function validateCourse(value: unknown, files: Record<string, Uint8Array>): Course {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("course must be an object");
  const course = value as Partial<Course>;
  if (!courseId(course.id)) fail("course id is invalid");
  if (typeof course.version !== "string" || !course.version.trim() || course.version.length > 80) fail("course version is invalid");
  validateTexts(course.title, "course title");
  validateTexts(course.guide, "course guide", true);
  if (!Array.isArray(course.modules) || course.modules.length === 0) fail("course must contain modules");
  if (!Array.isArray(course.backing)) fail("course backing must be an array");

  const references = new Set<string>();
  const moduleIds = new Set<string>();
  const exerciseIds = new Set<string>();
  const validateVariant = (variant: unknown, label: string): Variant => {
    if (!variant || typeof variant !== "object" || Array.isArray(variant)) fail(`${label} must be an object`);
    const item = variant as Partial<Variant>;
    if (!Number.isInteger(item.bpm) || (item.bpm ?? 0) < 1 || (item.bpm ?? 0) > 400) fail(`${label} has an invalid BPM`);
    if (typeof item.midi !== "string") fail(`${label} has no MIDI path`);
    const midi = normalizePath(item.midi);
    if (!/\.(?:mid|midi)$/i.test(midi)) fail(`${label} must reference a MIDI file`);
    if (!files[midi]) fail(`${label} references missing file "${midi}"`);
    references.add(midi);
    return { bpm: item.bpm as number, midi };
  };

  for (const [moduleIndex, rawModule] of course.modules.entries()) {
    if (!rawModule || typeof rawModule !== "object" || Array.isArray(rawModule)) fail(`module ${moduleIndex + 1} is invalid`);
    const module = rawModule as Course["modules"][number];
    if (!courseId(module.id) || moduleIds.has(module.id)) fail(`module ${moduleIndex + 1} has an invalid or duplicate id`);
    moduleIds.add(module.id);
    validateTexts(module.title, `module ${module.id} title`);
    if (!Array.isArray(module.exercises) || !module.exercises.length) fail(`module ${module.id} must have exercises`);
    for (const [exerciseIndex, rawExercise] of module.exercises.entries()) {
      if (!rawExercise || typeof rawExercise !== "object" || Array.isArray(rawExercise)) fail(`exercise ${module.id}/${exerciseIndex + 1} is invalid`);
      const exercise = rawExercise as Exercise;
      if (!courseId(exercise.id) || exerciseIds.has(exercise.id)) fail(`exercise ${module.id}/${exerciseIndex + 1} has an invalid or duplicate id`);
      exerciseIds.add(exercise.id);
      validateTexts(exercise.title, `exercise ${exercise.id} title`);
      validateTexts(exercise.instructions, `exercise ${exercise.id} instructions`, true);
      if (!Number.isInteger(exercise.repeats) || exercise.repeats < 1 || exercise.repeats > 100) fail(`exercise ${exercise.id} has invalid repeats`);
      if (!Array.isArray(exercise.variants) || exercise.variants.length === 0) fail(`exercise ${exercise.id} needs MIDI variants`);
      const bpms = new Set<number>();
      for (const variant of exercise.variants) {
        const checked = validateVariant(variant, `exercise ${exercise.id} variant`);
        if (bpms.has(checked.bpm)) fail(`exercise ${exercise.id} repeats BPM ${checked.bpm}`);
        bpms.add(checked.bpm);
      }
      if (exercise.score !== undefined) {
        if (typeof exercise.score !== "string") fail(`exercise ${exercise.id} score path is invalid`);
        const score = normalizePath(exercise.score);
        if (!/\.(?:musicxml|xml)$/i.test(score) || !files[score]) fail(`exercise ${exercise.id} references missing MusicXML "${score}"`);
        references.add(score);
      }
      if (exercise.hand !== undefined && !["left", "right", "both"].includes(exercise.hand)) fail(`exercise ${exercise.id} hand is invalid`);
      if (exercise.manual !== undefined && typeof exercise.manual !== "boolean") fail(`exercise ${exercise.id} manual flag is invalid`);
    }
  }
  const backingBpms = new Set<number>();
  const backingFiles = new Set<string>();
  for (const variant of course.backing) {
    const checked = validateVariant(variant, "backing track");
    if (backingBpms.has(checked.bpm) || backingFiles.has(checked.midi)) fail("backing tracks contain duplicate BPMs or files");
    backingBpms.add(checked.bpm);
    backingFiles.add(checked.midi);
  }
  return course as Course;
}

function validateFiles(files: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const entries = Object.entries(files);
  if (entries.length > MAX_FILES) fail("too many files");
  let total = 0;
  const normalized: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  const folded = new Set<string>();
  for (const [rawPath, data] of entries) {
    const path = normalizePath(rawPath);
    if (folded.has(path.toLocaleLowerCase("en-US"))) fail(`duplicate file path "${path}"`);
    folded.add(path.toLocaleLowerCase("en-US"));
    if (!(data instanceof Uint8Array)) fail(`file "${path}" is not binary data`);
    if (data.byteLength > MAX_FILE_BYTES) fail(`file "${path}" exceeds the per-file size limit`);
    total += data.byteLength;
    if (total > MAX_TOTAL_BYTES) fail("package exceeds the total size limit");
    normalized[path] = data;
  }
  return normalized;
}

function centralDirectoryNames(bytes: Uint8Array): { names: string[]; totalBytes: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const min = Math.max(0, bytes.byteLength - 65_557);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= min; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) fail("ZIP end record is missing");
  const count = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || offset === 0xffffffff || count > MAX_FILES + 1) fail("ZIP64 or oversized ZIP archives are unsupported");
  if (offset + directorySize > eocd) fail("ZIP central directory is invalid");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const names: string[] = [];
  let totalBytes = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) fail("ZIP central directory entry is invalid");
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > offset + directorySize || next > bytes.byteLength || uncompressedSize > MAX_FILE_BYTES || compressedSize > MAX_ARCHIVE_BYTES) fail("ZIP entry exceeds supported bounds");
    let name: string;
    try { name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)); }
    catch { fail("ZIP file name is not valid UTF-8"); }
    const directory = name.endsWith("/");
    const clean = normalizePath(directory ? name.slice(0, -1) : name);
    if (!directory) {
      totalBytes += uncompressedSize;
      if (totalBytes > MAX_TOTAL_BYTES) fail("ZIP contents exceed the total size limit");
      names.push(clean);
    }
    offset = next;
  }
  return { names, totalBytes };
}

function stripCommonRoot(input: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const paths = Object.keys(input);
  if (paths.length > 0 && paths.every(path => path.includes("/"))) {
    const first = paths[0].split("/")[0];
    if (paths.every(path => path.startsWith(`${first}/`))) {
      return Object.fromEntries(paths.map(path => [path.slice(first.length + 1), input[path]]));
    }
  }
  return input;
}

function courseFromManifest(manifest: unknown): unknown {
  return manifest && typeof manifest === "object" && "course" in manifest ? (manifest as { course: unknown }).course : manifest;
}

async function readManifest(file: File): Promise<unknown> {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())); }
  catch { fail("course.json is not valid UTF-8 JSON"); }
}

async function parseZip(file: File): Promise<Package> {
  if (file.size > MAX_ARCHIVE_BYTES) fail("ZIP archive exceeds the compressed size limit");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const declaredNames = centralDirectoryNames(bytes).names;
  const foldedNames = new Set<string>();
  let total = 0;
  for (const name of declaredNames) {
    const folded = name.toLocaleLowerCase("en-US");
    if (foldedNames.has(folded)) fail(`duplicate ZIP entry "${name}"`);
    foldedNames.add(folded);
  }
  let unpacked: Record<string, Uint8Array>;
  try {
    unpacked = unzipArchiveEntries(bytes, MAX_TOTAL_BYTES, {
      maxEntries: MAX_FILES + 1,
      maxEntryBytes: MAX_FILE_BYTES,
      filter: entryName => !entryName.endsWith("/"),
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  const original: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  for (const [rawPath, data] of Object.entries(unpacked)) {
    const path = normalizePath(rawPath);
    total += data.byteLength;
    if (data.byteLength > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES) fail("ZIP contents exceed supported size bounds");
    original[path] = data;
  }
  if (Object.keys(original).length !== declaredNames.length) fail("ZIP contains unsupported duplicate or directory entries");
  const contents = stripCommonRoot(original);
  const manifestPath = Object.keys(contents).find(path => path.toLowerCase() === "course.json");
  if (!manifestPath) fail("ZIP must contain course.json");
  let manifest: unknown;
  try { manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(contents[manifestPath])); }
  catch { fail("course.json is not valid UTF-8 JSON"); }
  delete contents[manifestPath];
  const courseValue = courseFromManifest(manifest);
  const files = validateFiles(contents);
  return { course: validateCourse(courseValue, files), files };
}

type FolderFile = { path: string; file: File };

function filePath(file: File): string {
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return normalizePath(relative || file.name);
}

function bpmFile(path: string): { stem: string; bpm: number } | undefined {
  const match = /^(.*?)[_-](\d{2,3})\s*BPM\.(?:mid|midi)$/i.exec(path);
  return match ? { stem: match[1], bpm: Number(match[2]) } : undefined;
}

function midiTempo(bytes: Uint8Array): number | undefined {
  if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== "MThd") return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(4, false);
  if (headerLength < 6 || 8 + headerLength > bytes.length) return undefined;
  const trackCount = view.getUint16(10, false);
  let position = 8 + headerLength;
  const readVlq = (end: number): number | undefined => {
    let value = 0;
    for (let count = 0; count < 4 && position < end; count++) {
      const byte = bytes[position++];
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    return undefined;
  };
  for (let track = 0; track < trackCount && position + 8 <= bytes.length; track++) {
    if (String.fromCharCode(...bytes.subarray(position, position + 4)) !== "MTrk") return undefined;
    const trackEnd = position + 8 + view.getUint32(position + 4, false);
    position += 8;
    if (trackEnd > bytes.length) return undefined;
    let runningStatus = 0;
    while (position < trackEnd) {
      if (readVlq(trackEnd) === undefined || position >= trackEnd) break;
      let status = bytes[position];
      if (status < 0x80) {
        if (runningStatus < 0x80 || runningStatus >= 0xf0) return undefined;
        status = runningStatus;
      } else {
        position++;
      }
      if (status === 0xff) {
        if (position >= trackEnd) break;
        const type = bytes[position++];
        const size = readVlq(trackEnd);
        if (size === undefined || position + size > trackEnd) break;
        if (type === 0x51 && size === 3) {
          const microsPerQuarter = (bytes[position] << 16) | (bytes[position + 1] << 8) | bytes[position + 2];
          if (microsPerQuarter > 0) return Math.round(60_000_000 / microsPerQuarter);
        }
        position += size;
        if (type === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) {
        const size = readVlq(trackEnd);
        if (size === undefined || position + size > trackEnd) break;
        position += size;
      } else if (status >= 0x80 && status <= 0xef) {
        runningStatus = status;
        const dataLength = (status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 1 : 2;
        if (position + dataLength > trackEnd) break;
        position += dataLength;
      } else {
        return undefined;
      }
    }
    position = trackEnd;
  }
  return undefined;
}

async function parseFolder(files: File[]): Promise<Package> {
  const rawEntries = files.map(file => ({ path: filePath(file), file }));
  const roots = rawEntries.map(({ path }) => path.split("/")[0]);
  const rootName = roots.length && roots.every(root => root === roots[0]) ? roots[0] : "Imported Course";
  const commonRoot = rawEntries.length > 0 && rawEntries.every(({ path }) => path.includes("/")) && roots.every(root => root === roots[0]);
  const entries: FolderFile[] = rawEntries.map(({ path, file }) => ({ path: commonRoot ? path.slice(roots[0].length + 1) : path, file }));
  if (entries.length > MAX_FILES) fail("too many files");
  const manifests = entries.filter(entry => entry.path.toLowerCase() === "course.json");
  if (manifests.length > 1) fail("folder contains duplicate course.json files");
  const seen = new Set<string>();
  let total = 0;
  const content: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  for (const { path, file } of entries) {
    const clean = normalizePath(path);
    const folded = clean.toLocaleLowerCase("en-US");
    if (seen.has(folded)) fail(`duplicate file path "${clean}"`);
    seen.add(folded);
    if (!/\.(?:mid|midi|musicxml|xml)$/i.test(clean)) continue;
    if (file.size > MAX_FILE_BYTES) fail(`file "${clean}" exceeds the per-file size limit`);
    total += file.size;
    if (total > MAX_TOTAL_BYTES) fail("package exceeds the total size limit");
    content[clean] = new Uint8Array(await file.arrayBuffer());
  }
  if (manifests.length === 1) {
    if (manifests[0].file.size > MAX_FILE_BYTES) fail("course.json exceeds the per-file size limit");
    total += manifests[0].file.size;
    if (total > MAX_TOTAL_BYTES) fail("package exceeds the total size limit");
    delete content[manifests[0].path];
    const manifest = courseFromManifest(await readManifest(manifests[0].file));
    const validatedFiles = validateFiles(content);
    return { course: validateCourse(manifest, validatedFiles), files: validatedFiles };
  }
  const paths = Object.keys(content);
  const lower = new Map(paths.map(path => [path.toLowerCase(), path]));
  const directories = new Map<string, Map<string, { midi: Variant[]; score?: string; title: string }>>();
  const backing: Variant[] = [];
  for (const path of paths) {
    const parts = path.split("/");
    const isBacking = parts.some(part => part.toLowerCase() === "backing_tracks");
    const fileName = parts[parts.length - 1];
    if (isBacking) {
      const parsed = bpmFile(fileName);
      if (parsed && /\.(?:mid|midi)$/i.test(fileName)) backing.push({ bpm: parsed.bpm, midi: path });
      continue;
    }
    const ext = /\.(?:mid|midi|musicxml|xml)$/i.exec(fileName)?.[0].toLowerCase();
    const directory = parts.slice(0, -1).join("/");
    const byName = directories.get(directory) ?? new Map<string, { midi: Variant[]; score?: string; title: string }>();
    directories.set(directory, byName);
    if (ext === ".musicxml" || ext === ".xml") {
      const base = fileName.replace(/\.(?:musicxml|xml)$/i, "");
      const exercise = byName.get(base) ?? { midi: [], title: titleFromName(base) };
      exercise.score = path;
      byName.set(base, exercise);
      continue;
    }
    const variant = bpmFile(fileName);
    const stem = variant?.stem ?? fileName.replace(/\.(?:mid|midi)$/i, "");
    const prefix = directory ? directory + "/" : "";
    const score = lower.get((prefix + stem + ".musicxml").toLowerCase()) ?? lower.get((prefix + stem + ".xml").toLowerCase());
    if (!/\.(?:mid|midi)$/i.test(fileName)) continue;
    const bpm = variant?.bpm ?? midiTempo(content[path]);
    if (!bpm || bpm < 1 || bpm > 400) fail(`could not detect a valid tempo in "${path}"`);
    const exercise = byName.get(stem) ?? { midi: [], title: titleFromName(stem) };
    exercise.midi.push({ bpm, midi: path });
    if (score) exercise.score = score;
    byName.set(stem, exercise);
  }

  const moduleEntries = [...directories.entries()].sort(([left], [right]) => left.localeCompare(right, "en")).map(([directory, exercises], index) => {
    const name = directory.split("/").at(-1) || rootName;
    const moduleId = `${String(index + 1).padStart(2, "0")}-${slug(name)}`;
    const items: Exercise[] = [];
    for (const [base, source] of [...exercises.entries()].sort(([a], [b]) => a.localeCompare(b, "en"))) {
      if (source.midi.length === 0) continue;
      source.midi.sort((a, b) => a.bpm - b.bpm);
      const score = source.score ?? lower.get(`${source.midi[0].midi.replace(/\.(?:mid|midi)$/i, ".musicxml").toLowerCase()}`);
      const id = `${moduleId}-${slug(base)}`;
      items.push({ id, title: { en: source.title }, instructions: {}, ...(score ? { score, hand: scoreHand(content[score]) } : {}), variants: source.midi, repeats: 1 });
    }
    return { id: moduleId, title: { en: titleFromName(name) }, exercises: items };
  }).filter(module => module.exercises.length > 0);
  if (!moduleEntries.length) fail("folder has no MIDI exercises");
  backing.sort((a, b) => a.bpm - b.bpm || a.midi.localeCompare(b.midi, "en"));
  const course: Course = {
    id: slug(rootName),
    version: "1.0.0",
    title: { en: titleFromName(rootName) || "Imported Course" },
    guide: {},
    modules: moduleEntries,
    backing,
  };
  const validatedFiles = validateFiles(content);
  return { course: validateCourse(course, validatedFiles), files: validatedFiles };
}

export async function parseCourse(files: File[]): Promise<Package> {
  if (!Array.isArray(files) || files.length === 0) fail("no files were selected");
  const archives = files.filter(file => file.name.toLowerCase().endsWith(".pmcourse"));
  if (archives.length > 1 || (archives.length === 1 && files.length !== 1)) fail("select one .pmcourse archive or one course folder");
  return archives.length ? parseZip(archives[0]) : parseFolder(files);
}

function randomToken(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID().replace(/-/g, "");
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

function encodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8_192) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 8_192, bytes.length)));
  }
  return btoa(binary);
}

function decodeBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const output = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) output[index] = binary.charCodeAt(index);
  return output;
}

function serializePackage(pkg: Package): Uint8Array {
  const encoded: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [path, bytes] of Object.entries(pkg.files)) encoded[path] = encodeBytes(bytes);
  return new TextEncoder().encode(JSON.stringify({ course: pkg.course, files: encoded }));
}

function deserializePackage(bytes: Uint8Array): Package {
  let parsed: { course?: unknown; files?: Record<string, unknown> };
  try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as typeof parsed; }
  catch { throw new Error("Stored course data is corrupted"); }
  if (!parsed || !parsed.files || typeof parsed.files !== "object" || Array.isArray(parsed.files)) throw new Error("Stored course data is corrupted");
  const files: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  for (const [path, encoded] of Object.entries(parsed.files)) {
    if (typeof encoded !== "string") throw new Error("Stored course data is corrupted");
    try { files[path] = decodeBytes(encoded); }
    catch { throw new Error("Stored course data is corrupted"); }
  }
  const checkedFiles = validateFiles(files);
  return { course: validateCourse(parsed.course, checkedFiles), files: checkedFiles };
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Course storage is unavailable in this browser"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: "id" });
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open course storage"));
    request.onsuccess = () => resolve(request.result);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Course storage transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Course storage transaction was aborted"));
  });
}

async function readRecord(db: IDBDatabase, id: string): Promise<StoredCourse | undefined> {
  const transaction = db.transaction(DB_STORE, "readonly");
  const done = transactionDone(transaction);
  const request = transaction.objectStore(DB_STORE).get(id) as IDBRequest<StoredCourse | undefined>;
  const record = await new Promise<StoredCourse | undefined>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not read course data"));
  });
  await done;
  return record;
}

async function opfsDirectory(): Promise<DirectoryHandleLike | undefined> {
  if (typeof navigator === "undefined") return undefined;
  const storage = navigator.storage as (StorageManager & { getDirectory?: () => Promise<DirectoryHandleLike> }) | undefined;
  if (!storage?.getDirectory) return undefined;
  try {
    const root = await storage.getDirectory();
    const directory = await (root as DirectoryHandleLike & { getDirectoryHandle(name: string, options: { create: boolean }): Promise<DirectoryHandleLike> }).getDirectoryHandle(OPFS_DIRECTORY, { create: true });
    return directory;
  } catch { return undefined; }
}

async function removeOpfsFile(directory: DirectoryHandleLike | undefined, name: string | undefined): Promise<void> {
  if (!directory || !name) return;
  try { await directory.removeEntry(name); } catch { /* Stale package files are harmless and can be collected later. */ }
}

export async function installCourse(pkg: Package): Promise<void> {
  if (!pkg || typeof pkg !== "object") fail("package is invalid");
  const files = validateFiles(pkg.files);
  const checkedCourse = validateCourse(pkg.course, files);
  const clean: Package = { course: checkedCourse, files };
  const db = await openDatabase();
  const directory = await opfsDirectory();
  let previous: StoredCourse | undefined;
  try { previous = await readRecord(db, checkedCourse.id); }
  catch (error) { db.close(); throw error; }
  const record: StoredCourse = { id: checkedCourse.id, course: checkedCourse };
  let stagedName: string | undefined;
  try {
    if (directory) {
      stagedName = `${randomToken()}.json`;
      const handle = await directory.getFileHandle(stagedName, { create: true });
      const writable = await handle.createWritable();
      await writable.write(serializePackage(clean));
      await writable.close();
      record.opfsFile = stagedName;
    } else {
      record.files = files;
    }
    const transaction = db.transaction(DB_STORE, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(DB_STORE).put(record);
    await done;
  } catch (error) {
    await removeOpfsFile(directory, stagedName);
    db.close();
    throw error;
  }
  db.close();
  if (previous?.opfsFile && previous.opfsFile !== stagedName) await removeOpfsFile(directory, previous.opfsFile);
}

export async function listCourses(): Promise<Course[]> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(DB_STORE, "readonly");
    const done = transactionDone(transaction);
    const request = transaction.objectStore(DB_STORE).getAll() as IDBRequest<StoredCourse[]>;
    const records = await new Promise<StoredCourse[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Could not list courses"));
    });
    await done;
    return records.map(record => record.course).sort((a, b) => (a.title.en ?? a.id).localeCompare(b.title.en ?? b.id, "en"));
  } finally { db.close(); }
}

export async function loadCourse(id: string): Promise<Package> {
  if (!courseId(id)) throw new Error("Invalid course id");
  const db = await openDatabase();
  let record: StoredCourse | undefined;
  try { record = await readRecord(db, id); }
  finally { db.close(); }
  if (!record) throw new Error(`Course "${id}" is not installed`);
  if (record.files) {
    const files = validateFiles(record.files);
    return { course: validateCourse(record.course, files), files };
  }
  if (!record.opfsFile || !/^[a-z0-9]+\.json$/i.test(record.opfsFile)) throw new Error("Stored course data is missing");
  const directory = await opfsDirectory();
  if (!directory) throw new Error("Offline course files are unavailable");
  try {
    const handle = await directory.getFileHandle(record.opfsFile);
    return deserializePackage(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
  } catch (error) {
    if (error instanceof Error && error.message === "Stored course data is corrupted") throw error;
    throw new Error("Offline course files are unavailable",{cause:error});
  }
}
