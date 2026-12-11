import type { ChartSpec } from "./types";

/** `end_labels: true` on a line chart: its lines are named at their ends, in a gutter right of the
 *  frame, instead of in the legend. Validation rejects `true` on any other chart type. Here, in the
 *  spec layer, so assemble-plot can ask without importing the line builder (which imports it). */
export function drawsEndLabels(spec: ChartSpec): boolean {
  return spec.end_labels === true && spec.chartType === "line";
}
