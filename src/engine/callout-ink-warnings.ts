// `tbl-chart validate`'s warnings for callouts and value labels printed over bars in an ink that does not read there,
// and for labels no place clears of the bars (bar-clear.ts). The
// chart is laid out as it would be drawn, and nothing is drawn, so no DOM is needed (pane.ts measureOnly).
import { INNER_W } from "../embed/figure-chrome";
import { LEGEND_COLUMN_WIDTH, LEGEND_GAP, legendInRightColumn } from "./legend-layout";
import { applyViewState, defaultViewState } from "../spec/view-state";
import { emptyPickerMessage } from "../spec/controls";
import { filterRowsBySelections, resolveSelections } from "../spec/title";
import { resolveAnnotations } from "../spec/annotations";
import type { ChartSpec } from "../spec/types";
import type { TidyRow } from "../data/index";
import { FIXED_CHART_HEIGHT, figurePaneHeight, growsWithRows, horizontalBarChartHeight, renderFigure } from "./figure";
import { HPANE_GAP } from "./horizontal-panes";
import { horizontalPanes } from "../spec/facet-groups";
import { renderChart } from "./index";
import { resolveAccentColor } from "./palette";
import { valueLabelWarnings } from "./label-ink";
import { LISTED_TICKS } from "./axes";
import { normalizeSpec } from "./util";

/** Px between the panes of the default PNG export's grid (embed/export-png.ts COL_GAP). */
const PANE_GAP = 20;

/** The chart in its opening view, as wide as the default PNG export draws it and as tall as the page does. */
export function calloutInkWarnings(spec: ChartSpec, rows: TidyRow[]): string[] {
  spec = normalizeSpec(spec);
  const listedTicks = LISTED_TICKS.thin !== "off" && spec.xAxisType === "numeric" && Array.isArray(spec.x_ticks);
  if (!listedTicks && spec.chartType !== "bar" && spec.chartType !== "stacked" && spec.chartType !== "histogram" && spec.chartType !== "waterfall") return [];
  ({ spec, rows } = applyViewState(spec, rows, defaultViewState(spec)));
  // A stack prints its net totals unless told not to; a waterfall its levels only when told to.
  const valueLabels = spec.chartType === "stacked" || (spec.chartType === "waterfall" && spec.valueLabels?.show === true);
  const { points, xAxis, yAxis, bands } = resolveAnnotations(spec);
  if ((!listedTicks && !valueLabels && !points.length && ![...xAxis, ...yAxis, ...bands, ...(spec.overlays ?? [])].some((a) => a.label)) || emptyPickerMessage(spec)) return [];
  const selections = resolveSelections(spec);
  const accentColor = resolveAccentColor(spec, selections);
  const found: string[] = [];
  let onLabels: string[];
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
    onLabels = valueLabelWarnings(panes.flatMap((p) => p.labelNotes ?? []), horizontalPanes(spec)).concat(labelWarnings);
  } else {
    const drawn = filterRowsBySelections(spec, rows, selections);
    const height = growsWithRows(spec) ? horizontalBarChartHeight(spec, drawn) : FIXED_CHART_HEIGHT;
    const legend = renderChart(spec, rows, { ...opts(() => {}), width: INNER_W, height }).legendItems ?? [];
    const width = legendInRightColumn(spec, legend, 0, drawn) ? INNER_W - LEGEND_COLUMN_WIDTH - LEGEND_GAP : INNER_W;
    onLabels = renderChart(spec, rows, { ...opts((w) => found.push(w)), width, height }).labelWarnings ?? [];
  }
  return [...new Set(found), ...onLabels];
}
