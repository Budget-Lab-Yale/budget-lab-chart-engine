// Horizontal panes (1.22.0, spec/facet-groups.ts): `columns.facet` on a horizontal bar or stacked chart
// draws one row of side-by-side panes. Every pane draws the SAME rows in the SAME order, and only the
// leftmost one labels them, in a label column to its left. That makes the figure's row order the
// alignment invariant: it is decided once here, over every drawn pane's rows, and handed to each pane
// (RenderOptions.sharedRowOrder). A pane that ordered its own rows put values beside the wrong label
// whenever its data reached the categories in another order (the A38 defect).
//
// renderFigure (figure.ts) lays the panes out; the height model is horizontalPanesHeight there.
import type { ChartSpec } from "../spec/types";
import type { TidyRow } from "../data/index";
import type { AnnotationsBlock, XAxisMarker } from "../spec/types";
import { resolveColumns, SINGLE_SERIES_KEY } from "../spec/columns";
import { figurePaneValues } from "../spec/panes";
import { ownValue } from "../spec/own-key";
import { figureSeriesColors } from "./color-map";
import { labelsRepeatAcrossSections, rowsInSectionOrder, sectionCategoryKey } from "../spec/section-key";
import { horizontalLeftGutter, FACETED_CAT_LABEL_PX, SECTION_LABEL_INDENT } from "./axes";
import { drawnRowOrder } from "./pane";
import { normalizeSpec } from "./util";
import { annotationValueGrouping } from "./scales";
import { annotationXValue } from "./number-words";
import { SHARED_LABELLESS_MARGIN_LEFT, TBL } from "./theme";
import { resolveAccentColor, resolveColor } from "./palette";
import { xMarkerLabel, type InternalXMarker } from "../spec/annotations";
import { filterRowsBySelections, hasRowFilter } from "../spec/title";

/** The gap (px) between two horizontal panes, live and in the PNG export. */
export const HPANE_GAP = 20;

/** A horizontal pane's title: section-header type (13px bold), left-aligned at the pane's plot edge. */
export const HPANE_TITLE_FONT_PX = 13;

/** The figure's one row order. `categories` are category keys (`_xc`) in drawn order; `sectionOf`
 *  maps each to its section, null without sections; `sectionKeyed` is whether a label repeats across
 *  sections, so rows are keyed by section and category (spec/section-key.ts). */
export interface PaneRowOrder {
  categories: string[];
  sectionOf: Map<string, string> | null;
  sectionKeyed: boolean;
}

/** The rows of every pane the figure draws, pane by pane in pane order. */
function drawnPaneRows(spec: ChartSpec, rows: TidyRow[]): TidyRow[] {
  const facet = resolveColumns(spec, rows).facet;
  if (!facet) return rows;
  return figurePaneValues(spec, rows, facet).flatMap((v) => rows.filter((r) => (r[facet] as string) === v));
}

/** The row order every pane of a horizontal-panes figure draws, computed ONCE over the rows of every
 *  drawn pane by a pane's own row rule (pane.ts drawnRowOrder: `x_order`, then the order the rows reach
 *  the categories; sections in `section_order`, else as reached). The panes' rows are read pane by
 *  pane in pane order, so the order is the leftmost pane's own: it is the pane that labels them.
 *  Validation gives every pane the same categories (and sections), so no pane draws a row this lacks. */
export function sharedPaneRowOrder(spec: ChartSpec, rows: TidyRow[]): PaneRowOrder {
  spec = normalizeSpec(spec);
  const drawn = drawnPaneRows(spec, rows);
  const cols = resolveColumns(spec, rows);
  const section = cols.section;
  // Keyed when a label repeats across sections in ANY drawn pane's rows (as a pane's row prep reads
  // them, before series_order scopes them), and then in every pane alike: a pane deciding over its own
  // rows alone could key them where another did not, and draw under keys this order does not hold.
  const sectionKeyed = section
    ? labelsRepeatAcrossSections(
        rowsInSectionOrder(drawn, spec.section_order, (r) => r[section] as string),
        (r) => r[cols.x] as string,
        (r) => r[section] as string,
      )
    : false;
  const { categories, sectionOf } = drawnRowOrder(spec, drawn, sectionKeyed);
  return { categories, sectionOf, sectionKeyed };
}

/** The series a horizontal pane lays its rows out for. When `columns.series` is the facet column, each
 *  pane draws one series, its own: `[paneValue]`, one bar per row in the pane's colour. Otherwise the
 *  figure's series, the same for every pane: the series of the drawn panes' rows (a blank series cell is
 *  the series ""), in `series_order` when set (which also filters) and else in the order the rows reach
 *  them. More than one means grouped bars in every pane. */
export function sharedPaneSeries(spec: ChartSpec, rows: TidyRow[], paneValue: string): string[] {
  spec = normalizeSpec(spec);
  const cols = resolveColumns(spec, rows);
  const series = cols.series;
  if (series && series === cols.facet) return [paneValue];
  const section = cols.section;
  const drawn = rowsInSectionOrder(drawnPaneRows(spec, rows), spec.section_order, section ? (r) => r[section] as string : null);
  const seen: string[] = [];
  for (const r of drawn) {
    const s = series ? ((r[series] as string | undefined) ?? "") : SINGLE_SERIES_KEY;
    if (!seen.includes(s)) seen.push(s);
  }
  return spec.series_order?.length ? spec.series_order.filter((s) => seen.includes(s)) : seen;
}

/** The figure's label column (px): the leftmost pane's left gutter, wide enough for the longest of the
 *  shared row labels at the horizontal label font, plus the section indent when sectioned, as a single
 *  chart's (marks/category-band.ts bandGutter). */
export function horizontalPanesGutter(spec: ChartSpec, order: PaneRowOrder): number {
  return horizontalLeftGutter(order.categories, {
    fontSize: FACETED_CAT_LABEL_PX,
    indent: order.sectionOf ? SECTION_LABEL_INDENT : 0,
  });
}

/** Where a pane's title starts within its cell: its plot's left edge, the label column in the leftmost
 *  pane and the label-less margin in the others. */
export function horizontalPaneTitleDx(col: number, gutter: number): number {
  return col === 0 ? gutter : SHARED_LABELLESS_MARGIN_LEFT;
}

// --- The live narrow fallback (render-live's horizontal-panes controller, live/hpanes-controller.ts) ---
// Below the width the panes need, the live card draws one chart in their place. The PNG export always
// draws the panes.

/** The room (px) each pane takes beside the label column at the narrowest the panes are drawn: its plot,
 *  its right margin (TBL_MARGIN_RIGHT, 16) and, past the first pane, its label-less left margin
 *  (SHARED_LABELLESS_MARGIN_LEFT, 2), so a plot is never narrower than 160 − 16 − 2 = 142px. That keeps
 *  a pane's value axis to two or three ticks a label apart (Plot puts a tick about every 80px) and leaves
 *  room past the bar ends for a value pill of five or six characters ("−12.3%"). Narrower, a pane's
 *  ticks crowd and its pills run off the plot, and the fallback reads better. */
export const HPANE_MIN_PLOT_WIDTH = 160;

/** Hysteresis (px): a card the panes no longer fit switches to the fallback below panesRequiredWidth,
 *  and back to the panes only at panesRequiredWidth + this or wider, so a card resized across the
 *  threshold does not flip with every pixel. */
export const HPANE_HYSTERESIS_PX = 24;

/** The width (px) a horizontal-panes card needs to draw its panes: the label column, each drawn pane's
 *  HPANE_MIN_PLOT_WIDTH and the HPANE_GAP between them. `rows` are the rows drawn (after any filtering
 *  title selector), which decide the panes and the label column. */
export function panesRequiredWidth(spec: ChartSpec, rows: TidyRow[]): number {
  spec = normalizeSpec(spec);
  const facet = resolveColumns(spec, rows).facet;
  const n = facet ? figurePaneValues(spec, rows, facet).length : 0;
  if (n === 0) return 0;
  const gutter = horizontalPanesGutter(spec, sharedPaneRowOrder(spec, rows));
  return gutter + n * HPANE_MIN_PLOT_WIDTH + (n - 1) * HPANE_GAP;
}

/** What a horizontal-panes card `width` px wide draws: `"panes"`, or below panesRequiredWidth the
 *  fallback, `"grouped"` when `columns.series` is the facet column and `"blocks"` otherwise. `current`
 *  is what the card draws now: a card drawing a fallback keeps it below panesRequiredWidth +
 *  HPANE_HYSTERESIS_PX. A normalized stack (`barStack.normalize`) whose series is the facet draws its
 *  panes at every width: each pane is one series, a 100% bar in every row, and grouped bars have no
 *  form that keeps that (they would draw the raw values under the stack's percent axis). */
export function resolveHorizontalPaneLayout(
  spec: ChartSpec,
  rows: TidyRow[],
  width: number,
  current?: "panes" | "grouped" | "blocks",
): "panes" | "grouped" | "blocks" {
  const cols = resolveColumns(normalizeSpec(spec), rows);
  const grouped = cols.series != null && cols.series === cols.facet;
  if (grouped && spec.chartType === "stacked" && spec.barStack?.normalize === true) return "panes";
  const required = panesRequiredWidth(spec, rows);
  const limit = current != null && current !== "panes" ? required + HPANE_HYSTERESIS_PX : required;
  if (width >= limit) return "panes";
  return grouped ? "grouped" : "blocks";
}

/** What fallbackSpec returns: the one chart's spec and rows, and `paletteSeries`, the figure's series
 *  list, for the render's RenderOptions.paletteSeries, so a bar takes the palette position its series
 *  has in the panes. `"blocks"` adds `blocks`, each block's `columns.section` value -> the pane (and
 *  the section, with `columns.section`) it stands for, and `rowOrder`, the panes' row order the rows
 *  follow (sharedPaneRowOrder's category keys). */
export interface FallbackChart {
  spec: ChartSpec;
  rows: TidyRow[];
  paletteSeries: string[];
  blocks?: Map<string, { facet: string; section?: string }>;
  rowOrder?: string[];
  /** `"blocks"`: every block value the rows hold (drawn or not) -> its pane, for
   *  RenderOptions.stackPaneOf. */
  paneOf?: (block: string) => string;
  /** `"blocks"` of a mono stack: the rows and series the figure ranks its shades over (figure.ts), for
   *  RenderOptions.monoBasisRows and monoBasisSeries: every pane's rows under every selection, with the
   *  sections `section_order` leaves out. `rows` and `series_order` lack some of these. */
  monoBasis?: { monoBasisRows: TidyRow[]; monoBasisSeries: string[] };
}

/** The chart a narrow card draws in place of horizontal panes (`layout` from
 *  resolveHorizontalPaneLayout), for the live `selections`. `"grouped"` (`columns.series` is the facet
 *  column): one horizontal bar chart with a bar per pane side by side in each row.
 *  - `rows` are the rows of every pane the figure can draw (`figurePaneValues`, so `pane_order` stays an
 *    inclusion filter), read pane by pane in pane order: the chart's own row rule then gives the rows
 *    the panes' shared order (sharedPaneRowOrder), sections included.
 *  - `series_order` is the panes' legend order (the figure's series list, color-map.ts
 *    figureSeriesColors) less every pane the selections leave undrawn; each pane's title becomes its
 *    `series_labels` entry (an existing `series_labels` entry wins).
 *  - A facet-scoped annotation of a pane not drawn under the selections is dropped. Each remaining
 *    facet-scoped `annotations.xAxis` line is unscoped and drawn in the colour its pane's bars are
 *    painted in the fallback (over its own `color`), so colour ties it to its bars. Its label, once its
 *    `{value}` is substituted, is prefixed with the pane title ("Pre-substitution: Total 1.9%"), except
 *    on a line keyed in the legend (`legend: true`), whose label is its legend row's identity: it stays
 *    as is, so a pin on it carries across the swap.
 *  - `columns.facet` and `small_multiples` are deleted. A `stacked` chart becomes a `bar` (without
 *    `barStack`): each of its panes is one series, which a single chart would stack into one bar.
 *  - `paletteSeries` is the figure's series list, for the render's RenderOptions.paletteSeries, so a
 *    bar takes the palette position its pane's series has.
 *  `"blocks"` (`columns.series` is not the facet column): see blocksFallback. */
export function fallbackSpec(
  spec: ChartSpec,
  rows: TidyRow[],
  layout: "grouped" | "blocks",
  selections: Record<string, string> = {},
): FallbackChart {
  if (layout === "blocks") return blocksFallback(normalizeSpec(spec), rows, selections);
  spec = normalizeSpec(spec);
  const cols = resolveColumns(spec, rows);
  const facet = cols.facet;
  if (!facet || cols.series !== facet) {
    throw new Error("fallbackSpec: the \"grouped\" fallback needs columns.series to be columns.facet");
  }
  // As renderFigure reads them: the figure's series and colours over every row; the panes over the
  // rows in section order, and the panes drawn over the rows the selections keep.
  const { series: figureSeries, groups, colors } = figureSeriesColors(spec, rows, cols.series);
  const section = cols.section;
  const sectioned = rowsInSectionOrder(rows, spec.section_order, section ? (r) => r[section] as string : null);
  const panes = figurePaneValues(spec, sectioned, facet);
  const drawn = new Set(
    hasRowFilter(spec) ? figurePaneValues(spec, filterRowsBySelections(spec, sectioned, selections), facet) : panes,
  );
  const titleOf = (v: string): string => ownValue(spec.small_multiples?.pane_titles, v) ?? v;

  const seriesOrder = figureSeries.filter((v) => drawn.has(v));
  // Object.fromEntries defines own keys, so a facet value such as "__proto__" stays a key.
  const seriesLabels: Record<string, string> = Object.fromEntries([
    ...panes.flatMap((v) => {
      const title = ownValue(spec.small_multiples?.pane_titles, v);
      return title != null ? [[v, title] as const] : [];
    }),
    ...Object.entries(spec.series_labels ?? {}),
  ]);

  // The colour each pane's bars are painted in the fallback (marks/bar.ts fillFor; renderChart's
  // title-selector accent on a lone series).
  const highlight = spec.highlightSeries?.length ? new Set(spec.highlightSeries) : null;
  const accent = seriesOrder.length === 1 && !groups?.has(seriesOrder[0]!) ? resolveAccentColor(spec, selections) : undefined;
  // One pane left draws single-series bars, which take `bar_color` (under the accent) and
  // `category_colors` as the pane does: the line takes `bar_color`, and keeps its own `color` under
  // `category_colors` (no one colour is its bars').
  const single = seriesOrder.length === 1;
  const paint = (v: string): string | undefined => {
    if (highlight && !highlight.has(v)) return TBL.color.annotationDim;
    if (single && spec.category_colors) return undefined;
    return accent ?? (single ? resolveColor(spec.bar_color) : undefined) ?? colors.get(v);
  };

  const inScope = <T extends { facet?: string }>(list: T[] | undefined): T[] | undefined =>
    list?.filter((m) => m.facet == null || drawn.has(m.facet));
  // Legend-keyed facet-scoped lines that share a label: one legend row would key every pane's line
  // with the first one's swatch, so each is prefixed (and keyed apart) as an unkeyed line is.
  const sharedKeyLabels = (list: XAxisMarker[] | undefined): Set<string> => {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const m of inScope(list) ?? []) {
      if (m.facet == null || m.legend !== true || !m.label) continue;
      if (seen.has(m.label)) shared.add(m.label);
      seen.add(m.label);
    }
    return shared;
  };
  const recolour = (list: XAxisMarker[] | undefined): XAxisMarker[] | undefined => {
    const shared = sharedKeyLabels(list);
    return inScope(list)?.map((m) => {
      if (m.facet == null) return m;
      const { facet: v, value_format: _fmt, ...rest } = m;
      const color = paint(v);
      const out: XAxisMarker = { ...rest, ...(color ? { color } : {}) };
      if (m.label && m.legend === true && !shared.has(m.label)) {
        // The legend row's identity is its label: unchanged, so a pin carries across the swap.
        if (m.value_format) out.value_format = m.value_format;
      } else if (m.label) {
        // Substituted here, before the title joins it; a `{value}` in the title stays as written (the
        // word joiner keeps the render's own substitution off it, and draws nothing).
        out.label = `${titleOf(v).replaceAll("{value}", "{\u2060value}")}: ${xMarkerLabel(m, annotationValueGrouping(spec, "x"), annotationXValue(spec))}`;
      }
      return out;
    });
  };

  // The panes' only legend slot is the top one (a single chart could put it on the right, reversed).
  const out: ChartSpec = { ...spec, series_order: seriesOrder, series_labels: seriesLabels, legendPosition: "top" };
  if (spec.chartType === "stacked") {
    out.chartType = "bar";
    delete out.barStack;
  }
  const { facet: _facet, ...columns } = spec.columns ?? {};
  out.columns = columns as ChartSpec["columns"];
  delete out.small_multiples;
  if (spec.annotations) {
    const a: AnnotationsBlock = { ...spec.annotations };
    if (a.xAxis) a.xAxis = recolour(a.xAxis);
    if (a.yAxis) a.yAxis = inScope(a.yAxis);
    if (a.points) a.points = inScope(a.points);
    out.annotations = a;
  }
  if (spec.xAxisPolicy?.markers) out.xAxisPolicy = { ...spec.xAxisPolicy, markers: recolour(spec.xAxisPolicy.markers) };
  if (spec.yAxisPolicy?.markers) out.yAxisPolicy = { ...spec.yAxisPolicy, markers: inScope(spec.yAxisPolicy.markers) };
  if (spec.overlays) out.overlays = inScope(spec.overlays);
  const paneRows = panes.flatMap((v) => sectioned.filter((r) => (r[facet] as string) === v));
  return { spec: out, rows: paneRows, paletteSeries: figureSeries };
}

/** The `"blocks"` fallback (`columns.series` is not the facet column): one sectioned horizontal chart
 *  of the same type, each pane drawn as a block of rows headed by its title, with the series grouped
 *  (or stacked) in each row as in the panes.
 *  - The blocks are `columns.section`: the facet column, in `section_order` = the panes drawn, in
 *    pane order, and `section_labels` = their titles. With a `columns.section` of its own, every row
 *    gets a block value in a column of its own, one per (facet, section) pair, the blocks ordered
 *    facet-major (each pane's sections in the panes' section order), headed "<pane title> · <section
 *    label>": the engine draws one level of sections.
 *  - `rows` are the rows of every pane the figure can draw, pane by pane in pane order, each pane's
 *    in the panes' shared row order (sharedPaneRowOrder over the rows the selections keep), so every
 *    block lists its rows as the panes do.
 *  - `series_order` (with a series column) is the panes' legend order: the figure's series list less
 *    the series no drawn pane's kept rows hold. Colours are the panes' (`paletteSeries`); nothing is
 *    recoloured.
 *  - Each facet-scoped `annotations.xAxis` line (or `xAxisPolicy.markers`, whichever the chart reads)
 *    becomes one line per block of its pane that the selections draw, each spanning only that block's
 *    rows (`_block`). The first carries the label (and `legend`), so the pane draws its label once and
 *    keys one legend row; the others draw the line alone. A line of a pane not drawn is dropped, as
 *    are facet-scoped `yAxis`, `points` and `overlays` entries of such a pane.
 *  - `columns.facet` and `small_multiples` are deleted. */
function blocksFallback(spec: ChartSpec, rows: TidyRow[], selections: Record<string, string>): FallbackChart {
  const cols = resolveColumns(spec, rows);
  const facet = cols.facet;
  if (!facet || (cols.series != null && cols.series === facet)) {
    throw new Error("fallbackSpec: the \"blocks\" fallback needs columns.series other than columns.facet");
  }
  const { series: figureSeries } = figureSeriesColors(spec, rows, cols.series);
  const section = cols.section;
  const sectioned = rowsInSectionOrder(rows, spec.section_order, section ? (r) => r[section] as string : null);
  const panes = figurePaneValues(spec, sectioned, facet);
  const filtering = hasRowFilter(spec);
  const kept = filtering ? filterRowsBySelections(spec, sectioned, selections) : sectioned;
  const drawnPanes = filtering ? figurePaneValues(spec, kept, facet) : panes;
  const drawn = new Set(drawnPanes);
  const titleOf = (v: string): string => ownValue(spec.small_multiples?.pane_titles, v) ?? v;

  // The panes' one row order, over the rows the selections keep (the panes the grid would draw).
  const order = sharedPaneRowOrder(spec, filtering ? filterRowsBySelections(spec, rows, selections) : rows);
  const rank = new Map(order.categories.map((c, i) => [c, i] as const));
  const keyOf = (r: TidyRow): string => {
    const c = (r[cols.x] as string | undefined) ?? "";
    return order.sectionKeyed && section && c !== "" ? sectionCategoryKey((r[section] as string | undefined) ?? "", c) : c;
  };
  const inRowOrder = (list: TidyRow[]): TidyRow[] =>
    list
      .map((r, i) => ({ r, i, k: rank.get(keyOf(r)) ?? Infinity }))
      .sort((a, b) => a.k - b.k || a.i - b.i)
      .map((x) => x.r);

  const blocks = new Map<string, { facet: string; section?: string }>();
  let blockCol: string = facet;
  let paneRows: TidyRow[];
  if (!section) {
    for (const v of drawnPanes) blocks.set(v, { facet: v });
    paneRows = panes.flatMap((v) => inRowOrder(sectioned.filter((r) => (r[facet] as string) === v)));
  } else {
    // A column no row has, for the block value.
    blockCol = "__hpane_block";
    while (rows.some((r) => Object.prototype.hasOwnProperty.call(r, blockCol))) blockCol = `_${blockCol}`;
    // JSON-encoding the pair keeps distinct pairs distinct whatever characters the values hold (a
    // joined "<facet><sep><section>" merged ("a", "b<sep>c") with ("a<sep>b", "c")). The value is
    // opaque: `blocks` maps it back to its pair, and nothing parses it.
    const blockOf = (v: string, s: string): string => JSON.stringify([v, s]);
    paneRows = panes.flatMap((v) =>
      inRowOrder(sectioned.filter((r) => (r[facet] as string) === v)).map(
        (r) => ({ ...r, [blockCol]: blockOf(v, (r[section] as string | undefined) ?? "") }) as TidyRow,
      ),
    );
    // The panes' sections, in the order they draw them; each pane's blocks those its kept rows hold.
    const sections = [...new Set(order.categories.map((c) => order.sectionOf?.get(c) ?? ""))];
    const held = new Set(kept.map((r) => blockOf(r[facet] as string, (r[section] as string | undefined) ?? "")));
    for (const v of drawnPanes) {
      for (const s of sections) if (held.has(blockOf(v, s))) blocks.set(blockOf(v, s), { facet: v, section: s });
    }
  }
  const sectionOrder = [...blocks.keys()];
  // Object.fromEntries defines own keys, so a facet value such as "__proto__" stays a key.
  const sectionLabels: Record<string, string> = Object.fromEntries(
    [...blocks].map(([k, b]) => [
      k,
      b.section == null ? titleOf(b.facet) : `${titleOf(b.facet)} · ${ownValue(spec.section_labels, b.section) ?? b.section}`,
    ]),
  );

  const inScope = <T extends { facet?: string }>(list: T[] | undefined): T[] | undefined =>
    list?.filter((m) => m.facet == null || drawn.has(m.facet));
  const scoped = (list: XAxisMarker[] | undefined): InternalXMarker[] | undefined =>
    list?.flatMap((m): InternalXMarker[] => {
      if (m.facet == null) return [m];
      const { facet: v, ...line } = m;
      const own = sectionOrder.filter((k) => blocks.get(k)!.facet === v);
      // The label, its placement and its legend key go with the pane's first block only.
      const { label: _l, value_format: _f, legend: _k, labelSide: _s, labelPosition: _p, labelDx: _x, labelDy: _y, ...bare } = line;
      return own.map((k, i) => ({ ...(i === 0 ? line : bare), _block: k }));
    });

  // The panes' only legend slot is the top one (a single chart could put it on the right, reversed).
  const out: ChartSpec = { ...spec, section_order: sectionOrder, section_labels: sectionLabels, legendPosition: "top" };
  if (cols.series != null) {
    const series = cols.series;
    const present = new Set(kept.filter((r) => drawn.has(r[facet] as string)).map((r) => (r[series] as string | undefined) ?? ""));
    out.series_order = figureSeries.filter((s) => present.has(s));
  }
  const { facet: _facet, ...columns } = spec.columns ?? {};
  out.columns = { ...columns, section: blockCol } as ChartSpec["columns"];
  delete out.small_multiples;
  if (spec.annotations) {
    const a: AnnotationsBlock = { ...spec.annotations };
    if (a.xAxis) a.xAxis = scoped(a.xAxis);
    if (a.yAxis) a.yAxis = inScope(a.yAxis);
    if (a.points) a.points = inScope(a.points);
    out.annotations = a;
  }
  if (spec.xAxisPolicy?.markers) out.xAxisPolicy = { ...spec.xAxisPolicy, markers: scoped(spec.xAxisPolicy.markers) };
  if (spec.yAxisPolicy?.markers) out.yAxisPolicy = { ...spec.yAxisPolicy, markers: inScope(spec.yAxisPolicy.markers) };
  if (spec.overlays) out.overlays = inScope(spec.overlays);
  const paneOfBlock = new Map(paneRows.map((r) => [r[blockCol] as string, r[facet] as string] as const));
  const paneOf = (block: string): string => paneOfBlock.get(block) ?? block;
  let monoBasis: FallbackChart["monoBasis"];
  if (spec.chartType === "stacked" && spec.barStack?.mono?.base != null) {
    const basis = panes.flatMap((v) => rows.filter((r) => (r[facet] as string) === v));
    const reached = new Set(basis.map((r) => (cols.series ? ((r[cols.series] as string | undefined) ?? "") : SINGLE_SERIES_KEY)));
    monoBasis = {
      // The block column holds each row's section here; only a series' sum is read off these rows.
      monoBasisRows: section ? basis.map((r) => ({ ...r, [blockCol]: r[section] ?? "" }) as TidyRow) : basis,
      monoBasisSeries: spec.series_order?.length ? spec.series_order.filter((s) => reached.has(s)) : [...reached],
    };
  }
  return { spec: out, rows: paneRows, paletteSeries: figureSeries, blocks, rowOrder: order.categories, paneOf, ...(monoBasis ? { monoBasis } : {}) };
}

/** The row `setHover(category, { facet })` draws on the `"blocks"` fallback `fb`: `category` in the
 *  first block of pane `facet` that the `selections` draw it in, as the key the chart draws that row
 *  under (spec/section-key.ts: keyed when a label repeats across blocks), or null when no such block
 *  draws it. */
export function blockHoverTarget(
  fb: FallbackChart,
  selections: Record<string, string>,
  category: string,
  facet: string,
): string | null {
  const block = fb.spec.columns?.section;
  if (!fb.blocks || !block) return null;
  const x = resolveColumns(fb.spec, fb.rows).x;
  const filtered = hasRowFilter(fb.spec) ? filterRowsBySelections(fb.spec, fb.rows, selections) : fb.rows;
  const drawn = rowsInSectionOrder(filtered, fb.spec.section_order, (r) => r[block] as string);
  for (const [k, b] of fb.blocks) {
    if (b.facet !== facet || !drawn.some((r) => r[block] === k && r[x] === category)) continue;
    const keyed = labelsRepeatAcrossSections(drawn, (r) => r[x] as string, (r) => r[block] as string);
    return keyed ? sectionCategoryKey(k, category) : category;
  }
  return null;
}
