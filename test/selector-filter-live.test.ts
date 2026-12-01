// @vitest-environment jsdom
//
// A title selector that filters rows (`title_selectors.<key>.column`) on a LIVE chart. The mounts
// pass their shared `selections` to every render, so the chart draws the active option's rows at
// mount (the defaults, or `MountOptions.selections`) and redraws them when the reader picks another
// option: the single chart and every pane of a small-multiples figure. The header is not rebuilt,
// `onRender` fires "reselect", and legend pins are cleared (a pinned series may be gone). A
// row-sized chart's height and the legend's position follow the rows drawn, as in the PNG export,
// and the PNG download after a change draws the new selection. A selector without `column` keeps
// its pins across a change (test/legend-pins-redraw.test.ts) and redraws nothing but the accent.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// The PNG download's own entry point, replaced so a test can see what a mount hands it. Everything
// else in the module (buildExportSvg) stays real. Same pattern as test/config-spec-claims.test.ts.
vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});

import { mountChart } from "../src/engine/render-live";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { buildStandaloneHtml } from "../src/embed/bundle-standalone";
import { CHART_CSS } from "../src/embed/styles";
import { tblColorScale } from "../src/engine/palette";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

// The IIFE bundle test/setup/global-build.ts writes. Not imported from there: that module loads
// esbuild, which refuses to load in a jsdom environment.
const BUNDLE_PATH = join(dirname(fileURLToPath(import.meta.url)), ".tmp", "standalone-live.js");

const BASE = tblColorScale(3).map((c) => c.toLowerCase());
const YEARS = ["2020", "2021", "2022"];

/** Overall has a blank sector (drawn under every option); A is sector a; B is sector b. */
const ROWS: TidyRow[] = [
  ...YEARS.map((time, i) => ({ time, series: "Overall", sector: "", value: String(50 + i) })),
  ...YEARS.map((time, i) => ({ time, series: "A", sector: "a", value: String(100 + i) })),
  ...YEARS.map((time, i) => ({ time, series: "B", sector: "b", value: String(1 + i) })),
];

const SECTOR = {
  column: "sector",
  options: [
    { id: "all", label: "all industries", all: true },
    { id: "a", label: "Sector A" },
    { id: "b", label: "Sector B" },
  ],
};

const line = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "line",
    title: "Hires in {sector}",
    data: "d.csv",
    xAxisType: "numeric",
    columns: { x: "time", value: "value", series: "series" },
    title_selectors: { sector: SECTOR },
    ...extra,
  }) as unknown as ChartSpec;

const linePaths = (svg: Element): Element[] => [...svg.querySelectorAll('g[aria-label="line"] path[data-series]')];
const strokeOf = (p: Element): string =>
  (p.getAttribute("stroke") ?? p.closest('g[aria-label="line"]')?.getAttribute("stroke") ?? "").toLowerCase();
const strokes = (svg: Element): Map<string, string> =>
  new Map(linePaths(svg).map((p) => [p.getAttribute("data-series")!, strokeOf(p)]));
const drawn = (svg: Element): string[] => [...strokes(svg).keys()].sort();
const yDomain = (svg: Element): number[] => [...((svg as any).scale("y").domain as number[])];
const canvasSvg = (host: HTMLElement): SVGSVGElement => host.querySelector<SVGSVGElement>(".figure-canvas svg")!;
const legendSeries = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>(".tbl-legend-item[data-series]")].map((b) => b.getAttribute("data-series")!);
const legendItem = (host: HTMLElement, s: string): HTMLElement | undefined =>
  [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].find((b) => b.getAttribute("data-series") === s);
const choose = (host: HTMLElement, id: string): void => {
  host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
  host.querySelector<HTMLLIElement>(`li[data-id="${id}"]`)!.click();
};
const mount = (opts: Omit<Parameters<typeof mountChart>[1], "width"> & { width?: number }): HTMLElement => {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { width: 900, ...opts });
  return host;
};

describe("mountChart with a filtering title selector", () => {
  it("mountChart reselect redraws filtered rows: the chart draws the new option's rows", () => {
    const phases: string[] = [];
    const host = mount({ spec: line(), rows: ROWS, onRender: (c) => phases.push(c.phase) });
    const header = host.querySelector(".figure-header");
    const title = host.querySelector(".figure-title");
    expect(drawn(canvasSvg(host))).toEqual(["A", "B", "Overall"]);
    const yAll = yDomain(canvasSvg(host));

    choose(host, "b");
    expect(drawn(canvasSvg(host))).toEqual(["B", "Overall"]);
    expect(legendSeries(host)).toEqual(["Overall", "B"]);
    // The colour is assigned over every row, and the value axis fits every selection: neither moves.
    expect(strokes(canvasSvg(host)).get("B")).toBe(BASE[2]);
    expect(yDomain(canvasSvg(host))).toEqual(yAll);
    // The header is not rebuilt; onRender reports the reselect once.
    expect(host.querySelector(".figure-header")).toBe(header);
    expect(host.querySelector(".figure-title")).toBe(title);
    expect(phases).toEqual(["reselect"]);

    choose(host, "a");
    expect(drawn(canvasSvg(host))).toEqual(["A", "Overall"]);
    choose(host, "all");
    expect(drawn(canvasSvg(host))).toEqual(["A", "B", "Overall"]);
  });

  it("MountOptions.selections naming a non-default option draws that option's rows at mount", () => {
    const host = mount({ spec: line(), rows: ROWS, selections: { sector: "b" } });
    expect(drawn(canvasSvg(host))).toEqual(["B", "Overall"]);
    expect(legendSeries(host)).toEqual(["Overall", "B"]);
  });

  it("pin cleared on reselect: a filtering change drops every pin and tells onLegendSelect once", () => {
    const seen: string[][] = [];
    const host = mount({ spec: line(), rows: ROWS, onLegendSelect: (c) => seen.push(c.active) });
    // B is pinned and is still drawn under b: the pin is cleared all the same.
    legendItem(host, "B")!.click();
    expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("true");
    const before = seen.length;

    choose(host, "b");
    expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelectorAll("svg .tbl-dimmed").length).toBe(0);
    expect(host.querySelector<HTMLButtonElement>(".tbl-legend-reset")!.hidden).toBe(true);
    expect(seen.slice(before)).toEqual([[]]);
  });

  it("a filtering change with nothing pinned does not notify onLegendSelect", () => {
    const seen: string[][] = [];
    const host = mount({ spec: line(), rows: ROWS, onLegendSelect: (c) => seen.push(c.active) });
    choose(host, "b");
    expect(seen).toEqual([]);
  });

  it("area: a pinned series is cleared and the default stack order restored in the one reselect draw", () => {
    const phases: string[] = [];
    const host = mount({
      spec: line({ chartType: "area", xAxisType: "numeric" }),
      rows: ROWS,
      onRender: (c) => phases.push(c.phase),
    });
    const bottom = (): string | null | undefined =>
      host.querySelector('g[aria-label="area"] path[data-series]')?.getAttribute("data-series");
    legendItem(host, "B")!.click();
    expect(bottom()).toBe("B");
    phases.length = 0;

    choose(host, "b");
    expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("false");
    expect(bottom()).toBe("Overall");
    expect(phases).toEqual(["reselect"]);
  });

  it("download after reselect matches: the PNG download draws the selection on screen", async () => {
    const spy = vi.mocked(exportChartPng);
    spy.mockClear();
    const spec = line();
    const host = mount({ spec, rows: ROWS });
    choose(host, "b");
    host.querySelector<HTMLButtonElement>('button[aria-label="Download image (PNG)"]')!.click();
    await Promise.resolve();
    expect(spy).toHaveBeenCalledTimes(1);
    const [s, r, o] = spy.mock.calls[0]!;
    expect(o?.selections).toEqual({ sector: "b" });
    const exported = buildExportSvg(s, r, { selections: o!.selections, hooks: o!.hooks }).querySelector("svg.tblchart")!;
    expect(drawn(exported)).toEqual(drawn(canvasSvg(host)));
    expect(drawn(exported)).toEqual(["B", "Overall"]);
    expect(strokes(exported)).toEqual(strokes(canvasSvg(host)));
  });
});

describe("live layout follows the rows drawn, as the export does", () => {
  // Two categories under e, four under w.
  const BAR_ROWS: TidyRow[] = ["One", "Two", "Three", "Four", "Five", "Six"].map((cat, i) => ({
    cat,
    group: i < 2 ? "e" : "w",
    value: String(i + 1),
  }));
  const BAR = {
    chartType: "bar",
    orientation: "horizontal",
    title: "By {group}",
    data: "d.csv",
    xAxisType: "categorical",
    columns: { x: "cat", value: "value" },
    title_selectors: { group: { column: "group", options: [{ id: "e" }, { id: "w" }] } },
  } as unknown as ChartSpec;
  const exportHeight = (selections: Record<string, string>): number =>
    +buildExportSvg(BAR, BAR_ROWS, { selections }).querySelector("svg.tblchart")!.getAttribute("height")!;
  const liveHeight = (host: HTMLElement): number => +canvasSvg(host).getAttribute("height")!;

  it("a horizontal bar chart is as tall live as in the PNG, at mount and after a reselect", () => {
    const host = mount({ spec: BAR, rows: BAR_ROWS });
    expect(exportHeight({ group: "e" })).toBeLessThan(exportHeight({ group: "w" }));
    expect(liveHeight(host)).toBe(exportHeight({ group: "e" }));
    choose(host, "w");
    expect(liveHeight(host)).toBe(exportHeight({ group: "w" }));
    choose(host, "e");
    expect(liveHeight(host)).toBe(exportHeight({ group: "e" }));
  });

  it("a non-default MountOptions.selections sizes the mount to that option's rows", () => {
    const host = mount({ spec: BAR, rows: BAR_ROWS, selections: { group: "w" } });
    expect(liveHeight(host)).toBe(exportHeight({ group: "w" }));
  });

  it("an explicit MountOptions.height still wins over the rows drawn", () => {
    const host = mount({ spec: BAR, rows: BAR_ROWS, height: 333 });
    choose(host, "w");
    expect(liveHeight(host)).toBe(333);
  });

  it("the legend moves between the right column and the top as the series drawn change", () => {
    // Five series under `all` put a stacked chart's legend in the right column; two under `few` do not.
    const rows: TidyRow[] = ["A", "B"].flatMap((g) =>
      Array.from({ length: 5 }, (_, i) => ({ g, s: `s${i}`, v: String(i + 1), k: i < 2 ? "few" : "more" })),
    );
    const spec = {
      chartType: "stacked",
      title: "T {k}",
      xAxisType: "categorical",
      columns: { x: "g", value: "v", series: "s" },
      data: "d.csv",
      title_selectors: { k: { column: "k", options: [{ id: "all", all: true }, { id: "few" }, { id: "more" }] } },
    } as unknown as ChartSpec;
    const exportChartWidth = (selections: Record<string, string>): number =>
      +buildExportSvg(spec, rows, { selections }).querySelector("svg.tblchart")!.getAttribute("width")!;
    // The export's own decision, for parity: a narrower plot is the one beside a column.
    expect(exportChartWidth({ k: "few" })).toBeGreaterThan(exportChartWidth({ k: "all" }));

    const host = mount({ spec, rows });
    expect(host.querySelector(".figure-legend-slot--right .tbl-legend")).not.toBeNull();
    choose(host, "few");
    expect(host.querySelector(".figure-legend-slot--right")).toBeNull();
    expect(host.querySelector(".figure-legend-slot .tbl-legend")).not.toBeNull();
    expect(legendSeries(host)).toEqual(["s0", "s1"]);
    choose(host, "all");
    expect(host.querySelector(".figure-legend-slot--right .tbl-legend")).not.toBeNull();
    // The column lists a stack top-down, so the order is reversed there.
    expect(legendSeries(host).sort()).toEqual(["s0", "s1", "s2", "s3", "s4"]);
  });
});

describe("mountFigure with a filtering title selector", () => {
  const FIG_ROWS: TidyRow[] = (["P", "Q"] as const).flatMap((pane) => ROWS.map((r) => ({ ...r, pane })));
  const figure = (extra: Record<string, unknown> = {}): ChartSpec =>
    line({
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2 },
      ...extra,
    });
  const paneSvgs = (host: HTMLElement): SVGSVGElement[] => [...host.querySelectorAll<SVGSVGElement>(".figure-pane svg")];

  it("mountFigure reselect redraws: every pane draws the new option's rows", () => {
    const phases: string[] = [];
    const host = mount({ spec: figure(), rows: FIG_ROWS, onRender: (c) => phases.push(c.phase) });
    const header = host.querySelector(".figure-header");
    expect(paneSvgs(host)).toHaveLength(2);
    for (const svg of paneSvgs(host)) expect(drawn(svg)).toEqual(["A", "B", "Overall"]);

    choose(host, "b");
    expect(paneSvgs(host)).toHaveLength(2);
    for (const svg of paneSvgs(host)) expect(drawn(svg)).toEqual(["B", "Overall"]);
    expect(legendSeries(host)).toEqual(["Overall", "B"]);
    expect(strokes(paneSvgs(host)[0]!).get("B")).toBe(BASE[2]);
    expect(host.querySelector(".figure-header")).toBe(header);
    // Once per pane.
    expect(phases).toEqual(["reselect", "reselect"]);
  });

  it("MountOptions.selections draws the option's rows in every pane at mount", () => {
    const host = mount({ spec: figure(), rows: FIG_ROWS, selections: { sector: "a" } });
    for (const svg of paneSvgs(host)) expect(drawn(svg)).toEqual(["A", "Overall"]);
  });

  it("a figure's pins are cleared on a filtering reselect", () => {
    const seen: string[][] = [];
    const host = mount({ spec: figure(), rows: FIG_ROWS, onLegendSelect: (c) => seen.push(c.active) });
    legendItem(host, "B")!.click();
    const before = seen.length;
    choose(host, "b");
    expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelectorAll("svg .tbl-dimmed").length).toBe(0);
    expect(seen.slice(before)).toEqual([[]]);
  });

  it.each(["shared", "per-pane"] as const)("%s: a pane the option empties leaves the grid, which lays out the panes still drawn", (mode) => {
    // Pane Q holds only sector-a rows, so under b it has none.
    const rows = FIG_ROWS.filter((r) => r.pane === "P" || r.sector === "a");
    const host = mount({ spec: figure({ small_multiples: { columns: 2, mode } }), rows });
    expect(paneSvgs(host)).toHaveLength(2);
    const twoUp = +paneSvgs(host)[0]!.getAttribute("width")!;
    choose(host, "b");
    expect(paneSvgs(host)).toHaveLength(1);
    expect(host.querySelector<HTMLElement>(".figure-grid")!.style.getPropertyValue("--figure-cols")).toBe("1");
    // The one pane takes the grid's width, not the half a two-column grid would leave it.
    expect(+paneSvgs(host)[0]!.getAttribute("width")!).toBeGreaterThan(twoUp);
  });
});

describe("standalone page with a filtering title selector", () => {
  it("standalone page renders default selection, and a reselect redraws it", () => {
    const html = buildStandaloneHtml({
      spec: line({ title_selectors: { sector: { ...SECTOR, default: "a" } } }),
      rows: ROWS,
      liveBundleJs: readFileSync(BUNDLE_PATH, "utf8"),
      css: CHART_CSS,
    });
    const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true });
    const doc = dom.window.document;
    const paths = (): string[] =>
      [...doc.querySelectorAll('#chart svg g[aria-label="line"] path[data-series]')]
        .map((p) => p.getAttribute("data-series")!)
        .sort();
    expect(paths()).toEqual(["A", "Overall"]);
    doc.querySelector<HTMLButtonElement>("#chart button.inline-select")!.click();
    doc.querySelector<HTMLLIElement>('#chart li[data-id="b"]')!.click();
    expect(paths()).toEqual(["B", "Overall"]);
    dom.window.close();
  });
});

describe("fix round 1: only a change that moves the rows clears the pins", () => {
  // `sector` filters; `unit` does not. The title carries both, `sector` first.
  const MIXED = line({
    title: "Hires in {sector}, {unit}",
    title_selectors: { sector: SECTOR, unit: { options: [{ id: "x" }, { id: "y" }] } },
  });
  const FIG_ROWS: TidyRow[] = (["P", "Q"] as const).flatMap((pane) => ROWS.map((r) => ({ ...r, pane })));
  const MIXED_FIG = line({
    title: "Hires in {sector}, {unit}",
    title_selectors: { sector: SECTOR, unit: { options: [{ id: "x" }, { id: "y" }] } },
    columns: { x: "time", value: "value", series: "series", facet: "pane" },
    small_multiples: { columns: 2 },
  });
  /** Pick option `id` on the `index`th selector of the title. */
  const chooseAt = (host: HTMLElement, index: number, id: string): void => {
    const wrap = host.querySelectorAll<HTMLElement>(".inline-select-wrap")[index]!;
    wrap.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    wrap.querySelector<HTMLLIElement>(`li[data-id="${id}"]`)!.click();
  };

  for (const [name, spec, rows] of [["chart", MIXED, ROWS], ["figure", MIXED_FIG, FIG_ROWS]] as const) {
    it(`${name}: changing a selector without column keeps the pin, beside a filtering one`, () => {
      const seen: string[][] = [];
      const phases: string[] = [];
      const host = mount({ spec, rows, onLegendSelect: (c) => seen.push(c.active), onRender: (c) => phases.push(c.phase) });
      legendItem(host, "B")!.click();
      const before = seen.length;
      phases.length = 0;
      chooseAt(host, 1, "y");
      expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("true");
      expect(seen.length).toBe(before);
      expect(phases.every((p) => p === "reselect")).toBe(true);
      expect(phases.length).toBeGreaterThan(0);
      // The filtering one still clears it.
      chooseAt(host, 0, "b");
      expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("false");
      expect(seen.slice(before)).toEqual([[]]);
    });

    it(`${name}: re-picking the active option of a filtering selector keeps the pin`, () => {
      const seen: string[][] = [];
      const host = mount({ spec, rows, onLegendSelect: (c) => seen.push(c.active) });
      legendItem(host, "B")!.click();
      const before = seen.length;
      chooseAt(host, 0, "all");
      expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("true");
      expect(seen.length).toBe(before);
    });
  }

  it("area: changing a selector without column keeps the pin and the restack order", () => {
    const host = mount({ spec: line({ ...MIXED, chartType: "area" }), rows: ROWS });
    const bottom = (): string | null | undefined =>
      host.querySelector('g[aria-label="area"] path[data-series]')?.getAttribute("data-series");
    legendItem(host, "B")!.click();
    expect(bottom()).toBe("B");
    chooseAt(host, 1, "y");
    expect(legendItem(host, "B")!.getAttribute("aria-pressed")).toBe("true");
    expect(bottom()).toBe("B");
  });

  it("an annotation-row pin is cleared too, and onLegendSelect is told once", () => {
    const spec = line({
      annotations: { bands: [{ start: "2020", end: "2021", label: "Recession", legend: true }] },
    });
    const seen: string[][] = [];
    const host = mount({ spec, rows: ROWS, onLegendSelect: (c) => seen.push(c.active) });
    const annRow = (): HTMLElement => host.querySelector<HTMLElement>(".tbl-legend-item[data-annotation]")!;
    annRow().click();
    expect(annRow().getAttribute("aria-pressed")).toBe("true");
    const before = seen.length;
    choose(host, "b");
    expect(annRow().getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector<HTMLButtonElement>(".tbl-legend-reset")!.hidden).toBe(true);
    expect(seen.slice(before)).toEqual([[]]);
  });
});

describe("fix round 1: a selection that leaves no legend rows takes the legend down", () => {
  // No blank rows: under a or b a single series is drawn, which has no legend.
  const TWO: TidyRow[] = ROWS.filter((r) => r.sector !== "");
  const exportLegend = (selections: Record<string, string>): string[] =>
    [...buildExportSvg(line(), TWO, { selections }).querySelectorAll("text")]
      .filter((t) => !t.closest('svg[class*="tblchart"]'))
      .map((t) => (t.textContent ?? "").trim())
      .filter((s) => s === "A" || s === "B");

  it("multi- to single-series reselect leaves no .tbl-legend, as the export draws none", () => {
    const seen: string[][] = [];
    const host = mount({ spec: line(), rows: TWO, onLegendSelect: (c) => seen.push(c.active) });
    expect(legendSeries(host)).toEqual(["A", "B"]);
    expect(exportLegend({ sector: "all" }).sort()).toEqual(["A", "B"]);

    choose(host, "b");
    expect(drawn(canvasSvg(host))).toEqual(["B"]);
    expect(host.querySelector(".tbl-legend")).toBeNull();
    expect(exportLegend({ sector: "b" })).toEqual([]);
    expect(seen).toEqual([]);

    choose(host, "all");
    expect(legendSeries(host)).toEqual(["A", "B"]);
  });
});
