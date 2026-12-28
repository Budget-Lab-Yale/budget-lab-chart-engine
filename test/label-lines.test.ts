// @vitest-environment jsdom
// Labels and ticks of several lines take their room away from the marks, and a segment label belongs to the
// part of its segment that is drawn: live and in the PNG export.
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure, renderPane } from "../src/engine/index";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { textBox, type Box } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown>): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const STACK = rowsOf("c,v,s", ["a,10,A", "a,12,B", "b,20,A", "b,22,B", "c,9,A", "c,9,B"]);
const HORIZONTAL = { orientation: "horizontal" };

type Rect = Box & { series: string };
const plotsIn = (root: Element): SVGSVGElement[] => [root, ...root.querySelectorAll("svg")].filter((x) => (x as SVGSVGElement).dataset?.marginLeft) as SVGSVGElement[];
/** The chart live (at the height the engine picks, unless given) and in the PNG export. */
const drawn = (s: ChartSpec, r: TidyRow[], height?: number): Array<[string, SVGSVGElement]> => {
  const h = height ?? (s.orientation === "horizontal" || s.chartType === "dumbbell" ? horizontalBarChartHeight(s, r) : 400);
  const live = renderChart(s, r, { width: 728, height: h, ...(height == null ? { heightFromModel: true } : {}), document }).svg as SVGSVGElement;
  const png = plotsIn(buildExportSvg(s, r));
  expect(png).toHaveLength(1);
  return [["live", live], ["png", png[0]!]];
};
const linesOf = (t: Element): string => { const s = [...t.querySelectorAll("tspan")]; return (s.length ? s.map((x) => x.textContent) : [t.textContent]).join("|"); };
const texts = (svg: Element, group: (g: Element) => boolean): Array<Box & { text: string }> =>
  [...svg.querySelectorAll('g[aria-label="text"] text')].filter((t) => group(t.parentElement!)).map((t) => ({ ...textBox(t), text: linesOf(t) }));
/** Net totals and waterfall levels: the only 700-weight text. */
const totals = (svg: Element) => texts(svg, (g) => g.getAttribute("font-weight") === "700" && g.getAttribute("font-size") !== "13");
const segmentLabels = (svg: Element) => texts(svg, (g) => g.classList.contains("tbl-segment-label"));
const ticks = (svg: Element, anchor: "top" | "bottom" = "bottom") => {
  const all = texts(svg, (g) => g.getAttribute("font-size") === "10.5" && g.getAttribute("text-anchor") !== "end");
  const mid = (Number(svg.getAttribute("height"))) / 2;
  return all.filter((b) => (anchor === "bottom" ? b.y1 > mid : b.y1 <= mid));
};
const bars = (svg: Element): Rect[] =>
  [...svg.querySelectorAll('g[aria-label="bar"] rect')].map((r) => {
    const [tx, ty] = translateOf(r);
    const n = (a: string): number => Number(r.getAttribute(a));
    return { x0: tx + n("x"), y0: ty + n("y"), x1: tx + n("x") + n("width"), y1: ty + n("y") + n("height"), series: r.getAttribute("data-series") ?? "" };
  });
const meet = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const frame = (svg: SVGSVGElement) => ({
  top: Number(svg.dataset.marginTop),
  bottom: Number(svg.getAttribute("height")) - Number(svg.dataset.marginBottom),
  left: Number(svg.dataset.marginLeft),
  right: Number(svg.getAttribute("width")) - Number(svg.dataset.marginRight),
});
const clearOf = (labels: Box[], others: Box[]): void => { for (const l of labels) for (const o of others) expect(meet(l, o), JSON.stringify([l, o])).toBe(false); };
const clearOfEachOther = (labels: Box[]): void => labels.forEach((a, i) => clearOf([a], labels.slice(i + 1)));

describe("net totals of several lines", () => {
  for (const [name, suffix, lines] of [["two", "\nM", 2], ["three", "\nM\nM", 3], ["five", "\n1\n2\n3\n4", 5]] as const) {
    it(`${name} lines above a stack: the last where one line stands, all inside the plot`, () => {
      const [one, many] = ["", suffix].map((value_suffix) => drawn(spec("stacked", { value_suffix }), STACK));
      many!.forEach(([medium, svg], i) => {
        const labels = totals(svg);
        expect(labels, medium).toHaveLength(3);
        clearOf(labels, bars(svg));
        const gap = (s: SVGSVGElement): number => bars(s).find((b) => b.series === "B")!.y0 - totals(s)[0]!.y1;
        expect(gap(svg), medium).toBeCloseTo(gap(one![i]![1]), 6);
        for (const l of labels) {
          expect(l.text.split("|")).toHaveLength(lines);
          expect(l.y0, medium).toBeGreaterThanOrEqual(frame(svg).top);
        }
      });
    });
    it(`${name} lines beside a horizontal stack clear every bar, tick and other total`, () => {
      for (const [medium, svg] of drawn(spec("stacked", { ...HORIZONTAL, value_suffix: suffix }), STACK)) {
        const labels = totals(svg);
        expect(labels.map((l) => l.text.split("|").length), medium).toEqual([lines, lines, lines]);
        clearOf(labels, bars(svg));
        clearOf(labels, ticks(svg));
        clearOfEachOther(labels);
        for (const l of labels) expect(l.x1).toBeLessThanOrEqual(frame(svg).right);
      }
    });
  }

  it("the axis grows for them in a short plot, and keeps its own ticks when it needn't", () => {
    const s = spec("stacked", { value_suffix: "\nM\nM\nM" });
    const at = (height: number) => renderPane(s, STACK, { width: 728, height, document });
    for (const h of [140, 180, 240]) {
      const svg = at(h).svg as SVGSVGElement;
      for (const l of totals(svg)) expect(l.y0, String(h)).toBeGreaterThanOrEqual(frame(svg).top);
      clearOf(totals(svg), bars(svg));
    }
    expect(at(180).yDomain[1]).toBeGreaterThan(at(600).yDomain[1]);
    expect(at(180).yDomain[0]).toBe(0);
  });

  it("at a pinned axis end the top margin holds the further lines", () => {
    const full = rowsOf("c,v,s", ["a,10,A", "a,12,B", "b,25,A", "b,25,B"]);
    const s = spec("stacked", { value_suffix: "\nM\nM", yAxisPolicy: { min: 0, max: 50 } });
    for (const [medium, svg] of drawn(s, full)) {
      expect(frame(svg).top, medium).toBe(18 + 24);
      for (const l of totals(svg)) expect(l.y0, medium).toBeGreaterThanOrEqual(0);
      clearOf(totals(svg), bars(svg));
    }
    expect(renderPane(s, full, { width: 728, height: 400, document }).yDomain).toEqual([0, 50]);
  });

  it("on a reversed axis they grow down from the stack's end", () => {
    const s = spec("stacked", { value_suffix: "\nM\nM\nM\nM", yAxisPolicy: { min: 80, max: 0 } });
    for (const [, svg] of drawn(s, STACK)) clearOf(totals(svg), bars(svg));
  });

  it("rows too thin for the lines print each total on one line", () => {
    const s = spec("stacked", { ...HORIZONTAL, value_suffix: "\nM\n\nx" });
    const svg = renderChart(s, STACK, { width: 728, height: 130, document }).svg as SVGSVGElement;
    expect(totals(svg).map((l) => l.text)).toEqual(["22 M x", "42 M x", "18 M x"]);
    clearOf(totals(svg), bars(svg));
    clearOfEachOther(totals(svg));
  });

  it("a row on its own keeps its lines at the engine's height, and prints one where the plot is too short", () => {
    const one = rowsOf("c,v,s,g", ["a,10,A,G", "a,12,B,G"]);
    const s = spec("stacked", { ...HORIZONTAL, value_suffix: "\nM\nM\nM" });
    for (const sectioned of [s, { ...s, columns: { ...s.columns, section: "g" } } as ChartSpec]) {
      for (const [medium, svg] of drawn(sectioned, one)) {
        expect(totals(svg).map((l) => l.text), medium).toEqual(["22|M|M|M"]);
        clearOf(totals(svg), [...bars(svg), ...ticks(svg)]);
      }
      for (const height of [70, 90, 110]) {
        const svg = renderChart(sectioned, one, { width: 728, height, document }).svg as SVGSVGElement;
        expect(totals(svg).map((l) => l.text), String(height)).toEqual(["22 M M M"]);
        clearOf(totals(svg), [...bars(svg), ...ticks(svg)]);
      }
    }
  });

  it("a hook's line breaks are placed the same way", () => {
    const hooks = { valueLabel: ({ rendered }: { rendered: string }) => `${rendered}\nx\ny` };
    const svg = renderChart(spec("stacked", {}), STACK, { width: 728, height: 400, document, hooks: hooks as never }).svg as SVGSVGElement;
    expect(totals(svg)[0]!.text).toBe("22|x|y");
    clearOf(totals(svg), bars(svg));
  });

  it("a callout keeps clear of every line", () => {
    const s = spec("stacked", { value_suffix: "\nM\nM", annotations: { points: [{ x: "b", y: 42, label: "Note" }] } });
    for (const [, svg] of drawn(s, STACK)) {
      const note = texts(svg, () => true).find((t) => t.text === "Note")!;
      clearOf([note], totals(svg));
    }
  });
});

describe("waterfall levels of several lines", () => {
  const LEVELS = rowsOf("c,v,k", ["S,5,total", "U,3,", "D,-2,", "E,6,total"]);
  const wf = (extra: Record<string, unknown>): ChartSpec => spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, valueLabels: { show: true }, ...extra });

  for (const lines of [2, 3, 5]) {
    it(`${lines} lines clear every bar, above a rising one and below a falling one`, () => {
      for (const [medium, svg] of drawn(wf({ value_suffix: "\nM".repeat(lines - 1) }), LEVELS)) {
        const labels = totals(svg);
        expect(labels.map((l) => l.text.split("|").length), medium).toEqual([lines, lines, lines, lines]);
        clearOf(labels, bars(svg));
        for (const l of labels) expect(l.y0, medium).toBeGreaterThanOrEqual(frame(svg).top);
      }
    });
  }

  it("small multiples: level plots and clear labels, the axis pinned or not", () => {
    const rows = rowsOf("c,v,k,p", ["S,5,total,x", "U,3,,x", "D,-2,,x", "S,1,total,y", "U,1,,y", "D,-1,,y"]);
    const columns = { x: "c", value: "v", kind: "k", facet: "p" };
    for (const yAxisPolicy of [undefined, { min: 0, max: 8 }]) {
      const s = wf({ columns, small_multiples: { mode: "shared" }, value_suffix: "\nM\nM", ...(yAxisPolicy ? { yAxisPolicy } : {}) });
      const live = renderFigure(s, rows, { width: 350, height: 260, document } as never).panes.map((p) => p.svg as SVGSVGElement);
      for (const panes of [live, plotsIn(buildExportSvg(s, rows))]) {
        expect(panes).toHaveLength(2);
        expect(new Set(panes.map((p) => frame(p).top)).size).toBe(1);
        for (const p of panes) {
          const labels = texts(p, (g) => g.getAttribute("font-weight") === "700");
          expect(labels).toHaveLength(3);
          clearOf(labels, bars(p));
          for (const l of labels) expect(l.y0).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe("a segment label where a pinned axis cuts the segment", () => {
  const s = (extra: Record<string, unknown>): ChartSpec =>
    spec("stacked", { yAxisPolicy: { min: 0, max: 50 }, barStack: { netDisplay: "none" }, valueLabels: { show: true }, ...extra });
  const visible = (b: Rect, svg: SVGSVGElement): Box => {
    const f = frame(svg);
    return { x0: Math.max(b.x0, f.left), x1: Math.min(b.x1, f.right), y0: Math.max(b.y0, f.top), y1: Math.min(b.y1, f.bottom) };
  };
  const centre = (b: Box, sideways: boolean): number => (sideways ? b.x0 + b.x1 : b.y0 + 0.71 * 10 - 3.2 + (b.y0 + 0.71 * 10 - 3.2)) / 2;

  for (const sideways of [false, true]) {
    const o = sideways ? HORIZONTAL : {};
    it(`${sideways ? "horizontal" : "vertical"}: at the middle of the part drawn`, () => {
      for (const [medium, svg] of drawn(s(o), rowsOf("c,v,s", ["a,100,A"]))) {
        const [label] = segmentLabels(svg);
        const part = visible(bars(svg)[0]!, svg);
        const mid = sideways ? (part.x0 + part.x1) / 2 : (part.y0 + part.y1) / 2;
        expect(Math.abs(centre(label!, sideways) - mid), medium).toBeLessThan(1);
      }
    });
    it(`${sideways ? "horizontal" : "vertical"}: none on a part too small for it, or past the end`, () => {
      // A ends at 49, so 1 of B's 40 is drawn (under 25px) and C is wholly past the end.
      for (const [medium, svg] of drawn(s(o), rowsOf("c,v,s", ["a,49,A", "a,40,B", "a,30,C"]))) {
        expect(segmentLabels(svg).map((l) => l.text), medium).toEqual(["49"]);
      }
      const r = renderChart(s(o), rowsOf("c,v,s", ["a,49,A", "a,40,B"]), { width: 728, height: 400, document });
      expect(r.segmentLabelsDropped).toBe(true);
    });
  }

  it("a pinned lower end cuts the other way", () => {
    const r = rowsOf("c,v,s", ["a,60,A", "a,40,B"]);
    for (const [medium, svg] of drawn(s({ yAxisPolicy: { min: 40, max: 100 } }), r)) {
      const [a] = segmentLabels(svg);
      const part = visible(bars(svg)[0]!, svg);
      expect(Math.abs(centre(a!, false) - (part.y0 + part.y1) / 2), medium).toBeLessThan(1);
    }
  });

  it("a horizontal part narrower than its label draws none, though over 25px", () => {
    const wide = s({ ...HORIZONTAL, value_suffix: " million dollars", yAxisPolicy: { min: 0, max: 50 } });
    for (const [medium, svg] of drawn(wide, rowsOf("c,v,s", ["a,47,A", "a,40,B"]))) {
      expect(segmentLabels(svg).map((l) => l.text), medium).toEqual(["47 million dollars"]);
    }
  });

  it("a horizontal part is measured on the plot between the margins it is drawn with", () => {
    const at = (marginRight: number) => renderChart(s(HORIZONTAL), rowsOf("c,v,s", ["a,46,A", "a,40,B"]), { width: 728, height: 180, marginRight, document });
    const svg = at(500).svg as SVGSVGElement;
    const part = visible(bars(svg)[1]!, svg);
    expect(part.x1 - part.x0).toBeLessThan(25);
    expect(segmentLabels(svg).map((l) => l.text)).toEqual(["46"]);
    expect(at(500).segmentLabelsDropped).toBe(true);
    expect(segmentLabels(at(20).svg).map((l) => l.text)).toEqual(["46", "40"]);
    expect(at(20).segmentLabelsDropped).toBeFalsy();
  });

  it("stays centred on the part drawn under a segment gap", () => {
    const r = rowsOf("c,v,s", ["a,60,A", "a,40,B"]);
    for (const yAxisPolicy of [{ min: 40, max: 100 }, { min: 0, max: 80 }]) {
      const gapped = s({ yAxisPolicy, barStack: { netDisplay: "none", segmentGap: 12 } });
      for (const [medium, svg] of drawn(gapped, r)) {
        const labels = segmentLabels(svg);
        bars(svg).forEach((b, i) => {
          const part = visible(b, svg);
          expect(Math.abs(centre(labels[i]!, false) - (part.y0 + part.y1) / 2), `${medium} ${yAxisPolicy.min} ${i}`).toBeLessThan(1);
        });
      }
    }
  });
});

describe("value ticks of several lines on a horizontal chart", () => {
  const TYPES: Array<[string, ChartSpec, TidyRow[]]> = [
    ["bar", spec("bar", { ...HORIZONTAL, columns: { x: "c", value: "v" } }), rowsOf("c,v", ["a,3", "b,5", "c,5"])],
    ["grouped bar", spec("bar", HORIZONTAL), STACK],
    ["sectioned bar", spec("bar", { ...HORIZONTAL, columns: { x: "c", value: "v", section: "g" } }), rowsOf("c,v,g", ["a,3,x", "b,5,y", "c,5,y"])],
    ["stacked", spec("stacked", { ...HORIZONTAL, barStack: { netDisplay: "none" } }), STACK],
    ["dumbbell", spec("dumbbell", {}), STACK],
  ];
  for (const [name, s, r] of TYPES) {
    for (const lines of [2, 3]) {
      it(`${name}, ${lines} lines: the first where one line stands, the rows as they were, room below`, () => {
        const [one, many] = ["", "\nM".repeat(lines - 1)].map((value_suffix) => drawn({ ...s, value_suffix } as ChartSpec, r));
        const extra = Math.ceil((lines - 1) * 10.5);
        many!.forEach(([medium, svg], i) => {
          const was = one![i]![1];
          const t = ticks(svg);
          expect(t.length, medium).toBeGreaterThan(1);
          for (const b of t) {
            expect(b.text.split("|"), medium).toHaveLength(lines);
            expect(b.y0 - frame(svg).bottom).toBeCloseTo(ticks(was)[0]!.y0 - frame(was).bottom, 6);
            expect(b.y1).toBeLessThanOrEqual(Number(svg.getAttribute("height")));
          }
          expect(frame(svg).top).toBe(frame(was).top);
          expect(frame(svg).bottom, medium).toBeCloseTo(frame(was).bottom, 6);
          expect(Number(svg.getAttribute("height"))).toBe(Number(was.getAttribute("height")) + extra);
          clearOf(t, bars(svg));
        });
      });
    }
  }

  for (const [name, s, r] of TYPES.slice(0, 4)) {
    it(`${name}: ticks above the plot grow up`, () => {
      const [one, many] = ["", "\nM\nM"].map((value_suffix) => drawn({ ...s, x_axis_ticks: "both", value_suffix } as ChartSpec, r));
      many!.forEach(([medium, svg], i) => {
        const was = one![i]![1];
        const top = (v: SVGSVGElement) => ticks(v, "top").filter((b) => b.y1 <= frame(v).top + 5);
        expect(top(svg).length, medium).toBeGreaterThan(1);
        for (const b of top(svg)) {
          expect(b.y0, medium).toBeGreaterThanOrEqual(0);
          expect(frame(svg).top - b.y1).toBeCloseTo(frame(was).top - top(was)[0]!.y1, 6);
        }
        // On its baseline a tick stands on the rows, as one line does: only a descender could reach them.
        clearOf(top(svg).map((b) => ({ ...b, y1: b.y1 - 0.21 * 10.5 })), bars(svg));
        expect(Number(svg.getAttribute("height"))).toBe(Number(was.getAttribute("height")) + 42);
      });
    });
  }

  it("a hook's line breaks take their room from the rows of a height already chosen", () => {
    const hooks = { tickLabel: (v: number) => (v === 0 ? "zero" : `${v}\nx`) };
    const [, s, r] = TYPES[3]!;
    const svg = renderChart(s, r, { width: 728, height: 200, document, hooks: hooks as never }).svg as SVGSVGElement;
    expect(Number(svg.getAttribute("height"))).toBe(200);
    const t = ticks(svg);
    expect(t.some((b) => b.text === "zero")).toBe(true);
    for (const b of t) {
      expect(b.y1).toBeLessThanOrEqual(200);
      expect(b.y0).toBeCloseTo(t[0]!.y0, 6);
    }
    clearOf(t, bars(svg));
  });
});

describe("horizontal panes with wrapped section headers and value ticks of several lines", () => {
  const LONG = "Goods whose prices move with the tariff on the country that sells them, whether they are bought for the household or by a firm that passes the cost on".repeat(2);
  const r = rowsOf("p,c,g,s,v", ["P", "Q"].flatMap((p) => ["a,G1", "b,G2", "c,G2", "d,G3"].flatMap((cg) => ["A", "B"].map((s) => `${p},${cg},${s},2`))));
  const panes = (chartType: string, x_axis_ticks: string, wrapped: boolean, value_suffix: string): ChartSpec =>
    spec(chartType, {
      ...HORIZONTAL, x_axis_ticks, value_suffix, columns: { x: "c", facet: "p", series: "s", section: "g", value: "v" },
      ...(wrapped ? { section_labels: { G1: LONG, G3: LONG } } : {}),
    });
  const SUFFIX = "\nM\nM";

  for (const type of ["bar", "stacked"]) for (const at of ["bottom", "top", "both"]) {
    it(`${type}, ticks ${at}: each takes its own room, and nothing meets`, () => {
      const media = (wrapped: boolean, suffix: string): Array<[string, SVGSVGElement[]]> => {
        const s = panes(type, at, wrapped, suffix);
        return [["live", renderFigure(s, r, { gridWidth: 730, gridGap: 20, document }).panes.map((x) => x.svg as SVGSVGElement)], ["png", plotsIn(buildExportSvg(s, r))]];
      };
      const [plain, headers, tall, both] = [media(false, ""), media(true, ""), media(false, SUFFIX), media(true, SUFFIX)];
      const height = (m: typeof plain, i: number): number => Number(m[i]![1][0]!.getAttribute("height"));
      both.forEach(([medium, svgs], i) => {
        expect(svgs, medium).toHaveLength(2);
        const base = height(plain, i);
        expect(height(headers, i) - base, medium).toBeGreaterThan(0);
        expect(height(tall, i) - base, medium).toBe(at === "both" ? 42 : 21);
        expect(height(both, i) - base, medium).toBe(height(headers, i) - base + (height(tall, i) - base));
        svgs.forEach((svg, col) => {
          const all = texts(svg, () => true);
          expect(all.filter((x) => x.text.endsWith("|M|M")).length, medium).toBeGreaterThan(1);
          if (col === 0) expect(all.filter((x) => x.text.startsWith("Goods") && x.text.includes("|")), medium).toHaveLength(2);
          clearOfEachOther(all);
          clearOf(all.filter((x) => x.text.startsWith("Goods") || x.text.endsWith("|M|M")), bars(svg));
          for (const x of all) expect(x.y0, x.text).toBeGreaterThanOrEqual(0);
          expect(bars(svg).map((b) => b.y0)).toEqual(bars(svgs[0]!).map((b) => b.y0));
        });
      });
    });
  }
});
