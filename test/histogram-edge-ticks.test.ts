// @vitest-environment jsdom
//
// A date-axis histogram with few bins labels every bin edge when the labels fit, in place of the
// axis' own cadence, which is quarterly at its finest: four monthly bins got two labels.
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const SPEC = { chartType: "histogram", title: "t", data: "d.csv", xAxisType: "temporal", columns: { x: "date" } } as unknown as ChartSpec;
const by = (binWidth: string | number, extra: object = {}): ChartSpec => ({ ...SPEC, histogram: { binWidth }, ...extra }) as ChartSpec;
/** One mid-month observation in each of `n` consecutive months from January 2023 + `from`. */
const months = (n: number, from = 0, extra: object = {}): TidyRow[] =>
  Array.from({ length: n }, (_, i) => {
    const m = from + i;
    return { date: `${2023 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-15`, ...extra };
  }) as unknown as TidyRow[];
const MONTH = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/;
const texts = (root: Element): string[] => [...root.querySelectorAll("text")].map((t) => t.textContent ?? "");
const monthTicks = (root: Element): string[] => texts(root).filter((t) => MONTH.test(t));
const draw = (spec: ChartSpec, rows: TidyRow[], width = 720): Element => renderChart(spec, rows, { width, height: 400, document }).svg;

describe("a date-axis histogram labels its bin edges when they are few and fit", () => {
  it("four monthly bins: five edges, live and in the PNG export", () => {
    const want = ["Jan", "Feb", "Mar", "Apr", "May"];
    expect(monthTicks(draw(by("month"), months(4)))).toEqual(want);
    expect(texts(draw(by("month"), months(4)))).toContain("2023");
    expect(monthTicks(buildExportSvg(by("month"), months(4), {}))).toEqual(want);
  });

  it("twelve bins is few, thirteen is not", () => {
    expect(monthTicks(draw(by("month"), months(12)))).toHaveLength(13);
    expect(monthTicks(draw(by("month"), months(13)))).toEqual(["Jan", "Apr", "Jul", "Oct", "Jan"]);
  });

  it("without room for every label the axis keeps its own cadence", () => {
    expect(monthTicks(draw(by("month"), months(12), 330))).toEqual(["Jan", "Apr", "Jul", "Oct", "Jan"]);
  });

  it("yearly bins read as years on their edges, not Jan and Jul", () => {
    const rows = ["2020-05-01", "2021-05-01", "2022-05-01"].map((date) => ({ date })) as unknown as TidyRow[];
    const svg = draw(by("year"), rows);
    expect(monthTicks(svg)).toEqual([]);
    expect(texts(svg).filter((t) => /^20\d\d$/.test(t))).toEqual(["2020", "2021", "2022", "2023"]);
  });

  it("bins that do not start on the first of a month keep the cadence: a label carries no day", () => {
    for (const width of ["week", "day", 7] as const) {
      const ticks = monthTicks(draw(by(width), [{ date: "2023-01-02" }, { date: "2023-01-08" }] as unknown as TidyRow[]));
      expect(new Set(ticks).size, String(width)).toBe(ticks.length);
      expect(ticks.length, String(width)).toBeLessThan(2);
    }
  });

  it("pre-binned rows: labelled when the bins tile the axis, not across a hole", () => {
    const spec = { ...SPEC, columns: { x0: "a", x1: "b", value: "n" } } as unknown as ChartSpec;
    // Pre-binned edges on a date axis are epoch ms.
    const bin = (a: number, b: number) => ({ a: String(+new Date(2023, a, 1)), b: String(+new Date(2023, b, 1)), n: "3" });
    const tiled = [bin(0, 1), bin(1, 2), bin(2, 4)] as unknown as TidyRow[];
    expect(monthTicks(draw(spec, tiled))).toEqual(["Jan", "Feb", "Mar", "May"]);
    expect(monthTicks(draw(spec, [tiled[0]!, tiled[2]!]))).toEqual(["Jan", "Apr"]);
  });

  it("pre-binned series that end one start's bin differently: the axis' own ticks, in any row order", () => {
    const spec = { ...SPEC, columns: { x0: "a", x1: "b", value: "n", series: "s" } } as unknown as ChartSpec;
    const bin = (s: string, a: number, b: number) => ({ s, a: String(+new Date(2023, a, 1)), b: String(+new Date(2023, b, 1)), n: "3" });
    const orders = (rows: object[]) => [rows, [...rows].reverse()] as unknown as TidyRow[][];
    for (const rows of orders([bin("A", 0, 2), bin("B", 0, 1), bin("B", 1, 3)])) {
      expect(monthTicks(draw(spec, rows))).toEqual(["Jan", "Apr"]);
      expect(monthTicks(buildExportSvg(spec, rows, {}))).toEqual(["Jan", "Apr"]);
    }
    // Series that share their bins still get every edge.
    for (const rows of orders([bin("A", 0, 1), bin("A", 1, 3), bin("B", 0, 1), bin("B", 1, 3)])) {
      expect(monthTicks(draw(spec, rows))).toEqual(["Jan", "Feb", "Apr"]);
    }
  });

  it("edges that would print the same label: the axis' own ticks, which carry the year", () => {
    const spec = { ...SPEC, columns: { x0: "a", x1: "b", value: "n" } } as unknown as ChartSpec;
    const from = (y: number, m: number, step: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ a: String(+new Date(y, m + i * step, 1)), b: String(+new Date(y, m + (i + 1) * step, 1)), n: "3" })) as unknown as TidyRow[];
    // Fiscal years, 1 July 2020 to 1 July 2023: every edge would read "Jul", with no year anywhere.
    for (const root of [draw(spec, from(2020, 6, 12, 3)), buildExportSvg(spec, from(2020, 6, 12, 3), {})]) {
      expect(monthTicks(root)).toContain("Jan");
      expect(texts(root).filter((t) => /^20\d\d$/.test(t))).toEqual(["2021", "2022", "2023"]);
    }
    // Fiscal quarters from 1 February repeat theirs too.
    expect(monthTicks(draw(spec, from(2020, 1, 3, 6)))).toContain("Jan");
    // A January between two Julys carries the year, so these keep every edge.
    expect(monthTicks(draw(spec, from(2020, 0, 6, 4)))).toEqual(["Jan", "Jul", "Jan", "Jul", "Jan"]);
    expect(monthTicks(draw(spec, from(2020, 6, 1, 12)))).toHaveLength(13);
  });

  it("shared panes draw the same edges, fitted to the narrowest", () => {
    const spec = by("month", { columns: { x: "date", facet: "p" }, small_multiples: { columns: 2 } });
    const panes = renderFigure(spec, [...months(4, 0, { p: "a" }), ...months(2, 1, { p: "b" })], { width: 900, document }).panes;
    expect(panes.map((p) => monthTicks(p.svg!))).toEqual([["Jan", "Feb", "Mar", "Apr", "May"], ["Jan", "Feb", "Mar", "Apr", "May"]]);
  });

  it("leaves a numeric histogram's ticks to the axis", () => {
    const spec = { ...SPEC, xAxisType: "numeric", columns: { x: "date" }, histogram: { binWidth: 2.5, domain: [0, 10] } } as unknown as ChartSpec;
    const ticks = texts(draw(spec, [{ date: "1" }, { date: "9" }] as unknown as TidyRow[]));
    expect(ticks).not.toContain("2.5");
  });
});
