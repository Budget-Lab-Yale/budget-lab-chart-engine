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
import { TBL } from "../theme";
import { resolveColor } from "../palette";
import { minMax } from "../util";
import { groupThousands } from "../scales";
import { ownValue } from "../../spec/own-key";
import { isHorizontalDumbbell } from "../../spec/dumbbell-orientation";
import { tblBandYAxis, measuredLabelWidth, FACETED_CAT_LABEL_PX, CAT_LABEL_CLASS } from "../axes";
import { LABEL_HALO } from "../assemble-plot";
import { GAP_LABEL_LIFT, placeColumnGapLabels, placeRowGapLabel } from "./dumbbell-gap";
import { markerInk, type MarkerInk, type MarkerStyle } from "../marker-ink";
import {
  bandGutter,
  categoryBand,
  encounterCategories,
  fyCategoryBandLayer,
  HDUMBBELL_BAND_PADDING,
  HDUMBBELL_MARGIN_BOTTOM,
} from "./category-band";
import { rowEmissionOrder } from "./emission-order";
import type { ChartSpec, ValueFormat } from "../../spec/types";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";

const DEFAULT_CONNECTOR = TBL.color.annotationDim; // subtle stem behind the dots
const DEFAULT_DOT_R = 5;
/** The radius a dumbbell draws its dots at. */
export const dumbbellDotRadius = (spec: ChartSpec): number => spec.dot_radius ?? DEFAULT_DOT_R;
// classNames so a post-render pass / test can find the connector and gap-label marks precisely
// (the connector is a rule like a gridline; the gap label is text like the axis ticks).
const CONNECTOR_CLASS = "tbl-dumbbell-connector";
const GAP_LABEL_CLASS = "tbl-dumbbell-gap";
/** A dot's outline: a hollow end's ring is drawn heavier than a filled dot's edge. */
const HOLLOW_STROKE_W = 1.5;
const FILLED_STROKE_W = 1;
const DEFAULT_CONNECTOR_W = 1.5;
const GAP_LABEL_PX = TBL.size.annotation - 0.5;
/** Semibold allowance on `measuredLabelWidth` (Figtree's 500 advances): the labels draw at 600. */
const GAP_LABEL_WIDTH_FACTOR = 1.03;

/** A dot's painted radius: half the widest outline any series draws past `dot_radius`. */
function dotReach(spec: ChartSpec): number {
  const anyHollow = Object.values(spec.series_marker ?? {}).includes("hollow");
  return dumbbellDotRadius(spec) + (anyHollow ? HOLLOW_STROKE_W : FILLED_STROKE_W) / 2;
}

/** How far a HORIZONTAL dumbbell row's own marks reach above and below the row's centre line (px):
 *  the dots (`dotReach`) and the connector (half its width). The height model (figure.ts) floors a
 *  fitted row pitch on it, so neighbouring rows' dots cannot meet. A gap label needs no room of its
 *  own: it sits on the row's line and is an em (10.5px) tall, inside the 16px a fitted row keeps for
 *  its category label. (Its last resort, above the row on a plot too narrow for it, is not counted.) */
export function dumbbellRowExtent(spec: ChartSpec): { above: number; below: number } {
  const half = Math.max(dotReach(spec), (spec.connector?.width ?? DEFAULT_CONNECTOR_W) / 2);
  return { above: half, below: half };
}

/** One gap label: its category, the pair's values, and its text. */
interface GapRow { cat: string; a: number; b: number; mid: number; text: string }

/** The gap labels' Plot `render`: draws them where Plot would (at the pair's midpoint), then moves each
 *  to the spot dumbbell-gap.ts picks from the drawn scales. `valuesOf` gives every dot of a category. */
function placeGapLabels(rows: GapRow[], categories: string[], valuesOf: (cat: string) => number[], spec: ChartSpec, horizontal: boolean) {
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
    const reach = dotReach(spec);
    const widthOf = (text: string): number => measuredLabelWidth(text, GAP_LABEL_PX) * GAP_LABEL_WIDTH_FACTOR;
    const drawn = Array.from(index, (i) => ({ i, row: rows[i]! }));
    const x0 = dims.marginLeft, x1 = dims.width - dims.marginRight;
    let at: Array<{ x: number; y: number }>;
    if (horizontal) {
      at = drawn.map(({ i, row }) => {
        const { centre, onRow } = placeRowGapLabel({
          a: scales.x(row.a), b: scales.x(row.b), dots: valuesOf(row.cat).map((v) => scales.x(v)),
          reach, width: widthOf(row.text), frame: [x0, x1],
        });
        return { x: centre, y: values.y[i]! - (onRow ? 0 : dumbbellDotRadius(spec) + GAP_LABEL_LIFT) };
      });
    } else {
      // Plot adds half the band to the group's transform, so a column's centre is offset back by it.
      const halfBand = (scales.x.bandwidth?.() ?? 0) / 2;
      const column = (cat: string) => ({ x: scales.x(cat) + halfBand, dots: valuesOf(cat).map((v) => scales.y(v)) });
      at = placeColumnGapLabels(
        drawn.map(({ row }) => ({ ...column(row.cat), mid: (scales.y(row.a) + scales.y(row.b)) / 2, width: widthOf(row.text) })),
        {
          reach, em: GAP_LABEL_PX, stemHalf: (spec.connector?.width ?? DEFAULT_CONNECTOR_W) / 2,
          columns: categories.map(column),
          frame: { x0, x1, y0: dims.marginTop, y1: dims.height - dims.marginBottom },
        },
      ).map((p) => ({ x: p.x - halfBand, y: p.y }));
    }
    g.querySelectorAll("text").forEach((el, j) => el.setAttribute("transform", `translate(${at[j]!.x},${at[j]!.y})`));
    return g;
  };
}

/** `{value}`-style number formatter for gap labels (pure — no locale, so goldens stay byte-stable).
 *  `group` (`thousands_separator`) commas the integer digits. */
function fmtValue(v: number, f: ValueFormat | undefined, group: boolean): string {
  const decimals = f?.decimals ?? 1;
  const s = v.toFixed(decimals);
  return `${f?.prefix ?? ""}${group ? groupThousands(s) : s}${f?.suffix ?? ""}`;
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
  const r = spec.dot_radius ?? DEFAULT_DOT_R;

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
  const connWidth = connCfg.width ?? DEFAULT_CONNECTOR_W;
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
  // unclipped — a half-cut number is worse than one sitting past the axis.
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
  const gap = spec.gap_annotation;
  if (gap) {
    const seriesA = gap === true ? seriesNames[0] : gap.series_a;
    const seriesB = gap === true ? seriesNames[1] : gap.series_b;
    const gapFmt = (gap === true ? undefined : gap.format) ?? spec.value_format;
    if (seriesA && seriesB) {
      const valueAt = (cat: string, s: string): number | undefined => {
        const row = data.find(
          (d) => (d as unknown as Record<string, unknown>)[catField] === cat && d.series === s,
        );
        return Number.isFinite(row?._y as number) ? (row!._y as number) : undefined;
      };
      // The label annotates the GAP, not a point value competing with the value axis, so it is
      // prefixed with a Δ: a small delta (e.g. "Δ1.7pp") must not be mistaken for a rate. Where it
      // sits is dumbbell-gap.ts's rule, applied in the mark's `render`.
      const gapRows = categories
        .map((cat) => {
          const a = valueAt(cat, seriesA);
          const b = valueAt(cat, seriesB);
          if (a == null || b == null || a === b) return null;
          return { cat, a, b, mid: (a + b) / 2, text: `Δ${fmtValue(Math.abs(a - b), gapFmt, spec.thousands_separator === true)}` };
        })
        .filter((g): g is GapRow => g != null);
      if (gapRows.length) {
        const valuesOf = (cat: string): number[] =>
          dotData.filter((d) => (d as unknown as Record<string, unknown>)[catField] === cat).map((d) => d._y as number);
        overlay.push(
          Plot.text(gapRows, {
            ...(horizontal ? { ...bandBind("cat"), x: "mid" } : { x: "cat", y: "mid" }),
            text: (d: { text: string }) => d.text,
            fill: TBL.color.muted,
            fontSize: GAP_LABEL_PX,
            fontWeight: 600,
            className: GAP_LABEL_CLASS,
            textAnchor: "middle",
            ...LABEL_HALO, // breaks the stem and any gridline behind the glyphs
            render: placeGapLabels(gapRows, categories, valuesOf, spec, horizontal),
          }),
        );
      }
    }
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
        tagging: [dotTagging, catLabelTagging],
        dashedNames: new Set<string>(),
        yScaleOpts: { type: "band", domain: [SINGLE_SLOT], padding: 0, axis: null },
        ...fyCategoryBandLayer(band, { gutter, catFont, xAxisTicks: undefined }),
        seriesColors,
      };
    }

    // Non-sectioned horizontal: plain category band on `y`, value on `x`.
    return {
      underlay,
      overlay,
      tagging: [dotTagging, catLabelTagging],
      dashedNames: new Set<string>(),
      yScaleOpts: { type: "band", domain: bandDomain, padding: HDUMBBELL_BAND_PADDING, axis: null },
      xAxisMarks: tblBandYAxis(categories, gutter, catFont),
      marginLeft: gutter,
      // One value-tick row. Left to the categorical x adapter, this was the VERTICAL category-label
      // margin, which grows to fit wrapped or rotated labels the horizontal chart never draws there.
      marginBottom: HDUMBBELL_MARGIN_BOTTOM,
      seriesColors,
    };
  }

  return {
    underlay,
    overlay,
    tagging: [dotTagging, catLabelTagging],
    dashedNames: new Set<string>(),
    // Category band on `x`; adapter labels the categories (xAxisMarks left undefined). Slightly
    // larger outer pad so end dots don't kiss the frame.
    xScaleOpts: { paddingInner: 0.2, paddingOuter: 0.3 },
    seriesColors,
  };
}
