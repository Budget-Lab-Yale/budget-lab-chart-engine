// Explorer `controls` (series picker, x range, menus). Pure and DOM-free; must not import
// src/engine/* (module-graph rule).
//
// applyControls must not read `state.selections`: the live mount memoises its result on the
// controls, toggles and series colours only (card-shell.ts viewKey), so a title-selector change
// keeps it.
import { numericXPolicy } from "./x-bounds";
import type { ChartSpec, MenuControl, MenuOption, MenuPatch, RangeControl, SeriesControl, XAxisBand, XAxisMarker, PointCallout } from "./types";
import type { TidyRow } from "../data/index";
import type { ViewState } from "./view-state";
import { resolveColumns, SINGLE_SERIES_KEY } from "./columns";
import { resolveAnnotations } from "./annotations";
import { parseXValue } from "./parse-time";
import { ownValue } from "./own-key";
import { substituteTitleTokens, yearRangeLabel } from "./title";
import { resolveSeriesGroups } from "./series-groups";
import { TBL_COLORS, isPaletteName } from "./color-ref";
import { tokens } from "../theme/tokens";

/** The spec keys a menu option's `patch` may set. */
export const MENU_PATCH_KEYS = ["subtitle", "note", "value_prefix", "value_suffix", "value_format", "color_scale"] as const;

const RANGE_AXES = new Set(["numeric", "temporal", "quarterly"]);
const WHOLE_YEAR_RE = /^-?\d+$/;

/** Cross-field rules for `controls`, run by validateSpec after the schema check. Every error, in
 *  order; none when the spec passes. */
export function validateControls(spec: ChartSpec): string[] {
  const errors: string[] = [];
  const firstAt = new Map<string, number>();
  let firstRange: number | undefined;
  let firstSeries: number | undefined;
  (spec.controls ?? []).forEach((c, i) => {
    const at = `controls[${i}]`;
    const prior = firstAt.get(c.id);
    if (prior !== undefined) errors.push(`${at}.id "${c.id}" is already the id of controls[${prior}]`);
    else firstAt.set(c.id, i);
    if (c.kind === "range") {
      if (firstRange !== undefined) errors.push(`${at}: a chart takes one range control, and controls[${firstRange}] is one`);
      else firstRange = i;
    }
    if (c.kind === "series") {
      if (firstSeries !== undefined) errors.push(`${at}: a chart takes one series control, and controls[${firstSeries}] is one`);
      else firstSeries = i;
    }
    if (spec.title_selectors && Object.hasOwn(spec.title_selectors, c.id)) {
      errors.push(`${at}.id "${c.id}" is also a title_selectors key`);
    }
    if (c.kind === "range") errors.push(...rangeErrors(spec, c, at));
    else if (c.kind === "menu") errors.push(...menuErrors(spec, c, at));
    else if (c.kind === "series") errors.push(...seriesErrors(spec, c, at));
  });
  return errors;
}

/** The most series a picker draws at once: its `max`, else no cap. */
const seriesMax = (c: SeriesControl): number => c.max ?? Infinity;

function seriesErrors(spec: ChartSpec, c: SeriesControl, at: string): string[] {
  const errors: string[] = [];
  // A cleared picker draws an empty plot (engine/empty-pane.ts), which these chart types have not.
  if (spec.chartType === "timeline" || spec.chartType === "treemap") {
    errors.push(`${at}: a "series" control is not supported on chartType "${spec.chartType}"`);
  }
  if (spec.series_ramp != null) {
    errors.push(`${at}: a series picker colours its picks from the palette, which series_ramp would replace; remove series_ramp`);
  }
  const max = seriesMax(c);
  const distinct = (list: string[]): number => new Set(list).size;
  if (!c.default.length) errors.push(`${at}.default names no series: a series picker draws at least one`);
  if (distinct(c.default) > max) errors.push(`${at}.default names ${distinct(c.default)} series, more than max (${max})`);
  (c.presets ?? []).forEach((p, pi) => {
    if (!p.series.length) errors.push(`${at}.presets[${pi}].series names no series`);
    else if (distinct(p.series) > max) errors.push(`${at}.presets[${pi}].series names ${distinct(p.series)} series, more than max (${max})`);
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

function menuErrors(spec: ChartSpec, c: MenuControl, at: string): string[] {
  const errors: string[] = [];
  if (c.placement === "title" && !spec.title?.includes(`{${c.id}}`)) {
    errors.push(`${at}.placement "title" needs a {${c.id}} token in title, where the menu is drawn`);
  }
  const firstAt = new Map<string, number>();
  c.options.forEach((o, oi) => {
    const prior = firstAt.get(o.id);
    if (prior !== undefined) errors.push(`${at}.options[${oi}].id "${o.id}" is already the id of options[${prior}]`);
    else firstAt.set(o.id, oi);
    if (o.column_value === "") errors.push(`${at}.options[${oi}].column_value is empty: a blank cell matches no option`);
    for (const key of Object.keys(o.patch ?? {})) {
      if (!(MENU_PATCH_KEYS as readonly string[]).includes(key)) {
        errors.push(`${at}.options[${oi}].patch.${key}: a menu patch may set only ${MENU_PATCH_KEYS.join(", ")}`);
      }
    }
  });
  if (c.default != null && !firstAt.has(c.default)) errors.push(`${at}.default "${c.default}" is not one of its options' ids`);
  return errors;
}

/** The spec and rows drawn under `state.controls` and `state.seriesColors`. The menus apply first, in
 *  `controls` order: each filters by its `column` and merges its option's `patch`. The range applies
 *  next, over the rows the menus leave (resolveRange): it keeps the rows whose x year lies in it and
 *  the x annotations inside the rows drawn. The series picker applies last, over the rows the menus
 *  and the range leave (resolveSeriesPicker): it keeps the picked series' rows and merges their
 *  colours into `series_colors`. Then each `series_notes` sentence of a series in the rows left is
 *  added to `note`, and each `{<control id>}` token in the title is replaced by the control's pick,
 *  except the tokens of the ids in `keepTokens` (liveControlTitle). Returns `spec` and `rows`
 *  themselves when nothing changes. */
export function applyControls(
  spec: ChartSpec,
  rows: TidyRow[],
  state: ViewState,
  { keepTokens }: { keepTokens?: ReadonlySet<string> } = {},
): { spec: ChartSpec; rows: TidyRow[] } {
  if (!spec.controls?.length && !spec.series_notes) return { spec, rows };
  const seriesCol = resolveColumns(spec, rows).series;
  const menus = applyMenus(spec, rows, state);
  let s = menus.spec;
  let r = menus.rows;
  const tokens = menus.tokens;
  const range = rangeOver(spec, r, state);
  if (range) {
    tokens.set(range.id, yearRangeLabel(range.from, range.to, spec.tooltip_x_format));
    ({ spec: s, rows: r } = applyRange(s, r, range.from, range.to));
  }
  const picker = pickerOver(spec, seriesCol, r, state);
  let empty = false;
  if (picker && seriesCol != null) {
    tokens.set(picker.id, `${picker.picks.length} of ${picker.series.length}`);
    empty = !picker.picks.length;
    // No picks: the rows `default` would draw, which set the axes; the render draws none of them
    // (EMPTY_PICKER_MESSAGE).
    const picked = new Set(empty ? picker.axisPicks : picker.picks);
    r = r.filter((row) => picked.has(seriesCell(row, seriesCol)));
    if (!empty && Object.keys(picker.colors).length) {
      s = { ...s, series_colors: Object.fromEntries([...Object.entries(s.series_colors ?? {}), ...Object.entries(picker.colors)]) };
    }
    // Grey picks paint beneath the coloured ones. The rows keep their order (it decides the order of
    // categories, sections and panes); the marks read the set (seriesBeneath).
    const grey = picker.picks.filter((p) => ownValue(picker.colors, p) === SERIES_PICK_OVERFLOW);
    if (grey.length) s = { ...s, [BENEATH]: new Set(grey) } as ChartSpec;
  }
  s = withSeriesNotes(s, empty ? [] : r, seriesCol);
  for (const id of keepTokens ?? []) tokens.delete(id);
  if (s.title) {
    const title = substituteTitleTokens(s.title, Object.fromEntries(tokens));
    if (title !== s.title) s = { ...s, title };
  }
  if (empty) s = { ...s, [EMPTY_PICKER]: EMPTY_PICKER_MESSAGE } as ChartSpec;
  return { spec: s, rows: r };
}

/** The message a series picker with no picks draws in the plot. */
export const EMPTY_PICKER_MESSAGE = "Pick series to show";

/** Set by applyControls on the spec it draws when the series picker has no picks; its rows are
 *  then those of the `default` picks, which set the axes, and the pane draws none of them
 *  (engine/pane.ts). A symbol key: it is no spec field (schema, CONFIG-SPEC), a spread spec keeps
 *  it, and it never reaches JSON, so nothing an author writes can set it. */
const EMPTY_PICKER = Symbol("tbl.emptyPicker");

/** The message to draw in place of the series, when `spec` is a series picker's with no picks
 *  (applyControls); else undefined. */
export function emptyPickerMessage(spec: ChartSpec): string | undefined {
  const v = (spec as { [EMPTY_PICKER]?: unknown })[EMPTY_PICKER];
  return typeof v === "string" ? v : undefined;
}

/** Set by applyControls on the spec it draws when picks draw in grey (SERIES_PICK_OVERFLOW): those
 *  series. A symbol key, as EMPTY_PICKER. */
const BENEATH = Symbol("tbl.seriesBeneath");
const NONE: ReadonlySet<string> = new Set();

/** The series the marks paint beneath every other (a series picker's grey picks): drawn first on a
 *  line, scatter or dot-plot chart. Empty for every other spec. */
export function seriesBeneath(spec: ChartSpec): ReadonlySet<string> {
  const v = (spec as { [BENEATH]?: unknown })[BENEATH];
  return v instanceof Set ? (v as ReadonlySet<string>) : NONE;
}

/** `spec` without the empty-picker mark: the spec whose rows set the empty pane's axes. */
export function withoutEmptyPicker(spec: ChartSpec): ChartSpec {
  const { [EMPTY_PICKER]: _mark, ...rest } = spec as ChartSpec & { [EMPTY_PICKER]?: string };
  return rest as ChartSpec;
}

/** A row's series cell as a string ("" when blank or absent). */
function seriesCell(row: TidyRow, col: string): string {
  const v = ownValue(row, col);
  return v == null ? "" : String(v);
}

/** `spec` with the `series_notes` sentence of each series drawn added to `note`, in the order
 *  `series_notes` lists them, after the note's own text. A series is drawn when `rows` include it and
 *  `series_order`, when set, lists it (series_order is a filter). Without a series column the
 *  chart's one series is keyed "" (SINGLE_SERIES_KEY). `spec` itself when no sentence is added. */
function withSeriesNotes(spec: ChartSpec, rows: TidyRow[], seriesCol: string | null): ChartSpec {
  const notes = spec.series_notes;
  if (!notes) return spec;
  const inRows = new Set(seriesCol == null ? (rows.length ? [SINGLE_SERIES_KEY] : []) : rows.map((row) => seriesCell(row, seriesCol)));
  const order = spec.series_order?.length && seriesCol != null ? new Set(spec.series_order) : null;
  const drawn = order ? new Set([...inRows].filter((s) => order.has(s))) : inRows;
  const sentences = Object.entries(notes)
    .filter(([series, text]) => drawn.has(series) && typeof text === "string")
    .map(([, text]) => text.trim())
    .filter(Boolean);
  if (!sentences.length) return spec;
  const own = spec.note?.trim();
  return { ...spec, note: [...(own ? [own] : []), ...sentences].join(" ") };
}

/** The palette slots a picked series takes, in slot order: palette names, the first 8 of the order
 *  the engine's own palette assigns them (engine/palette.ts tblColorScale): the seven categorical
 *  hues, then blue's light tier. A pick past them draws grey (SERIES_PICK_OVERFLOW). */
export const SERIES_PICK_SLOTS: readonly string[] = [
  ...tokens.categorical.map((c) => c.key),
  ...tokens.categorical.map((c) => `${c.key}-light`),
].slice(0, 8);

/** The colour of a pick made while no slot of SERIES_PICK_SLOTS is free: the house grey. */
export const SERIES_PICK_OVERFLOW = "grey";

/** A series picker as drawn: the series it offers, the series drawn, and their colours. */
export interface ResolvedSeriesPicker {
  id: string;
  /** The series of the rows the menus and the range leave, each once: `series_order`'s order and
   *  filter when set, else the order of the rows. A blank series cell is not a series here. */
  series: string[];
  /** The series drawn, each one of `series`: none when the pick is an empty list (Clear), else the
   *  pick's, else `default`'s, else the first series, at most `max`. */
  picks: string[];
  /** The series whose rows set the axes while `picks` is empty: what `default` draws. */
  axisPicks: string[];
  /** The control's `max`; Infinity when it sets none. */
  max: number;
  /** Picked series -> palette name, for the picks the picker colours (seriesPickColors). */
  colors: Record<string, string>;
}

/** The spec's series picker under `state`, resolved over `rows` (the host's): the one rule both the
 *  live picker and applyControls read. The series offered are those of the rows the menus and the
 *  range leave. Null without a series control, on a chart without a series column, or when no row
 *  has a series. */
export function resolveSeriesPicker(spec: ChartSpec, rows: TidyRow[], state: ViewState): ResolvedSeriesPicker | null {
  if (!spec.controls?.some((c) => c.kind === "series")) return null;
  const seriesCol = resolveColumns(spec, rows).series;
  let r = applyMenus(spec, rows, state).rows;
  const range = rangeOver(spec, r, state);
  if (range) r = applyRange(spec, r, range.from, range.to).rows;
  return pickerOver(spec, seriesCol, r, state);
}

/** resolveSeriesPicker over rows the menus and the range have already filtered. */
function pickerOver(spec: ChartSpec, seriesCol: string | null, rows: TidyRow[], state: ViewState): ResolvedSeriesPicker | null {
  const c = spec.controls?.find((k): k is SeriesControl => k.kind === "series");
  if (!c || seriesCol == null) return null;
  const series = offeredSeries(spec, rows, seriesCol);
  if (!series.length) return null;
  const max = seriesMax(c);
  const picks = seriesPicks(c, series, ownValue(state.controls ?? {}, c.id));
  const axisPicks = picks.length ? picks : seriesPicks(c, series, undefined);
  const prior = state.seriesColors ?? defaultSeriesColors(spec, c, series);
  return { id: c.id, series, picks, axisPicks, max, colors: seriesPickColors(spec, series, picks, prior) };
}

/** The colour map before any pick, and after the Presets menu's "Default": `default`'s series in
 *  palette slot order, whichever of them the rows offer (`series`), so a menu or range that hides
 *  one default series repaints no other, and an export with no view draws what the live card first
 *  draws. */
export function defaultSeriesColors(spec: ChartSpec, c: SeriesControl, series: readonly string[]): Record<string, string> {
  const listed = [...new Set(c.default)].slice(0, seriesMax(c));
  return seriesPickColors(spec, [...new Set([...series, ...listed])], listed, undefined);
}

/** Each non-blank series of `rows` once: `series_order` (order and filter) when set, else row order. */
function offeredSeries(spec: ChartSpec, rows: TidyRow[], seriesCol: string): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    const s = seriesCell(row, seriesCol);
    if (s !== "") seen.add(s);
  }
  return spec.series_order?.length ? [...new Set(spec.series_order)].filter((s) => seen.has(s)) : [...seen];
}

/** The series a picker draws (see ResolvedSeriesPicker.picks): none when `pick` is an empty list,
 *  else `pick` less any series not offered, else the same of `default`, else the first series
 *  offered; repeats dropped, at most `max`. */
export function seriesPicks(c: SeriesControl, series: readonly string[], pick: unknown): string[] {
  if (Array.isArray(pick) && !pick.length) return [];
  const offered = new Set(series);
  const usable = (v: unknown): string[] =>
    Array.isArray(v) ? [...new Set(v.filter((s): s is string => typeof s === "string" && offered.has(s)))] : [];
  const from = usable(pick);
  const list = from.length ? from : usable(c.default);
  return (list.length ? list : [series[0]!]).slice(0, seriesMax(c));
}

/** A colour as a comparable key: a palette name's hex, else the colour as written, lower case. */
const colorKey = (c: string): string => (isPaletteName(c) ? TBL_COLORS[c]! : c).toLowerCase();

/** Each picked series' colour, as `picks` are drawn from `series` (every series offered). A series
 *  with its own `series_colors` entry, or in a `series_groups` group, keeps that colour and gets none
 *  here. Every colour the author gave a series offered (its `series_colors` entry, the `color` of a
 *  group with a member offered) is held, picked or not, so no two drawn series share a colour and
 *  picking an author-coloured series repaints no other. Each other pick keeps its colour in `prior`
 *  (the view's `seriesColors`) when that is a palette name not yet held (grey excepted), and the
 *  rest take, in `picks` order, the first slot of SERIES_PICK_SLOTS not held, or SERIES_PICK_OVERFLOW
 *  (grey) when none is free. So with no prior map the picks take the free slots in order, a series
 *  keeps its colour for as long as it is drawn, and a grey series takes the first slot freed. */
export function seriesPickColors(
  spec: ChartSpec,
  series: readonly string[],
  picks: readonly string[],
  prior: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const grouped = resolveSeriesGroups(spec, series);
  const own = (s: string): string | undefined => ownValue(spec.series_colors, s);
  const free = picks.filter((s) => own(s) === undefined && !grouped.has(s));
  const authored = [
    ...series.map(own),
    ...[...new Set(grouped.values())].map((i) => spec.series_groups?.[i]?.color),
  ];
  const taken = new Set(authored.filter((v): v is string => typeof v === "string" && v !== "").map(colorKey));
  const out = new Map<string, string>();
  for (const s of free) {
    const c = ownValue(prior, s);
    if (typeof c === "string" && c !== SERIES_PICK_OVERFLOW && isPaletteName(c) && !taken.has(colorKey(c))) {
      out.set(s, c);
      taken.add(colorKey(c));
    }
  }
  for (const s of free) {
    if (out.has(s)) continue;
    const slot = SERIES_PICK_SLOTS.find((name) => !taken.has(colorKey(name)));
    out.set(s, slot ?? SERIES_PICK_OVERFLOW);
    if (slot) taken.add(colorKey(slot));
  }
  // In `picks` order; entries, so a series named `__proto__` is an ordinary key.
  return Object.fromEntries(free.map((s) => [s, out.get(s)!]));
}

/** The menus applied in `controls` order: the rows each option's `column` keeps, the spec with each
 *  option's `patch` merged, and each menu's title token (its option's label). A Map, so a control id
 *  such as `__proto__` is an ordinary key. */
function applyMenus(
  spec: ChartSpec,
  rows: TidyRow[],
  state: ViewState,
): { spec: ChartSpec; rows: TidyRow[]; tokens: Map<string, string> } {
  const picks = state.controls ?? {};
  let s = spec;
  let r = rows;
  const tokens = new Map<string, string>();
  for (const c of spec.controls ?? []) {
    if (c.kind !== "menu") continue;
    const opt = activeOption(c, ownValue(picks, c.id));
    if (!opt) continue;
    tokens.set(c.id, opt.label);
    if (c.column != null) {
      const column = c.column;
      const want = opt.column_value ?? opt.id;
      r = r.filter((row) => ownValue(row, column) === want);
    }
    if (opt.patch) s = applyPatch(s, opt.patch);
  }
  return { spec: s, rows: r, tokens };
}

/** A range control as drawn: the x years its menus offer (`rangeYears` of the rows the other controls
 *  leave), and the bounds it resolves to. */
export interface ResolvedRange {
  id: string;
  years: number[];
  from: number;
  to: number;
}

/** The spec's range control under `state`, resolved over `rows` (the host's): the one rule both the
 *  live From/To menus and applyControls read, so the menus show exactly the span drawn. The years
 *  are those of the rows the menus leave. The bounds are the pick when both are whole years, else the
 *  control's `default`, else the span of the years; each is then snapped to the nearest year in the
 *  data (a tie: From up, To down), and To is never below From. Bounds wholly outside the data's years
 *  give the whole span. Null without a range control, on an axis it does not apply to, or when no
 *  row's x parses. */
export function resolveRange(spec: ChartSpec, rows: TidyRow[], state: ViewState): ResolvedRange | null {
  if (!spec.controls?.some((c) => c.kind === "range")) return null;
  return rangeOver(spec, applyMenus(spec, rows, state).rows, state);
}

/** resolveRange over rows the menus have already filtered. */
function rangeOver(spec: ChartSpec, rows: TidyRow[], state: ViewState): ResolvedRange | null {
  const c = spec.controls?.find((k): k is RangeControl => k.kind === "range");
  if (!c || !RANGE_AXES.has(spec.xAxisType as string)) return null;
  const years = rangeYears(spec, rows);
  if (!years.length) return null;
  const [from, to] = snapRange(parseBounds(ownValue(state.controls ?? {}, c.id)) ?? parseBounds(c.default), years);
  return { id: c.id, years, from, to };
}

/** `[from, to]` when `v` is a pair of whole years (numbers or strings), ascending; else null. */
function parseBounds(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [a, b] = v.map((x) => (WHOLE_YEAR_RE.test(String(x)) ? Number(x) : NaN));
  return Number.isFinite(a) && Number.isFinite(b) ? [Math.min(a!, b!), Math.max(a!, b!)] : null;
}

/** `bounds` snapped to `years` (ascending, not empty): see resolveRange. */
function snapRange(bounds: [number, number] | null, years: number[]): [number, number] {
  const first = years[0]!;
  const last = years[years.length - 1]!;
  if (!bounds || bounds[1] < first || bounds[0] > last) return [first, last];
  const nearest = (v: number, tieUp: boolean): number =>
    years.reduce((best, y) => {
      const d = Math.abs(y - v);
      const bd = Math.abs(best - v);
      return d < bd || (d === bd && (tieUp ? y > best : y < best)) ? y : best;
    });
  const from = nearest(bounds[0], true);
  const to = nearest(bounds[1], false);
  return [from, Math.max(from, to)];
}

/** The menus the live card draws in the title (`placement: "title"`), in `controls` order. */
export function titleMenus(spec: ChartSpec): MenuControl[] {
  return (spec.controls ?? []).filter((c): c is MenuControl => c.kind === "menu" && c.placement === "title");
}

/** The title the live card's header draws: `spec.title` as applyControls prints it under `state`,
 *  except that each title menu's `{<id>}` token is left in place for the header to draw the menu at.
 *  undefined when the spec has no title. */
export function liveControlTitle(spec: ChartSpec, rows: TidyRow[], state: ViewState): string | undefined {
  const keep = new Set(titleMenus(spec).map((c) => c.id));
  return applyControls(spec, rows, state, keep.size ? { keepTokens: keep } : {}).spec.title;
}

/** The id of a menu's active option under `state` (as applyControls draws it), or undefined for a
 *  menu with no options. */
export function activeMenuId(c: MenuControl, state: ViewState): string | undefined {
  return activeOption(c, ownValue(state.controls ?? {}, c.id))?.id;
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

/** A row's x as a number on the axis (a date as its time) and its x year (a date's calendar year, a
 *  numeric x rounded down); null when the cell is blank or does not parse. */
function xPoint(spec: ChartSpec, raw: unknown): { at: number; year: number } | null {
  if (raw == null || raw === "") return null;
  let v: number | Date | string;
  try {
    v = parseXValue(spec.xAxisType, String(raw));
  } catch {
    return null;
  }
  if (v instanceof Date) return { at: v.getTime(), year: v.getFullYear() };
  return typeof v === "number" && Number.isFinite(v) ? { at: v, year: Math.floor(v) } : null;
}

/** Each x year of `rows` once, ascending (see xPoint). */
export function rangeYears(spec: ChartSpec, rows: TidyRow[]): number[] {
  const x = resolveColumns(spec, rows).x;
  const years = new Set<number>();
  for (const row of rows) {
    const p = xPoint(spec, ownValue(row, x));
    if (p) years.add(p.year);
  }
  return [...years].sort((a, b) => a - b);
}

/** The axes `xAxisPolicy.min`/`max` pin (spec/x-bounds.ts). */
const PINNABLE = new Set(["line", "area", "scatter"]);

/** `spec` and `rows` under a range [from, to] of x years.
 *  - Rows: those whose x year lies in it. A row whose x does not parse is kept.
 *  - Numeric line/area/scatter x: `xAxisPolicy.min`/`max` pinned to from and the later of to and the
 *    last x drawn (a fractional x in year `to`), within the author's own bounds, when that leaves
 *    min below max.
 *  - Annotations: kept inside the window the axis then spans (the pinned bounds, else the drawn
 *    rows' x extent). Markers and point callouts outside it are dropped, bands wholly outside it
 *    dropped, and a band across its edge cut at that edge.
 *  - An area chart left with a single x draws its points (`points`), as a line chart's lone points do
 *    already (marks/line.ts lonePoints). */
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
  // From the rows drawn, before any pin widens the window.
  const singleX = lo !== undefined && hi !== undefined && lo.at === hi.at;
  let out = spec;
  if (spec.xAxisType === "numeric" && PINNABLE.has(spec.chartType)) {
    const pin = numericXPolicy(spec.xAxisPolicy);
    const min = Math.max(from, pin?.min ?? -Infinity);
    const max = Math.min(Math.max(to, hi?.at ?? to), pin?.max ?? Infinity);
    if (min < max) {
      out = { ...out, xAxisPolicy: { ...out.xAxisPolicy, min, max } };
      lo = { at: min, raw: String(min) };
      hi = { at: max, raw: String(max) };
    }
  }
  if (lo && hi) out = clipAnnotations(out, lo, hi);
  if (singleX && spec.chartType === "area" && !spec.points) out = { ...out, points: true };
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
