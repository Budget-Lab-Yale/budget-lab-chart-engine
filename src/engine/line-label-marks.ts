// Horizontal reference labels on lines, area edges, dots and stems. Geometry only, shared by the page,
// export and validate. A covered default searches along its own line; explicit positions never move.
import type { PxBox } from "./axes";
import { BAR_CLEAR } from "./bar-clear";
import { moveAcross } from "./line-label";
import { prepareMarkCoverage, type TickScene } from "./tick-marks";

export interface MarkLineLabel {
  box: PxBox;
  letters: PxBox[];
  held: boolean;
  /** Exact halo box of labelSide: bottom; supplied only when the author left the side unset. */
  opposite?: PxBox;
}

/** Uncovered labels stay byte-for-byte where they were. Covered defaults try -2, +2, -4, +4, ... px,
 *  taking the first place whose halo fits in the plot, is BAR_CLEAR px clear of data marks, and does
 *  not overlap reserved plot text or a held, uncovered or already placed reference label.
 *  With none, try the optional opposite box at 0, -2, +2, -4, +4, ... . Otherwise stay and warn.
 *  A held label stays silently; covered still reports its geometry. Results follow the input's draw order. */
export function clearLineLabels(labels: MarkLineLabel[], scene: Omit<TickScene, "ticks" | "plates">, texts: PxBox[] = []): Array<{ shift: number; covered: boolean; flipped?: boolean }> {
  const covers = prepareMarkCoverage(scene);
  const on = labels.map((l) => covers(l.letters));
  const placed = [...texts, ...labels.filter((l, i) => l.held || !on[i]).map((l) => l.box)];
  const { x0, x1, y0, y1 } = scene.frame;
  return labels.map((l, i) => {
    if (l.held || !on[i]) return { shift: 0, covered: on[i]! };
    const accepts = (b: PxBox): boolean => {
      if (b.x0 < x0 || b.x1 > x1 || b.y0 < y0 || b.y1 > y1) return false;
      const padded = { x0: b.x0 - BAR_CLEAR, x1: b.x1 + BAR_CLEAR, y0: b.y0 - BAR_CLEAR, y1: b.y1 + BAR_CLEAR };
      if (covers([padded]) || placed.some((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1)) return false;
      placed.push(b);
      return true;
    };
    for (const flipped of [false, true]) {
      const base = flipped ? l.opposite : l.box;
      if (!base) continue;
      if (flipped && accepts(base)) return { shift: 0, covered: false, flipped: true };
      for (let d = 2; d <= x1 - x0; d += 2) for (const shift of [-d, d]) {
        if (accepts(moveAcross(base, shift))) return { shift, covered: false, ...(flipped ? { flipped: true } : {}) };
      }
    }
    placed.push(l.box);
    return { shift: 0, covered: true };
  });
}
