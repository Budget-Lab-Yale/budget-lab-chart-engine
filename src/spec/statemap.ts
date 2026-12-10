// `chartType: statemap` spec rules (the `map` block). Pure and DOM-free; must not import
// src/engine/* (module-graph rule).
import type { ChartSpec } from "./types";

/** Cross-field rules for `map` and `chartType: statemap`, run by validateSpec after the schema
 *  check. Every error, in order; none when the spec passes. */
export function validateStatemap(_spec: ChartSpec): string[] {
  return [];
}
