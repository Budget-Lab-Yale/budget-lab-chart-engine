// @vitest-environment jsdom
//
// `small_multiples.x_range: per-pane` draws each pane over its own x range, where by default the
// panes on a continuous x-axis share the union of their ranges (test/facet-shared-x.test.ts). Checked
// in both modes, on the drawn scale of each pane and on the PNG export's re-render.
import { describe, it, expect, beforeEach } from "vitest";
import { mountHover, coordShown, coordTexts } from "./helpers/hover-harness";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const YEARS = ["2001", "2004", "2007", "2010", "2013", "2016"];
const rowsFor = (facet: string, years: string[]): TidyRow[] =>
  years.map((y, i) => ({ facet, time: y, value: String(10 + i) })) as unknown as TidyRow[];
// The second pane starts three points later.
const ROWS: TidyRow[] = [...rowsFor("Early", YEARS), ...rowsFor("Late", YEARS.slice(3))];

const spec = (mode: "shared" | "per-pane", xRange?: "shared" | "per-pane"): ChartSpec =>
  ({
    chartType: "line",
    title: "t",
    xAxisType: "temporal",
    data: "x.csv",
    columns: { facet: "facet" },
    small_multiples: { columns: 2, mode, pane_order: ["Early", "Late"], ...(xRange ? { x_range: xRange } : {}) },
  }) as ChartSpec;

const xDomainYears = (svg: SVGSVGElement): number[] =>
  ((svg as unknown as { scale: (n: string) => { domain: Array<Date | number> } }).scale("x").domain).map((d) =>
    new Date(+d).getFullYear(),
  );

describe.each(["shared", "per-pane"] as const)("%s mode", (mode) => {
  const size = mode === "per-pane" ? { width: 350, gridWidth: 720 } : { width: 720 };

  it("default: the later pane is drawn over the earlier pane's years too", () => {
    const fig = renderFigure(spec(mode), ROWS, { ...size, height: 400, document });
    const [a, b] = fig.panes.map((p) => p.svg as SVGSVGElement);
    expect(xDomainYears(b!)).toEqual(xDomainYears(a!));
    expect(xDomainYears(b!)[0]).toBe(2001);
  });

  it("x_range: per-pane draws each pane over its own years", () => {
    const fig = renderFigure(spec(mode, "per-pane"), ROWS, { ...size, height: 400, document });
    const [a, b] = fig.panes.map((p) => p.svg as SVGSVGElement);
    expect(xDomainYears(a!)).toEqual([2001, 2016]);
    expect(xDomainYears(b!)).toEqual([2010, 2016]);
  });

  it("x_range: shared is the default", () => {
    const a = renderFigure(spec(mode, "shared"), ROWS, { ...size, height: 400, document });
    const b = renderFigure(spec(mode), ROWS, { ...size, height: 400, document });
    expect(a.panes.map((p) => xDomainYears(p.svg as SVGSVGElement))).toEqual(
      b.panes.map((p) => xDomainYears(p.svg as SVGSVGElement)),
    );
  });

  it("the PNG export draws the later pane over its own years only", () => {
    // Every text of the export, read after the second pane's title.
    const lateTexts = (s: ChartSpec): string[] => {
      const t = Array.from(buildExportSvg(s, ROWS).querySelectorAll("text")).map((x) => (x.textContent ?? "").trim());
      return t.slice(t.lastIndexOf("Late") + 1);
    };
    expect(lateTexts(spec(mode))).toContain("2004");
    const own = lateTexts(spec(mode, "per-pane"));
    expect(own).toContain("2010");
    expect(own.filter((t) => /^\d{4}$/.test(t) && Number(t) < 2010)).toEqual([]);
  });
});

describe("validation", () => {
  it("accepts x_range on a continuous x-axis", () => {
    expect(validateSpec(spec("shared", "per-pane")).valid).toBe(true);
  });

  it("rejects x_range on a categorical x-axis and on a histogram", () => {
    const cat = validateSpec({ ...spec("shared", "per-pane"), xAxisType: "categorical" });
    expect(cat.errors.join(" ")).toContain("small_multiples.x_range applies only to");
    const hist = validateSpec({
      chartType: "histogram", title: "t", xAxisType: "numeric", data: "x.csv",
      columns: { facet: "facet" }, small_multiples: { x_range: "per-pane" },
    });
    expect(hist.errors.join(" ")).toContain("small_multiples.x_range is not supported on a histogram");
  });

  it("rejects an unknown value", () => {
    expect(validateSpec({ ...spec("shared"), small_multiples: { x_range: "own" } }).valid).toBe(false);
  });
});

// The coordinated cursor and `x_ticks: data` follow each pane's own x range: a pane is never sent a
// guide or a tick at an x its own axis does not reach.
describe.each(["shared", "per-pane"] as const)("%s mode: hover and data ticks under x_range: per-pane", (mode) => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  const hoverEarlyAt = (s: ChartSpec, year: number): SVGSVGElement[] => {
    const m = mountHover(s, ROWS, true);
    const [a] = m.svgs;
    const px = (a as any).scale("x").apply(new Date(year, 0, 1)) as number;
    a!.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
      new PointerEvent("pointermove", { clientX: px, clientY: 100, bubbles: true }),
    );
    return m.svgs;
  };
  const guide = (svg: SVGSVGElement): Element | null => svg.querySelector("g.tbl-coord line");
  const drawsNothing = (svg: SVGSVGElement): boolean =>
    !coordShown(svg) && svg.querySelectorAll("g.tbl-coord *").length === 0;

  // An area pane on a continuous x hovers through the same coordinated cursor as a line pane.
  it.each(["line", "area"] as const)("a hover at 2004 on Early draws nothing on Late, whose axis starts at 2010 (%s)", (chartType) => {
    const [a, b] = hoverEarlyAt({ ...spec(mode, "per-pane"), chartType } as ChartSpec, 2004);
    expect(coordShown(a!)).toBe(true);
    expect(guide(a!)).not.toBeNull();
    expect(drawsNothing(b!)).toBe(true);
    expect(coordTexts(b!)).toEqual([]);
  });

  it("a hover at 2013 draws on both panes, each guide on its own scale", () => {
    const [a, b] = hoverEarlyAt(spec(mode, "per-pane"), 2013);
    for (const svg of [a!, b!]) {
      expect(coordShown(svg)).toBe(true);
      const want = (svg as any).scale("x").apply(new Date(2013, 0, 1)) as number;
      expect(Math.abs(+guide(svg)!.getAttribute("x1")! - want)).toBeLessThan(1);
    }
    expect(b!.querySelectorAll("g.tbl-coord circle").length).toBe(1);
  });

  it("without x_range the shared axis still draws Late's guide at 2004", () => {
    const [, b] = hoverEarlyAt(spec(mode), 2004);
    expect(coordShown(b!)).toBe(true);
    expect(guide(b!)).not.toBeNull();
  });

  const yearLabels = (svg: SVGSVGElement): string[] =>
    Array.from(svg.querySelectorAll("text"))
      .map((t) => (t.textContent ?? "").trim())
      .filter((t) => /^\d{4}$/.test(t));
  const ticked = (xRange?: "per-pane"): ChartSpec => ({ ...spec(mode, xRange), x_ticks: "data" }) as ChartSpec;
  const size = mode === "per-pane" ? { width: 350, gridWidth: 720 } : { width: 720 };

  // Plot drops a tick outside a pane's drawn range, so with the fixture above only Late's own
  // years can show either way. With Early also holding 2011, a year inside Late's range that Late
  // lacks, a figure-wide tick list would give Late a 2011 tick.
  const LEAKY: TidyRow[] = [...ROWS, ...rowsFor("Early", ["2011"])];
  const lateYears = YEARS.slice(3);

  it.each([["the fixture", ROWS], ["Early with a 2011 value", LEAKY]] as const)(
    "x_ticks: data gives Late only its own years (%s)",
    (_, rows) => {
      const fig = renderFigure(ticked("per-pane"), rows, { ...size, height: 400, document });
      const late = yearLabels(fig.panes[1]!.svg as SVGSVGElement);
      expect(late).toContain("2010");
      expect(late.every((y) => lateYears.includes(y))).toBe(true);
    },
  );

  it.each([["the fixture", ROWS], ["Early with a 2011 value", LEAKY]] as const)(
    "x_ticks: data gives Late only its own years in the PNG export (%s)",
    (_, rows) => {
      const t = Array.from(buildExportSvg(ticked("per-pane"), rows).querySelectorAll("text")).map((x) => (x.textContent ?? "").trim());
      const late = t.slice(t.lastIndexOf("Late") + 1).filter((x) => /^\d{4}$/.test(x));
      expect(late).toContain("2010");
      expect(late.every((y) => lateYears.includes(y))).toBe(true);
    },
  );

  it("without x_range, x_ticks: data still gives every pane the figure's values", () => {
    const fig = renderFigure(ticked(), LEAKY, { ...size, height: 400, document });
    expect(yearLabels(fig.panes[1]!.svg as SVGSVGElement)).toContain("2011");
  });
});

// Under a filtering title selector a pane spans and ticks every row of its own, as a figure's shared
// x range does (CONFIG-SPEC title selectors: "A numeric or date x-axis spans every row … `x_ticks:
// data` puts ticks on every row's x values"), so neither moves between options.
describe.each(["shared", "per-pane"] as const)("%s mode: x_range: per-pane under a filtering selector", (mode) => {
  const sectorRows = (facet: string, sector: string, years: string[]): TidyRow[] =>
    years.map((y, i) => ({ facet, sector, time: y, value: String(10 + i) })) as unknown as TidyRow[];
  const SELECTOR_ROWS: TidyRow[] = [
    ...sectorRows("Early", "a", YEARS),
    ...sectorRows("Early", "b", YEARS),
    ...sectorRows("Late", "a", ["2012", "2014"]),
    ...sectorRows("Late", "b", ["2010", "2012", "2013", "2014", "2016"]),
  ];
  const selSpec = (extra: Record<string, unknown> = {}): ChartSpec =>
    ({
      ...spec(mode, "per-pane"),
      title: "t {sector}",
      title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } },
      ...extra,
    }) as ChartSpec;
  const size = mode === "per-pane" ? { width: 350, gridWidth: 720 } : { width: 720 };
  const live = (s: ChartSpec, sector: string): SVGSVGElement[] =>
    renderFigure(s, SELECTOR_ROWS, { ...size, height: 400, document, selections: { sector } }).panes.map(
      (p) => p.svg as SVGSVGElement,
    );
  const exportPanes = (s: ChartSpec, sector: string): SVGSVGElement[] =>
    Array.from(buildExportSvg(s, SELECTOR_ROWS, { selections: { sector } }).querySelectorAll("svg")).filter(
      (x) => typeof (x as unknown as { scale?: unknown }).scale === "function",
    ) as SVGSVGElement[];
  const ticks = (svg: SVGSVGElement): string[] =>
    Array.from(svg.querySelectorAll("text"))
      .map((t) => (t.textContent ?? "").trim())
      .filter((t) => /^\d{4}$/.test(t));

  it.each([["live", live], ["PNG export", exportPanes]] as const)("each pane spans its own rows under every option (%s)", (_, panes) => {
    for (const sector of ["a", "b"]) {
      expect(panes(selSpec(), sector).map(xDomainYears)).toEqual([[2001, 2016], [2010, 2016]]);
    }
  });

  it.each([["live", live], ["PNG export", exportPanes]] as const)("x_ticks: data ticks each pane on its own rows under every option (%s)", (_, panes) => {
    const s = selSpec({ x_ticks: "data" });
    const [a, b] = [panes(s, "a")[1]!, panes(s, "b")[1]!];
    expect(ticks(a)).toEqual(ticks(b));
    expect(ticks(a)).toContain("2010");
    expect(ticks(a).every((y) => ["2010", "2012", "2013", "2014", "2016"].includes(y))).toBe(true);
  });
});
