// @vitest-environment jsdom
//
// Control characters no browser prints: validation refuses them in every string of the spec and every
// cell of a data column the spec reads, printed or not (CONFIG-SPEC "Control characters").
import { describe, it, expect } from "vitest";
import { validateChart, validateChartData, validateSpec } from "../src/spec/validate";
import { validateTableData, validateTableSpec } from "../src/spec/table-validate";
import { chartCellErrors, specTextErrors, tableCellErrors } from "../src/spec/control-chars";
import { CHART_SPEC_SCHEMA } from "../src/spec/schema";
import { TABLE_SPEC_SCHEMA } from "../src/spec/table-schema";
import { mountChart } from "../src/engine/render-live";
import { mountTable } from "../src/table/mount";
import { buildExportSvg } from "../src/embed/export-png";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import type { ChartSpec } from "../src/spec/types";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

type Obj = Record<string, any>;
const BAD = "\u0001";
const LINE: Obj = { chartType: "line", title: "T", xAxisType: "numeric", data: "d.csv" };
const TABLE: Obj = { title: "T", data: "d.csv", stub: ["g", "row"], header: ["h", "col"], value: "v" };

describe("which characters", () => {
  const titled = (c: string): string[] => validateSpec({ ...LINE, title: `a${c}b` }).errors;
  it("U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F and U+007F to U+009F are refused, and nothing else is", () => {
    for (let cp = 0; cp <= 0xffff; cp++) {
      const refused = cp <= 8 || cp === 0xb || cp === 0xc || (cp >= 0xe && cp <= 0x1f) || (cp >= 0x7f && cp <= 0x9f);
      // Every code point below U+0300, then a sample: the check is one character class.
      if (cp > 0x300 && cp % 97) continue;
      expect(titled(String.fromCharCode(cp)).length, cp.toString(16)).toBe(refused ? 1 : 0);
    }
  });

  it("the message names the field, the text and each code point", () => {
    expect(titled("\u0001\u007f\u0001")).toEqual([
      String.raw`title: "a\u0001\u007f\u0001b" has a control character (U+0001, U+007F), which the web cannot print`,
    ]);
    expect(titled("\u0080\u0085\u009f")).toEqual([
      String.raw`title: "a\u0080\u0085\u009fb" has a control character (U+0080, U+0085, U+009F), which the web cannot print`,
    ]);
    const c1 = [{ time: "1", value: "1", series: "A\u0092s" }];
    expect(validateChart(LINE, c1 as unknown as TidyRow[]).errors).toEqual([
      String.raw`row 2: series: "A\u0092s" has a control character (U+0092), which the web cannot print`,
    ]);
    const cell = [{ g: "g", row: "r", h: "h", col: "c", v: "x\u0085" }];
    expect(validateTableData(TABLE as unknown as TableSpec, cell as unknown as TidyRow[]).errors).toEqual([
      String.raw`row 2: v: "x\u0085" has a control character (U+0085), which the web cannot print`,
    ]);
    const rows = [{ time: "1", value: "1", series: "A" }, { time: "2", value: "2", series: "B\f" }, { time: "3", value: "2", series: "B\f" }];
    expect(validateChart(LINE, rows as unknown as TidyRow[]).errors).toEqual([
      String.raw`row 3: series: "B\f" has a control character (U+000C), which the web cannot print`,
    ]);
    expect(validateTableSpec({ ...TABLE, title: "a\u0000" }).errors).toEqual([
      String.raw`title: "a\u0000" has a control character (U+0000), which the web cannot print`,
    ]);
  });
});

/** Every place in a schema that holds free text (`[]` an item, `*` a mapping's value, `<key>` its key). */
function places(schema: unknown): string[] {
  const out = new Set<string>();
  const walk = (s: Obj, path: string): void => {
    for (const k of ["anyOf", "oneOf", "allOf"]) for (const x of s[k] ?? []) walk(x, path);
    if ([s.type].flat().includes("string") && !s.enum) out.add(path);
    for (const [k, v] of Object.entries(s.properties ?? {})) walk(v as Obj, path ? `${path}.${k}` : k);
    if (s.items) walk(s.items, `${path}[]`);
    if (s.additionalProperties && typeof s.additionalProperties === "object") {
      out.add(`${path}.<key>`);
      walk(s.additionalProperties, `${path}.*`);
    }
  };
  walk(schema as Obj, "");
  return [...out];
}
/** A spec holding only `text`, at `path`. */
const holding = (path: string, text: string): Obj =>
  path.replace(/\[\]/g, ".[]").split(".").reduceRight<unknown>(
    (v, s) => (s === "<key>" ? { [text]: "t" } : s === "[]" ? [v] : { [s === "*" ? "k" : s]: v }), text) as Obj;

describe("spec text", () => {
  it.each([["chart", CHART_SPEC_SCHEMA], ["table", TABLE_SPEC_SCHEMA]] as const)("%s: refused in every text field and key of the schema", (_n, schema) => {
    const all = places(schema);
    expect(all.length).toBeGreaterThan(70);
    for (const p of all) {
      expect(specTextErrors(holding(p, `a${BAD}b`)), p).toHaveLength(1);
      expect(specTextErrors(holding(p, "a\tb\nc\rd \u00e9")), p).toEqual([]);
    }
  });

  it("through the validators, in fields that are not printed too", () => {
    const at = (r: { errors: string[] }): string[] => r.errors.map((e) => e.split(': "')[0]!);
    expect(at(validateSpec({ ...LINE, tags: ["ok", BAD], print: { size: "width" } }))).toEqual(["tags[1]"]);
    expect(at(validateSpec({ ...LINE, series_labels: { [`k${BAD}`]: `v${BAD}` } }))).toEqual(["series_labels: the key", String.raw`series_labels."k\u0001"`]);
    expect(at(validateTableSpec({ ...TABLE, emphasis_column: BAD, footnotes: { a: BAD } }))).toEqual(["emphasis_column", "footnotes.a"]);
  });

  it("an object used twice, or inside itself, is read once", () => {
    const shared = { label: BAD };
    expect(specTextErrors({ a: shared, b: shared })).toHaveLength(1);
    const loop: Obj = { label: BAD };
    loop.self = loop;
    expect(specTextErrors(loop)).toHaveLength(1);
  });
});

describe("data columns: every cell of each the spec names or reads by default", () => {
  const row = (column: string): TidyRow[] => [{ [column]: `a${BAD}` }] as unknown as TidyRow[];
  const chartReads = (spec: Obj, column: string): boolean => chartCellErrors(spec as unknown as ChartSpec, row(column)).length === 1;
  const tableReads = (spec: Obj, column: string): boolean => tableCellErrors({ stub: ["r"], header: ["h"], value: "v", ...spec } as unknown as TableSpec, row(column)).length === 1;

  it("charts: every field that names a column", () => {
    const named = places(CHART_SPEC_SCHEMA).filter((p) =>
      /^(columns|map\.columns)\.|(^|\.)column$|^confidence_bands\[\]\.(lower|upper)$|^(projected_field|histogram\.weight|treemap\.tooltip_note)$/.test(p));
    expect(named).toHaveLength(27);
    for (const p of named) for (const c of ["C", ""]) expect(chartReads(holding(p, c), c), `${p} "${c}"`).toBe(true);
    expect(chartReads(LINE, "C")).toBe(false);
  });

  it("charts: the default columns", () => {
    const reads = (chartType: string): string[] => ["time", "value", "series", "label", "state", "other"].filter((c) => chartReads({ chartType }, c));
    for (const type of ["line", "area", "scatter", "dotplot", "bar", "stacked", "waterfall", "histogram", "dumbbell", "treemap"]) {
      expect(reads(type), type).toEqual(["time", "value", "series"]);
    }
    expect(reads("timeline")).toEqual(["time", "series", "label"]);
    expect(reads("statemap")).toEqual(["value", "state"]);
  });

  it("tables: every field that names a column", () => {
    const named = places(TABLE_SPEC_SCHEMA).filter((p) => /_column$|^(value|pane|stub_depth|stub_role|stub\[\]|stub\[\]\.label|header\[\])$/.test(p));
    expect(named).toHaveLength(12);
    for (const p of named) for (const c of ["C", ""]) expect(tableReads(holding(p, c), c), `${p} "${c}"`).toBe(true);
    expect(tableReads({}, "C")).toBe(false);
  });

  it("a row the chart does not draw, a cell a label replaces, a number's cell: all refused", () => {
    const rows = [{ time: "1", value: "1", series: "A" }, { time: "2", value: "2", series: `B${BAD}` }];
    const errors = (spec: Obj, r: Obj[] = rows): string[] => validateChart({ ...LINE, ...spec }, r as unknown as TidyRow[]).errors;
    const B = [String.raw`row 3: series: "B\u0001" has a control character (U+0001), which the web cannot print`];
    expect(errors({ series_order: ["A"] })).toEqual(B);
    expect(errors({ series_labels: { [`B${BAD}`]: "B" } })[0]).toMatch(/^series_labels: the key: /);
    expect(validateChartData({ ...LINE, series_labels: { [`B${BAD}`]: "B" } } as unknown as ChartSpec, rows as unknown as TidyRow[]).errors).toEqual(B);
    expect(errors({}, [{ time: "1", value: "1\f" }])).toEqual([expect.stringMatching(/^row 2: value: .*U\+000C/)]);
    expect(errors({}, [{ time: "1", value: "1", unread: BAD }])).toEqual([]);
  });

  it("the review's cases", () => {
    const refused = (spec: Obj, rows: Obj[]): boolean => {
      expect(validateSpec(spec).errors).toEqual([]);
      return validateChartData(spec as unknown as ChartSpec, rows as unknown as TidyRow[]).errors.some((e) => e.includes("control character"));
    };
    // A blank selector cell keeps its row in every selection.
    expect(refused({ ...LINE, title: "T {k}", title_selectors: { k: { column: "pick", options: [{ id: "x", label: "X" }] } } },
      [{ time: "1", value: "1", series: "A", pick: "x" }, { time: "2", value: "2", series: `B${BAD}`, pick: "" }])).toBe(true);
    // The shape column is the series column.
    const SCATTER = { ...LINE, chartType: "scatter" };
    expect(refused({ ...SCATTER, columns: { shape: "series" }, shape_order: ["A"] },
      [{ time: "1", value: "1", series: "A" }, { time: "2", value: "2", series: `B${BAD}` }])).toBe(true);
    // A formatted treemap hover row prints text as written; a blank one, and a point with no value, draw none.
    const TREEMAP = { chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv" };
    const tile = (extra: string): Obj[] => [{ time: "a", value: "1", extra }];
    expect(refused({ ...TREEMAP, treemap: { tooltip: [{ column: "extra", format: { decimals: 1 } }] } }, tile("text\f"))).toBe(true);
    expect(refused({ ...TREEMAP, treemap: { tooltip_note: "extra" } }, tile("\f"))).toBe(true);
    expect(refused({ ...SCATTER, columns: { point_label: "name" } },
      [{ time: "1", value: "1", name: "A" }, { time: "2", value: "", name: `B${BAD}` }])).toBe(true);
  });

  it("a column whose name is the empty string, through the validators", () => {
    const rows = (cell: string): TidyRow[] => [{ "": cell, value: "1" }] as unknown as TidyRow[];
    const error = String.raw`row 2: "": "A\u0001" has a control character (U+0001), which the web cannot print`;
    const chart = { chartType: "bar", title: "T", data: "d.csv", xAxisType: "categorical", columns: { x: "" } };
    expect(validateChart(chart, rows("A")).errors).toEqual([]);
    expect(validateChart(chart, rows(`A${BAD}`)).errors).toEqual([error]);
    const table = { title: "T", data: "d.csv", stub: [""], header: [], value: "value" };
    expect(validateTableSpec(table).errors).toEqual([]);
    expect(validateTableData(table as unknown as TableSpec, rows("A")).errors).toEqual([]);
    expect(validateTableData(table as unknown as TableSpec, rows(`A${BAD}`)).errors).toEqual([error]);
  });

  it("many rows with one bad text report it once, quickly", () => {
    const n = 20000;
    const rows = Array.from({ length: n }, (_, i) => ({ r: String(i), h: "y", v: "1", p: `p${i}`, hov: BAD })) as unknown as TidyRow[];
    const spec = { stub: ["r"], header: ["h"], value: "v", pane: "p", pane_order: rows.map((r) => (r as Obj).p), cell_hover_column: "hov" };
    const start = performance.now();
    expect(tableCellErrors(spec as unknown as TableSpec, rows)).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

/** Everything a reader can see or hear of `el`: text and the attributes that hold it. */
const reads = (el: Element): string =>
  [el.textContent, ...[...el.querySelectorAll("[aria-label],[title]")].flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("title")])].join("|");

describe("data cells: whatever the render prints is refused", () => {
  const cross = (cols: Record<string, string[]>): Obj[] =>
    Object.entries(cols).reduce<Obj[]>((rows, [k, vs]) => rows.flatMap((r) => vs.map((v) => ({ ...r, [k]: v }))), [{}])
      .map((r, i) => ({ ...r, value: String(1 + (i % 5)) }));
  const CAT = { title: "T", data: "d.csv", xAxisType: "categorical" };
  const CHARTS: Record<string, [Obj, Obj[]]> = {
    line: [LINE, cross({ time: ["1", "2", "3"], series: ["A", "B"] })],
    "line, series left out": [{ ...LINE, series_order: ["A"] }, cross({ time: ["1", "2", "3"], series: ["A", "B"] })],
    "line, categorical": [{ ...LINE, xAxisType: "categorical" }, cross({ time: ["p", "q"], series: ["A", "B"] })],
    "line, panes": [{ ...LINE, columns: { facet: "f" }, small_multiples: { columns: 2 } }, cross({ time: ["1", "2"], series: ["A", "B"], f: ["F", "G"] })],
    "line, a pane left out": [{ ...LINE, columns: { facet: "f" }, small_multiples: { columns: 2, pane_order: ["F"] } },
      cross({ time: ["1", "2"], series: ["A", "B"], f: ["F", "G"] })],
    "line, shape column": [{ ...LINE, columns: { shape: "k" } }, cross({ time: ["1", "2"], series: ["A", "B"], k: ["K", "L"] })],
    area: [{ ...LINE, chartType: "area" }, cross({ time: ["1", "2", "3"], series: ["A", "B"] })],
    scatter: [{ ...LINE, chartType: "scatter", columns: { shape: "k", point_label: "p" } },
      cross({ time: ["1", "2"], series: ["A", "B"], k: ["K", "L"], p: ["P", "Q"] })],
    dotplot: [{ ...CAT, chartType: "dotplot" }, cross({ time: ["p", "q"], series: ["A", "B"] })],
    bar: [{ ...CAT, chartType: "bar" }, cross({ time: ["p", "q"], series: ["A", "B"] })],
    "bar, sections": [{ ...CAT, chartType: "bar", orientation: "horizontal", columns: { section: "sec" } }, cross({ time: ["p", "q"], sec: ["S", "U"] })],
    "bar, a section left out": [{ ...CAT, chartType: "bar", orientation: "horizontal", columns: { section: "sec" }, section_order: ["S"] },
      cross({ time: ["p", "q"], sec: ["S", "U"] })],
    stacked: [{ ...CAT, chartType: "stacked" }, cross({ time: ["p", "q"], series: ["A", "B"] })],
    waterfall: [{ ...CAT, chartType: "waterfall" }, cross({ time: ["p", "q", "r"] })],
    histogram: [{ ...LINE, chartType: "histogram" }, cross({ time: ["1", "2", "3"], series: ["A", "B"] })],
    dumbbell: [{ ...CAT, chartType: "dumbbell" }, cross({ time: ["p", "q"], series: ["A", "B"] })],
    timeline: [{ chartType: "timeline", title: "T", data: "d.csv", xAxisType: "temporal", columns: { x: "d", label: "l", description: "n", date_label: "w" } },
      [["2001", "L", "N", "W", "A"], ["2010", "M", "O", "X", "B"]].map(([d, l, n, w, series]) => ({ d, l, n, w, series }))],
    "timeline, a category left out": [{ chartType: "timeline", title: "T", data: "d.csv", xAxisType: "temporal", series_order: ["A"], columns: { x: "d", label: "l" } },
      [["2001", "L", "A"], ["2010", "M", "B"]].map(([d, l, series]) => ({ d, l, series }))],
    treemap: [{ ...CAT, chartType: "treemap", treemap: { tooltip_note: "n", tooltip: [{ column: "e" }] } },
      cross({ time: ["p", "q"], series: ["A", "B"], n: ["N", "O"], e: ["E", "H"] }).map((r, i) => ({ ...r, time: `${r.time}${i}` }))],
    statemap: [{ chartType: "statemap", title: "T", data: "d.csv", map: { columns: { note: "n" } } },
      [["CA", "N"], ["TX", "O"], ["NY", "Q"], ["FL", "R"], ["OH", "Z"], ["WA", "Y"]].map(([state, n], i) => ({ state, n, value: String(i + 1) }))],
    "title selector": [{ ...LINE, title: "T {k}", title_selectors: { k: { column: "c", options: [{ id: "x", label: "X" }] } } },
      cross({ time: ["1", "2"], series: ["A"], c: ["x"] }).concat(cross({ time: ["1", "2"], series: ["B"], c: ["y"] }))],
  };
  const draw = (spec: Obj, rows: Obj[]): string => {
    const el = document.createElement("div");
    document.body.replaceChildren(el);
    mountChart(el, { spec: spec as unknown as ChartSpec, rows: rows as unknown as TidyRow[] });
    expect(el.querySelector(".figure-error")).toBeNull();
    return `${reads(el)}|${reads(buildExportSvg(spec as unknown as ChartSpec, rows as unknown as TidyRow[]))}`;
  };
  // Cells read as a number, a date, a state or a selection, not printed as written.
  const PARSED = new Set(["value", "d", "state", "c"]);

  it.each(Object.entries(CHARTS))("%s", (_name, [spec, plain]) => {
    const rows: Obj[] = plain.map((r) => ({ ...r, spare: "s" }));
    expect(validateChart(spec, rows as unknown as TidyRow[]).errors).toEqual([]);
    for (const column of Object.keys(rows[0]!)) {
      if (PARSED.has(column) || (column === "time" && spec.xAxisType === "numeric")) continue;
      // The column's last value, wherever it stands: the one an order list leaves out.
      const last = rows.at(-1)![column];
      const bad = rows.map((r) => (r[column] === last ? { ...r, [column]: `${last}${BAD}` } : r));
      const errors = validateChartData(spec as unknown as ChartSpec, bad as unknown as TidyRow[]).errors;
      const refused = errors.some((e) => e.includes("U+0001"));
      expect(errors.every((e) => e.startsWith("row ") && e.includes(`: ${column}: `)), errors.join("\n")).toBe(true);
      if (draw(spec, bad).includes(BAD)) expect({ column, refused }).toEqual({ column, refused: true });
    }
  });

  const TABLE_ROWS: Obj[] = cross({ g: ["G", "J"], row: ["r", "s"], h: ["H", "I"], col: ["y", "z"] })
    .map((r) => ({ ...r, v: "1", t: "2", fn: "a", hov: "why", pane: "P", depth: "0" }));
  const drawTable = (spec: Obj, rows: Obj[]): string => {
    const el = document.createElement("div");
    document.body.replaceChildren(el);
    mountTable(el, { spec: spec as unknown as TableSpec, rows: rows as unknown as TidyRow[] });
    return `${reads(el)}|${reads(buildTableExportSvg(spec as unknown as TableSpec, rows as unknown as TidyRow[]))}`;
  };
  it.each<[string, Obj]>([
    ["plain", TABLE],
    ["labels", { ...TABLE, row_labels: { [`s${BAD}`]: "S" }, group_labels: { [`J${BAD}`]: "J" }, header_labels: { [`I${BAD}`]: "I" }, column_labels: { [`z${BAD}`]: "Z" } }],
    ["cell columns and panes", { ...TABLE, pane: "pane", footnote_column: "fn", footnotes: { a: "note" }, cell_hover_column: "hov" }],
    ["row tree", { ...TABLE, stub_depth: "depth" }],
  ])("table, %s", (_name, spec) => {
    for (const column of ["g", "row", "h", "col", "v", "t", "fn", "hov", "pane"]) {
      const last = TABLE_ROWS.at(-1)![column];
      const bad = TABLE_ROWS.map((r) => (r[column] === last ? { ...r, [column]: `${last}${BAD}x` } : r));
      const labelled = JSON.parse(JSON.stringify(spec).replaceAll("\\u0001", "\\u0001x")) as Obj;
      const refused = validateTableData(labelled as unknown as TableSpec, bad as unknown as TidyRow[]).errors.some((e) => e.includes("U+0001"));
      if (drawTable(labelled, bad).includes(BAD)) expect({ column, refused }).toEqual({ column, refused: true });
    }
  });
});
