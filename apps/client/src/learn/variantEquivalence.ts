import { midiLoader } from "@handthesia/engine-ts";
import type { Variant } from "./types";

// Compare musical positions in beats. Tempo metadata and track names can differ.
const signatures = new WeakMap<Uint8Array, string>();
function signature(bytes: Uint8Array) {
  const cached = signatures.get(bytes);
  if (cached) return cached;
  const [header, , tracks] = midiLoader._smf_tracks(bytes);
  const division = new DataView(header.buffer, header.byteOffset, header.byteLength).getInt16(4);
  if (division <= 0) return;
  const notes: string[] = [];
  for (const events of tracks.values()) {
    for (const [tick, kind, event] of events) {
      if (kind !== "midi") continue;
      const status = event[0]! & 0xf0;
      if (status !== 0x90 && status !== 0x80) continue;
      const onset = status === 0x90 && event[2] !== 0;
      notes.push([tick / division, event[1], onset].join("/"));
    }
  }
  if (!notes.length) return;
  const result = notes.sort().join(",");
  signatures.set(bytes, result);
  return result;
}

export function equivalentVariant(files: Record<string, Uint8Array>, from: Variant, to: Variant) {
  const a = files[from.midi], b = files[to.midi];
  if (!a || !b) return false;
  if (a === b) return true;
  try {
    const source = signature(a);
    return !!source && source === signature(b);
  } catch {
    return false;
  }
}
