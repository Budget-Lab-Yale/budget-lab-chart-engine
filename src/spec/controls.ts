// Explorer `controls` (series picker, x range, menus). Pure and DOM-free; must not import
// src/engine/* (module-graph rule).
import type { ChartSpec } from "./types";
import type { TidyRow } from "../data/index";
import type { ViewState } from "./view-state";

/** Cross-field rules for `controls`, run by validateSpec after the schema check. Every error, in
 *  order; none when the spec passes. */
export function validateControls(_spec: ChartSpec): string[] {
  return [];
}

/** The spec and rows drawn under `state.controls`. Returns `spec` and `rows` themselves when
 *  nothing changes. */
export function applyControls(spec: ChartSpec, rows: TidyRow[], _state: ViewState): { spec: ChartSpec; rows: TidyRow[] } {
  return { spec, rows };
}
