// `tbl-chart validate`'s warnings for callouts printed over bars in an ink that does not read there. The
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
import { normalizeSpec } from "./util";

/** Px between the panes of the default PNG export's grid (embed/export-png.ts COL_GAP). */
const PANE_GAP = 20;

/** The chart in its opening view, as wide as the default PNG export draws it and as tall as the page does. */
export function calloutInkWarnings(spec: ChartSpec, rows: TidyRow[]): string[] {
  spec = normalizeSpec(spec);
  if (spec.chartType !== "bar" && spec.chartType !== "stacked" && spec.chartType !== "histogram") return [];
  ({ spec, rows } = applyViewState(spec, rows, defaultViewState(spec)));
  if (!resolveAnnotations(spec).points.length || emptyPickerMessage(spec)) return [];
  const selections = resolveSelections(spec);
  const accentColor = resolveAccentColor(spec, selections);
  const found: string[] = [];
  const opts = (note: (w: string) => void) => ({ measureOnly: note, heightFromModel: true, selections, ...(accentColor ? { accentColor } : {}) });
  if (spec.small_multiples) {
    const size = horizontalPanes(spec)
      ? { gridWidth: INNER_W, gridGap: HPANE_GAP }
      : { gridWidth: INNER_W, gridGap: PANE_GAP, height: figurePaneHeight(spec) };
    const figure = (width?: number, note: (w: string) => void = () => {}) => renderFigure(spec, rows, { ...opts(note), ...size, ...(width != null ? { width } : {}) });
    // A per-pane figure's panes are each given their width, which its number of columns decides.
    const equal = !horizontalPanes(spec) && spec.small_multiples.mode === "per-pane";
    const cols = equal ? figure(INNER_W).columns : 1;
    figure(equal ? Math.floor((INNER_W - PANE_GAP * (cols - 1)) / cols) : undefined, (w) => found.push(w));
  } else {
    const drawn = filterRowsBySelections(spec, rows, selections);
    const height = growsWithRows(spec) ? horizontalBarChartHeight(spec, drawn) : FIXED_CHART_HEIGHT;
    const legend = renderChart(spec, rows, { ...opts(() => {}), width: INNER_W, height }).legendItems ?? [];
    const width = legendInRightColumn(spec, legend, 0, drawn) ? INNER_W - LEGEND_COLUMN_WIDTH - LEGEND_GAP : INNER_W;
    renderChart(spec, rows, { ...opts((w) => found.push(w)), width, height });
  }
  return [...new Set(found)];
}
