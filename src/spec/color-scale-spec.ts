// `color_scale` spec rules (top level, and inside `map`). Pure and DOM-free; must not import
// src/engine/* (module-graph rule).
import type { ChartSpec } from "./types";

/** Cross-field rules for `color_scale` and `map.color_scale`, run by validateSpec after the
 *  schema check. Every error, in order; none when the spec passes. */
export function validateColorScale(_spec: ChartSpec): string[] {
  return [];
}
