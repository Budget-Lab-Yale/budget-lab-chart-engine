// One view state for every interactive control (title selectors, explorer controls, annotation
// toggles), and the pure function that turns it into the spec and rows to draw. The live mount and
// the PNG export both call applyViewState, so the download matches the screen. Pure and DOM-free;
// must not import src/engine/* (module-graph rule).
import type { ChartSpec } from "./types";
import type { TidyRow } from "../data/index";
import { resolveSelections } from "./title";
import { applyControls } from "./controls";
import { applyToggles } from "./annotation-toggles";

export { applyControls, applyToggles };

export interface ViewState {
  /** title_selectors key -> option id, as today. */
  selections?: Record<string, string>;
  /** menu id -> option id; series id -> picks; range id -> [from, to]. */
  controls?: Record<string, string | string[] | [string, string]>;
  /** annotation_toggles id -> checked. */
  toggles?: Record<string, boolean>;
  /** Series picker colour map (palette tokens). */
  seriesColors?: Record<string, string>;
}

/** The state a figure first draws in: each title selector's default (resolveSelections), each
 *  control's default (a menu without one: its first option; a range without one is absent, the
 *  full range), and each toggle's default (true when unset). */
export function defaultViewState(spec: ChartSpec): ViewState {
  // Entries, not assignment: a control id may be `__proto__`, which assignment would not store.
  const entries: Array<[string, string | string[] | [string, string]]> = [];
  for (const c of spec.controls ?? []) {
    if (c.kind === "series") entries.push([c.id, [...c.default]]);
    else if (c.kind === "range") {
      if (c.default) entries.push([c.id, [String(c.default[0]), String(c.default[1])]]);
    } else {
      const ids = c.options.map((o) => o.id);
      entries.push([c.id, c.default != null && ids.includes(c.default) ? c.default : (ids[0] ?? "")]);
    }
  }
  const controls: Record<string, string | string[] | [string, string]> = Object.fromEntries(entries);
  // fromEntries defines own keys, so a toggle id "__proto__" is a key rather than a prototype set.
  const toggles: Record<string, boolean> = Object.fromEntries(
    (spec.annotation_toggles ?? []).map((t) => [t.id, t.default ?? true]),
  );
  return { selections: resolveSelections(spec), controls, toggles };
}

/** The spec and rows drawn under `state`: applyControls, then applyToggles. Title-selector row
 *  filtering is not done here; the mount already does it. */
export function applyViewState(spec: ChartSpec, rows: TidyRow[], state: ViewState): { spec: ChartSpec; rows: TidyRow[] } {
  const controlled = applyControls(spec, rows, state);
  return { spec: applyToggles(controlled.spec, state), rows: controlled.rows };
}
