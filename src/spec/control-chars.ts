// Control characters in text a chart or table prints: U+0000 to U+0008, U+000B, U+000C, U+000E to
// U+001F and U+007F. A browser draws a box, a gap or a stray glyph for one, and all but U+007F make the
// PNG download fail (XML does not allow them, so the export's SVG does not load). The print port
// refuses them too. Tab, line feed and carriage return are white space, and stay.
//
// The spec's text fields are the two lists below; test/control-chars.test.ts fails on a schema text
// field that is in neither its printed nor its unprinted list. Data cells are read only where they
// become text the reader sees: not in a row the order lists leave out, nor where a label replaces them.
import type { TidyRow } from "../data/index";
import type { ChartSpec } from "./types";
import type { TableSpec } from "./table-types";
import { resolveColumns } from "./columns";
import { ownValue } from "./own-key";
import { statemapColumns } from "./statemap";
import { timelineColumns } from "./timeline";
import { treemapColumns } from "./treemap";

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** The chart fields whose text is printed. `*` is every value of a mapping, `[]` every item. */
export const CHART_TEXT_FIELDS: readonly string[] = [
  "title", "subtitle", "source", "note", "title_selectors.*.options[].label",
  "value_prefix", "value_suffix", "x_value_prefix", "x_value_suffix", "value_format.prefix", "value_format.suffix",
  "x_axis_title", "y_axis_title", "value_axis_title", "tooltip_x_format", "tooltip_x_label", "tooltip_y_label",
  ...["xAxisPolicy.markers[]", "yAxisPolicy.markers[]", "annotations.xAxis[]", "annotations.yAxis[]", "annotations.points[]"].flatMap((m) =>
    [`${m}.label`, `${m}.value_format.prefix`, `${m}.value_format.suffix`]),
  "xAxisPolicy.bands[].label", "annotations.bands[].label", "overlays[].label", "shading[].label", "rug.tracks[].label",
  "annotation_toggles[].label", "annotation_toggles[].note",
  "series_labels.*", "series_groups[].label", "series_notes.*", "section_labels.*", "x_labels.*", "shape_labels.*",
  "color_legend_title", "shape_legend_title", "small_multiples.pane_titles.*",
  "histogram.bin_label.unit", "timeline.date_format", "gap_annotation.format.prefix", "gap_annotation.format.suffix",
  "treemap.share_label", "treemap.value_label", "treemap.tooltip[].label", "treemap.tooltip[].format.prefix",
  "treemap.tooltip[].format.suffix", "map.labels[].text",
  "controls[].label", "controls[].presets[].label", "controls[].options[].label",
  ...["subtitle", "note", "value_prefix", "value_suffix", "value_format.prefix", "value_format.suffix"].map((f) =>
    `controls[].options[].patch.${f}`),
];

/** The table fields whose text is printed. `<key>` is a mapping's keys. */
export const TABLE_TEXT_FIELDS: readonly string[] = [
  "title", "subtitle", "source", "notes", "notes[]", "stub_header", "stub_header.*", "pane_titles.*", "pane_subtitles.*",
  "column_labels.*", "row_labels.*", "group_labels.*", "sublabels.*", "header_labels.*", "group_notes.*",
  ...["default", "columns.*", "groups.*", "rows.*", "panes.*"].flatMap((f) => [`format.${f}.prefix`, `format.${f}.suffix`]),
  "footnotes.<key>", "footnotes.*", "key[].mark", "key[].text", "header_footnotes.*", "row_footnotes.*", "corner_footnote",
];

/** `text` in quotes with its control characters written out. */
const shown = (text: string): string => JSON.stringify(text).replace(/\u007f/g, "\\u007f");

function charError(where: string, text: unknown): string[] {
  const found = typeof text === "string" ? text.match(CONTROL) : null;
  if (!found) return [];
  const points = [...new Set(found)].map((c) => `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
  return [`${where}: ${shown(text as string)} has a control character (${points.join(", ")}), which the web cannot print`];
}

/** A mapping's key in a field path. */
const step = (key: string): string => (key.match(CONTROL) ? shown(key) : key);

/** Errors for the text at `path` (one of the lists' entries) under `node`. */
function fieldErrors(node: unknown, path: string[], where: string): string[] {
  if (!path.length) return charError(where, node);
  if (node == null || typeof node !== "object") return [];
  const [head, ...rest] = path as [string, ...string[]];
  const at = (key: string): string => (where ? `${where}.${key}` : key);
  if (head === "<key>") return Object.keys(node).flatMap((k) => charError(`${where}: the key`, k));
  if (head === "[]") return Array.isArray(node) ? node.flatMap((v, i) => fieldErrors(v, rest, `${where}[${i}]`)) : [];
  if (Array.isArray(node)) return [];
  if (head === "*") return Object.entries(node).flatMap(([k, v]) => fieldErrors(v, rest, at(step(k))));
  return fieldErrors(ownValue(node as Record<string, unknown>, head), rest, at(head));
}

const textErrors = (spec: unknown, fields: readonly string[]): string[] =>
  fields.flatMap((f) => fieldErrors(spec, f.replace(/\[\]/g, ".[]").split("."), ""));

/** Control characters in the text a chart's spec prints. */
export function chartTextErrors(spec: ChartSpec): string[] {
  // Without a label, an option is offered by its id and a hover row by its column's name.
  const ids = Object.entries(spec.title_selectors ?? {}).flatMap(([key, s]) =>
    s.options.flatMap((o, i) => (o.label == null ? charError(`title_selectors.${step(key)}.options[${i}].id`, o.id) : [])));
  const names = (spec.treemap?.tooltip ?? []).flatMap((t, i) =>
    t.label == null ? charError(`treemap.tooltip[${i}].column`, t.column) : []);
  return [...textErrors(spec, CHART_TEXT_FIELDS), ...ids, ...names];
}

/** Control characters in the text a table's spec prints. */
export const tableTextErrors = (spec: TableSpec): string[] => textErrors(spec, TABLE_TEXT_FIELDS);

type Labels = Readonly<Record<string, string>> | null | undefined;

/** A column whose cells are printed, but for those a label in `labels` replaces. `text`: what is
 *  printed of a cell, where that is not the cell as written (null: a number, formatted). */
interface TextColumn { column: string | null | undefined; labels?: Labels; text?: (cell: string) => string | null }

const trimmed = (cell: string): string => cell.trim();
/** A numeric cell prints as its number, another cell trimmed. */
const notNumber = (cell: string): string | null => (Number.isFinite(Number(cell)) ? null : cell.trim());

/** One error per distinct cell text and column, at its first row. */
function cellErrors(rows: TidyRow[], columns: TextColumn[], drawn: (row: TidyRow) => boolean): string[] {
  const seen = new Set<string>();
  const errors: string[] = [];
  rows.forEach((row, i) => {
    let kept: boolean | undefined;
    for (const { column, labels, text = (s: string) => s } of columns) {
      const cell = column == null ? undefined : (row[column] as unknown);
      if (typeof cell !== "string" || !cell.match(CONTROL)) continue;
      if (ownValue(labels, cell) != null || !charError("", text(cell)).length) continue;
      if (!(kept ??= drawn(row))) continue;
      const id = JSON.stringify([column, cell]);
      if (seen.has(id)) continue;
      seen.add(id);
      errors.push(...charError(`row ${i + 2}: ${step(column!)}`, cell)); // row 1 is the header
    }
  });
  return errors;
}

/** Whether a list that names what is drawn (`series_order`, `pane_order`) keeps the row. */
const listed = (order: readonly string[] | undefined, column: string | null | undefined) => (row: TidyRow): boolean =>
  !order?.length || column == null || order.includes((row[column] as string | undefined) ?? "");

/** Whether any choice a reader can make in a title selector or a menu shows the row. */
function selectable(spec: ChartSpec): (row: TidyRow) => boolean {
  const filters: Array<{ column: string; values: Set<string> }> = [];
  for (const s of Object.values(spec.title_selectors ?? {})) {
    if (s.column != null && !s.options.some((o) => o.all === true)) {
      filters.push({ column: s.column, values: new Set(s.options.map((o) => o.id)) });
    }
  }
  for (const c of spec.controls ?? []) {
    if (c.kind === "menu" && c.column != null) {
      filters.push({ column: c.column, values: new Set(c.options.map((o) => o.column_value ?? o.id)) });
    }
  }
  return (row) => filters.every(({ column, values }) => values.has((row[column] as string | undefined) ?? ""));
}

/** Control characters in the data cells a chart prints. */
export function chartCellErrors(spec: ChartSpec, rows: TidyRow[]): string[] {
  const inView = selectable(spec);
  if (spec.chartType === "statemap") return cellErrors(rows, [{ column: statemapColumns(spec).note, text: trimmed }], inView);
  if (spec.chartType === "timeline") {
    const c = timelineColumns(spec, rows);
    return cellErrors(rows, [
      { column: c.label }, { column: c.description }, { column: c.date_label }, { column: c.series, labels: spec.series_labels },
    ], listed(spec.series_order, c.series));
  }
  if (spec.chartType === "treemap") {
    const c = treemapColumns(spec, rows);
    return cellErrors(rows, [
      { column: c.name }, { column: c.group, labels: spec.series_labels }, { column: spec.treemap?.tooltip_note },
      ...(spec.treemap?.tooltip ?? []).map((t) => ({ column: t.column, ...(t.format ? { text: notNumber } : {}) })),
    ], (row) => Number(row[c.value]) !== 0);
  }
  const c = resolveColumns(spec, rows);
  const facet = spec.small_multiples ? c.facet : null;
  const shape = spec.chartType === "scatter" || spec.chartType === "dotplot" ? c.shape : null;
  const keeps = [
    inView, listed(spec.series_order, c.series), listed(spec.shape_order, shape), listed(spec.section_order, c.section),
    listed(spec.small_multiples?.pane_order, facet),
  ];
  return cellErrors(rows, [
    { column: c.series, labels: spec.series_labels },
    { column: facet, labels: spec.small_multiples?.pane_titles },
    { column: shape, labels: spec.shape_labels },
    { column: c.section, labels: spec.section_labels },
    // `x_labels` renames a category in the hover card alone: the axis prints the cell.
    { column: spec.xAxisType === "categorical" ? c.x : null },
    { column: c.point_label },
  ], (row) => keeps.every((keep) => keep(row)));
}

/** Control characters in the data cells a table prints. */
export function tableCellErrors(spec: TableSpec, rows: TidyRow[]): string[] {
  const stub = spec.stub.map((s) => (typeof s === "string" ? s : s.label));
  // A row tree's group columns identify its rows and draw no headings.
  const drawn = stub.map((column, i) => ({ column, labels: i === stub.length - 1 ? spec.row_labels : spec.group_labels }))
    .slice(spec.stub_depth == null ? 0 : -1);
  return cellErrors(rows, [
    { column: spec.pane, labels: spec.pane_titles },
    ...drawn,
    ...spec.header.map((column, i) => ({
      column, labels: i === spec.header.length - 1 ? { ...spec.column_labels, ...spec.header_labels } : spec.header_labels,
    })),
    { column: spec.value, text: notNumber },
    { column: spec.footnote_column, text: trimmed },
    { column: spec.cell_hover_column, text: trimmed },
  ], listed(spec.pane_order, spec.pane));
}
