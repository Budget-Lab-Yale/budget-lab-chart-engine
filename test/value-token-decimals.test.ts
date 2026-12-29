// @vitest-environment jsdom
//
// The decimals of an annotation's `{value}` with no `value_format`: the value labels' where the chart prints them,
// else those the value needs, at most two and at least the ticks'. On the page, in the PNG and in a legend row.
import { afterEach, describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import { tokenDecimals } from "../src/engine/value-decimals";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { hoverPlotAt, mountHover } from "./helpers/hover-harness";

type Extra = Record<string, unknown>;
const rowsOf = (vals: number[], s = "A"): TidyRow[] => vals.map((v, i) => ({ c: "abc"[i], s, v: String(v) }) as unknown as TidyRow);
const spec = (chartType: string, points: Extra[], extra: Extra = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, annotations: { points }, ...extra }) as unknown as ChartSpec;
const texts = (el: Element): string[] => [...el.querySelectorAll("text")].map((t) => t.textContent ?? "").filter(Boolean);
const page = (s: ChartSpec, rows: TidyRow[], more: Extra = {}): HTMLElement => {
  const host = document.body.appendChild(document.createElement("div"));
  mountChart(host, { spec: s, rows, width: 600, height: 320, ...more });
  return host;
};
const legendOf = (s: ChartSpec, rows: TidyRow[]): string[] => [...page(s, rows).querySelectorAll(".tbl-legend-item")].map((e) => e.textContent ?? "");
/** The texts that start with "C ", on the page and in the PNG, which must agree. */
const callouts = (s: ChartSpec, rows: TidyRow[]): string[] => {
  const pick = (t: string[]): string[] => t.filter((x) => x.startsWith("C "));
  const live = pick(texts(page(s, rows)));
  expect(pick(texts(buildExportSvg(s, rows)))).toEqual(live);
  return live;
};
const at = (y: number, more: Extra = {}): Extra[] => [{ x: "a", y, label: "C {value}", ...more }];
const FALL = [16.7, 3.25, -5];

afterEach(() => { document.body.innerHTML = ""; });

describe("tokenDecimals", () => {
  it("counts what is left of the value at two decimals, at least the ticks'", () => {
    const cases: Array<[number, number, number]> = [[8.25, 0, 2], [16.7, 0, 1], [5, 0, 0], [5, 1, 1], [12.3456, 0, 2], [5.001, 0, 0], [0.1 + 0.2, 0, 1], [-7.5, 0, 1], [0.0005, 4, 4]];
    for (const [v, ticks, want] of cases) for (const owner of ["callout", "line"] as const) expect(tokenDecimals(v, owner, ticks), String(v)).toBe(want);
  });
  it("a callout takes exactly the value labels' decimals; a line at least those", () => {
    expect(tokenDecimals(8.25, "callout", 3, 0)).toBe(0);
    expect(tokenDecimals(16.7, "callout", 0, 2)).toBe(2);
    expect(tokenDecimals(16.74, "callout", 0, 1)).toBe(1);
    expect(tokenDecimals(2.5, "line", 0, 0)).toBe(1);
    expect(tokenDecimals(2.5, "line", 0, 2)).toBe(2);
    expect(tokenDecimals(2, "line", 1, 0)).toBe(0);
  });
});

describe("a callout's {value}", () => {
  it("a bar finer than its ticks", () => {
    const s = spec("bar", at(8.25), { value_suffix: "%" });
    expect(texts(buildExportSvg(s, rowsOf([8.25, 14, 3])))).toContain("5%");
    expect(callouts(s, rowsOf([8.25, 14, 3]))).toEqual(["C 8.25%"]);
  });
  it("a waterfall's level reads as its label does", () => {
    const money = { value_prefix: "$", columns: { x: "c", value: "v" } };
    const one = spec("waterfall", at(16.7), { ...money, valueLabels: { show: true } });
    expect(callouts(one, rowsOf([16.7, 3, -5]))).toEqual(["C $16.7"]);
    expect(texts(buildExportSvg(one, rowsOf([16.7, 3, -5])))).toContain("$16.7");
    // Never finer than the labels, whether they count their decimals or are given them.
    const finer = { ...one, annotations: { points: at(16.74) } } as unknown as ChartSpec;
    expect(callouts(finer, rowsOf([16.7, 3, -5]))).toEqual(["C $16.7"]);
    const given = { ...finer, valueLabels: { show: true, decimals: 1 } } as ChartSpec;
    expect(callouts(given, rowsOf([16.74, 3, -5]))).toEqual(["C $16.7"]);
    expect(texts(buildExportSvg(given, rowsOf([16.74, 3, -5])))).toContain("$16.7");
    // Labels at two decimals because another level needs them.
    expect(callouts(one, rowsOf(FALL))).toEqual(["C $16.70"]);
    expect(texts(buildExportSvg(one, rowsOf(FALL)))).toContain("$16.70");
    expect(callouts({ ...one, valueLabels: { show: true, decimals: 0 } } as ChartSpec, rowsOf(FALL))).toEqual(["C $17"]);
    // No labels printed: `valueLabels.decimals` says nothing.
    expect(callouts({ ...one, valueLabels: { decimals: 0 } } as unknown as ChartSpec, rowsOf(FALL))).toEqual(["C $16.7"]);
  });
  it("a stack: its net totals and segment labels", () => {
    const rows = [...rowsOf([4.5, 6, 3]), ...rowsOf([3.25, 5, 2], "B")];
    expect(callouts(spec("stacked", at(7.75)), rows)).toEqual(["C 7.75"]);
    expect(callouts(spec("stacked", at(7.75), { valueLabels: { decimals: 1 } }), rows)).toEqual(["C 7.8"]);
    // Segments of one decimal whose nets need none, and no net text: only the segment labels count.
    const half = [...rowsOf([4.5, 6, 3]), ...rowsOf([3.5, 5, 2], "B")];
    expect(callouts(spec("stacked", at(8), { valueLabels: { show: true }, barStack: { netDisplay: "none" } }), half)).toEqual(["C 8.0"]);
    expect(callouts(spec("stacked", at(8), { barStack: { netDisplay: "none" } }), half)).toEqual(["C 8"]);
  });
  it("counts in the axis's unit, and never prints fewer than axis_decimals", () => {
    expect(callouts(spec("bar", at(8250), { axis_units: "thousand" }), rowsOf([8250, 14000, 3000]))).toEqual(["C 8.25"]);
    expect(callouts(spec("bar", at(8), { axis_decimals: 2 }), rowsOf([8, 14, 3]))).toEqual(["C 8.00"]);
  });
  it("its own value_format wins, and a tickLabel hook still has the last word", () => {
    expect(callouts(spec("bar", at(8.25, { value_format: { decimals: 1, suffix: "%" } })), rowsOf([8.25, 14, 3]))).toEqual(["C 8.3%"]);
    expect(callouts(spec("bar", at(8, { value_format: {} })), rowsOf([8, 14, 3]))).toEqual(["C 8.00"]);
    const hooks = { tickLabel: (v: number) => `<${v}>` };
    expect(texts(page(spec("bar", at(8.25)), rowsOf([8.25, 14, 3]), { hooks }))).toContain("C <8.25>");
  });
  it("each pane counts its own", () => {
    const rows = [...rowsOf([16.7, 30, 5]).map((r) => ({ ...r, m: "D" })), ...rowsOf([8.25, 14, 3]).map((r) => ({ ...r, m: "P" }))] as unknown as TidyRow[];
    const s = spec("bar", [...at(16.7, { facet: "D" }), ...at(8.25, { facet: "P" })], {
      columns: { x: "c", value: "v", facet: "m" },
      small_multiples: { mode: "per-pane", columns: 2, pane_formats: { D: { value_prefix: "$" }, P: { value_suffix: "%" } } },
    });
    expect(callouts(s, rows)).toEqual(["C $16.7", "C 8.25%"]);
  });
});

it("a yAxis line prints its value the same way, in the frame and in its legend row", () => {
  const line = (more: Extra): ChartSpec => spec("bar", [], { annotations: { yAxis: [{ y: 8.25, label: "C {value}", ...more }] } });
  expect(callouts(line({}), rowsOf([9, 14, 3]))).toEqual(["C 8.25"]);
  expect(legendOf(line({ legend: true }), rowsOf([9, 14, 3]))).toContain("C 8.25");
  expect(texts(buildExportSvg(line({ legend: true }), rowsOf([9, 14, 3])))).toContain("C 8.25");
  // The author typed it, so whole-number value labels do not round it, as they do a callout; finer ones add zeros.
  const stack = (more: Extra, decimals?: number): ChartSpec =>
    ({ ...line({ y: 2.5, ...more }), chartType: "stacked", ...(decimals != null ? { valueLabels: { decimals } } : {}) }) as ChartSpec;
  for (const [decimals, want] of [[undefined, "C 2.5"], [0, "C 2.5"], [2, "C 2.50"]] as const) {
    expect(callouts(stack({}, decimals), rowsOf([9, 14, 3]))).toEqual([want]);
    const keyed = stack({ legend: true }, decimals);
    expect(legendOf(keyed, rowsOf([9, 14, 3]))).toContain(want);
    expect(texts(buildExportSvg(keyed, rowsOf([9, 14, 3])))).toContain(want);
  }
  expect(callouts(spec("stacked", at(2.5)), rowsOf([9, 14, 3]))).toEqual(["C 3"]);
});

it("the hovered value and the ticks do not follow the callout", () => {
  const rows = ["P", "Q"].flatMap((m) => rowsOf([8.25, 14, 3]).map((r) => ({ ...r, m }))) as unknown as TidyRow[];
  const panes = (points: Extra[]): ChartSpec => spec("bar", points, { value_suffix: "%", columns: { x: "c", value: "v", facet: "m" }, small_multiples: { mode: "per-pane", columns: 2 } });
  const read = (s: ChartSpec): string[] => {
    const { svgs, container } = mountHover(s, rows, true);
    hoverPlotAt(svgs[0]!, 0.5);
    const out = svgs.flatMap(texts).filter((t) => !t.startsWith("C "));
    container.remove();
    return out;
  };
  const got = read(panes(at(8.25)));
  expect(got).toContain("14.00%");
  expect(got).toEqual(read(panes([])));
});
