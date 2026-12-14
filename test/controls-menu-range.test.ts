// @vitest-environment jsdom
//
// Explorer `controls`, kinds `menu` and `range` (CONFIG-SPEC "Explorer controls (`controls`)"). A menu
// option filters the rows by `column` and merges its `patch` into the spec; a range keeps the rows whose
// x year lies in [from, to], drops or clips the x annotations outside them, and the value axis fits the
// rows drawn. Each behaviour is checked on the live card and in the PNG export (buildExportSvg).
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...m, exportChartPng: vi.fn(async () => {}) };
});

import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { applyControls, validateControls, rangeYears, resolveRange } from "../src/spec/controls";
import { applyViewState, defaultViewState } from "../src/spec/view-state";
import { formatYearLabel, yearRangeLabel } from "../src/spec/title";
import { validateSpec, validateChart } from "../src/spec/validate";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import { renderChart } from "../src/engine/index";
import { rowsToCsv } from "../src/data/csv-browser";

afterEach(() => {
  document.body.replaceChildren();
});

/** Annual rows 1990-2020, value = year - 1990 (so the full data max is 30). */
const YEAR_ROWS: TidyRow[] = Array.from({ length: 31 }, (_, i) => ({
  time: String(1990 + i),
  value: String(i),
})) as unknown as TidyRow[];

const RANGE_SPEC = {
  chartType: "line",
  title: "Spending, {years}",
  subtitle: "Billions of dollars",
  xAxisType: "temporal",
  data: "d.csv",
  controls: [{ kind: "range", id: "years", label: "Years" }],
} as unknown as ChartSpec;

/** Rows tagged by measure: `level` 100-130, `share` 1-3. */
const MEASURE_ROWS: TidyRow[] = ["2020", "2021", "2022"].flatMap((time, i) => [
  { time, measure: "level", value: String(100 + 15 * i) },
  { time, measure: "share", value: String(1 + i) },
]) as unknown as TidyRow[];

const MENU_SPEC = {
  chartType: "line",
  title: "Revenue, {measure}",
  subtitle: "Billions of dollars",
  note: "Base note.",
  xAxisType: "temporal",
  data: "d.csv",
  controls: [
    {
      kind: "menu",
      id: "measure",
      label: "Measure",
      column: "measure",
      options: [
        { id: "level", label: "Dollars" },
        { id: "pct", label: "Percent of GDP", column_value: "share", patch: { value_suffix: "%", subtitle: "Percent of GDP", note: "Share note." } },
      ],
    },
  ],
} as unknown as ChartSpec;

type Scaled = Element & { scale: (n: string) => { domain: unknown[] } | undefined };
const plotSvgs = (root: Element): Scaled[] =>
  Array.from(root.querySelectorAll("svg")).filter(
    (s) => typeof (s as unknown as Scaled).scale === "function" && (s as unknown as Scaled).scale("y") != null,
  ) as unknown as Scaled[];
const yDomain = (svg: Scaled): number[] => svg.scale("y")!.domain as number[];
const xYears = (svg: Scaled): number[] => (svg.scale("x")!.domain as Date[]).map((d) => d.getFullYear());
const yTicks = (root: Element): string[] =>
  Array.from(root.querySelectorAll("g.tbl-y-tick-label text")).map((t) => t.textContent ?? "");

function mount(spec: ChartSpec, rows: TidyRow[]): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  mountChart(host, { spec, rows, width: 700, height: 400 });
  return host;
}
/** The live chart's plot svg. */
const liveSvg = (host: HTMLElement): Scaled => plotSvgs(host.querySelector(".figure-canvas")!)[0]!;
/** The control row's menu widgets (button + popover), in order. */
const widgets = (host: HTMLElement): HTMLElement[] =>
  Array.from(host.querySelectorAll<HTMLElement>(".figure-controls .inline-select-wrap"));
/** Pick option `id` in widget `w` by clicking it. */
function pick(w: HTMLElement, id: string): void {
  w.querySelector<HTMLButtonElement>(".inline-select")!.click();
  const li = w.querySelector<HTMLElement>(`li[data-id="${id}"]`);
  expect(li, `option ${id}`).not.toBeNull();
  li!.click();
}
const optionIds = (w: HTMLElement): string[] =>
  Array.from(w.querySelectorAll<HTMLElement>("li[role=option]")).map((li) => li.dataset.id!);

describe("menu", () => {
  it("an option's patch changes the drawn tick suffix, subtitle and note, live and in the export", () => {
    const host = mount(MENU_SPEC, MEASURE_ROWS);
    expect(host.querySelector(".figure-control-label")!.textContent).toBe("Measure");
    expect(host.querySelector(".figure-subtitle")!.textContent).toBe("Billions of dollars");
    expect(yTicks(host).some((t) => t.endsWith("%"))).toBe(false);
    const [menu] = widgets(host);
    pick(menu!, "pct");
    expect(host.querySelector(".figure-subtitle")!.textContent).toBe("Percent of GDP");
    expect(host.querySelector(".figure-note, .figure-source-line")!.textContent).toContain("Share note.");
    const live = yTicks(host);
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((t) => t.endsWith("%"))).toBe(true);
    // The title token prints the option's label.
    expect(host.querySelector(".figure-title")!.textContent).toBe("Revenue, Percent of GDP");
    // Download image hands the export the pick on screen.
    vi.mocked(exportChartPng).mockClear();
    host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
    expect(vi.mocked(exportChartPng).mock.calls[0]![2]!.view!.controls).toMatchObject({ measure: "pct" });

    const svg = buildExportSvg(MENU_SPEC, MEASURE_ROWS, { view: { controls: { measure: "pct" } } });
    expect(svg.textContent).toContain("Percent of GDP");
    expect(svg.textContent).toContain("Share note.");
    expect(svg.textContent).toContain("Revenue, Percent of GDP");
    expect(yTicks(svg).every((t) => t.endsWith("%"))).toBe(true);
    // At the default (first option) the export has neither.
    const off = buildExportSvg(MENU_SPEC, MEASURE_ROWS);
    expect(off.textContent).toContain("Revenue, Dollars");
    expect(yTicks(off).some((t) => t.endsWith("%"))).toBe(false);
  });

  it("with `column`, draws only the chosen option's rows (column_value, else id), and the value axis fits them", () => {
    const level = applyControls(MENU_SPEC, MEASURE_ROWS, { controls: { measure: "level" } });
    expect(level.rows.map((r) => r.measure)).toEqual(["level", "level", "level"]);
    const pct = applyControls(MENU_SPEC, MEASURE_ROWS, { controls: { measure: "pct" } });
    expect(pct.rows.map((r) => r.value)).toEqual(["1", "2", "3"]);
    // A missing id draws the default (here the first option); an unknown one too.
    expect(applyControls(MENU_SPEC, MEASURE_ROWS, {}).rows).toEqual(level.rows);
    expect(applyControls(MENU_SPEC, MEASURE_ROWS, { controls: { measure: "nope" } }).rows).toEqual(level.rows);
    // The match is exact: a blank cell, or one with spaces, is not kept.
    const loose = [...MEASURE_ROWS, { time: "2020", measure: "", value: "7" }, { time: "2020", measure: " level", value: "7" }] as unknown as TidyRow[];
    expect(applyControls(MENU_SPEC, loose, { controls: { measure: "level" } }).rows).toEqual(level.rows);

    const host = mount(MENU_SPEC, MEASURE_ROWS);
    expect(yDomain(liveSvg(host))[1]).toBeGreaterThanOrEqual(130);
    pick(widgets(host)[0]!, "pct");
    const liveY = yDomain(liveSvg(host));
    expect(liveY[1]).toBeLessThan(10);
    const exportY = yDomain(plotSvgs(buildExportSvg(MENU_SPEC, MEASURE_ROWS, { view: { controls: { measure: "pct" } } }))[0]!);
    expect(exportY).toEqual(liveY);
  });

  it("a patch's color_scale replaces the chart's scale, or the map's when the map has one", () => {
    const base = {
      ...MENU_SPEC,
      color_scale: { hue: "blue" },
      controls: [{ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A" }, { id: "b", label: "B", patch: { color_scale: { hue: "red", classes: 4 } } }] }],
    } as unknown as ChartSpec;
    expect(applyControls(base, MEASURE_ROWS, { controls: { m: "b" } }).spec.color_scale).toEqual({ hue: "red", classes: 4 });
    expect(applyControls(base, MEASURE_ROWS, { controls: { m: "a" } }).spec.color_scale).toEqual({ hue: "blue" });
    const onMap = { ...base, map: { color_scale: { hue: "green" } } } as unknown as ChartSpec;
    const out = applyControls(onMap, MEASURE_ROWS, { controls: { m: "b" } }).spec;
    expect(out.map!.color_scale).toEqual({ hue: "red", classes: 4 });
    expect(out.color_scale).toEqual({ hue: "blue" });
  });

  it("a menu without column or patch, at its default, returns the spec and rows themselves", () => {
    const spec = { ...MENU_SPEC, title: "Plain", controls: [{ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A" }] }] } as unknown as ChartSpec;
    const out = applyControls(spec, MEASURE_ROWS, defaultViewState(spec));
    expect(out.spec).toBe(spec);
    expect(out.rows).toBe(MEASURE_ROWS);
  });

  it("does not read state.selections", () => {
    const state = { controls: { measure: "pct" } };
    Object.defineProperty(state, "selections", { get: () => { throw new Error("read selections"); } });
    expect(() => applyControls(MENU_SPEC, MEASURE_ROWS, state)).not.toThrow();
    expect(() => applyControls(RANGE_SPEC, YEAR_ROWS, state)).not.toThrow();
  });
});

describe("range", () => {
  it("[2000, 2005] draws the x domain 2000-2005 and refits y to those rows, live and export", () => {
    const view = { controls: { years: ["2000", "2005"] as [string, string] } };
    const exported = plotSvgs(buildExportSvg(RANGE_SPEC, YEAR_ROWS, { view }))[0]!;
    expect(xYears(exported)).toEqual([2000, 2005]);
    expect(yDomain(exported)[1]).toBeLessThan(30);
    expect(yDomain(exported)[1]).toBeGreaterThanOrEqual(15);

    const host = mount(RANGE_SPEC, YEAR_ROWS);
    expect(xYears(liveSvg(host))).toEqual([1990, 2020]);
    expect(yDomain(liveSvg(host))[1]).toBeGreaterThanOrEqual(30);
    // A pick redraws both menus, so each is found afresh.
    pick(widgets(host)[0]!, "2000");
    pick(widgets(host)[1]!, "2005");
    expect(xYears(liveSvg(host))).toEqual([2000, 2005]);
    expect(yDomain(liveSvg(host))).toEqual(yDomain(exported));
  });

  it("a one-year range draws a point", () => {
    const view = { controls: { years: ["2003", "2003"] as [string, string] } };
    const { rows } = applyViewState(RANGE_SPEC, YEAR_ROWS, view);
    expect(rows.map((r) => r.time)).toEqual(["2003"]);
    const svg = buildExportSvg(RANGE_SPEC, YEAR_ROWS, { view });
    const plot = plotSvgs(svg)[0]!;
    expect(xYears(plot)).toEqual([2003, 2003]);
    // A line's lone point draws as a dot (marks/line.ts lonePoints).
    expect(plot.querySelectorAll(".tbl-lone-point circle").length).toBe(1);
    const twoYears = plotSvgs(buildExportSvg(RANGE_SPEC, YEAR_ROWS, { view: { controls: { years: ["2003", "2004"] } } }))[0]!;
    expect(twoYears.querySelector(".tbl-lone-point")).toBeNull();
    expect(svg.textContent).toContain("Spending, 2003");
  });

  it("a numeric line asked for years around a single x draws that point", () => {
    const spec = { ...RANGE_SPEC, xAxisType: "numeric" } as unknown as ChartSpec;
    const rows = [{ time: "2000", value: "1" }, { time: "2010", value: "2" }] as unknown as TidyRow[];
    const view = { controls: { years: ["2000", "2005"] as [string, string] } };
    // To 2005 is as near 2000 as 2010, and a tied To moves earlier: the range is 2000 alone, which
    // pins nothing (min would equal max).
    expect(resolveRange(spec, rows, view)).toMatchObject({ from: 2000, to: 2000 });
    expect(applyControls(spec, rows, view).spec.xAxisPolicy).toBeUndefined();
    const plot = plotSvgs(buildExportSvg(spec, rows, { view }))[0]!;
    expect(plot.querySelectorAll(".tbl-lone-point circle").length).toBe(1);
  });

  it("an area chart left with a single x draws a dot on top of each band, tagged with its series", () => {
    const area = { ...RANGE_SPEC, chartType: "area" } as unknown as ChartSpec;
    const rows = YEAR_ROWS.flatMap((r) => [{ ...r, series: "A" }, { ...r, series: "B" }]) as unknown as TidyRow[];
    const view = { controls: { years: ["2003", "2003"] as [string, string] } };
    expect(applyControls(area, rows, view).spec.points).toBe(true);
    expect(applyControls(area, rows, { controls: { years: ["2003", "2004"] } }).spec.points).toBeUndefined();
    const svg = buildExportSvg(area, rows, { view });
    const dots = Array.from(plotSvgs(svg)[0]!.querySelectorAll(".tbl-area-point circle"));
    expect(dots.map((d) => d.getAttribute("data-series"))).toEqual(["A", "B"]);
    // Stacked: B's dot sits above A's.
    expect(Number(dots[1]!.getAttribute("cy"))).toBeLessThan(Number(dots[0]!.getAttribute("cy")));
    const host = mount(area, rows);
    pick(widgets(host)[0]!, "2003");
    pick(widgets(host)[1]!, "2003");
    expect(host.querySelectorAll(".figure-canvas .tbl-area-point circle").length).toBe(2);
  });

  it("{years} prints the range, the full span by default, as tooltip_x_format draws the years", () => {
    expect(applyControls(RANGE_SPEC, YEAR_ROWS, { controls: { years: ["2000", "2005"] } }).spec.title).toBe("Spending, 2000-2005");
    expect(applyControls(RANGE_SPEC, YEAR_ROWS, {}).spec.title).toBe("Spending, 1990-2020");
    const fy = { ...RANGE_SPEC, tooltip_x_format: "FY%Y" } as ChartSpec;
    expect(applyControls(fy, YEAR_ROWS, { controls: { years: ["1995", "2020"] } }).spec.title).toBe("Spending, FY1995-2020");
    const host = mount(RANGE_SPEC, YEAR_ROWS);
    expect(host.querySelector(".figure-title")!.textContent).toBe("Spending, 1990-2020");
    pick(widgets(host)[0]!, "2000");
    expect(host.querySelector(".figure-title")!.textContent).toBe("Spending, 2000-2020");
  });

  it("formatYearLabel applies only %Y, %y and %%; anything else prints the bare year", () => {
    expect(formatYearLabel(2005, undefined)).toBe("2005");
    expect(formatYearLabel(2005, "FY%Y")).toBe("FY2005");
    expect(formatYearLabel(2005, "'%y")).toBe("'05");
    expect(formatYearLabel(2005, "%Y%%")).toBe("2005%");
    expect(formatYearLabel(2005, "%b %Y")).toBe("2005");
    expect(yearRangeLabel(1995, 2025, "FY%Y")).toBe("FY1995-2025");
    expect(yearRangeLabel(1995, 2025, undefined)).toBe("1995-2025");
    expect(yearRangeLabel(2003, 2003, "FY%Y")).toBe("FY2003");
  });

  it("To never offers a year below From; picking From past To moves To up", () => {
    const host = mount(RANGE_SPEC, YEAR_ROWS);
    let [from, to] = widgets(host);
    expect(optionIds(from!)).toEqual(YEAR_ROWS.map((r) => r.time));
    pick(to!, "2005");
    [from, to] = widgets(host);
    pick(from!, "2010");
    [from, to] = widgets(host);
    expect(optionIds(to!)[0]).toBe("2010");
    expect(to!.querySelector<HTMLInputElement>("input[role=combobox]")!.value).toBe("2010");
    expect(xYears(liveSvg(host))).toEqual([2010, 2010]);
  });

  it("a recession band past the range is dropped and a straddling band clipped, so the axis stays on the range, live and PNG", () => {
    const spec = {
      ...RANGE_SPEC,
      annotations: {
        bands: [
          { start: "2008", end: "2009", label: "Great Recession" },
          { start: "1998", end: "2001", label: "Dot-com" },
        ],
        xAxis: [{ x: "2012", label: "Law" }, { x: "2003", label: "Kept" }],
        points: [{ x: "1995", y: 5, label: "Early" }, { x: "2004", y: 14, label: "Inside" }],
      },
    } as unknown as ChartSpec;
    const view = { controls: { years: ["2000", "2005"] as [string, string] } };
    const applied = applyViewState(spec, YEAR_ROWS, view).spec;
    expect(applied.annotations!.bands).toEqual([{ start: "2000", end: "2001", label: "Dot-com" }]);
    expect(applied.annotations!.xAxis).toEqual([{ x: "2003", label: "Kept" }]);
    expect(applied.annotations!.points).toEqual([{ x: "2004", y: 14, label: "Inside" }]);
    // Filtering the rows alone, the annotations would widen the axis on both sides.
    expect(xYears(plotSvgs(buildExportSvg({ ...spec, controls: undefined } as ChartSpec, YEAR_ROWS.slice(10, 16)))[0]!)).toEqual([1995, 2012]);

    const svg = buildExportSvg(spec, YEAR_ROWS, { view });
    expect(xYears(plotSvgs(svg)[0]!)).toEqual([2000, 2005]);
    expect(svg.textContent).not.toContain("Great Recession");
    expect(svg.textContent).toContain("Dot-com");

    const host = mount(spec, YEAR_ROWS);
    expect(host.textContent).toContain("Great Recession");
    pick(widgets(host)[0]!, "2000");
    pick(widgets(host)[1]!, "2005");
    expect(xYears(liveSvg(host))).toEqual([2000, 2005]);
    expect(host.querySelector(".figure-canvas")!.textContent).not.toContain("Great Recession");
    expect(host.querySelector(".figure-canvas")!.textContent).toContain("Dot-com");
  });

  it("on a numeric line x, the range pins xAxisPolicy.min/max (within the author's), except when min would equal max", () => {
    const spec = { ...RANGE_SPEC, xAxisType: "numeric" } as unknown as ChartSpec;
    expect(applyControls(spec, YEAR_ROWS, { controls: { years: ["2000", "2005"] } }).spec.xAxisPolicy).toEqual({ min: 2000, max: 2005 });
    const bounded = { ...spec, xAxisPolicy: { min: 2002 } } as unknown as ChartSpec;
    expect(applyControls(bounded, YEAR_ROWS, { controls: { years: ["2000", "2005"] } }).spec.xAxisPolicy).toEqual({ min: 2002, max: 2005 });
    expect(applyControls(spec, YEAR_ROWS, { controls: { years: ["2003", "2003"] } }).spec.xAxisPolicy).toBeUndefined();
    const plot = plotSvgs(buildExportSvg(spec, YEAR_ROWS, { view: { controls: { years: ["2000", "2005"] } } }))[0]!;
    expect(plot.scale("x")!.domain).toEqual([2000, 2005]);
  });

  it("rangeYears lists each x year once, in order; quarterly rows by their year", () => {
    expect(rangeYears(RANGE_SPEC, YEAR_ROWS)).toEqual(YEAR_ROWS.map((r) => Number(r.time)));
    // A numeric x's value rounded down; a range keeps the rows whose value lies within it.
    const n = { ...RANGE_SPEC, xAxisType: "numeric", chartType: "scatter" } as unknown as ChartSpec;
    const nRows = ["2000.5", "2001", "2002.25"].map((time) => ({ time, value: "1" })) as unknown as TidyRow[];
    expect(rangeYears(n, nRows)).toEqual([2000, 2001, 2002]);
    // No pick: every row; the pin reaches the fractional x in the last year.
    const all = applyControls(n, nRows, {});
    expect(all.rows).toEqual(nRows);
    expect(all.spec.xAxisPolicy).toEqual({ min: 2000, max: 2002.25 });
    // A one-year pick of an offered year keeps that year's rows, 2000.5 among them.
    const one = applyControls(n, [{ time: "2000", value: "1" }, ...nRows] as unknown as TidyRow[], { controls: { years: ["2000", "2000"] } });
    expect(one.rows.map((r) => r.time)).toEqual(["2000", "2000.5"]);
    expect(one.spec.xAxisPolicy).toEqual({ min: 2000, max: 2000.5 });
    expect(applyControls(n, nRows, { controls: { years: ["2000", "2001"] } }).rows.map((r) => r.time)).toEqual(["2000.5", "2001"]);
    const q = { ...RANGE_SPEC, xAxisType: "quarterly" } as unknown as ChartSpec;
    const qRows = ["2000Q1", "2000Q2", "2001Q4", "2003Q1"].map((time, i) => ({ time, value: String(i) })) as unknown as TidyRow[];
    expect(rangeYears(q, qRows)).toEqual([2000, 2001, 2003]);
    expect(applyControls(q, qRows, { controls: { years: ["2000", "2001"] } }).rows.map((r) => r.time)).toEqual(["2000Q1", "2000Q2", "2001Q4"]);
  });

  it("the Data button serves the rows drawn", async () => {
    const host = mount(RANGE_SPEC, YEAR_ROWS);
    pick(widgets(host)[0]!, "2015");
    const blobs: Blob[] = [];
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = ((b: Blob) => { blobs.push(b); return "blob:x"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    try {
      host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    }
    expect(await Promise.all(blobs.map((b) => b.text()))).toEqual([rowsToCsv(YEAR_ROWS.slice(25))]);
  });
});

describe("controls with a filtering title selector: the value axis fits the rows drawn", () => {
  const ROWS = ["2000", "2001", "2002"].flatMap((time, i) => [
    { time, unit: "small", value: String(1 + i) },
    { time, unit: "big", value: String(100 + i) },
  ]) as unknown as TidyRow[];
  const SELECTOR = {
    chartType: "line",
    title: "By {unit}",
    xAxisType: "temporal",
    data: "d.csv",
    title_selectors: { unit: { column: "unit", options: [{ id: "small" }, { id: "big" }] } },
  } as unknown as ChartSpec;
  const WITH_CONTROLS = {
    ...SELECTOR,
    controls: [{ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A" }] }],
  } as unknown as ChartSpec;
  const OPTS = { width: 700, height: 400, document } as const;

  it("without controls the axis fits every option (unchanged)", () => {
    const y = yDomain(renderChart(SELECTOR, ROWS, { ...OPTS, selections: { unit: "small" } }).svg as unknown as Scaled);
    expect(y[1]).toBeGreaterThanOrEqual(102);
  });

  it("with controls the axis fits the active selection, and follows it", () => {
    const small = yDomain(renderChart(WITH_CONTROLS, ROWS, { ...OPTS, selections: { unit: "small" } }).svg as unknown as Scaled);
    expect(small[1]).toBeLessThan(10);
    const big = yDomain(renderChart(WITH_CONTROLS, ROWS, { ...OPTS, selections: { unit: "big" } }).svg as unknown as Scaled);
    expect(big[1]).toBeGreaterThanOrEqual(102);
    // Same spec and rows again: not served from a cache.
    const again = yDomain(renderChart(WITH_CONTROLS, ROWS, { ...OPTS, selections: { unit: "small" } }).svg as unknown as Scaled);
    expect(again).toEqual(small);
    const exported = yDomain(plotSvgs(buildExportSvg(WITH_CONTROLS, ROWS, { selections: { unit: "small" } }))[0]!);
    expect(exported).toEqual(small);
  });

  it("on small multiples too, shared and per-pane", () => {
    const paneRows = ROWS.flatMap((r) => [{ ...r, p: "P" }, { ...r, p: "Q" }]) as unknown as TidyRow[];
    for (const mode of ["shared", "per-pane"] as const) {
      const sm = { ...WITH_CONTROLS, columns: { facet: "p" }, small_multiples: { columns: 2, mode } } as unknown as ChartSpec;
      const svg = buildExportSvg(sm, paneRows, { selections: { unit: "small" } });
      const ys = plotSvgs(svg).map(yDomain);
      expect(ys.length).toBe(2);
      for (const y of ys) expect(y[1], mode).toBeLessThan(10);
      const without = buildExportSvg({ ...sm, controls: undefined } as ChartSpec, paneRows, { selections: { unit: "small" } });
      for (const y of plotSvgs(without).map(yDomain)) expect(y[1], mode).toBeGreaterThanOrEqual(102);
    }
  });
});

describe("validateControls", () => {
  const errs = (spec: unknown): string[] => validateControls(spec as ChartSpec);
  const menu = (extra: Record<string, unknown> = {}) => ({ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A" }], ...extra });

  it("accepts a valid menu and range", () => {
    expect(validateSpec(MENU_SPEC).errors).toEqual([]);
    expect(validateSpec({ ...RANGE_SPEC, controls: [{ kind: "range", id: "years", label: "Years", default: [2000, "2005"] }] }).errors).toEqual([]);
  });

  it("an id outside letters, digits, _ and -, and a menu with no options (the schema)", () => {
    expect(validateSpec({ ...RANGE_SPEC, controls: [menu({ id: "a b" })] }).valid).toBe(false);
    expect(validateSpec({ ...RANGE_SPEC, controls: [menu({ options: [] })] }).valid).toBe(false);
    expect(validateSpec({ ...RANGE_SPEC, controls: [menu({ id: "a_b-2" })] }).valid).toBe(true);
  });

  it("duplicate ids", () => {
    expect(errs({ ...RANGE_SPEC, controls: [menu(), menu()] })).toEqual([`controls[1].id "m" is already the id of controls[0]`]);
  });

  it("an id that is also a title_selectors key", () => {
    const spec = { ...RANGE_SPEC, title: "{m} {years}", title_selectors: { m: { options: [{ id: "x" }] } }, controls: [menu()] };
    expect(errs(spec)).toEqual([`controls[0].id "m" is also a title_selectors key`]);
  });

  it("range on a categorical x, or a chart with no x-axis", () => {
    expect(errs({ ...RANGE_SPEC, xAxisType: "categorical" })).toEqual([
      `controls[0]: a range control needs a numeric, temporal or quarterly x-axis (xAxisType is "categorical")`,
    ]);
    const { xAxisType: _x, ...noX } = RANGE_SPEC as unknown as Record<string, unknown>;
    expect(errs(noX)).toEqual([`controls[0]: a range control needs a numeric, temporal or quarterly x-axis (xAxisType is not set)`]);
    expect(validateSpec({ ...RANGE_SPEC, xAxisType: "categorical" }).errors).toContain(
      `controls[0]: a range control needs a numeric, temporal or quarterly x-axis (xAxisType is "categorical")`,
    );
  });

  it("a range default that is not two whole years, from before to", () => {
    const at = (d: unknown) => errs({ ...RANGE_SPEC, controls: [{ kind: "range", id: "years", label: "Y", default: d }] });
    expect(at(["2000", "1999"])).toEqual([`controls[0].default: from (2000) is after to (1999)`]);
    expect(at(["2000-06-01", "2005"])).toEqual([`controls[0].default: "2000-06-01" is not a year`]);
    expect(at([2000, 2000])).toEqual([]);
  });

  it("an option patch key outside the six (the schema rejects it too)", () => {
    const bad = { ...RANGE_SPEC, controls: [menu({ options: [{ id: "a", label: "A", patch: { title: "X" } }] })] };
    expect(errs(bad)).toEqual([
      `controls[0].options[0].patch.title: a menu patch may set only subtitle, note, value_prefix, value_suffix, value_format, color_scale`,
    ]);
    expect(validateSpec(bad).valid).toBe(false);
  });

  it("a default not among the options, and a repeated option id", () => {
    expect(errs({ ...RANGE_SPEC, controls: [menu({ default: "z" })] })).toEqual([`controls[0].default "z" is not one of its options' ids`]);
    expect(errs({ ...RANGE_SPEC, controls: [menu({ options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] })] })).toEqual([
      `controls[0].options[1].id "a" is already the id of options[0]`,
    ]);
  });
});

describe("range bounds: one rule for the menus and the drawing (resolveRange)", () => {
  /** Biennial rows, 1996-2010. */
  const BIENNIAL = Array.from({ length: 8 }, (_, i) => ({ time: String(1996 + 2 * i), value: String(i) })) as unknown as TidyRow[];
  const withDefault = (d: unknown): ChartSpec =>
    ({ ...RANGE_SPEC, controls: [{ kind: "range", id: "years", label: "Years", default: d }] }) as unknown as ChartSpec;
  const labels = (host: HTMLElement): string[] =>
    widgets(host).map((w) => w.querySelector<HTMLInputElement>("input[role=combobox]")!.value);

  it("a default between the data's years snaps to them; the menus, the title and the drawing agree", () => {
    const spec = withDefault([1995, 2007]);
    // 1995 lies before the data, so From takes its first year; 2007 is a tie and To moves earlier.
    expect(resolveRange(spec, BIENNIAL, defaultViewState(spec))).toMatchObject({ from: 1996, to: 2006 });
    const host = mount(spec, BIENNIAL);
    expect(labels(host)).toEqual(["1996", "2006"]);
    expect(xYears(liveSvg(host))).toEqual([1996, 2006]);
    expect(host.querySelector(".figure-title")!.textContent).toBe("Spending, 1996-2006");
    const exported = buildExportSvg(spec, BIENNIAL);
    expect(xYears(plotSvgs(exported)[0]!)).toEqual([1996, 2006]);
    expect(exported.textContent).toContain("Spending, 1996-2006");
  });

  it("a default wholly outside the data draws every year", () => {
    const spec = withDefault([1980, 1990]);
    expect(resolveRange(spec, BIENNIAL, defaultViewState(spec))).toMatchObject({ from: 1996, to: 2010 });
    expect(applyControls(spec, BIENNIAL, defaultViewState(spec)).rows).toEqual(BIENNIAL);
    expect(labels(mount(spec, BIENNIAL))).toEqual(["1996", "2010"]);
  });

  it("the menus list the years of the rows the menus leave, and follow a menu pick", () => {
    const rows = [
      ...["2000", "2001", "2002"].map((time) => ({ time, src: "a", value: "1" })),
      ...["2010", "2011"].map((time) => ({ time, src: "b", value: "2" })),
    ] as unknown as TidyRow[];
    const spec = {
      ...RANGE_SPEC,
      controls: [
        { kind: "menu", id: "src", label: "Source", column: "src", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
        { kind: "range", id: "years", label: "Years" },
      ],
    } as unknown as ChartSpec;
    expect(resolveRange(spec, rows, { controls: { src: "b" } })!.years).toEqual([2010, 2011]);
    const host = mount(spec, rows);
    expect(optionIds(widgets(host)[1]!)).toEqual(["2000", "2001", "2002"]);
    pick(widgets(host)[0]!, "b");
    expect(optionIds(widgets(host)[1]!)).toEqual(["2010", "2011"]);
    expect(labels(host).slice(1)).toEqual(["2010", "2011"]);
    expect(xYears(liveSvg(host))).toEqual([2010, 2011]);
  });

  it("a chart takes one range control", () => {
    const two = { ...RANGE_SPEC, controls: [{ kind: "range", id: "a", label: "A" }, { kind: "range", id: "b", label: "B" }] };
    expect(validateControls(two as unknown as ChartSpec)).toEqual([`controls[1]: a chart takes one range control, and controls[0] is one`]);
  });
});

describe("menu: more patch keys, data checks, ids and teardown", () => {
  const patched = (patch: Record<string, unknown>): ChartSpec =>
    ({
      ...MENU_SPEC,
      controls: [{ kind: "menu", id: "measure", label: "M", column: "measure", options: [{ id: "level", label: "L" }, { id: "share", label: "S", patch }] }],
    }) as unknown as ChartSpec;

  it("patch value_prefix changes the drawn ticks, live and in the export", () => {
    const spec = patched({ value_prefix: "$" });
    const host = mount(spec, MEASURE_ROWS);
    expect(yTicks(host).some((t) => t.startsWith("$"))).toBe(false);
    pick(widgets(host)[0]!, "share");
    const live = yTicks(host);
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((t) => t.startsWith("$"))).toBe(true);
    expect(yTicks(buildExportSvg(spec, MEASURE_ROWS, { view: { controls: { measure: "share" } } }))).toEqual(live);
    expect(yTicks(buildExportSvg(spec, MEASURE_ROWS)).some((t) => t.startsWith("$"))).toBe(false);
  });

  it("patch value_format changes a dumbbell's gap label, live and in the export", () => {
    const spec = {
      chartType: "dumbbell",
      title: "Rates",
      xAxisType: "categorical",
      orientation: "horizontal",
      columns: { category: "group", series: "measure", value: "rate" },
      value_format: { decimals: 1, suffix: "%" },
      gap_annotation: { series_a: "static", series_b: "collected" },
      data: "d.csv",
      controls: [{ kind: "menu", id: "fmt", label: "Format", options: [{ id: "pct", label: "Percent" }, { id: "pts", label: "Points", patch: { value_format: { decimals: 2, suffix: " pts" } } }] }],
    } as unknown as ChartSpec;
    const rows = [
      { group: "Q5", measure: "static", rate: "34.9" },
      { group: "Q5", measure: "collected", rate: "32.6" },
    ] as unknown as TidyRow[];
    const gap = (root: Element): string[] => Array.from(root.querySelectorAll("g.tbl-dumbbell-gap text")).map((t) => t.textContent ?? "");
    const host = mount(spec, rows);
    expect(gap(host)).toEqual(["Δ2.3%"]);
    pick(widgets(host)[0]!, "pts");
    expect(gap(host)).toEqual(["Δ2.30 pts"]);
    expect(gap(buildExportSvg(spec, rows, { view: { controls: { fmt: "pts" } } }))).toEqual(["Δ2.30 pts"]);
    expect(gap(buildExportSvg(spec, rows))).toEqual(["Δ2.3%"]);
  });

  it("an empty column_value is refused", () => {
    expect(validateControls(patched({}) as ChartSpec)).toEqual([]);
    const spec = { ...MENU_SPEC, controls: [{ kind: "menu", id: "m", label: "M", column: "measure", options: [{ id: "a", label: "A", column_value: "" }] }] };
    expect(validateControls(spec as unknown as ChartSpec)).toEqual([`controls[0].options[0].column_value is empty: a blank cell matches no option`]);
  });

  it("with the data: `column` must be a column, and every option's value a cell in it", () => {
    expect(validateChart(MENU_SPEC, MEASURE_ROWS).errors).toEqual([]);
    const typo = { ...MENU_SPEC, controls: [{ ...MENU_SPEC.controls![0]!, column: "measur" }] };
    expect(validateChart(typo, MEASURE_ROWS).errors).toContain(`controls[0].column names column "measur", which the data does not have`);
    const missing = {
      ...MENU_SPEC,
      controls: [{ kind: "menu", id: "measure", label: "M", column: "measure", options: [{ id: "level", label: "L" }, { id: "gdp", label: "G" }] }],
    };
    expect(validateChart(missing, MEASURE_ROWS).errors).toContain(
      `controls[0].options name value ["gdp"] not found in column "measure" (data values: ["level","share"])`,
    );
  });

  it("control ids `__proto__` and `constructor` are ordinary ids", () => {
    const spec = {
      ...MENU_SPEC,
      title: "{__proto__} / {constructor}",
      controls: [
        { kind: "menu", id: "__proto__", label: "P", options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] },
        { kind: "menu", id: "constructor", label: "C", options: [{ id: "u", label: "U" }, { id: "v", label: "V" }] },
      ],
    } as unknown as ChartSpec;
    const defaults = defaultViewState(spec);
    expect(Object.hasOwn(defaults.controls!, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(defaults.controls)).toBe(Object.prototype);
    expect(applyControls(spec, MEASURE_ROWS, defaults).spec.title).toBe("X / U");
    expect(applyControls(spec, MEASURE_ROWS, {}).spec.title).toBe("X / U");
    const host = mount(spec, MEASURE_ROWS);
    pick(widgets(host)[0]!, "y");
    pick(widgets(host)[1]!, "v");
    expect(host.querySelector(".figure-title")!.textContent).toBe("Y / V");
    expect(buildExportSvg(spec, MEASURE_ROWS, { view: { controls: JSON.parse('{"__proto__": "y"}') } }).textContent).toContain("Y / U");
  });

  it("teardown closes an open control menu, and a later blur commits nothing", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onRender = vi.fn();
    const handle = mountChart(host, { spec: RANGE_SPEC, rows: YEAR_ROWS, width: 700, height: 400, onRender });
    const w = widgets(host)[0]!;
    w.querySelector<HTMLElement>(".inline-select")!.click();
    const popover = w.querySelector<HTMLElement>(".inline-select-popover")!;
    const input = w.querySelector<HTMLInputElement>("input[role=combobox]")!;
    expect(popover.hidden).toBe(false);
    handle();
    expect(popover.hidden).toBe(true);
    expect(input.getAttribute("aria-expanded")).toBe("false");
    onRender.mockClear();
    input.value = "2005";
    input.blur();
    expect(onRender).not.toHaveBeenCalled();
  });
});
