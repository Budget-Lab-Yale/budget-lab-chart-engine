// @vitest-environment jsdom
//
// Tick labels keep clear of each other and of the chart's edges, a shared value axis makes the room its panes' levels
// need, and the lines of a legend label start under one another.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { CHART_CSS } from "../src/embed/styles";
import { everyKthTick, measuredLabelWidth } from "../src/engine/axes";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { translateOf } from "./helpers/geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" }, ...extra }) as unknown as ChartSpec;

/** Every text under `root`: its lines, its place in `root` and its box across. */
const textsOf = (root: Element) =>
  [...root.querySelectorAll("text")].map((t) => {
    const spans = [...t.querySelectorAll("tspan")];
    const lines = spans.length ? spans.map((s) => s.textContent!) : [t.textContent!];
    const [x, y] = translateOf(t, root);
    const w = Math.max(...lines.map((l) => measuredLabelWidth(l)));
    const anchor = t.getAttribute("text-anchor") ?? t.parentElement?.getAttribute("text-anchor") ?? "middle";
    const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
    return { text: lines.join(" "), x, y, x0, x1: x0 + w };
  });
const gaps = (row: Array<{ x0: number; x1: number }>): number[] => row.slice(1).map((l, i) => l.x0 - row[i]!.x1);
const domainOf = (svg: Element): number[] => [...((svg as any).scale("y").domain as number[])];

describe("ticks along the bottom", () => {
  const STACK = rowsOf("c,s,v", ["N,A,10", "N,B,12", "S,A,20", "S,B,22"]);
  const LONG = spec("stacked", { orientation: "horizontal", columns: { x: "c", series: "s", value: "v" }, value_suffix: " billion dollars a year", yAxisPolicy: { max: 50 }, barStack: { netDisplay: "none" } });
  const ticks = (svg: Element) => textsOf(svg).filter((t) => /a year$/.test(t.text));

  it.each([728, 430])("stay whole and 8px apart at %i, each with its gridline", (width) => {
    const { svg } = renderChart(LONG, STACK, { document, width, height: 200 });
    const row = ticks(svg);
    expect(row.length).toBeGreaterThan(1);
    expect(row[0]!.text).toBe("0 billion dollars a year");
    // Plot sets every mark half a px in.
    expect(row[0]!.x0).toBeGreaterThanOrEqual(0);
    expect(row[0]!.x0).toBeLessThan(1);
    expect(row.at(-1)!.x1).toBeLessThanOrEqual(width);
    expect(Math.min(...gaps(row))).toBeGreaterThanOrEqual(8 - 1e-6);
    // The zero rule is not one of the gridlines.
    expect(svg.querySelectorAll('g[aria-label="x-rule"], g[aria-label="rule"]')[0]!.querySelectorAll("line")).toHaveLength(row.length - 1);
  });

  it("in the PNG too", () => {
    const at = ticks(buildExportSvg(LONG, STACK).querySelector("svg") ?? buildExportSvg(LONG, STACK));
    expect(at.length).toBeGreaterThan(1);
    expect(Math.min(...gaps(at))).toBeGreaterThanOrEqual(8 - 1e-6);
  });

  it("a row that fits keeps every tick, centred", () => {
    const { svg } = renderChart({ ...LONG, value_suffix: "%" } as ChartSpec, STACK, { document, width: 728, height: 200 });
    const row = textsOf(svg).filter((t) => /^\d+%$/.test(t.text));
    expect(row.map((t) => t.text)).toEqual(["0%", "10%", "20%", "30%", "40%", "50%"]);
    expect(row.every((t) => Math.abs((t.x0 + t.x1) / 2 - t.x) < 1e-6)).toBe(true);
  });

  it("every pane of a row shows the same ones", () => {
    const rows = rowsOf("c,s,v,f", ["P", "Q", "R"].flatMap((f) => ["N,A,10", "S,A,42"].map((r) => `${r},${f}`)));
    const s = spec("bar", { orientation: "horizontal", columns: { x: "c", series: "s", value: "v", facet: "f" }, value_suffix: " bn" });
    for (const gridWidth of [360, 480, 600, 960]) {
      const shown = renderFigure(s, rows, { document, gridWidth, gridGap: 20 }).panes.map((p) => textsOf(p.svg!).filter((t) => / bn$/.test(t.text)));
      for (const row of shown) {
        expect(row.map((t) => t.text)).toEqual(shown[0]!.map((t) => t.text));
        if (row.length > 1) expect(Math.min(...gaps(row))).toBeGreaterThanOrEqual(8 - 1e-6);
      }
    }
  });

  it("a numeric x-axis is thinned the same way, with the text its hook prints", () => {
    const line = spec("line", { xAxisType: "numeric", columns: { x: "c", value: "v" }, x_value_suffix: " thousand households" });
    const rows = rowsOf("c,v", ["0,1", "10,2"]);
    const row = textsOf(renderChart(line, rows, { document, width: 500, height: 300 }).svg).filter((t) => /households$/.test(t.text));
    expect(row.length).toBeGreaterThan(1);
    expect(row[0]!.text).toMatch(/^0 /);
    expect(row[0]!.x0).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.min(...gaps(row))).toBeGreaterThanOrEqual(8 - 1e-6);
    const plain = { ...line, x_value_suffix: undefined } as unknown as ChartSpec;
    const hooks = { positionTickLabel: (_: number, c: { rendered: string }) => `${c.rendered} thousand households` };
    const hooked = textsOf(renderChart(plain, rows, { document, width: 500, height: 300, hooks }).svg).filter((t) => /households$/.test(t.text));
    expect(hooked.map((t) => t.text)).toEqual(row.map((t) => t.text));
  });
});

describe("everyKthTick", () => {
  const upTo = (n: number) => (s: number[]) => s.length <= n;
  const at = (ticks: number[], n: number) => everyKthTick(ticks, upTo(n)).map((i) => ticks[i]);
  it("counts from zero, on the axis or off it", () => {
    expect(at([-10, 0, 10, 20, 30], 5)).toEqual([-10, 0, 10, 20, 30]);
    expect(at([-10, 0, 10, 20, 30], 3)).toEqual([0, 20]);
    expect(at([60, 70, 80, 90, 100], 3)).toEqual([60, 80, 100]);
    expect(at([70, 80, 90, 100], 3)).toEqual([80, 100]);
    expect(at([-0.2, -0.1, 0, 0.1, 0.2], 1)).toEqual([0]);
  });
  it("counts from the first where the ticks are not one step's", () => {
    expect(at([1, 2, 4, 9], 2)).toEqual([1, 4]);
  });
});

describe("ticks of several lines up a value axis", () => {
  const FALL = rowsOf("c,v", ["a,30", "b,-10", "c,5"]);
  const FIVE = spec("bar", { value_suffix: "\nbillion\ndollars\na\nyear" });
  const ys = (height: number) => textsOf(renderChart(FIVE, FALL, { document, width: 728, height }).svg).filter((t) => /year$/.test(t.text)).map((t) => t.y);
  const step = (y: number[]) => Math.min(...y.slice(1).map((v, i) => Math.abs(v - y[i]!)));
  it("are thinned where the lines of two would touch, and only there", () => {
    const [tall, low] = [ys(620), ys(300)];
    expect(low.length).toBeLessThan(tall.length);
    // Five lines: four line pitches and the glyphs' height, 4px clear.
    for (const y of [tall, low]) expect(step(y)).toBeGreaterThanOrEqual(42 + 0.92 * 10.5 + 4);
  });

  it("stay as they are under a tickLabel hook, whose text is not known: it is asked once a tick", () => {
    let calls = 0;
    const hooks = { tickLabel: (v: number) => (calls++, String(v)) };
    const { svg } = renderChart(FIVE, FALL, { document, width: 728, height: 300, hooks });
    expect(textsOf(svg).filter((t) => /^-?\d+$/.test(t.text)).map((t) => +t.text)).toEqual([-10, 0, 10, 20, 30, 40]);
    expect(calls).toBe(6);
  });

  it("along x the hook's own text is measured, at no more calls than there are ticks", () => {
    let calls = 0;
    const hooks = { tickLabel: (v: number) => (calls++, `${v} thousand households`) };
    const flat = { ...FIVE, value_suffix: undefined, orientation: "horizontal" } as unknown as ChartSpec;
    const row = textsOf(renderChart(flat, FALL, { document, width: 500, height: 300, hooks }).svg).filter((t) => /households$/.test(t.text));
    expect(row.length).toBeGreaterThan(1);
    expect(Math.min(...gaps(row))).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(calls).toBe(6);
  });
});

describe("a waterfall's levels and the category names", () => {
  const PANES = rowsOf("c,v,k,f", ["Start,5,total,One", "Up,3,,One", "Fall,-11,,One", "Start,10,total,Two", "Up,6,,Two", "Fall,-20.5,,Two"]);
  const SHARED = spec("waterfall", { columns: { x: "c", value: "v", kind: "k", facet: "f" }, valueLabels: { show: true }, value_suffix: "\nbillion", small_multiples: { mode: "shared" } });
  const clear = (svg: Element): boolean => {
    const all = textsOf(svg);
    const name = all.find((t) => t.text === "Fall")!;
    // Its last line's descender against the name's cap height.
    return all.filter((t) => Math.abs(t.x - name.x) < 1 && t !== name && t.y > 100).every((t) => t.y + 2 * 10.5 <= name.y);
  };

  it("a shared axis makes the room as the page and the PNG lay it out, one axis for every pane", () => {
    for (const size of [{ gridWidth: 728, gridGap: 16 }, { gridWidth: 398, gridGap: 16, columns: 1 }]) {
      const { panes } = renderFigure(SHARED, PANES, { document, height: 320, ...size });
      expect(new Set(panes.map((p) => JSON.stringify(domainOf(p.svg!)))).size).toBe(1);
      expect(domainOf(panes[0]!.svg!)[0]).toBeLessThan(-5);
      for (const p of panes) expect(clear(p.svg!)).toBe(true);
    }
  });

  it("takes the room on the axis drawn: one pane reaches up, another down", () => {
    const rows = rowsOf("c,v,k,f", ["Start,5,total,One", "Fall,-9.8,,One", "Start,5,total,Two", "Fall,95,,Two"]);
    const { panes } = renderFigure(SHARED, rows, { document, height: 320, gridWidth: 728, gridGap: 16 });
    expect(domainOf(panes[0]!.svg!)[1]).toBeGreaterThanOrEqual(100);
    expect(clear(panes[0]!.svg!)).toBe(true);
  });

  const LEVELS = spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, valueLabels: { show: true } });
  it("one that is clear of the names moves nothing", () => {
    const { svg } = renderChart(LEVELS, rowsOf("c,v,k", ["Start,5,total", "Fall,-8,"]), { document, width: 728, height: 320 });
    expect(domainOf(svg)[0]).toBe(-4);
  });

  it("a pinned foot stays, and validate says so", () => {
    const low = rowsOf("c,v,k", ["Start,5,total", "Fall,-14.9,", "End,-9.9,total"]);
    const pinned = { ...LEVELS, yAxisPolicy: { min: -10, max: 10 } } as ChartSpec;
    expect(domainOf(renderChart(pinned, low, { document, width: 728, height: 320 }).svg)[0]).toBe(-10);
    expect(calloutInkWarnings(pinned, low).filter((w) => /category names/.test(w))).toEqual([
      expect.stringMatching(/^the value axis ends too close to the bars for these level labels, which lie on the category names: "-9\.9" of category "Fall", "-9\.9" of category "End"\. To fix it, .*yAxisPolicy/),
    ]);
    expect(calloutInkWarnings(LEVELS, low).filter((w) => /category names/.test(w))).toEqual([]);
    // Pane One's level at -3 has room.
    const figure = { ...SHARED, yAxisPolicy: { min: -10, max: 20 } } as ChartSpec;
    expect(calloutInkWarnings(figure, PANES.map((x) => ({ ...x, v: (x as any).v === "-20.5" ? "-25.5" : (x as any).v })) as TidyRow[]).filter((w) => /category names/.test(w)).join()).toMatch(/category "Fall", pane "Two"\. To fix/);
  });

  it("a plot too small for its labels keeps its bars", () => {
    const rows = PANES.map((r) => ({ ...r, c: `${(r as any).c} Supercalifragilistic` })) as TidyRow[];
    const [lo, hi] = domainOf(renderFigure(SHARED, rows, { document, height: 180, gridWidth: 728, gridGap: 16 }).panes[0]!.svg!);
    expect(hi! - lo!).toBeLessThan(1000);
  });
});

describe("shared panes' callouts", () => {
  it("the shared axis grows for a callout without the caller's width, as CONFIG-SPEC says", () => {
    const rows = rowsOf("c,v,f", ["a,12,P", "b,9,P", "a,20,Q", "b,28.4,Q"]);
    const s = spec("bar", { columns: { x: "c", value: "v", facet: "f" }, small_multiples: { mode: "shared" } });
    const top = (sp: ChartSpec): number => domainOf(renderFigure(sp, rows, { document, height: 320, gridWidth: 728, gridGap: 16 }).panes[0]!.svg!)[1]!;
    const called = { ...s, annotations: { points: [{ x: "b", y: 28.4, label: "The tallest", facet: "Q" }] } } as unknown as ChartSpec;
    expect(top(called)).toBeGreaterThan(top(s));
  });
});

describe("a legend label that wraps", () => {
  it("starts each line at the left", () => {
    const rule = /\n\.tbl-legend-item \{([^}]*)\}/.exec(CHART_CSS)![1]!;
    expect(rule).toMatch(/text-align: left;/);
  });
});

describe("the axis kept for a filtering selector", () => {
  const FILTER = { title_selectors: { o: { column: "o", options: [{ id: "x", label: "x" }, { id: "y", label: "y" }], default: "x" } } };
  const twice = (keys: string, lines: string[]): TidyRow[] => rowsOf(`${keys},o`, ["x", "y"].flatMap((o) => lines.map((l) => `${l},${o}`)));
  const LEVELS = twice("c,v,k,f", ["Start,5,total,One", "Fall,-9.8,,One", "Start,5,total,Two", "Fall,95,,Two"]);
  const waterfall = (): ChartSpec =>
    spec("waterfall", { columns: { x: "c", value: "v", kind: "k", facet: "f" }, valueLabels: { show: true }, value_suffix: "\nbillion", small_multiples: { mode: "shared" }, ...FILTER });
  const figureAt = (s: ChartSpec, rows: TidyRow[], height: number, selections?: Record<string, string>): number[] =>
    domainOf(renderFigure(s, rows, { document, gridWidth: 728, gridGap: 16, height, ...(selections ? { selections } : {}) }).panes[0]!.svg!);

  it("is the axis of the size drawn, whatever was drawn before", () => {
    const s = waterfall();
    const [tall, short] = [figureAt(s, LEVELS, 620), figureAt(s, LEVELS, 180)];
    expect(short).toEqual(figureAt(waterfall(), [...LEVELS], 180));
    expect(short).not.toEqual(tall);
    expect(figureAt(s, LEVELS, 620)).toEqual(tall);
  });

  it("a PNG drawn after the page is the PNG drawn alone", () => {
    const s = waterfall();
    for (const h of [180, 620]) figureAt(s, LEVELS, h);
    expect(buildExportSvg(s, LEVELS).outerHTML).toBe(buildExportSvg(waterfall(), [...LEVELS]).outerHTML);
  });

  it("does not depend on the option drawn first", () => {
    // Option y's names are long enough to tilt, which takes height from its plots.
    const long = ["x", "y"].flatMap((o) => rowsOf("c,v,k,f", ["Start,5,total,One", "Fall,-7,,One", "Start,5,total,Two", "Fall,8,,Two"]).map((r) => ({ ...r, o, c: (r as any).c + (o === "y" ? " Supercalifragilistic" : "") }))) as unknown as TidyRow[];
    for (const height of [180, 220]) {
      const axes = ["x", "y"].map((first) => {
        const s = waterfall();
        const rows = [...long];
        return [figureAt(s, rows, height, { o: first }), figureAt(s, rows, height, { o: "x" }), figureAt(s, rows, height, { o: "y" })];
      });
      expect(new Set(axes.flat().map((d) => d.join())).size).toBe(1);
    }
  });

  it("a single bar chart's too, where a callout makes it longer", () => {
    const s = (): ChartSpec => spec("bar", { ...FILTER, annotations: { points: [{ x: "a", y: 23.7, label: "one line\ntwo\nthree" }] } });
    const rows = twice("c,v", ["a,23.7", "b,9"]);
    const at = (sp: ChartSpec, rs: TidyRow[], height: number): number[] => domainOf(renderChart(sp, rs, { document, width: 500, height }).svg);
    const kept = s();
    expect(at(kept, rows, 620)).toEqual([0, 30]);
    expect(at(kept, rows, 140)).toEqual(at(s(), [...rows], 140));
    expect(at(kept, rows, 140)).toEqual([0, 40]);
  });
});
