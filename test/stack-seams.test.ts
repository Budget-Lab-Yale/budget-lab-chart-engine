// @vitest-environment jsdom
import { expect, it } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, chartOf, textBox } from "./helpers/callout-geometry";
import { gappedStackBoxes } from "../src/engine/segment-gap";

const base = { chartType: "stacked", title: "Seams", xAxisType: "categorical", data: "data.csv",
  columns: { x: "c", series: "s", value: "v" }, series_colors: { A: "navy", B: "navy" },
} as ChartSpec;
const rows = (a: number, b: number) => [{ c: "X", s: "A", v: a }, { c: "X", s: "B", v: b }] as unknown as TidyRow[];
const renderers = {
  page: (s: ChartSpec, r: TidyRow[]) => chartOf(renderChart(s, r, { document, width: 728, height: 400 }).svg),
  export: (s: ChartSpec, r: TidyRow[]) => chartOf(buildExportSvg(s, r)),
};
function attr(t: Element, name: string): string | null {
  return t.getAttribute(name) ?? t.parentElement!.getAttribute(name);
}
for (const [where, render] of Object.entries(renderers)) {
  it(`${where}: absent and zero gap are byte-identical with callouts and labels`, () => {
    const s = { ...base, valueLabels: { show: true }, annotations: { points: [{ x: "X", y: 20, label: "Note", dx: 0, dy: 0 }] } } as ChartSpec;
    expect(render({ ...s, barStack: { segmentGap: 0 } }, rows(20, 20)).outerHTML).toBe(render(s, rows(20, 20)).outerHTML);
  });
  it(`${where}: a reference label across a gap keeps its card ink and halo`, () => {
    const s = { ...base, barStack: { netDisplay: "none" }, yAxisPolicy: { min: 0, max: 40 },
      annotations: { yAxis: [{ y: 20, label: "Reference", labelPosition: "middle", labelSide: "middle" }] },
    } as ChartSpec;
    const find = (chart: Element) => [...chart.querySelectorAll("text")].find(t => t.textContent === "Reference")!;
    expect(attr(find(render(s, rows(20, 20))), "fill")).toBe("#FFFFFF");
    const t = find(render({ ...s, barStack: { ...s.barStack, segmentGap: 12 } }, rows(20, 20)));
    expect(attr(t, "fill")).not.toBe("#FFFFFF");
    expect(attr(t, "stroke")).toBe("#FFFFFF");
  });
  it(`${where}: a hand-placed callout sees the card at a stack seam`, () => {
    const s = { ...base, barStack: { segmentGap: 12, netDisplay: "none" },
      annotations: { points: [{ x: "X", y: 20, label: "Seam", dx: 0, dy: 0 }] },
    } as ChartSpec;
    const chart = render(s, rows(20, 20));
    const t = [...chart.querySelectorAll("text")].find(t => t.textContent === "Seam")!;
    expect(t).toBeDefined();
    expect(attr(t, "fill")).not.toBe("#FFFFFF");
    expect(attr(t, "stroke")).toBe("#FFFFFF");
    const plain = render({ ...s, barStack: { ...s.barStack, segmentGap: 0 } }, rows(20, 20));
    expect(attr([...plain.querySelectorAll("text")].find(t => t.textContent === "Seam")!, "fill")).toBe("#FFFFFF");
  });
  for (const orientation of ["vertical", "horizontal"] as const) {
    it(`${where} ${orientation}: a callout placed inside a stack keeps its halo across a gap`, () => {
      const s = { ...base, orientation, barStack: { netDisplay: "none" }, yAxisPolicy: { min: 0, max: 100 },
        annotations: { points: [{ x: "X", y: 100, label: "Held" }] },
      } as ChartSpec;
      const find = (chart: Element) => [...chart.querySelectorAll("text")].find(t => t.textContent === "Held")!;
      const plain = render(s, rows(50, 50));
      const label = find(plain);
      expect(attr(label, "fill")).toBe("#FFFFFF");
      const b = textBox(label);
      const rects = barRects(plain);
      const lo = Math.min(...rects.map(r => orientation === "vertical" ? r.y0 : r.x0));
      const hi = Math.max(...rects.map(r => orientation === "vertical" ? r.y1 : r.x1));
      const mid = orientation === "vertical" ? (b.y0 + b.y1) / 2 : (b.x0 + b.x1) / 2;
      const seam = 100 * (orientation === "vertical" ? hi - mid : mid - lo) / (hi - lo);
      expect(seam).toBeGreaterThan(0);
      expect(seam).toBeLessThan(100);
      const t = find(render({ ...s, barStack: { ...s.barStack, segmentGap: 12 } }, rows(seam, 100 - seam)));
      expect(attr(t, "fill")).not.toBe("#FFFFFF");
      expect(attr(t, "stroke")).toBe("#FFFFFF");
    });
    it(`${where} ${orientation}: normalized negative labels use the painted positive denominator`, () => {
      const chart = render({ ...base, orientation, barStack: { normalize: true, netDisplay: "none" },
        valueLabels: { show: true }, yAxisPolicy: { min: -50, max: 100 },
      }, rows(100, -20));
      const labels = [...chart.querySelectorAll("g.tbl-segment-label text")];
      const negative = labels.find(t => t.textContent === "20");
      expect(negative).toBeDefined();
      const b = textBox(negative!);
      expect(barRects(chart).some(r => b.x0 >= r.x0 - 0.5 && b.x1 <= r.x1 + 0.5 && b.y0 >= r.y0 - 0.5 && b.y1 <= r.y1 + 0.5)).toBe(true);
    });
    it(`${where} ${orientation}: the gap floor enlarges a sub-half-pixel segment`, () => {
      const s = { ...base, orientation, barStack: { netDisplay: "none" }, yAxisPolicy: { min: 0, max: 100 } } as ChartSpec;
      const data = orientation === "vertical" ? rows(50, 0.01) : rows(0.01, 50);
      const extent = (r: ReturnType<typeof barRects>[number]) => orientation === "vertical" ? r.y1 - r.y0 : r.x1 - r.x0;
      const before = Math.min(...barRects(render(s, data)).map(extent));
      const after = Math.min(...barRects(render({ ...s, barStack: { ...s.barStack, segmentGap: 12 } }, data)).map(extent));
      expect(before).toBeGreaterThan(0);
      expect(before).toBeLessThan(0.5);
      expect(after).toBeCloseTo(0.5, 8);
    });
  }
}

it("gap geometry retains zero rows, floors tiny extents, and leaves the last extent unchanged", () => {
  const box = (y0: number, y1: number) => ({ x0: 10, x1: 30, y0, y1, fills: ["#00356B"] });
  const input = [box(0, 0.2), box(0.2, 0.2), box(0.2, 10)];
  expect(gappedStackBoxes(input, 12, false).map(b => [b.y0, b.y1])).toEqual([[0, 0.5], [0.2, 0.2], [0.2, 10]]);
  expect(input[0]!.y1).toBe(0.2);
  expect(gappedStackBoxes(input, 0, false)).toBe(input);
});
