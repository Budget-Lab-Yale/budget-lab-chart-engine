import type { PaintedBox } from "./callout-ink";

/** Match the stacked SVG pass: order full, unclipped rectangles in screen pixels, keep
 *  the last one, and shorten every other positive extent with a 0.5px floor. The floor
 *  can enlarge a smaller positive extent. Include zero and unpainted rows in the order. */
export function gappedStackBoxes(boxes: PaintedBox[], gap: number, horizontal: boolean): PaintedBox[] {
  if (!(gap > 0)) return boxes;
  const out = boxes.map(b => ({ ...b }));
  const groups = new Map<number, PaintedBox[]>();
  for (const b of out) {
    const key = Math.round((horizontal ? b.y0 : b.x0) * 100) / 100;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => horizontal ? a.x0 - b.x0 : a.y0 - b.y0);
    for (const b of group.slice(0, -1)) {
      if (horizontal && b.x1 > b.x0) b.x1 = b.x0 + Math.max(0.5, b.x1 - b.x0 - gap);
      if (!horizontal && b.y1 > b.y0) b.y1 = b.y0 + Math.max(0.5, b.y1 - b.y0 - gap);
    }
  }
  return out;
}
