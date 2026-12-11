export function getRibbonScrollLeft(playheadX: number, viewportWidth: number): number {
  return Math.max(0, playheadX - viewportWidth * 0.35);
}
