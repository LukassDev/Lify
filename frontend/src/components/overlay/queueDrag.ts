export function queueDragCenter(startY: number, dy: number, scrollY: number, viewportHeight: number): number {
  const viewportY = Math.max(0, Math.min(viewportHeight, startY + dy));
  return scrollY + viewportY;
}

export function queueDropIndex(rowCenters: readonly number[], from: number, center: number): number {
  let to = from;
  while (to > 0 && center < rowCenters[to - 1]) to--;
  while (to < rowCenters.length - 1 && center > rowCenters[to + 1]) to++;
  return to;
}

export function queueAutoScrollSpeed(touchY: number, viewportHeight: number): number {
  const edgeSize = Math.min(72, viewportHeight / 3);
  if (edgeSize <= 0) return 0;
  const top = Math.max(0, edgeSize - touchY);
  const bottom = Math.max(0, touchY - (viewportHeight - edgeSize));
  // Pixels per second, increasing as the touch approaches the edge.
  return 960 * Math.max(-1, Math.min(1, (bottom - top) / edgeSize));
}
