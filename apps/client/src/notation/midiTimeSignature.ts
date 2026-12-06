export interface TimeSignature {
  readonly beatsPerBar: number;
  readonly beatType: number;
}

export interface DetectedMidiTimeSignature extends TimeSignature {
  /** True when a valid 0xFF 0x58 Time Signature meta-event was found in the MIDI bytes. */
  readonly detected: boolean;
  /** Earliest tick where the time signature appeared. */
  readonly tick: number;
}

export type StaffTimeSignatureOverride =
  | "auto"
  | "2/4"
  | "3/4"
  | "4/4"
  | "6/8"
  | "3/8"
  | "2/2"
  | "5/4"
  | "7/8"
  | "12/8";

export interface StaffTimeSignatureOption {
  readonly value: StaffTimeSignatureOverride;
  readonly label: string;
}

export const STAFF_TIME_SIGNATURE_OPTIONS: readonly StaffTimeSignatureOption[] = [
  { value: "auto", label: "Auto" },
  { value: "2/4", label: "2/4" },
  { value: "3/4", label: "3/4" },
  { value: "4/4", label: "4/4" },
  { value: "6/8", label: "6/8" },
  { value: "3/8", label: "3/8" },
  { value: "2/2", label: "2/2" },
  { value: "5/4", label: "5/4" },
  { value: "7/8", label: "7/8" },
  { value: "12/8", label: "12/8" },
] as const;

export const DEFAULT_TIME_SIGNATURE: DetectedMidiTimeSignature = {
  beatsPerBar: 4,
  beatType: 4,
  detected: false,
  tick: 0,
};

const VALID_BEAT_TYPES = new Set([1, 2, 4, 8, 16, 32]);

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) >>> 0) +
    (bytes[offset + 1]! << 16) +
    (bytes[offset + 2]! << 8) +
    bytes[offset + 3]!
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readVlq(bytes: Uint8Array, offset: number, end: number): { value: number; next: number } | null {
  let value = 0;
  let pos = offset;
  for (let i = 0; i < 4; i += 1) {
    if (pos >= end) return null;
    const byte = bytes[pos++]!;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return { value, next: pos };
    }
  }
  return null;
}

function channelEventDataLength(status: number): number {
  const high = status & 0xf0;
  if (high === 0xc0 || high === 0xd0) return 1;
  if (high >= 0x80 && high <= 0xe0) return 2;
  return 0;
}

/**
 * Extracts the primary (earliest-tick) MIDI Time Signature meta-event (`0xFF 0x58`)
 * directly from Standard MIDI File bytes. Falls back to 4/4 (`detected: false`)
 * when bytes are absent, malformed, or omit a time signature event.
 */
export function extractMidiTimeSignature(
  midiBytes: ArrayBufferLike | Uint8Array | null | undefined,
): DetectedMidiTimeSignature {
  if (!midiBytes) return DEFAULT_TIME_SIGNATURE;
  const bytes = midiBytes instanceof Uint8Array ? midiBytes : new Uint8Array(midiBytes);
  if (bytes.length < 14) return DEFAULT_TIME_SIGNATURE;

  // Verify MThd header chunk
  if (
    bytes[0] !== 0x4d ||
    bytes[1] !== 0x54 ||
    bytes[2] !== 0x68 ||
    bytes[3] !== 0x64
  ) {
    return DEFAULT_TIME_SIGNATURE;
  }

  const headerLength = readUint32BE(bytes, 4);
  if (headerLength < 6 || 8 + headerLength > bytes.length) {
    return DEFAULT_TIME_SIGNATURE;
  }

  const trackCount = readUint16BE(bytes, 10);
  let pos = 8 + headerLength;

  let best: DetectedMidiTimeSignature | null = null;

  for (let t = 0; t < trackCount && pos + 8 <= bytes.length; t += 1) {
    const isMTrk =
      bytes[pos] === 0x4d &&
      bytes[pos + 1] === 0x54 &&
      bytes[pos + 2] === 0x72 &&
      bytes[pos + 3] === 0x6b;
    const chunkLen = readUint32BE(bytes, pos + 4);
    const chunkStart = pos + 8;
    const chunkEnd = Math.min(bytes.length, chunkStart + chunkLen);
    pos = chunkStart + chunkLen;
    if (!isMTrk) continue;

    let cursor = chunkStart;
    let tick = 0;
    let runningStatus = 0;

    while (cursor < chunkEnd) {
      const delta = readVlq(bytes, cursor, chunkEnd);
      if (!delta) break;
      tick += delta.value;
      cursor = delta.next;
      if (cursor >= chunkEnd) break;

      const statusByte = bytes[cursor]!;
      if (statusByte === 0xff) {
        runningStatus = 0;
        if (cursor + 2 > chunkEnd) break;
        const metaType = bytes[cursor + 1]!;
        const metaLen = readVlq(bytes, cursor + 2, chunkEnd);
        if (!metaLen) break;
        const dataStart = metaLen.next;
        const dataEnd = dataStart + metaLen.value;
        if (dataEnd > chunkEnd) break;

        if (metaType === 0x58 && metaLen.value >= 2) {
          const numerator = bytes[dataStart]!;
          const denomPower = bytes[dataStart + 1]!;
          const denominator = denomPower <= 5 ? 1 << denomPower : 0;
          if (
            numerator >= 1 &&
            numerator <= 16 &&
            VALID_BEAT_TYPES.has(denominator)
          ) {
            if (!best || tick < best.tick) {
              best = {
                beatsPerBar: numerator,
                beatType: denominator,
                detected: true,
                tick,
              };
            }
          }
        }
        cursor = dataEnd;
        if (metaType === 0x2f) break;
        continue;
      }

      if (statusByte === 0xf0 || statusByte === 0xf7) {
        runningStatus = 0;
        const sysexLen = readVlq(bytes, cursor + 1, chunkEnd);
        if (!sysexLen) break;
        cursor = sysexLen.next + sysexLen.value;
        continue;
      }

      let effectiveStatus = runningStatus;
      if ((statusByte & 0x80) !== 0) {
        effectiveStatus = statusByte;
        runningStatus = statusByte;
        cursor += 1;
      }
      const dataLen = channelEventDataLength(effectiveStatus);
      if (dataLen === 0 || cursor + dataLen > chunkEnd) break;
      cursor += dataLen;
    }

    if (best && best.tick === 0) {
      break;
    }
  }

  return best ?? DEFAULT_TIME_SIGNATURE;
}

export function parseTimeSignatureOverride(
  override: StaffTimeSignatureOverride,
): TimeSignature | null {
  if (override === "auto") return null;
  const parts = override.split("/");
  if (parts.length !== 2) return null;
  const beatsPerBar = Number.parseInt(parts[0]!, 10);
  const beatType = Number.parseInt(parts[1]!, 10);
  if (
    !Number.isFinite(beatsPerBar) ||
    !Number.isFinite(beatType) ||
    beatsPerBar < 1 ||
    beatsPerBar > 16 ||
    !VALID_BEAT_TYPES.has(beatType)
  ) {
    return null;
  }
  return { beatsPerBar, beatType };
}

export function resolveEffectiveTimeSignature(
  override: StaffTimeSignatureOverride,
  detected: TimeSignature,
): TimeSignature {
  return parseTimeSignatureOverride(override) ?? {
    beatsPerBar: detected.beatsPerBar,
    beatType: detected.beatType,
  };
}

/**
 * Returns the length of one written measure expressed in quarter notes.
 * Examples: 2/4 -> 2, 3/4 -> 3, 4/4 -> 4, 6/8 -> 3, 3/8 -> 1.5, 2/2 -> 4.
 */
export function quarterNotesPerBar(timeSignature: TimeSignature): number {
  const beats = Number.isFinite(timeSignature.beatsPerBar) && timeSignature.beatsPerBar > 0
    ? timeSignature.beatsPerBar
    : 4;
  const beatType = VALID_BEAT_TYPES.has(timeSignature.beatType) ? timeSignature.beatType : 4;
  return (beats * 4) / beatType;
}

export function formatTimeSignature(timeSignature: TimeSignature): string {
  return `${timeSignature.beatsPerBar}/${timeSignature.beatType}`;
}
