// @vitest-environment jsdom
// A horizontal chart's value-axis marker label (annotations.xAxis) is fitted to the svg as a
// vertical chart's is (annotation-paint.ts fitMarkerLabel), live and in the PNG export.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { fallbackSpec } from "../src/engine/horizontal-panes";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutBoxesOf } from "../src/engine/callout-boxes";
import { edgeLabelWidth, FRAME_LABEL_EDGE_PAD } from "../src/engine/annotation-paint";
import { calloutInk } from "../src/engine/callout-ink";
import { barRects, chartOf, labelBox } from "./helpers/callout-geometry";
import { CALLOUT_HALO_RIM } from "../src/engine/callout-placement";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ROWS = [["North", 12, 30], ["South", 18, 22], ["East", 5, 41]].flatMap(([g, a, b]) => [
  { group: g, s: "A", v: String(a) }, { group: g, s: "B", v: String(b) },
]) as unknown as TidyRow[];
const spec = (chartType: string, markers: unknown[], extra: Record<string, unknown> = {}): ChartSpec => ({
  chartType, title: "t", xAxisType: "categorical", orientation: "horizontal", data: "d.csv",
  columns: { x: "group", series: "s", value: "v" }, annotations: { xAxis: markers }, ...extra,
}) as unknown as ChartSpec;
const live = (s: ChartSpec, width = 728): SVGSVGElement => renderChart(s, ROWS, { width, height: 300, document }).svg as SVGSVGElement;

/** The label whose text starts with `t`: its lines, anchor and x, and its <text>'s y. */
function label(svg: Element, t: string) {
  const el = [...svg.querySelectorAll("text")].find((x) => x.textContent!.startsWith(t))!;
  const attr = (a: string): string | null => el.getAttribute(a) ?? el.closest(`[${a}]`)?.getAttribute(a) ?? null;
  const shifts: number[][] = [];
  for (let n: Element | null = el; n && n.tagName !== "svg"; n = n.parentElement) {
    const m = /translate\(([-\d.]+)(?:,([-\d.]+))?/.exec(n.getAttribute("transform") ?? "");
    if (m) shifts.push([Number(m[1]), Number(m[2] ?? 0)]);
  }
  const lines = el.querySelectorAll("tspan").length ? [...el.querySelectorAll("tspan")].map((s) => s.textContent!) : [el.textContent!];
  return { lines, anchor: attr("text-anchor") ?? "start", x: shifts.reduce((s, p) => s + p[0]!, 0), y: shifts.reduce((s, p) => s + p[1]!, 0) };
}
const span = (l: ReturnType<typeof label>): [number, number] => {
  const w = Math.max(...l.lines.map(edgeLabelWidth));
  return l.anchor === "end" ? [l.x - w, l.x] : l.anchor === "middle" ? [l.x - w / 2, l.x + w / 2] : [l.x, l.x + w];
};

describe("a value-axis marker label on a horizontal chart stays inside the svg", () => {
  for (const type of ["dumbbell", "bar", "stacked"]) {
    it(`${type}: a label past the right edge moves to the left of its line; one inside keeps its place`, () => {
      const hi = type === "stacked" ? "100" : "60";
      const l = live(spec(type, [{ x: "25", label: "Target" }, { x: hi, label: "Far" }]));
      const far = label(l, "Far");
      expect(far.anchor).toBe("end");
      expect(span(far)[1]).toBeLessThanOrEqual(728 - FRAME_LABEL_EDGE_PAD);
      expect(label(l, "Target").anchor).toBe("start");
    });
  }

  it("moves in the PNG export too", () => {
    expect(label(buildExportSvg(spec("dumbbell", [{ x: "60", label: "Far" }]), ROWS), "Far").anchor).toBe("end");
  });

  it("a long label wraps, and its two lines rise so the last sits where one line would", () => {
    const long = label(live(spec("dumbbell", [{ x: "60", label: "A long reference label for this value" }])), "A long");
    expect(long.lines).toHaveLength(2);
    expect(span(long)[1]).toBeLessThanOrEqual(728 - FRAME_LABEL_EDGE_PAD);
    expect(long.y).toBeGreaterThanOrEqual(0);
    const svg = live(spec("dumbbell", [{ x: "60", label: "A long reference label for this value" }]));
    expect(labelBox(svg, long.lines.join('\n')).y1 + 5.5).toBeLessThanOrEqual(Number(svg.dataset.marginTop));
  });

  it("an author's own line breaks are kept above the rows unless an offset fixes their place", () => {
    const svg = live(spec("dumbbell", [{ x: "60", label: "Far\nout" }]));
    const two = label(svg, "Far");
    expect(two.lines).toEqual(["Far", "out"]);
    expect(two.anchor).toBe("end");
    expect(labelBox(svg, 'Far\nout').y1 + 5.5).toBeLessThanOrEqual(Number(svg.dataset.marginTop));
  });

  it("follows a value axis that a pinned range moves", () => {
    const s = spec("dumbbell", [{ x: "25", label: "Target" }, { x: "50", label: "Edge" }], { yAxisPolicy: { min: 0, max: 50 } });
    expect(label(live(s), "Target").anchor).toBe("start");
    expect(label(live(s), "Edge").anchor).toBe("end");
  });
});

// Print's fixture (latex-templates tests/fixtures/charts/bar-horizontal-marker-gutter): the value axis
// starts at the category gutter, 240px here, so that is where a label's line has to be measured from.
describe("beside a wide category gutter the label is fitted where its line is drawn", () => {
  const WIDE = "Households with a net worth of one billion dollars or more";
  const PINNED = "Oneverylongwordtoowideforeithersideofitslinesoitispinnedinsidethesvgsrightedge".repeat(2);
  // Each value's label crosses the right edge as drawn: 90 on the 728px chart, 92 on the 920px export.
  const near = (x = 90) => ({ x, label: "Near the edge" });
  const rows = (o: Record<string, string>[] = [{}]): TidyRow[] => o.flatMap((extra) =>
    [[WIDE, "20"], ["Middle", "60"], ["Lower", "35"]].map(([group, v]) => ({ group, v, ...extra }))) as unknown as TidyRow[];
  const wide = (markers: unknown[], extra: Record<string, unknown> = {}): ChartSpec =>
    spec("bar", markers, { columns: { x: "group", value: "v" }, yAxisPolicy: { min: 0, max: 100 }, ...extra });
  const both = (s: ChartSpec, r: TidyRow[]): Array<[string, SVGSVGElement]> => [
    ["live", renderChart(s, r, { width: 728, height: 300, document }).svg as SVGSVGElement],
    ["export", [...buildExportSvg(s, r).querySelectorAll("svg")].find((x) => (x as SVGSVGElement).dataset.marginLeft) as SVGSVGElement],
  ];
  /** Inside the svg, and 4px to the left of the line at `x` on the axis as drawn. */
  const expectFlipped = (svg: SVGSVGElement, x: number): void => {
    const l = label(svg, "Near");
    const W = Number(svg.getAttribute("width")), ml = Number(svg.dataset.marginLeft), mr = Number(svg.dataset.marginRight);
    expect(ml).toBeGreaterThan(100);
    expect(l.anchor).toBe("end");
    expect(Math.abs(l.x - (ml + (x / 100) * (W - ml - mr) - 4))).toBeLessThan(1);
    expect(span(l)[1]).toBeLessThanOrEqual(W - FRAME_LABEL_EDGE_PAD);
  };

  const TWO = [{ s: "A" }, { s: "B" }];
  const shapes: Array<[string, Record<string, unknown>, TidyRow[]]> = [
    ["plain", {}, rows()],
    ["grouped", { columns: { x: "group", value: "v", series: "s" } }, rows(TWO)],
    ["sectioned", { columns: { x: "group", value: "v", section: "s" } }, rows(TWO)],
    ["stacked", { chartType: "stacked", columns: { x: "group", value: "v", series: "s" } }, rows([{ s: "A" }])],
    ["dumbbell", { chartType: "dumbbell", columns: { x: "group", value: "v", series: "s" } }, rows(TWO)],
  ];
  for (const [name, extra, r] of shapes) {
    it(`${name}: live`, () => expectFlipped(both(wide([near()], extra), r)[0]![1], 90));
    it(`${name}: in the export`, () => expectFlipped(both(wide([near(92)], extra), r)[1]![1], 92));
  }

  it("a label too wide for either side is pinned inside the right edge", () => {
    for (const [, svg] of both(wide([{ x: 50, label: PINNED, labelPosition: "bottom" }]), rows())) {
      expect(Math.abs(span(label(svg, "Onevery"))[1] - (Number(svg.getAttribute("width")) - FRAME_LABEL_EDGE_PAD))).toBeLessThan(1);
    }
  });

  it("a label on the left of a line near the gutter fits, so it keeps the side its author gave", () => {
    for (const [, svg] of both(wide([{ x: 0, label: "Zero reference", labelSide: "left" }]), rows())) {
      expect(label(svg, "Zero").anchor).toBe("end");
    }
  });

  it("horizontal panes: each pane by its own edges, live and in the export", () => {
    const s = wide([near(85)], { columns: { x: "group", value: "v", facet: "s" }, small_multiples: {} });
    const fig = renderFigure(s, rows(TWO), { width: 1100, document } as never) as { panes: Array<{ svg: SVGSVGElement }> };
    const cells = [...buildExportSvg(s, rows(TWO)).querySelectorAll("svg")].filter((c) => (c as SVGSVGElement).dataset.marginLeft) as SVGSVGElement[];
    for (const svgs of [fig.panes.map((p) => p.svg), cells]) {
      expect(svgs).toHaveLength(2);
      expectFlipped(svgs[0]!, 85); // the pane with the gutter
      expect(span(label(svgs[1]!, "Near"))[1]).toBeLessThanOrEqual(Number(svgs[1]!.getAttribute("width")) - FRAME_LABEL_EDGE_PAD);
    }
  });

  it("horizontal panes folded into one chart, with a line of one pane only", () => {
    const s = wide([{ ...near(), facet: "B" }], { columns: { x: "group", value: "v", facet: "s" }, small_multiples: {} });
    const fb = fallbackSpec(s, rows(TWO), "blocks");
    expectFlipped(renderChart(fb.spec, fb.rows, { width: 728, height: 400, document }).svg as SVGSVGElement, 90);
  });
});

// Labels that would print over one another are stacked above the rows (marker-stack.ts).
describe("top labels that would overlap on a horizontal chart are stacked above the rows", () => {
  const m = (x: number, label: string, o: Record<string, unknown> = {}) => ({ x, label, ...o });
  const CLOSE = [m(20, "Median household"), m(22, "National average"), m(24, "Average before the law")];
  const rows = ["North", "South", "East", "West"].map((group, i) => ({ group, v: String(20 + i * 9) })) as unknown as TidyRow[];
  const bar = (markers: unknown[], extra: Record<string, unknown> = {}): ChartSpec =>
    spec("bar", markers, { columns: { x: "group", value: "v" }, yAxisPolicy: { min: 0, max: 60 }, ...extra });
  const draw = (s: ChartSpec, o: Record<string, unknown> = {}, r = rows): SVGSVGElement =>
    renderChart(s, r, { width: 400, height: 200, heightFromModel: true, document, ...o }).svg as SVGSVGElement;
  const plotOf = (root: Element): SVGSVGElement[] => [...root.querySelectorAll("svg")].filter((x) => (x as SVGSVGElement).dataset.marginLeft) as SVGSVGElement[];
  const H = (svg: Element): number => Number(svg.getAttribute("height"));
  const top = (svg: SVGSVGElement): number => Number(svg.dataset.marginTop);
  const rects = (svg: Element): string[] => [...svg.querySelectorAll('g[aria-label="bar"] rect')].map((r) => `${r.getAttribute("width")}x${r.getAttribute("height")}`);
  const stems = (svg: Element): Element[] => [...svg.querySelectorAll("g.tbl-marker-stem path")];
  const box = (l: ReturnType<typeof label>) => ({ x: span(l), y: [l.y, l.y + l.lines.length * 11] as [number, number] });
  const expectApart = (svg: SVGSVGElement, texts: string[]): void => {
    const bs = texts.map((t) => box(label(svg, t)));
    bs.forEach((a, i) => {
      expect(a.y[0]).toBeGreaterThanOrEqual(0);
      expect(a.x[0]).toBeGreaterThanOrEqual(0);
      expect(a.x[1]).toBeLessThanOrEqual(Number(svg.getAttribute("width")));
      for (const b of bs.slice(i + 1)) expect(a.x[0] < b.x[1] && b.x[0] < a.x[1] && a.y[0] < b.y[1] && b.y[0] < a.y[1]).toBe(false);
    });
  };
  const NAMES = ["Median", "National", "Average"];

  it("live, every width from 390px: none over another, each with its line carried up to it", () => {
    for (let width = 390; width <= 760; width += 10) {
      const svg = draw(bar(CLOSE), { width });
      expectApart(svg, NAMES);
      expect(stems(svg)).toHaveLength(3);
    }
  });

  it("in the PNG export", () => {
    const [svg] = plotOf(buildExportSvg(bar(CLOSE), rows));
    expectApart(svg!, NAMES);
    expect(stems(svg!)).toHaveLength(3);
  });

  it("right of the lines the rightmost line's label is lowest; left of them the leftmost line's", () => {
    const y = (svg: SVGSVGElement) => NAMES.map((t) => label(svg, t).y);
    const [a, b, c] = y(draw(bar(CLOSE)));
    expect(a!).toBeLessThan(b!);
    expect(b!).toBeLessThan(c!);
    const right = draw(bar([m(55, "Median household"), m(57, "National average"), m(59, "Average before the law")]));
    expect(label(right, "Median").anchor).toBe("end");
    const [d, e, f] = y(right);
    expect(d!).toBeGreaterThan(e!);
    expect(e!).toBeGreaterThan(f!);
  });

  it("labels clear of bars still stand above the rows, with carried lines", () => {
    const svg = draw(bar([m(25, "Low"), m(40, "High")]));
    expect(stems(svg)).toHaveLength(2);
    expect(H(svg)).toBe(200);
    expect(label(svg, "Low").y).toBe(label(svg, "High").y);
    expect(labelBox(svg, 'Low').y1 + 5.5).toBeLessThanOrEqual(top(svg));
  });

  it("the chart grows by the stack's room and the rows keep their size; a host's height holds", () => {
    const plain = draw(bar([]));
    const svg = draw(bar(CLOSE));
    expect(H(svg)).toBeGreaterThan(200);
    expect(H(svg) - 200).toBe(top(svg) - top(plain));
    expect(rects(svg)).toEqual(rects(plain));
    const host = draw(bar(CLOSE), { heightFromModel: undefined });
    expect(H(host)).toBe(200);
    expectApart(host, NAMES);
    expect(rects(host)).not.toEqual(rects(plain));
  });

  it("a label with its own labelDy stays where it was, and the others clear it", () => {
    const svg = draw(bar([m(20, "Median household"), m(22, "National average", { labelDy: 4 })]));
    const own = label(svg, "National");
    const lone = draw(bar([m(22, "National average", { labelDy: 4 })]));
    expect(own.y - top(svg)).toBeCloseTo(label(lone, "National").y - top(lone), 5);
    expect(stems(svg)).toHaveLength(1);
    expectApart(svg, ["Median", "National"]);
  });

  it("a label with its own labelSide or labelDx keeps it in the stack", () => {
    const svg = draw(bar([m(38, "Median household", { labelSide: "left" }), m(36, "National average", { labelSide: "left" }), m(37, "Middle one", { labelSide: "middle" }), m(39, "Shifted", { labelDx: -20 })]));
    expect([label(svg, "Median").anchor, label(svg, "National").anchor, label(svg, "Middle").anchor]).toEqual(["end", "end", "middle"]);
    const lineX = Number(svg.dataset.marginLeft) + (39 / 60) * (400 - Number(svg.dataset.marginLeft) - Number(svg.dataset.marginRight));
    expect(Math.abs(label(svg, "Shifted").x - (lineX - 20))).toBeLessThan(1);
    expectApart(svg, ["Median", "National", "Middle", "Shifted"]);
  });

  for (const labelDx of [0, 4]) it(`labelDx ${labelDx} still stacks colliding labels and keeps their horizontal nudges`, () => {
    const svg = draw(bar([m(20, "First reference", { labelDx }), m(20.2, "Second reference", { labelDx })]));
    expectApart(svg, ["First", "Second"]);
    expect(label(svg, "First").y).not.toBe(label(svg, "Second").y);
    for (const [name, value] of [["First", 20], ["Second", 20.2]] as const) {
      const x = Number(svg.dataset.marginLeft) + (value / 60) * (400 - Number(svg.dataset.marginLeft) - Number(svg.dataset.marginRight));
      expect(label(svg, name).x).toBeCloseTo(x + labelDx + 0.5, 5);
    }
  });

  it("more labels than are laid out one by one, and labels no layout fits, still stand apart", () => {
    const seven = [10, 12, 14, 16, 18, 20, 22].map((x, i) => m(x, `Reference label ${i}`));
    expectApart(draw(bar(seven)), seven.map((s) => s.label));
    const long = "Averyveryverylongsinglewordthatfitsonneithersideofitsline";
    const svg = draw(bar([m(30, `A${long}`), m(31, `B${long}`)]));
    expect(label(svg, "AAv").y).not.toBe(label(svg, "BAv").y);
    expectApart(svg, ["AAv", "BAv"]);
  });

  it("clear of value ticks drawn above the rows", () => {
    for (const extra of [{}, { columns: { x: "group", value: "v", section: "sec" } }]) {
      const svg = draw(bar(CLOSE, { x_axis_ticks: "top", ...extra }), {}, rows.map((r, i) => ({ ...r, sec: i < 2 ? "One" : "Two" })) as unknown as TidyRow[]);
      const ticks = [...svg.querySelectorAll("text")].filter((t) => /^\d+$/.test(t.textContent!));
      expect(ticks.length).toBeGreaterThan(3);
      const ys = ticks.map((t) => label({ querySelectorAll: () => [t] } as unknown as Element, "").y);
      for (const n of NAMES) for (const y of ys) {
        const l = label(svg, n);
        expect(l.y + l.lines.length * 11 <= y + 2 || l.y >= y + 8).toBe(true);
      }
    }
  });

  const TWO = ["A", "B"].flatMap((s) => rows.map((r) => ({ ...r, s }))) as unknown as TidyRow[];
  const paned = (markers: unknown[], extra: Record<string, unknown> = {}): ChartSpec =>
    bar(markers, { columns: { x: "group", value: "v", facet: "s", ...extra }, small_multiples: {} });

  it("horizontal panes leave the same room, so a pane without a stack keeps its rows level", () => {
    const s = paned([m(20, "Median household", { facet: "A" }), m(22, "National average", { facet: "A" }), m(24, "National average", { facet: "B" })]);
    const fig = renderFigure(s, TWO, { width: 900, document } as never) as { panes: Array<{ svg: SVGSVGElement }>; paneHeights?: number[] };
    const cells = plotOf(buildExportSvg(s, TWO));
    for (const svgs of [fig.panes.map((p) => p.svg), cells]) {
      expect(stems(svgs[0]!)).toHaveLength(2);
      expect(stems(svgs[1]!)).toHaveLength(1);
      expect(top(svgs[0]!)).toBeGreaterThan(18);
      expect(top(svgs[1]!)).toBe(top(svgs[0]!));
      expect(H(svgs[1]!)).toBe(H(svgs[0]!));
      expectApart(svgs[0]!, ["Median", "National"]);
    }
    expect(fig.paneHeights).toEqual(fig.panes.map((p) => H(p.svg)));
    expect(cells[0]!.getAttribute("viewBox") ?? `0 0 0 ${H(cells[0]!)}`).toContain(String(H(cells[0]!)));
  });

  it("panes folded into one chart: grouped by the facet, and in blocks, where the section gap grows", () => {
    const g = fallbackSpec(paned([m(20, "Total one", { facet: "A" }), m(22, "Total two", { facet: "B" })], { series: "s" }), TWO, "grouped");
    for (const width of [390, 400, 560]) expectApart(draw(g.spec, { width, paletteSeries: g.paletteSeries }, g.rows), ["A: Total", "B: Total"]);
    const inB = [m(20, "Median household", { facet: "B" }), m(22, "National average", { facet: "B" }), m(23, "Average before the law", { facet: "B" }), m(24, "Yet another label", { facet: "B" })];
    const fb = fallbackSpec(paned(inB), TWO, "blocks");
    const none = fallbackSpec(paned([]), TWO, "blocks");
    const svg = draw(fb.spec, { height: 400 }, fb.rows);
    const plain = draw(none.spec, { height: 400 }, none.rows);
    expectApart(svg, [...NAMES, "Yet"]);
    expect(H(svg)).toBeGreaterThan(H(plain));
    expect(rects(svg)).toEqual(rects(plain));
    expect(top(svg)).toBe(top(plain));
  });

  // Bar callouts are laid out against the rows, so they need the rows as the stack leaves them.
  describe("bar callouts stand on the rows the stack leaves", () => {
    const four = ["A", "B", "C", "D"];
    const same = four.map((group) => ({ group, v: "30" })) as unknown as TidyRow[];
    const EIGHT = Array.from({ length: 8 }, (_, i) => m(20 + 0.2 * i, `marker ${i}`));
    const points = four.map((x, i) => ({ x, y: 30, label: `Callout ${i} first line\nsecond line\nthird line` }));
    const noted = (extra: Record<string, unknown> = {}, markers: unknown[] = EIGHT): ChartSpec =>
      bar([], { yAxisPolicy: { min: 0, max: 100 }, annotations: { xAxis: markers, points }, ...extra });
    /** The callouts as drawn: all inside the svg, and none over another's text. */
    const expectClear = (svg: SVGSVGElement): void => {
      const bs = calloutBoxesOf(svg);
      expect(bs).toHaveLength(4);
      bs.forEach((a, i) => {
        expect(a.y0).toBeGreaterThanOrEqual(0);
        expect(a.y1).toBeLessThanOrEqual(H(svg));
        for (const b of bs.slice(i + 1)) expect(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 2 * CALLOUT_HALO_RIM && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1).toBe(false);
      });
    };

    it("in a height the host fixes, callouts moved together by the rows giving way still clear one another", () => {
      const svg = draw(noted(), { heightFromModel: false }, same);
      expect(H(svg)).toBe(200);
      expect(top(svg)).toBeGreaterThan(90);
      expectClear(svg);
    });

    it("on an axis free to grow for the callouts, in either kind of height", () => {
      for (const heightFromModel of [true, false]) {
        const svg = draw(noted({ yAxisPolicy: { min: 0 } }), { heightFromModel, height: 260 }, same);
        expectClear(svg);
        expectApart(svg, EIGHT.map((x) => x.label));
      }
    });

    // Dark and light bars by turns, so a label judged against the rows before the stack takes the wrong ink.
    const FILLS: Record<string, string> = { A: "#1A1A2E", B: "#F2E6B8", C: "#1A1A2E", D: "#F2E6B8" };
    const inked = (o: Record<string, unknown>): ChartSpec =>
      noted({ category_colors: FILLS, annotations: { xAxis: EIGHT, points: four.map((x, i) => ({ x, y: 30, label: `Ink${i}`, ...o })) } });
    const long = four.map((group) => ({ group, v: "95" })) as unknown as TidyRow[];

    it("their ink is chosen from the bars under them as drawn: laid out inside a bar, or placed there by hand", () => {
      for (const heightFromModel of [true, false]) for (const o of [{}, { dx: 0, dy: 0 }]) {
        const svg = draw(inked(o), { heightFromModel }, long);
        const rects = barRects(chartOf(svg));
        expect(rects).toHaveLength(4);
        four.forEach((g, i) => {
          const el = [...svg.querySelectorAll("text")].find((x) => x.textContent === `Ink${i}`)!;
          const b = labelBox(chartOf(svg), `Ink${i}`);
          const [cy, row] = [(b.y0 + b.y1) / 2, rects[i]!];
          if (!("dy" in o)) expect(cy > row.y0 && cy < row.y1, `${g} on its row`).toBe(true);
          const under = rects.flatMap((q, k) => (Math.min(q.y1, b.y1) - Math.max(q.y0, b.y0) > 0.5 ? [FILLS[four[k]!]!] : []));
          if (under.length === 1) expect(el.closest("[fill]")!.getAttribute("fill"), `${g} ${JSON.stringify(o)}`).toBe(calloutInk(under).ink);
        });
      }
    });

    it("laid-out callouts keep clear of one placed by hand, where its row is drawn", () => {
      const pts = points.map((p, i) => (i === 1 ? { ...p, position: "right" } : p));
      const svg = draw(noted({ annotations: { xAxis: EIGHT, points: pts } }), { heightFromModel: false, height: 260 }, same);
      expectClear(svg);
    });

    it("the validator is told of the layout drawn, once, and of no layout before it", () => {
      const tight = noted({ category_colors: FILLS, annotations: { xAxis: EIGHT, points: four.map((x, i) => ({ x, y: 95, label: `Ink${i} first line\nsecond line\nthird line` })) } });
      const told = (o: Record<string, unknown>): { warnings: string[]; room: unknown } => {
        const warnings: string[] = [];
        const r = renderChart(tight, long, { width: 400, height: 200, measureOnly: (w: string) => warnings.push(w), ...o } as never) as unknown as { markerRoom?: unknown };
        return { warnings, room: r.markerRoom };
      };
      const first = told({});
      expect(first.warnings.length).toBeGreaterThan(0);
      expect(new Set(first.warnings).size).toBe(first.warnings.length);
      const room = { top: top(draw(tight, { heightFromModel: false }, long)) - 18, gap: 0 };
      expect(room.top).toBeGreaterThan(0);
      // Given the room at the start there is one layout, so its warnings are the drawn chart's.
      expect(first.warnings).toEqual(told({ markerRoom: room }).warnings);
    });

    it("in panes and in the PNG export", () => {
      const paned = ["P", "Q"].flatMap((pane) => same.map((r) => ({ ...r, pane }))) as unknown as TidyRow[];
      const s = noted({ columns: { x: "group", value: "v", facet: "pane" }, small_multiples: { columns: 2 } });
      const fig = renderFigure(s, paned, { width: 900, height: 200, document });
      for (const p of fig.panes) expectClear(p.svg as SVGSVGElement);
      for (const svg of plotOf(buildExportSvg(noted(), same, { frame: { width: 700, height: 420, fitRows: true } } as never))) expectClear(svg);
    });

    it("a shared stack leaves rows and callouts in both panes of a fitted PNG", () => {
      const paned = ["P", "Q"].flatMap((pane) => same.map((r) => ({ ...r, pane }))) as unknown as TidyRow[];
      const s = noted({ columns: { x: "group", value: "v", facet: "pane" }, small_multiples: { columns: 2 } });
      const svgs = plotOf(buildExportSvg(s, paned, { frame: { width: 900, height: 420, fitRows: true } } as never));
      expect(svgs).toHaveLength(2);
      for (const svg of svgs) {
        expectClear(svg);
        expectApart(svg, EIGHT.map((m) => m.label));
        expect(top(svg)).toBeLessThan(H(svg) - 26);
      }
    });
  });

  it("a framed export with fitRows stays on its frame", () => {
    const many = Array.from({ length: 24 }, (_, i) => ({ group: `Row ${i}`, v: String(20 + i) })) as unknown as TidyRow[];
    const frame = { width: 1000, height: 600, fitRows: true };
    const out = buildExportSvg(bar(CLOSE), many, { frame } as never);
    expect(H(out)).toBe(600);
    expectApart(plotOf(out)[0]!, NAMES);
    const two = ["A", "B"].flatMap((s) => many.map((r) => ({ ...r, s }))) as unknown as TidyRow[];
    const panes = buildExportSvg(paned(CLOSE), two, { frame } as never);
    expect(H(panes)).toBe(600);
    expectApart(plotOf(panes)[0]!, NAMES);
  });
});
