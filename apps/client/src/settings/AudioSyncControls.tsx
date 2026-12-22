import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getAudioContext } from "../audio/audioContext.ts";
import {
  DEFAULT_OUTPUT, MAX_PROFILE_NAME, MAX_SYNC_MS, PROFILE_PREFIX, syncOutputKey, type AudioSync,
} from "../audio/audioSync.ts";
import { startCalibration } from "../audio/syncCalibration.ts";
import type { WebMidiStatus } from "../midi/types.ts";
import type { AppSettings } from "./types.ts";

const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" } as const;
const hint = { margin: 0, color: "var(--muted, #a1aab8)", lineHeight: 1.5 };

function Profiles({ sync, change }: { sync: AudioSync; change: (value: AudioSync) => void }) {
  const [name, setName] = useState("");
  const key = PROFILE_PREFIX + name.trim();
  const selected = sync.selectedProfile;
  const available = !!name.trim() && !Object.hasOwn(sync.offsetsMs, key);
  const save = (rename: boolean) => {
    if (!available) return;
    const offsetsMs = { ...sync.offsetsMs, [key]: sync.offsetsMs[selected || DEFAULT_OUTPUT] ?? 0 };
    if (rename) delete offsetsMs[selected];
    change({ selectedProfile: key, offsetsMs });
    setName("");
  };
  return <>
    <p style={hint}>This browser does not identify the output. Select a saved profile when switching devices.</p>
    <div style={row}>
      <label htmlFor="settings-sync-profile">Profile</label>
      <select id="settings-sync-profile" style={{ maxWidth: "100%" }} value={selected}
        onChange={event => change({ ...sync, selectedProfile: event.target.value })}>
        <option value="">Default output</option>
        {Object.keys(sync.offsetsMs).filter(id => id.startsWith(PROFILE_PREFIX)).map(id =>
          <option key={id} value={id}>{id.slice(PROFILE_PREFIX.length)}</option>)}
      </select>
      <input name="audio-sync-profile-name" aria-label="Profile name" placeholder="e.g. Bluetooth headphones" maxLength={MAX_PROFILE_NAME}
        style={{ minWidth: 0, maxWidth: "100%" }} value={name} onChange={event => setName(event.target.value)} />
      <button type="button" disabled={!available} onClick={() => save(false)}>Save as new</button>
      {selected && <>
        <button type="button" disabled={!available} onClick={() => save(true)}>Rename</button>
        <button type="button" onClick={() => {
          const offsetsMs = { ...sync.offsetsMs };
          delete offsetsMs[selected];
          change({ selectedProfile: "", offsetsMs });
        }}>Delete profile</button>
      </>}
    </div>
  </>;
}

function Calibration({ context, midiId, channel, trimMs }: {
  context: AudioContext;
  midiId: string | null;
  channel: number;
  trimMs: number;
}) {
  const trim = useRef(trimMs);
  useEffect(() => { trim.current = trimMs; }, [trimMs]);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState(false);
  const indicator = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!testing) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    const failed = () => {
      if (disposed) return;
      setError(true);
      setTesting(false);
    };
    void context.resume().then(() => {
      if (disposed) return;
      stop = startCalibration(context, midiId ? { deviceId: midiId, channel } : null,
        () => trim.current, active => {
          if (indicator.current) indicator.current.style.background = active ? "#fff" : "transparent";
        }, failed);
    }).catch(failed);
    return () => { disposed = true; stop?.(); };
  }, [testing, context, midiId, channel]);
  return <>
    <button type="button" aria-pressed={testing} onClick={() => { setError(false); setTesting(!testing); }}>
      {testing ? "Stop test" : midiId ? "Test flash and MIDI note" : "Test flash and click"}
    </button>
    <span ref={indicator} aria-hidden="true" style={{
      width: 23, height: 23, borderRadius: "50%", border: "2px solid var(--mint, #73d4bc)",
    }} />
    {error && <span role="alert">Test interrupted. Check the output and retry.</span>}
  </>;
}

function subscribeSinkChange(notify: () => void) {
  const context = getAudioContext();
  context.addEventListener("sinkchange", notify);
  return () => context.removeEventListener("sinkchange", notify);
}

export function AudioSyncControls({ settings, midiStatus, onChange }: {
  settings: AppSettings;
  midiStatus: WebMidiStatus | null;
  onChange: (value: AudioSync) => void;
}) {
  const [context] = useState(() => {
    try { return getAudioContext(); } catch { return null; }
  });
  const sync = settings.audioSync;
  const midi = settings.soundOutput === "webmidi";
  const midiId = settings.webMidiDeviceId ?? null;
  const key = useSyncExternalStore(context ? subscribeSinkChange : () => () => {},
    () => syncOutputKey(sync, context, midi, midiId),
    () => syncOutputKey(sync, null, midi, midiId));
  const trimMs = sync.offsetsMs[key] ?? 0;
  const setTrim = (ms: number) => onChange({ ...sync, offsetsMs: { ...sync.offsetsMs, [key]: ms } });
  const connected = !midi || (midiId && midiStatus?.activeDeviceId === midiId);
  return (
    <section aria-labelledby="audio-sync-title" style={{
      display: "grid", gap: "0.65rem", padding: "1rem", fontSize: "0.82rem", minWidth: 0,
      background: "var(--panel-raised, #21262d)", borderRadius: "0.5rem",
    }}>
      <h3 id="audio-sync-title" style={{ fontSize: "0.9rem", color: "var(--mint, #73d4bc)", margin: 0 }}>Audio Sync</h3>
      <p style={hint}>{midi ? "Manual timing for this MIDI device." : "Auto timing uses the browser’s output clock."}
        {" "}Adjust the display until the flash matches the sound. Positive values delay the picture. Saved locally for this output.</p>
      <div style={row}>
        <label htmlFor="settings-sync-offset">Display offset</label>
        <output htmlFor="settings-sync-offset">{trimMs > 0 ? "+" : ""}{trimMs} ms</output>
        <input id="settings-sync-offset" type="range" min={-MAX_SYNC_MS} max={MAX_SYNC_MS} step={1} value={trimMs}
          style={{ flex: "1 1 12rem", accentColor: "var(--mint, #73d4bc)" }}
          onChange={event => setTrim(Number(event.target.value))} />
        <button type="button" disabled={!trimMs} onClick={() => setTrim(0)}>Reset offset</button>
        {context && connected ?
          <Calibration key={key} context={context} midiId={midi ? midiId : null}
            channel={settings.webMidiChannel ?? 0} trimMs={trimMs} /> :
          <span>{context ? "Connect a MIDI output to test." : "Web Audio is unavailable."}</span>}
      </div>
      {(key === DEFAULT_OUTPUT || key.startsWith(PROFILE_PREFIX)) && <Profiles sync={sync} change={onChange} />}
    </section>
  );
}
