// @vitest-environment jsdom
//
// A mono stack (`barStack.mono.base`) under a title selector with `column`: its shades are ranked
// over every row, as palette colours are, so a series keeps its shade under every option. Ranked
// over the rows one option keeps, the stack re-shaded: B alone with C took the darker shade A had.
import { describe, it, expect, afterEach } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

const YEARS = ["2020", "2021"];
/** C is blank in `g` (drawn under every option); A is tagged a, B tagged b. All positive. */
const ROWS: TidyRow[] = YEARS.flatMap((time) => [
  { time, series: "C", g: "", value: "3" },
  { time, series: "A", g: "a", value: "2" },
  { time, series: "B", g: "b", value: "1" },
]);

const spec = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "stacked",
    title: "{g}",
    data: "d.csv",
    xAxisType: "categorical",
    columns: { x: "time", value: "value", series: "series" },
    barStack: { mono: { base: "blue" } },
    title_selectors: { g: { column: "g", options: [{ id: "all", all: true }, { id: "b" }] } },
    ...extra,
  }) as unknown as ChartSpec;

const fills = (svg: Element): Map<string, string> => {
  const m = new Map<string, string>();
  for (const r of svg.querySelectorAll('g[aria-label="bar"] rect[data-series]')) m.set(r.getAttribute("data-series")!, r.getAttribute("fill")!);
  return m;
};

describe("a mono stack keeps every series' shade across a filtering selector's options", () => {
  for (const [name, extra] of [
    ["vertical", {}],
    ["horizontal", { orientation: "horizontal" }],
  ] as const) {
    it(`${name}: render, legend, export and live mount under b match the shades under all`, () => {
      const s = spec(extra);
      const all = fills(renderChart(s, ROWS, { selections: { g: "all" } }).svg);
      expect(new Set(all.values()).size).toBe(3);
      const want = new Map([["C", all.get("C")], ["B", all.get("B")]]);

      const r = renderChart(s, ROWS, { selections: { g: "b" } });
      expect(fills(r.svg)).toEqual(want);
      expect(new Map((r.legendItems ?? []).map((l) => [l.series, l.color]))).toEqual(want);
      expect(fills(buildExportSvg(s, ROWS, { selections: { g: "b" } }))).toEqual(want);

      const host = document.createElement("div");
      document.body.append(host);
      mountChart(host, { spec: s, rows: ROWS, width: 900, selections: { g: "b" } });
      expect(fills(host.querySelector(".figure-canvas svg")!)).toEqual(want);
    });
  }

  it.each(["shared", "per-pane"] as const)("small multiples (%s): every pane under b keeps its shades under all, and the export", (mode) => {
    const rows = (["P", "Q"] as const).flatMap((pane) => ROWS.map((r) => ({ ...r, pane })));
    const s = spec({
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2, mode },
    });
    const all = renderFigure(s, rows, { selections: { g: "all" } }).panes.map((p) => fills(p.svg!));
    for (const m of all) expect(new Set(m.values()).size).toBe(3);
    const want = all.map((m) => new Map([["C", m.get("C")], ["B", m.get("B")]]));
    const fig = renderFigure(s, rows, { selections: { g: "b" } });
    expect(fig.panes.map((p) => fills(p.svg!))).toEqual(want);
    expect(new Map((fig.legendItems ?? []).map((l) => [l.series, l.color]))).toEqual(want[0]);
    const exported = [...buildExportSvg(s, rows, { selections: { g: "b" } }).querySelectorAll('svg[class*="tblchart"]')].map(fills);
    expect(exported).toEqual(want);
  });
});
