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

/** The spec and rows of every view, under every selection of the title selectors that filter rows. */
function drawnStates(spec: ChartSpec, rows: TidyRow[]): Array<{ spec: ChartSpec; rows: TidyRow[] }> {
  if (selectionCount(spec) > SELECTOR_COMBINATION_LIMIT) return []; // refused already (validate.ts)
  const filtering = [...filteringSelections(spec)];
  const all = filtering.length ? filtering : [{}]; // no selector filters rows: one state per view
  return views(spec).flatMap((view) => {
    const drawn = applyControls(spec, rows, view);
    return all.map((selections) => ({
      spec: drawn.spec,
      rows: filterRowsBySelections(drawn.spec, drawn.rows, selections),
    }));
  });
}

/** No row in the sections drawn (engine/pane.ts), or no pane: every facet cell there is blank
 *  (engine/figure.ts). */
function emptyStateError(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string | null {
  const { facet, section } = cols;
  const inScope = rowsInSectionOrder(rows, spec.section_order, section ? (r) => r[section] : null);
  if (spec.small_multiples && facet) {
    return figurePaneValues(spec, inScope, facet).length ? null : "No panes: facet_field produced no values in scope.";
  }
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

/** More bins than an array can hold is an "Invalid array length" card; a browser gives out well before. */
const MAX_BINS = 1e8;
const DAY_MS = 86400000;

/** An authored bin count or width that makes more than MAX_BINS bins (engine/histogram-bin.ts). A
 *  calendar interval cannot. */
function binCountError(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string | null {
  const { bins, binWidth, domain } = spec.histogram ?? {};
  if (spec.chartType !== "histogram" || isPreBinned(cols)) return null;
  const temporal = spec.xAxisType === "temporal";
  let count = binWidth == null ? (bins ?? 0) : 0;
  const width = Number(binWidth);
  if (width > 0) {
    const cells = rows.map((r) => (r[cols.x] as string) ?? "");
    const xs = domain ?? cells.map((c) => (temporal ? parseDate(c).getTime() : Number(c)));
    const [min, max] = xs.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)], [Infinity, -Infinity]);
    count = (max! - min!) / (temporal ? width * DAY_MS : width);
  }
  if (!(count > MAX_BINS)) return null;
  const field = binWidth == null ? `histogram.bins is ${bins}` : `histogram.binWidth ${JSON.stringify(binWidth)} cuts the x range into ${count.toPrecision(2)} bins`;
  return `${field}, more than a chart can draw`;
}

/** Why the chart cannot be drawn, each reason once. Assumes the columns the spec names exist and every
 *  x parses. */
export function drawFailures(spec: ChartSpec, rows: TidyRow[], cols: ResolvedColumns): string[] {
  const errors = drawnStates(spec, rows).flatMap((state) => {
    const empty = emptyStateError(state.spec, state.rows, cols);
    return empty ? [empty] : unpaintedTextureErrors(state.spec, state.rows, cols);
  });
  const bins = binCountError(spec, rows, cols);
  if (bins) errors.push(bins);
  return [...new Set(errors)];
}
