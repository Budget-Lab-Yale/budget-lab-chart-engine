// @vitest-environment jsdom
//
// R15's value axis (the union over every selection) takes one probe render per selection, so it is
// measured once per rows array and spec, not on every draw: a live mount's resize or reselect, and
// the PNG export of the same chart, reuse it. Counted here through the probe renders themselves.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/engine/pane", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/engine/pane")>();
  return { ...mod, renderPane: vi.fn(mod.renderPane) };
});

import { renderPane } from "../src/engine/pane";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const probes = (): number => vi.mocked(renderPane).mock.calls.filter((c) => c[3] === "probe").length;

const OPTIONS = ["a", "b", "c", "d"];
const rows: TidyRow[] = ["2020", "2021"].flatMap((time) =>
  OPTIONS.map((g, i) => ({ time, series: `S${i}`, g, pane: i % 2 ? "Q" : "P", value: String(i + 1) })),
);
const spec = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "stacked",
    title: "{g}",
    data: "d.csv",
    xAxisType: "categorical",
    columns: { x: "time", value: "value", series: "series" },
    title_selectors: { g: { column: "g", options: OPTIONS.map((id) => ({ id })) } },
    ...extra,
  }) as unknown as ChartSpec;

beforeEach(() => {
  vi.mocked(renderPane).mockClear();
});

describe("the R15 value axis is measured once per rows and spec", () => {
  it("single chart: the first render probes every selection; later renders at other widths and selections do not", () => {
    const s = spec();
    renderChart(s, rows, { width: 600, selections: { g: "a" } });
    // One all-rows probe (x range, colours) plus one per selection.
    expect(probes()).toBe(1 + OPTIONS.length);
    vi.mocked(renderPane).mockClear();
    renderChart(s, rows, { width: 400, selections: { g: "c" } });
    buildExportSvg(s, rows, { selections: { g: "b" } });
    // Only the all-rows probe of each render: the chart, and the export's two passes.
    expect(probes()).toBe(3);
  });

  it("a line chart with long ticks that cover no line costs what it did before ticks were kept off lines", () => {
    // Long ticks, every line well over the one below it: no layout is tried again, and no other option is looked at.
    const long = OPTIONS.flatMap((g, i) => ["2020", "2021"].map((time) => ({ time, series: "S", g, value: String(25 + i) }))) as unknown as TidyRow[];
    const s = spec({ chartType: "line", xAxisType: "numeric", value_suffix: " billion dollars", yAxisPolicy: { min: 0, max: 40 } });
    const panes = (): number => vi.mocked(renderPane).mock.calls.length;
    renderChart(s, long, { width: 600, height: 400, selections: { g: "a" } });
    // The probe of all rows, one a selection, and the chart.
    expect(panes()).toBe(1 + OPTIONS.length + 1);
    vi.mocked(renderPane).mockClear();
    renderChart(s, long, { width: 600, height: 400, selections: { g: "b" } });
    renderChart(s, long, { width: 400, height: 400, selections: { g: "a" } });
    expect(panes()).toBe(4);
  });

  it("a different rows array or spec object is measured afresh", () => {
    const s = spec();
    renderChart(s, rows);
    vi.mocked(renderPane).mockClear();
    renderChart(spec(), rows);
    expect(probes()).toBe(1 + OPTIONS.length);
    vi.mocked(renderPane).mockClear();
    renderChart(s, [...rows]);
    expect(probes()).toBe(1 + OPTIONS.length);
  });

  it("live: a reselect redraws without measuring again", () => {
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: spec(), rows, width: 900 });
    vi.mocked(renderPane).mockClear();
    host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    host.querySelector<HTMLLIElement>('li[data-id="c"]')!.click();
    // The redraw's renders each make their one all-rows probe; measuring again would add four each.
    const renders = vi.mocked(renderPane).mock.calls.filter((c) => c[3] !== "probe").length;
    expect(renders).toBeGreaterThan(0);
    expect(probes()).toBeLessThan(OPTIONS.length);
    document.body.replaceChildren();
  });

  it.each(["shared", "per-pane"] as const)("%s figure: the selection probes run on the first render only", (mode) => {
    const s = spec({
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2, mode },
    });
    renderFigure(s, rows, { width: 600, selections: { g: "a" } });
    const first = probes();
    vi.mocked(renderPane).mockClear();
    renderFigure(s, rows, { width: 300, selections: { g: "b" } });
    const again = probes();
    // Each option keeps rows in one pane, so the first render adds one probe per selection.
    expect(first - again).toBe(OPTIONS.length);
  });
});

// The cached union is a property of the spec and rows alone, so a render with a caller-forced
// domain-affecting option (`yDomain`, `binThresholds`, `sharedX`) must not store what it measured:
// the probes inherit the override, so its "union" is the forced domain, and a later plain render
// or PNG export of the same objects kept it. The forced render still draws the forced domain.
describe("a caller-forced domain does not become the cached union", () => {
  const forcedRows: TidyRow[] = [
    { time: "2020", series: "S", g: "a", pane: "P", value: "10" },
    { time: "2020", series: "S", g: "b", pane: "P", value: "100" },
    { time: "2021", series: "S", g: "a", pane: "Q", value: "10" },
    { time: "2021", series: "S", g: "b", pane: "Q", value: "100" },
  ];
  const forcedSpec = (extra: Record<string, unknown> = {}): ChartSpec =>
    ({
      chartType: "line",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      yAxisPolicy: { includeZero: true },
      columns: { x: "time", value: "value", series: "series" },
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      ...extra,
    }) as unknown as ChartSpec;
  // The value domain each non-probe render of the call drew.
  const drawn = (call: () => unknown): Array<[number, number]> => {
    vi.mocked(renderPane).mockClear();
    call();
    const m = vi.mocked(renderPane).mock;
    return m.calls.flatMap((c, i) =>
      c[3] === "probe" ? [] : [(m.results[i]!.value as { yDomain: [number, number] }).yDomain],
    );
  };

  it("single chart: a forced yDomain render, then a plain render and an export, draw [0, 100]", () => {
    const s = forcedSpec();
    expect(drawn(() => renderChart(s, forcedRows, { yDomain: [0, 1] }))).toEqual([[0, 1]]);
    expect(drawn(() => renderChart(s, forcedRows))).toEqual([[0, 100]]);
    const exported = drawn(() => buildExportSvg(s, forcedRows, {}));
    expect(exported.length).toBeGreaterThan(0);
    for (const d of exported) expect(d).toEqual([0, 100]);
  });

  it.each(["shared", "per-pane"] as const)(
    "%s figure: a forced yDomain render, then a plain render and an export, draw [0, 100]",
    (mode) => {
      const s = forcedSpec({
        columns: { x: "time", value: "value", series: "series", facet: "pane" },
        small_multiples: { columns: 2, mode },
      });
      const fresh = drawn(() => renderFigure(forcedSpec({
        columns: { x: "time", value: "value", series: "series", facet: "pane" },
        small_multiples: { columns: 2, mode },
      }), forcedRows));
      expect(fresh).toEqual([[0, 100], [0, 100]]);
      expect(drawn(() => renderFigure(s, forcedRows, { yDomain: [0, 1] }))).toEqual([[0, 1], [0, 1]]);
      expect(drawn(() => renderFigure(s, forcedRows))).toEqual(fresh);
      const exported = drawn(() => buildExportSvg(s, forcedRows, {}));
      expect(exported.length).toBeGreaterThan(0);
      for (const d of exported) expect(d).toEqual([0, 100]);
    },
  );
});
