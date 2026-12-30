// Horizontal reference labels on lines, area edges, dots and stems. Geometry only, shared by the page,
// export and validate. A covered default searches along its own line; explicit positions never move.
import type { PxBox } from "./axes";
import { BAR_CLEAR } from "./bar-clear";
import { moveAcross } from "./line-label";
import { marksUnderLabel, type TickScene } from "./tick-marks";

export interface MarkLineLabel {
  box: PxBox;
  letters: PxBox[];
  held: boolean;
}

/** Uncovered labels stay byte-for-byte where they were. Covered defaults try -2, +2, -4, +4, ... px,
 *  taking the first place whose halo fits in the plot, is BAR_CLEAR px clear of data marks, and does
 *  not overlap a held, uncovered or already placed reference label. With none they stay and warn.
 *  A held label stays silently; covered still reports its geometry. Results follow the input's draw order. */
export function clearLineLabels(labels: MarkLineLabel[], scene: Omit<TickScene, "ticks" | "plates">): Array<{ shift: number; covered: boolean }> {
  const covers = (box: PxBox, letters: PxBox[]): boolean => marksUnderLabel({ ...box, letters }, scene, 0) != null;
  const on = labels.map((l) => covers(l.box, l.letters));
  const placed = labels.filter((l, i) => l.held || !on[i]).map((l) => l.box);
  const { x0, x1, y0, y1 } = scene.frame;
  return labels.map((l, i) => {
    if (l.held || !on[i]) return { shift: 0, covered: on[i]! };
    for (let d = 2; d <= x1 - x0; d += 2) for (const shift of [-d, d]) {
      const b = moveAcross(l.box, shift);
      if (b.x0 < x0 || b.x1 > x1 || b.y0 < y0 || b.y1 > y1) continue;
      const padded = { x0: b.x0 - BAR_CLEAR, x1: b.x1 + BAR_CLEAR, y0: b.y0 - BAR_CLEAR, y1: b.y1 + BAR_CLEAR };
      if (covers(b, [padded]) || placed.some((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1)) continue;
      placed.push(b);
      return { shift, covered: false };
    }
    placed.push(l.box);
    return { shift: 0, covered: true };
  });
}
