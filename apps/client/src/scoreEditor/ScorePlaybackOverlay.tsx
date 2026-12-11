import { useEffect, useMemo, useRef } from "react";
import type { ScoreOverlayContext } from "riffscore";
import { getRibbonScrollLeft } from "../notation/ribbonFollow";
import type { ScorePreviewEvent, ScorePreviewPositionAnchor, ScorePreviewTransport } from "./scorePreview";
import styles from "./ScoreEditorPane.module.css";

interface ScorePlaybackOverlayProps extends ScoreOverlayContext {
  events: readonly ScorePreviewEvent[];
  transport: ScorePreviewTransport;
  onFollowControllerChange: (stop: ((resetScroll?: boolean) => void) | null) => void;
}

interface OnsetGroup {
  startSeconds: number;
  noteheads: Array<{ noteId: string; endSeconds: number }>;
  positionAnchors: ScorePreviewPositionAnchor[];
}

function groupNoteheadsByOnset(events: readonly ScorePreviewEvent[]): OnsetGroup[] {
  const grouped = new Map<number, {
    noteheads: Map<string, number>;
    positionAnchors: Map<string, ScorePreviewPositionAnchor>;
  }>();
  for (const event of events) {
    let group = grouped.get(event.startSeconds);
    if (!group) {
      group = { noteheads: new Map(), positionAnchors: new Map() };
      grouped.set(event.startSeconds, group);
    }
    const endSeconds = event.startSeconds + Math.max(0.04, event.durationSeconds);
    event.anchorNoteIds.forEach((noteId) => {
      group!.noteheads.set(noteId, Math.max(group!.noteheads.get(noteId) ?? 0, endSeconds));
    });
    if (event.positionAnchor) {
      const anchor = event.positionAnchor;
      group.positionAnchors.set(`${anchor.staffId}:${anchor.measureId}:${anchor.quant}`, anchor);
    }
  }
  return [...grouped.entries()]
    .map(([startSeconds, group]) => ({
      startSeconds,
      noteheads: [...group.noteheads].map(([noteId, endSeconds]) => ({ noteId, endSeconds })),
      positionAnchors: [...group.positionAnchors.values()],
    }))
    .filter((group) => group.noteheads.length > 0 || group.positionAnchors.length > 0)
    .sort((a, b) => a.startSeconds - b.startSeconds);
}

function findOnsetIndex(groups: readonly OnsetGroup[], elapsedSeconds: number): number {
  let low = 0;
  let high = groups.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (groups[middle]!.startSeconds <= elapsedSeconds) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function resolveGroupPoints(
  group: OnsetGroup | undefined,
  resolveAnchor: ScoreOverlayContext["resolveAnchor"],
): Array<{ noteId?: string; endSeconds?: number; x: number; y: number }> {
  if (!group) return [];
  const noteheadPoints = group.noteheads.flatMap(({ noteId, endSeconds }) => {
    const position = resolveAnchor({ noteId });
    return position ? [{ noteId, endSeconds, ...position }] : [];
  });
  if (noteheadPoints.length > 0) return noteheadPoints;
  return group.positionAnchors.flatMap((anchor) => {
    const position = resolveAnchor(anchor);
    return position ? [position] : [];
  });
}

function getCenterX(points: readonly { x: number }[]): number | null {
  if (points.length === 0) return null;
  return points.reduce((sum, point) => sum + point.x, 0) / points.length;
}

export function ScorePlaybackOverlay({
  events,
  transport,
  onFollowControllerChange,
  bounds,
  resolveAnchor,
}: ScorePlaybackOverlayProps) {
  const lineRef = useRef<SVGLineElement>(null);
  const ringsRef = useRef<SVGGElement>(null);
  const onsetGroups = useMemo(() => groupNoteheadsByOnset(events), [events]);

  useEffect(() => {
    const line = lineRef.current;
    const rings = ringsRef.current;
    if (!line || !rings) return;
    const scroller = line.closest<HTMLElement>(".riff-ScoreCanvas");
    const pointsByOnset = new Map<number, ReturnType<typeof resolveGroupPoints>>();
    const activeRings = new Map<string, { circle: SVGCircleElement; endSeconds: number }>();
    let previousOnset = -1;

    const pointsAt = (index: number) => {
      let points = pointsByOnset.get(index);
      if (!points) {
        points = resolveGroupPoints(onsetGroups[index], resolveAnchor);
        pointsByOnset.set(index, points);
      }
      return points;
    };

    let frameId: number | null = null;
    let stopped = false;
    const stopFollowing = (resetScroll = false) => {
      if (stopped) return;
      stopped = true;
      if (frameId !== null) cancelAnimationFrame(frameId);
      frameId = null;
      if (resetScroll && scroller) scroller.scrollTo({ left: 0, behavior: "instant" });
    };
    const update = () => {
      if (stopped) return;
      frameId = requestAnimationFrame(update);
      const elapsed = transport.getCurrentTime() - transport.startAt;
      const onsetIndex = findOnsetIndex(onsetGroups, elapsed);
      const current = onsetGroups[onsetIndex];
      if (!current) return;

      const currentX = getCenterX(pointsAt(onsetIndex));
      const next = onsetGroups[onsetIndex + 1];
      const nextX = next ? getCenterX(pointsAt(onsetIndex + 1)) : null;
      if (currentX !== null) {
        const progress = next ? (elapsed - current.startSeconds) / (next.startSeconds - current.startSeconds) : 0;
        const x = nextX === null ? currentX : currentX + (nextX - currentX) * progress;

        // Anchor the line using the same look-ahead as Performance → Ribbon.
        // RiffScore reports SVG units, while scrollLeft is in CSS pixels.
        const matrix = scroller ? rings.getScreenCTM() : null;
        if (scroller && matrix && scroller.scrollWidth > scroller.clientWidth) {
          const viewportX = scroller.getBoundingClientRect().left + scroller.clientLeft;
          const contentX = matrix.e + matrix.a * x - viewportX + scroller.scrollLeft;
          const target = Math.min(scroller.scrollWidth - scroller.clientWidth, getRibbonScrollLeft(contentX, scroller.clientWidth));
          if (Math.abs(scroller.scrollLeft - target) >= 0.5) scroller.scrollLeft = target;
        }
        line.style.transform = `translate3d(${x}px, 0, 0)`;
      }
      line.style.visibility = currentX === null ? "hidden" : "visible";

      for (const [id, ring] of activeRings) {
        if (ring.endSeconds > elapsed) continue;
        ring.circle.remove();
        activeRings.delete(id);
      }
      // Earlier notes can keep sounding when a new onset occurs on the other staff.
      for (let index = previousOnset + 1; index <= onsetIndex; index += 1) {
        for (const point of pointsAt(index)) {
          if (!point.noteId || point.endSeconds === undefined || point.endSeconds <= elapsed || activeRings.has(point.noteId)) continue;
          const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          circle.setAttribute("cx", String(point.x));
          circle.setAttribute("cy", String(point.y));
          circle.setAttribute("r", "7");
          rings.appendChild(circle);
          activeRings.set(point.noteId, { circle, endSeconds: point.endSeconds });
        }
      }
      previousOnset = onsetIndex;
    };
    onFollowControllerChange(stopFollowing);
    frameId = requestAnimationFrame(update);
    return () => {
      stopFollowing();
      onFollowControllerChange(null);
      rings.replaceChildren();
    };
  }, [onFollowControllerChange, onsetGroups, resolveAnchor, transport]);

  return (
    <g className="score-playback-overlay" pointerEvents="none" aria-hidden="true">
      <line
        ref={lineRef}
        className={styles.playhead}
        data-testid="score-playhead"
        x1={0}
        y1={bounds.y}
        x2={0}
        y2={bounds.y + bounds.height}
      />
      <g ref={ringsRef} className={styles.soundingNotes} />
    </g>
  );
}
