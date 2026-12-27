// States a spec's own fields and data put the chart in, where the engine cannot draw: the live card
// shows an error in place of the plot and the PNG export throws. Data validation reports them, in the
// card's words where the card's say what is wrong.
//
// Each check mirrors one throw, named beside it, and must never fire on a chart that draws: a missed
// one is an error card the author sees, a false one breaks a published figure on the next repin.
import type { ChartSpec } from "./types";
import type { TidyRow } from "../data/index";
import { isPreBinned, type ResolvedColumns } from "./columns";
import { ownValue } from "./own-key";
import { figurePaneValues } from "./panes";
import { parseDate } from "./parse-time";
import { rowsInSectionOrder } from "./section-key";
import { paneRows, paneSeries, seriesOf } from "./texture-grounds";
import { filterRowsBySelections, filteringSelections, selectionCount, SELECTOR_COMBINATION_LIMIT } from "./title";
import { applyControls, defaultViewState, type ViewState } from "./view-state";

/** The view the chart opens in, and the same view with each other option of a menu that filters rows. */
function views(spec: ChartSpec): ViewState[] {
  const opening = defaultViewState(spec);
  const others = (spec.controls ?? []).flatMap((c) =>
    c.kind !== "menu" || c.column == null
      ? []
      : c.options.filter((o) => o.id !== opening.controls![c.id]).map((o) => ({ ...opening, controls: { ...opening.controls, [c.id]: o.id } })));
  return [opening, ...others];
}

/** The rows each selection of the title selectors that filter keeps; `rows` alone when none does. */
function selectedRows(spec: ChartSpec, rows: TidyRow[]): TidyRow[][] {
  if (selectionCount(spec) > SELECTOR_COMBINATION_LIMIT) return []; // refused already (validate.ts)
  const kept = [...filteringSelections(spec)].map((selections) => filterRowsBySelections(spec, rows, selections));
  return kept.length ? kept : [rows];
}

/** The rows in the sections `section_order` draws. */
const rowsInScope = (spec: ChartSpec, rows: TidyRow[], { section }: ResolvedColumns): TidyRow[] =>
  rowsInSectionOrder(rows, spec.section_order, section ? (r) => r[section] : null);

/** No row to draw (engine/pane.ts), or no pane: every facet cell in the sections drawn is blank
 *  (engine/figure.ts). */
function emptyStateError(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string | null {
  const inScope = rowsInScope(spec, rows, cols);
  if (spec.small_multiples && cols.facet) {
    return figurePaneValues(spec, inScope, cols.facet).length ? null : "No panes: facet_field produced no values in scope.";
  }
  // With no row, a histogram the engine bins draws an empty frame.
  if (spec.chartType === "histogram" && !isPreBinned(cols)) return null;
  return inScope.length ? null : "No data.";
}

/** A textured area series with rows in a pane and no value in any of them: an area draws no path for
 *  it, and engine/assemble-plot.ts refuses a texture that reached no mark. Every other filled chart
 *  type draws a bar of no height, which takes the texture. */
function unpaintedTextureErrors(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string[] {
  if (spec.chartType !== "area" || !spec.series_patterns) return [];
  return paneRows(spec, rows, cols).flatMap((pane) =>
    paneSeries(spec, pane, cols).flatMap((series) => {
      const texture = ownValue(spec.series_patterns, series);
      if (texture === undefined || pane.some((r) => seriesOf(r, cols) === series && (r[cols.value] ?? "") !== "")) return [];
      return [
        `series_patterns: ${JSON.stringify(series)} declares a ${JSON.stringify(texture)} texture, but no mark was painted with it — ` +
        `the chart drew no filled mark for that series`,
      ];
    }));
}

/** The render makes several objects and a bar for each bin, so this many need more memory than a
 *  browser tab or Node has. */
const MAX_BINS = 1e8;
const DAY_MS = 86400000;

/** The rows each set of bin edges is cut over (engine/figure.ts figureBinThresholds, engine/pane.ts):
 *  all of a lone chart's or a shared figure's, one pane's under `mode: per-pane`. A title selector
 *  changes the bars, not the edges, so its options only decide which panes draw. */
function binScopes(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): TidyRow[][] {
  const { facet } = cols;
  const inScope = rowsInScope(spec, rows, cols);
  if (!spec.small_multiples || !facet || spec.small_multiples.mode !== "per-pane") return [inScope];
  const drawn = new Set(selectedRows(spec, inScope).flatMap((kept) => figurePaneValues(spec, kept, facet)));
  return [...drawn].map((pane) => inScope.filter((r) => r[facet] === pane));
}

/** The most bins an authored count or width cuts one scope of a raw histogram into, by the arithmetic
 *  of engine/histogram-bin.ts computeThresholds, short last bin aside. 0 where the engine picks the
 *  count or the width is a calendar interval. Never more than the engine cuts: a refusal reads it. */
export function binCount(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): number {
  const { bins, binWidth, domain } = spec.histogram ?? {};
  if (spec.chartType !== "histogram" || isPreBinned(cols) || (bins == null && binWidth == null)) return 0;
  const temporal = spec.xAxisType === "temporal";
  const counts = binScopes(spec, rows, cols).map((scope) => {
    let [min, max] = domain ?? [Infinity, -Infinity];
    if (!domain) {
      for (const r of scope) {
        const cell = (r[cols.x] as string) ?? "";
        const x = temporal ? parseDate(cell).getTime() : Number(cell);
        if (!Number.isFinite(x)) continue;
        min = Math.min(min, x);
        max = Math.max(max, x);
      }
    }
    // The engine closes on `max` from 1e-9 short of it, so a span that small is one bin.
    if (!(max - min > 1e-9)) return 1;
    const width = binWidth == null ? (max - min) / bins! : Number(binWidth) * (temporal ? DAY_MS : 1);
    // Divided first: a span past the largest number is infinite, its bins need not be.
    const count = max / width - min / width;
    return Number.isNaN(count) ? 0 : count;
  });
  return Math.max(0, ...counts);
}

/** An authored bin count or width that cuts more than MAX_BINS bins. */
function binCountError(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string | null {
  const count = binCount(spec, rows, cols);
  if (!(count > MAX_BINS)) return null;
  const { bins, binWidth } = spec.histogram!;
  const field = binWidth == null ? `histogram.bins is ${bins}` : `histogram.binWidth ${JSON.stringify(binWidth)} cuts the x range into ${count.toPrecision(2)} bins`;
  return `${field}, more than a chart can draw`;
}

/** Why the chart cannot be drawn, each reason once, over every view and title selection. Assumes the
 *  columns the spec names exist and every x parses. */
export function drawFailures(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string[] {
  const errors = views(spec).flatMap((view) => {
    const drawn = applyControls(spec, rows, view);
    const states = selectedRows(drawn.spec, drawn.rows).flatMap((kept) => {
      const empty = emptyStateError(drawn.spec, kept, cols);
      return empty ? [empty] : unpaintedTextureErrors(drawn.spec, kept, cols);
    });
    const bins = binCountError(drawn.spec, drawn.rows, cols);
    return bins ? [...states, bins] : states;
  });
  return [...new Set(errors)];
}
