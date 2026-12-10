// @vitest-environment jsdom
//
// The hover-driving handle (1.22.0): `mountChart` returns its teardown with `setHover` and
// `clearHover` on it, so a host can draw a chart's crosshair / band highlight from outside (a cursor
// synced across separate charts). Each case asserts what a reader would see: the guide or highlight
// sits where the pointer at that x / category would put it (checked by sending the pointer there and
// reading what it resolves), the card only with `{ card: true }`, and `onHover` never.
import { describe, it, expect, beforeEach } from "vitest";
import { mountChart, type ChartHandle, type MountOptions } from "../src/engine/render-live";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { mockRect1to1, cardShown, cardText, coordShown } from "./helpers/hover-harness";
import type { HoverCtx, RenderHooks } from "../src/spec/hooks";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

beforeEach(() => {
  document.body.innerHTML = "";
});

const spec = (s: Record<string, unknown>): ChartSpec =>
  ({ title: "t", data: "d.csv", ...s }) as unknown as ChartSpec;

const MONTHS = ["2025-01-01", "2025-02-01", "2025-03-01", "2025-04-01", "2025-05-01", "2025-06-01"];
const temporalRows = (pane?: string, months = MONTHS): TidyRow[] =>
  months.flatMap((t, i) => [
    { ...(pane ? { pane } : {}), time: t, series: "A", value: String(3 + i) },
    { ...(pane ? { pane } : {}), time: t, series: "B", value: String(10 + i) },
  ]) as unknown as TidyRow[];
const LINE = spec({ chartType: "line", xAxisType: "temporal", series_order: ["A", "B"] });
const FIG = (extra: Record<string, unknown> = {}): ChartSpec =>
  spec({
    chartType: "line", xAxisType: "temporal", series_order: ["A", "B"],
    columns: { x: "time", value: "value", series: "series", facet: "pane" },
    small_multiples: { columns: 2, mode: "shared", ...extra },
  });
const FIG_ROWS = [...temporalRows("P1"), ...temporalRows("P2")];

const BAR_H = spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal" });
const BAR_ROWS = [
  { time: "Food", series: "S", value: "6" },
  { time: "Housing", series: "S", value: "9" },
  { time: "Energy", series: "S", value: "4" },
] as unknown as TidyRow[];
/** A stack with a negative hovers with the band CARD at defaults, so its own highlight draws. */
const STACK_CARD = spec({ chartType: "stacked", xAxisType: "categorical", series_order: ["Up", "Down"] });
const STACK_ROWS = [
  { time: "Food", series: "Up", value: "6" }, { time: "Food", series: "Down", value: "-4" },
  { time: "Housing", series: "Up", value: "5" }, { time: "Housing", series: "Down", value: "-2" },
] as unknown as TidyRow[];
const CATLINE = spec({ chartType: "line", xAxisType: "categorical", series_order: ["A", "B"] });
const CATLINE_ROWS = [
  { time: "Young", series: "A", value: "10" }, { time: "Old", series: "A", value: "20" },
  { time: "Young", series: "B", value: "12" }, { time: "Old", series: "B", value: "22" },
] as unknown as TidyRow[];
const HIST = spec({
  chartType: "histogram", xAxisType: "numeric", histogram: { bins: 4, domain: [0, 20] }, columns: { x: "amount" },
});
const HIST_ROWS = Array.from({ length: 16 }, (_, v) => ({ amount: String(v) })) as unknown as TidyRow[];
const NUMERIC = spec({ chartType: "line", xAxisType: "numeric", columns: { x: "x", value: "y" } });
const NUMERIC_ROWS = [3, 20, 45, 72].map((x, i) => ({ x: String(x), y: String(i + 1) })) as unknown as TidyRow[];

const TIMELINE = spec({ chartType: "timeline", xAxisType: "temporal", columns: { x: "date", label: "title" } });
const TIMELINE_ROWS = [
  { date: "2026", title: "Policy begins" }, { date: "2030", title: "First cohort born" },
] as unknown as TidyRow[];
const SCATTER = spec({ chartType: "scatter", xAxisType: "numeric", columns: { x: "time", value: "value", series: "series" } });
const SCATTER_ROWS = [
  { time: "1", series: "A", value: "2" }, { time: "3", series: "B", value: "9" },
] as unknown as TidyRow[];
const TREEMAP = spec({ chartType: "treemap", xAxisType: "categorical", columns: { x: "category", value: "amount" } });
const TREEMAP_ROWS = [
  { category: "A", amount: "50" }, { category: "B", amount: "30" },
] as unknown as TidyRow[];

interface Mounted {
  container: HTMLElement;
  handle: ChartHandle;
  svgs: () => SVGSVGElement[];
  hovers: Array<HoverCtx | null>;
  events: Array<HoverCtx | null>;
  hookCalls: () => number;
}

function mount(s: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}): Mounted {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const hovers: Array<HoverCtx | null> = [];
  const events: Array<HoverCtx | null> = [];
  container.addEventListener("tbl-hover", (e) => events.push((e as CustomEvent<HoverCtx | null>).detail));
  let calls = 0;
  const hooks: RenderHooks = { tooltip: () => { calls++; return null; } };
  const faceted = !!s.small_multiples;
  const handle = mountChart(container, {
    spec: s, rows, width: faceted ? 838 : 720, height: faceted ? 420 : 400, hooks,
    onHover: (c) => { hovers.push(c); }, ...extra,
  });
  const svgs = (): SVGSVGElement[] => {
    const list = Array.from(container.querySelectorAll<SVGSVGElement>(faceted ? ".figure-pane svg" : ".figure-canvas svg"));
    list.forEach(mockRect1to1);
    return list;
  };
  svgs();
  return { container, handle, svgs, hovers, events, hookCalls: () => calls };
}

const guide = (svg: SVGSVGElement): SVGLineElement | null => svg.querySelector<SVGLineElement>(".tbl-crosshair");
const guideShown = (svg: SVGSVGElement): boolean => guide(svg)?.getAttribute("opacity") === "1";
const pointerAt = (svg: SVGSVGElement, clientX: number, clientY: number): void => {
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(new PointerEvent("pointermove", { clientX, clientY, bubbles: true }));
};
const leave = (svg: SVGSVGElement): void => {
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
};
/** Every visible piece of hover drawn on `svg`: the guide, a highlight, the coordinated cursor. */
function anyHoverDrawn(svg: SVGSVGElement): boolean {
  const shown = (sel: string): boolean =>
    Array.from(svg.querySelectorAll(sel)).some((el) => (el.getAttribute("opacity") ?? "0") !== "0");
  return shown(".tbl-crosshair") || shown(".tbl-band-crosshair-hl") || shown(".tbl-catline-guide")
    || shown(".tbl-catline-hl") || shown(".tbl-hist-hover-hl") || shown("g.tbl-coord");
}

describe("CONFIG-SPEC Handle: the teardown is still a function", () => {
  it("typeof handle is function, it carries setHover and clearHover, and calling it tears down", () => {
    const m = mount(LINE, temporalRows());
    expect(typeof m.handle).toBe("function");
    expect(typeof m.handle.setHover).toBe("function");
    expect(typeof m.handle.clearHover).toBe("function");
    const svg = m.svgs()[0]!;
    m.handle();
    // Torn down: the pointer no longer reaches the host.
    pointerAt(svg, 300, 200);
    expect(m.hovers).toEqual([]);
  });

  it("a small-multiples figure returns the same handle", () => {
    const m = mount(FIG(), FIG_ROWS);
    expect(typeof m.handle).toBe("function");
    expect(typeof m.handle.setHover).toBe("function");
    expect(typeof m.handle.clearHover).toBe("function");
  });
});

describe("CONFIG-SPEC Handle: setHover draws the crosshair where the pointer at that x would", () => {
  it("line: setHover(\"2025-03-01\") draws the guide at March, with no card and no onHover", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01");
    expect(guideShown(svg)).toBe(true);
    expect(cardShown()).toBe(false);
    expect(m.hookCalls(), "no card, so hooks.tooltip is not run").toBe(0);
    expect(m.hovers).toEqual([]);
    expect(m.events).toEqual([]);
    // The pointer at the guide's x resolves March: the guide is where a pointer hover would put it.
    pointerAt(svg, +guide(svg)!.getAttribute("x1")!, 200);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "crosshair", x: "2025-03-01" });
  });

  it("a target between two data x values snaps to the nearer one, as the pointer does", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01");
    const march = guide(svg)!.getAttribute("x1");
    m.handle.setHover("2025-03-04");
    expect(guide(svg)!.getAttribute("x1")).toBe(march);
  });

  it("{ card: true } shows the card a pointer hover at that x shows, still without onHover", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01", { card: true });
    expect(cardShown()).toBe(true);
    const driven = cardText();
    expect(driven).toContain("Mar 2025");
    expect(m.hookCalls()).toBe(1);
    expect(m.hovers).toEqual([]);
    m.handle.clearHover();
    pointerAt(svg, +guide(svg)!.getAttribute("x1")!, 200);
    expect(cardText()).toBe(driven);
  });

  it("numeric x: a number target", () => {
    const m = mount(NUMERIC, NUMERIC_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover(45, { card: true });
    expect(guideShown(svg)).toBe(true);
    expect(cardText()).toContain("45");
  });

  it("clearHover hides the guide and the card, without onHover", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01", { card: true });
    m.handle.clearHover();
    expect(guideShown(svg)).toBe(false);
    expect(cardShown()).toBe(false);
    expect(m.hovers).toEqual([]);
  });

  it("setHover(null) is clearHover", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01", { card: true });
    m.handle.setHover(null);
    expect(guideShown(svg)).toBe(false);
    expect(cardShown()).toBe(false);
    expect(m.hovers).toEqual([]);
  });

  it("setHover moves an earlier programmatic card: the second target replaces the first", () => {
    const m = mount(LINE, temporalRows());
    m.handle.setHover("2025-03-01", { card: true });
    m.handle.setHover("2025-05-01", { card: true });
    expect(cardText()).toContain("May 2025");
    m.handle.setHover("2025-02-01");
    expect(cardShown(), "a later setHover without card takes the card down").toBe(false);
  });

  it("the pointer still hovers after setHover, and fires onHover as before", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01");
    pointerAt(svg, +guide(svg)!.getAttribute("x1")!, 200);
    expect(m.hovers).toHaveLength(1);
    m.handle.clearHover();
    expect(guideShown(svg), "clearHover leaves the pointer's hover").toBe(true);
    leave(svg);
    expect(m.hovers.at(-1)).toBeNull();
    expect(guideShown(svg)).toBe(false);
  });
});

describe("CONFIG-SPEC Handle: setHover on a band chart highlights the category", () => {
  it("horizontal bar (pills hover): setHover(\"Food\") shades Food's row and bolds its label", () => {
    const m = mount(BAR_H, BAR_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover("Food");
    expect(coordShown(svg)).toBe(true);
    expect(svg.querySelector('text[data-category="Food"]')!.getAttribute("font-weight")).toBe("700");
    expect(m.hovers).toEqual([]);
    // The pointer at the shaded row's middle resolves Food.
    const region = svg.querySelector<SVGRectElement>("g.tbl-coord rect")!;
    const midY = +region.getAttribute("y")! + +region.getAttribute("height")! / 2;
    pointerAt(svg, 300, midY);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "band", category: "Food" });
  });

  it("clearHover takes the row shade and the bold label down", () => {
    const m = mount(BAR_H, BAR_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover("Food");
    m.handle.clearHover();
    expect(coordShown(svg)).toBe(false);
    expect(svg.querySelector('text[data-category="Food"]')!.getAttribute("font-weight")).not.toBe("700");
  });

  it("band card (a stack with a negative): its own highlight, and the card only with { card: true }", () => {
    const m = mount(STACK_CARD, STACK_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover("Housing");
    const hl = svg.querySelector<SVGRectElement>(".tbl-band-crosshair-hl")!;
    expect(hl.getAttribute("opacity")).toBe("0.12");
    expect(cardShown()).toBe(false);
    m.handle.setHover("Housing", { card: true });
    expect(cardText()).toContain("Housing");
    expect(m.hovers).toEqual([]);
    const midX = +hl.getAttribute("x")! + +hl.getAttribute("width")! / 2;
    m.handle.clearHover();
    pointerAt(svg, midX, 200);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "band", category: "Housing" });
  });

  it("categorical-x line: the guide at the category", () => {
    const m = mount(CATLINE, CATLINE_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover("Old", { card: true });
    const g = svg.querySelector<SVGLineElement>(".tbl-catline-guide")!;
    expect(g.getAttribute("opacity")).toBe("1");
    expect(cardText()).toContain("Old");
    expect(m.hovers).toEqual([]);
  });

  it("histogram: a data-x value shades the bin holding it", () => {
    const m = mount(HIST, HIST_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover(7, { card: true });
    const hl = svg.querySelector<SVGRectElement>(".tbl-hist-hover-hl")!;
    expect(hl.getAttribute("opacity")).toBe("0.12");
    expect(cardShown()).toBe(true);
    expect(m.hovers).toEqual([]);
    const midX = +hl.getAttribute("x")! + +hl.getAttribute("width")! / 2;
    m.handle.clearHover();
    pointerAt(svg, midX, 200);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "histogram", bin: [5, 10] });
  });
});

describe("CONFIG-SPEC Handle: targets and the card", () => {
  it("temporal histogram: a date string shades its month's bin", () => {
    const s = spec({ chartType: "histogram", xAxisType: "temporal", histogram: { binWidth: "month" }, columns: { x: "date" } });
    const rows = ["2023-07-03", "2023-07-15", "2023-08-02", "2023-09-20"].map((d) => ({ date: d })) as unknown as TidyRow[];
    const m = mount(s, rows);
    m.handle.setHover("2023-08-10", { card: true });
    expect(m.svgs()[0]!.querySelector(".tbl-hist-hover-hl")!.getAttribute("opacity")).toBe("0.12");
    expect(document.querySelector(".tbl-tooltip-head")!.textContent).toBe("August 2023");
  });

  it("quarterly x: a quarter string in the axis' own format", () => {
    const s = spec({ chartType: "line", xAxisType: "quarterly", series_order: ["A", "B"] });
    const m = mount(s, temporalRows(undefined, ["2025Q1", "2025Q2", "2025Q3", "2025Q4"]));
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025Q3");
    expect(guideShown(svg)).toBe(true);
    pointerAt(svg, +guide(svg)!.getAttribute("x1")!, 200);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "crosshair", x: "2025Q3" });
  });

  it("a band chart that hovers with pills: { card: true } shades the row and shows no card, as the pointer does", () => {
    const m = mount(BAR_H, BAR_ROWS);
    m.handle.setHover("Food", { card: true });
    expect(coordShown(m.svgs()[0]!)).toBe(true);
    expect(cardShown()).toBe(false);
  });

  it("chrome.tooltip: false: { card: true } draws the guide and no card, as the pointer does", () => {
    const m = mount({ ...LINE, chrome: { tooltip: false } } as unknown as ChartSpec, temporalRows());
    m.handle.setHover("2025-03-01", { card: true });
    expect(guideShown(m.svgs()[0]!)).toBe(true);
    expect(cardShown()).toBe(false);
  });

  it("a category repeated across sections: the first section's row is driven", () => {
    const s = spec({
      chartType: "bar", xAxisType: "categorical", orientation: "horizontal",
      columns: { x: "item", value: "v", section: "sec" },
    });
    const rows = [
      { item: "Food", sec: "Home", v: "3" }, { item: "Rent", sec: "Home", v: "9" },
      { item: "Food", sec: "Away", v: "5" }, { item: "Fuel", sec: "Away", v: "2" },
    ] as unknown as TidyRow[];
    const m = mount(s, rows);
    const svg = m.svgs()[0]!;
    m.handle.setHover("Food");
    expect(coordShown(svg)).toBe(true);
    const region = svg.querySelector<SVGRectElement>("g.tbl-coord rect")!;
    pointerAt(svg, 300, +region.getAttribute("y")! + +region.getAttribute("height")! / 2);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "band", category: "Food", section: "Home" });
  });

  it("a band figure: every pane shades the category", () => {
    const s = spec({
      chartType: "bar", xAxisType: "categorical",
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2, mode: "shared" },
    });
    const rows = [
      ...BAR_ROWS.map((r) => ({ ...r, pane: "P1" })), ...BAR_ROWS.map((r) => ({ ...r, pane: "P2" })),
    ] as unknown as TidyRow[];
    const m = mount(s, rows);
    const panes = m.svgs();
    m.handle.setHover("Housing");
    for (const p of panes) expect(coordShown(p)).toBe(true);
    expect(m.hovers).toEqual([]);
    m.handle.clearHover();
    for (const p of panes) expect(coordShown(p)).toBe(false);
  });
});

describe("CONFIG-SPEC Handle: a histogram target shades the bin holding it, read in data x", () => {
  const histHl = (svg: SVGSVGElement): SVGRectElement => svg.querySelector<SVGRectElement>(".tbl-hist-hover-hl")!;
  /** The bin the pointer at the middle of what setHover shaded resolves. */
  const binUnderShade = (m: Mounted, svg: SVGSVGElement, shade: Element): unknown => {
    const midX = +shade.getAttribute("x")! + +shade.getAttribute("width")! / 2;
    m.handle.clearHover();
    pointerAt(svg, midX, 200);
    return (m.hovers.at(-1) as { bin?: unknown } | null)?.bin;
  };

  it("numeric: an x outside every bin draws nothing; a shared edge goes to the later bin; the last bin is closed", () => {
    const m = mount(HIST, HIST_ROWS);
    const svg = m.svgs()[0]!;
    for (const x of [1000, -50, 20.5]) {
      m.handle.setHover(x);
      expect(anyHoverDrawn(svg), `x ${x}`).toBe(false);
    }
    m.handle.setHover(5);
    expect(binUnderShade(m, svg, histHl(svg))).toEqual([5, 10]);
    m.handle.setHover(20);
    expect(binUnderShade(m, svg, histHl(svg))).toEqual([15, 20]);
    m.handle.setHover(0);
    expect(binUnderShade(m, svg, histHl(svg))).toEqual([0, 5]);
  });

  it("temporal: a date outside every bin draws nothing; a month's first day is that month's bin", () => {
    const s = spec({ chartType: "histogram", xAxisType: "temporal", histogram: { binWidth: "month" }, columns: { x: "date" } });
    const rows = ["2023-07-03", "2023-07-15", "2023-08-02", "2023-09-20"].map((d) => ({ date: d })) as unknown as TidyRow[];
    const m = mount(s, rows);
    const svg = m.svgs()[0]!;
    for (const d of ["2031-01-01", "1990-01-01"]) {
      m.handle.setHover(d, { card: true });
      expect(anyHoverDrawn(svg), d).toBe(false);
      expect(cardShown(), d).toBe(false);
    }
    m.handle.setHover("2023-08-01", { card: true });
    expect(document.querySelector(".tbl-tooltip-head")!.textContent).toBe("August 2023");
  });

  it("a histogram figure: the same bin on every pane, and nothing outside every bin", () => {
    const s = spec({
      chartType: "histogram", xAxisType: "numeric", histogram: { bins: 4, domain: [0, 20] },
      columns: { x: "amount", facet: "pane" }, small_multiples: { columns: 2, mode: "shared" },
    });
    const rows = ["P1", "P2"].flatMap((pane) => HIST_ROWS.map((r) => ({ ...r, pane }))) as unknown as TidyRow[];
    const m = mount(s, rows);
    const panes = m.svgs();
    m.handle.setHover(1000);
    for (const p of panes) expect(anyHoverDrawn(p)).toBe(false);
    m.handle.setHover(5);
    for (const p of panes) expect(coordShown(p)).toBe(true);
    const shade = panes[1]!.querySelector("g.tbl-coord rect")!;
    expect(binUnderShade(m, panes[1]!, shade)).toEqual([5, 10]);
  });
});

describe("CONFIG-SPEC Handle: the pointer takes over on a figure", () => {
  const STACK_FIG = spec({
    chartType: "stacked", xAxisType: "categorical", series_order: ["Up", "Down"],
    columns: { x: "time", value: "value", series: "series", facet: "pane" },
    small_multiples: { columns: 2, mode: "shared" },
  });
  const STACK_FIG_ROWS = ["P1", "P2"].flatMap((pane) => STACK_ROWS.map((r) => ({ ...r, pane }))) as unknown as TidyRow[];

  it("coordinated line figure: after the pointer resolves on a pane, clearHover leaves its cursor", () => {
    const m = mount(FIG(), FIG_ROWS);
    const panes = m.svgs();
    m.handle.setHover("2025-03-01");
    const x = +panes[0]!.querySelector(".tbl-coord-guide")!.getAttribute("x1")!;
    pointerAt(panes[0]!, x, 200);
    expect(m.hovers).toHaveLength(1);
    m.handle.clearHover();
    for (const p of panes) expect(coordShown(p)).toBe(true);
    expect(m.hovers).toHaveLength(1);
  });

  it("uncoordinated figure: the pointer on one pane takes down the guide setHover drew on the other", () => {
    const m = mount(FIG({ coordinated_cursor: false }), FIG_ROWS);
    const [p1, p2] = m.svgs() as [SVGSVGElement, SVGSVGElement];
    m.handle.setHover("2025-04-01");
    const x4 = +guide(p1)!.getAttribute("x1")!;
    m.handle.setHover("2025-03-01");
    expect(guideShown(p2), "precondition: setHover drew P2's guide").toBe(true);
    pointerAt(p1, x4, 200);
    expect(m.hovers.at(-1)).toMatchObject({ facet: "P1" });
    expect(guideShown(p2), "P2's programmatic guide is gone").toBe(false);
    m.handle.clearHover();
    expect(guideShown(p1), "clearHover leaves the pointer's guide").toBe(true);
  });

  it("a pane hover drawn under { facet } goes when the pointer resolves on another pane", () => {
    const m = mount(STACK_FIG, STACK_FIG_ROWS);
    const [p1, p2] = m.svgs() as [SVGSVGElement, SVGSVGElement];
    const hl = (svg: SVGSVGElement): SVGRectElement => svg.querySelector<SVGRectElement>(".tbl-band-crosshair-hl")!;
    m.handle.setHover("Food", { facet: "P2" });
    const midX = +hl(p2).getAttribute("x")! + +hl(p2).getAttribute("width")! / 2;
    m.handle.setHover("Food", { facet: "P1" });
    expect(hl(p1).getAttribute("opacity")).toBe("0.12");
    pointerAt(p2, midX, 200);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "band", category: "Food", facet: "P2" });
    expect(hl(p1).getAttribute("opacity"), "P1's own highlight is the pointer's now: off").toBe("0");
    expect(coordShown(p1), "P1 echoes the pointer's category").toBe(true);
    m.handle.clearHover();
    expect(coordShown(p1), "clearHover leaves the pointer's echo").toBe(true);
    expect(hl(p2).getAttribute("opacity")).toBe("0.12");
  });

  it("a card hook that redraws the figure during setHover: the old panes are not touched after it", () => {
    const s = {
      ...STACK_FIG,
      title: "t {view}",
      title_selectors: { view: { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], default: "a" } },
    } as unknown as ChartSpec;
    let container: HTMLElement | null = null;
    let observer: MutationObserver | null = null;
    let fired = false;
    const m = mount(s, STACK_FIG_ROWS, {
      hooks: {
        tooltip: () => {
          if (fired) return null;
          fired = true;
          const old = container!.querySelector<SVGSVGElement>(".figure-pane svg")!;
          container!.querySelector<HTMLButtonElement>("button.inline-select")!.click();
          container!.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="b"]')!.click();
          // Watch the replaced pane from here on: nothing should draw on it again.
          observer = new MutationObserver(() => {});
          observer.observe(old, { attributes: true, childList: true, subtree: true });
          return null;
        },
      },
    });
    container = m.container;
    const before = m.svgs()[0]!;
    expect(() => m.handle.setHover("Food", { facet: "P1", card: true })).not.toThrow();
    expect(fired, "precondition: the card hook ran").toBe(true);
    expect(m.svgs()[0], "precondition: the hook redrew the figure").not.toBe(before);
    expect(observer!.takeRecords()).toEqual([]);
    for (const p of m.svgs()) expect(anyHoverDrawn(p)).toBe(false);
  });
});

describe("CONFIG-SPEC Handle: a number on a date axis is epoch ms", () => {
  it("setHover(epoch ms of 2025-03-01) draws the guide setHover(\"2025-03-01\") draws", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01");
    const x = guide(svg)!.getAttribute("x1");
    m.handle.setHover("2025-05-01");
    expect(guide(svg)!.getAttribute("x1"), "precondition: another month moves the guide").not.toBe(x);
    m.handle.setHover(Date.UTC(2025, 2, 1));
    expect(guideShown(svg)).toBe(true);
    expect(guide(svg)!.getAttribute("x1")).toBe(x);
  });
});

describe("CONFIG-SPEC Hover: onHover fires once with null when the hover ends, not on every move in the margins", () => {
  it("a line chart: moves in the margin before and after a hover send one null in all", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01");
    const x = +guide(svg)!.getAttribute("x1")!;
    m.handle.clearHover();
    pointerAt(svg, 1, 200);
    pointerAt(svg, 2, 200);
    expect(m.hovers, "no hover yet: nothing to end").toEqual([]);
    pointerAt(svg, x, 200);
    pointerAt(svg, 1, 200);
    pointerAt(svg, 2, 200);
    expect(m.hovers.map((h) => h === null)).toEqual([false, true]);
    expect(m.events.map((h) => h === null)).toEqual([false, true]);
  });
});

describe("CONFIG-SPEC Handle: a target that resolves to nothing is a no-op", () => {
  it("a temporal x outside the axis domain draws nothing and does not throw", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    expect(() => m.handle.setHover("2031-01-01", { card: true })).not.toThrow();
    expect(() => m.handle.setHover("not a date")).not.toThrow();
    expect(anyHoverDrawn(svg)).toBe(false);
    expect(cardShown()).toBe(false);
  });

  it("an x past a pinned xAxisPolicy bound draws nothing; one inside it draws", () => {
    const m = mount({ ...NUMERIC, xAxisPolicy: { max: 60 } } as unknown as ChartSpec, NUMERIC_ROWS);
    const svg = m.svgs()[0]!;
    m.handle.setHover(72);
    expect(anyHoverDrawn(svg)).toBe(false);
    m.handle.setHover(45);
    expect(guideShown(svg)).toBe(true);
  });

  it("a category the chart does not draw", () => {
    const m = mount(BAR_H, BAR_ROWS);
    const svg = m.svgs()[0]!;
    expect(() => m.handle.setHover("Nope")).not.toThrow();
    expect(anyHoverDrawn(svg)).toBe(false);
  });

  it("a no-op setHover clears an earlier one", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01");
    m.handle.setHover("2031-01-01");
    expect(guideShown(svg)).toBe(false);
  });

  it.each([
    ["timeline", TIMELINE, TIMELINE_ROWS, "2026"],
    ["scatter", SCATTER, SCATTER_ROWS, 1],
    ["treemap", TREEMAP, TREEMAP_ROWS, "A"],
  ] as const)("%s (no crosshair or band hover): setHover and clearHover do nothing", (_n, s, rows, target) => {
    const m = mount(s, rows as unknown as TidyRow[]);
    const before = m.container.innerHTML;
    expect(() => m.handle.setHover(target, { card: true })).not.toThrow();
    expect(() => m.handle.clearHover()).not.toThrow();
    expect(m.container.innerHTML).toBe(before);
    expect(cardShown()).toBe(false);
    expect(m.hovers).toEqual([]);
  });

  it("after teardown: setHover and clearHover do nothing and do not throw", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle();
    expect(() => m.handle.setHover("2025-03-01", { card: true })).not.toThrow();
    expect(() => m.handle.clearHover()).not.toThrow();
    expect(guideShown(svg)).toBe(false);
    expect(cardShown()).toBe(false);
    expect(m.hovers).toEqual([]);
  });

  it("a hooks.tooltip that tears the mount down during setHover({ card: true }) leaves nothing drawn", () => {
    let handle: ChartHandle | null = null;
    const container = document.createElement("div");
    document.body.appendChild(container);
    handle = mountChart(container, {
      spec: LINE, rows: temporalRows(), width: 720, height: 400,
      hooks: { tooltip: () => { handle!(); return null; } },
    });
    const svg = container.querySelector<SVGSVGElement>(".figure-canvas svg")!;
    mockRect1to1(svg);
    expect(() => handle!.setHover("2025-03-01", { card: true })).not.toThrow();
    expect(guideShown(svg)).toBe(false);
    expect(cardShown()).toBe(false);
  });

  it("teardown takes a programmatic hover down with it, without onHover", () => {
    const m = mount(LINE, temporalRows());
    const svg = m.svgs()[0]!;
    m.handle.setHover("2025-03-01", { card: true });
    m.handle();
    expect(guideShown(svg)).toBe(false);
    expect(cardShown()).toBe(false);
    expect(m.hovers).toEqual([]);
    expect(m.events).toEqual([]);
  });
});

describe("CONFIG-SPEC Handle: a redraw clears a programmatic hover", () => {
  it("a title-selector reselect draws a new svg with no guide, and sends no onHover", () => {
    const s = {
      ...LINE,
      title: "t {view}",
      title_selectors: { view: { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], default: "a" } },
    } as unknown as ChartSpec;
    const m = mount(s, temporalRows());
    const before = m.svgs()[0]!;
    m.handle.setHover("2025-03-01", { card: true });
    m.container.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    m.container.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="b"]')!.click();
    const after = m.svgs()[0]!;
    expect(after, "precondition: the reselect redrew").not.toBe(before);
    expect(guideShown(after)).toBe(false);
    expect(cardShown()).toBe(false);
    expect(m.hovers).toEqual([]);
    // The handle drives the svg now on screen.
    m.handle.setHover("2025-03-01");
    expect(guideShown(after)).toBe(true);
  });
});

describe("CONFIG-SPEC Handle: on a small-multiples figure setHover drives every pane", () => {
  it("coordinated (the default): every pane draws the cursor at that x, and onHover never fires", () => {
    const m = mount(FIG(), FIG_ROWS);
    const panes = m.svgs();
    expect(panes).toHaveLength(2);
    m.handle.setHover("2025-03-01");
    for (const p of panes) expect(coordShown(p)).toBe(true);
    expect(m.hovers).toEqual([]);
    // Each pane's guide is at March: the pointer there on pane 1 resolves it.
    const g = panes[1]!.querySelector<SVGLineElement>(".tbl-coord-guide")!;
    m.handle.clearHover();
    for (const p of panes) expect(coordShown(p)).toBe(false);
    pointerAt(panes[1]!, +g.getAttribute("x1")!, 200);
    expect(m.hovers.at(-1)).toMatchObject({ kind: "crosshair", x: "2025-03-01", facet: "P2" });
  });

  it("{ facet } restricts it to that pane", () => {
    const m = mount(FIG(), FIG_ROWS);
    const [p1, p2] = m.svgs() as [SVGSVGElement, SVGSVGElement];
    m.handle.setHover("2025-03-01", { facet: "P2" });
    expect(coordShown(p2)).toBe(true);
    expect(coordShown(p1)).toBe(false);
    m.handle.setHover("2025-03-01", { facet: "nope" });
    expect(coordShown(p1) || coordShown(p2)).toBe(false);
  });

  it("coordinated_cursor: false: every pane draws its own crosshair; the card only with { facet }", () => {
    const m = mount(FIG({ coordinated_cursor: false }), FIG_ROWS);
    const panes = m.svgs();
    m.handle.setHover("2025-03-01", { card: true });
    for (const p of panes) expect(guideShown(p)).toBe(true);
    expect(cardShown(), "one card cannot sit on every pane").toBe(false);
    m.handle.setHover("2025-03-01", { card: true, facet: "P1" });
    expect(guideShown(panes[0]!)).toBe(true);
    expect(guideShown(panes[1]!)).toBe(false);
    expect(cardShown()).toBe(true);
    expect(m.hovers).toEqual([]);
  });

  it("x_range: per-pane: a pane whose own range does not reach the x draws nothing", () => {
    // P2 starts in April, so February is past its own range.
    const rows = [...temporalRows("P1"), ...temporalRows("P2", MONTHS.slice(3))];
    for (const extra of [{}, { coordinated_cursor: false }]) {
      document.body.innerHTML = "";
      const m = mount(FIG({ x_range: "per-pane", ...extra }), rows);
      const [p1, p2] = m.svgs() as [SVGSVGElement, SVGSVGElement];
      m.handle.setHover("2025-02-01");
      expect(anyHoverDrawn(p1)).toBe(true);
      expect(anyHoverDrawn(p2)).toBe(false);
      m.handle.setHover("2025-05-01");
      expect(anyHoverDrawn(p1) && anyHoverDrawn(p2)).toBe(true);
    }
  });

  it("an x outside every pane's domain is a no-op", () => {
    const m = mount(FIG(), FIG_ROWS);
    m.handle.setHover("2031-01-01");
    for (const p of m.svgs()) expect(anyHoverDrawn(p)).toBe(false);
  });

  it("teardown takes it down; after teardown setHover does nothing", () => {
    const m = mount(FIG(), FIG_ROWS);
    const panes = m.svgs();
    m.handle.setHover("2025-03-01");
    m.handle();
    for (const p of panes) expect(coordShown(p)).toBe(false);
    expect(() => m.handle.setHover("2025-03-01")).not.toThrow();
    for (const p of panes) expect(coordShown(p)).toBe(false);
    expect(m.hovers).toEqual([]);
  });
});
