// Bar chart mark builder. Produces single-series and grouped (multi-series) bars,
// vertical (default) or horizontal, with optional highlight/dim. (In-bar value labels were
// removed — their style no longer fit the design.) The generic chrome (gridlines, y-labels,
// zero baseline) is added by assemblePlot.
//
// Grouped HORIZONTAL bars mirror the vertical grouped idiom with the axes swapped: `fy` =
// group (category, row facets), `y` = series within group (band), `x` = value, via barX.
// assemblePlot collapses the per-facet chrome (continuous vertical gridlines + one
// value-axis label row) for the fy case (signaled by fyScaleOpts).
//
// Category-label homing (see task A6 sec A/B): single-series VERTICAL bars put categories
// on the `x` band scale, so the adapter's `tblBandXAxis(.., "x")` labels them and this
// builder leaves `xAxisMarks` undefined. Grouped bars use Plot's faceting idiom (`fx` =
// group, `x` = series within group), so categories live on `fx`; this builder supplies its
// own `xAxisMarks` (group labels on `fx`) which assemblePlot uses INSTEAD of the adapter's.
// Horizontal single-series puts categories on a band `y` (the value axis moves to `x`).
import { Plot } from "../vendor";
import { TBL } from "../theme";
import { resolveColor } from "../palette";
import { ownValue } from "../../spec/own-key";
import { categoryText } from "../../spec/section-key";
import {
  tblBandXAxis,
  tblBandYAxis,
  horizontalValueAxisMargins,
  valueTickExtraPx,
  FACETED_CAT_LABEL_PX,
  CAT_LABEL_CLASS,
} from "../axes";
import { categoryBand, encounterCategories, fyCategoryBandLayer, bandGutter, HBAND_PADDING_INNER, HBAND_PADDING_OUTER, VBAND_PADDING_INNER, VBAND_PADDING_OUTER } from "./category-band";
import { rowEmissionOrder } from "./emission-order";
import { categoryLegendTagging } from "../category-legend";
import type { ChartSpec } from "../../spec/types";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";

// Below this, bars are so dense the chart is out of spec for grouped bars; warn (no throw).
const TOO_DENSE_PX = 10;

/** The series of each faceted grouped-bar <rect>, in the order Plot emits them: facet by facet in
 *  the facet `domain`'s order (the fx/fy band, section-grouped when sectioned), and within a facet in
 *  data-row order, not inner-band order (marks/emission-order.ts). Maps each rect to its
 *  `data-series` so legend hover/pin dims, and `series_patterns` textures, the right bars. */
function rectTagOrder(data: PreparedRow[], catField: string, domain: string[]): string[] {
  const catOf = (r: PreparedRow) => (r as unknown as Record<string, string | undefined>)[catField];
  return rowEmissionOrder(data, catOf, domain, true).map((r) => r.series);
}

export function buildBarMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const { xField, colors } = ctx;
  const catField = xField;
  const seriesNames = ctx.seriesNames ?? [];
  const horizontal = spec.orientation === "horizontal";
  // HORIZONTAL bars (faceted AND standalone) use the larger "faceted best practice" category-label
  // font — task 17 brings standalone up to the faceted look, so this is no longer gated on
  // ctx.pane. Vertical is unchanged (no faceted/standalone gap there — both are TBL.size.axis).
  const catFont = horizontal ? FACETED_CAT_LABEL_PX : TBL.size.axis;
  // Truncated (non-zero baseline) bars are drawn from 0 and would overflow below the plot; clip
  // them to the frame. No-op (and byte-identical) for normal zero-baseline bars.
  const clipOpt = ctx.clipMarks ? { clip: true as const } : {};
  // Horizontal panes decide grouped or single once for the figure (ctx.sharedSeries), so every pane
  // takes the same path; a single chart decides from its own series.
  const isMulti = (ctx.sharedSeries ?? seriesNames).length > 1;

  // Category (group) domain in data-encounter order - declaration order is authoritative. Horizontal
  // panes take the figure's one row order instead (ctx.sharedRowOrder), so their rows align.
  const categories = ctx.sharedRowOrder ?? encounterCategories(data, catField);

  // Sectioned horizontal category axis (columns.section): categories grouped by section, with a
  // fixed gap for each header (see category-band.ts). Vertical / unsectioned: the plain band.
  const band = categoryBand(data, catField, categories, spec, horizontal, ctx.sharedSectionOf);
  const { sectioned, bandDomain } = band;

  // Render-order category list for the hover-accent label hook (data-category tagging, below):
  // for the fy topology (sectioned and/or multi-series horizontal), Plot iterates the fy facet
  // DOMAIN — bandDomain, section-grouped — when placing this mark's <text> children in the DOM,
  // NOT the (encounter-order) `categories` array passed to Plot.text; the tagging pass reads DOM
  // order, so it must match. Equals `categories` when unsectioned.
  const catLabelOrder = band.drawnOrder;
  // Tagging entry for the hover-accent hook: stamps data-category on each rendered category label
  // (in render order, see catLabelOrder above) so the live layer can find + accent the hovered
  // one without matching on textContent. None on a horizontal pane that draws no labels.
  const catLabelTagging = ctx.hideCategoryLabels
    ? []
    : [{ selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [] as string[], categoryOrder: catLabelOrder }];

  // Horizontal value-axis margins for the unsectioned single-series path (the fy paths take theirs
  // from fyCategoryBandLayer, which adds the section-header floor).
  const { marginTop: hMarginTop, marginBottom: hMarginBottom } = horizontalValueAxisMargins(spec.x_axis_ticks, { tickExtra: valueTickExtraPx(spec) });

  // Highlight/dim: literal fill accessor (not the color scale) so non-highlighted series
  // collapse to annotationDim regardless of their palette slot. Used sparingly per spec.
  const highlightSet =
    spec.highlightSeries && spec.highlightSeries.length
      ? new Set(spec.highlightSeries)
      : null;
  const fillFor = (series: string): string => {
    if (highlightSet) {
      return highlightSet.has(series)
        ? colors.get(series) || TBL.color.blue
        : TBL.color.annotationDim;
    }
    return colors.get(series) || TBL.color.blue;
  };

  // Bar-density sanity check: estimate per-bar px width from the band axis length + bar count and
  // warn (never throw) when bars get too thin to read. Vertical: bars live along plotWidth;
  // horizontal: along plotHeight.
  const nGroups = Math.max(1, categories.length);
  const nSeries = Math.max(1, isMulti ? seriesNames.length : 1);
  const bandAxisPx = (horizontal ? ctx.plotHeight : ctx.plotWidth) ?? 0;
  const estBarPx = bandAxisPx > 0 ? (bandAxisPx / (nGroups * nSeries)) * 0.8 : Infinity;
  if (Number.isFinite(estBarPx) && estBarPx < TOO_DENSE_PX) {
    console.warn(
      `buildBarMarks: estimated bar width ~${estBarPx.toFixed(1)}px is below ${TOO_DENSE_PX}px; ` +
        `chart is too dense for grouped bars (consider a line chart or fewer series).`,
    );
  }

  // --- Shared fy-topology layer pieces (horizontal charts whose CATEGORY band lives on `fy`
  // row facets: multi-series grouped — sectioned or not — AND single-series sectioned). One
  // composition point (category-band.ts, shared with sectioned stacks) for the fy category-band
  // scale and the left-gutter axis marks, so the paths can never drift apart again — a fix landing
  // on one path while its sibling kept a hand-copied variant is exactly the shape that produced
  // the original phantom-facet defect (D1). `gutter` is the caller's resolved left-gutter width.
  const fyBandOpts = (gutter: number) =>
    ({ gutter, catFont, xAxisTicks: spec.x_axis_ticks, tickExtra: valueTickExtraPx(spec), ...(ctx.hideCategoryLabels ? { hideLabels: true } : {}), headerWidth: ctx.sectionHeaderWidth });

  const overlay: unknown[] = [];

  if (!isMulti) {
    // --- Single-series: categories on a band scale, no faceting. ---
    // `bar_color` (task 7): the single-series bar fill, resolved through the palette. A
    // first-class replacement for the `series_colors: {"": color}` idiom (already folded into
    // `colors`/`fillFor` above), overriding it when set. It replaces the BASE color only —
    // highlight/dim still applies on top: a non-highlighted series dims to annotationDim
    // regardless of bar_color.
    const barColorOverride = resolveColor(spec.bar_color);
    // Inline-selector accent (ctx.accentColor): when a colored title selector is in force, the
    // active option's color becomes the bar fill, winning over bar_color/default so the bars match
    // the tinted selector label. `category_colors` still overrides per-category (applied below,
    // outside baseFill). Absent → byte-identical to before. Highlight-dim still wins on top.
    const accentFill = ctx.accentColor;
    const singleFillFor = (series: string): string => {
      if (highlightSet && !highlightSet.has(series)) return TBL.color.annotationDim;
      return accentFill ?? barColorOverride ?? fillFor(series);
    };
    // Constant vs. accessor matters at the SVG level: Plot hoists a constant fill onto the parent
    // <g aria-label="bar">, while a function channel emits a per-<rect> fill attribute. Preserve
    // the ORIGINAL decision shape (accessor iff highlightSet, else constant) so any spec that
    // doesn't use the new fields renders byte-identical SVG; bar_color slots into both arms.
    const baseFill = highlightSet
      ? (d: PreparedRow) => singleFillFor(d.series)
      : seriesNames.length === 1
        ? singleFillFor(seriesNames[0] as string)
        : accentFill ?? barColorOverride ?? TBL.color.blue;

    // `category_colors` (task 7): per-x-category fill override, resolved through the palette.
    // Single-series scope only (see ChartSpec.category_colors TSDoc) — this whole branch is the
    // single-series path, so no series-fill precedence question arises. Presence forces a
    // per-datum fill accessor; named categories get their color, all others fall through to the
    // base/highlight logic above.
    const categoryColorMap: Record<string, string> | null = spec.category_colors
      ? Object.fromEntries(
          Object.entries(spec.category_colors).map(([k, v]) => [k, resolveColor(v) as string]),
        )
      : null;

    const fill = categoryColorMap
      ? (d: PreparedRow) => {
          const cat = (d as unknown as Record<string, unknown>)[catField] as string | undefined;
          // A bare name colours that category in every section (spec/section-key.ts).
          const override = cat != null ? ownValue(categoryColorMap, categoryText(cat)) : undefined;
          if (override != null) return override;
          return typeof baseFill === "function" ? baseFill(d) : baseFill;
        }
      : baseFill;

    // Sectioned horizontal (any series count): route onto the SAME fy topology the multi-series
    // sectioned path uses (below, ~L310): fy = category band, inner y = a
    // single-value series band, x = value. An UNfaceted single-series mark that still carries
    // fy-bound header marks (tblSectionTopHeader, pushed below) makes Plot
    // auto-facet the WHOLE plot from those header marks alone — a spurious fy domain derived from
    // the header categories (phantom facets), which starves every real bar's height and prints raw
    // domain values as Plot's default fy-axis text (the fig09/fig10 defect, D1). Keeping every sectioned horizontal chart on fy, regardless of
    // series count, means the header marks are always correct for the topology Plot actually uses.
    const rectFill = { of: (d: PreparedRow): string => (typeof fill === "function" ? fill(d) : fill) };
    overlay.push(
      horizontal && sectioned
        ? Plot.barX(data, { fy: xField, y: "series", x: "_y", fill, ...clipOpt })
        : horizontal
          ? Plot.barX(data, { y: xField, x: "_y", fill, ...clipOpt })
          : Plot.barY(data, { x: xField, y: "_y", fill, ...clipOpt }),
    );

    // Rect tagging: Plot emits one <rect> per category in band-domain order (it does not
    // omit rects for null values - it renders them at zero length), so the order is simply
    // the (single) series name repeated once per category.
    const onlySeries = (seriesNames[0] as string) ?? (data[0]?.series ?? "");
    const seriesOrder: string[] = categories.map(() => onlySeries);
    // `category_legend`: each rect's category key, by the order Plot emits the rects (facet by facet
    // on the sectioned fy path, data-row order otherwise). Spreads nothing when the field is off.
    const catOf = (r: PreparedRow) => (r as unknown as Record<string, string | undefined>)[catField];
    const fyRects = horizontal && sectioned;
    const categoryTags = categoryLegendTagging(
      spec,
      rowEmissionOrder(data, catOf, fyRects ? band.drawnOrder : categories, fyRects).map(catOf),
    );

    const categoryPainted = categoryColorMap
      ? { categoryPainted: rowEmissionOrder(data, catOf, fyRects ? band.drawnOrder : categories, fyRects).map((r) => ownValue(categoryColorMap, categoryText(catOf(r) ?? "")) != null) }
      : {};

    if (horizontal) {
      // Categories on the band `y`; value on `x` (assemblePlot moves the value domain to
      // `x` when yScaleOpts is present). Supply the y band + its left-edge labels, and a
      // responsive left gutter wide enough for the longest category label (else it clips), or a
      // horizontal pane's (ctx.categoryGutter).
      const gutter = bandGutter(categories, catFont, sectioned, ctx.categoryGutter);

      if (sectioned) {
        // fy = the section-grouped category band via the SHARED
        // fyCategoryBandLayer — the same composition the multi-series path uses below; inner
        // y = a single-value series band (padding 0, so the bar fills the whole facet —
        // geometrically equivalent to the old plain-y band's paddingInner:0.2, which now
        // lives on fy INSTEAD, between facets).
        return {
          underlay: [],
          overlay,
          rectFill,
          tagging: [{ selector: 'g[aria-label="bar"] rect', seriesOrder, fill: true, ...categoryTags, ...categoryPainted }, ...catLabelTagging],
          dashedNames: new Set<string>(),
          yScaleOpts: { type: "band", domain: [onlySeries], padding: 0, axis: null },
          ...fyCategoryBandLayer(band, fyBandOpts(gutter)),
        };
      }

      return {
        underlay: [],
        overlay,
        rectFill,
        tagging: [{ selector: 'g[aria-label="bar"] rect', seriesOrder, fill: true, ...categoryTags, ...categoryPainted }, ...catLabelTagging],
        dashedNames: new Set<string>(),
        yScaleOpts: { type: "band", domain: bandDomain, paddingInner: HBAND_PADDING_INNER, paddingOuter: HBAND_PADDING_OUTER, align: 0, axis: null },
        // This is the NON-sectioned single-series horizontal path (sectioned routes to fy above),
        // so there are no section headers to place here — just the plain category labels.
        xAxisMarks: ctx.hideCategoryLabels ? [] : tblBandYAxis(categories, gutter, catFont),
        marginLeft: gutter,
        marginTop: hMarginTop,
        marginBottom: hMarginBottom,
      };
    }

    return {
      underlay: [],
      overlay,
      rectFill,
      tagging: [
        { selector: 'g[aria-label="bar"] rect', seriesOrder, fill: true, ...categoryTags, ...categoryPainted },
        // Vertical single-series: the adapter (x-adapter.ts) supplies the category label marks
        // (xAxisMarks left undefined below), tagged with CAT_LABEL_CLASS there — encounter order
        // (non-faceted single band), matching `categories`.
        { selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [], categoryOrder: categories },
      ],
      dashedNames: new Set<string>(),
      // Refine the adapter's band x with a slightly larger outer pad so bars do not kiss
      // the frame. (Adapter set type:band/domain/axis already.)
      xScaleOpts: { paddingInner: VBAND_PADDING_INNER, paddingOuter: VBAND_PADDING_OUTER },
      // xAxisMarks/xScaleField left undefined -> adapter labels categories on `x`.
    };
  }

  // Highlight/dim overrides the fill channel with a literal accessor.
  const fillChannel = highlightSet ? (d: PreparedRow) => fillFor(d.series) : "series";

  // --- Multi-series grouped, HORIZONTAL: fy = group (category, row facets), y = series
  //     within group (band), x = value (_y), via barX. Mirrors the vertical grouped idiom
  //     (fx→fy, x-band→y-band, barY→barX). assemblePlot runs the fy facet-chrome collapse
  //     (continuous full-height vertical gridlines + one value-axis label row). ---
  if (horizontal) {
    overlay.push(Plot.barX(data, { fy: catField, y: "series", x: "_y", fill: fillChannel, ...clipOpt }));

    // --- Rect tagging order (horizontal grouped) ---
    // Plot emits one <rect> PER DATUM, facet by facet in the fy DOMAIN's order — `bandDomain`,
    // section-grouped when sectioned, which is not the encounter order whenever `section_order`
    // differs from the data or sections interleave — and within a facet in DATA-ROW order, not
    // inner-band order.
    const hRectSeriesOrder = rectTagOrder(data, catField, band.drawnOrder);

    // Group band on `fy` via the SHARED fyCategoryBandLayer (declaration order; never
    // auto-sort — Style-Guide §9). Inner series band on `y`: domain in series order,
    // padding 0 so bars touch within the group. Horizontal panes: the figure's series, so a series
    // takes the same sub-row slot in every pane whatever order its rows arrive in.
    const innerYBandOpts = { type: "band", domain: ctx.sharedSeries ?? seriesNames, padding: 0, axis: null };

    const gutter = bandGutter(categories, catFont, sectioned, ctx.categoryGutter);
    return {
      underlay: [],
      overlay,
      tagging: [
        { selector: 'g[aria-label="bar"] rect', seriesOrder: hRectSeriesOrder, fill: true },
        ...catLabelTagging,
      ],
      dashedNames: new Set<string>(),
      rectFill: { of: (d) => fillFor(d.series) },
      yScaleOpts: innerYBandOpts,
      ...fyCategoryBandLayer(band, fyBandOpts(gutter)),
    };
  }

  // --- Multi-series grouped (vertical): fx = group (category), x = series within group. ---

  overlay.push(Plot.barY(data, { fx: catField, x: "series", y: "_y", fill: fillChannel, ...clipOpt }));

  // --- Rect tagging order ---
  // Plot emits one <rect> PER DATUM, facet by facet in the fx domain's order (`categories`, the
  // domain set below) and within a facet in DATA-ROW order, not inner x-band order.
  const rectSeriesOrder = rectTagOrder(data, catField, categories);

  // Group band (fx): explicit domain in data-declaration order (Style-Guide sec 9: never
  // auto-sort groups; Plot would otherwise sort the fx domain alphabetically). Inter-group
  // padding, equalized outer pads, no axis (groups are labeled via xAxisMarks). Inner
  // series band: domain in series order, padding 0 so bars touch within the group.
  const groupBandOpts = { domain: categories, padding: VBAND_PADDING_INNER, paddingOuter: VBAND_PADDING_OUTER, axis: null };
  const innerBandOpts = { domain: seriesNames, padding: 0, axis: null };

  return {
    underlay: [],
    overlay,
    rectFill: { of: (d) => fillFor(d.series) },
    tagging: [
      { selector: 'g[aria-label="bar"] rect', seriesOrder: rectSeriesOrder, fill: true },
      // Vertical grouped: this builder supplies its own fx-faceted category labels below (always
      // tagged with CAT_LABEL_CLASS, the "fx" call never conflicts with a grid-collapse class —
      // see tblBandXAxis) — fx-domain order, matching `categories`.
      { selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [], categoryOrder: categories },
    ],
    dashedNames: new Set<string>(),
    fxScaleOpts: groupBandOpts,
    xScaleOpts: innerBandOpts,
    xScaleField: "fx",
    xAxisMarks: tblBandXAxis(categories, "fx", ctx.xLabelMode ?? "single", true, ctx.xLabelRoom),
  };
}

