// `annotation_toggles`: checkbox groups that show or hide the `bands[]`, `xAxis[]` and `points[]`
// entries whose `toggle` names them. Pure and DOM-free; must not import src/engine/*
// (module-graph rule).
import type { ChartSpec } from "./types";
import type { ViewState } from "./view-state";

/** Cross-field rules for `annotation_toggles` and each annotation's `toggle`, run by validateSpec
 *  after the schema check. Every error, in order; none when the spec passes. */
export function validateAnnotationToggles(_spec: ChartSpec): string[] {
  return [];
}

/** The spec drawn under `state.toggles`. Returns `spec` itself when nothing changes. */
export function applyToggles(spec: ChartSpec, _state: ViewState): ChartSpec {
  return spec;
}
