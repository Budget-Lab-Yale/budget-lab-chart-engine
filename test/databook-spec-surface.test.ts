// @vitest-environment jsdom
//
// v1.23 (IRS Data Book) spec surface: the schema and types accept every new field, and adding them
// changed nothing for a spec that existed before. The fields' behaviour is each lane's; here they
// are accepted and do nothing, except a numeric `annotations.xAxis[].x` (D8), which reads as
// String(x) (spec/annotations.ts resolveAnnotations) and so draws exactly what the string draws.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { validateSpec } from "../src/spec/validate";
import { validateTableSpec, validateTableData } from "../src/spec/table-validate";
import { defaultViewState, applyViewState } from "../src/spec/view-state";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

// A line chart carrying every new chart field a line can carry, written so the cross-field rules
// the lanes add later have nothing to object to (each toggle is used, each control is coherent).
const LINE: ChartSpec = {
  chartType: "line",
  title: "Receipts, {years}",
  xAxisType: "numeric",
  data: "d.csv",
  annotations: {
    xAxis: [
      { x: 2001, label: "Law A", toggle: "laws", legend_group: "Changes in law" },
      { x: "2010", label: "Law B", toggle: "laws", legend_group: "Changes in law" },
    ],
    bands: [{ start: "2008", end: "2009", label: "Recession", toggle: "recessions" }],
    points: [{ x: "2015", y: 3, label: "Peak", toggle: "laws" }],
  },
  annotation_toggles: [
    { id: "laws", label: "Changes in law", note: "Lines mark changes in law." },
    { id: "recessions", label: "Recessions", default: false },
  ],
  controls: [
    { kind: "series", id: "picks", label: "Series", max: 4, default: ["A", "B"], presets: [{ label: "Both", series: ["A", "B"] }] },
    { kind: "range", id: "years", label: "Years", default: [1995, "2025"] },
    {
      kind: "menu",
      id: "units",
      label: "Units",
      default: "real",
      column: "units",
      options: [
        { id: "nominal", label: "Nominal dollars", patch: { subtitle: "Nominal", value_prefix: "$", value_suffix: "B", note: "Nominal.", value_format: { decimals: 1 } } },
        { id: "real", label: "Real dollars", column_value: "real" },
      ],
    },
  ],
  series_notes: { A: "A is revised." },
  tooltip_units: "auto",
  tooltip_significant_digits: 3,
  tooltip_pill_names: true,
  tooltip_hide_empty: true,
  no_hover_series: ["B"],
  end_labels: true,
  chrome: { logo: false },
};

// No `xAxisType`: a statemap has no x axis and may omit it (validate.ts schemaInput).
const MAP_SPEC = {
  chartType: "statemap",
  title: "Returns by state",
  data: "d.csv",
  color_scale: { type: "sequential", hue: "blue", classes: 5, breaks: "quantile" },
  map: {
    layout: "outline",
    columns: { state: "state", value: "value", note: "note" },
    labels: [{ pick: "highest" }, { pick: "lowest", text: "Lowest" }, { state: "DC", text: "DC" }],
    color_scale: { type: "diverging", hues: ["red", "blue"], midpoint: 0, classes: 4 },
  },
} as Omit<ChartSpec, "xAxisType">;

const BAR: ChartSpec = {
  chartType: "bar",
  title: "Totals",
  xAxisType: "categorical",
  data: "d.csv",
  category_colors: { Total: "navy" },
  category_legend: true,
};

const TABLE: TableSpec = {
  title: "Returns",
  data: "t.csv",
  stub: ["row"],
  header: ["col"],
  value: "value",
  cell_style_column: "style",
  cell_hover_column: "hover",
  cell_decimals_column: "decimals",
  key: [{ mark: "a", text: "Revised." }, { style: "fill-1", text: "Increase." }],
  header_footnotes: { Total: "a" },
  row_footnotes: { "All returns": "a b" },
  corner_footnote: "c",
  chrome: { logo: false },
};

describe("v1.23 spec surface", () => {
  it("accepts every new chart field", () => {
    expect(validateSpec(LINE).errors).toEqual([]);
    expect(validateSpec(MAP_SPEC).errors).toEqual([]);
    expect(validateSpec(BAR).errors).toEqual([]);
  });

  it("checks the new chart fields' shapes", () => {
    const bad = (patch: Record<string, unknown>): string[] => validateSpec({ ...LINE, ...patch }).errors;
    expect(bad({ controls: [{ kind: "series", id: "p", label: "P", default: [], max: 0 }] }).join("\n")).toMatch(/max/);
    expect(bad({ controls: [{ kind: "slider", id: "p", label: "P" }] })).not.toEqual([]);
    expect(bad({ controls: [{ kind: "menu", id: "has space", label: "M", options: [{ id: "a", label: "A" }] }] }).join("\n")).toMatch(/pattern/);
    expect(bad({ controls: [{ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A", patch: { title: "x" } }] }] }).join("\n")).toMatch(/unknown property "title"/);
    expect(bad({ annotation_toggles: [{ id: "t" }] }).join("\n")).toMatch(/missing required property "label"/);
    // The colour scale's shape checks run on a statemap, where color_scale is valid: off one it is
    // rejected anyway, and the check could not fail.
    const badMap = (patch: Record<string, unknown>): string[] => validateSpec({ ...MAP_SPEC, ...patch }).errors;
    expect(validateSpec(MAP_SPEC).errors).toEqual([]);
    expect(badMap({ color_scale: { classes: 8 } }).join("\n")).toMatch(/classes/);
    expect(badMap({ color_scale: { hue: "teal" } }).join("\n")).toMatch(/hue/);
    expect(bad({ chrome: { logo: "no" } })).not.toEqual([]);
    const menu = (patch: Record<string, unknown>) => ({ controls: [{ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A", patch }] }] });
    expect(badMap(menu({ color_scale: { classes: 3 } }))).toEqual([]);
    expect(badMap(menu({ color_scale: { classes: 2 } })).join("\n")).toMatch(/classes/);
    expect(validateSpec({ ...MAP_SPEC, map: { labels: [{ pick: "highest" }, { pick: "highest" }, { pick: "lowest" }, { pick: "lowest" }] } }).errors.join("\n")).toMatch(/must NOT have more than 3 items/);
  });

  it("xAxisType is optional on a statemap only", () => {
    expect(validateSpec({ chartType: "statemap", title: "T", data: "d.csv" })).toEqual({ valid: true, errors: [] });
    // A bad value is still checked on a statemap.
    expect(validateSpec({ chartType: "statemap", title: "T", data: "d.csv", xAxisType: "years" }).valid).toBe(false);
    // As on cb9f1ca, error for error.
    expect(validateSpec({ chartType: "line", title: "T", data: "d.csv" })).toEqual({
      valid: false, errors: ['(root): missing required property "xAxisType"'],
    });
    expect(validateSpec({ chartType: "line", data: "d.csv", series_order: ["a", "a"], foo: 1 })).toEqual({
      valid: false,
      errors: [
        '(root): missing required property "title"',
        '(root): missing required property "xAxisType"',
        '(root): unknown property "foo" (check for a typo)',
        '/series_order: "a" appears more than once',
      ],
    });
  });

  it("chrome.logo is accepted on every chart type; the other chrome keys are rejected on timeline and treemap as on cb9f1ca", () => {
    const tl = { chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv" };
    const tm = { chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv" };
    expect(validateSpec({ ...tl, chrome: { logo: false } })).toEqual({ valid: true, errors: [] });
    expect(validateSpec({ ...tm, chrome: { logo: false } })).toEqual({ valid: true, errors: [] });
    expect(validateSpec({ ...LINE, chrome: { logo: true } }).errors).toEqual([]);
    // As on cb9f1ca: a timeline rejects any other chrome key, a treemap accepts only `tooltip`.
    const timelineChrome = { valid: false, errors: ['chrome is not supported on chartType "timeline"'] };
    expect(validateSpec({ ...tl, chrome: { tooltip: false } })).toEqual(timelineChrome);
    expect(validateSpec({ ...tl, chrome: { valuePills: false } })).toEqual(timelineChrome);
    expect(validateSpec({ ...tl, chrome: { tooltip: false, logo: false } })).toEqual(timelineChrome);
    expect(validateSpec({ ...tl, chrome: {} })).toEqual(timelineChrome);
    expect(validateSpec({ ...tm, chrome: { tooltip: false } })).toEqual({ valid: true, errors: [] });
    expect(validateSpec({ ...tm, chrome: { valuePills: false } })).toEqual({
      valid: false, errors: ['chrome.valuePills is not supported on chartType "treemap"'],
    });
    expect(validateSpec({ ...tm, chrome: { valuePills: false, logo: false } })).toEqual({
      valid: false, errors: ['chrome.valuePills is not supported on chartType "treemap"'],
    });
  });

  it("accepts every new table field", () => {
    expect(validateTableSpec(TABLE).errors).toEqual([]);
    const rows = [{ row: "All returns", col: "Total", value: "1", style: "italic", hover: "h", decimals: "2" }] as TidyRow[];
    expect(validateTableData(TABLE, rows).errors).toEqual([]);
  });

  it("rejects an unknown cell style", () => {
    const r = validateTableSpec({ ...TABLE, key: [{ style: "bold", text: "Bold." }] });
    expect(r.valid).toBe(false);
    expect(r.errors.join("\n")).toMatch(/\/key\/0/);
    expect(validateTableSpec({ ...TABLE, chrome: { logo: false, tooltip: true } }).valid).toBe(false);
  });

  it("numeric xAxis x validates on a histogram", () => {
    const spec = { chartType: "histogram", title: "H", xAxisType: "numeric", data: "d.csv", annotations: { xAxis: [{ x: 5 }] } };
    expect(validateSpec(spec).errors).toEqual([]);
    expect(validateSpec({ ...spec, annotations: { xAxis: [{ x: true }] } }).valid).toBe(false);
  });

  it("a numeric xAxis x draws, live and in the export, what the same x as a string draws", () => {
    const rows = [3, 7, 11, 13, 15, 17, 21, 23].map((v) => ({ time: String(v) })) as TidyRow[];
    const spec = (x: string | number): ChartSpec => ({
      chartType: "histogram",
      title: "H",
      xAxisType: "numeric",
      data: "d.csv",
      histogram: { binWidth: 10, domain: [0, 30] },
      annotations: { xAxis: [{ x, label: "Cut at {value}", value_format: { decimals: 0 } }] },
    });
    const live = (x: string | number): string => renderChart(spec(x), rows, { width: 720, height: 400, document }).svg.outerHTML;
    expect(live(5)).toBe(live("5"));
    expect(live(5)).toContain("Cut at 5");
    const png = (x: string | number): string => buildExportSvg(spec(x), rows).outerHTML;
    expect(png(5)).toBe(png("5"));
    expect(png(5)).toContain("Cut at 5");
  });

  it("existing specs unchanged", () => {
    // Recorded on cb9f1ca: every spec file under test/fixtures, and every chart and table spec the
    // golden tests render (captured from that run), each with its validation errors then.
    const baseline = JSON.parse(readFileSync(join(FIXTURES, "databook-spec-surface", "baseline-cb9f1ca.json"), "utf8")) as {
      files: Array<{ file: string; errors: string[] }>;
      goldens: Array<{ kind: "chart" | "table"; spec: unknown; errors: string[] }>;
    };
    // Each recorded file is re-read (a deleted one throws), so a fixture a later task adds is not
    // compared here.
    expect(baseline.files.length).toBe(6);
    for (const { file, errors } of baseline.files) {
      const text = readFileSync(join(FIXTURES, file), "utf8");
      const spec = /\.json$/.test(file) ? JSON.parse(text) : parseYaml(text);
      expect(validateSpec(spec).errors, file).toEqual(errors);
    }
    expect(baseline.goldens.length).toBeGreaterThan(150);
    for (const g of baseline.goldens) {
      const errors = g.kind === "chart" ? validateSpec(g.spec).errors : validateTableSpec(g.spec).errors;
      expect(errors, JSON.stringify(g.spec).slice(0, 200)).toEqual(g.errors);
    }
  });
});

describe("view state", () => {
  it("defaultViewState reads each title selector's, control's and toggle's default", () => {
    const spec: ChartSpec = {
      ...LINE,
      title: "Receipts by {kind}, {years}",
      title_selectors: { kind: { options: [{ id: "x" }, { id: "y" }], default: "y" } },
      controls: [
        ...LINE.controls!,
        { kind: "menu", id: "plain", label: "Plain", options: [{ id: "first", label: "First" }, { id: "second", label: "Second" }] },
        { kind: "range", id: "open", label: "Open" },
      ],
    };
    expect(defaultViewState(spec)).toEqual({
      selections: { kind: "y" },
      controls: { picks: ["A", "B"], years: ["1995", "2025"], units: "real", plain: "first" },
      toggles: { laws: true, recessions: false },
    });
    expect(defaultViewState(BAR)).toEqual({ selections: {}, controls: {}, toggles: {} });
  });

  it("applyViewState returns the spec and rows themselves for a spec with no controls or toggles", () => {
    const rows = [{ time: "A", value: "1" }] as TidyRow[];
    const out = applyViewState(BAR, rows, defaultViewState(BAR));
    expect(out.spec).toBe(BAR);
    expect(out.rows).toBe(rows);
  });
});
