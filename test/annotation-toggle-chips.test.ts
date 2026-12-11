// @vitest-environment jsdom
//
// `annotation_toggles` chips (CONFIG-SPEC "Annotation toggles"): one switch per group carrying the
// swatch of its annotations' kind, drawn by the legend's own swatch code. On screen the chip stands for
// its group, so the group's legend rows leave the live legend; the PNG export, which draws no chips,
// keeps the rows of the groups shown.
import { describe, it, expect, beforeEach } from "vitest";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import { resolveColor } from "../src/engine/palette";
import { TBL } from "../src/engine/theme";

const ROWS: TidyRow[] = ["2000", "2002", "2004", "2006", "2008", "2010", "2012"].flatMap((year, i) => [
  { year, series: "Receipts", value: String(1000 + 60 * i) },
  { year, series: "Refunds", value: String(200 + 15 * i) },
]) as unknown as TidyRow[];

const SPEC = {
  chartType: "line",
  title: "Individual income tax receipts",
  xAxisType: "numeric",
  data: "d.csv",
  columns: { x: "year", value: "value", series: "series" },
  annotations: {
    xAxis: [
      { x: "2001", label: "EGTRRA", color: "teal", toggle: "laws" },
      { x: "2003", label: "JGTRRA key", legend: true, color: "teal", toggle: "laws" },
      { x: "2010", label: "Census year", legend: true },
    ],
    bands: [{ start: "2007", end: "2009", label: "Great Recession", legend: true, toggle: "rec" }],
    points: [{ x: "2006", y: 1180, label: "Peak refunds", color: "red", toggle: "peak" }],
  },
  annotation_toggles: [
    { id: "laws", label: "Changes in law" },
    { id: "rec", label: "Recessions", default: false },
    { id: "peak", label: "Peak" },
  ],
} as unknown as ChartSpec;

beforeEach(() => { document.body.innerHTML = ""; });

const mount = (spec: ChartSpec): HTMLElement => {
  const c = document.createElement("div");
  document.body.appendChild(c);
  mountChart(c, { spec, rows: ROWS, width: 800, height: 400 });
  return c;
};
const chips = (c: HTMLElement): HTMLButtonElement[] => [...c.querySelectorAll<HTMLButtonElement>(".tbl-toggle")];
const chip = (c: HTMLElement, label: string): HTMLButtonElement => chips(c).find((b) => b.textContent === label)!;
const legend = (c: HTMLElement): string => c.querySelector(".figure-legend-slot")!.textContent ?? "";
/** The kinds of drawing primitive in a swatch svg, in order. */
const shapes = (svg: Element | null): string[] => [...(svg?.children ?? [])].map((n) => n.tagName.toLowerCase());

describe("toggle chips", () => {
  it("one switch per group, in group order, in the control row after the selectors", () => {
    const c = mount({ ...SPEC, controls: [{ kind: "range", id: "years", label: "Years" }] } as unknown as ChartSpec);
    const row = c.querySelector(".figure-controls")!;
    const cs = chips(c);
    expect(cs.map((b) => b.textContent)).toEqual(["Changes in law", "Recessions", "Peak"]);
    expect(cs.map((b) => b.getAttribute("role"))).toEqual(["switch", "switch", "switch"]);
    expect(cs.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false", "true"]);
    expect(cs.every((b) => b.tagName === "BUTTON" && b.type === "button")).toBe(true);
    // Selectors first, then the chips.
    const kids = [...row.children];
    expect(kids.findIndex((k) => k.matches('[data-control="years"]'))).toBeLessThan(kids.findIndex((k) => k.matches(".tbl-toggles")));
    // No checkbox look: no drawn box.
    expect(c.querySelector(".tbl-toggle-box")).toBeNull();
  });

  it("each chip carries the swatch of its annotations' kind: a band's block, an xAxis line, a point's dot", () => {
    const c = mount(SPEC);
    const swatch = (label: string): Element | null => chip(c, label).querySelector(".tbl-toggle-swatch svg");
    expect(shapes(swatch("Recessions"))).toEqual(["rect"]);
    expect(shapes(swatch("Changes in law"))).toContain("line");
    expect(shapes(swatch("Changes in law"))).not.toContain("rect");
    expect(shapes(swatch("Peak"))).toEqual(["circle"]);
    // The line and the dot take the annotation's colour.
    expect(swatch("Changes in law")!.querySelector("line")!.getAttribute("style")).toContain(`stroke:${resolveColor("teal")}`);
    expect(swatch("Peak")!.querySelector("circle")!.getAttribute("style")).toContain(`fill:${resolveColor("red")}`);
  });

  it("a group's first band wins over its xAxis lines, and its lines over its points; a point without color is a heading-colour dot", () => {
    const spec = {
      ...SPEC,
      annotations: {
        xAxis: [{ x: "2001", label: "EGTRRA", toggle: "mixed" }],
        bands: [{ start: "2007", end: "2009", label: "Great Recession", toggle: "mixed" }],
        points: [{ x: "2006", y: 1180, label: "Peak refunds", toggle: "mixed" }, { x: "2004", y: 1100, label: "Plain", toggle: "plain" }],
      },
      annotation_toggles: [{ id: "mixed", label: "Mixed" }, { id: "plain", label: "Plain point" }],
    } as unknown as ChartSpec;
    const c = mount(spec);
    expect(shapes(chip(c, "Mixed").querySelector(".tbl-toggle-swatch svg"))).toEqual(["rect"]);
    const dot = chip(c, "Plain point").querySelector(".tbl-toggle-swatch circle")!;
    expect(dot.getAttribute("style")).toContain(`fill:${TBL.color.heading}`);
    expect(chip(c, "Plain point").querySelector(".tbl-toggle-label")!.textContent).toBe("Plain point");
  });

  it("a callout on a series and without color: the chip's dot takes the series' colour, as the callout does", () => {
    const spec = {
      ...SPEC,
      annotations: { points: [{ x: "2006", y: 1180, label: "Peak refunds", series: "Refunds", toggle: "peak" }] },
      annotation_toggles: [{ id: "peak", label: "Peak" }],
    } as unknown as ChartSpec;
    const c = mount(spec);
    const drawn = c.querySelector('.figure-canvas svg path[data-series="Refunds"]')!.getAttribute("stroke")!.toLowerCase();
    expect(drawn).toMatch(/^#/);
    expect(drawn).not.toBe(TBL.color.heading.toLowerCase());
    const fill = chip(c, "Peak").querySelector(".tbl-toggle-swatch circle")!.getAttribute("style")!.toLowerCase();
    expect(fill).toContain(`fill:${drawn}`);
  });

  it("a group whose band draws no row (past a pinned x bound) takes its xAxis line's swatch", () => {
    const spec = {
      ...SPEC,
      xAxisPolicy: { max: 2012 },
      annotations: {
        bands: [{ start: "2015", end: "2016", label: "Later", toggle: "g" }],
        xAxis: [{ x: "2005", label: "Law", color: "teal", toggle: "g" }],
      },
      annotation_toggles: [{ id: "g", label: "Group" }],
    } as unknown as ChartSpec;
    const svg = chip(mount(spec), "Group").querySelector(".tbl-toggle-swatch svg");
    expect(shapes(svg)).toContain("line");
    expect(shapes(svg)).not.toContain("rect");
  });

  it("the swatch is the one the legend draws for the group's annotation", () => {
    const c = mount(SPEC);
    // The export's legend row for the band (checked), and the chip, from one swatch description.
    const svg = buildExportSvg(SPEC, ROWS, { view: { toggles: { rec: true } } });
    /** Each drawing primitive of a swatch, as markup. */
    const prims = (root: Element, sel: string): string[] => [...root.querySelectorAll(sel)].map((n) => n.outerHTML);
    const chipRect = prims(chip(c, "Recessions"), ".tbl-toggle-swatch rect");
    expect(chipRect.length).toBe(1);
    expect(chipRect[0]).toMatch(/fill:#/);
    expect(prims(svg, "g.tbl-icon rect")).toContain(chipRect[0]);
    const chipLine = prims(chip(c, "Changes in law"), ".tbl-toggle-swatch line");
    expect(chipLine.length).toBe(1);
    expect(prims(svg, "g.tbl-icon line")).toContain(chipLine[0]);
  });

  it("a chip toggles its annotations live and in the export", () => {
    const c = mount(SPEC);
    const plot = (): string => c.querySelector(".figure-canvas svg")!.textContent ?? "";
    expect(plot()).toContain("Peak refunds");
    chip(c, "Peak").click();
    expect(chip(c, "Peak").getAttribute("aria-checked")).toBe("false");
    expect(plot()).not.toContain("Peak refunds");
    expect(buildExportSvg(SPEC, ROWS, { view: { toggles: { peak: false } } }).textContent).not.toContain("Peak refunds");
    chip(c, "Recessions").click();
    expect(chip(c, "Recessions").getAttribute("aria-checked")).toBe("true");
    expect(c.querySelector('.figure-canvas svg [data-annotation="__annotation:Great Recession"]')).not.toBeNull();
  });

  it("on screen a toggle group's legend rows give way to its chip; the export keeps them while the group is shown", () => {
    const c = mount(SPEC);
    chip(c, "Recessions").click();
    // Both groups shown: neither group's row is in the live legend; the untoggled row stays.
    expect(legend(c)).not.toContain("Great Recession");
    expect(legend(c)).not.toContain("JGTRRA key");
    expect(legend(c)).toContain("Census year");
    // The export draws the rows of the groups shown.
    const on = buildExportSvg(SPEC, ROWS, { view: { toggles: { rec: true, laws: true } } });
    const onLegend = [...on.querySelectorAll("g.tbl-icon")].length;
    expect(on.textContent).toContain("Great Recession");
    expect(on.textContent).toContain("JGTRRA key");
    expect(on.textContent).toContain("Census year");
    const off = buildExportSvg(SPEC, ROWS, { view: { toggles: { rec: false, laws: false } } });
    expect(off.textContent).not.toContain("Great Recession");
    expect(off.textContent).not.toContain("JGTRRA key");
    expect([...off.querySelectorAll("g.tbl-icon")].length).toBe(onLegend - 2);
  });

  it("a row an untoggled entry also gives stays in the live legend", () => {
    const spec = {
      ...SPEC,
      annotations: {
        bands: [
          { start: "2007", end: "2009", label: "Recession", legend: true, toggle: "rec" },
          { start: "2001", end: "2002", label: "Recession", legend: true },
        ],
      },
      annotation_toggles: [{ id: "rec", label: "Recessions" }],
    } as unknown as ChartSpec;
    expect(legend(mount(spec))).toContain("Recession");
  });

  it("a toggled dashed line keeps no row beside an untoggled solid line of the same label", () => {
    const spec = {
      ...SPEC,
      annotations: {
        xAxis: [
          { x: "2003", label: "Tax law", legend: true, style: "dashed", toggle: "laws" },
          { x: "2010", label: "Tax law", legend: true, style: "solid" },
        ],
      },
      annotation_toggles: [{ id: "laws", label: "Changes in law" }],
    } as unknown as ChartSpec;
    const rows = (root: Element): Element[] => [...root.querySelectorAll(".tbl-legend-item")].filter((b) => b.textContent === "Tax law");
    const c = mount(spec);
    const live = rows(c.querySelector(".figure-legend-slot")!);
    expect(live.length).toBe(1);
    expect(live[0]!.querySelector("line")!.getAttribute("stroke-dasharray")).toBeNull();
    // The export keeps both.
    expect([...buildExportSvg(spec, ROWS).querySelectorAll("text")].filter((n) => n.textContent === "Tax law").length).toBe(2);
  });

  it("a legend left with only toggle rows is not drawn on screen", () => {
    const spec = {
      ...SPEC,
      columns: { x: "year", value: "value" },
      annotations: { bands: [{ start: "2007", end: "2009", label: "Great Recession", legend: true, toggle: "rec" }] },
      annotation_toggles: [{ id: "rec", label: "Recessions" }],
    } as unknown as ChartSpec;
    const rows = ROWS.filter((r) => r.series === "Receipts");
    const c = document.createElement("div");
    document.body.appendChild(c);
    mountChart(c, { spec, rows, width: 800, height: 400 });
    expect(c.querySelector(".figure-legend-slot .tbl-legend")).toBeNull();
    expect(buildExportSvg(spec, rows).textContent).toContain("Great Recession");
  });

  it("a small-multiples figure's live legend gives way to the chips too", () => {
    const spec = {
      ...SPEC,
      columns: { x: "year", value: "value", facet: "series" },
      small_multiples: { mode: "shared" },
    } as unknown as ChartSpec;
    const c = document.createElement("div");
    document.body.appendChild(c);
    mountChart(c, { spec, rows: ROWS, width: 800, height: 400 });
    expect(c.querySelector(".figure-grid")).not.toBeNull();
    expect(chips(c).length).toBe(3);
    expect(legend(c)).toContain("Census year");
    expect(legend(c)).not.toContain("JGTRRA key");
  });
});
