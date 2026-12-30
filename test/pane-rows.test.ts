// @vitest-environment jsdom
//
// The rows of horizontal panes line up whatever room each pane's own marker labels need above them, and the PNG is as tall
// as what it draws. One label alone takes room when it has two or more lines and rises off the first bar.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as pane from "../src/engine/pane";
import { sharedMarkerRises, type MarkerStackMeasure } from '../src/engine/marker-stack';
import { buildExportSvg } from "../src/embed/export-png";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { textBox } from "./helpers/callout-geometry";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const CATS = ["North", "South", "East", "West"];
const rowsOf = (panes: Record<string, number[]>): TidyRow[] =>
  Object.entries(panes).flatMap(([p, vs]) => vs.map((v, i) => ({ p, c: CATS[i], v: String(v), k: i < 2 ? "Up" : "Down" }))) as unknown as TidyRow[];
/** A long first bar in P, a shorter one in Q, a short one in R. */
const PANES = rowsOf({ P: [30, 12, 22, 9], Q: [11, 12, 22, 9], R: [2, 3, 5, 9] });
const make = (xAxis: unknown[], more: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "bar", title: "t", orientation: "horizontal", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", facet: "p" },
    small_multiples: { mode: "shared" }, yAxisPolicy: { min: 0, max: 40 }, annotations: { xAxis }, ...more,
  }) as unknown as ChartSpec;
const heightOf = (svg: Element): number => Number(svg.getAttribute("height"));
/** The top of each bar, down the svg. */
const tops = (svg: Element): number[] =>
  [...svg.querySelectorAll('g[aria-label="bar"] rect')]
    .map((r) => {
      let y = Number(r.getAttribute("y"));
      for (let n: Element | null = r; n && n !== svg; n = n.parentElement) y += Number(/translate\([^,]+,\s*([-\d.]+)\)/.exec(n.getAttribute("transform") ?? "")?.[1] ?? 0);
      return Math.round(y * 100) / 100;
    })
    .sort((a, b) => a - b);
const plotsOf = (png: Element): Element[] => [...png.querySelectorAll("svg")].filter((s) => s.querySelector('g[aria-label="bar"]'));
const FRAME = { frame: { width: 700, height: 360, fitRows: true } } as never;

const labelBox = (svg: Element, label: string): ReturnType<typeof textBox> => {
  const text = [...svg.querySelectorAll('text')].find((t) => t.textContent?.replace(/\s/g, '') === label.replace(/\s/g, ''));
  expect(text, label).toBeTruthy();
  return textBox(text!);
};
const baseline = (svg: Element, label: string): number => {
  return labelBox(svg, label).y0 + 7.81;
};

for (const chartType of ['bar', 'stacked']) {
  it(`${chartType}: eight separated markers share one tier without reducing fixed-height rows`, () => {
    const rows = rowsOf({ P: [12, 12, 12, 12], Q: [12, 12, 12, 12] });
    const more = { chartType };
    const markers = Array.from({ length: 8 }, (_, i) => ({ x: 2 + i * 5, label: `M${i}` }));
    const opts = { gridWidth: 1600, height: 120, document };
    const bare = renderFigure(make([], more), rows, opts);
    const fig = renderFigure(make(markers, more), rows, opts);
    expect(fig.panes).toHaveLength(2);
    for (const [i, p] of fig.panes.entries()) {
      expect(p.svg!.getAttribute('data-margin-top')).toBe(bare.panes[i]!.svg!.getAttribute('data-margin-top'));
      expect(new Set(markers.map((m) => baseline(p.svg!, m.label).toFixed(4))).size).toBe(1);
      const bars = [...p.svg!.querySelectorAll('g[aria-label="bar"] rect')];
      expect(bars).toHaveLength(4);
      // b48ca4d: 76px plot range. Bar outer padding .02 gives a 19px step
      // and 15px band; stacked outer padding .2 gives an 18px step and 14px band.
      const historicalHeight = chartType === 'bar' ? 15 : 14;
      for (const bar of bars) expect(Number(bar.getAttribute('height'))).toBeGreaterThanOrEqual(historicalHeight);
      expect(tops(p.svg!)).toEqual(tops(bare.panes[i]!.svg!));
      expect(bars.map((b) => b.getAttribute('height'))).toEqual(
        [...bare.panes[i]!.svg!.querySelectorAll('g[aria-label="bar"] rect')].map((b) => b.getAttribute('height')),
      );
    }
  });
}

it('dumbbell: eight separated markers share one tier without reducing fixed-height dot rows', () => {
  // Horizontal dumbbells have no facet panes. Exercise their supported standalone layout.
  const rows = rowsOf({ P: [12, 12, 12, 12] })
    .flatMap((r) => [{ ...r, s: 'A' }, { ...r, s: 'B', v: '8' }]) as TidyRow[];
  const markers = Array.from({ length: 8 }, (_, i) => ({ x: 2 + i * 5, label: `M${i}` }));
  const more = { chartType: 'dumbbell', columns: { x: 'c', value: 'v', series: 's' }, small_multiples: undefined };
  const opts = { width: 800, height: 120, document };
  const bare = renderChart(make([], more), rows, opts).svg;
  const svg = renderChart(make(markers, more), rows, opts).svg;
  expect(svg.getAttribute('data-margin-top')).toBe(bare.getAttribute('data-margin-top'));
  expect(new Set(markers.map((m) => baseline(svg, m.label).toFixed(4))).size).toBe(1);
  const ys = (plot: Element) => [...plot.querySelectorAll('g[aria-label="dot"] circle')].map((d) => Number(d.getAttribute('cy')));
  expect(ys(svg)).toHaveLength(8);
  expect(ys(svg)).toEqual(ys(bare));
  const centers = [...new Set(ys(svg))].sort((a, b) => a - b);
  expect(centers).toHaveLength(4);
  // b48ca4d: 80px plot range, inner/outer padding .4, floor(80 / 4.4) = 18px pitch.
  expect(centers.slice(1).map((y, i) => y - centers[i]!)).toEqual([18, 18, 18]);
});

it('keeps a global duplicate marker aligned by its author-list index after facet filtering', () => {
  const rows = PANES.filter((r) => r.p !== 'R');
  for (const localX of [5, 34]) {
    const s = make([{ x: localX, label: 'Target', facet: 'P' }, { x: 35, label: 'Target' }]);
    const measures = ['P', 'Q'].map((paneFacetValue) => pane.renderPane(s, rows.filter((r) => r.p === paneFacetValue), { width: 400, height: 200, pane: true, paneFacetValue, document }).markerRoom!.measurements!);
    expect(measures[0]![1]!.key).toBe(measures[1]![0]!.key);
    expect(measures[0]![0]!.key).not.toBe(measures[1]![0]!.key);
    for (const plots of [renderFigure(s, rows, { gridWidth: 728, height: 120, document }).panes.map((p) => p.svg!), plotsOf(buildExportSvg(s, rows))]) {
      const globals = plots.map((svg) => [...svg.querySelectorAll('text')].filter((t) => t.textContent === 'Target').at(-1)!);
      expect(globals).toHaveLength(2);
      expect(textBox(globals[0]!).y0).toBeCloseTo(textBox(globals[1]!).y0, 5);
    }
  }
});

it('caps a tall shared stack at a fixed height, preserves rows, and warns', () => {
  const s = make(Array.from({ length: 20 }, (_, i) => ({ x: 30 + i * 0.01, label: `Marker ${i}` })));
  const rows = rowsOf({ P: [12, 12, 12, 12], Q: [12, 12, 12, 12] });
  const warnings: string[] = [];
  renderFigure(s, rows, { gridWidth: 1600, height: 120, document, measureOnly: (w) => warnings.push(w) });
  expect(warnings.some((w) => w.includes('highest tier that fits'))).toBe(true);
  const fig = renderFigure(s, rows, { gridWidth: 1600, height: 120, document });
  for (const p of fig.panes) {
    expect(Number(p.svg!.getAttribute('data-margin-top'))).toBeLessThanOrEqual(56);
    const bars = [...p.svg!.querySelectorAll('g[aria-label="bar"] rect')];
    expect(bars).toHaveLength(4);
    for (const b of bars) expect(Number(b.getAttribute('height'))).toBeGreaterThan(0);
  }
});

it('packs opposite pane orders with stable tiers independent of measurement order', () => {
  const measures: MarkerStackMeasure[] = ['P', 'Q', 'R'].flatMap((pane, p) =>
    Array.from({ length: 8 }, (_, i) => ({ key: String(i), home: '', pane, rise: 11, lines: 1,
      x: [(p % 2 ? 7 - i : i) * 30, (p % 2 ? 7 - i : i) * 30 + 10] as [number, number] })));
  expect(Object.values(sharedMarkerRises(measures))).toEqual(Array(8).fill(11));
  measures.push({ key: 'local', home: '', pane: 'P', rise: 22, lines: 2, x: [0, 40] });
  const rises = sharedMarkerRises(measures);
  expect(rises.local).toBeGreaterThan(rises['0']!);
  // Recomputing from the original geometry is stable; no pane-render feedback is involved.
  expect(sharedMarkerRises(measures.slice().reverse())).toEqual(rises);
});

it('measures standalone label clearance for the shared stack without counting local tiers twice', () => {
  const markers = Array.from({ length: 8 }, (_, i) => ({ x: 20 + i * 0.2, label: `marker ${i}`, labelSide: 'right' }));
  const result = pane.renderPane(make(markers), PANES.filter((r) => r.p === 'P'), {
    width: 450, height: 200, pane: true, paneFacetValue: 'P', document,
  });
  const measures = result.markerRoom?.measurements;
  expect(measures).toHaveLength(8);
  // Each short one-line label alone needs only the 11px clearance lift. The eight
  // local tiers must not become minima when the figure assigns its common tiers.
  expect(measures!.map((m) => m.rise)).toEqual([11, 11, 11, 11, 11, 11, 11, 11]);
  expect(new Set(markers.map((m) => baseline(result.svg!, m.label))).size).toBe(8);
});

it('places a top label above rows even where no bar is beneath it, at equal heights across panes and in export', () => {
  const label = 'Average of\nall rows';
  for (const x of [10, 35]) {
    for (const [at, svgs] of figures(make([{ x, label }]))) {
      const ys = svgs.map((svg) => baseline(svg, label));
      expect(new Set(ys.map((y) => y.toFixed(4))).size, at).toBe(1);
      for (const svg of svgs) expect(labelBox(svg, label).y1 + 1.5 + 4, at).toBeLessThanOrEqual(tops(svg)[0]! + 0.01);
    }
  }
});

it('shares a label height when another pane has an extra overlapping label', () => {
  const label = 'National average';
  for (const [at, svgs] of figures(make([{ x: 10, label }, { x: 11, label: 'Local median', facet: 'P' }]))) {
    expect(new Set(svgs.map((svg) => baseline(svg, label).toFixed(4))).size, at).toBe(1);
  }
});

it('keeps separate facet-scoped author entries distinct even with the same template', () => {
  const s = make([
    { x: 10, label: 'Average {value}', facet: 'P' },
    { x: 35, label: 'Average {value}', facet: 'Q' },
  ]);
  const rows = PANES.filter((r) => r.p !== 'R');
  const measured = ['P', 'Q'].map((paneFacetValue) => pane.renderPane(s, rows.filter((r) => r.p === paneFacetValue), { width: 400, height: 200, pane: true, paneFacetValue, document }).markerRoom!.measurements!);
  expect(measured[0]).toHaveLength(1);
  expect(measured[1]).toHaveLength(1);
  expect(measured[0]![0]!.key).not.toBe(measured[1]![0]!.key);
});

for (const count of [2, 3]) {
  it(`${count} panes: global labels and differently ordered local labels settle before a ninth measurement`, () => {
    const names = ['P', 'Q', 'R'].slice(0, count);
    const rows = PANES.filter((r) => names.includes(String(r.p)));
    const shared = ['First average\nall rows', 'Second average\nall rows'];
    // Identity is the author's entry, not matching text in different facet-only entries.
    const markers: Array<{ facet?: string; label: string; x: number; labelSide: string }> = shared.map((label, j) => ({ label, x: 10 + j, labelSide: 'right' }));
    markers.push(...names.map((facet, i) => ({ facet, label: `Side ${facet}`, x: i % 2 === 0 ? 9 : 12, labelSide: 'right' })));
    markers.push({ facet: 'P', label: 'Local median\nP only', x: 10.5, labelSide: 'right' });
    const s = make(markers);
    const capture = vi.spyOn(pane, 'renderPane'); // Calls the real renderer; retain its final inputs for another pass.
    try {
      const fig = renderFigure(s, rows, { gridWidth: 728, height: 240, heightFromModel: true, document });
      const svgs = fig.panes.map((p) => p.svg!);
      const finalCalls = capture.mock.calls.slice(-count);
      expect(finalCalls).toHaveLength(count);
      const local = labelBox(svgs[0]!, 'Local median\nP only');
      expect(svgs.slice(1).every((svg) => !svg.textContent?.includes('Local median'))).toBe(true);
      for (const label of shared) {
        expect(new Set(svgs.map((svg) => baseline(svg, label).toFixed(4))).size).toBe(1);
        for (const svg of svgs) expect(labelBox(svg, label).y1 + 5.5).toBeLessThanOrEqual(tops(svg)[0]! + 0.01);
        const b = labelBox(svgs[0]!, label);
        expect(b.y1 < local.y0 || b.y0 > local.y1).toBe(true);
      }
      expect(svgs.map(tops)).toEqual(svgs.map(() => tops(svgs[0]!)));
      // Feed every measured room back, including an explicit ninth pass. A capped, still-growing
      // layout fails on either the drawn geometry or the room it requests next.
      for (const [i, args] of finalCalls.entries()) {
        let opts = args[2]!;
        for (let pass = 0; pass < 9; pass++) {
          const next = pane.renderPane(args[0], args[1], opts, args[3]);
          for (const label of shared) expect(labelBox(next.svg!, label)).toEqual(labelBox(svgs[i]!, label));
          expect(tops(next.svg!)).toEqual(tops(svgs[i]!));
          expect(next.markerRoom?.top).toBe(opts.markerRoom?.top);
          expect(next.markerRoom?.gap).toBe(opts.markerRoom?.gap);
          expect(next.markerRoom?.rises).toEqual(opts.markerRoom?.rises);
          opts = { ...opts, markerRoom: next.markerRoom };
        }
      }
      for (const options of [undefined, FRAME]) {
        const plots = plotsOf(buildExportSvg(s, rows, options));
        expect(plots).toHaveLength(count);
        for (const label of shared) expect(new Set(plots.map((svg) => baseline(svg, label).toFixed(4))).size).toBe(1);
        expect(plots.map(tops)).toEqual(plots.map(() => tops(plots[0]!)));
      }
    } finally {
      capture.mockRestore();
    }
  });
}

for (const chartType of ['bar', 'stacked', 'dumbbell']) {
  const rows = PANES.filter((r) => r.p === 'P').flatMap((r) => [{ ...r, s: 'A' }, { ...r, s: 'B', v: '4' }]) as unknown as TidyRow[];
  const specOf = (xAxis: unknown[]): ChartSpec => make(xAxis, { chartType, columns: { x: 'c', value: 'v', series: 's' }, small_multiples: undefined });
  const draw = (s: ChartSpec): Element => renderChart(s, rows, { width: 640, height: 240, document }).svg;
  it(`${chartType}: labels above empty space clear the plot and page/export agree on the rise`, () => {
    const s = specOf([{ x: 39, label: 'Target' }]);
    const live = draw(s);
    const png = [...buildExportSvg(s, rows).querySelectorAll('svg')].find((svg) => svg.hasAttribute('data-margin-top'))!;
    const fromTop = (svg: Element): number => baseline(svg, 'Target') - Number(svg.getAttribute('data-margin-top'));
    expect(fromTop(live)).toBeCloseTo(-8.69, 5);
    expect(fromTop(png)).toBeCloseTo(fromTop(live), 5);
  });
  for (const own of [{ labelDy: 0 }, { labelDy: 7 }, { labelPosition: 'middle' }, { labelPosition: 'bottom' }]) {
    it(`${chartType}: respects ${JSON.stringify(own)} with an automatic neighbour`, () => {
      const marker = { x: 20, label: 'Authored', ...own };
      const lone = draw(specOf([marker]));
      const withOther = draw(specOf([marker, { x: 21, label: 'Automatic' }]));
      const a = labelBox(lone, 'Authored');
      const b = labelBox(withOther, 'Authored');
      if ('labelDy' in own) {
        // Offsets are from the row. Avoiding the hand-placed label can grow the top margin;
        // the author-set offset must not change with it (nor may the label join the stack).
        expect(b.x0).toBe(a.x0);
        expect(b.x1).toBe(a.x1);
        for (const [svg, box] of [[lone, a], [withOther, b]] as const) {
          expect(box.y0 - Number(svg.getAttribute('data-margin-top'))).toBeCloseTo(-5.5 - own.labelDy!, 5);
          expect(box.y1 - box.y0).toBeCloseTo(10.12, 5);
        }
      } else expect(b).toEqual(a);
    });
  }
  for (const labelDx of [0, 4]) it(`${chartType}: labelDx ${labelDx} suppresses only the new default rise`, () => {
    const svg = draw(specOf([{ x: 39, label: 'Own', labelDx }]));
    expect(baseline(svg, 'Own') - Number(svg.getAttribute('data-margin-top'))).toBeCloseTo(2.31, 5);
    expect(svg.querySelectorAll('g.tbl-marker-stem path')).toHaveLength(0);
  });
}

const figures = (s: ChartSpec): Array<[string, Element[]]> => [
  ...[728, 430].map((gridWidth): [string, Element[]] => [`page ${gridWidth}`, renderFigure(s, PANES, { gridWidth, gridGap: 20, document }).panes.map((p) => p.svg!)]),
  ["page, the host's height", renderFigure(s, PANES, { gridWidth: 728, gridGap: 20, height: 200, document }).panes.map((p) => p.svg!)],
  ["PNG", plotsOf(buildExportSvg(s, PANES))],
  ["PNG, rows fitted", plotsOf(buildExportSvg(s, PANES, FRAME))],
];

describe("rows of horizontal panes", () => {
  const LINES2 = "Average of\nall rows";
  const LINES3 = "Average\nof all\nrows";
  for (const [name, xAxis, more] of [
    ["one label of two lines", [{ x: 10, label: LINES2 }], {}],
    ["one of three lines", [{ x: 10, label: LINES3 }], {}],
    ["one in one pane only", [{ x: 10, label: LINES2, facet: "P" }], {}],
    ["one on stacked bars", [{ x: 10, label: LINES2 }], { chartType: "stacked" }],
    ["one over sections (whose first header leaves room for two lines)", [{ x: 10, label: LINES3 }], { columns: { x: "c", value: "v", facet: "p", section: "k" } }],
    ["two that stack", [{ x: 10, label: "Median household" }, { x: 11, label: "National average" }], {}],
  ] as Array<[string, unknown[], Record<string, unknown>]>) {
    it(`line up with ${name}`, () => {
      const bare = tops(renderFigure(make([], more), PANES, { gridWidth: 728, gridGap: 20, document }).panes[0]!.svg!);
      for (const [at, svgs] of figures(make(xAxis, more))) {
        expect(svgs, at).toHaveLength(3);
        const [p, q, r] = svgs.map(tops);
        expect(p!.length, at).toBeGreaterThan(3);
        expect(q, at).toEqual(p);
        expect(r, at).toEqual(p);
        expect(new Set(svgs.map(heightOf)).size, at).toBe(1);
        // The label does take room there, or the test says nothing.
        if (at === "page 728") expect(p![0]!).toBeGreaterThan(bare[0]! + 5);
      }
    });
  }

  it("the figure and its PNG are as tall as the panes drawn", () => {
    const s = make([{ x: 10, label: LINES3 }]);
    const fig = renderFigure(s, PANES, { gridWidth: 728, gridGap: 20, document });
    const plain = renderFigure(make([]), PANES, { gridWidth: 728, gridGap: 20, document });
    expect(fig.paneHeights).toEqual(fig.panes.map((p) => heightOf(p.svg!)));
    const grown = fig.paneHeights![0]! - plain.paneHeights![0]!;
    expect(grown).toBeGreaterThan(5);
    expect(plotsOf(buildExportSvg(s, PANES)).map(heightOf)).toEqual(fig.paneHeights);
    expect(heightOf(buildExportSvg(s, PANES)) - heightOf(buildExportSvg(make([]), PANES))).toBe(grown);
  });

  it("a label that needs no room moves nothing", () => {
    const rowsAt = (xAxis: unknown[]): Array<[string, number[][]]> => figures(make(xAxis, { yAxisPolicy: { min: 0, max: 100 } })).map(([at, svgs]) => [at, svgs.map(tops)]);
    const plain = rowsAt([]);
    for (const m of [{ x: 10, label: "Average", labelDy: 0 }, { x: 40, label: LINES2, labelDx: 4 }, { x: 10, label: LINES2, labelPosition: "middle" }]) expect(rowsAt([m]), JSON.stringify(m)).toEqual(plain);
  });
});

it("a single horizontal chart's PNG is as tall as the page with one label raised off the first bar, so it is not drawn smaller to fit", () => {
  const one = rowsOf({ P: [30, 12, 22, 9] });
  const s = make([{ x: 10, label: "Average of\nall rows" }], { columns: { x: "c", value: "v" }, small_multiples: undefined });
  const plain = { ...s, annotations: undefined } as ChartSpec;
  const page = (c: ChartSpec): number => heightOf(renderChart(c, one, { document, width: 640, height: 180, heightFromModel: true }).svg);
  const grown = page(s) - page(plain);
  expect(grown).toBeGreaterThan(5);
  for (const opts of [undefined, FRAME]) {
    const [png, bare] = [buildExportSvg(s, one, opts), buildExportSvg(plain, one, opts)];
    expect(heightOf(plotsOf(png)[0]!) - heightOf(plotsOf(bare)[0]!)).toBe(grown);
  }
});
