// @vitest-environment jsdom
// Labels and ticks of several lines take their room away from the marks, and a segment label belongs to the
// part of its segment that is drawn: live and in the PNG export.
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure, renderPane } from "../src/engine/index";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { leaders, textBox, type Box } from "./helpers/callout-geometry";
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
      // In the shortest a total takes the most it may of the axis, and the ticks' room in the margin holds the rest.
      for (const l of totals(svg)) expect(l.y0, String(h)).toBeGreaterThanOrEqual(h === 140 ? 0 : frame(svg).top);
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

/** The chart live at the two widths of a wide and a phone card, and in the PNG export. */
const atWidths = (s: ChartSpec, r: TidyRow[]): Array<[string, SVGSVGElement]> => {
  const height = s.orientation === "horizontal" ? horizontalBarChartHeight(s, r) : 400;
  return [
    ...[728, 430].map((width): [string, SVGSVGElement] => [String(width), renderChart(s, r, { width, height, heightFromModel: true, document }).svg as SVGSVGElement]),
    ["png", plotsIn(buildExportSvg(s, r))[0]!],
  ];
};
const widthOf = (svg: Element): number => Number(svg.getAttribute("width"));

describe("a net total beside a horizontal stack stays inside the image", () => {
  const tall = rowsOf("c,v,s", ["a,10,A", "a,12,B", "b,30,A", "b,19,B"]);
  for (const [name, value_suffix] of [["one line", " billion dollars"], ["two lines", "\nbillion dollars"]] as const) {
    for (const [axis, yAxisPolicy] of [["pinned", { max: 50 }], ["free", undefined]] as const) {
      it(`${name}, ${axis} axis`, () => {
        for (const [medium, svg] of atWidths(spec("stacked", { ...HORIZONTAL, value_suffix, ...(yAxisPolicy ? { yAxisPolicy } : {}) }), tall)) {
          const labels = totals(svg);
          expect(labels, medium).toHaveLength(2);
          for (const l of labels) expect(l.x1, medium).toBeLessThanOrEqual(widthOf(svg));
          clearOf(labels, bars(svg));
          if (axis === "free") expect(Number(svg.dataset.marginRight), medium).toBe(16);
        }
      });
    }
  }
  it("the pinned end stays where it is, and the margin is the usual one where every total fits", () => {
    const pane = (max: number) => renderPane(spec("stacked", { ...HORIZONTAL, value_suffix: " billion dollars", yAxisPolicy: { max } }), tall, { width: 728, height: 120, document });
    expect(pane(50).yDomain).toEqual([0, 50]);
    expect(Number((pane(50).svg as SVGSVGElement).dataset.marginRight)).toBeGreaterThan(60);
    expect((pane(100).svg as SVGSVGElement).dataset.marginRight).toBe(plotsIn(renderChart(spec("stacked", HORIZONTAL), STACK, { width: 728, height: 120, document }).svg!)[0]!.dataset.marginRight);
  });
  it("a total too wide for half the plot leaves the plot that half", () => {
    const s = spec("stacked", { ...HORIZONTAL, value_suffix: ` ${"very ".repeat(30)}long`, yAxisPolicy: { max: 50 } });
    const f = frame(renderChart(s, tall, { width: 430, height: 120, document }).svg as SVGSVGElement);
    expect(f.right - f.left).toBeGreaterThan((430 - f.left) * 0.45);
  });
});

const yTicksOf = (svg: Element) => texts(svg, (g) => g.classList.contains("tbl-y-tick-label"));
const STEPS = rowsOf("c,v,k", ["Start,5,total", "Up,3,", "Down,-2,", "Fall,-9,", "Back,2,", "End,-1,total"]);
const waterfall = (extra: Record<string, unknown>): ChartSpec => spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, valueLabels: { show: true }, ...extra });

describe("value ticks of several lines on a vertical chart", () => {
  const LINE = rowsOf("c,v,s", ["1,10,A", "2,30,A", "3,40,A"]);
  const charts: Array<[string, (value_suffix: string) => ChartSpec, TidyRow[]]> = [
    ["line", (value_suffix) => spec("line", { xAxisType: "numeric", value_suffix }), LINE],
    ["grouped bar", (value_suffix) => spec("bar", { value_suffix }), STACK],
    ["stack", (value_suffix) => spec("stacked", { value_suffix, barStack: { netDisplay: "none" } }), STACK],
    ["pinned stack", (value_suffix) => spec("stacked", { value_suffix, yAxisPolicy: { max: 50 } }), STACK],
    ["waterfall", (value_suffix) => waterfall({ value_suffix }), STEPS],
  ];
  for (const [name, make, r] of charts) {
    it(`${name}: the last line where one line stands, the highest tick inside the image`, () => {
      const one = atWidths(make(""), r);
      atWidths(make("\nbillion\ndollars"), r).forEach(([medium, svg], i) => {
        const [tall, plain] = [yTicksOf(svg), yTicksOf(one[i]![1])];
        const top = (b: Box[]): Box => b.reduce((a, x) => (x.y0 < a.y0 ? x : a));
        expect(tall.every((t) => t.text.split("|").length === 3), medium).toBe(true);
        // The highest tick is at the plot's top on each.
        expect(frame(svg).top - top(tall).y1, medium).toBeCloseTo(frame(one[i]![1]).top - top(plain).y1, 6);
        expect(top(tall).y0, medium).toBeGreaterThanOrEqual(0);
        expect(frame(svg).top, medium).toBe(18 + (name === "pinned stack" ? 24 : 21));
      });
    });
  }
  it("lines a tickLabel hook adds stay centred on a one-line tick's place, and it is called once a tick", () => {
    for (const [name, make, r] of charts) {
      let calls = 0;
      const at = (tickLabel: (v: number) => string | null) => [
        renderChart(make(""), r, { width: 728, height: 400, document, hooks: { tickLabel } }).svg as SVGSVGElement,
        plotsIn(buildExportSvg(make(""), r, { hooks: { tickLabel } }))[0]!,
      ];
      const middles = (svg: Element) => yTicksOf(svg).map((t) => (t.y0 + t.y1) / 2);
      const plain = at(() => null);
      const s = make("");
      const live = renderChart(s, r, { width: 728, height: 400, document, hooks: { tickLabel: () => (calls++, null) } }).svg!;
      expect(calls, name).toBe(yTicksOf(live).length);
      at((v) => `${v}\nbillion`).forEach((svg, i) => {
        expect(yTicksOf(svg).every((t) => t.text.includes("|")), name).toBe(true);
        expect(frame(svg), name).toEqual(frame(plain[i]!));
        middles(svg).forEach((m, k) => expect(m, name).toBeCloseTo(middles(plain[i]!)[k]!, 6));
      });
    }
  });
  it("five lines keep off the levels and the bars", () => {
    for (const [medium, svg] of atWidths(waterfall({ value_suffix: "\nbillion\ndollars\na\nyear" }), STEPS)) {
      expect(yTicksOf(svg).length, medium).toBeGreaterThan(2);
      clearOf(yTicksOf(svg), [...totals(svg), ...bars(svg)]);
    }
  });
  it("the live card's pinned ticks keep their lines", () => {
    for (const [value_suffix, text, space] of [["\nbillion\ndollars", "10\nbillion\ndollars", "pre"], [" billion", "10 billion", ""]] as const) {
      const host = document.createElement("div");
      mountChart(host, { spec: waterfall({ value_suffix }), rows: STEPS });
      const spans = [...host.querySelectorAll<HTMLElement>(".figure-y-axis-overlay span")];
      const top = spans.find((x) => x.textContent === text);
      expect(top, text).toBeDefined();
      expect(top!.style.whiteSpace).toBe(space);
    }
  });
  it("a dumbbell's gap labels stand over them", () => {
    const r = rowsOf("c,v,s", ["a", "b"].flatMap((c) => [`${c},10,A`, `${c},20,B`, `${c},33,C`]));
    const make = (value_suffix: string) => atWidths(spec("dumbbell", { orientation: "vertical", value_suffix, gap_annotation: { series_a: "A", series_b: "C" } }), r);
    const one = make("");
    for (const [i, [medium, svg]] of make("\nbillion\ndollars").entries()) {
      const gapsOf = (root: Element) => texts(root, () => true).filter((t) => t.text.startsWith("Gap") || t.text.startsWith("Δ"));
      const gaps = gapsOf(svg);
      // As far over the highest tick as over a one-line one.
      expect(frame(svg).top - gaps[0]!.y0, medium).toBeCloseTo(frame(one[i]![1]).top - gapsOf(one[i]![1])[0]!.y0 + 21, 6);
      expect(gaps, medium).toHaveLength(3);
      clearOf(gaps, yTicksOf(svg));
      for (const g of gaps) expect(g.y0, medium).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("callouts on a waterfall that prints its levels", () => {
  const points = (...of: Array<[string, number, string]>) => ({ annotations: { points: of.map(([x, y, label]) => ({ x, y, label })) } });
  const find = (svg: Element, text: string) => texts(svg, () => true).find((t) => t.text.replaceAll("|", " ") === text)!;
  for (const [lines, value_suffix] of [[1, ""], [2, "\nbillion"], [3, "\nbillion\ndollars"], [5, "\nbillion\ndollars\na\nyear"]] as const) {
    it(`levels of ${lines} lines: none is covered, and the callout goes past its own`, () => {
      for (const [medium, svg] of atWidths(waterfall({ value_suffix, ...points(["Up", 8, "Over the peak"], ["Fall", -3, "Under the low"]) }), STEPS)) {
        const [over, under] = [find(svg, "Over the peak"), find(svg, "Under the low")];
        clearOf([over, under], totals(svg));
        const level = totals(svg).find((t) => t.text.split("|")[0] === "8")!;
        expect(level.y0 - over.y1, medium).toBeGreaterThan(4);
        expect(level.y0 - over.y1, medium).toBeLessThan(8);
        expect(over.y0, medium).toBeGreaterThanOrEqual(frame(svg).top);
        expect(under.y1, medium).toBeLessThanOrEqual(frame(svg).bottom);
        if (lines >= 3) expect(under.y0).toBeGreaterThan(totals(svg).find((t) => t.text.split("|")[0] === "-3")!.y1);
      }
    });
  }
  it("a pinned end stays, and the callout still covers no level", () => {
    const s = waterfall({ yAxisPolicy: { min: -4, max: 8 }, ...points(["Up", 8, "Over the peak"]) });
    for (const [, svg] of atWidths(s, STEPS)) clearOf([find(svg, "Over the peak")], totals(svg));
    expect(renderPane(s, STEPS, { width: 728, height: 400, document }).yDomain).toEqual([-4, 8]);
  });
  it("a tickLabel hook is not called again to measure one", () => {
    const calls = (show: boolean) => {
      let n = 0;
      renderChart(waterfall({ valueLabels: { show }, yAxisPolicy: { min: -5, max: 10 }, ...points(["Up", 8, "At {value}"]) }), STEPS, { width: 728, height: 400, document, hooks: { tickLabel: () => (n++, null) } });
      return n;
    };
    expect(calls(false)).toBeGreaterThan(0);
    expect(calls(true)).toBe(calls(false));
  });
  it("one past its level has no leader, even with `connector: true`", () => {
    const count = (extra: Record<string, unknown>) => {
      const s = waterfall({ annotations: { points: [{ x: "Up", y: 8, label: "Peak", connector: true, ...extra }] } });
      return leaders(renderChart(s, STEPS, { width: 728, height: 400, document }).svg!).length;
    };
    expect(count({})).toBe(0);
    // By hand it has one, so the count does see them.
    expect(count({ dx: 60, dy: 0 })).toBe(1);
  });
  it("one away from its step's end still covers no level", () => {
    for (const [medium, svg] of atWidths(waterfall(points(["Up", 7.6, "Near the peak"])), STEPS)) {
      expect(find(svg, "Near the peak"), medium).toBeDefined();
      clearOf([find(svg, "Near the peak")], totals(svg));
    }
  });
  it("one beside a taller bar goes over that bar", () => {
    const r = rowsOf("c,v,k", ["Start,5,total", "Up,3,", "Jump,2,", "Down,-4,", "End,,total"]);
    const label = "A long callout over the peak of the second step";
    const svg = renderChart(waterfall(points(["Up", 8, label])), r, { width: 728, height: 400, document }).svg!;
    clearOf([find(svg, label)], [...bars(svg), ...totals(svg)]);
  });
  it("one that covers no level stays where it was", () => {
    const at = (show: boolean) => find(renderChart(waterfall({ valueLabels: { show }, ...points(["Fall", 2, "Middle"]) }), STEPS, { width: 728, height: 400, document }).svg!, "Middle");
    expect(at(true)).toEqual(at(false));
  });
  it("one placed by hand stays", () => {
    const s = (show: boolean) => waterfall({ valueLabels: { show }, annotations: { points: [{ x: "Up", y: 8, label: "Hand", dy: 10 }] } });
    const at = (show: boolean) => find(renderChart(s(show), STEPS, { width: 728, height: 400, document }).svg!, "Hand");
    expect(at(true)).toEqual(at(false));
  });
});
