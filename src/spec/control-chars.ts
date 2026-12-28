// Control characters: U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F and U+007F to U+009F. A
// browser draws a box, a gap or a stray glyph for one, and those below U+0020 make the PNG download fail
// (XML does not allow them, so the export's SVG does not load). The print port refuses them too. Tab, line feed and
// carriage return are white space, and stay.
//
// One in a figure's text is always a mistake, so these checks do not ask what the render prints: they
// read every string and key of the spec, and every cell of each data column it reads, whether or not a
// filter, an order list or a label map keeps that cell off the page. Do not narrow them to "printed"
// cells: that repeats the renderer's rules here, and each place the two differ lets one through.
import type { TidyRow } from "../data/index";
import type { ChartSpec } from "./types";
import type { TableSpec } from "./table-types";
import { resolveColumns } from "./columns";
import { statemapColumns } from "./statemap";
import { timelineColumns } from "./timeline";

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** `text` in quotes with its control characters written out. */
const shown = (text: string): string =>
  JSON.stringify(text).replace(/[\u007f-\u009f]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`);
/** A key or column name in the place a message names: quoted when it holds one itself or is empty. */
const step = (key: string): string => (key === "" || key.match(CONTROL) ? shown(key) : key);

function charError(where: string, text: string): string[] {
  const found = text.match(CONTROL);
  if (!found) return [];
  const points = [...new Set(found)].map((c) => `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
  return [`${where}: ${shown(text)} has a control character (${points.join(", ")}), which the web cannot print`];
}

/** Control characters in any string or key of a chart's or table's spec. `seen`: a YAML alias can use
 *  one object in two places, or inside itself. */
export function specTextErrors(node: unknown, where = "", seen = new Set<unknown>()): string[] {
  if (typeof node === "string") return charError(where, node);
  if (node == null || typeof node !== "object" || seen.has(node)) return [];
  seen.add(node);
  if (Array.isArray(node)) return node.flatMap((v, i) => specTextErrors(v, `${where}[${i}]`, seen));
  return Object.entries(node).flatMap(([k, v]) => [
    ...charError(where ? `${where}: the key` : "the key", k),
    ...specTextErrors(v, where ? `${where}.${step(k)}` : step(k), seen),
  ]);
}

/** One error for each distinct text in each of `columns`, at its first row. `""` is a column name: a CSV
 *  whose first header cell is blank has one, and a chart or table can print it. */
function cellErrors(rows: TidyRow[], columns: Array<string | null | undefined>): string[] {
  const seen = new Map([...new Set(columns)].flatMap((c) => (c == null ? [] : [[c, new Set<string>()] as const])));
  return rows.flatMap((row, i) =>
    [...seen].flatMap(([column, texts]) => {
      const cell = row[column] as unknown;
      if (typeof cell !== "string" || !cell.match(CONTROL) || texts.has(cell)) return [];
      texts.add(cell);
      return charError(`row ${i + 2}: ${step(column)}`, cell); // row 1 is the header
    }));
}

/** The columns a chart reads when its spec names none, as its chart type resolves them. */
function defaultColumns(spec: ChartSpec, rows: TidyRow[]): Array<string | null> {
  if (spec.chartType === "statemap") {
    const { state, value } = statemapColumns(spec);
    return [state, value];
  }
  if (spec.chartType === "timeline") {
    const { x, label, series } = timelineColumns(spec, rows);
    return [x, label, series];
  }
  const { x, value, series } = resolveColumns(spec, rows);
  return [x, value, series];
}

/** Control characters in the data columns a chart's spec names, or reads by default. */
export function chartCellErrors(spec: ChartSpec, rows: TidyRow[]): string[] {
  return cellErrors(rows, [
    ...defaultColumns(spec, rows),
    ...Object.values(spec.columns ?? {}),
    ...Object.values(spec.map?.columns ?? {}),
    ...Object.values(spec.title_selectors ?? {}).map((s) => s.column),
    ...(spec.controls ?? []).map((c) => ("column" in c ? c.column : null)),
    ...(spec.confidence_bands ?? []).flatMap((b) => [b.lower, b.upper]),
    ...(spec.overlays ?? []).map((o) => o.column),
    spec.projected_field, spec.histogram?.weight,
    spec.treemap?.tooltip_note, ...(spec.treemap?.tooltip ?? []).map((t) => t.column),
  ]);
}

/** Control characters in the data columns a table's spec names. */
export function tableCellErrors(spec: TableSpec, rows: TidyRow[]): string[] {
  return cellErrors(rows, [
    ...spec.stub.map((s) => (typeof s === "string" ? s : s.label)), ...spec.header, spec.value, spec.pane,
    spec.stub_depth, spec.stub_role, spec.emphasis_column, spec.footnote_column,
    spec.cell_style_column, spec.cell_hover_column, spec.cell_decimals_column,
  ]);
}
