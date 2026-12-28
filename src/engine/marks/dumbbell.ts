// Dumbbell (connected dot plot) mark builder. Each category gets one dot per series joined by a
// connector "stem", so the GAP between series is the visual subject — for values that don't sum
// (e.g. current-law vs. static vs. collected effective rates), which a bar/stacked bar can't show.
//
// Structurally this is "point dots + one connector rule per category": it reuses the categorical
// band topology from bar.ts (orientation switch, horizontal left-gutter) and the dot rendering +
// per-series tagging idiom from point.ts. The generic chrome (value gridlines/axis, category
// labels for the vertical path) is added by assemblePlot; horizontal supplies its own y band +
// left-gutter category labels (signaled by yScaleOpts, exactly like horizontal bars).
import { Plot } from "../vendor";
import { TBL, TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT, TBL_MARGIN_TOP } from "../theme";
import { resolveColor } from "../palette";
import { minMax } from "../util";
import { ownValue } from "../../spec/own-key";
import { isHorizontalDumbbell } from "../../spec/dumbbell-orientation";
import { tblBandYAxis, FACETED_CAT_LABEL_PX, CAT_LABEL_CLASS } from "../axes";
import { LABEL_HALO } from "../assemble-plot";
import {
  ASIDE_EDGE_PAD,
  connectorWidth,
  dumbbellDotRadius,
  FILLED_STROKE_W,
  gapAsideRoom,
  gapHeaderLift,
  gapLabelBoxes,
  GAP_HEADER_LINE_HEIGHT,
  GAP_LABEL_PX,
  HOLLOW_STROKE_W,
  X_BAND,
  type GapLabelChart,
} from "./dumbbell-gap";
import { markerInk, type MarkerInk, type MarkerStyle } from "../marker-ink";
import {
  bandGutter,
  categoryBand,
  encounterCategories,
  fyCategoryBandLayer,
  HDUMBBELL_BAND_PADDING,
  HDUMBBELL_MARGIN_BOTTOM,
} from "./category-band";
import { valueTickExtraPx } from "../axes";
import { rowEmissionOrder } from "./emission-order";
import type { ChartSpec } from "../../spec/types";
import { dotsAt } from "./drawn-dots";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";

const DEFAULT_CONNECTOR = TBL.color.annotationDim; // subtle stem behind the dots
export { dumbbellDotRadius } from "./dumbbell-gap";
// classNames so a post-render pass / test can find the connector and gap-label marks precisely
// (the connector is a rule like a gridline; the gap label is text like the axis ticks).
const CONNECTOR_CLASS = "tbl-dumbbell-connector";
const GAP_LABEL_CLASS = "tbl-dumbbell-gap";
const GAP_HEADER_CLASS = "tbl-dumbbell-gap-header";
/** On the gap-label group when a horizontal row's label had to go above its row (gapLabelsLifted). */
const LIFTED_ATTR = "data-gap-lifted";

/** Whether a drawn horizontal dumbbell lifted any gap label above its row, which depends on the drawn
 *  scale. A fitted export asks a probe render, to leave those labels room (export-png.ts). */
export const gapLabelsLifted = (svg: Element): boolean => svg.querySelector(`[${LIFTED_ATTR}]`) != null;

/** The gap labels' Plot `render`: draws them where Plot would (at the pair's midpoint), then moves each
 *  to its box (dumbbell-gap.ts gapLabelBoxes) under the drawn scales. */
function placeGapLabels(chart: GapLabelChart) {
  type Scale = ((v: unknown) => number) & { bandwidth?: () => number };
  return (
    index: ArrayLike<number>,
    scales: { x: Scale; y: Scale },
    values: { x: ArrayLike<number>; y: ArrayLike<number> },
    dims: { width: number; height: number; marginLeft: number; marginRight: number; marginTop: number; marginBottom: number },
    context: unknown,
    next: (...args: unknown[]) => SVGGElement | null,
  ): SVGGElement | null => {
    const g = next(index, scales, values, dims, context);
    if (!g) return g;
    // A sectioned chart renders one row (fy facet) at a time.
    const drawn = Array.from(index);
    const labels = drawn.map((i) => chart.labels[i]!);
    const aside = chart.aside && !chart.horizontal ? { ...chart.aside, levels: drawn.map((i) => chart.aside!.levels[i]!) } : chart.aside;
    const rowY = new Map(drawn.map((i) => [chart.labels[i]!.cat, values.y[i]!]));
    // Plot adds half the band to the group's transform, so a column's centre is offset back by it.
    const halfBand = chart.horizontal ? 0 : (scales.x.bandwidth?.() ?? 0) / 2;
    const boxes = gapLabelBoxes({ ...chart, labels, ...(aside ? { aside } : {}) }, {
      value: chart.horizontal ? scales.x : scales.y,
      centre: chart.horizontal ? (cat) => rowY.get(cat)! : (cat) => scales.x(cat) + halfBand,
      frame: { x0: dims.marginLeft, x1: dims.width - dims.marginRight, y0: dims.marginTop, y1: dims.height - dims.marginBottom },
      marginRight: dims.marginRight,
    });
    g.querySelectorAll("text").forEach((el, j) => el.setAttribute("transform", `translate(${boxes[j]!.x - halfBand},${boxes[j]!.y})`));
    if (boxes.some((b) => !b.onRow)) g.setAttribute(LIFTED_ATTR, "");
    return g;
  };
}

export function buildDumbbellMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const { xField, colors } = ctx;
  const catField = xField; // "_xc" for the categorical axis
  const seriesNames = ctx.seriesNames ?? [];
  // Orientation defaults to horizontal (categories on screen-y) — long income-group labels read
  // best down the left gutter.
  const horizontal = isHorizontalDumbbell(spec);
  const catFont = horizontal ? FACETED_CAT_LABEL_PX : TBL.size.axis;
  const r = dumbbellDotRadius(spec);

  // Category (band) domain in data-encounter order — declaration/`category_order` is authoritative
  // (the pane already sorted dataInScope by category order upstream).
  const categories = encounterCategories(data, catField);

  // --- Sections (horizontal only) — the fy-facet topology, placement and headers of horizontal
  // bars, composed by the same category-band.ts helpers. ---
  const band = categoryBand(data, catField, categories, spec, horizontal);
  const { sectioned, bandDomain } = band;

  // --- Marker styling, per series. The INK comes from marker-ink.ts, which the legend/tooltip/export
  // icons read too, so a key cannot describe a different middle from the dot it names — a hollow end
  // is a HOLE (the stem shows through) and only the shared description says so. The WIDTH stays here:
  // it belongs to this chart's geometry, not to the ink.
  const markerOf = (s: string): MarkerStyle => ownValue(spec.series_marker, s) ?? "filled";
  const seriesColor = (s: string): string => colors.get(s) || TBL.color.blue;
  const inkFor = (s: string): MarkerInk => markerInk(markerOf(s), seriesColor(s));
  const fillFor = (s: string): string => inkFor(s).fill;
  const strokeFor = (s: string): string => inkFor(s).stroke;
  const strokeWidthFor = (s: string): number => (markerOf(s) === "hollow" ? HOLLOW_STROKE_W : FILLED_STROKE_W);

  // --- Connector stems: per category, span min→max of that category's present dots ---
  // A single dot (or exactly-coincident dots) has no gap to span, so no stem is drawn there.
  const conn = categories
    .map((cat) => {
      const vals = data
        .filter(
          (d) =>
            (d as unknown as Record<string, unknown>)[catField] === cat &&
            Number.isFinite(d._y as number),
        )
        .map((d) => d._y as number);
      const [lo, hi] = vals.length ? minMax(vals) : [0, 0];
      return { cat, lo, hi, n: vals.length };
    })
    .filter((c) => c.n >= 2 && c.lo !== c.hi);

  const connCfg = spec.connector ?? {};
  const connColor = connCfg.color ? resolveColor(connCfg.color) ?? DEFAULT_CONNECTOR : DEFAULT_CONNECTOR;
  const connWidth = connectorWidth(spec);
  const connDash =
    connCfg.style === "dashed" ? "5 3" : connCfg.style === "dotted" ? "1 3" : undefined;
  // Category-axis binding. Sectioned horizontal puts each category on an `fy` facet row with a
  // single inner-y slot — the bar section topology, section gaps included.
  // Otherwise the category is the plain band (y for horizontal, x for vertical). Sections and
  // small-multiples panes both want `fy`, so they are mutually exclusive (sectioned → no panes).
  const SINGLE_SLOT = "_v";
  const bandBind = (field: string): Record<string, unknown> =>
    sectioned ? { fy: field, y: () => SINGLE_SLOT } : horizontal ? { y: field } : { x: field };

  // Truncated value axis (see assemblePaneResult's clip gate): clip the dots + stems to the frame.
  // Reachable here more easily than on other types, because a dumbbell fits its data instead of
  // forcing a zero baseline, so an author-set yAxisPolicy min/max is ordinary. Gap labels stay
  // unclipped: one is drawn only when both its dots are on the axis (dumbbell-gap.ts), whole.
  const clipOpt = ctx.clipMarks ? { clip: true as const } : {};

  const connOpts = {
    stroke: connColor,
    strokeWidth: connWidth,
    className: CONNECTOR_CLASS,
    ...(connDash ? { strokeDasharray: connDash } : {}),
    ...clipOpt,
  };

  const underlay: unknown[] = [];
  if (conn.length) {
    underlay.push(
      horizontal
        ? Plot.ruleY(conn, { ...bandBind("cat"), x1: "lo", x2: "hi", ...connOpts })
        : Plot.ruleX(conn, { x: "cat", y1: "lo", y2: "hi", ...connOpts }),
    );
  }

  // --- Dots: one mark, all series; per-datum fill/stroke keyed off each series' marker style. ---
  // Filter to finite values, then draw in SERIES order (series-major, category order within) so the
  // z-order is consistent everywhere: the first series is drawn first (bottom), the last on top —
  // regardless of the incoming row grouping. Keeps overlapping dots stacked the same in every
  // category. The tagging DOM order reads `dotData`, so it stays aligned.
  const seriesRank = new Map(seriesNames.map((s, i) => [s, i]));
  const catRank = new Map(categories.map((c, i) => [c, i]));
  const dotData = data
    .filter((d) => Number.isFinite(d._y as number))
    .slice()
    .sort((a, b) => {
      const sr = (seriesRank.get(a.series) ?? 0) - (seriesRank.get(b.series) ?? 0);
      if (sr !== 0) return sr;
      const ac = (a as unknown as Record<string, string>)[catField] ?? "";
      const bc = (b as unknown as Record<string, string>)[catField] ?? "";
      return (catRank.get(ac) ?? 0) - (catRank.get(bc) ?? 0);
    });
  const dotOpts = {
    ...bandBind(catField),
    ...(horizontal ? { x: "_y" } : { y: "_y" }),
    fill: (d: PreparedRow) => fillFor(d.series),
    stroke: (d: PreparedRow) => strokeFor(d.series),
    strokeWidth: (d: PreparedRow) => strokeWidthFor(d.series),
    r,
    ...clipOpt,
  };
  const overlay: unknown[] = [Plot.dot(dotData, dotOpts)];

  // --- Optional gap annotation: label |value(a) − value(b)| on each stem. ---
  // Its text and place are dumbbell-gap.ts's.
  const gapChart = ctx.gapLabels;
  const gapRoom = gapAsideRoom(gapChart);
  if (gapChart) {
    const ink = { fill: TBL.color.muted, fontSize: GAP_LABEL_PX, fontWeight: 600 };
    if (gapChart.aside) {
      // One header: on a sectioned chart it belongs to the first row's facet, like a section header.
      const [frameAnchor, textAnchor, dx] = horizontal
        ? (["top-right", "end", TBL_MARGIN_RIGHT + gapRoom.right - ASIDE_EDGE_PAD] as const)
        : (["top-left", "start", -(ctx.marginLeft ?? TBL_MARGIN_LEFT)] as const);
      overlay.push(
        Plot.text([gapChart.aside.header.join("\n")], {
          ...(sectioned ? { fy: () => band.drawnOrder[0] } : {}),
          text: (d: string) => d,
          frameAnchor,
          textAnchor,
          lineAnchor: "bottom",
          lineHeight: GAP_HEADER_LINE_HEIGHT,
          dx,
          dy: -gapHeaderLift(gapChart),
          ...ink,
          className: GAP_HEADER_CLASS,
        }),
      );
    }
    overlay.push(
      Plot.text(gapChart.labels, {
        ...(horizontal ? { ...bandBind("cat"), x: "mid" } : { x: "cat", y: "mid" }),
        text: (d: { text: string }) => d.text,
        ...ink,
        className: GAP_LABEL_CLASS,
        textAnchor: "middle",
        ...(gapChart.aside ? {} : LABEL_HALO), // breaks the stem and any gridline behind the glyphs
        render: placeGapLabels(gapChart),
      }),
    );
  }

  // Resolved series → legend swatch color (ink dots read as ink; hollow/filled read as the series
  // color — the hollow ring is rendered by the legend, task 5). Source of truth for the legend.
  const seriesColors = new Map<string, string>();
  // An ink dot keys as ink; a hollow one keys as its series colour, which is what its RING is painted.
  for (const s of seriesNames) seriesColors.set(s, markerOf(s) === "ink" ? markerInk("ink", "").fill : seriesColor(s));

  // Tag each dot with BOTH its series (legend hover/pin) and its category (so the live hover /
  // coordinated cursor can resolve which category band the pointer is over, from the dots), in the
  // order Plot emits them (marks/emission-order.ts): `dotData` order, except that sectioned rows on
  // `fy` are drawn facet by facet in the band's drawn (section-grouped) order. The category labels
  // follow the same drawn order.
  const catOf = (d: PreparedRow): string => (d as unknown as Record<string, string>)[catField] ?? "";
  const drawnDots = rowEmissionOrder(dotData, catOf, band.drawnOrder, sectioned);
  const dotTagging = {
    selector: 'g[aria-label="dot"] circle',
    seriesOrder: drawnDots.map((d) => d.series),
    categoryOrder: drawnDots.map(catOf),
  };
  const catLabelTagging = { selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [] as string[], categoryOrder: band.drawnOrder };

  if (horizontal) {
    const gutter = bandGutter(categories, catFont, sectioned);

    const withHeaderRoom = <T extends { marginTop?: number }>(l: T): T =>
      gapRoom.top ? { ...l, marginTop: Math.max(l.marginTop ?? TBL_MARGIN_TOP, gapRoom.top) } : l;

    if (sectioned) {
      // fy-facet topology (identical to horizontal bars): category band on `fy`, a single inner-y
      // slot for the dots, value on `x`. Headers + labels, the header lift, the section gap and the
      // margins come from fyCategoryBandLayer, as for the bar builders. The dumbbell ignores
      // `x_axis_ticks` (one bottom tick row), hence `xAxisTicks: undefined` — rowBandGeometry agrees.
      // The section gap is cleared by BREAKING the continuous value gridlines/baseline across it
      // (assemble-plot's collapseFacetChromeY, from the gaps spreadSections opens) — so no mask is
      // needed and the header sits in genuinely empty space.
      return {
        underlay,
        overlay,
        dots: dotsAt(dotData, catField),
        tagging: [dotTagging, catLabelTagging],
        dashedNames: new Set<string>(),
        yScaleOpts: { type: "band", domain: [SINGLE_SLOT], padding: 0, axis: null },
        ...withHeaderRoom(fyCategoryBandLayer(band, { gutter, catFont, xAxisTicks: undefined, tickExtra: valueTickExtraPx(spec) })),
        seriesColors,
      };
    }

    // Non-sectioned horizontal: plain category band on `y`, value on `x`.
    return {
      underlay,
      overlay,
      dots: dotsAt(dotData, catField),
      tagging: [dotTagging, catLabelTagging],
      dashedNames: new Set<string>(),
      yScaleOpts: { type: "band", domain: bandDomain, padding: HDUMBBELL_BAND_PADDING, axis: null },
      xAxisMarks: tblBandYAxis(categories, gutter, catFont),
      marginLeft: gutter,
      // One value-tick row. Left to the categorical x adapter, this was the VERTICAL category-label
      // margin, which grows to fit wrapped or rotated labels the horizontal chart never draws there.
      marginBottom: HDUMBBELL_MARGIN_BOTTOM + valueTickExtraPx(spec),
      ...withHeaderRoom({}),
      seriesColors,
    };
  }

  return {
    underlay,
    overlay,
    dots: dotsAt(dotData, catField),
    tagging: [dotTagging, catLabelTagging],
    dashedNames: new Set<string>(),
    // Category band on `x`; adapter labels the categories (xAxisMarks left undefined).
    xScaleOpts: X_BAND,
    ...(ctx.marginTop != null ? { marginTop: ctx.marginTop } : {}),
    seriesColors,
  };
}
