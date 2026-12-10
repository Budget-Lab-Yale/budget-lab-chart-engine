// `tooltip_text_column`: a data column whose non-blank cell replaces that row's value in hover cards
// and pills (engine/crosshair). Its validation rules; pure, and must not import src/engine/*.
import type { ChartSpec } from "./types";

/** A histogram's bars are bins that aggregate rows, so no bar has a row of its own to read text
 *  from. (Treemap and timeline reject the field with their other unsupported fields, validate.ts.) */
export function tooltipTextColumnSpecErrors(spec: ChartSpec): string[] {
  if (spec.tooltip_text_column == null || spec.chartType !== "histogram") return [];
  return [`tooltip_text_column is not supported on chartType "histogram": its bars are bins of rows, not rows`];
}

/** The column must exist in the data. */
export function tooltipTextColumnDataErrors(spec: ChartSpec, columns: ReadonlySet<string>): string[] {
  const col = spec.tooltip_text_column;
  if (col == null || columns.has(col)) return [];
  return [`config/data mismatch: tooltip_text_column is "${col}" but no such column exists (columns: ${JSON.stringify([...columns].sort())})`];
}
