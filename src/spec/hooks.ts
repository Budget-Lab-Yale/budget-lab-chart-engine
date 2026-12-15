// Programmatic render hooks. NOT part of the spec: these are functions, and the publishing
// pipeline JSON-serialises spec + rows into the standalone HTML (src/cli/index.ts →
// buildStandaloneHtml), so a function cannot cross that boundary. They are for consumers that
// call mountChart / renderChart themselves.
//
// Every hook returns null for "engine default", so a caller can hook one case and leave the rest
// alone — and so passing `hooks: {}` renders byte-identically to passing nothing.
//
// The STATIC hooks (legendKey, tickLabel, positionTickLabel, valueLabel, afterRender) are
// guaranteed to be CALLED identically on screen and in the PNG export, because the export
// re-renders through the same builders with the same hooks object. `tickLabel`/`valueLabel` return
// plain text, so "called identically" also means "renders identically". `legendKey` returns
// MARKUP, and the two call sites are different media (live: an HTML button; export: an SVG <g>,
// rasterised via XMLSerializer -> Image -> canvas — see export-png.ts's rasterize()) — HTML nodes inside that
// SVG do not paint. `ctx.medium` tells the hook which vocabulary is safe to return; a hook that
// ignores it and always returns HTML will look right on screen and be silently missing from the
// download, which is the exact failure #30 exists to eliminate. `tooltip` and `tooltipHeader` are
// SCREEN-ONLY: a static PNG has no hover state, so there is nothing for them to be identical to.
// Every card builder calls them, but they fire only where a floating hover CARD is actually drawn,
// and at default settings several chart types hover with the in-place coordinated cursor instead
// (never a card at all on plain/grouped bar or waterfall). See CONFIG-SPEC.md's reach table, gated
// by test/hover-card-reach.test.ts.
//
// This file is a leaf: it imports nothing from `src/engine/*`, so `src/spec/*` stays a leaf layer
// (`grep -rn 'from "\.\./engine' src/spec/` must stay empty). A ctx field that would otherwise
// want an engine type restates its shape structurally instead.
import type { ValueAffixes } from "./types";

/** Which hover produced an `onHover` payload or a card hook call:
 *  - `band`: a categorical bar, stacked bar or waterfall (`attachBandCrosshair`);
 *  - `catline`: a dot plot, dumbbell, or categorical-x line or area (`attachCategoricalLineCrosshair`);
 *  - `crosshair`: a line or area on a temporal, quarterly or numeric x (`attachCrosshair`);
 *  - `histogram`: one histogram bin (`attachHistogramHover`);
 *  - `point`: one scatter marker (`attachPointHover`);
 *  - `treemap`: one treemap tile (`attachTreemapHover`);
 *  - `statemap`: one state on a map (`attachStatemapHover`). */
export type HoverKind = "band" | "catline" | "crosshair" | "histogram" | "point" | "treemap" | "statemap";

/** `onHover` on a band chart: the hovered category and its per-series values, the SAME ones the
 *  card is built from (crosshair/card.ts `resolveCategorySeriesValues`). `category` and `section`
 *  are raw data values (a repeated label's display text, never the engine's internal section key). */
export interface BandHoverCtx {
  kind: "band";
  category: string;
  series: string[];
  values: Record<string, number>;
  facet?: string;
  /** The hovered row's raw `columns.section` value, as `category` is the raw category: two rows
   *  can share a category across sections, and this says which one. Absent without sections. */
  section?: string;
}

/** `onHover` on a dot plot, dumbbell or categorical-x line/area: the fields of `BandHoverCtx`. */
export interface CatlineHoverCtx {
  kind: "catline";
  category: string;
  series: string[];
  values: Record<string, number>;
  facet?: string;
  section?: string;
}

/** `onHover` on a continuous-x line or area, at the x the crosshair snapped to. `x` is the number
 *  on a numeric axis and the data's own x string on a temporal or quarterly one. `series` / `values`
 *  are the series with a value there, in card order. */
export interface CrosshairHoverCtx {
  kind: "crosshair";
  x: number | string;
  series: string[];
  values: Record<string, number>;
  facet?: string;
}

/** `onHover` on a histogram: the hovered bin's `[x0, x1]` edges (epoch ms on a temporal x) and each
 *  series' height in it (`""` for a single-series histogram). */
export interface HistogramHoverCtx {
  kind: "histogram";
  bin: [number, number];
  values: Record<string, number>;
  facet?: string;
}

/** `onHover` on a scatter marker: the point's x, y and series, and its `columns.point_label` cell
 *  where it carries one. */
export interface PointHoverCtx {
  kind: "point";
  x: number;
  y: number;
  series: string;
  point_label?: string;
  facet?: string;
}

/** `onHover` on a treemap tile: `path` is its raw group then its name (the name alone on flat data),
 *  and `value` its value. */
export interface TreemapHoverCtx {
  kind: "treemap";
  path: string[];
  value: number;
}

/** `onHover` on a state map: the state's abbreviation, and its value (null for a state drawn with no
 *  data). */
export interface StatemapHoverCtx {
  kind: "statemap";
  state: string;
  value: number | null;
}

/** MountOptions.onHover's payload and the `tbl-hover` event's detail: one member per `HoverKind`. */
export type HoverCtx =
  | BandHoverCtx
  | CatlineHoverCtx
  | CrosshairHoverCtx
  | HistogramHoverCtx
  | PointHoverCtx
  | TreemapHoverCtx
  | StatemapHoverCtx;

/** Screen-only (see module note above) — a static PNG has no hover state to be identical to.
 *  The hovered item's per-series values, plus the engine's own rendered card markup so a hook can
 *  wrap rather than replace it. `total` is present wherever the card draws a Total row: a stacked
 *  chart's, and a categorical- or continuous-x area chart's.
 *
 *  `kind` names the card. On `band` and `catline` cards, `category` is the hovered category. On
 *  `crosshair`, `histogram` and `point` cards it is the card's default header text (the formatted
 *  x, the bin label, the point's "series · shape · label"). On a `treemap` card it is the tile's raw
 *  name, and `series` / `values` hold its raw group (`""` on flat data) and value. `x` is set on
 *  `crosshair` (as `CrosshairHoverCtx.x`) and `point` cards. `rendered` carries a header that
 *  `tooltipHeader` rewrote. */
export interface TooltipHookCtx {
  kind: HoverKind;
  category: string;
  series: string[];
  facet?: string;
  values: Record<string, number>;
  total?: number;
  x?: number | string;
  rendered: string;
}

/** Screen-only, as `TooltipHookCtx`. One card's header. `rendered` is the engine's own header as
 *  PLAIN text (affixes and labels applied, not escaped), which a `null` return keeps. `x` is set on
 *  `crosshair` and `point` cards; `category` on `band` and `catline` cards, and on a `treemap` card
 *  (the tile's name); `series` on `point` cards, and on a `treemap` card on grouped data (the tile's
 *  group); `section` where the hovered category's row has one; `facet` in a small-multiples pane. */
export interface TooltipHeaderHookCtx {
  kind: HoverKind;
  rendered: string;
  x?: number | string;
  category?: string;
  series?: string;
  facet?: string;
  section?: string;
}

/** One legend row. `rendered` is the engine's own key markup for THIS row, in `medium`'s
 *  vocabulary, so a hook can wrap rather than replace it. `color` is `undefined` for a row with
 *  no colour of its own — e.g. a cumulative stack's Total row, whose dot draws the neutral `net`
 *  ink instead — matching `LegendItem.color` (engine/legend-items.ts), which the declared `string` here
 *  did not.
 *
 *  A RETURNED string must be written for `medium`, not merely echo `rendered` unchanged and hope:
 *  `"html"` (the live legend, an HTML button — `<span>`, `<b>`, etc. are fine) and `"svg"` (the
 *  PNG export's flat SVG — HTML elements are silently invisible there; return `<text>`/`<g>`/etc.
 *  in the SVG vocabulary, as `rendered` itself already is when `medium === "svg"`). Get this wrong
 *  and the row is correct on screen and missing from the download — invisible to anyone who only
 *  checks the screen, which is why this is spelled out rather than left to be discovered. */
export interface LegendKeyHookCtx {
  /** The row's series key; `__annotation:<label>` on a row keyed from an annotation, `shading`
   *  region, overlay or rug track; `group:<index>` on a `series_groups` row (the group's index in
   *  `series_groups`). */
  series: string;
  label: string;
  color: string | undefined;
  /** Which vocabulary `rendered` is written in, and which a RETURNED string must use too. */
  medium: "html" | "svg";
  rendered: string;
}

/** One axis's tick set, as passed to the engine's own formatter. `axis` names the
 *  quantitative/value axis this call is formatting — "y" for a vertical chart's value axis and
 *  for a horizontal chart's value axis too, even though a horizontal chart draws it along the
 *  screen's x direction (see assemble-plot.ts, where every `makeTickFormatter` call site formats
 *  `yTicks`/`valueAffixes` regardless of orientation). There is no genuine categorical/temporal
 *  "x tick" numeric formatter in the engine today; the "x" arm exists so this ctx does not need
 *  reshaping if one is added later. A numeric x-axis's ticks go to `positionTickLabel`, never here. */
export interface TickLabelHookCtx {
  axis: "x" | "y";
  ticks: number[];
  affixes: ValueAffixes;
}

/** One numeric x-axis (position-axis) tick. `ticks` are the tick values the axis draws: the
 *  `x_ticks` that remain after thinning, or the ones Plot picks from `xAxisPolicy.tickCount` or the
 *  chart's width (a count is a target, so read them here rather than recomputing). `affixes` are the
 *  chart's `x_value_prefix` / `x_value_suffix`, and `rendered` is the engine's own tick text, with
 *  them applied. A temporal or quarterly axis (multi-row date labels) and a categorical one never
 *  call this hook. */
export interface PositionTickLabelHookCtx {
  axis: "x";
  ticks: number[];
  affixes: ValueAffixes;
  rendered: string;
}

/** One in-mark value label (e.g. a stacked-bar segment's in-bar number). `rendered` is the
 *  engine's own formatted text. */
export interface ValueLabelHookCtx {
  series: string;
  category: string;
  value: number;
  facet?: string;
  rendered: string;
}

/** `phase` distinguishes the live mount from a PNG export re-render, so a consumer can do
 *  something only on screen (e.g. a live badge) or only in the download (e.g. a watermark).
 *  `facet` is set when called per-pane on a small-multiples figure. */
export interface AfterRenderCtx {
  phase: "live" | "export";
  facet?: string;
}

/** Programmatic render hooks — the tier above `chrome`'s declarative switches, for consumers
 *  calling `mountChart`/`renderChart` themselves (see module note above for why they can't reach
 *  CLI-published figures). Every field is optional; `hooks: {}` renders byte-identically to
 *  passing no `hooks` at all.
 *
 *  A throwing hook is handled inconsistently, not uniformly forbidden: `tickLabel`/`valueLabel`/
 *  `afterRender` throw inside the draw's try/catch and surface as an in-card `.figure-error`.
 *  `legendKey` runs after it, uncaught: on the first draw the throw leaves `mountChart` itself (no
 *  teardown returned, no ResizeObserver attached, the card left with its chart and no legend; a
 *  standalone chart's title selector no longer redraws it either, as `requestAccentRedraw` is
 *  assigned after that draw); on a later redraw it leaves that chart without a legend and escapes
 *  the redraw. `tooltip` runs only on hover: a throw escapes the event handler and that move does
 *  not update the card — none appears if none was showing, and a card from an earlier successful
 *  move stays with its earlier content (the band handler builds the HTML before touching it). See
 *  CONFIG-SPEC.md's Hooks section, gated by test/config-spec-claims.test.ts. */
export interface RenderHooks {
  /** Screen-only — see `TooltipHookCtx`. Replaces a hover card's content (markup); the engine keeps
   *  hit-testing, positioning and the highlight. */
  tooltip?: (ctx: TooltipHookCtx) => string | null;
  /** Screen-only — see `TooltipHeaderHookCtx`. Replaces a hover card's header TEXT: the engine
   *  escapes the return, so it is plain text, never markup. Runs before `tooltip`. */
  tooltipHeader?: (ctx: TooltipHeaderHookCtx) => string | null;
  /** Replaces one legend row's key markup. */
  legendKey?: (ctx: LegendKeyHookCtx) => string | null;
  /** Rewrites one axis tick's text (e.g. thousands separators). Identical on screen and export. */
  tickLabel?: (value: number, ctx: TickLabelHookCtx) => string | null;
  /** Rewrites one numeric x-axis tick's text (e.g. `Month 12`). Identical on screen and export.
   *  Separate from `tickLabel`, which is never called for these ticks. `x_ticks` thinning measures
   *  `ctx.rendered`, not the returned text. */
  positionTickLabel?: (value: number, ctx: PositionTickLabelHookCtx) => string | null;
  /** Replaces one in-mark value label's text. Identical on screen and export. */
  valueLabel?: (ctx: ValueLabelHookCtx) => string | null;
  /** Escape hatch: runs against the assembled SVG, on both the live and export paths (`ctx.phase`
   *  distinguishes them). Mutates in place; returns nothing. */
  afterRender?: (svg: SVGSVGElement, ctx: AfterRenderCtx) => void;
}
