// `tbl-chart validate`'s warnings for callouts and value labels printed over bars in an ink that does not read there,
// for labels no place clears of the bars, lines or dots (bar-clear.ts), and for callouts a horizontal chart does not draw. The
// chart is laid out as it would be drawn, and nothing is drawn, so no DOM is needed (pane.ts measureOnly).
import { INNER_W } from "../embed/figure-chrome";
import { drawsLinesOrDots, hasTopLabels } from "./bar-clear";
import { LEGEND_COLUMN_WIDTH, LEGEND_GAP, legendInRightColumn } from "./legend-layout";
import { applyViewState, defaultViewState } from "../spec/view-state";
import { emptyPickerMessage } from "../spec/controls";
import { valueAxisIsX } from "../spec/dumbbell-orientation";
import { filterRowsBySelections, resolveSelections } from "../spec/title";
import { resolveAnnotations } from "../spec/annotations";
import type { ChartSpec, PointCallout } from "../spec/types";
import type { TidyRow } from "../data/index";
import { FIXED_CHART_HEIGHT, figurePaneHeight, growsWithRows, horizontalBarChartHeight, renderFigure } from "./figure";
import { HPANE_GAP, sharedPaneSeries } from "./horizontal-panes";
import { horizontalPanes } from "../spec/facet-groups";
import { renderChart } from "./index";
import { resolveAccentColor } from "./palette";
import { valueLabelWarnings } from "./label-ink";
import { normalizeSpec } from "./util";
import { resolveColumns } from "../spec/columns";

/** Px between the panes of the default PNG export's grid (embed/export-png.ts COL_GAP). */
const PANE_GAP = 20;

/** The warning for callouts on horizontal grouped bars, which draw none: always, or where panes with one series each fold
 *  into one chart on a narrow page (horizontal-panes.ts fallbackSpec). `series` is what one chart or pane draws. */
function undrawnCallouts(spec: ChartSpec, points: PointCallout[], series: number, folds: boolean): string | null {
  const grouped = spec.chartType === "bar" && spec.orientation === "horizontal" && series > 1;
  if (!points.length || !(grouped || folds)) return null;
  const names = [...new Set(points.map((p) => `${JSON.stringify(p.label)} at x ${JSON.stringify(p.x)}`))];
  const list = `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
  return grouped
    ? `annotations.points: horizontal grouped bars draw no callouts, so these are not drawn: ${list}`
    : `annotations.points: on a page too narrow for the panes side by side, they fold into grouped bars, which draw no callouts, so these are not drawn there: ${list}`;
}

/** The chart in its opening view, as wide as the default PNG export draws it and as tall as the page does. */
export function calloutInkWarnings(spec: ChartSpec, rows: TidyRow[]): string[] {
  spec = normalizeSpec(spec);
  const listedTicks = spec.xAxisType === "numeric" && Array.isArray(spec.x_ticks);
  const referenceLabels = resolveAnnotations(spec).yAxis.some((m) => m.label);
  if (!listedTicks && !(drawsLinesOrDots(spec.chartType) && !valueAxisIsX(spec) && (hasTopLabels(spec) || referenceLabels)) && spec.chartType !== "bar" && spec.chartType !== "stacked" && spec.chartType !== "histogram" && spec.chartType !== "waterfall" && spec.chartType !== "area") return [];
  ({ spec, rows } = applyViewState(spec, rows, defaultViewState(spec)));
  // A stack prints its net totals unless told not to; a waterfall its levels only when told to.
  const valueLabels = spec.chartType === "stacked" || (spec.chartType === "waterfall" && spec.valueLabels?.show === true);
  const { points, xAxis, yAxis, bands } = resolveAnnotations(spec);
  if ((!listedTicks && !valueLabels && !points.length && ![...xAxis, ...yAxis, ...bands, ...(spec.overlays ?? [])].some((a) => a.label)) || emptyPickerMessage(spec)) return [];
  const selections = resolveSelections(spec);
  const accentColor = resolveAccentColor(spec, selections);
  const found: string[] = [];
  let onLabels: string[];
  let undrawn: string | null;
  const opts = (note: (w: string) => void) => ({ measureOnly: note, heightFromModel: true, selections, ...(accentColor ? { accentColor } : {}) });
  if (spec.small_multiples) {
    const size = horizontalPanes(spec)
      ? { gridWidth: INNER_W, gridGap: HPANE_GAP }
      : { gridWidth: INNER_W, gridGap: PANE_GAP, height: figurePaneHeight(spec) };
    const figure = (width?: number, note: (w: string) => void = () => {}) => renderFigure(spec, rows, { ...opts(note), ...size, ...(width != null ? { width } : {}) });
    // A per-pane figure's panes are each given their width, which its number of columns decides.
    const equal = !horizontalPanes(spec) && spec.small_multiples.mode === "per-pane";
    const cols = equal ? figure(INNER_W).columns : 1;
    const { panes, labelWarnings = [] } = figure(equal ? Math.floor((INNER_W - PANE_GAP * (cols - 1)) / cols) : undefined, (w) => found.push(w));
    const { facet, series } = resolveColumns(spec, rows);
    // A normalized stack keeps its panes at every width (horizontal-panes.ts resolveHorizontalPaneLayout).
    const folds = horizontalPanes(spec) && facet != null && series === facet && panes.length > 1 && !(spec.chartType === "stacked" && spec.barStack?.normalize === true);
    undrawn = undrawnCallouts(spec, points, horizontalPanes(spec) ? sharedPaneSeries(spec, filterRowsBySelections(spec, rows, selections), panes[0]?.value ?? "").length : 1, folds);
    onLabels = valueLabelWarnings(panes.flatMap((p) => p.labelNotes ?? []), horizontalPanes(spec)).concat(labelWarnings);
  } else {
    const drawn = filterRowsBySelections(spec, rows, selections);
    const height = growsWithRows(spec) ? horizontalBarChartHeight(spec, drawn) : FIXED_CHART_HEIGHT;
    const legend = renderChart(spec, rows, { ...opts(() => {}), width: INNER_W, height }).legendItems ?? [];
    const width = legendInRightColumn(spec, legend, 0, drawn) ? INNER_W - LEGEND_COLUMN_WIDTH - LEGEND_GAP : INNER_W;
    const chart = renderChart(spec, rows, { ...opts((w) => found.push(w)), width, height });
    onLabels = chart.labelWarnings ?? [];
    undrawn = undrawnCallouts(spec, points, chart.seriesOrder.length, false);
  }
  return [...new Set(found), ...onLabels, ...(undrawn ? [undrawn] : [])];
}
