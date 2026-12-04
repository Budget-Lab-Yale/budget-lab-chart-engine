// Series palette construction. Lives below index.ts so the chart renderers that need it (pane.ts,
// figure.ts, marks/timeline.ts, marks/treemap.ts) import it without importing the entry point.
import { tblColorScale, rampScale, resolveColor, resolveColorOr } from "./palette";
import { TBL } from "./theme";
import { ownValue } from "../spec/own-key";
import { resolveSeriesGroups } from "../spec/series-groups";
import type { ChartSpec } from "../spec/types";
import type { TidyRow } from "../data/index";
import { SINGLE_SERIES_KEY } from "../spec/columns";

/** Options shared by every chart type's colour assignment; each mirrors a ChartSpec field. */
export interface ColorMapOptions {
  /** ChartSpec `palette`: `"extended"` gives slots 15+ computed hues (palette.ts `extendedHue`). */
  palette?: "extended" | undefined;
  /** ChartSpec `series_ramp`: a hue; the ramp series (`rampSeries`) take `rampScale` shades. */
  ramp?: string | undefined;
  /** ChartSpec `series_groups`, resolved (`seriesGroupColors`): member → its group's colour. A member
   *  takes that colour and no palette or ramp position. */
  groups?: Map<string, string> | undefined;
}

/** Member → resolved group colour for the members among `seriesNames` (a group's `color` through
 *  the palette, default `annotationDim`). Undefined without `series_groups`, so a caller passing it
 *  straight to `buildColorMap` changes nothing for a spec that has none. */
export function seriesGroupColors(spec: ChartSpec, seriesNames: readonly string[]): Map<string, string> | undefined {
  if (!spec.series_groups?.length) return undefined;
  const groupColors = spec.series_groups.map((g) => resolveColorOr(g.color, TBL.color.annotationDim));
  const out = new Map<string, string>();
  for (const [s, i] of resolveSeriesGroups(spec, seriesNames)) out.set(s, groupColors[i] as string);
  return out;
}

/** The series that take a `series_ramp` shade, in ramp order (lightest first): the palette order
 *  (`paletteOrder`, else `seriesNames`, plus any series it doesn't name), less every series with a
 *  `series_colors` entry. The one place that decides who takes a ramp position. */
function rampSeries(
  seriesNames: string[],
  seriesColorsCfg: Record<string, string> | undefined,
  paletteOrder: string[] | undefined,
): string[] {
  const order = paletteOrder ? [...paletteOrder, ...seriesNames.filter((s) => !paletteOrder.includes(s))] : seriesNames;
  return order.filter((s) => !resolveColor(ownValue(seriesColorsCfg, s)));
}

/** Series → colour. The palette is assigned BY POSITION, and `paletteOrder` (small multiples: the
 *  figure's full series list) decides whose position counts — see RenderOptions.paletteSeries.
 *  Absent, or a series it doesn't name, falls back to the position in `seriesNames`. With
 *  `opts.ramp`, the position is in `rampSeries` instead and the colour comes from `rampScale`.
 *  With `opts.groups`, members take their group colour and every position (palette or ramp) is
 *  counted over the other series only. */
export function buildColorMap(
  seriesNames: string[],
  seriesColorsCfg?: Record<string, string>,
  paletteOrder?: string[],
  opts?: ColorMapOptions,
): Map<string, string> {
  const groups = opts?.groups;
  if (groups?.size) {
    const free = buildColorMap(
      seriesNames.filter((s) => !groups.has(s)),
      seriesColorsCfg,
      paletteOrder?.filter((s) => !groups.has(s)),
      { ...opts, groups: undefined },
    );
    return new Map(seriesNames.map((s) => [s, groups.get(s) ?? (free.get(s) as string)]));
  }
  const m = new Map<string, string>();
  if (opts?.ramp) {
    const ramped = rampSeries(seriesNames, seriesColorsCfg, paletteOrder);
    const shades = ramped.length ? rampScale(opts.ramp, ramped.length) : [];
    for (const s of seriesNames) {
      m.set(s, resolveColor(ownValue(seriesColorsCfg, s)) || (shades[ramped.indexOf(s)] as string));
    }
    return m;
  }
  const order = paletteOrder ?? [];
  const palette = tblColorScale(Math.max(seriesNames.length, order.length), {
    extended: opts?.palette === "extended",
  });
  seriesNames.forEach((s, i) => {
    const override = resolveColor(ownValue(seriesColorsCfg, s));
    const at = order.indexOf(s);
    m.set(s, override || (palette[at >= 0 ? at : i] as string));
  });
  return m;
}

/** A small-multiples figure's series and their colours, resolved ONCE over every row of the figure
 *  (`seriesCol` is `columns.series`, resolved; none is the single series): `series_order` (filter and
 *  order) when set, else the order the rows first reach the series, and each series' colour by its
 *  position in that list. No title-selector accent: the caller applies it. renderFigure's figure-level
 *  legend and every pane (RenderOptions.paletteSeries) read this list, and the horizontal panes' narrow
 *  fallback (horizontal-panes.ts fallbackSpec) reads it too, so a series keeps its colour across the
 *  swap. */
export function figureSeriesColors(
  spec: ChartSpec,
  rows: readonly TidyRow[],
  seriesCol: string | null | undefined,
): { series: string[]; groups: Map<string, string> | undefined; colors: Map<string, string> } {
  const seen = new Set<string>();
  const encountered: string[] = [];
  for (const r of rows) {
    const s = seriesCol ? ((r[seriesCol] as string | undefined) ?? "") : SINGLE_SERIES_KEY;
    if (!seen.has(s)) {
      seen.add(s);
      encountered.push(s);
    }
  }
  const series = spec.series_order?.length ? spec.series_order.filter((s) => seen.has(s)) : encountered;
  const groups = seriesGroupColors(spec, series);
  const colors = buildColorMap(series, spec.series_colors, undefined, {
    palette: spec.palette,
    ramp: spec.series_ramp,
    groups,
  });
  return { series, groups, colors };
}
