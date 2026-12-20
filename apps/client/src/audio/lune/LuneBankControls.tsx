import { useEffect, useState, useSyncExternalStore } from "react";
import { releaseAssetUrl } from "../../pwa/urls.ts";
import type { LuneQuality } from "../../settings/types.ts";
import { cancelLuneDownload, getLuneStatus, loadLuneBank, removeLuneBank,
  resolveLuneQuality, subscribeLune } from "./bank.ts";

interface Props {
  quality: LuneQuality;
  onRemove: () => void;
}

// A selection from the landing screen owns its download beyond the life of
// the modal. Changing quality or pressing Cancel releases that request.
let preferencesLoad: AbortController | undefined;

export function LuneBankControls({ quality, onRemove }: Props) {
  const { status, progress, bank, error, persistent, fallback } = useSyncExternalStore(subscribeLune, getLuneStatus, getLuneStatus);
  useEffect(() => {
    // Preferences can be opened before a player is mounted.
    const current = getLuneStatus();
    if (current.requestedQuality === quality && current.status !== "idle") return;
    preferencesLoad?.abort();
    preferencesLoad = new AbortController();
    void loadLuneBank(quality, preferencesLoad.signal).catch(() => {});
  }, [quality]);
  const [removeError, setRemoveError] = useState(false);
  const full = (bank?.quality ?? resolveLuneQuality(quality)) === "full";
  const size = full ? "36.1 MB" : "21.8 MB";
  const remove = async () => {
    try {
      await removeLuneBank();
      onRemove();
    } catch { setRemoveError(true); }
  };
  return (
    <div style={{ display: "grid", gap: "0.35rem", fontSize: "0.8rem", color: "var(--muted, #9fac9f)" }}>
      <div role="status">
        {status === "loading" && "Preparing samples · "}
        {status === "cancelled" && "Cancelled · "}
        {status === "ready" && (persistent ? "Saved for offline use · " : "In memory only · ")}
        {full ? "Full" : "Compact"} · {size}
        {fallback && " · Full unavailable"}
        {error && <div role="alert">{error} {quality === "full" && "Choose Compact above to load fewer layers."}</div>}
        {removeError && <div role="alert">Could not remove the cached piano samples.</div>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
        {status === "loading" ? (
          <>
            <progress aria-label="Lune II Live preparation" value={progress} max={1} style={{ flex: 1 }} />
            <button type="button" onClick={cancelLuneDownload}>Cancel</button>
          </>
        ) : (
          <>
            {status !== "ready" && (
              <button type="button" onClick={() => void loadLuneBank(quality).catch(() => {})}>
                {status === "idle" ? "Load piano" : "Retry"}
              </button>
            )}
            <button type="button" onClick={() => void remove()}>Remove piano samples</button>
          </>
        )}
      </div>
      <a href={releaseAssetUrl("lune/NOTICE.txt").href} target="_blank" rel="noreferrer" style={{ color: "var(--mint, #a9d3bb)" }}>
        Open Grand · bitKlavier Grand · Detmold hall · CC BY 4.0 and MIT credits
      </a>
    </div>
  );
}
