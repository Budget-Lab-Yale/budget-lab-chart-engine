// @vitest-environment jsdom
//
// Fields a chart type accepts and draws nothing for (spec/noop-fields.ts). The sentence is shared,
// letter for letter, with the print port, which prints the same one. A warning must never be false,
// so every one is checked here against the live card (wide and narrow) and the PNG export: with the
// field and without it they must be the same.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { NOOP_FIELDS, noopFieldWarnings, noopSentence } from "../src/spec/noop-fields";
import { validateChart } from "../src/spec/validate";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

HTMLCanvasElement.prototype.getContext = (() => null) as never;

type Obj = Record<string, any>;
interface Base { spec: Obj; rows: Array<Record<string, string>> }

const CATS = ["Alpha", "Beta", "Gamma", "Delta"];
const NUMS = ["1", "2", "3", "4", "5"];
const YEARS = ["2019", "2020", "2021", "2022", "2023"];

function base(chartType: string, xAxisType: string, xs: string[], series: string[] | null, more: Obj = {}, cols: Obj = {}): Base {
  return {
    spec: {
      title: "T", data: "d.csv", chartType, xAxisType, ...more,
      columns: { x: "x", value: "v", ...(series ? { series: "s" } : {}), ...cols },
    },
    rows: xs.flatMap((x, i) => (series ?? [""]).map((s, j) => ({
      x, v: String((i + 2) * (j + 1) + (i % 2)), s, lo: String(i - 30), hi: String(i + 60), flag: i >= xs.length - 2 ? "1" : "",
      sh: i % 2 ? "p" : "q", k: i === xs.length - 1 ? "total" : "delta", e0: String(i), e1: String(i + 1), sec: i < 2 ? "S1" : "S2",
    }))),
  };
}
const AB = ["A", "B"];
/** Two panes of the same rows, or (`bySeries`) one pane per series. */
function panes(b: Base, bySeries = false): Base {
  return {
    spec: { ...b.spec, columns: { ...b.spec.columns, facet: bySeries ? "s" : "pane" }, small_multiples: { mode: "shared" } },
    rows: bySeries ? b.rows : [...b.rows.map((r) => ({ ...r, pane: "P1" })), ...b.rows.map((r) => ({ ...r, pane: "P2", v: String(+r.v! + 1) }))],
  };
}
const H = { orientation: "horizontal" };
const SINGLES: Record<string, Base> = {
  line: base("line", "temporal", YEARS, AB),
  "line, one series": base("line", "temporal", YEARS, null),
  "line, categorical": base("line", "categorical", CATS, AB),
  "line, numeric": base("line", "numeric", NUMS, AB),
  area: base("area", "temporal", YEARS, AB),
  "area, categorical": base("area", "categorical", CATS, AB),
  bar: base("bar", "categorical", CATS, null),
  "bar, series": base("bar", "categorical", CATS, AB),
  "bar, horizontal": base("bar", "categorical", CATS, null, H),
  "bar, horizontal series": base("bar", "categorical", CATS, AB, H),
  "bar, sections": base("bar", "categorical", CATS, null, H, { section: "sec" }),
  stacked: base("stacked", "categorical", CATS, AB),
  "stacked, one series": base("stacked", "categorical", CATS, null),
  "stacked, horizontal": base("stacked", "categorical", CATS, AB, H),
  "stacked, sections": base("stacked", "categorical", CATS, AB, H, { section: "sec" }),
  scatter: base("scatter", "numeric", NUMS, AB),
  "scatter, shape": base("scatter", "numeric", NUMS, AB, {}, { shape: "sh" }),
  dotplot: base("dotplot", "categorical", CATS, AB),
  "dotplot, shape": base("dotplot", "categorical", CATS, AB, {}, { shape: "sh" }),
  waterfall: base("waterfall", "categorical", CATS, null),
  histogram: base("histogram", "numeric", [...NUMS, "1.2", "1.9", "4.4"], null),
  "histogram, series": base("histogram", "numeric", [...NUMS, "1.2", "1.9", "4.4"], AB),
  "histogram, binned": base("histogram", "numeric", NUMS, AB, {}, { x: undefined, x0: "e0", x1: "e1" }),
  dumbbell: base("dumbbell", "categorical", CATS, AB),
  "dumbbell, vertical": base("dumbbell", "categorical", CATS, AB, { orientation: "vertical" }),
  "dumbbell, sections": base("dumbbell", "categorical", CATS, AB, {}, { section: "sec" }),
  "dumbbell, gaps": base("dumbbell", "categorical", CATS, AB, { gap_annotation: true }),
};
const BASES: Record<string, Base> = {
  ...SINGLES,
  ...Object.fromEntries(
    ["line", "area", "bar", "bar, series", "bar, horizontal", "bar, horizontal series", "stacked", "stacked, horizontal", "scatter",
      "scatter, shape", "dotplot", "waterfall", "histogram", "histogram, series", "dumbbell, vertical"].map((k) => [`${k}, panes`, panes(SINGLES[k]!)]),
  ),
  "bar, a pane per series": panes(SINGLES["bar, series"]!, true),
  "bar, horizontal, a pane per series": panes(SINGLES["bar, horizontal series"]!, true),
  "stacked, horizontal, a pane per series": panes(SINGLES["stacked, horizontal"]!, true),
  "stacked, horizontal, one pane of its series": (() => {
    const b = panes(SINGLES["stacked, horizontal"]!, true);
    return { ...b, spec: { ...b.spec, small_multiples: { mode: "shared", pane_order: ["A"] } } };
  })(),
  "histogram, a pane per series": panes(SINGLES["histogram, series"]!, true),
};

/** A key of `list` that the base's data has, for the maps keyed by series or category. */
const series = (s: Obj): string => (s.columns.series ? "A" : "");
const set = (field: string, value: (s: Obj) => unknown) => (s: Obj): Obj => {
  const [head, sub] = field.split(".") as [string, string?];
  return { ...s, [head]: sub ? { ...s[head], [sub]: value(s) } : value(s) };
};
const span = (s: Obj): [string, string] =>
  s.xAxisType === "categorical" ? ["Beta", "Gamma"] : s.xAxisType === "numeric" ? ["2", "3"] : ["2020", "2021"];
const VALUES: Record<string, Array<(s: Obj) => unknown>> = {
  waterfall: [() => ({ colors: { increase: "red", total: "navy" }, connectors: false })],
  histogram: [() => ({ bins: 3 }), () => ({ normalize: "density" }), () => ({ bin_label: { unit: "%" } })],
  barStack: [() => ({ normalize: true }), () => ({ netDisplay: "dot", segmentGap: 8 }), () => ({ mono: { base: "blue" } }), () => ({ total: { bold: false } })],
  "barStack.netLabelColor": [() => "white"],
  valueLabels: [() => ({ show: true }), () => ({ show: true, decimals: 3 })],
  "valueLabels.signed": [() => true],
  connector: [() => ({ color: "red", width: 6, style: "dotted" })],
  dot_radius: [() => 11],
  gap_annotation: [() => true],
  series_marker: [(s) => ({ [series(s)]: "hollow" })],
  value_format: [() => ({ prefix: "$", decimals: 3 })],
  value_axis_title: [() => "VALUE AXIS"],
  category_colors: [(s) => ({ [s.xAxisType === "categorical" ? "Alpha" : "1"]: "red" })],
  bar_color: [() => "red"],
  "columns.kind": [() => "k"],
  "columns.x0": [() => "e0"],
  "columns.x1": [() => "e1"],
  "columns.shape": [() => "sh"],
  shape_order: [() => ["q"]],
  shape_labels: [() => ({ p: "PPP" })],
  shape_legend_title: [() => "SHAPES"],
  color_legend_title: [() => "COLOURS"],
  orientation: [() => "horizontal"],
  projected_field: [() => "flag"],
  projected_style: [() => ({ dashed: false, fillOpacity: 0.05 })],
  confidence_bands: [(s) => [{ series: series(s), lower: "lo", upper: "hi" }]],
  points: [() => true],
  series_styles: [(s) => ({ [series(s)]: { dashed: true } })],
  section_order: [() => ["S1"]],
  section_labels: [() => ({ S1: "First" })],
  x_order: [(s) => (s.xAxisType === "categorical" ? ["Gamma", "Alpha"] : ["3", "1"])],
  category_order: [(s) => (s.xAxisType === "categorical" ? ["Gamma", "Alpha"] : ["3", "1"])],
  "annotations.points": [
    (s) => [{ x: span(s)[0], y: 5, label: "CALLOUT" }],
    (s) => [{ x: span(s)[0], y: 5, label: "CALLOUT", dx: 20, dy: 30, connector: true, color: "red" }],
  ],
  "annotations.bands": [
    (s) => [{ start: span(s)[0], end: span(s)[1], label: "BAND" }],
    (s) => [{ start: span(s)[0], end: span(s)[1], label: "BAND", color: "red", legend: true }],
  ],
  "xAxisPolicy.bands": [(s) => [{ start: span(s)[0], end: span(s)[1], label: "BAND" }]],
};

const asSpec = (s: Obj): ChartSpec => s as unknown as ChartSpec;
const asRows = (r: Array<Record<string, string>>): TidyRow[] => r as unknown as TidyRow[];
const live = (spec: Obj, rows: Base["rows"], width: number): string => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  mountChart(el, { spec: asSpec(spec), rows: asRows(rows), width });
  return el.innerHTML.replace(/uid-?\d+|plot-[0-9a-f]+/g, "id");
};
const png = (spec: Obj, rows: Base["rows"]): string => buildExportSvg(asSpec(spec), asRows(rows)).outerHTML;
const warningsOf = (b: Base): string[] => noopFieldWarnings(asSpec(b.spec), asRows(b.rows));

const named = new Set<string>();
describe("a warning is true: the field changes neither the live card nor the PNG export", () => {
  it("the bases are valid and warn nothing", () => {
    for (const [name, b] of Object.entries(BASES)) {
      expect([name, validateChart(b.spec, asRows(b.rows)).errors]).toEqual([name, []]);
      expect([name, warningsOf(b)]).toEqual([name, []]);
    }
  });

  it("every field of the table has a value to try", () => {
    expect([...new Set(NOOP_FIELDS.map((f) => f.field))].filter((f) => !VALUES[f])).toEqual([]);
  });

  /** Where `spec` draws differently from `plain`: "" when it draws the same. */
  const differs = (spec: Obj, b: Base, plain: { wide: string; narrow: string; png: string }): string =>
    live(spec, b.rows, 720) !== plain.wide ? "wide card" : live(spec, b.rows, 340) !== plain.narrow ? "narrow card" : png(spec, b.rows) !== plain.png ? "PNG" : "";

  for (const [name, b] of Object.entries(BASES)) {
    it(name, () => {
      const plain = { wide: live(b.spec, b.rows, 720), narrow: live(b.spec, b.rows, 340), png: png(b.spec, b.rows) };
      // Round i sets every warned field to its i-th value, on one spec: one render to compare, and
      // the fields one by one only to name the one that drew.
      for (let round = 0; round < Math.max(...Object.values(VALUES).map((v) => v.length)); round++) {
        let all = b.spec;
        const alone: Array<[string, Obj]> = [];
        for (const [field, values] of Object.entries(VALUES)) {
          if (!values[round]) continue;
          const spec = set(field, values[round]!)(b.spec);
          if (!validateChart(spec, asRows(b.rows)).valid) continue;
          const warnings = noopFieldWarnings(asSpec(spec), asRows(b.rows));
          // Nothing but the field set is reported (or the block of the sub-field set).
          expect(warnings.filter((w) => !w.startsWith(`${field} `) && !w.startsWith(`${field.split(".")[0]} `))).toEqual([]);
          if (!warnings.length) continue;
          warnings.forEach((w) => named.add(w));
          alone.push([warnings.join("; "), spec]);
          all = set(field, values[round]!)(all);
        }
        if (!alone.length) continue;
        expect(validateChart(all, asRows(b.rows)).errors).toEqual([]);
        if (differs(all, b, plain)) expect(alone.map(([w, spec]) => [w, differs(spec, b, plain)]).filter(([, d]) => d)).toEqual("the fields together draw");
      }
    });
  }

  it("every sentence of the table was printed for some chart above", () => {
    expect(NOOP_FIELDS.map(noopSentence).filter((s) => !named.has(s))).toEqual([]);
  });
});

it("CONFIG-SPEC lists the table's pairs, no more and no fewer", () => {
  const doc = readFileSync("CONFIG-SPEC.md", "utf8");
  const section = doc.slice(doc.indexOf("### Fields a chart type does not draw"), doc.indexOf("### Customisation\n"));
  const names = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
  const listed = section.split("\n").filter((l) => l.startsWith("| `")).flatMap((l) => {
    const [fields, types, condition] = l.split("|").slice(1, 4).map((c) => c.trim()) as [string, string, string];
    return names(fields).flatMap((field) => names(types).map((chartType) => noopSentence({ field, chartType, condition } as never)));
  });
  expect(listed.sort()).toEqual(NOOP_FIELDS.map(noopSentence).sort());
});

describe("the sentence", () => {
  const warn = (name: string, extra: Obj): string[] => {
    const b = BASES[name]!;
    const spec = { ...b.spec, ...extra, columns: { ...b.spec.columns, ...extra.columns } };
    expect(validateChart(spec, asRows(b.rows)).errors).toEqual([]);
    return noopFieldWarnings(asSpec(spec), asRows(b.rows));
  };
  it.each<[string, Obj, string]>([
    ["area", { confidence_bands: [{ series: "A", lower: "lo", upper: "hi" }] }, 'confidence_bands draws nothing on chartType "area"'],
    ["bar", { barStack: { normalize: true } }, 'barStack draws nothing on chartType "bar"'],
    ["bar", { valueLabels: { show: true } }, 'valueLabels draws nothing on chartType "bar"'],
    ["scatter", { columns: { shape: undefined }, orientation: "horizontal" }, 'orientation draws nothing on chartType "scatter"'],
    ["line", { columns: { kind: "k" } }, 'columns.kind draws nothing on chartType "line"'],
    ["bar, series", { bar_color: "red" }, 'bar_color draws nothing on chartType "bar" with two or more series'],
    ["histogram, series", { bar_color: "red" }, 'bar_color draws nothing on chartType "histogram" with two or more series'],
    ["bar, series, panes", { category_colors: { Alpha: "red" } }, 'category_colors draws nothing on chartType "bar" with two or more series'],
    ["bar, horizontal", { annotations: { bands: [{ start: "Beta", end: "Gamma" }] } }, 'annotations.bands draws nothing on chartType "bar" when horizontal'],
    ["dumbbell", { value_format: { prefix: "$" } }, 'value_format draws nothing on chartType "dumbbell" without gap_annotation'],
    ["area", { projected_style: { fillOpacity: 0.1 } }, 'projected_style draws nothing on chartType "area" without projected_field'],
    ["scatter", { shape_legend_title: "S" }, 'shape_legend_title draws nothing on chartType "scatter" without columns.shape'],
    ["stacked", { section_labels: { a: "A" } }, 'section_labels draws nothing on chartType "stacked" without columns.section'],
    ["line", { x_order: ["2020"] }, 'x_order draws nothing on chartType "line" without a categorical x-axis'],
  ])("%s with %j", (name, extra, sentence) => {
    expect(warn(name, extra)).toEqual([sentence]);
  });

  it("two fields warn once each, in the table's order", () => {
    expect(warn("line", { dot_radius: 4, waterfall: { connectors: true } })).toEqual([
      'waterfall draws nothing on chartType "line"',
      'dot_radius draws nothing on chartType "line"',
    ]);
  });

  it("a value that asks for nothing does not warn", () => {
    expect(warn("line", {
      waterfall: {}, histogram: {}, barStack: {}, valueLabels: {}, connector: {}, gap_annotation: false, bar_color: undefined,
      shape_order: [], category_colors: {}, series_marker: {}, orientation: "vertical", points: false,
    })).toEqual([]);
    expect(warn("bar", { points: false, confidence_bands: [], series_styles: { "": { dashed: false } } })).toEqual([]);
  });
});

describe("no warning where the field may draw", () => {
  const grouped = SINGLES["bar, series"]!;
  const quiet = (b: Base, extra: Obj): void => {
    const spec = { ...b.spec, ...extra };
    expect(validateChart(spec, asRows(b.rows)).errors).toEqual([]);
    expect(noopFieldWarnings(asSpec(spec), asRows(b.rows))).toEqual([]);
  };
  it("series_order leaves a grouped bar with one series", () => {
    quiet(grouped, { bar_color: "red", series_order: ["A"] });
  });
  it("a series picker, or a filtering selector, can leave one series", () => {
    quiet(grouped, { bar_color: "red", controls: [{ kind: "series", id: "pick", label: "Series", default: ["A"] }] });
    quiet(grouped, { bar_color: "red", title: "T {s}", title_selectors: { s: { column: "s", options: [{ id: "A" }, { id: "B" }] } } });
  });
  it("one of the panes holds one series", () => {
    const b = BASES["bar, series, panes"]!;
    const rows = b.rows.filter((r) => r.pane !== "P2" || r.s === "A");
    quiet({ spec: b.spec, rows }, { bar_color: "red" });
    expect(png({ ...b.spec, bar_color: "red" }, rows)).not.toBe(png(b.spec, rows));
  });
  it("a band keyed in the legend draws its row there", () => {
    quiet(SINGLES["bar, horizontal"]!, { annotations: { bands: [{ start: "Beta", end: "Gamma", label: "B", legend: true }] } });
  });
  it("scatter and dotplot bands widen the value axis", () => {
    for (const name of ["scatter", "dotplot"]) {
      const b = SINGLES[name]!;
      const extra = { confidence_bands: [{ series: "A", lower: "lo", upper: "hi" }] };
      quiet(b, extra);
      expect(png({ ...b.spec, ...extra }, b.rows)).not.toBe(png(b.spec, b.rows));
    }
  });
  it("timelines, treemaps and state maps refuse what they do not draw", () => {
    const types = new Set(NOOP_FIELDS.map((f) => f.chartType as string));
    for (const t of ["timeline", "treemap", "statemap"]) expect(types.has(t)).toBe(false);
  });
});
