import { applicationBuildId } from "../pwa/urls";

export type Attempt = { count: number; method?: "manual" | "play" };
export type Progress = {
  current?: string;
  bpm?: number;
  seconds?: number;
  mode?: string;
  attempts: Record<string, Attempt>;
};
export type Journal = {
  last?: string;
  courses: Record<string, Progress>;
  language?: string;
  autoRepeat?: boolean;
  soundCues?: boolean;
};
export const attemptKey = (id: string, bpm: number) =>
  JSON.stringify([id, bpm]);
export function credit(
  previous: Attempt | undefined,
  target: number,
  success: boolean,
  manual = false,
): Attempt {
  const count = previous?.count ?? 0;
  if (!success || count >= target) return previous ?? { count };
  if (manual) return { count: target, method: "manual" };
  return count + 1 === target
    ? { count: target, method: "play" }
    : { count: count + 1 };
}

let db: Promise<IDBDatabase> | undefined;
function database() {
  return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("pianomotion-learn-progress", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("journal");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
export async function journal(value?: Journal): Promise<Journal> {
  const handle = await database();
  return new Promise((resolve, reject) => {
    const tx = handle.transaction("journal", value ? "readwrite" : "readonly");
    const store = tx.objectStore("journal");
    const req = value ? store.put(value, "local") : store.get("local");
    tx.oncomplete = () => resolve(value ?? req.result ?? { courses: {} });
    tx.onabort = () => reject(tx.error);
  });
}

export async function offlineReady() {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.active) return false;
  const worker = reg.active;
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const done = (ready: boolean) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(ready);
    };
    const timer = setTimeout(() => done(false), 20000);
    channel.port1.onmessage = (e) => done(e.data === true);
    worker.postMessage(
      { type: "CHECK_LEARN_OFFLINE", buildId: applicationBuildId() },
      [channel.port2],
    );
  });
}
