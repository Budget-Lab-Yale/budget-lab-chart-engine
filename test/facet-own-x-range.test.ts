// @vitest-environment jsdom
//
// `small_multiples.x_range: per-pane` draws each pane over its own x range, where by default the
// panes on a continuous x-axis share the union of their ranges (test/facet-shared-x.test.ts). Checked
// in both modes, on the drawn scale of each pane and on the PNG export's re-render.
import { describe, it, expect } from "vitest";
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
