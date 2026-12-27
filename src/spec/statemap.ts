// `chartType: statemap` spec rules (the `map` block). Pure and DOM-free; must not import
// src/engine/* (module-graph rule).
import type { ChartSpec, ColorScaleSpec } from "./types";
import type { TidyRow } from "../data/index";
import { matchState } from "./us-states";
import { ownValue } from "./own-key";
import { filteringSelections, filterRowsBySelections, selectionCount, SELECTOR_COMBINATION_LIMIT } from "./title";

/** The data columns a statemap reads: `map.columns`, with `state` and `value` defaulted. `note` is
 *  null unless the spec names one. */
export function statemapColumns(spec: ChartSpec): { state: string; value: string; note: string | null } {
  const c = spec.map?.columns ?? {};
  return { state: c.state ?? "state", value: c.value ?? "value", note: c.note ?? null };
}

/** The scale a statemap colours by: `map.color_scale`, else the top-level `color_scale`, else the
 *  defaults (an empty spec). */
export function statemapColorScaleSpec(spec: ChartSpec): ColorScaleSpec {
  return spec.map?.color_scale ?? spec.color_scale ?? {};
}

/** A cell's text, `""` for a missing one. */
const cellOf = (row: TidyRow, column: string): string => {
  const v = ownValue(row as Record<string, unknown>, column);
  return v == null ? "" : String(v);
};

/** A statemap cell's value: a finite number, or null for a blank or non-numeric cell (drawn as no
 *  data). A whitespace-only cell is blank. */
export function statemapValue(cell: string): number | null {
  if (cell.trim() === "") return null;
  const n = Number(cell);
  return Number.isFinite(n) ? n : null;
}

/** The top-level fields a statemap reads. Every other field is a validation error on a statemap
 *  (statemapGateErrors), a field added to the schema later included, so none is accepted and
 *  ignored. `xAxisType` is accepted (and ignored): a statemap may omit it. Inside `chrome`, only
 *  `tooltip` and `logo`; of `value_format`, only `decimals` (the legend's precision); of
 *  `controls`, only menus. */
export const STATEMAP_FIELDS: ReadonlySet<string> = new Set([
  "chartType", "title", "title_selectors", "subtitle", "note", "source", "data", "tags", "print", "xAxisType",
  "map", "color_scale", "legend", "chrome", "controls",
  "value_prefix", "value_suffix", "value_format", "thousands_separator",
  "tooltip_decimals", "tooltip_units", "tooltip_significant_digits",
  "data_units", "axis_units", "axis_decimals",
]);
const STATEMAP_CHROME: ReadonlySet<string> = new Set(["tooltip", "logo"]);

/** The statemap gate (validate.ts SPEC_GATES): on a statemap, every field it does not read, every
 *  `chrome` key but `tooltip` and `logo`, `value_format.prefix` / `.suffix`, top-level or in a menu option's `patch` (a statemap takes
 *  `value_prefix` / `value_suffix`) and every control but a menu. A failing gate ends validation,
 *  so these are a statemap's first errors rather than another rule's reading of the same field.
 *  None off a statemap. */
export function statemapGateErrors(spec: ChartSpec): string[] {
  if (spec.chartType !== "statemap") return [];
  const errors: string[] = [];
  for (const f of Object.keys(spec)) {
    if (!STATEMAP_FIELDS.has(f)) errors.push(`${f} is not supported on chartType "statemap"`);
  }
  for (const k of Object.keys(spec.chrome ?? {})) {
    if (!STATEMAP_CHROME.has(k)) errors.push(`chrome.${k} is not supported on chartType "statemap"`);
  }
  for (const k of ["prefix", "suffix"] as const) {
    if (spec.value_format?.[k] != null) {
      errors.push(`value_format.${k} is not supported on chartType "statemap": use value_${k}`);
    }
  }
  (spec.controls ?? []).forEach((c, i) => {
    if (c.kind !== "menu") {
      errors.push(`controls[${i}]: a "${c.kind}" control is not supported on chartType "statemap" (only "menu")`);
      return;
    }
    c.options.forEach((o, j) => {
      for (const k of ["prefix", "suffix"] as const) {
        if (o.patch?.value_format?.[k] != null) {
          errors.push(`controls[${i}].options[${j}].patch.value_format.${k} is not supported on chartType "statemap": use value_${k}`);
        }
      }
    });
  });
  return errors;
}

/** The most a `map.labels` entry's `dx` or `dy` may be either way, px: past any chart. */
export const MAP_LABEL_MAX_OFFSET = 2000;

/** Cross-field rules for `map` and `chartType: statemap`, run by validateSpec after the schema
 *  check. Every error, in order; none when the spec passes.
 *
 *  Off a statemap: the `map` block, a top-level `color_scale` and a menu option's
 *  `patch.color_scale` are errors (only a statemap draws a colour scale). Each is a v1.23 field, so
 *  no earlier spec changes validity. On a statemap (past statemapGateErrors): a `map.labels` entry
 *  whose `state` names none of the 50 states or DC, as a data row's key does, or whose `dx` or `dy`
 *  is past MAP_LABEL_MAX_OFFSET. (`map.labels` holds at most 3 entries: the schema's `maxItems`.) */
export function validateStatemap(spec: ChartSpec): string[] {
  const errors: string[] = [];
  if (spec.chartType !== "statemap") {
    if (spec.map != null) errors.push(`the map block is only valid on chartType "statemap"`);
    if (spec.color_scale != null) errors.push(`color_scale is only valid on chartType "statemap"`);
    (spec.controls ?? []).forEach((c, i) => {
      if (c.kind !== "menu") return;
      c.options.forEach((o, j) => {
        if (o.patch?.color_scale != null) {
          errors.push(`controls[${i}].options[${j}].patch.color_scale is only valid on chartType "statemap"`);
        }
      });
    });
    return errors;
  }
  (spec.map?.labels ?? []).forEach((label, i) => {
    for (const k of ["dx", "dy"] as const) {
      const v = label[k];
      if (v !== undefined && Math.abs(v) > MAP_LABEL_MAX_OFFSET) {
        errors.push(`map.labels[${i}].${k} is ${v}; it must be from -${MAP_LABEL_MAX_OFFSET} to ${MAP_LABEL_MAX_OFFSET} (px)`);
      }
    }
    if ("state" in label && matchState(label.state) == null) {
      errors.push(
        `map.labels[${i}].state ${JSON.stringify(label.state)} matches no state — name one of the 50 states or DC by its name, abbreviation or FIPS code`,
      );
    }
  });
  return errors;
}

/** A statemap's data rules (validateChartData's statemap branch):
 *  1. The state and value columns exist (`map.columns.state` / `.value`, defaults `state` and
 *     `value`), and the note column when `map.columns.note` names one.
 *  2. No state has two rows among the rows one view draws: every combination of the filtering
 *     title selectors' options and of the options of each menu control with a `column` (which keeps
 *     the rows whose cell is the option's `column_value`, else its `id`); the whole data without
 *     either. A map draws one value per state. Rows whose key names no state (Puerto Rico, "United
 *     States") are not drawn and never conflict. */
export function statemapDataErrors(spec: ChartSpec, rows: TidyRow[], columns: ReadonlySet<string>): string[] {
  const cols = statemapColumns(spec);
  const roles: Array<[string, string | null]> = [["state", cols.state], ["value", cols.value], ["note", cols.note]];
  const missing = roles
    .filter((r): r is [string, string] => r[1] != null && !columns.has(r[1]))
    .map(([role, col]) => `config/data mismatch: map.columns.${role} is "${col}" but no such column exists (columns: ${JSON.stringify([...columns].sort())})`);
  if (missing.length) return missing;
  // Past the limit the title-selector rules refuse the spec; this check would only repeat that.
  if (selectionCount(spec) > SELECTOR_COMBINATION_LIMIT) return [];

  const index = new Map<TidyRow, number>(rows.map((r, i) => [r, i]));
  const errors: string[] = [];
  const reported = new Set<string>();
  // No filtering selector: one selection, the whole data. Each menu with a column multiplies it.
  const all = [...filteringSelections(spec)];
  let views: Array<{ selections: Record<string, string>; menus: Array<[string, string, string]> }> =
    (all.length ? all : [{}]).map((selections) => ({ selections, menus: [] }));
  for (const c of spec.controls ?? []) {
    if (c.kind !== "menu" || c.column == null) continue;
    const column = c.column;
    views = views.flatMap((v) => c.options.map((o) => ({
      selections: v.selections,
      menus: [...v.menus, [c.id, column, o.column_value ?? o.id] as [string, string, string]],
    })));
  }
  for (const { selections, menus } of views) {
    const seen = new Map<string, TidyRow>();
    const kept = filterRowsBySelections(spec, rows, selections)
      .filter((r) => menus.every(([, column, value]) => cellOf(r, column) === value));
    for (const row of kept) {
      const state = matchState(cellOf(row, cols.state));
      if (!state) continue;
      const first = seen.get(state.abbr);
      if (!first) {
        seen.set(state.abbr, row);
        continue;
      }
      const a = index.get(first)! + 1;
      const b = index.get(row)! + 1;
      const key = `${a}:${b}`;
      if (reported.has(key)) continue;
      reported.add(key);
      const parts = [
        ...Object.entries(selections).map(([k, v]) => `${k} ${JSON.stringify(v)}`),
        ...menus.map(([id, , value]) => `${id} ${JSON.stringify(value)}`),
      ];
      const named = parts.length ? ` under ${parts.join(", ")}` : "";
      errors.push(
        `rows ${a} and ${b} both name ${state.name} (${JSON.stringify(cellOf(first, cols.state))}, ${JSON.stringify(cellOf(row, cols.state))})${named} — a map draws one row per state`,
      );
    }
  }
  return errors;
}
