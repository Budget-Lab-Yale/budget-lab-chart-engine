// @vitest-environment jsdom
//
// `small_multiples.pane_formats` and `pane_subtitles`: a pane prints its own units and formats everywhere it
// prints a value, live and in the PNG.
import { afterEach, describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { renderFigure } from "../src/engine/index";
import { rowsToCsv } from "../src/data/csv-browser";
import { CHART_CSS } from "../src/embed/styles";
import { TBL } from "../src/engine/theme";
import { mountChart } from "../src/engine/render-live";
import { noopFieldWarnings } from "../src/spec/noop-fields";
import { validateChartData, validateSpec } from "../src/spec/validate";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { cardHtml, hoverPlotAt, mountHover } from "./helpers/hover-harness";

const FORMATS = {
  Dollars: { value_prefix: "$", thousands_separator: true },
  Percent: { value_suffix: "%" },
};
type Extra = Record<string, unknown>;
const spec = (chartType: string, extra: Extra = {}, sm: Extra = {}): ChartSpec =>
  ({
    chartType, title: "t", xAxisType: "categorical", data: "d.csv",
    columns: { x: "c", value: "v", series: "s", facet: "m" },
    ...extra,
    small_multiples: { mode: "per-pane", columns: 2, pane_formats: FORMATS, ...sm },
  }) as unknown as ChartSpec;
const row = (m: string, c: string, s: string, v: number): TidyRow => ({ m, c, s, v: String(v) }) as unknown as TidyRow;
const ROWS = [["Dollars", 1000], ["Percent", 1]].flatMap(([m, k]) =>
  ["2020", "2021", "2022"].flatMap((c, i) => [row(m as string, c, "A", (3 + i) * (k as number)), row(m as string, c, "B", (2 + i) * (k as number))]));
const ONE = ROWS.filter((r) => (r as unknown as { s: string }).s === "A");

const texts = (el: Element): string[] => [...el.querySelectorAll("text")].map((t) => t.textContent ?? "").filter(Boolean);
/** Each pane's texts, drawn live and in the PNG. */
const both = (s: ChartSpec, rows: TidyRow[]): Array<[string, string[][]]> => [
  ["live", renderFigure(s, rows, { document, width: 340, height: 320 }).panes.map((p) => texts(p.svg!))],
  ["png", [...buildExportSvg(s, rows).querySelectorAll(":scope > svg")].filter((g) => g.querySelector("[data-series], .tbl-y-tick-label, g[aria-label]")).slice(-2).map(texts)],
];
const has = (list: string[], re: RegExp): boolean => list.some((t) => re.test(t));

describe("pane_formats: drawn values", () => {
  for (const type of ["bar", "stacked", "line", "area", "dotplot", "scatter", "dumbbell"]) {
    it(`${type}: each pane's value ticks, live and in the PNG`, () => {
      const s = spec(type, { ...(type === "dumbbell" ? { orientation: "vertical" } : {}), ...(type === "scatter" || type === "dotplot" ? { xAxisType: "numeric" } : {}) });
      for (const [where, [dollars, percent]] of both(s, ROWS) as Array<[string, [string[], string[]]]>) {
        expect(has(dollars, /^\$\d,000$/), `${where} ${dollars.join("|")}`).toBe(true);
        expect(has(percent, /^\d(\.\d)?%$/), `${where} ${percent.join("|")}`).toBe(true);
        expect(has(dollars, /%/), where).toBe(false);
        expect(has(percent, /\$|,000/), where).toBe(false);
      }
    });
  }
  it("a histogram's bin heights", () => {
    const s = { ...spec("histogram"), xAxisType: "numeric", columns: { value: "v", facet: "m" }, small_multiples: { mode: "per-pane", columns: 2, pane_formats: { Dollars: { value_suffix: " firms" } } } } as unknown as ChartSpec;
    for (const [where, [a, b]] of both(s, ROWS) as Array<[string, [string[], string[]]]>) {
      expect(has(a, / firms$/), where).toBe(true);
      expect(has(b, / firms$/), where).toBe(false);
    }
  });
  it("a waterfall's levels, at the pane's decimals", () => {
    const s = spec("waterfall", { columns: { x: "c", value: "v", facet: "m" }, valueLabels: { show: true, decimals: 0 } }, { pane_formats: { ...FORMATS, Percent: { value_suffix: "%", valueLabels: { decimals: 1 } } } });
    for (const [where, [dollars, percent]] of both(s, ONE) as Array<[string, [string[], string[]]]>) {
      expect(dollars, where).toEqual(expect.arrayContaining(["$7,000", "$12,000"]));
      expect(percent, where).toEqual(expect.arrayContaining(["7.0%", "12.0%"]));
    }
  });
  it("the {value} token of callouts and reference lines, unless they have a value_format", () => {
    const s = spec("line", {
      annotations: {
        points: [{ x: "2021", series: "A", label: "at {value}" }],
        yAxis: [{ y: 2.5, label: "line {value}", facet: "Percent" }, { y: 2500, label: "own {value}", facet: "Dollars", value_format: { decimals: 1, suffix: "k" } }],
      },
    });
    for (const [where, [dollars, percent]] of both(s, ROWS) as Array<[string, [string[], string[]]]>) {
      expect(has(dollars, /at \$4,000/), where + dollars.join("|")).toBe(true);
      expect(has(percent, /at 4(\.0)?%/), where + percent.join("|")).toBe(true);
      expect(has(percent, /line 2\.5%/), where).toBe(true);
      expect(has(dollars, /own 2,500\.0k/), where).toBe(true);
    }
  });
  it("a dumbbell's gap labels: the pane's value_format before gap_annotation.format", () => {
    const s = spec("dumbbell", { orientation: "vertical", gap_annotation: { series_a: "A", series_b: "B", format: { decimals: 2, suffix: " pts" } } },
      { pane_formats: { Dollars: { ...FORMATS.Dollars, value_format: { decimals: 0, prefix: "$" } } } });
    for (const [where, [dollars, percent]] of both(s, ROWS) as Array<[string, [string[], string[]]]>) {
      expect(has(dollars, /Δ\$1,000/), where + dollars.join("|")).toBe(true);
      expect(has(percent, /Δ1\.00 pts/), where + percent.join("|")).toBe(true);
    }
  });
  it("axis_decimals; a pane with no entry, and a field a pane leaves out, take the figure's; an empty text clears it", () => {
    const three = [...ONE, ...ONE.filter((r) => (r as unknown as { m: string }).m === "Percent").map((r) => ({ ...r, m: "Plain" }))] as TidyRow[];
    const s = spec("bar", { value_prefix: "~", value_suffix: " u" }, { columns: 3, pane_formats: { Dollars: { value_prefix: "$" }, Percent: { value_prefix: "", value_suffix: "%", axis_decimals: 2 } } });
    const [a, b, c] = renderFigure(s, three, { document, width: 300, height: 320 }).panes.map((p) => texts(p.svg!));
    expect(has(a!, /^\$\d000 u$/)).toBe(true);
    expect(has(b!, /^\d\.\d\d%$/)).toBe(true);
    expect(has(c!, /^~\d u$/)).toBe(true);
  });
  it("axis_units: one pane's ticks, levels and {value} tokens in billions, the other's as they are", () => {
    const raw = (rows: TidyRow[]): TidyRow[] => rows.map((r) => ((r as unknown as { m: string }).m === "Dollars" ? { ...r, v: String(Number((r as unknown as { v: string }).v) * 1e6) } : r) as TidyRow);
    const sm = { pane_formats: { Dollars: { value_prefix: "$", axis_units: "billion", tooltip_units: "billion" }, Percent: { value_suffix: "%" } } };
    const at = { points: [{ x: "2021", series: "A", label: "at {value}" }], yAxis: [{ y: 2.5e9, label: "Goal {value}", facet: "Dollars", legend: true }] };
    const line = spec("line", { annotations: at }, sm);
    for (const [where, [dollars, percent]] of both(line, raw(ROWS)) as Array<[string, [string[], string[]]]>) {
      expect(has(dollars, /^\$\d(\.\d)?$/), where + dollars.join("|")).toBe(true);
      expect(has(dollars, /000/), where).toBe(false);
      expect(has(dollars, /at \$4(\.0)?$/), where).toBe(true);
      expect(has(percent, /^\d(\.\d)?%$/), where + percent.join("|")).toBe(true);
      expect(has(percent, /at 4(\.0)?%/), where).toBe(true);
    }
    expect(renderFigure(line, raw(ROWS), { document, width: 340, height: 320 }).legendItems!.map((l) => l.label)).toContain("Goal $2.5");
    const falls = spec("waterfall", { columns: { x: "c", value: "v", facet: "m" }, valueLabels: { show: true } }, sm);
    for (const [where, [dollars, percent]] of both(falls, raw(ONE)) as Array<[string, [string[], string[]]]>) {
      expect(dollars, where).toEqual(expect.arrayContaining(["$7", "$12"]));
      expect(percent, where).toEqual(expect.arrayContaining(["7%", "12%"]));
    }
  });
  it("axis_units: a pane takes the figure's, or its own in its place", () => {
    const rows = ONE.map((r) => ({ ...r, v: "2000000" })) as TidyRow[];
    const s = spec("bar", { axis_units: "million" }, { pane_formats: { Percent: { axis_units: "thousand" } } });
    const [a, b] = renderFigure(s, rows, { document, width: 340, height: 320 }).panes.map((p) => texts(p.svg!));
    expect(a).toContain("2.0");
    expect(b).toContain("2,000");
  });
  const keyed = (yAxis: Extra[], paneFormats: Extra = FORMATS): [string[], string[]] => {
    const s = spec("line", { annotations: { yAxis: yAxis.map((m) => ({ legend: true, ...m })) } }, { pane_formats: paneFormats });
    const labels = renderFigure(s, ROWS, { document, width: 340, height: 320 }).legendItems!.map((l) => l.label);
    return [labels.filter((l) => l !== "A" && l !== "B"), texts(buildExportSvg(s, ROWS))];
  };
  it("a keyed line's legend row, live and in the PNG: its own pane's format, or each different one in pane order", () => {
    const cases: Array<[Extra[], Extra, string[]]> = [
      [[{ y: 2.5, label: "Goal {value}", facet: "Percent" }, { y: 3000, label: "Cap {value}", facet: "Dollars" }], FORMATS, ["Goal 2.5%", "Cap $3,000"]],
      [[{ y: 3, label: "All {value}" }], FORMATS, ["All $3 / 3.0%"]],
      // One format in both panes prints once, though the panes' ticks have different decimals.
      [[{ y: 3, label: "All {value}" }], { Dollars: { value_prefix: "$" }, Percent: { value_prefix: "$" } }, ["All $3"]],
      // Its own format is one text in every pane.
      [[{ y: 3, label: "All {value}", value_format: { decimals: 1, suffix: " pts" } }], FORMATS, ["All 3.0 pts"]],
      [[{ y: 3, label: "Plain" }], FORMATS, ["Plain"]],
      // Unvalidated: a pane that is not drawn. The first pane's format.
      [[{ y: 3000, label: "Gone {value}", facet: "Nowhere" }], FORMATS, ["Gone $3,000"]],
    ];
    for (const [marks, formats, want] of cases) {
      const [live, png] = keyed(marks, formats);
      expect(live).toEqual(want);
      for (const w of want) expect(png, w).toContain(w);
    }
  });
  it("a keyed line's legend row lights the line in every pane it is drawn in", () => {
    const s = spec("line", { annotations: { yAxis: [{ y: 3, label: "All {value}", legend: true }, { y: 2.5, label: "Goal {value}", facet: "Percent", legend: true }] } });
    const { container, svgs } = mountHover(s, ROWS, true);
    const keys = [...container.querySelectorAll<HTMLElement>(".tbl-legend-item[data-annotation]")].map((e) => e.dataset.annotation ?? "");
    expect(keys).toHaveLength(2);
    const drawn = svgs.map((v) => [...v.querySelectorAll("[data-annotation]")].map((g) => g.getAttribute("data-annotation")));
    expect(drawn[0]).toEqual([keys[0]]);
    expect(drawn[1]!.sort()).toEqual([...keys].sort());
    container.remove();
  });
  // Hovering the row lights every line it names and dims the others: `lit[pane]` is each line's state, by height.
  const hoverRow = (yAxis: Extra[], label: string, paneFormats: Extra): { rows: string[]; lit: boolean[][] } => {
    const s = spec("line", { annotations: { yAxis: yAxis.map((m) => ({ legend: true, ...m })) } }, { pane_formats: paneFormats });
    const { container, svgs } = mountHover(s, ROWS, true);
    const items = [...container.querySelectorAll<HTMLElement>(".tbl-legend-item[data-annotation]")];
    const item = items.find((e) => e.textContent!.trim() === label);
    expect(item, items.map((e) => e.textContent).join("|")).toBeDefined();
    for (const e of ["pointerenter", "mouseenter", "pointerover", "mouseover"]) item!.dispatchEvent(new MouseEvent(e, { bubbles: true }));
    const lit = svgs.map((v) => [...v.querySelectorAll("[data-annotation]")].map((g) => !g.classList.contains("tbl-dimmed")));
    expect(svgs[0]!.querySelectorAll(".tbl-dimmed").length).toBeGreaterThan(0);
    container.remove();
    return { rows: items.map((e) => e.textContent!.trim()), lit };
  };
  it("a line's own value_format prints once, as the first pane does, and its row lights both lines", () => {
    const marks = [{ y: 2500, label: "Target {value}", value_format: { decimals: 0 } }];
    for (const [first, want] of [[false, "Target 2500"], [true, "Target 2,500"]] as Array<[boolean, string]>) {
      const formats = { Dollars: { thousands_separator: first }, Percent: { thousands_separator: !first } };
      expect(keyed(marks, formats)[0]).toEqual([want]);
      expect(keyed(marks, formats)[1]).toContain(want);
      expect(hoverRow(marks, want, formats)).toEqual({ rows: [want], lit: [[true], [true]] });
    }
  });
  it("lines whose labels print alike share one row, and it lights them all", () => {
    const dollars = { Dollars: { value_prefix: "$" }, Percent: { value_prefix: "$", axis_decimals: 0 } };
    const marks = [{ y: 2.001, label: "Target {value}" }, { y: 2.004, label: "Target {value}" }, { y: 3, label: "Other {value}" }];
    const label = keyed(marks, dollars)[0].find((l) => l.startsWith("Target"))!;
    expect(hoverRow(marks, label, dollars)).toEqual({ rows: [label, expect.stringMatching(/^Other/)], lit: [[true, true, false], [true, true, false]] });
    // A line of one pane, and one on every pane, that print the same text.
    const one = { Dollars: { value_prefix: "$" }, Percent: { value_prefix: "$" } };
    const mixed = [{ y: 3, label: "Cap {value}" }, { y: 3, label: "Cap $3", facet: "Percent" }];
    expect(hoverRow(mixed, "Cap $3", one)).toEqual({ rows: ["Cap $3"], lit: [[true], [true, true]] });
  });
  it("affixes of several lines in one pane: both plots keep one height", () => {
    const s = spec("bar", {}, { pane_formats: { Dollars: { value_suffix: "\nbillion\ndollars" }, Percent: { value_suffix: "%" } } });
    const tops = renderFigure(s, ONE, { document, width: 340, height: 320 }).panes.map((p) => Math.min(...[...p.svg!.querySelectorAll('g[aria-label="rule"] line, g[aria-label="tick"] line, g[aria-label*="grid"] line')].map((l) => Number(l.getAttribute("y1") ?? Infinity))));
    expect(Number.isFinite(tops[0]!)).toBe(true);
    expect(tops[1]).toBe(tops[0]);
  });
  it("shared mode, unvalidated, ignores it", () => {
    const s = spec("bar", {}, { mode: "shared" });
    for (const p of renderFigure(s, ONE, { document, gridWidth: 700, gridGap: 20, height: 320 }).panes) expect(texts(p.svg!).join("|")).not.toMatch(/[$%]/);
  });
});

describe("pane_formats: hovered values", () => {
  afterEach(() => { document.body.innerHTML = ""; });
  for (const [type, extra, rows] of [["bar", {}, ONE], ["line", {}, ROWS], ["stacked", {}, ROWS], ["line", { xAxisType: "numeric" }, ROWS]] as Array<[string, Extra, TidyRow[]]>) {
    it(`${type} ${extra.xAxisType ?? "categorical"}: the coordinated cursor's values`, () => {
      const { svgs } = mountHover(spec(type, extra, { pane_formats: { Dollars: { ...FORMATS.Dollars, tooltip_decimals: 0 }, Percent: { value_suffix: "%", tooltip_decimals: 3 } } }), rows, true);
      const before = svgs.map((s) => texts(s).length);
      hoverPlotAt(svgs[0]!, 0.5);
      const [a, b] = svgs.map(texts);
      expect(a!.length).toBeGreaterThan(before[0]!);
      expect(b!.length).toBeGreaterThan(before[1]!);
      expect(a!.join("|")).toMatch(/\$4,000(?!\.)/);
      expect(b!.join("|")).toMatch(/4\.000%/);
    });
  }
  it("a waterfall's pill and a dumbbell's cursor or card", () => {
    for (const [type, extra, rows] of [["waterfall", { columns: { x: "c", value: "v", facet: "m" } }, ONE], ["dumbbell", { orientation: "vertical" }, ROWS]] as Array<[string, Extra, TidyRow[]]>) {
      const { svgs, container } = mountHover(spec(type, extra), rows, true);
      hoverPlotAt(svgs[0]!, 0.5);
      expect(document.body.textContent, type).toMatch(/\$4,000/);
      expect(texts(svgs[1]!).join("|"), type).toMatch(/4(\.00)?%/);
      container.remove();
    }
  });
  it("the value pills a highlighted legend row brings up", () => {
    const { container, svgs } = mountHover(spec("stacked"), ROWS, true);
    const item = container.querySelector<HTMLElement>(".tbl-legend-item")!;
    for (const e of ["pointerenter", "mouseenter", "pointerover", "mouseover"]) item.dispatchEvent(new MouseEvent(e, { bubbles: true }));
    expect(texts(svgs[0]!).join("|")).toMatch(/\$4,000\.00/);
    expect(texts(svgs[1]!).join("|")).toMatch(/4\.00%/);
  });
  it("axis_units leaves the hover values to tooltip_units", () => {
    const rows = ONE.map((r) => ({ ...r, v: String(Number((r as unknown as { v: string }).v) * 1e6) })) as TidyRow[];
    const { svgs } = mountHover(spec("bar", {}, { pane_formats: { Dollars: { value_prefix: "$", axis_units: "billion", tooltip_units: "billion" }, Percent: {} } }), rows, true);
    hoverPlotAt(svgs[0]!, 0.5);
    expect(texts(svgs[0]!).join("|")).toMatch(/\$4\.0 billion/);
  });
  it("the Data button's rows are the data as given: no pane's format or unit is in them", async () => {
    const { container } = mountHover(spec("bar", {}, { pane_formats: { Dollars: { value_prefix: "$", axis_units: "thousand" }, Percent: { value_suffix: "%" } } }), ONE, true);
    // The chart card has no table view: what it offers of the data is this download.
    expect(container.querySelector("table")).toBeNull();
    const blobs: Blob[] = [];
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = ((b: Blob) => { blobs.push(b); return "blob:x"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    try {
      container.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    }
    expect(await blobs[0]!.text()).toBe(rowsToCsv(ONE));
  });
  it("at 430px, one pane to a row, each pane keeps its format", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: spec("bar"), rows: ONE, width: 430 });
    expect(host.querySelector<HTMLElement>(".figure-grid")!.style.getPropertyValue("--figure-cols")).toBe("1");
    const [a, b] = [...host.querySelectorAll<SVGSVGElement>(".figure-pane > svg")].map(texts);
    expect(has(a!, /^\$\d,000$/)).toBe(true);
    expect(has(b!, /^\d%$/)).toBe(true);
  });
  for (const type of ["line", "bar"]) {
    it(`${type}: the hover card`, () => {
      const s = spec(type, {}, { coordinated_cursor: false, pane_formats: { Dollars: { ...FORMATS.Dollars, tooltip_units: "thousand" }, Percent: { value_suffix: "%", tooltip_decimals: 3 } } });
      const { svgs } = mountHover(s, ONE, true);
      hoverPlotAt(svgs[0]!, 0.5);
      expect(cardHtml()).toContain("$4.0 thousand");
      hoverPlotAt(svgs[1]!, 0.5);
      expect(cardHtml()).toContain("4.000%");
    });
  }
});

describe("the panes' left margins", () => {
  const wide = spec("bar", {}, { pane_formats: { Dollars: { ...FORMATS.Dollars, value_suffix: " billion" }, Percent: { value_suffix: "%" } } });
  const margins = (s: ChartSpec): number[] => renderFigure(s, ONE, { document, width: 340, height: 320 }).panes.map((p) => Number(p.svg!.dataset.marginLeft));
  it("one for the figure, as wide as the widest ticks need", () => {
    const [a, b] = margins(wide);
    expect(a).toBeGreaterThan(44);
    expect(b).toBe(a);
    expect(margins(spec("bar"))).toEqual([44, 44]);
  });
});

describe("pane_formats and pane_subtitles: validation", () => {
  const errors = (s: ChartSpec, rows = ROWS): string[] => { const v = validateSpec(s); return v.valid ? validateChartData(s, rows).errors : v.errors; };
  it("accepts every field, and no other key", () => {
    expect(errors(spec("bar", {}, { pane_subtitles: { Dollars: "2025 dollars" }, pane_formats: { Dollars: { value_prefix: "$", value_suffix: "", value_format: { decimals: 1 }, thousands_separator: true, axis_units: "billion", axis_decimals: 1, valueLabels: { decimals: 1 }, tooltip_decimals: 1, tooltip_units: "auto" } } }))).toEqual([]);
    for (const bad of [{ axis_units: "billions" }, { data_units: "billion" }, { valueLabels: { show: true } }, { decimals: 1 }]) expect(errors(spec("bar", {}, { pane_formats: { Dollars: bad } })).length).toBeGreaterThan(0);
  });
  it("needs a value axis for each pane", () => {
    const words = [
      "small_multiples.pane_formats needs small_multiples.mode: per-pane. With mode: shared the panes share one value axis, so they print its numbers one way. Set mode: per-pane, or remove pane_formats",
    ];
    expect(errors(spec("bar", {}, { mode: "shared" }))).toEqual(words);
    expect(errors(spec("bar", {}, { mode: undefined }))).toEqual(words);
    expect(errors(spec("bar", { orientation: "horizontal", columns: { x: "c", value: "v", facet: "m" } }, { mode: "shared", pane_subtitles: { Dollars: "x" } }), ONE)).toEqual([
      "small_multiples.pane_formats is not supported on horizontal panes: they share one value axis, so they print its numbers one way — remove it",
      "small_multiples.pane_subtitles is not supported on horizontal panes — remove it",
    ]);
  });
  it("a key that is no pane, or a pane that is not drawn", () => {
    expect(errors(spec("bar", {}, { pane_formats: { Dolars: {} } }))).toEqual(['small_multiples.pane_formats names pane "Dolars" not found in facet column "m" (data values: ["Dollars","Percent"])']);
    expect(errors(spec("bar", {}, { pane_order: ["Percent"] }))).toEqual(['small_multiples.pane_formats names pane "Dollars", which small_multiples.pane_order excludes — that pane is never rendered, so nothing would print in its formats (rendered panes: ["Percent"])']);
    expect(errors(spec("bar", {}, { pane_subtitles: { Dolars: "x" } }))).toEqual(['small_multiples.pane_subtitles names panes ["Dolars"] not found in facet column "m" (data values: ["Dollars","Percent"])']);
  });
  it("significant digits and a pane's decimals", () => {
    expect(errors(spec("bar", { tooltip_significant_digits: 3 }, { pane_formats: { Percent: { tooltip_decimals: 1 } } }))).toEqual(['tooltip_significant_digits and small_multiples.pane_formats["Percent"].tooltip_decimals cannot both be set: give one or the other']);
  });
  it("warns of a pane's format that prints nothing on the chart", () => {
    const f = { Percent: { value_format: { decimals: 1 }, valueLabels: { decimals: 1 } } };
    expect(noopFieldWarnings(spec("bar", {}, { pane_formats: f }), ROWS)).toEqual([
      'small_multiples.pane_formats["Percent"].valueLabels draws nothing on chartType "bar"',
      'small_multiples.pane_formats["Percent"].value_format draws nothing on chartType "bar"',
    ]);
    expect(noopFieldWarnings(spec("stacked", {}, { pane_formats: { Percent: { valueLabels: { decimals: 1 } } } }), ROWS)).toEqual(['small_multiples.pane_formats["Percent"].valueLabels draws nothing on chartType "stacked"']);
    expect(noopFieldWarnings(spec("waterfall", {}, { pane_formats: { Percent: { valueLabels: { decimals: 1 } } } }), ONE)).toEqual([]);
    expect(noopFieldWarnings(spec("dumbbell", { orientation: "vertical", gap_annotation: true }, { pane_formats: { Percent: { value_format: { decimals: 1 } } } }), ROWS)).toEqual([]);
  });
});

describe("pane_subtitles", () => {
  const SUB = "Economic value in 2025 dollars, before any behavioral response of the parents or of the providers, by income group";
  const s = (sm: Extra): ChartSpec => spec("bar", {}, sm);
  const paneYs = (root: Element): number[] => [...root.querySelectorAll(":scope > svg")].slice(-2).map((p) => Number(p.getAttribute("y")));
  it("PNG: under its own title, wrapped to the pane, every pane of the row a band lower", () => {
    const [plain, one, long] = [{}, { Dollars: "2025 dollars" }, { Dollars: SUB }].map((pane_subtitles) => buildExportSvg(s({ pane_subtitles }), ONE));
    expect(paneYs(one!)).toEqual(paneYs(plain!).map((y) => y + 18));
    const at = (root: Element, t: string): Element => [...root.querySelectorAll(":scope > text")].find((e) => e.textContent === t)!;
    expect(Number(at(one!, "2025 dollars").getAttribute("y")) - Number(at(one!, "Dollars").getAttribute("y"))).toBe(18);
    const lines = [...long!.querySelectorAll(":scope > text")].filter((e) => SUB.includes(e.textContent!) && e.textContent!.length > 8);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map((e) => e.textContent).join(" ")).toBe(SUB);
    expect(paneYs(long!)).toEqual(paneYs(plain!).map((y) => y + 18 + 16 * (lines.length - 1)));
  });
  it("PNG: beside a longer title, a blank title takes its height, and the line starts under it, as live", () => {
    const titles = { Dollars: SUB, Percent: "" };
    const root = buildExportSvg(s({ pane_titles: titles, pane_subtitles: { Dollars: "2025 dollars", Percent: "of income" } }), ONE);
    const at = (t: string): number => Number([...root.querySelectorAll(":scope > text")].find((e) => e.textContent === t)!.getAttribute("y"));
    expect(at("of income")).toBe(at("2025 dollars"));
    const alone = buildExportSvg(s({ pane_titles: titles, pane_subtitles: { Percent: "of income" } }), ONE);
    expect(paneYs(alone)).toEqual(paneYs(root));
    const row = buildExportSvg(s({ pane_titles: { Dollars: "", Percent: " " }, pane_subtitles: { Percent: "of income" } }), ONE);
    expect(paneYs(row)).toEqual(paneYs(buildExportSvg(s({}), ONE)));
  });
  it("set lighter than the title, in the PNG as on the page", () => {
    const line = [...buildExportSvg(s({ pane_subtitles: { Dollars: "2025 dollars" } }), ONE).querySelectorAll(":scope > text")].find((e) => e.textContent === "2025 dollars")!;
    const css = CHART_CSS.match(/\.figure-pane-subtitle \{[^}]*\}/)![0];
    expect(css).toContain("font-size: 10.5px");
    expect(css).toContain("font-weight: var(--tw-body)");
    expect(css).toContain("color: var(--tbl-text-muted)");
    expect([line.getAttribute("font-size"), line.getAttribute("font-weight"), line.getAttribute("fill")]).toEqual(["10.5", "500", TBL.color.muted]);
  });
  it("live: in the pane that has one, under the title; blank text draws nothing", () => {
    mountHover(s({ pane_subtitles: { Dollars: "2025 dollars", Percent: " " } }), ONE, true);
    const panes = [...document.querySelectorAll(".figure-pane")];
    expect(panes.map((p) => p.querySelector(".figure-pane-subtitle")?.textContent ?? null)).toEqual(["2025 dollars", null]);
    expect(panes[0]!.children[1]!.className).toBe("figure-pane-subtitle");
    document.body.innerHTML = "";
  });
});
