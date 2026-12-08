// @vitest-environment jsdom
//
// Plot geometry in the onRender context (1.22.0): `plot` (the plot area in the svg's coordinates) and
// `xToPx` / `yToPx` (data value -> svg px on the drawn scales), so a host can place its own overlay
// on a rendered chart. Each case checks the numbers against something the engine DREW (a bar's rect,
// the crosshair guide setHover places, the stamped plot frame), not against the scale they are read
// from.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { mountChart, type ChartHandle, type MountOptions, type RenderCtx } from "../src/engine/render-live";
import { readFrame } from "../src/engine/crosshair/dom-geometry";
import { translateOf } from "./helpers/geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

// Sectioned axes measure their header text; jsdom has no canvas, and null is the engine's fallback.
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  FakeResizeObserver.instances = [];
  document.body.innerHTML = "";
});

const spec = (s: Record<string, unknown>): ChartSpec => ({ title: "t", data: "d.csv", ...s }) as unknown as ChartSpec;
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const MONTHS = ["2025-01-01", "2025-02-01", "2025-03-01", "2025-04-01"];
const LINE = spec({ chartType: "line", xAxisType: "temporal", series_order: ["A", "B"] });
const LINE_ROWS = MONTHS.flatMap((t, i) => [
  { time: t, series: "A", value: String(3 + i) },
  { time: t, series: "B", value: String(10 + i) },
]) as unknown as TidyRow[];

interface Mounted {
  host: HTMLElement;
  handle: ChartHandle;
  seen: RenderCtx[];
  events: RenderCtx[];
}
function mount(s: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}): Mounted {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const seen: RenderCtx[] = [];
  const events: RenderCtx[] = [];
  host.addEventListener("tbl-render", (e) => events.push((e as CustomEvent<RenderCtx>).detail));
  const handle = mountChart(host, { spec: s, rows, width: 720, onRender: (ctx) => seen.push(ctx), ...extra });
  return { host, handle, seen, events };
}
const canvasSvg = (host: HTMLElement): SVGSVGElement => host.querySelector<SVGSVGElement>(".figure-canvas > svg")!;
/** The plot area the render stamped on the svg, as `{x, y, width, height}`. */
function frameOf(svg: SVGSVGElement): { x: number; y: number; width: number; height: number } {
  const { W, H, ml, mr, mt, mb } = readFrame(svg);
  return { x: ml, y: mt, width: W - ml - mr, height: H - mt - mb };
}
/** The centre of each drawn category along `axis`, paired in drawn order with `categories` (the
 *  order the chart draws them: left to right, top to bottom). A category is the union of its bar
 *  rects: one facet group's on a grouped chart, else the rects sharing a start along `axis`. */
function categoryCentres(svg: SVGSVGElement, axis: "x" | "y", categories: string[]): Map<string, number> {
  const ext = new Map<unknown, [number, number]>();
  for (const r of Array.from(svg.querySelectorAll('g[aria-label="bar"] rect'))) {
    const [tx, ty] = translateOf(r);
    const lo = axis === "x" ? tx + Number(r.getAttribute("x")) : ty + Number(r.getAttribute("y"));
    const hi = lo + Number(r.getAttribute(axis === "x" ? "width" : "height"));
    const facet = r.parentElement!.hasAttribute("transform") ? r.parentElement : null;
    const key = facet ?? Math.round(lo);
    const prev = ext.get(key);
    ext.set(key, prev ? [Math.min(prev[0], lo), Math.max(prev[1], hi)] : [lo, hi]);
  }
  const centres = [...ext.values()].map(([lo, hi]) => (lo + hi) / 2).sort((a, b) => a - b);
  expect(centres).toHaveLength(categories.length);
  return new Map(categories.map((c, i) => [c, centres[i]!]));
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    FakeResizeObserver.instances.push(this);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
async function resizeTo(host: HTMLElement, width: number): Promise<void> {
  const card = host.querySelector<HTMLElement>(".figure-card")!;
  Object.defineProperty(card, "clientWidth", { value: width, configurable: true });
  for (const inst of FakeResizeObserver.instances) inst.cb([], inst as unknown as ResizeObserver);
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
}

describe("CONFIG-SPEC Events: onRender carries the plot area and the scales", () => {
  it("the existing keys are unchanged: one mount call, with the svg on screen and its phase, and the event carries the same object", async () => {
    const m = mount(LINE, LINE_ROWS);
    await flush();
    expect(m.seen).toHaveLength(1);
    const ctx = m.seen[0]!;
    expect(ctx.svg).toBe(canvasSvg(m.host));
    expect(ctx.phase).toBe("mount");
    expect(Object.keys(ctx).sort()).toEqual(["phase", "plot", "svg", "xToPx", "yToPx"]);
    // No `facet` key on a single chart, not even undefined.
    expect("facet" in ctx).toBe(false);
    expect(m.events).toHaveLength(1);
    expect(m.events[0]).toBe(ctx);
  });

  it("line chart: plot is the drawn plot area, and the domain's ends map to its edges", async () => {
    const m = mount(LINE, LINE_ROWS);
    await flush();
    const { svg, plot, xToPx, yToPx } = m.seen[0]!;
    expect(plot).toEqual(frameOf(svg));
    expect(plot!.width).toBeGreaterThan(0);
    // A temporal x takes a number (epoch ms) or a string in the axis' own format.
    const [d0, d1] = ((svg as any).scale("x").domain as Date[]).map(Number);
    expect(xToPx!(d0!)).toBe(plot!.x);
    expect(xToPx!(d1!)).toBe(plot!.x + plot!.width);
    expect(xToPx!("2025-01-01")).toBe(plot!.x);
    expect(xToPx!("2025-04-01")).toBe(plot!.x + plot!.width);
    // y: the value axis, top of the plot at the domain's high end.
    const [y0, y1] = (svg as any).scale("y").domain as number[];
    expect(yToPx!(y0!)).toBe(plot!.y + plot!.height);
    expect(yToPx!(y1!)).toBe(plot!.y);
  });

  it("xToPx is the scale coordinate: an annotations.xAxis rule at that x is painted half a pixel off it", async () => {
    const m = mount({ ...LINE, annotations: { xAxis: [{ x: "2025-03-01", label: "M" }] } } as ChartSpec, LINE_ROWS);
    await flush();
    const { svg, xToPx } = m.seen[0]!;
    const rule = [...svg.querySelectorAll<SVGGElement>('g[aria-label="rule"]')]
      .find((g) => g.querySelectorAll("line").length === 1 && Math.abs(Number(g.querySelector("line")!.getAttribute("x1")) - xToPx!("2025-03-01")!) < 1e-6);
    expect(rule, "a rule whose line sits at xToPx").toBeDefined();
    expect(translateOf(rule!)[0]).toBe(0.5);
  });

  it("line chart: xToPx lands where setHover draws the crosshair guide for that x", async () => {
    const m = mount(LINE, LINE_ROWS);
    await flush();
    const { svg, xToPx } = m.seen[0]!;
    for (const month of ["2025-02-01", "2025-03-01"]) {
      m.handle.setHover(month);
      const guide = svg.querySelector<SVGLineElement>(".tbl-crosshair")!;
      expect(guide.getAttribute("opacity")).toBe("1");
      expect(xToPx!(month)).toBeCloseTo(Number(guide.getAttribute("x1")), 6);
    }
  });

  it("off-domain values, unparseable strings and non-finite numbers return null", async () => {
    const m = mount(LINE, LINE_ROWS);
    await flush();
    const { xToPx, yToPx } = m.seen[0]!;
    expect(xToPx!("2024-12-01")).toBeNull();
    expect(xToPx!("2025-05-01")).toBeNull();
    expect(xToPx!("not a date")).toBeNull();
    expect(xToPx!("")).toBeNull();
    expect(xToPx!(Number.NaN)).toBeNull();
    expect(yToPx!(1e9)).toBeNull();
    expect(yToPx!(-1e9)).toBeNull();
    expect(yToPx!("abc")).toBeNull();
  });

  it("numeric x pinned by xAxisPolicy: the bounds map to the plot edges, past them is null", async () => {
    const NUM = spec({ chartType: "line", xAxisType: "numeric", columns: { x: "x", value: "y" }, xAxisPolicy: { min: 0, max: 100 } });
    const rows = [3, 20, 45, 72].map((x, i) => ({ x: String(x), y: String(i + 1) })) as unknown as TidyRow[];
    const m = mount(NUM, rows);
    await flush();
    const { plot, xToPx } = m.seen[0]!;
    expect(xToPx!(0)).toBe(plot!.x);
    expect(xToPx!(100)).toBe(plot!.x + plot!.width);
    expect(xToPx!(50)).toBeCloseTo(plot!.x + plot!.width / 2, 9);
    expect(xToPx!("50")).toBeCloseTo(plot!.x + plot!.width / 2, 9);
    expect(xToPx!(100.5)).toBeNull();
    expect(xToPx!(-0.5)).toBeNull();
  });

  it("quarterly x: a quarter in the axis' own format maps to the plot edges at the domain's ends", async () => {
    const Q = spec({ chartType: "line", xAxisType: "quarterly", series_order: ["A"] });
    const rows = ["2024Q1", "2024Q2", "2024Q3", "2024Q4"].map((t, i) => ({ time: t, series: "A", value: String(i + 1) })) as unknown as TidyRow[];
    const m = mount(Q, rows);
    await flush();
    const { plot, xToPx } = m.seen[0]!;
    expect(xToPx!("2024Q1")).toBe(plot!.x);
    expect(xToPx!("2024Q4")).toBe(plot!.x + plot!.width);
    expect(xToPx!("2024Q2")).toBeGreaterThan(plot!.x);
    expect(xToPx!("2025Q1")).toBeNull();
  });

  it("vertical bar: xToPx(category) is the centre of the category's bar; an unknown category is null", async () => {
    const BAR = spec({ chartType: "bar", xAxisType: "categorical" });
    const rows = [
      { time: "Food", series: "S", value: "6" },
      { time: "Housing", series: "S", value: "9" },
      { time: "Energy", series: "S", value: "4" },
    ] as unknown as TidyRow[];
    const m = mount(BAR, rows);
    await flush();
    const { svg, plot, xToPx, yToPx } = m.seen[0]!;
    const centres = categoryCentres(svg, "x", ["Food", "Housing", "Energy"]);
    for (const [cat, c] of centres) expect(xToPx!(cat)).toBe(c);
    expect(xToPx!("Transport")).toBeNull();
    // The value axis: 0 is the baseline, the bottom of the plot here.
    expect(yToPx!(0)).toBe(plot!.y + plot!.height);
  });

  it("grouped vertical bar: xToPx(category) is the centre of the category's group of bars", async () => {
    const BAR = spec({ chartType: "bar", xAxisType: "categorical", series_order: ["S", "T"] });
    const rows = [
      { time: "Food", series: "S", value: "6" }, { time: "Food", series: "T", value: "3" },
      { time: "Housing", series: "S", value: "9" }, { time: "Housing", series: "T", value: "2" },
    ] as unknown as TidyRow[];
    const m = mount(BAR, rows);
    await flush();
    const { svg, xToPx } = m.seen[0]!;
    const centres = categoryCentres(svg, "x", ["Food", "Housing"]);
    for (const [cat, c] of centres) expect(xToPx!(cat)).toBe(c);
  });

  it("categorical line: xToPx(category) is the x of the line's vertex there, and yToPx its value's y", async () => {
    const CATLINE = spec({ chartType: "line", xAxisType: "categorical", series_order: ["A"] });
    const rows = [
      { time: "Young", series: "A", value: "10" }, { time: "Mid", series: "A", value: "15" }, { time: "Old", series: "A", value: "20" },
    ] as unknown as TidyRow[];
    const m = mount(CATLINE, rows);
    await flush();
    const { svg, xToPx, yToPx } = m.seen[0]!;
    const d = svg.querySelector('g[aria-label="line"] path')!.getAttribute("d")!;
    const vertices = [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((v) => [Number(v[1]), Number(v[2])]);
    expect(vertices).toHaveLength(3);
    (["Young", "Mid", "Old"] as const).forEach((cat, i) => {
      expect(xToPx!(cat)).toBeCloseTo(vertices[i]![0]!, 6);
      expect(yToPx!(10 + 5 * i)).toBeCloseTo(vertices[i]![1]!, 6);
    });
  });
});

describe("CONFIG-SPEC Events: on a sectioned axis the converters are after the section gaps", () => {
  const RAW: Array<[string, string, number]> = [
    ["Ranked by income", "Top 1%", 25.8],
    ["Ranked by income", "Top 0.1%", 28.7],
    ["Ranked by net worth", "Billionaires", 30.6],
    ["Ranked by net worth", "Top 10%", 12.1],
  ];
  const rowsOf = (raw: Array<[string, string, number]>, series = ["Cash"]): TidyRow[] =>
    raw.flatMap(([ranking, group, v]) =>
      series.map((measure, i) => ({ ranking, group, measure, rate: String(v - i * 5) }))) as unknown as TidyRow[];
  const SECTIONED = (chartType: string, series = ["Cash"]): ChartSpec => spec({
    chartType, orientation: "horizontal", xAxisType: "categorical",
    columns: { x: "group", series: "measure", value: "rate", section: "ranking" },
    series_order: series,
  });

  it("horizontal sectioned bar: yToPx(category) is the drawn bar's centre, in both sections", async () => {
    const m = mount(SECTIONED("bar"), rowsOf(RAW));
    await flush();
    const { svg, plot, yToPx } = m.seen[0]!;
    expect(plot).toEqual(frameOf(svg));
    const byCat = categoryCentres(svg, "y", RAW.map(([, group]) => group));
    // The second section sits below a gap wider than a row's pitch: a converter that ignored the
    // gap would put "Billionaires" well above its bar.
    for (const [, group] of RAW) expect(yToPx!(group)).toBe(byCat.get(group));
    const pitch = byCat.get("Top 0.1%")! - byCat.get("Top 1%")!;
    expect(byCat.get("Billionaires")! - byCat.get("Top 0.1%")!).toBeGreaterThan(pitch + 10);
  });

  it("horizontal sectioned stack and grouped bars: the row's centre, after the gap", async () => {
    const stack = mount(SECTIONED("stacked", ["Cash", "Accrual"]), rowsOf(RAW, ["Cash", "Accrual"]));
    const grouped = mount(SECTIONED("bar", ["Cash", "Accrual"]), rowsOf(RAW, ["Cash", "Accrual"]));
    await flush();
    for (const m of [stack, grouped]) {
      const { svg, yToPx } = m.seen[0]!;
      const centres = categoryCentres(svg, "y", RAW.map(([, group]) => group));
      // Plot rounds each grouped bar to whole px inside its row, so the bars' union can sit half a
      // pixel off the row's centre; the stack's single bar is exact.
      for (const [cat, c] of centres) expect(Math.abs(yToPx!(cat)! - c)).toBeLessThanOrEqual(0.5);
    }
  });

  it("a category repeated across sections reads the first section's row", async () => {
    const raw: Array<[string, string, number]> = [
      ["Ranked by income", "Top 1%", 25.8], ["Ranked by income", "Top 0.1%", 28.7],
      ["Ranked by net worth", "Top 1%", 27.3], ["Ranked by net worth", "Billionaires", 30.6],
    ];
    const m = mount(SECTIONED("bar"), rowsOf(raw));
    await flush();
    const { svg, yToPx } = m.seen[0]!;
    const centres = categoryCentres(svg, "y", ["first Top 1%", "Top 0.1%", "second Top 1%", "Billionaires"]);
    expect(yToPx!("Top 1%")).toBe(centres.get("first Top 1%"));
    expect(yToPx!("Billionaires")).toBe(centres.get("Billionaires"));
  });
});

describe("CONFIG-SPEC Events: a timeline or treemap has no plot geometry", () => {
  it("timeline: plot, xToPx and yToPx are null", async () => {
    const TL = spec({ chartType: "timeline", xAxisType: "temporal", columns: { x: "date", label: "title" } });
    const m = mount(TL, [{ date: "2026", title: "Policy begins" }, { date: "2030", title: "First cohort" }] as unknown as TidyRow[]);
    await flush();
    expect(m.seen).toHaveLength(1);
    expect(m.seen[0]).toMatchObject({ phase: "mount", plot: null, xToPx: null, yToPx: null });
  });

  it("treemap: plot, xToPx and yToPx are null", async () => {
    const TM = spec({ chartType: "treemap", xAxisType: "categorical", columns: { x: "category", value: "amount" } });
    const m = mount(TM, [{ category: "A", amount: "50" }, { category: "B", amount: "30" }] as unknown as TidyRow[]);
    await flush();
    expect(m.seen).toHaveLength(1);
    expect(m.seen[0]).toMatchObject({ phase: "mount", plot: null, xToPx: null, yToPx: null });
  });
});

describe("CONFIG-SPEC Events: small multiples report each pane's geometry with its facet", () => {
  const FIG = spec({
    chartType: "line", xAxisType: "temporal", series_order: ["A", "B"],
    columns: { x: "time", value: "value", series: "series", facet: "pane" },
    small_multiples: { columns: 2, mode: "shared" },
  });
  const rows = (["P1", "P2"] as const).flatMap((pane, k) => MONTHS.flatMap((t, i) => [
    { pane, time: t, series: "A", value: String(3 + i + k * 10) },
    { pane, time: t, series: "B", value: String(10 + i) },
  ])) as unknown as TidyRow[];

  it("one call per pane, each carrying its facet, its own svg and that svg's plot area", async () => {
    const m = mount(FIG, rows, { width: 838, height: 420 });
    await flush();
    const panes = Array.from(m.host.querySelectorAll<SVGSVGElement>(".figure-pane > svg"));
    expect(panes).toHaveLength(2);
    expect(m.seen).toHaveLength(2);
    expect(m.seen.map((c) => c.facet)).toEqual(["P1", "P2"]);
    expect(m.seen.map((c) => c.svg)).toEqual(panes);
    expect(m.seen.every((c) => c.phase === "mount")).toBe(true);
    for (const c of m.seen) {
      expect(Object.keys(c).sort()).toEqual(["facet", "phase", "plot", "svg", "xToPx", "yToPx"]);
      expect(c.plot).toEqual(frameOf(c.svg));
      expect(c.xToPx!("2025-01-01")).toBe(c.plot!.x);
      expect(c.xToPx!("2025-04-01")).toBe(c.plot!.x + c.plot!.width);
    }
  });

  it("a figure pane's xToPx lands where setHover draws that pane's cursor", async () => {
    const m = mount(FIG, rows, { width: 838, height: 420 });
    await flush();
    for (const c of m.seen) {
      // The coordinated cursor (the default) draws a figure pane's hover.
      m.handle.setHover("2025-03-01", { facet: c.facet! });
      const guide = c.svg.querySelector<SVGLineElement>(".tbl-coord-guide")!;
      expect(c.xToPx!("2025-03-01")).toBeCloseTo(Number(guide.getAttribute("x1")), 6);
    }
  });
});

describe("CONFIG-SPEC Events: the geometry describes the svg the call reports", () => {
  it("a resize reports the new width's plot area", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const m = mount(LINE, LINE_ROWS);
    await flush();
    await resizeTo(m.host, 600);
    expect(m.seen.map((c) => c.phase)).toEqual(["mount", "resize"]);
    const [before, after] = m.seen;
    expect(after!.svg).toBe(canvasSvg(m.host));
    expect(after!.plot).toEqual(frameOf(after!.svg));
    expect(after!.plot!.width).toBeLessThan(before!.plot!.width);
    expect(after!.xToPx!("2025-04-01")).toBe(after!.plot!.x + after!.plot!.width);
  });

  it("a reselect landing before the deferred mount call: both report the new svg's geometry", async () => {
    const rows: TidyRow[] = ["One", "Two", "Three", "Four", "Five", "Six"].map((cat, i) => ({
      cat, group: i < 2 ? "e" : "w", value: String(i + 1),
    })) as unknown as TidyRow[];
    const BAR = spec({
      chartType: "bar", orientation: "horizontal", xAxisType: "categorical", title: "By {group}",
      columns: { x: "cat", value: "value" },
      title_selectors: { group: { column: "group", options: [{ id: "e" }, { id: "w" }] } },
    });
    const m = mount(BAR, rows);
    const first = canvasSvg(m.host);
    m.host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    m.host.querySelector<HTMLLIElement>('li[data-id="w"]')!.click();
    await flush();
    const now = canvasSvg(m.host);
    expect(now).not.toBe(first);
    expect(m.seen.map((c) => c.phase)).toEqual(["reselect", "mount"]);
    for (const c of m.seen) {
      expect(c.svg).toBe(now);
      expect(c.plot).toEqual(frameOf(now));
      expect(c.yToPx!("One")).toBeNull(); // filtered out under "w"
      expect(c.yToPx!("Six")).toBe(categoryCentres(now, "y", ["Three", "Four", "Five", "Six"]).get("Six"));
    }
  });

  it("under cardHeight the one onRender describes the refitted svg, not the draw it replaced", async () => {
    const chrome = 180;
    const heightOf = (svg: Element): number => Number(svg.getAttribute("height"));
    const rect = (h: number): DOMRect =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 1, bottom: h, width: 1, height: h, toJSON: () => ({}) }) as DOMRect;
    const content = (card: Element): number => chrome + heightOf(card.querySelector(".figure-canvas > svg")!);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this instanceof SVGSVGElement && this.closest(".figure-canvas")) return rect(heightOf(this));
      if (this.classList.contains("figure-canvas-scroll")) return rect(heightOf(this.querySelector(".figure-canvas > svg")!));
      if (this.classList.contains("figure-card")) return rect(content(this));
      const card = this.parentElement;
      if (card?.classList.contains("figure-card")) return this === card.lastElementChild ? rect(content(card)) : rect(0);
      return rect(0);
    });
    const m = mount(LINE, LINE_ROWS, { cardHeight: 600 });
    await flush();
    expect(m.seen).toHaveLength(1);
    const { svg, plot, yToPx } = m.seen[0]!;
    expect(svg).toBe(canvasSvg(m.host));
    expect(heightOf(svg)).toBe(420); // refitted from the engine's 400
    expect(plot).toEqual(frameOf(svg));
    const [y0] = (svg as any).scale("y").domain as number[];
    expect(yToPx!(y0!)).toBe(plot!.y + plot!.height);
  });
});

describe("CONFIG-SPEC Events: the converters keep describing the svg they were reported with", () => {
  it("after a resize replaces the svg, and after the teardown, an earlier call's converters return what they did", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const m = mount(LINE, LINE_ROWS);
    await flush();
    const first = m.seen[0]!;
    const x0 = first.xToPx!("2025-03-01");
    const y0 = first.yToPx!(5);
    expect(x0).not.toBeNull();
    await resizeTo(m.host, 600);
    expect(canvasSvg(m.host)).not.toBe(first.svg);
    expect(first.xToPx!("2025-03-01")).toBe(x0);
    expect(m.seen.at(-1)!.xToPx!("2025-03-01")).not.toBe(x0);
    m.handle();
    expect(first.xToPx!("2025-03-01")).toBe(x0);
    expect(first.yToPx!(5)).toBe(y0);
  });
});
