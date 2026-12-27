// @vitest-environment jsdom
//
// Control characters no browser prints: validation refuses them wherever the chart or table prints the
// text, and nowhere else (CONFIG-SPEC "Control characters").
import { describe, it, expect } from "vitest";
import { validateChart, validateChartData, validateSpec } from "../src/spec/validate";
import { validateTableData, validateTableSpec } from "../src/spec/table-validate";
import { CHART_TEXT_FIELDS, TABLE_TEXT_FIELDS, chartTextErrors, tableTextErrors } from "../src/spec/control-chars";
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
const LINE_ROWS = [{ time: "1", value: "1" }, { time: "2", value: "2" }] as unknown as TidyRow[];

describe("which characters", () => {
  const titled = (c: string): string[] => validateSpec({ ...LINE, title: `a${c}b` }).errors;
  it("U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F and U+007F are refused, and nothing else is", () => {
    for (let cp = 0; cp <= 0xffff; cp++) {
      const refused = cp <= 8 || cp === 0xb || cp === 0xc || (cp >= 0xe && cp <= 0x1f) || cp === 0x7f;
      // Every code point below U+0300, then a sample: the check is one character class.
      if (cp > 0x300 && cp % 97) continue;
      expect(titled(String.fromCharCode(cp)).length, cp.toString(16)).toBe(refused ? 1 : 0);
    }
  });

  it("the message names the field, the text and each code point", () => {
    expect(titled("\u0001\u007f\u0001")).toEqual([
      String.raw`title: "a\u0001\u007f\u0001b" has a control character (U+0001, U+007F), which the web cannot print`,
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

describe("spec text", () => {
  /** Every free-text place in a schema, as the field lists write it. */
  const places = (schema: unknown): string[] => {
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
  };
  // Column names, keys that must match the data or another field, dates, colours, the print port's own
  // block. `id` of a title selector's option and `column` of a treemap's hover row print only without
  // a label, which has its own test.
  const CHART_UNPRINTED = [
    /^(columns|data|tags|print)\b/, /\.<key>$/, /[cC]olors?$/, /_colors\.\*$/, /^waterfall\.colors\./, /^barStack\./, /^map\.columns\./,
    /\.(facet|toggle|legend_group|x|start|end|from|to|point|series|default|column|column_value|id|state|fun|lower|upper|series_a|series_b)$/,
    /(_order|x_ticks|highlightSeries|no_hover_series|\.series|\.default)\[\]$/, /^xAxisPolicy\.(min|max)$/,
    /^(projected_field|histogram\.binWidth|histogram\.weight|treemap\.tooltip_note)$/,
  ];
  const TABLE_UNPRINTED = [
    /^(data|value|pane|stub\[\]|stub\[\]\.label|stub_depth|stub_role|header\[\])$/, /_column$/, /^(?!footnotes).*\.<key>$/,
    /_order(\[\])+$/, /^(emphasis_rows|figure_marks|collapsible\.(expanded|collapsed))\[\]$/, /^print\./,
  ];
  /** A spec holding only `text` at `path`. */
  const holding = (path: string, text: string): Obj => {
    const steps = path.replace(/\[\]/g, ".[]").split(".");
    return steps.reduceRight<unknown>((v, s) => (s === "<key>" ? { [text]: "t" } : s === "[]" ? [v] : { [s === "*" ? "k" : s]: v }), text) as Obj;
  };

  it.each([
    ["chart", CHART_SPEC_SCHEMA, CHART_TEXT_FIELDS, CHART_UNPRINTED, chartTextErrors],
    ["table", TABLE_SPEC_SCHEMA, TABLE_TEXT_FIELDS, TABLE_UNPRINTED, tableTextErrors],
  ] as const)("%s: each text field of the schema is printed and refused, or known not to be printed", (_n, schema, printed, unprinted, check) => {
    const all = places(schema);
    expect(printed.filter((p) => !all.includes(p))).toEqual([]);
    const neither = all.filter((p) => !printed.includes(p) && !unprinted.some((r) => r.test(p)));
    const both = printed.filter((p) => unprinted.some((r) => r.test(p)));
    expect({ neither, both }).toEqual({ neither: [], both: [] });
    for (const p of printed) {
      expect(check(holding(p, `a${BAD}b`) as never).length, p).toBe(1);
      expect(check(holding(p, "a\tb\nc\rd \u00e9") as never), p).toEqual([]);
    }
  });

  it("names the place, a key that holds one written out", () => {
    expect(chartTextErrors({ ...LINE, series_labels: { [`k${BAD}`]: `v${BAD}` }, controls: [{ options: [{ label: "ok" }, { label: BAD }] }] } as never)
      .map((e) => e.split(': "')[0])).toEqual([String.raw`series_labels."k\u0001"`, "controls[0].options[1].label"]);
    expect(tableTextErrors({ ...TABLE, footnotes: { [`k${BAD}`]: "note" } } as never)[0]).toMatch(/^footnotes: the key: /);
  });

  it("an option's id and a hover row's column name are printed only without a label", () => {
    const options = (o: Obj): Obj => ({ ...LINE, title: "T {k}", title_selectors: { k: { options: [o, { id: "z" }] } } });
    expect(validateSpec(options({ id: `a${BAD}`, label: "A" })).errors).toEqual([]);
    expect(validateSpec(options({ id: `a${BAD}` })).errors).toEqual([expect.stringMatching(/^title_selectors\.k\.options\[0\]\.id: /)]);
    const treemap = (t: Obj): string[] => chartTextErrors({ chartType: "treemap", treemap: { tooltip: [t] } } as never);
    expect(treemap({ column: `c${BAD}`, label: "C" })).toEqual([]);
    expect(treemap({ column: `c${BAD}` })).toHaveLength(1);
  });
});

/** Everything a reader can see or hear of `el`: text and the attributes that hold it. */
const reads = (el: Element): string =>
  [el.textContent, ...[...el.querySelectorAll("[aria-label],[title]")].flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("title")])].join("|");

describe("data cells: refused exactly where the render prints them", () => {
  const cross = (cols: Record<string, string[]>): Obj[] =>
    Object.entries(cols).reduce<Obj[]>((rows, [k, vs]) => rows.flatMap((r) => vs.map((v) => ({ ...r, [k]: v }))), [{}])
      .map((r, i) => ({ ...r, value: String(1 + (i % 5)) }));
  const CAT = { title: "T", data: "d.csv", xAxisType: "categorical" };
  // [spec, rows, columns printed only in a hover card, which this test does not open]
  const CHARTS: Record<string, [Obj, Obj[], string[]]> = {
    line: [LINE, cross({ time: ["1", "2", "3"], series: ["A", "B"] }), []],
    "line, series left out": [{ ...LINE, series_order: ["A"] }, cross({ time: ["1", "2", "3"], series: ["A", "B"] }), []],
    "line, categorical": [{ ...LINE, xAxisType: "categorical" }, cross({ time: ["p", "q"], series: ["A", "B"] }), []],
    "line, panes": [{ ...LINE, columns: { facet: "f" }, small_multiples: { columns: 2 } }, cross({ time: ["1", "2"], series: ["A", "B"], f: ["F", "G"] }), []],
    "line, a pane left out": [{ ...LINE, columns: { facet: "f" }, small_multiples: { columns: 2, pane_order: ["F"] } },
      cross({ time: ["1", "2"], series: ["A", "B"], f: ["F", "G"] }), []],
    "line, shape column": [{ ...LINE, columns: { shape: "k" } }, cross({ time: ["1", "2"], series: ["A", "B"], k: ["K", "L"] }), []],
    area: [{ ...LINE, chartType: "area" }, cross({ time: ["1", "2", "3"], series: ["A", "B"] }), []],
    scatter: [{ ...LINE, chartType: "scatter", columns: { shape: "k", point_label: "p" } },
      cross({ time: ["1", "2"], series: ["A", "B"], k: ["K", "L"], p: ["P", "Q"] }), ["p"]],
    dotplot: [{ ...CAT, chartType: "dotplot" }, cross({ time: ["p", "q"], series: ["A", "B"] }), []],
    bar: [{ ...CAT, chartType: "bar" }, cross({ time: ["p", "q"], series: ["A", "B"] }), []],
    "bar, sections": [{ ...CAT, chartType: "bar", orientation: "horizontal", columns: { section: "sec" } }, cross({ time: ["p", "q"], sec: ["S", "U"] }), []],
    "bar, a section left out": [{ ...CAT, chartType: "bar", orientation: "horizontal", columns: { section: "sec" }, section_order: ["S"] },
      cross({ time: ["p", "q"], sec: ["S", "U"] }), []],
    stacked: [{ ...CAT, chartType: "stacked" }, cross({ time: ["p", "q"], series: ["A", "B"] }), []],
    waterfall: [{ ...CAT, chartType: "waterfall" }, cross({ time: ["p", "q", "r"] }), []],
    histogram: [{ ...LINE, chartType: "histogram" }, cross({ time: ["1", "2", "3"], series: ["A", "B"] }), []],
    dumbbell: [{ ...CAT, chartType: "dumbbell" }, cross({ time: ["p", "q"], series: ["A", "B"] }), []],
    timeline: [{ chartType: "timeline", title: "T", data: "d.csv", xAxisType: "temporal", columns: { x: "d", label: "l", description: "n", date_label: "w" } },
      [["2001", "L", "N", "W", "A"], ["2010", "M", "O", "X", "B"]].map(([d, l, n, w, series]) => ({ d, l, n, w, series })), []],
    "timeline, a category left out": [{ chartType: "timeline", title: "T", data: "d.csv", xAxisType: "temporal", series_order: ["A"], columns: { x: "d", label: "l" } },
      [["2001", "L", "A"], ["2010", "M", "B"]].map(([d, l, series]) => ({ d, l, series })), []],
    treemap: [{ ...CAT, chartType: "treemap", treemap: { tooltip_note: "n", tooltip: [{ column: "e" }] } },
      cross({ time: ["p", "q"], series: ["A", "B"], n: ["N", "O"], e: ["E", "H"] }).map((r, i) => ({ ...r, time: `${r.time}${i}` })), ["n", "e"]],
    statemap: [{ chartType: "statemap", title: "T", data: "d.csv", map: { columns: { note: "n" } } },
      [["CA", "N"], ["TX", "O"], ["NY", "Q"], ["FL", "R"], ["OH", "Z"], ["WA", "Y"]].map(([state, n], i) => ({ state, n, value: String(i + 1) })), []],
    "title selector": [{ ...LINE, title: "T {k}", title_selectors: { k: { column: "c", options: [{ id: "x", label: "X" }] } } },
      cross({ time: ["1", "2"], series: ["A"], c: ["x"] }).concat(cross({ time: ["1", "2"], series: ["B"], c: ["y"] })), []],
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

  it.each(Object.entries(CHARTS))("%s", (_name, [spec, plain, hover]) => {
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
      expect({ column, refused }).toEqual({ column, refused: hover.includes(column) || draw(spec, bad).includes(BAD) });
    }
  });

  it("a cell a label replaces is not printed, except a category on its axis", () => {
    const [spec, rows] = CHARTS["line, panes"]!;
    const bad = rows.map((r) => ({ ...r, series: `${r.series}${BAD}`, f: `${r.f}${BAD}` }));
    const labelled = { ...spec, series_labels: { [`A${BAD}`]: "A", [`B${BAD}`]: "B" }, small_multiples: { columns: 2, pane_titles: { [`F${BAD}`]: "F", [`G${BAD}`]: "G" } } };
    expect(validateChart(labelled, bad as unknown as TidyRow[]).errors).toEqual([]);
    expect(draw(labelled, bad)).not.toContain(BAD);
    const [cat, catRows] = CHARTS.dotplot!;
    const badCats = catRows.map((r) => ({ ...r, time: `${r.time}${BAD}` }));
    const named = { ...cat, x_labels: { [`p${BAD}`]: "P", [`q${BAD}`]: "Q" } };
    expect(validateChart(named, badCats as unknown as TidyRow[]).errors).toHaveLength(2);
    expect(draw(named, badCats)).toContain(BAD);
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
      expect({ column, refused }).toEqual({ column, refused: drawTable(labelled, bad).includes(BAD) });
    }
  });

  it("white space the engine trims or reads through is not refused", () => {
    // U+000B and U+000C are white space to a number and to trim().
    expect(validateChart(LINE, LINE_ROWS.map((r) => ({ ...(r as Obj), value: "1\f" })) as unknown as TidyRow[]).errors).toEqual([]);
    const rows = TABLE_ROWS.map((r, i) => ({ ...r, v: i % 2 ? "1\f" : "text\v" }));
    expect(validateTableData(TABLE as unknown as TableSpec, rows as unknown as TidyRow[]).errors).toEqual([]);
    expect(drawTable(TABLE, rows)).not.toMatch(/[\f\v]/);
  });
});
