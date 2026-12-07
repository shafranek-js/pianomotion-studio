export interface EmbeddedFingeringSummary {
  /** Number of Note-On events preceded by an embedded finger or glissando marker (R1..R5, L1..L5, F1..F5, Rg, Lg). */
  fingerMarkerCount: number;
  /** Total Note-On events (velocity > 0) across all MIDI tracks. */
  totalNoteCount: number;
}

function readVlq(bytes: Uint8Array, offset: number, end: number): [number, number] | null {
  let value = 0;
  let idx = offset;
  for (let count = 0; count < 4; count += 1) {
    if (idx >= end) return null;
    const b = bytes[idx]!;
    idx += 1;
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) {
      return [value, idx];
    }
  }
  return null;
}

function isFingerOrGlissMarker(bytes: Uint8Array, start: number, length: number): boolean {
  if (length !== 2) return false;
  const c0 = bytes[start]!;
  const c1 = bytes[start + 1]!;
  // [F|R|L][1-5]
  if ((c0 === 0x46 || c0 === 0x52 || c0 === 0x4c) && c1 >= 0x31 && c1 <= 0x35) {
    return true;
  }
  // [R|L]g
  if ((c0 === 0x52 || c0 === 0x4c) && c1 === 0x67) {
    return true;
  }
  return false;
}

/**
 * Lightweight, zero-dependency Standard MIDI File scanner that counts embedded
 * fingering/glissando text meta markers (`0xFF 0x01`) attached to Note-On events.
 * Hand-only markers (`R` / `L`) are intentionally excluded so un-fingered
 * MusicXML/MuseScore imports do not trigger the embedded-fingering prompt.
 */
export function inspectEmbeddedFingering(input: ArrayBuffer | Uint8Array): EmbeddedFingeringSummary {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 14) {
    return { fingerMarkerCount: 0, totalNoteCount: 0 };
  }
  // Check "MThd"
  if (bytes[0] !== 0x4d || bytes[1] !== 0x54 || bytes[2] !== 0x68 || bytes[3] !== 0x64) {
    return { fingerMarkerCount: 0, totalNoteCount: 0 };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(4, false);
  if (headerLength < 6 || 8 + headerLength > bytes.length) {
    return { fingerMarkerCount: 0, totalNoteCount: 0 };
  }

  let fingerMarkerCount = 0;
  let totalNoteCount = 0;
  let offset = 8 + headerLength;

  while (offset + 8 <= bytes.length) {
    const isMTrk =
      bytes[offset] === 0x4d &&
      bytes[offset + 1] === 0x54 &&
      bytes[offset + 2] === 0x72 &&
      bytes[offset + 3] === 0x6b;
    const chunkLen = view.getUint32(offset + 4, false);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(chunkStart + chunkLen, bytes.length);
    offset = chunkStart + chunkLen;

    if (!isMTrk) continue;

    let j = chunkStart;
    let runningStatus = 0;
    let pendingFingerMarker = false;

    while (j < chunkEnd) {
      const delta = readVlq(bytes, j, chunkEnd);
      if (!delta) break;
      j = delta[1];
      if (j >= chunkEnd) break;

      const b = bytes[j]!;
      if (b === 0xff) {
        if (j + 1 >= chunkEnd) break;
        const metaType = bytes[j + 1]!;
        const lenRes = readVlq(bytes, j + 2, chunkEnd);
        if (!lenRes) break;
        const [metaLen, payloadStart] = lenRes;
        if (payloadStart + metaLen > chunkEnd) break;
        if (metaType === 0x01 && isFingerOrGlissMarker(bytes, payloadStart, metaLen)) {
          pendingFingerMarker = true;
        }
        j = payloadStart + metaLen;
        continue;
      }

      if (b === 0xf0 || b === 0xf7) {
        const lenRes = readVlq(bytes, j + 1, chunkEnd);
        if (!lenRes) break;
        const [sysexLen, payloadStart] = lenRes;
        if (payloadStart + sysexLen > chunkEnd) break;
        j = payloadStart + sysexLen;
        continue;
      }

      if ((b & 0x80) !== 0) {
        runningStatus = b;
        j += 1;
      }
      if (runningStatus === 0) break;

      const statusHigh = runningStatus & 0xf0;
      const dataBytes = statusHigh === 0xc0 || statusHigh === 0xd0 ? 1 : 2;
      if (j + dataBytes > chunkEnd) break;

      if (statusHigh === 0x90 && bytes[j + 1]! > 0) {
        totalNoteCount += 1;
        if (pendingFingerMarker) {
          fingerMarkerCount += 1;
          pendingFingerMarker = false;
        }
      }
      j += dataBytes;
    }
  }

  return { fingerMarkerCount, totalNoteCount };
}
