// What colour and texture a series' key takes, from what its filled marks were painted.
import type { SeriesHatch } from "./hatch";
import { tokens } from "../theme/tokens";

/** What a mark given `currentColor` is painted in: Plot writes no fill for it, and it takes the chart's text colour. */
export const PAGE_INK: string = tokens.structural.text_body;

/** The colours a series' marks were painted, each with the texture drawn over it, in the order met. `category`: those a
 *  `category_colors` entry gave. */
export interface SeriesPaint {
  own: Map<string, SeriesHatch | undefined>;
  category: Map<string, SeriesHatch | undefined>;
  /** All visible bar fills, including category overrides and empty fills, in category order. */
  bars?: PaintedBar[];
}

export interface PaintedBar {
  color: string;
  fillOpacity?: number;
  hatch?: SeriesHatch;
  stroke?: string;
  categoryKey?: string;
  position: number;
}

/** Each series' key, in one chart or over a figure's panes, whose one legend stands for them all: the one colour its marks
 *  were painted in, and that colour's texture. A category's own colour says nothing of the series unless the series has no
 *  other. A series painted in several colours is keyed in its series colour, and is left out of `colors`; one with a texture
 *  the chart does not draw over that colour is keyed by the first it does draw, so no key shows a texture that is nowhere. */
export function seriesKeys(
  panes: Array<Map<string, SeriesPaint>>,
  seriesColor: (series: string) => string | undefined,
): { colors: Map<string, string>; hatches: Map<string, SeriesHatch> } {
  const colors = new Map<string, string>();
  const hatches = new Map<string, SeriesHatch>();
  for (const series of new Set(panes.flatMap((p) => [...p.keys()]))) {
    const paints = panes.flatMap((p) => p.get(series) ?? []);
    const own = new Map(paints.flatMap((p) => [...p.own]));
    const painted = own.size ? own : new Map(paints.flatMap((p) => [...p.category]));
    const ground = painted.size === 1 ? [...painted.keys()][0] : seriesColor(series);
    const hatch = (ground == null ? undefined : painted.get(ground)) ?? [...painted.values()].find((h) => h);
    if (painted.size === 1) colors.set(series, ground!);
    else if (hatch && hatch.ground !== ground) colors.set(series, hatch.ground);
    if (hatch) hatches.set(series, hatch);
  }
  return { colors, hatches };
}
