// @vitest-environment jsdom
//
// Net totals and waterfall levels never run into each other, a value tick or the chart's edge: they break into
// lines, the plot moves clear of the ticks, and where that is not enough they are all left out with a warning.
import { describe, expect, it, vi } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { renderChart, renderFigure } from "../src/engine/index";
import { boldWidth } from "../src/engine/marks/outer-label";
import { measuredLabelWidth } from "../src/engine/axes";
import { mountChart } from "../src/engine/render-live";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { barRects, chartOf } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const NET = (extra: Record<string, unknown> = {}): ChartSpec => spec("stacked", { value_suffix: " billion dollars", ...extra });
const NINE = rowsOf("c,v,s", Array.from({ length: 9 }, (_, i) => [`${2015 + i},5,A`, `${2015 + i},${i % 2 ? 5.2 : 5},B`]).flat());
const LEVELS = (extra: Record<string, unknown> = {}): ChartSpec =>
  spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, valueLabels: { show: true }, value_suffix: " percentage points of the whole", ...extra });
const STEPS = rowsOf("c,v,k", ["Start,5,total", "Up,30,", "End,5,total", "Again,20,", "Then,5,total", "Last,24,total", "Low,4,total"]);
/** Single words, wider than the step of twenty bars. */
const WORDS = (extra: Record<string, unknown> = {}): ChartSpec => NET({ value_prefix: "$", value_suffix: "", thousands_separator: true, ...extra });
const TWENTY = rowsOf("c,v,s", Array.from({ length: 20 }, (_, i) => `${2005 + i},${2200000 + (i % 3) * 10000},A`));

interface Text { lines: string[]; x0: number; x1: number; y0: number; y1: number }
const read = (t: Element, size: number, wide: (s: string) => number, anchor: "start" | "middle"): Text => {
  const spans = [...t.querySelectorAll("tspan")];
  const lines = spans.length ? spans.map((s) => s.textContent!) : [t.textContent!];
  const [x, y] = translateOf(t);
  const em = (v: string | null): number => (v == null ? 0 : v.endsWith("em") ? parseFloat(v) * size : Number(v));
  // Plot sets the first line's place with `y`, on the text or on each tspan.
  const first = y + em(spans[0]?.getAttribute("y") ?? t.getAttribute("y"));
  const w = Math.max(...lines.map(wide));
  const x0 = anchor === "middle" ? x - w / 2 : x;
  return { lines, x0, x1: x0 + w, y0: first - 0.71 * size, y1: first + 0.21 * size + (lines.length - 1) * size };
};
const labels = (svg: Element): Text[] =>
  [...chartOf(svg).querySelectorAll('g[aria-label="text"][font-weight="700"] text')].map((t) => {
    const size = Number(t.parentElement!.getAttribute("font-size"));
    return read(t, size, (s) => boldWidth(s, size), "middle");
  });
const ticks = (svg: Element): Text[] =>
  [...chartOf(svg).querySelectorAll("g.tbl-y-tick-label text")].map((t) => read(t, 10.5, (s) => measuredLabelWidth(s, 10.5), "start"));
const meet = (a: Text, b: Text, air: number): boolean => a.x0 < b.x1 + air && b.x0 < a.x1 + air && a.y0 < b.y1 && b.y0 < a.y1;
const draw = (s: ChartSpec, r: TidyRow[]): Array<[string, Element, string[]]> =>
  [728, 430].map((width): [string, Element, string[]] => {
    const d = renderChart(s, r, { document, width, height: 400 });
    return [String(width), d.svg, d.labelWarnings ?? []];
  }).concat([["png", buildExportSvg(s, r), []]]);
const clear = (where: string, svg: Element): void => {
  const found = labels(svg);
  expect(found.length, where).toBeGreaterThan(1);
  const width = Number(chartOf(svg).getAttribute("width"));
  found.forEach((a, i) => {
    for (const b of found.slice(i + 1)) expect(meet(a, b, 2.9), `${where}: ${a.lines} / ${b.lines}`).toBe(false);
    for (const t of ticks(svg)) expect(meet(a, t, 3.9), `${where}: ${a.lines} / tick ${t.lines}`).toBe(false);
    expect([a.x0 >= 0, a.x1 <= width, a.y0 >= 0], `${where}: ${a.lines}`).toEqual([true, true, true]);
  });
};

describe("labels wider than their bars' step", () => {
  it("net totals and levels break into lines and clear each other, the ticks and the edge", () => {
    for (const [name, s, r, at] of [["net", NET(), NINE, ["728", "png"]], ["level", LEVELS(), STEPS, ["728", "png"]]] as const) {
      for (const [where, svg, warned] of draw(s, r).filter(([w]) => (at as readonly string[]).includes(w))) {
        clear(`${name} ${where}`, svg);
        expect(Math.max(...labels(svg).map((l) => l.lines.length)), `${name} ${where}`).toBeGreaterThan(1);
        expect(warned).toEqual([]);
        // At most a step wide, no label reaches a bar beside its own.
        for (const l of labels(svg)) {
          expect(barRects(chartOf(svg)).filter((b) => b.x0 < l.x1 && l.x0 < b.x1 && b.y0 < l.y1 - 1 && l.y0 < b.y1 - 1), `${name} ${where} ${l.lines}`).toEqual([]);
        }
      }
    }
  });
  it("under an axis end the author pinned, the top margin holds the lines and the end stays", () => {
    const high = rowsOf("c,v,s", Array.from({ length: 9 }, (_, i) => `${2015 + i},${11.8 - (i % 2) * 0.2},A`));
    const at = (value_suffix: string) => renderChart(NET({ value_suffix, yAxisPolicy: { min: 0, max: 12 } }), high, { document, width: 728, height: 400 }).svg;
    const [pinned, short] = [at(" billion dollars"), at("")];
    clear("pinned", pinned);
    const top = (svg: Element) => ticks(svg).reduce((a, b) => (a.y0 < b.y0 ? a : b));
    expect([top(pinned).lines[0], top(short).lines[0]]).toEqual(["12 billion dollars", "12"]);
    expect(top(pinned).y0 - top(short).y0).toBeCloseTo((labels(pinned)[0]!.lines.length - 1) * 12, 5);
  });
  it("labels that run into nothing are drawn as they were: in one line, however wide", () => {
    const s = NET({ value_suffix: " bn" });
    for (const [where, svg, warned] of draw(s, NINE.slice(0, 8))) {
      expect(labels(svg).every((l) => l.lines.length === 1), where).toBe(true);
      expect(warned).toEqual([]);
    }
    // Wider than its step, but the labels level with it are two bars away and the bars beside it end below it.
    const far = rowsOf("c,v,s", Array.from({ length: 3 }, (_, i) => `k${i},${i % 2 ? 90 : 20},A`));
    const svg = renderChart(NET({ value_suffix: " billion US dollars" }), far, { document, width: 728, height: 400 }).svg;
    expect(labels(svg).map((l) => l.lines.length)).toEqual([1, 1, 1]);
  });
});

describe("labels no layout has room for", () => {
  it("are all left out, and the warning names them, live, in the PNG and in validate", () => {
    for (const [where, svg, warned] of draw(WORDS(), TWENTY)) {
      expect(labels(svg), where).toEqual([]);
      expect(barRects(chartOf(svg)).length, where).toBe(20);
      if (where !== "png") {
        expect(warned, where).toHaveLength(1);
        expect(warned[0]).toMatch(/^the net totals run into each other.*, even broken into lines \("\$2,200,000" of category "2005", .* and 17 more\), so the chart leaves all of them out\. To fix it, .*set barStack\.netDisplay to none$/);
      }
    }
    expect(calloutInkWarnings(WORDS(), TWENTY)).toHaveLength(1);
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    mountChart(document.createElement("div"), { spec: WORDS(), rows: TWENTY });
    expect(said.mock.calls.filter(([w]) => /leaves all of them out/.test(String(w)))).toHaveLength(1);
    said.mockRestore();
  });
  it("net totals asked for by name stay, with the warning", () => {
    const d = renderChart(WORDS({ barStack: { netDisplay: "text" } }), TWENTY, { document, width: 728, height: 400 });
    expect(labels(d.svg)).toHaveLength(20);
    expect(d.labelWarnings![0]).toContain('they are drawn that way because barStack.netDisplay is "text"');
  });
  it("in a figure, no pane keeps them where one has no room", () => {
    const crowd = TWENTY.map((r) => ({ c: (r as never as { c: string }).c, v: "10", k: "total", g: "Many" }));
    const few = ["a", "b"].map((c) => ({ c, v: "10", k: "total", g: "Few" }));
    const s = LEVELS({ value_suffix: " billion", columns: { x: "c", value: "v", kind: "k", facet: "g" }, small_multiples: { mode: "per-pane" } });
    const f = renderFigure(s, [...crowd, ...few] as unknown as TidyRow[], { document, width: 400, height: 320 });
    expect(f.panes.map((p) => labels(p.svg!).length)).toEqual([0, 0]);
    expect(f.labelWarnings).toHaveLength(1);
    const alone = renderFigure(s, few as unknown as TidyRow[], { document, width: 400, height: 320 });
    expect(labels(alone.panes[0]!.svg!)).toHaveLength(2);
    expect(alone.labelWarnings).toBeUndefined();
  });
  it("a net total beside a horizontal stack that no margin keeps whole", () => {
    const s = NET({ orientation: "horizontal", value_suffix: " billion inflation-adjusted dollars of federal revenue a year in all", yAxisPolicy: { min: 0, max: 11 } });
    const at = (width: number) => renderChart(s, NINE, { document, width, height: horizontalBarChartHeight(s, NINE) });
    expect(chartOf(at(430).svg).querySelectorAll('g[aria-label="text"][font-weight="700"] text')).toHaveLength(0);
    expect(at(430).labelWarnings![0]).toMatch(/^the net totals do not fit inside the chart \(/);
    expect(chartOf(at(1100).svg).querySelectorAll('g[aria-label="text"][font-weight="700"] text')).toHaveLength(9);
  });
});

describe("a label and the bars beside its own", () => {
  const TURNS = rowsOf("c,v,s", Array.from({ length: 8 }, (_, i) => `${2016 + i},${i % 2 ? 55 : 28},A`));
  /** Each label's least px to a bar other than its own, sideways, among those it is level with. */
  const gaps = (svg: Element): number[] => {
    const bars = barRects(chartOf(svg));
    return labels(svg).map((l) => {
      const mid = (l.x0 + l.x1) / 2;
      return Math.min(...bars.filter((b) => !(b.x0 < mid && mid < b.x1) && b.y0 < l.y1 + 4 && l.y0 < b.y1 + 4).map((b) => Math.max(b.x0 - l.x1, l.x0 - b.x1)));
    });
  };
  it("a total that would touch only the taller bars beside it is broken, and stands 4px clear of them", () => {
    const at = (value_suffix: string) => renderChart(NET({ value_suffix }), TURNS, { document, width: 728, height: 400 });
    const broken = at(" billion dollars");
    expect(labels(broken.svg)[0]!.lines.length).toBeGreaterThan(1);
    expect(Math.min(...gaps(broken.svg))).toBeGreaterThanOrEqual(3.9);
    expect(broken.labelWarnings).toEqual([]);
    // One that is already as far away is left alone.
    expect(labels(at(" billion").svg).every((l) => l.lines.length === 1)).toBe(true);
    // No line break in it: left out.
    const whole = at("\u00a0billion\u00a0dollars");
    expect(labels(whole.svg)).toEqual([]);
    expect(whole.labelWarnings![0]).toMatch(/^the net totals lie on or against the bars beside them, even broken/);
  });
});

describe("a level that falls to near zero", () => {
  const NEAR = rowsOf("c,v,k", ["Start,30,total", "Cuts,-20,", "More,-9.8,", "Up,5,", "Last,-5,"]);
  const S = (extra: Record<string, unknown> = {}): ChartSpec => LEVELS({ value_suffix: " bn", ...extra });
  const least = (svg: Element): number => Math.min(...ticks(svg).map((t) => parseFloat(t.lines[0]!)));
  /** The px from the lowest level's foot to the highest category name's cap height; the names are the lowest texts. */
  const overNames = (svg: Element): number => {
    const names = [...chartOf(svg).querySelectorAll("text")].filter((t) => ["Start", "Cuts", "More", "Up", "Last"].includes(t.textContent!));
    expect(names).toHaveLength(5);
    return Math.min(...names.map((t) => read(t, 10.5, (s) => s.length, "start").y0)) - Math.max(...labels(svg).map((l) => l.y1));
  };
  it("has the axis run on below zero for it, on the page and in the PNG", () => {
    for (const [where, svg, warned] of draw(S(), NEAR)) {
      expect(least(svg), where).toBeLessThan(0);
      expect(overNames(svg), where).toBeGreaterThan(0);
      expect(warned).toEqual([]);
    }
    // Levels that stay clear of the names leave the axis at zero.
    for (const [where, svg] of draw(S(), NEAR.slice(0, 2))) expect(least(svg), where).toBe(0);
  });
  it("under an end the author pinned, it is drawn there, and the warning names it, live and in validate", () => {
    const s = S({ yAxisPolicy: { min: 0 } });
    const d = renderChart(s, NEAR, { document, width: 728, height: 400 });
    expect([least(d.svg), labels(d.svg).length]).toEqual([0, 5]);
    expect(overNames(d.svg)).toBeLessThan(0);
    const said = /^the value axis ends too close to the bars for these level labels, which lie on the category names: "0\.2 bn" of category "More", "0\.2 bn" of category "Last"\. To fix it, .*yAxisPolicy/;
    expect(d.labelWarnings).toEqual([expect.stringMatching(said)]);
    expect(calloutInkWarnings(s, NEAR)).toEqual([expect.stringMatching(said)]);
  });
  it("in panes with their own axes, each has the room it needs", () => {
    const r = [...NEAR.map((x) => ({ ...x, g: "Low" })), ...NEAR.slice(0, 2).map((x) => ({ ...x, g: "High" }))] as unknown as TidyRow[];
    const f = renderFigure(S({ columns: { x: "c", value: "v", kind: "k", facet: "g" }, small_multiples: { mode: "per-pane" } }), r, { document, width: 450, height: 320 });
    expect(f.panes.map((p) => least(p.svg!) < 0)).toEqual([true, false]);
  });
  it("in panes that share an axis, all of them run on together", () => {
    const r = [...NEAR.map((x) => ({ ...x, g: "Low" })), ...NEAR.slice(0, 2).map((x) => ({ ...x, g: "High" }))] as unknown as TidyRow[];
    const f = renderFigure(S({ columns: { x: "c", value: "v", kind: "k", facet: "g" }, small_multiples: { mode: "shared" } }), r, { document, width: 728, height: 320 });
    expect(least(f.panes[0]!.svg!)).toBeLessThan(0);
    expect(overNames(f.panes[0]!.svg!)).toBeGreaterThan(0);
    const start = f.panes.map((p) => barRects(p.svg!)[0]!);
    expect(start[1]).toMatchObject({ y0: start[0]!.y0, y1: start[0]!.y1 });
  });
});

it("a hook that writes the labels is called once for each, and what it writes is broken too", () => {
  const seen: string[] = [];
  const hooks = { valueLabel: (c: { category: string }) => { seen.push(c.category); return `${c.category} was ten billion`; } } as never;
  const d = renderChart(NET(), NINE, { document, width: 728, height: 400, hooks });
  clear("hook", d.svg);
  expect(labels(d.svg)[0]!.lines.length).toBeGreaterThan(1);
  expect(seen).toHaveLength(9);
});

it("under a selector that filters rows, every option has the lines' room on the shared axis", () => {
  const r = ["x", "y"].flatMap((o) => NINE.map((q) => ({ ...q, v: o === "y" ? String(Number((q as never as { v: string }).v) * 1.1) : (q as never as { v: string }).v, o }))) as unknown as TidyRow[];
  const s = NET({ title: "In {o}", title_selectors: { o: { column: "o", default: "x", options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }] } } });
  for (const o of ["x", "y"]) clear(o, renderChart(s, r, { document, width: 728, height: 400, selections: { o } }).svg);
});

it("print's page 17 chart with labels of one line: the shared axis clears the names in every pane", () => {
  const P17 = rowsOf("c,v,k,f", ["Start,5,total,One", "Up,3,,One", "Down,-2,,One", "Fall,-9,,One", "End,-1,total,One",
    "Start,10,total,Two", "Up,6,,Two", "Down,-2,,Two", "Fall,-18,,Two", "End,-1,total,Two"]);
  const s = LEVELS({ value_suffix: "", columns: { x: "c", value: "v", kind: "k", facet: "f" }, small_multiples: { mode: "shared" } });
  const clearOfNames = (svg: Element, where: string): void => {
    const names = [...svg.querySelectorAll("text")].filter((t) => ["Start", "Up", "Down", "Fall", "End"].includes(t.textContent!));
    expect(names, where).toHaveLength(5);
    const foot = [...svg.querySelectorAll('g[aria-label="text"][font-weight="700"] text')].map((t) => read(t, 10.5, (x) => x.length, "middle"));
    expect(foot.map((l) => l.lines[0]), where).toContain(foot.some((l) => l.lines[0] === "10") ? "-4" : "-3");
    expect(Math.min(...names.map((t) => read(t, 10.5, (x) => x.length, "start").y0)) - Math.max(...foot.map((l) => l.y1)), where).toBeGreaterThan(0);
  };
  for (const [where, size] of [["730", { gridWidth: 730, gridGap: 16 }], ["430", { gridWidth: 430, gridGap: 16, columns: 1 }]] as const) {
    const f = renderFigure(s, P17, { document, height: 420, ...size });
    expect(new Set(f.panes.map((p) => String((p.svg as never as { scale(n: string): { domain: number[] } }).scale("y").domain))).size, where).toBe(1);
    for (const p of f.panes) clearOfNames(p.svg!, where);
    expect(f.labelWarnings ?? []).toEqual([]);
  }
  const png = buildExportSvg(s, P17);
  const panes = [...png.querySelectorAll("svg")].filter((x) => x.querySelector("g.tbl-y-tick-label, g[aria-label='bar']") && !x.querySelector("svg"));
  expect(panes).toHaveLength(2);
  for (const p of panes) clearOfNames(p, "png");
});

describe("a tickLabel hook, whose ticks are not measured", () => {
  const TENS = (n: number, extra: object = {}): TidyRow[] => Array.from({ length: n }, (_, i) => ({ c: String(2015 + i), v: "10", s: "A", ...extra })) as unknown as TidyRow[];
  let calls = 0;
  const hooks = { tickLabel: () => (calls++, "x") } as never;
  const oneLine = (svg: Element, n: number, where: string): void => expect(labels(svg).map((l) => l.lines.length), where).toEqual(Array(n).fill(1));

  it("takes no total or level off for the engine's own tick text, on the page, in the PNG and in panes", () => {
    calls = 0;
    const d = renderChart(NET(), TENS(5), { document, width: 728, height: 400, hooks });
    oneLine(d.svg, 5, "page");
    expect(d.labelWarnings ?? []).toEqual([]);
    expect(ticks(d.svg).map((t) => t.lines[0])).toEqual(Array(calls).fill("x"));
    // Nine stand too close for one line there, and still fit on two.
    const png = buildExportSvg(NET(), TENS(9), { hooks });
    expect(labels(png).map((l) => l.lines.length), "png").toEqual(Array(9).fill(2));
    const paned = LEVELS({ value_suffix: " billion dollars", columns: { x: "c", value: "v", kind: "k", facet: "g" }, small_multiples: { mode: "per-pane", columns: 1 } });
    const f = renderFigure(paned, [...TENS(5, { g: "a", k: "total" }), ...TENS(5, { g: "b", k: "total" })], { document, width: 600, height: 320, hooks });
    for (const p of f.panes) oneLine(p.svg!, 5, "pane");
    expect(f.labelWarnings ?? []).toEqual([]);
  });
  it("other faults still count, and the hook is called once for each tick drawn", () => {
    calls = 0;
    const d = renderChart(NET(), NINE, { document, width: 728, height: 400, hooks });
    expect(ticks(d.svg)).toHaveLength(calls);
    clear("hook", d.svg);
    expect(labels(d.svg)[0]!.lines.length).toBeGreaterThan(1);
    const out = renderChart(WORDS(), TWENTY, { document, width: 728, height: 400, hooks });
    expect(labels(out.svg)).toEqual([]);
    expect(out.labelWarnings).toEqual([expect.stringMatching(/^the net totals run into each other/)]);
    expect(out.labelWarnings![0]).not.toContain("value ticks");
  });
});
