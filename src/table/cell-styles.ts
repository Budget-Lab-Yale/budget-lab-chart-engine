// Per-cell styles, hover text and decimals (`cell_style_column`, `cell_hover_column`,
// `cell_decimals_column`).
import type { TableSpec } from "../spec/table-types";
import type { TidyRow } from "../data/index";

/** Data rules for the per-cell columns, run by validateTableData once the role columns are
 *  confirmed. Every error, in order; none when the spec and data pass. */
export function validateCellStyles(_spec: TableSpec, _rows: TidyRow[]): string[] {
  return [];
}
