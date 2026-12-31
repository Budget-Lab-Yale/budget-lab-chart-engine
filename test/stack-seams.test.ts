// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, chartOf, textBox } from "./helpers/callout-geometry";
import { gappedStackBoxes } from "../src/engine/segment-gap";
import * as gapGeometry from "../src/engine/segment-gap";
import { buildStackedMarks } from "../src/engine/marks/stacked";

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
  for (const fault of ["zero", "normalized negative"] as const) {
    it(`${where}: ${fault} does not create a phantom gap under reference ink`, () => {
      const horizontal = fault === "normalized negative";
      const value = horizontal ? 99 : 1;
      const data = horizontal ? rows(100, -20) : [...rows(20, 20), { c: "X", s: "Z", v: 0 }] as unknown as TidyRow[];
      const chart = render({ ...base, orientation: horizontal ? "horizontal" : "vertical",
        barStack: { normalize: horizontal, segmentGap: 12, netDisplay: "none" },
        yAxisPolicy: { min: horizontal ? -50 : 0, max: horizontal ? 100 : 60 },
        annotations: horizontal
          ? { xAxis: [{ x: value, label: "I", labelPosition: "middle", labelSide: "middle" }] }
          : { yAxis: [{ y: value, label: "I", labelPosition: "middle", labelSide: "middle" }] },
      } as ChartSpec, data);
      const label = [...chart.querySelectorAll("text")].find(t => t.textContent === "I")!;
      expect(label).toBeDefined();
      expect(attr(label, "fill")).toBe("#FFFFFF");
      expect(attr(label, "stroke")).not.toBe("#FFFFFF");
    });
  }
  it(`${where}: ungapped normalized negative reference ink retains its legacy behavior`, () => {
    const s = { ...base, orientation: "horizontal", barStack: { normalize: true, netDisplay: "none" },
      yAxisPolicy: { min: -50, max: 100 },
      annotations: { xAxis: [{ x: -10, label: "I", labelPosition: "middle", labelSide: "middle" }] },
    } as ChartSpec;
    const plain = render(s, rows(100, -20));
    const label = (chart: Element) => {
      const found = [...chart.querySelectorAll("text")].find(t => t.textContent === "I");
      expect(found).toBeDefined();
      return found!;
    };
    // The missing negative ink box predates this lane. Correct it only when a gap is requested.
    expect(attr(label(plain), "fill")).not.toBe("#FFFFFF");
    expect(render({ ...s, barStack: { ...s.barStack, segmentGap: 0 } }, rows(100, -20)).outerHTML).toBe(plain.outerHTML);
    expect(attr(label(render({ ...s, barStack: { ...s.barStack, segmentGap: 12 } }, rows(100, -20))), "fill")).toBe("#FFFFFF");
  });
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

// Compare data-space ink geometry with actual SVG rectangles, not another reconstruction.
// The zero's position, normalization denominator, sign, paint order and gap target all matter.
for (const values of [[0, 20, 20], [20, 0, 20], [20, 20, 0], [20, -10, 0], [0, -10, -20]])
for (const normalize of [false, true])
for (const horizontal of [false, true])
for (const reversed of [false, true])
for (const segmentGap of [0, 12])
for (const pane of [false, true]) {
  it(`ink boxes match rects: ${values} normalize=${normalize} horizontal=${horizontal} reversed=${reversed} gap=${segmentGap} pane=${pane}`, () => {
    const names = ["A", "B", "Z"];
    const data = values.map((v, i) => ({ c: "X", s: names[i]!, v })) as unknown as TidyRow[];
    const spec = { ...base, orientation: horizontal ? "horizontal" : "vertical",
      barStack: { normalize, segmentGap, netDisplay: "none" },
      yAxisPolicy: reversed ? { min: 120, max: -180 } : { min: -180, max: 120 },
      annotations: { points: [{ x: "X", y: 5, label: "Callout", dx: 0, dy: 0 }],
        ...(horizontal
          ? { xAxis: [{ x: 5, label: "Reference", labelPosition: "middle", labelSide: "middle" }] }
          : { yAxis: [{ y: 5, label: "Reference", labelPosition: "middle", labelSide: "middle" }] }),
      },
    } as ChartSpec;
    const spy = vi.spyOn(gapGeometry, "gappedStackBoxes");
    try {
      const svg = renderChart(spec, data, { document, width: 728, height: 400, pane }).svg;
      const labels = [...svg.querySelectorAll("text")].map(t => t.textContent);
      expect(labels).toContain("Reference");
      expect(labels).toContain("Callout");
      const scale = (svg as unknown as { scale(n: string): { apply(v: number | string): number; bandwidth: number } });
      const along = scale.scale(horizontal ? "x" : "y");
      const across = scale.scale(horizontal ? "y" : "x");
      const layers = buildStackedMarks(values.map((v, i) => ({ _xc: "X", _y: v, series: names[i]!, time: "" })), spec,
        { xField: "_xc", colors: new Map(names.map(n => [n, "navy"])), seriesNames: names, pane });
      const raw = layers.stackSegments!().map(b => {
        const a = Math.min(along.apply(b.lo), along.apply(b.hi));
        const z = Math.max(along.apply(b.lo), along.apply(b.hi));
        const c = across.apply(b.cat!);
        return horizontal ? { x0: a, x1: z, y0: c, y1: c + across.bandwidth, fills: b.fills }
          : { x0: c, x1: c + across.bandwidth, y0: a, y1: z, fills: b.fills };
      });
      // Capture the real ink consumers' results before calling the helper ourselves.
      const inkBoxes = spy.mock.results.filter(r => r.type === "return").map(r => r.value);
      const expected = gappedStackBoxes(raw, segmentGap, horizontal);
      const coordinates = (boxes: Array<{ x0: number; x1: number; y0: number; y1: number }>) => boxes
        .map(b => [b.x0, b.x1, b.y0, b.y1].map(v => Math.round(v * 1e6) / 1e6))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      expect(coordinates(expected)).toEqual(coordinates(barRects(svg)));
      if (segmentGap) {
        expect(inkBoxes.length).toBeGreaterThanOrEqual(2);
        for (const boxes of inkBoxes) expect(coordinates(boxes)).toEqual(coordinates(barRects(svg)));
      }
    } finally { spy.mockRestore(); }
  });
}
