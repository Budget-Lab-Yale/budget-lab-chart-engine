// Explorer `controls` (series picker, x range, menus). Pure and DOM-free; must not import
// src/engine/* (module-graph rule).
//
// applyControls must not read `state.selections`: the live mount memoises its result on the
// controls, toggles and series colours only (card-shell.ts viewKey), so a title-selector change
// keeps it.
import type { ChartSpec, MenuControl, MenuOption, MenuPatch, RangeControl, XAxisBand, XAxisMarker, PointCallout } from "./types";
import type { TidyRow } from "../data/index";
import type { ViewState } from "./view-state";
import { resolveColumns } from "./columns";
import { resolveAnnotations } from "./annotations";
import { parseXValue } from "./parse-time";
import { ownValue } from "./own-key";
import { substituteTitleTokens, yearRangeLabel } from "./title";

/** The spec keys a menu option's `patch` may set. */
export const MENU_PATCH_KEYS = ["subtitle", "note", "value_prefix", "value_suffix", "value_format", "color_scale"] as const;

const RANGE_AXES = new Set(["numeric", "temporal", "quarterly"]);
const WHOLE_YEAR_RE = /^-?\d+$/;

/** Cross-field rules for `controls`, run by validateSpec after the schema check. Every error, in
 *  order; none when the spec passes. */
export function validateControls(spec: ChartSpec): string[] {
  const errors: string[] = [];
  const firstAt = new Map<string, number>();
  (spec.controls ?? []).forEach((c, i) => {
    const at = `controls[${i}]`;
    const prior = firstAt.get(c.id);
    if (prior !== undefined) errors.push(`${at}.id "${c.id}" is already the id of controls[${prior}]`);
    else firstAt.set(c.id, i);
    if (spec.title_selectors && Object.hasOwn(spec.title_selectors, c.id)) {
      errors.push(`${at}.id "${c.id}" is also a title_selectors key`);
    }
    if (c.kind === "range") errors.push(...rangeErrors(spec, c, at));
    else if (c.kind === "menu") errors.push(...menuErrors(c, at));
  });
  return errors;
}

function rangeErrors(spec: ChartSpec, c: RangeControl, at: string): string[] {
  const errors: string[] = [];
  if (!RANGE_AXES.has(spec.xAxisType as string)) {
    const now = spec.xAxisType == null ? "not set" : `"${spec.xAxisType}"`;
    errors.push(`${at}: a range control needs a numeric, temporal or quarterly x-axis (xAxisType is ${now})`);
  }
  if (c.default) {
    const bad = c.default.filter((b) => !WHOLE_YEAR_RE.test(String(b)));
    for (const b of bad) errors.push(`${at}.default: ${JSON.stringify(b)} is not a year`);
    if (!bad.length && Number(c.default[0]) > Number(c.default[1])) {
      errors.push(`${at}.default: from (${c.default[0]}) is after to (${c.default[1]})`);
    }
  }
  return errors;
}

function menuErrors(c: MenuControl, at: string): string[] {
  const errors: string[] = [];
  const firstAt = new Map<string, number>();
  c.options.forEach((o, oi) => {
    const prior = firstAt.get(o.id);
    if (prior !== undefined) errors.push(`${at}.options[${oi}].id "${o.id}" is already the id of options[${prior}]`);
    else firstAt.set(o.id, oi);
    for (const key of Object.keys(o.patch ?? {})) {
      if (!(MENU_PATCH_KEYS as readonly string[]).includes(key)) {
        errors.push(`${at}.options[${oi}].patch.${key}: a menu patch may set only ${MENU_PATCH_KEYS.join(", ")}`);
      }
    }
  });
  if (c.default != null && !firstAt.has(c.default)) errors.push(`${at}.default "${c.default}" is not one of its options' ids`);
  return errors;
}

/** The spec and rows drawn under `state.controls`, each control applied in `controls` order: a menu
 *  filters by its `column` and merges its option's `patch`; a range keeps the rows whose x year lies
 *  in it and the x annotations inside the rows drawn. Each `{<control id>}` token in the title is
 *  replaced by the control's pick. Returns `spec` and `rows` themselves when nothing changes. */
export function applyControls(spec: ChartSpec, rows: TidyRow[], state: ViewState): { spec: ChartSpec; rows: TidyRow[] } {
  const controls = spec.controls;
  if (!controls?.length) return { spec, rows };
  const picks = state.controls ?? {};
  let s = spec;
  let r = rows;
  const tokens: Record<string, string> = {};
  for (const c of controls) {
    const pick = ownValue(picks, c.id);
    if (c.kind === "menu") {
      const opt = activeOption(c, pick);
      if (!opt) continue;
      tokens[c.id] = opt.label;
      if (c.column != null) {
        const column = c.column;
        const want = opt.column_value ?? opt.id;
        r = r.filter((row) => ownValue(row, column) === want);
      }
      if (opt.patch) s = applyPatch(s, opt.patch);
    } else if (c.kind === "range") {
      if (!RANGE_AXES.has(s.xAxisType as string)) continue;
      const years = rangeYears(s, r);
      if (!years.length) continue;
      const [from, to] = rangeBounds(c, pick, years);
      tokens[c.id] = yearRangeLabel(from, to, s.tooltip_x_format);
      ({ spec: s, rows: r } = applyRange(s, r, from, to));
    }
  }
  if (s.title) {
    const title = substituteTitleTokens(s.title, tokens);
    if (title !== s.title) s = { ...s, title };
  }
  return { spec: s, rows: r };
}

/** A menu's active option: `pick` when it names one, else `default` when it does, else the first. */
function activeOption(c: MenuControl, pick: unknown): MenuOption | undefined {
  return (
    c.options.find((o) => o.id === pick) ??
    c.options.find((o) => o.id === c.default) ??
    c.options[0]
  );
}

/** `spec` with a menu option's patch merged in. `color_scale` replaces the map's scale when the map
 *  has its own (which wins over the top-level one), else the chart's. */
function applyPatch(spec: ChartSpec, patch: MenuPatch): ChartSpec {
  let out = spec;
  for (const key of ["subtitle", "note", "value_prefix", "value_suffix", "value_format"] as const) {
    if (patch[key] !== undefined) out = { ...out, [key]: patch[key] };
  }
  if (patch.color_scale) {
    out = out.map?.color_scale
      ? { ...out, map: { ...out.map, color_scale: patch.color_scale } }
      : { ...out, color_scale: patch.color_scale };
  }
  return out;
}

/** A row's x as a number on the axis (a date as its time) and its year; null when the cell is
 *  blank or does not parse. */
function xPoint(spec: ChartSpec, raw: unknown): { at: number; year: number } | null {
  if (raw == null || raw === "") return null;
  let v: number | Date | string;
  try {
    v = parseXValue(spec.xAxisType, String(raw));
  } catch {
    return null;
  }
  if (v instanceof Date) return { at: v.getTime(), year: v.getFullYear() };
  return typeof v === "number" && Number.isFinite(v) ? { at: v, year: v } : null;
}

/** Each x year of `rows` once, ascending: a date's calendar year, a numeric x's value rounded down.
 *  The range control's menus list these. */
export function rangeYears(spec: ChartSpec, rows: TidyRow[]): number[] {
  const x = resolveColumns(spec, rows).x;
  const years = new Set<number>();
  for (const row of rows) {
    const p = xPoint(spec, ownValue(row, x));
    if (p) years.add(Math.floor(p.year));
  }
  return [...years].sort((a, b) => a - b);
}

/** The range drawn: the pick when both bounds are years, else the control's `default`, else the
 *  span of `years`; ascending. */
function rangeBounds(c: RangeControl, pick: unknown, years: number[]): [number, number] {
  const parse = (v: unknown): [number, number] | null => {
    if (!Array.isArray(v) || v.length !== 2) return null;
    const [a, b] = v.map((x) => (WHOLE_YEAR_RE.test(String(x)) ? Number(x) : NaN));
    return Number.isFinite(a) && Number.isFinite(b) ? [Math.min(a!, b!), Math.max(a!, b!)] : null;
  };
  return parse(pick) ?? parse(c.default) ?? [years[0]!, years[years.length - 1]!];
}

/** The axes `xAxisPolicy.min`/`max` pin (spec/x-bounds.ts). */
const PINNABLE = new Set(["line", "area", "scatter"]);

/** `spec` and `rows` under a range [from, to]: the rows whose x year lies in it; on a numeric
 *  line/area/scatter x of more than one year, `xAxisPolicy.min`/`max` set to it (within the
 *  author's own); and the x annotations kept inside the window the axis then spans (the pinned
 *  bounds, else the drawn rows' x extent): markers and point callouts outside it dropped, bands wholly
 *  outside it dropped and a band across its edge cut at that edge. A line chart left with one x
 *  draws its point markers (`points`). A row whose x does not parse is kept. */
function applyRange(spec: ChartSpec, rows: TidyRow[], from: number, to: number): { spec: ChartSpec; rows: TidyRow[] } {
  const x = resolveColumns(spec, rows).x;
  // The window's ends, each with the x string that names it.
  let lo: { at: number; raw: string } | undefined;
  let hi: { at: number; raw: string } | undefined;
  const kept = rows.filter((row) => {
    const raw = ownValue(row, x);
    const p = xPoint(spec, raw);
    if (!p) return true;
    if (p.year < from || p.year > to) return false;
    if (!lo || p.at < lo.at) lo = { at: p.at, raw: String(raw) };
    if (!hi || p.at > hi.at) hi = { at: p.at, raw: String(raw) };
    return true;
  });
  let out = spec;
  if (spec.xAxisType === "numeric" && PINNABLE.has(spec.chartType) && from < to) {
    const min = Math.max(from, spec.xAxisPolicy?.min ?? -Infinity);
    const max = Math.min(to, spec.xAxisPolicy?.max ?? Infinity);
    if (min < max) {
      out = { ...out, xAxisPolicy: { ...out.xAxisPolicy, min, max } };
      lo = { at: min, raw: String(min) };
      hi = { at: max, raw: String(max) };
    }
  }
  if (lo && hi) out = clipAnnotations(out, lo, hi);
  // One x drawn: a line needs two points, so a line chart marks its points instead.
  if (spec.chartType === "line" && lo && hi && lo.at === hi.at && !spec.points) out = { ...out, points: true };
  return { spec: out, rows: kept };
}

/** `spec` with its x annotations kept inside [lo, hi] (see applyRange). An annotation whose x does
 *  not parse is kept as written. A list nothing is dropped from or cut is left as it was. */
function clipAnnotations(
  spec: ChartSpec,
  lo: { at: number; raw: string },
  hi: { at: number; raw: string },
): ChartSpec {
  const resolved = resolveAnnotations(spec);
  const at = (v: unknown): number | undefined => xPoint(spec, v)?.at;
  const inside = (v: unknown): boolean => {
    const a = at(v);
    return a === undefined || (a >= lo.at && a <= hi.at);
  };
  const xAxis = resolved.xAxis.filter((m) => inside(m.x));
  const points = resolved.points.filter((p) => p.x == null || inside(p.x));
  let cut = false;
  const bands = resolved.bands.flatMap((b): XAxisBand[] => {
    const s = at(b.start);
    const e = at(b.end);
    if (s === undefined || e === undefined) return [b];
    if (Math.max(s, e) < lo.at || Math.min(s, e) > hi.at) return [];
    const start = s < lo.at ? lo.raw : b.start;
    const end = e > hi.at ? hi.raw : b.end;
    if (start === b.start && end === b.end) return [b];
    cut = true;
    return [{ ...b, start, end }];
  });
  const changed: { xAxis?: XAxisMarker[]; bands?: XAxisBand[]; points?: PointCallout[] } = {};
  if (xAxis.length !== resolved.xAxis.length) changed.xAxis = xAxis;
  if (cut || bands.length !== resolved.bands.length) changed.bands = bands;
  if (points.length !== resolved.points.length) changed.points = points;
  return Object.keys(changed).length ? { ...spec, annotations: { ...spec.annotations, ...changed } } : spec;
}
