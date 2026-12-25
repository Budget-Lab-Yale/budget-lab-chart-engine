// Point mark builder, shared by the `scatter` (numeric x) and `dotplot` (categorical x) chart
// types. Each datum is a marker at (x, y); COLOR encodes the `series` field and marker SHAPE
// encodes the independent `_shape` field (from columns.shape). The two channels are independent
// — point both at the same column for redundant color+shape encoding (the dot-plot default).
// The generic chrome (gridlines, axes, zero baseline) is added by assemblePlot.
import { Plot, d3 } from "../vendor";
import { markerSymbolForSeries, MARK_POINT_R, MARK_POINT_PANE_R } from "../theme";
import type { ChartSpec } from "../../spec/types";
import { dotsAt } from "./drawn-dots";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";
import { resolveSeriesGroups } from "../../spec/series-groups";
import { seriesBeneath } from "../../spec/controls";

/** Per-series horizontal dodge offset (px) for a categorical dot plot, centered on the band.
 *  Shared by the mark builder (to offset the markers) and the coordinated cursor (to place its
 *  dots/labels over the actual dodged points). Panes dodge slightly tighter than single charts. */
export function pointDodgeOffsets(seriesNames: string[], pane: boolean): Map<string, number> {
  const gap = pane ? 14 : 18;
  const mid = (seriesNames.length - 1) / 2;
  return new Map(seriesNames.map((s, i) => [s, (i - mid) * gap]));
}

/** How far a marker drawn with Plot's `symbol` at radius `r` reaches from its centre on each side
 *  (svg px, glyph only, no outline). Plot sizes a symbol to the area of a circle of radius `r`, so a
 *  circle reaches `r` everywhere while a triangle, diamond or star tip reaches past it. */
export interface MarkerReach {
  up: number;
  down: number;
  left: number;
  right: number;
  /** A circle: its reach is a disk of radius `up`. */
  round: boolean;
}

const D3_SYMBOLS: Record<string, unknown> = {
  square: d3.symbolSquare,
  triangle: d3.symbolTriangle,
  diamond: d3.symbolDiamond,
  star: d3.symbolStar,
  wye: d3.symbolWye,
  cross: d3.symbolCross,
};

export function symbolReach(symbol: string, r: number): MarkerReach {
  const type = D3_SYMBOLS[symbol];
  if (symbol === "circle" || type == null) return { up: r, down: r, left: r, right: r, round: true };
  // These symbols are drawn with moveTo/lineTo only, so their path is a list of vertices.
  const d = (d3.symbol as (t: unknown, size: number) => () => string)(type, r * r * Math.PI)();
  const pts = [...d.matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  return {
    up: Math.max(0, ...pts.map(([, y]) => -y)),
    down: Math.max(0, ...pts.map(([, y]) => y)),
    left: Math.max(0, ...pts.map(([x]) => -x)),
    right: Math.max(0, ...pts.map(([x]) => x)),
    round: false,
  };
}

/** The reach of the marker a point chart draws for a row keyed `key` in its symbol scale (every
 *  symbol it draws, the widest each way, when `key` is unknown), at the radius it draws in a pane
 *  or alone. */
export function pointMarkerReach(symbolScale: { domain: string[]; range: string[] } | undefined, key: string | undefined, r: number): MarkerReach {
  const symbols = !symbolScale ? ["circle"] : key != null && symbolScale.domain.includes(key) ? [symbolScale.range[symbolScale.domain.indexOf(key)]!] : symbolScale.range;
  const all = (symbols.length ? symbols : ["circle"]).map((s) => symbolReach(s, r));
  return {
    up: Math.max(...all.map((a) => a.up)),
    down: Math.max(...all.map((a) => a.down)),
    left: Math.max(...all.map((a) => a.left)),
    right: Math.max(...all.map((a) => a.right)),
    round: all.every((a) => a.round),
  };
}

export function buildPointMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const { xField, shapeField, shapeNames, shapeIsSeries } = ctx;

  // A shape channel is active when columns.shape resolved to a field. Without it, every point is
  // a single shape (Plot's default circle) and no symbol scale / shape legend is emitted.
  const hasShape = !!shapeField;

  // Symbol scale: distinct marker per shape value, in MARKER_SYMBOLS order. When shape encodes
  // the same field as color (redundant), key the domain off series identity so the chart symbols
  // line up with the combined legend's per-series symbols.
  let symbolScaleOpts: { domain: string[]; range: string[] } | undefined;
  if (hasShape) {
    const domain = (shapeIsSeries ? ctx.seriesNames : shapeNames) ?? shapeNames ?? [];
    symbolScaleOpts = {
      domain,
      // A pane takes each value's position in the FIGURE's list, the one the figure legend keys: the
      // series list when shape is the series (as line markers do), else the figure's shape list.
      range: domain.map((d, i) => markerSymbolForSeries(d, i, shapeIsSeries ? ctx.paletteSeries : ctx.paletteShapes)),
    };
  }

  // ONE list feeds the mark, the `data-series`/`data-shape` tagging and the hover point array, so
  // they cannot disagree about which row is the i-th marker. They used to be built from the
  // unfiltered rows while Plot rendered fewer markers than that, which silently shifted every
  // marker after a gap onto the wrong row — wrong legend dimming, wrong texture, wrong tooltip.
  // Two things drop a row, and both are legal author input, not errors:
  //   - a blank value (mirrored by `defined` in dotOpts below, kept there for Plot's own filtering)
  //   - a shape value the author left out of `shape_order`, hence out of the symbol domain
  // Both are mirrored by validateChartData's keyed-callout "drawn nowhere" rules
  // (src/spec/validate.ts), which refuse a `point:` callout keyed to a row this filter drops —
  // change both.
  const symbolDomain = symbolScaleOpts ? new Set(symbolScaleOpts.domain) : null;
  const drawn = data.filter(
    (d) => Number.isFinite(d._y) && (!symbolDomain || symbolDomain.has(d._shape ?? "")),
  );
  // `series_groups` members, and a series picker's grey picks (seriesBeneath), are drawn first,
  // beneath every other series' markers; the rows keep their order within each half. None: the data
  // order, unchanged.
  const beneath = seriesBeneath(spec);
  const groupMembers = resolveSeriesGroups(spec, [...new Set(drawn.map((d) => d.series))]);
  const members: ReadonlySet<string> | Map<string, number> = beneath.size ? new Set([...groupMembers.keys(), ...beneath]) : groupMembers;
  const rendered = members.size
    ? [...drawn.filter((d) => members.has(d.series)), ...drawn.filter((d) => !members.has(d.series))]
    : drawn;

  // Marker radius. Dot plots (and other faceted point panes) use a larger marker so the data
  // dots read close to the ~11px legend symbols; single-frame scatters stay a touch smaller.
  const r = ctx.pane ? MARK_POINT_PANE_R : MARK_POINT_R;

  // Categorical x (dotplot) with multiple series: dodge each series horizontally within its
  // category so markers sit side by side instead of stacking at the band center. Plot's `dx` is a
  // CONSTANT pixel offset per mark (not a per-datum channel), so we emit one dot mark PER SERIES,
  // each with its own constant `dx` centered on the category. Numeric scatter never dodges.
  const categorical = xField === "_xc";
  const seriesNames = ctx.seriesNames ?? [];
  const dodge = categorical && seriesNames.length > 1;

  const dotOpts = (extra: Record<string, unknown>): Record<string, unknown> => ({
    x: xField,
    y: "_y",
    fill: "series",
    ...(hasShape ? { symbol: shapeField } : {}),
    r,
    stroke: "#ffffff",
    strokeWidth: 1,
    defined: (d: PreparedRow) => Number.isFinite(d._y),
    // Truncated value axis (see assemblePaneResult's clip gate): an out-of-range point would
    // otherwise land outside the frame, or off the canvas entirely.
    ...(ctx.clipMarks ? { clip: true as const } : {}),
    ...extra,
  });

  // `taggedData` is the marker DOM order (data order, or per-series-concatenated when dodging) so
  // the post-render data-series tagging maps each <path>/<circle> to its color series correctly.
  const overlay: unknown[] = [];
  let taggedData: PreparedRow[];
  if (dodge) {
    const offsets = pointDodgeOffsets(seriesNames, !!ctx.pane);
    taggedData = [];
    // Each series keeps its dodge offset; the grey picks' marks are emitted first, beneath.
    const emitOrder = beneath.size ? [...seriesNames.filter((s) => beneath.has(s)), ...seriesNames.filter((s) => !beneath.has(s))] : seriesNames;
    emitOrder.forEach((s) => {
      const seriesData = rendered.filter((d) => d.series === s);
      if (!seriesData.length) return;
      overlay.push(Plot.dot(seriesData, dotOpts({ dx: offsets.get(s) ?? 0 })));
      taggedData.push(...seriesData);
    });
  } else {
    overlay.push(Plot.dot(rendered, dotOpts({})));
    taggedData = rendered;
  }

  // Categorical x (dotplot): DON'T override the x scale — use the adapter's BAND scale (the same
  // one bars use). A band scale divides the plot into equal, non-overlapping bands and Plot
  // centers each category's dot in its band, so the dodge center line sits at the band center and
  // the hover highlight (a uniform per-band region) lines up with the data. (A point scale, used
  // for connecting LINES, only insets the end categories slightly and would leave the end dots
  // off-center within equal bands.) Numeric scatter likewise uses the adapter's linear domain.

  // (Symbol scale is built above, before the data is filtered — the domain decides what renders.)

  // Tag each rendered marker with its COLOR series (DOM order == data order) so the color legend's
  // hover-dim / pin works exactly as it does for the other chart types. With a symbol channel Plot
  // renders the dots as <path>; without one, as <circle>.
  const selector = hasShape ? 'g[aria-label="dot"] path' : 'g[aria-label="dot"] circle';
  // Also tag data-shape so the shape legend can dim by shape value (only when shape ≠ color: a
  // distinct shape channel; for the redundant case data-series alone suffices).
  const tagShape = hasShape && !shapeIsSeries;
  const tagging = [
    {
      selector,
      seriesOrder: taggedData.map((d) => d.series),
      ...(tagShape ? { shapeOrder: taggedData.map((d) => d._shape ?? "") } : {}),
      // Categorical (dot plot): tag the category so the coordinated cursor can read the true
      // category centers from the markers (rotation-independent, unlike the axis labels).
      ...(categorical ? { categoryOrder: taggedData.map((d) => d._xc ?? "") } : {}),
    },
  ];

  return {
    underlay: [],
    overlay,
    tagging,
    dashedNames: new Set<string>(),
    ...(symbolScaleOpts ? { symbolScaleOpts } : {}),
    ...(hasShape && shapeNames ? { shapeNames } : {}),
    ...(shapeIsSeries ? { shapeIsSeries: true } : {}),
    pointOrder: taggedData,
    dots: dotsAt(taggedData, xField),
  };
}
