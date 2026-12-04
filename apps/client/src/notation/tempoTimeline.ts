import type { TempoChange } from "@handthesia/contracts";

export interface TempoSegment {
  readonly startSeconds: number;
  readonly startQuarters: number;
  readonly microsecondsPerQuarterNote: number;
}

const MICROSECONDS_PER_MINUTE = 60_000_000;
const MICROSECONDS_PER_SECOND = 1_000_000;
const ZERO_TIME_EPSILON = 1e-6;
const SAME_TIME_EPSILON = 1e-9;

function sanitizeFallbackBpm(fallbackBpm: number): number {
  if (!Number.isFinite(fallbackBpm) || fallbackBpm <= 0) {
    return 120;
  }
  return Math.max(1, Math.min(1000, fallbackBpm));
}

export class TempoTimeline {
  readonly segments: readonly TempoSegment[];

  private constructor(segments: readonly TempoSegment[]) {
    this.segments = segments;
  }

  static fromTempoMap(
    tempoMap?: readonly TempoChange[] | null,
    fallbackBpm = 120,
  ): TempoTimeline {
    const safeFallbackBpm = sanitizeFallbackBpm(fallbackBpm);
    const fallbackUsPerQuarter = MICROSECONDS_PER_MINUTE / safeFallbackBpm;

    if (!tempoMap || tempoMap.length === 0) {
      return new TempoTimeline([
        {
          startSeconds: 0,
          startQuarters: 0,
          microsecondsPerQuarterNote: fallbackUsPerQuarter,
        },
      ]);
    }

    const valid = tempoMap.filter(
      (entry) =>
        Number.isFinite(entry.timeSeconds) &&
        entry.timeSeconds >= 0 &&
        Number.isFinite(entry.microsecondsPerQuarterNote) &&
        entry.microsecondsPerQuarterNote > 0,
    );

    if (valid.length === 0) {
      return new TempoTimeline([
        {
          startSeconds: 0,
          startQuarters: 0,
          microsecondsPerQuarterNote: fallbackUsPerQuarter,
        },
      ]);
    }

    const sorted = [...valid].sort(
      (a, b) => a.timeSeconds - b.timeSeconds || a.eventOrdinal - b.eventOrdinal,
    );

    // Deduplicate simultaneous events, keeping the last event by eventOrdinal.
    const deduped: TempoChange[] = [];
    for (const ev of sorted) {
      const prev = deduped[deduped.length - 1];
      if (prev && Math.abs(ev.timeSeconds - prev.timeSeconds) <= SAME_TIME_EPSILON) {
        deduped[deduped.length - 1] = ev;
      } else {
        deduped.push(ev);
      }
    }

    const segments: TempoSegment[] = [];
    const first = deduped[0]!;
    let startIdx = 0;

    if (first.timeSeconds <= ZERO_TIME_EPSILON) {
      segments.push({
        startSeconds: 0,
        startQuarters: 0,
        microsecondsPerQuarterNote: first.microsecondsPerQuarterNote,
      });
      startIdx = 1;
    } else {
      segments.push({
        startSeconds: 0,
        startQuarters: 0,
        microsecondsPerQuarterNote: fallbackUsPerQuarter,
      });
    }

    for (let i = startIdx; i < deduped.length; i += 1) {
      const ev = deduped[i]!;
      const prev = segments[segments.length - 1]!;
      const dt = Math.max(0, ev.timeSeconds - prev.startSeconds);
      const dq = (dt * MICROSECONDS_PER_SECOND) / prev.microsecondsPerQuarterNote;
      segments.push({
        startSeconds: ev.timeSeconds,
        startQuarters: prev.startQuarters + dq,
        microsecondsPerQuarterNote: ev.microsecondsPerQuarterNote,
      });
    }

    return new TempoTimeline(segments);
  }

  get initialBpm(): number {
    return MICROSECONDS_PER_MINUTE / this.segments[0]!.microsecondsPerQuarterNote;
  }

  private findSegmentBySeconds(timeSeconds: number): TempoSegment {
    const segs = this.segments;
    if (segs.length === 1 || timeSeconds <= 0) {
      return segs[0]!;
    }
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid]!.startSeconds <= timeSeconds) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return segs[lo]!;
  }

  private findSegmentByQuarters(quarters: number): TempoSegment {
    const segs = this.segments;
    if (segs.length === 1 || quarters <= 0) {
      return segs[0]!;
    }
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid]!.startQuarters <= quarters) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return segs[lo]!;
  }

  secondsToQuarters(timeSeconds: number): number {
    if (!Number.isFinite(timeSeconds) || timeSeconds <= 0) {
      return 0;
    }
    const seg = this.findSegmentBySeconds(timeSeconds);
    return (
      seg.startQuarters +
      ((timeSeconds - seg.startSeconds) * MICROSECONDS_PER_SECOND) /
        seg.microsecondsPerQuarterNote
    );
  }

  quartersToSeconds(quarters: number): number {
    if (!Number.isFinite(quarters) || quarters <= 0) {
      return 0;
    }
    const seg = this.findSegmentByQuarters(quarters);
    return (
      seg.startSeconds +
      ((quarters - seg.startQuarters) * seg.microsecondsPerQuarterNote) /
        MICROSECONDS_PER_SECOND
    );
  }

  bpmAtSeconds(timeSeconds: number): number {
    const t = Number.isFinite(timeSeconds) && timeSeconds > 0 ? timeSeconds : 0;
    const seg = this.findSegmentBySeconds(t);
    return MICROSECONDS_PER_MINUTE / seg.microsecondsPerQuarterNote;
  }
}
