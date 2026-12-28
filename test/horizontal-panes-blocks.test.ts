// @vitest-environment jsdom
//
// Horizontal panes (1.22.0), the live narrow fallback when `columns.series` is not the facet column
// (F1, "blocks"): below the width the panes need, the card draws one sectioned chart, one block per
// pane in `pane_order`, headed by its title, the series grouped (or stacked) in each row as in the
// panes. A facet-scoped `annotations.xAxis` line runs only across its own block's rows (one segment
// per block of its pane, with `columns.section`), and never across the gap between blocks; a line
// without `facet` runs the full height. The PNG export always draws the panes.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});

import { mountChart, type MountOptions, type RenderCtx } from "../src/engine/render-live";
import { HPANE_HYSTERESIS_PX, fallbackSpec, panesRequiredWidth, resolveHorizontalPaneLayout } from "../src/engine/horizontal-panes";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { resolveColor } from "../src/engine/palette";
import { renderFigure } from "../src/engine/index";
import type { HoverCtx } from "../src/spec/hooks";
import { validateChart } from "../src/spec/validate";
import { LEGEND_RIGHT_MIN_CARD_WIDTH } from "../src/engine/legend-layout";
import { sectionGapPx } from "../src/engine/axes";
import { cardShown, mockRect1to1 } from "./helpers/hover-harness";
import { translateOf } from "./helpers/geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
beforeEach(() => {
  document.body.innerHTML = "";
});

/** Minimal ResizeObserver stub (jsdom has none), as test/horizontal-panes-fallback.test.ts. */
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
afterEach(() => {
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  FakeResizeObserver.instances = [];
  vi.mocked(exportChartPng).mockClear();
});

type Row = Record<string, string>;
const rowsOf = (rows: Row[]): TidyRow[] => rows as unknown as TidyRow[];

const CATS = ["Food", "Energy", "Housing", "Apparel"];
const GREY = resolveColor("grey")!.toLowerCase();
const TITLES = { presub: "Pre-substitution", postsub: "Post-substitution", longrun: "Long run" };

/** State of Tariffs' alternative-scenarios shape: panes are the substitution, colour the scenario,
 *  with the per-pane total lines it injects (facet-scoped, grey). */
const ALT: ChartSpec = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices by scenario",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "substitution", series: "scenario", value: "value" },
  small_multiples: { pane_titles: { presub: TITLES.presub, postsub: TITLES.postsub } },
  annotations: {
    xAxis: [
      { x: "1.9", label: "Total {value}%", facet: "presub", color: "grey" },
      { x: "2.4", label: "Total {value}%", facet: "postsub", color: "grey" },
    ],
  },
} as ChartSpec;
const BASE: Record<string, number> = { presub: 1, postsub: 1.5, longrun: 2 };
/** Two scenarios per row; the second pane's rows listed in reverse. */
function altRows(panes = ["presub", "postsub"]): TidyRow[] {
  return rowsOf(
    panes.flatMap((substitution, p) => {
      const rows = CATS.flatMap((category, ci) =>
        ["Low", "High"].map((scenario, si) => ({ category, substitution, scenario, value: String(BASE[substitution]! + ci + si / 2) })),
      );
      return p === 1 ? rows.reverse() : rows;
    }),
  );
}

/** With `columns.section`: two sectors of two rows each, pane 2's rows in reverse. */
const SECTORS: Array<[string, string[]]> = [["Durables", ["Cars", "Furniture"]], ["Services", ["Health", "Housing"]]];
const SECTIONED: ChartSpec = {
  ...ALT,
  columns: { ...ALT.columns, section: "sector" },
} as ChartSpec;
function sectionedRows(panes = ["presub", "postsub"]): TidyRow[] {
  return rowsOf(
    panes.flatMap((substitution, p) => {
      const rows = SECTORS.flatMap(([sector, cats], si) =>
        cats.flatMap((category, ci) =>
          ["Low", "High"].map((scenario, k) => ({ category, substitution, sector, scenario, value: String(BASE[substitution]! + si * 2 + ci + k / 2) })),
        ),
      );
      return p === 1 ? rows.reverse() : rows;
    }),
  );
}

/** Pane and section values that a separator-joined block key would confuse. */
const COLLIDE: ChartSpec = {
  ...SECTIONED,
  small_multiples: { pane_titles: { a: "A", "a\u0000b": "AB" } },
  section_labels: { "b\u0000c": "BC", c: "C" },
  annotations: { xAxis: [{ x: "1", label: "Line A", facet: "a" }, { x: "2", label: "Line AB", facet: "a\u0000b" }] },
} as ChartSpec;
function collideRows(): TidyRow[] {
  return rowsOf(
    ["a", "a\u0000b"].flatMap((substitution) =>
      ["b\u0000c", "c"].flatMap((sector) =>
        ["Low", "High"].map((scenario, k) => ({ category: "X", substitution, sector, scenario, value: String(1 + k) })),
      ),
    ),
  );
}

interface Mounted {
  host: HTMLElement;
  card: HTMLElement;
  teardown: ReturnType<typeof mountChart>;
  renders: RenderCtx[];
}
function mount(spec: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}): Mounted {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const renders: RenderCtx[] = [];
  const teardown = mountChart(host, { spec, rows, onRender: (c) => { renders.push(c); }, ...extra });
  return { host, card: host.querySelector<HTMLElement>(".figure-card")!, teardown, renders };
}
async function resizeTo(m: Mounted, width: number): Promise<void> {
  Object.defineProperty(m.card, "clientWidth", { value: width, configurable: true });
  for (const inst of FakeResizeObserver.instances) inst.cb([], inst as unknown as ResizeObserver);
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
}
const flush = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve(); };

const paneSvgs = (host: HTMLElement): SVGSVGElement[] => [...host.querySelectorAll<SVGSVGElement>(".figure-pane > svg")];
const chartSvg = (host: HTMLElement): SVGSVGElement | null => host.querySelector<SVGSVGElement>(".figure-canvas > svg");
const texts = (svg: Element): string[] => [...svg.querySelectorAll("text")].map((t) => t.textContent ?? "");
const legendTexts = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.textContent?.trim() ?? "");
const legendKeys = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.dataset.series ?? b.dataset.annotation ?? "");

/** Each drawn row, top to bottom: its band's top and bottom (absolute y), and its bars top to bottom. The bar mark
 *  wraps each row in a facet group translated from the first row, whose band starts at the top
 *  margin; a row's band is Plot's fy bandwidth tall. */
interface DrawnRow { top: number; bottom: number; bars: Array<{ series: string; fill: string; top: number; bottom: number }> }
function drawnRows(svg: SVGSVGElement): DrawnRow[] {
  const mt = Number(svg.dataset.marginTop);
  const bw = (svg as unknown as { scale: (n: string) => { bandwidth: number } }).scale("fy").bandwidth;
  return [...svg.querySelectorAll<SVGGElement>('g[aria-label="bar"] > g')].map((g) => {
    const top = mt + translateOf(g)[1];
    return {
      top,
      bottom: top + bw,
      bars: [...g.querySelectorAll("rect")].map((r) => {
        const y = translateOf(r)[1] + Number(r.getAttribute("y"));
        return {
          series: r.getAttribute("data-series") ?? "",
          fill: (r.getAttribute("fill") ?? r.closest("g[fill]")?.getAttribute("fill") ?? "").toLowerCase(),
          top: y,
          bottom: y + Number(r.getAttribute("height")),
        };
      }).sort((a, b) => a.top - b.top),
    };
  });
}
/** Every value-line segment (annotations.xAxis): its x, top, bottom and stroke. */
function segments(svg: SVGSVGElement): Array<{ x: number; y1: number; y2: number; stroke: string }> {
  return [...svg.querySelectorAll<SVGGElement>('g[class^="tbl-annotation-vline"]')].flatMap((g) =>
    [...g.querySelectorAll("line")].map((line) => ({
      x: translateOf(line)[0] + Number(line.getAttribute("x1")),
      y1: translateOf(line)[1] + Number(line.getAttribute("y1")),
      y2: translateOf(line)[1] + Number(line.getAttribute("y2")),
      stroke: (g.getAttribute("stroke") ?? "").toLowerCase(),
    })),
  );
}
/** The x pixel `value` is drawn at on the value axis. */
const xOf = (svg: SVGSVGElement, value: number): number =>
  (svg as unknown as { scale: (n: string) => { apply: (v: number) => number } }).scale("x").apply(value);
/** The segments drawn at `value`, top to bottom. */
const segmentsAt = (svg: SVGSVGElement, value: number): ReturnType<typeof segments> =>
  segments(svg).filter((s) => Math.abs(s.x - xOf(svg, value)) <= 1).sort((a, b) => a.y1 - b.y1);
/** Where each text reading `text` is anchored (absolute y; a top-anchored text hangs below it). */
const textY = (svg: SVGSVGElement, text: string): number[] =>
  [...svg.querySelectorAll("text")].filter((t) => t.textContent === text).map((t) => translateOf(t)[1]);
/** The row labels, top to bottom. */
const rowLabels = (svg: SVGSVGElement): string[] =>
  [...svg.querySelectorAll("g.tbl-cat-label text")]
    .map((t) => ({ t: t.textContent ?? "", y: translateOf(t)[1] }))
    .sort((a, b) => a.y - b.y)
    .map((r) => r.t);

const narrow = (spec: ChartSpec, rows: TidyRow[]): number => panesRequiredWidth(spec, rows) - 1;

describe("horizontal panes: fallbackSpec, blocks", () => {
  it("maps the facet to sections in pane_order, titled by pane_titles; lines are scoped to their block", () => {
    const spec = { ...ALT, small_multiples: { ...ALT.small_multiples, pane_order: ["postsub", "presub"] } } as ChartSpec;
    const rows = altRows(["presub", "postsub", "longrun"]);
    expect(resolveHorizontalPaneLayout(spec, rows, 300)).toBe("blocks");
    const fb = fallbackSpec(spec, rows, "blocks");
    expect(fb.spec.columns!.section).toBe("substitution");
    expect(fb.spec.columns!.facet).toBeUndefined();
    expect(fb.spec.small_multiples).toBeUndefined();
    expect(fb.spec.section_order).toEqual(["postsub", "presub"]);
    expect(fb.spec.section_labels).toEqual({ postsub: TITLES.postsub, presub: TITLES.presub });
    // The drawn panes' rows only, pane by pane in pane order.
    expect(fb.rows.map((r) => r.substitution)).toEqual([...Array(8).fill("postsub"), ...Array(8).fill("presub")]);
    expect(fb.spec.series_order).toEqual(["Low", "High"]);
    expect(fb.paletteSeries).toEqual(["Low", "High"]);
    // Unscoped, in their own colour and label; each takes its block.
    expect(fb.spec.annotations!.xAxis).toEqual([
      { x: "1.9", label: "Total {value}%", color: "grey", _block: "presub" },
      { x: "2.4", label: "Total {value}%", color: "grey", _block: "postsub" },
    ]);
    expect(fb.blocks).toEqual(new Map([["postsub", { facet: "postsub" }], ["presub", { facet: "presub" }]]));
  });

  it("with columns.section: one block per pane and section, facet-major, each line once per block of its pane", () => {
    const spec = {
      ...SECTIONED,
      section_labels: { Durables: "Durable goods" },
      annotations: { xAxis: [{ x: "1.9", label: "Total {value}%", facet: "presub", color: "grey", legend: true }, { x: "3", label: "All" }] },
    } as ChartSpec;
    const fb = fallbackSpec(spec, sectionedRows(), "blocks");
    const block = fb.spec.columns!.section!;
    expect(block).not.toBe("sector");
    // The block values are opaque: each is read back through `blocks`, never parsed.
    expect([...fb.blocks!.values()]).toEqual([
      { facet: "presub", section: "Durables" },
      { facet: "presub", section: "Services" },
      { facet: "postsub", section: "Durables" },
      { facet: "postsub", section: "Services" },
    ]);
    const key = (f: string, s: string): string =>
      [...fb.blocks!].find(([, b]) => b.facet === f && b.section === s)![0];
    expect(fb.spec.section_order).toEqual([...fb.blocks!.keys()]);
    expect(fb.spec.section_labels).toEqual({
      [key("presub", "Durables")]: "Pre-substitution · Durable goods",
      [key("presub", "Services")]: "Pre-substitution · Services",
      [key("postsub", "Durables")]: "Post-substitution · Durable goods",
      [key("postsub", "Services")]: "Post-substitution · Services",
    });
    expect(fb.rows.every((r) => r[block] === key(r.substitution as string, r.sector as string))).toBe(true);
    // The label (and the legend key) on the pane's first block only.
    expect(fb.spec.annotations!.xAxis).toEqual([
      { x: "1.9", label: "Total {value}%", color: "grey", legend: true, _block: key("presub", "Durables") },
      { x: "1.9", color: "grey", _block: key("presub", "Services") },
      { x: "3", label: "All" },
    ]);
    expect(fb.blocks!.get(key("postsub", "Services"))).toEqual({ facet: "postsub", section: "Services" });
  });

  it("distinct pane and section pairs stay distinct blocks, whatever characters their values hold", () => {
    // ("a", "b\u0000c") and ("a\u0000b", "c") joined with a separator would be one block.
    const fb = fallbackSpec(COLLIDE, collideRows(), "blocks");
    // Validation refuses a control character; with another character in its place the figure is valid.
    const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v).replaceAll("\\u0000", "|")) as T;
    expect(validateChart(plain(COLLIDE), plain(collideRows())).errors).toEqual([]);
    const refused = validateChart(COLLIDE, collideRows()).errors;
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.filter((e) => !e.includes("has a control character (U+0000)"))).toEqual([]);
    expect([...fb.blocks!.values()]).toEqual([
      { facet: "a", section: "b\u0000c" },
      { facet: "a", section: "c" },
      { facet: "a\u0000b", section: "b\u0000c" },
      { facet: "a\u0000b", section: "c" },
    ]);
    expect(fb.spec.section_order).toEqual([...fb.blocks!.keys()]);
    expect(fb.spec.section_order!.map((k) => fb.spec.section_labels![k])).toEqual(["A · BC", "A · C", "AB · BC", "AB · C"]);
    const lines = fb.spec.annotations!.xAxis as Array<{ x: string; _block?: string }>;
    expect(lines.filter((m) => m.x === "1").map((m) => fb.blocks!.get(m._block!))).toEqual([
      { facet: "a", section: "b\u0000c" },
      { facet: "a", section: "c" },
    ]);
    const block = fb.spec.columns!.section!;
    for (const r of fb.rows) expect(fb.blocks!.get(r[block] as string)).toEqual({ facet: r.substitution, section: r.sector });
  });

  it("a block-scoped marker is engine-internal: validation rejects `_block` in a spec", () => {
    const spec = { ...ALT, annotations: { xAxis: [{ x: "1", label: "L", _block: "presub" }] } } as unknown as ChartSpec;
    expect(validateChart(spec, altRows()).errors.length).toBeGreaterThan(0);
  });
});

describe("CONFIG-SPEC Horizontal panes: narrow fallback, columns.series is not the facet column", () => {
  it("below panesRequiredWidth: one block per pane, headed by its title, the scenarios grouped in each row", () => {
    const rows = altRows();
    expect(validateChart(ALT, rows).errors).toEqual([]);
    const m = mount(ALT, rows, { width: narrow(ALT, rows) });
    expect(paneSvgs(m.host)).toHaveLength(0);
    const svg = chartSvg(m.host)!;
    expect(svg).not.toBeNull();
    const [pre] = textY(svg, TITLES.presub);
    const [post] = textY(svg, TITLES.postsub);
    expect(pre).toBeLessThan(post!);
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(8);
    for (const [i, row] of drawn.entries()) {
      expect(row.bars.map((b) => b.series), `row ${i}`).toEqual(["Low", "High"]);
      // Block 1 under its header and above the second's; block 2 under its header.
      if (i < 4) expect(row.bottom).toBeLessThan(post!);
      else expect(row.top).toBeGreaterThan(post!);
    }
    expect(rowLabels(svg)).toEqual([...CATS, ...CATS]);
    expect(legendTexts(m.host)).toEqual(["Low", "High"]);
  });

  it("each facet-scoped line runs from its block's first row top to its last row bottom; an unscoped line the full height", () => {
    const rows = altRows();
    const spec = { ...ALT, annotations: { xAxis: [...ALT.annotations!.xAxis!, { x: "3.6", label: "Target", color: "grey" }] } } as ChartSpec;
    const m = mount(spec, rows, { width: narrow(spec, rows) });
    const svg = chartSvg(m.host)!;
    const drawn = drawnRows(svg);
    const [a] = segmentsAt(svg, 1.9);
    const [b] = segmentsAt(svg, 2.4);
    expect(segmentsAt(svg, 1.9)).toHaveLength(1);
    expect(segmentsAt(svg, 2.4)).toHaveLength(1);
    expect(a!.y1).toBeCloseTo(drawn[0]!.top, 5);
    expect(a!.y2).toBeCloseTo(drawn[3]!.bottom, 5);
    expect(b!.y1).toBeCloseTo(drawn[4]!.top, 5);
    expect(b!.y2).toBeCloseTo(drawn[7]!.bottom, 5);
    // Neither crosses the gap between the blocks.
    expect(b!.y1 - a!.y2).toBeGreaterThanOrEqual(sectionGapPx());
    // Lines keep their own colour.
    expect([a!.stroke, b!.stroke]).toEqual([GREY, GREY]);
    const [all] = segmentsAt(svg, 3.6);
    expect(all!.y1).toBeLessThanOrEqual(Number(svg.dataset.marginTop) + 0.5);
    expect(all!.y2).toBeGreaterThanOrEqual(Number(svg.getAttribute("height")) - Number(svg.dataset.marginBottom) - 0.5);
    // Each label sits within its block: above its first row, below the block before.
    const [la] = textY(svg, "Total 1.9%");
    const [lb] = textY(svg, "Total 2.4%");
    expect(la!).toBeLessThanOrEqual(a!.y1);
    expect(lb!).toBeLessThanOrEqual(b!.y1);
    expect(lb!).toBeGreaterThan(a!.y2);
    expect(texts(svg).filter((t) => t.startsWith("Total"))).toHaveLength(2);
  });

  it("with sections: blocks headed \"Pane · Section\" facet-major; a line draws once in each of its pane's blocks", () => {
    const rows = sectionedRows();
    expect(validateChart(SECTIONED, rows).errors).toEqual([]);
    const m = mount(SECTIONED, rows, { width: narrow(SECTIONED, rows) });
    const svg = chartSvg(m.host)!;
    const heads = ["Pre-substitution · Durables", "Pre-substitution · Services", "Post-substitution · Durables", "Post-substitution · Services"];
    const ys = heads.map((h) => textY(svg, h)[0]!);
    expect(ys.every((y) => Number.isFinite(y))).toBe(true);
    expect([...ys].sort((p, q) => p - q)).toEqual(ys);
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(8);
    // Block k holds rows 2k and 2k + 1.
    const blockOf = (k: number): [number, number] => [drawn[2 * k]!.top, drawn[2 * k + 1]!.bottom];
    const a = segmentsAt(svg, 1.9);
    expect(a.map((s) => [s.y1, s.y2])).toEqual([blockOf(0), blockOf(1)]);
    const b = segmentsAt(svg, 2.4);
    expect(b.map((s) => [s.y1, s.y2])).toEqual([blockOf(2), blockOf(3)]);
    expect(texts(svg).filter((t) => t === "Total 1.9%")).toHaveLength(1);
    expect(textY(svg, "Total 1.9%")[0]!).toBeLessThanOrEqual(blockOf(0)[0]);
    expect(textY(svg, "Total 2.4%")[0]!).toBeGreaterThan(blockOf(1)[1]);
    expect(textY(svg, "Total 2.4%")[0]!).toBeLessThanOrEqual(blockOf(2)[0]);
  });

  it("the PNG export of a sectioned chart carrying block-scoped lines draws the same extents", () => {
    const fb = fallbackSpec(SECTIONED, sectionedRows(), "blocks");
    const out = buildExportSvg(fb.spec, fb.rows);
    const svg = out.querySelector<SVGSVGElement>("svg")!;
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(8);
    const blockOf = (k: number): [number, number] => [drawn[2 * k]!.top, drawn[2 * k + 1]!.bottom];
    expect(segmentsAt(svg, 1.9).map((s) => [s.y1, s.y2])).toEqual([blockOf(0), blockOf(1)]);
    expect(segmentsAt(svg, 2.4).map((s) => [s.y1, s.y2])).toEqual([blockOf(2), blockOf(3)]);
    expect(texts(svg).filter((t) => t.startsWith("Total"))).toEqual(["Total 1.9%", "Total 2.4%"]);
  });

  it("a pane pane_order leaves out is left out: its rows, its header and its line", () => {
    const spec = {
      ...ALT,
      small_multiples: { ...ALT.small_multiples, pane_titles: TITLES, pane_order: ["presub", "postsub"] },
      annotations: { xAxis: [...ALT.annotations!.xAxis!, { x: "3.1", label: "Long run total", facet: "longrun" }] },
    } as ChartSpec;
    const rows = altRows(["presub", "postsub", "longrun"]);
    const m = mount(spec, rows, { width: 300 });
    const svg = chartSvg(m.host)!;
    expect(drawnRows(svg)).toHaveLength(8);
    expect(texts(svg)).not.toContain(TITLES.longrun);
    expect(texts(svg).some((t) => t.includes("Long run total"))).toBe(false);
    expect(segments(svg)).toHaveLength(2);
  });

  it("a title selector that filters the panes draws only the blocks and lines of the panes kept, at mount and after a reselect", () => {
    const spec = {
      ...ALT,
      title: "Prices, {pane}",
      title_selectors: {
        pane: {
          column: "substitution",
          options: [{ id: "all", label: "both", all: true }, { id: "presub", label: "pre" }, { id: "postsub", label: "post" }],
        },
      },
    } as unknown as ChartSpec;
    const m = mount(spec, altRows(), { width: 200, selections: { pane: "presub" } });
    const shown = (): string[] => texts(chartSvg(m.host)!).filter((t) => t.startsWith("Total") || t.endsWith("substitution"));
    expect(shown()).toEqual([TITLES.presub, "Total 1.9%"]);
    const choose = (id: string): void => {
      m.host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
      m.host.querySelector<HTMLLIElement>(`li[data-id="${id}"]`)!.click();
    };
    choose("postsub");
    expect(shown()).toEqual([TITLES.postsub, "Total 2.4%"]);
    expect(segments(chartSvg(m.host)!)).toHaveLength(1);
    choose("all");
    expect(shown().sort()).toEqual([TITLES.postsub, TITLES.presub, "Total 1.9%", "Total 2.4%"].sort());
    // The spec drops the line (and so its legend row) of a pane the selections leave undrawn.
    expect(fallbackSpec(spec, altRows(), "blocks", { pane: "postsub" }).spec.annotations!.xAxis).toEqual([
      { x: "2.4", label: "Total {value}%", color: "grey", _block: "postsub" },
    ]);
  });
});

// --- Across a swap ---------------------------------------------------------------------------------

/** Mount wide, read what the panes show, then resize below the threshold. */
async function wideThenNarrow(spec: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  const t = panesRequiredWidth(spec, rows);
  const m = mount(spec, rows, { width: t + 100, ...extra });
  const svgs = paneSvgs(m.host);
  expect(svgs.length).toBe(2);
  const fills = new Map<string, string>();
  for (const svg of svgs) for (const r of drawnRows(svg)) for (const b of r.bars) if (!fills.has(b.series)) fills.set(b.series, b.fill);
  const panes = { keys: legendKeys(m.host), labels: rowLabels(svgs[0]!), fills };
  await resizeTo(m, t - 1);
  expect(chartSvg(m.host)).not.toBeNull();
  return { m, t, panes };
}

describe("CONFIG-SPEC Horizontal panes: narrow cards, blocks keep the panes' order and colours", () => {
  it("each block's rows come in the panes' row order, and the legend in the panes' order", async () => {
    // x_order puts Energy first; pane 1's rows reach High before Low only in Food's rows, so the
    // rows the panes draw first (Energy) reach Low first: a fallback reading its rows as they come
    // would list Low first, where the panes' legend (the rows' order) lists High first.
    const spec = { ...ALT, x_order: ["Energy", "Food", "Housing", "Apparel"] } as ChartSpec;
    const rows = rowsOf([
      ...["Food", "Energy", "Housing", "Apparel"].flatMap((category, ci) =>
        (ci === 0 ? ["High", "Low"] : ["Low", "High"]).map((scenario) => ({ category, substitution: "presub", scenario, value: String(1 + ci) })),
      ),
      ...["Apparel", "Housing", "Energy", "Food"].flatMap((category, ci) =>
        ["Low", "High"].map((scenario) => ({ category, substitution: "postsub", scenario, value: String(2 + ci) })),
      ),
    ]);
    const { m, panes } = await wideThenNarrow(spec, rows);
    expect(panes.labels).toEqual(["Energy", "Food", "Housing", "Apparel"]);
    expect(panes.keys).toEqual(["High", "Low"]);
    const svg = chartSvg(m.host)!;
    expect(rowLabels(svg)).toEqual([...panes.labels, ...panes.labels]);
    expect(legendKeys(m.host)).toEqual(panes.keys);
    for (const r of drawnRows(svg)) expect(r.bars.map((b) => b.series)).toEqual(panes.keys);
  });

  it("each row's pane order follows the panes when a pane's rows reach the rows in another order (sections too)", async () => {
    const { m, panes } = await wideThenNarrow(SECTIONED, sectionedRows());
    expect(panes.labels).toEqual(["Cars", "Furniture", "Health", "Housing"]);
    expect(rowLabels(chartSvg(m.host)!)).toEqual([...panes.labels, ...panes.labels]);
  });

  for (const order of [["presub", "postsub"], ["postsub", "presub"]]) {
  it(`a stack whose panes differ in sign (${order.join(", ")}): one shade per series in every block and in the legend, and the panes' net dots and Total row`, async () => {
    // Pane presub: Low positive, High negative. Pane postsub: both positive. Over the combined rows
    // both sum positive, and that one ranking shades both panes and both blocks. A net dot belongs to
    // presub's rows only, and the legend has its Total row whichever pane comes first.
    const spec = {
      ...ALT, chartType: "stacked", annotations: undefined, series_order: ["Low", "High"],
      barStack: { mono: { base: "blue" } },
      small_multiples: { ...ALT.small_multiples, pane_order: order },
    } as unknown as ChartSpec;
    const value = (substitution: string, scenario: string, ci: number): string =>
      String(substitution === "presub" ? (scenario === "Low" ? 1 + ci : -2 - ci) : 3 + ci + (scenario === "High" ? 1 : 0));
    const rows = rowsOf(["presub", "postsub"].flatMap((substitution) =>
      CATS.flatMap((category, ci) => ["Low", "High"].map((scenario) => ({ category, substitution, scenario, value: value(substitution, scenario, ci) }))),
    ));
    expect(validateChart(spec, rows).errors).toEqual([]);
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const t = panesRequiredWidth(spec, rows);
    const m = mount(spec, rows, { width: t + 100 });
    // Every segment's series and fill (a pane's and a block's rows hold the same values).
    const bars = (svg: SVGSVGElement): string[] =>
      [...svg.querySelectorAll<SVGRectElement>('g[aria-label="bar"] rect')]
        .map((r) => `${r.getAttribute("data-series")}:${(r.getAttribute("fill") ?? r.closest("g[fill]")?.getAttribute("fill") ?? "").toLowerCase()}`);
    const dots = (svg: SVGSVGElement): number => svg.querySelectorAll("g.tbl-net-marker circle").length;
    const [pa, pb] = paneSvgs(m.host) as [SVGSVGElement, SVGSVGElement];
    const panes = { bars: [...bars(pa), ...bars(pb)].sort(), keys: legendKeys(m.host), dots: [dots(pa), dots(pb)] };
    for (const s of ["Low:", "High:"]) expect(new Set(panes.bars.filter((b) => b.startsWith(s))).size, `one shade of ${s}`).toBe(1);
    expect(panes.keys).toContain("__total__");
    expect(panes.dots, "precondition: only presub draws net dots").toEqual(order[0] === "presub" ? [CATS.length, 0] : [0, CATS.length]);
    await resizeTo(m, t - 1);
    const svg = chartSvg(m.host)!;
    expect(bars(svg).sort()).toEqual(panes.bars);
    expect(legendKeys(m.host)).toEqual(panes.keys);
    expect(dots(svg)).toBe(CATS.length);
  });
  }

  it("the legend is the panes' top legend, never a right column, whatever legendPosition says", async () => {
    // Long row labels put the threshold past the right-legend minimum card width.
    const spec = { ...ALT, legendPosition: "right", annotations: undefined } as unknown as ChartSpec;
    const rows = rowsOf((altRows() as unknown as Row[]).map((r) => ({ ...r, category: `${r.category}, household goods and related services` })));
    expect(validateChart(spec, rows).errors).toEqual([]);
    expect(fallbackSpec(spec, rows, "blocks").spec.legendPosition).toBe("top");
    const grouped = { ...spec, columns: { x: "category", facet: "scenario", series: "scenario", value: "value" } } as unknown as ChartSpec;
    expect(fallbackSpec(grouped, rows, "grouped").spec.legendPosition).toBe("top");
    const { m, t } = await wideThenNarrow(spec, rows);
    expect(t - 1, "precondition: a card this wide could hold a right legend").toBeGreaterThanOrEqual(LEGEND_RIGHT_MIN_CARD_WIDTH);
    expect(m.host.querySelector(".figure-legend-slot--right")).toBeNull();
    expect(m.host.querySelector(".tbl-legend--vertical")).toBeNull();
    expect(legendKeys(m.host)).toEqual(["Low", "High"]);
  });

  it("bars keep the series colours the panes draw; lines keep their own colour", async () => {
    const spec = { ...ALT, series_colors: { Low: "teal", High: "red" } } as ChartSpec;
    const { m, panes } = await wideThenNarrow(spec, altRows());
    const svg = chartSvg(m.host)!;
    for (const r of drawnRows(svg)) for (const b of r.bars) expect(b.fill).toBe(panes.fills.get(b.series));
    expect(segments(svg).map((s) => s.stroke)).toEqual([GREY, GREY]);
  });

  for (const [name, extra] of [
    ["highlightSeries", { highlightSeries: ["High"] }],
    ["bar_color on one series", { columns: { x: "category", facet: "substitution", value: "value" }, bar_color: "red" }],
    ["category_colors on one series", { columns: { x: "category", facet: "substitution", value: "value" }, category_colors: { Food: "red", Energy: "teal" } }],
    [
      "a coloured title selector on one series",
      {
        columns: { x: "category", facet: "substitution", value: "value" },
        title: "Prices, {k}",
        title_selectors: { k: { options: [{ id: "x", label: "X", color: "red" }, { id: "y", label: "Y" }] } },
      },
    ],
  ] as const) {
    it(`${name}: the blocks' bars are painted as the panes paint them`, async () => {
      const spec = { ...ALT, annotations: undefined, ...extra } as unknown as ChartSpec;
      const rows = extra.columns ? rowsOf((altRows() as unknown as Row[]).filter((r) => r.scenario === "Low")) : altRows();
      expect(validateChart(spec, rows).errors).toEqual([]);
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
      const t = panesRequiredWidth(spec, rows);
      const m = mount(spec, rows, { width: t + 100 });
      // Every bar's fill, top to bottom: pane by pane, then block by block.
      const fills = (svg: SVGSVGElement): string[] =>
        [...svg.querySelectorAll<SVGRectElement>('g[aria-label="bar"] rect')]
          .map((r) => ({
            y: translateOf(r)[1] + Number(r.getAttribute("y")),
            fill: (r.getAttribute("fill") ?? r.closest("g[fill]")?.getAttribute("fill") ?? "").toLowerCase(),
          }))
          .sort((p, q) => p.y - q.y)
          .map((r) => r.fill);
      const panes = paneSvgs(m.host).flatMap(fills);
      expect(panes).toHaveLength(rows.length);
      await resizeTo(m, t - 1);
      expect(fills(chartSvg(m.host)!)).toEqual(panes);
    });
  }

  it("a line keyed in the legend draws once per block of its pane under one legend row, and a pin on it carries both ways", async () => {
    const spec = {
      ...SECTIONED,
      annotations: { xAxis: [{ x: "1.9", label: "Target", facet: "presub", legend: true }] },
    } as ChartSpec;
    const rows = sectionedRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    const key = '.tbl-legend-item[data-annotation="__annotation:Target"]';
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const t = panesRequiredWidth(spec, rows);
    const m = mount(spec, rows, { width: t + 100 });
    m.host.querySelector<HTMLElement>(key)!.click();
    expect(m.host.querySelector(key)!.classList.contains("is-pinned")).toBe(true);
    await resizeTo(m, t - 1);
    const svg = chartSvg(m.host)!;
    expect(segmentsAt(svg, 1.9)).toHaveLength(2);
    expect(m.host.querySelectorAll(".tbl-legend-item[data-annotation]")).toHaveLength(1);
    expect(m.host.querySelector(key)?.classList.contains("is-pinned")).toBe(true);
    await resizeTo(m, t + HPANE_HYSTERESIS_PX);
    expect(paneSvgs(m.host)).toHaveLength(2);
    expect(m.host.querySelector(key)?.classList.contains("is-pinned")).toBe(true);
  });
});

describe("CONFIG-SPEC Horizontal panes: narrow cards, blocks, hover and handle", () => {
  /** Hover the row whose band is `row` on the one chart. */
  function hoverRow(svg: SVGSVGElement, row: DrawnRow): void {
    const vb = svg.viewBox.baseVal;
    const ml = Number(svg.dataset.marginLeft);
    svg.querySelector(".tbl-band-crosshair-hit")!.dispatchEvent(
      new PointerEvent("pointermove", { clientX: ml + (vb.width - ml) / 2, clientY: (row.top + row.bottom) / 2, bubbles: true }),
    );
  }

  it("a hover reports the block's pane as `facet` and its section as `section`", () => {
    const hovers: Array<HoverCtx | null> = [];
    const rows = sectionedRows();
    const m = mount(SECTIONED, rows, { width: narrow(SECTIONED, rows), onHover: (c) => { hovers.push(c); } });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    hoverRow(svg, drawn[0]!);
    expect(hovers.filter((c) => c != null).at(-1)).toMatchObject({ kind: "band", category: "Cars", facet: "presub", section: "Durables" });
    hoverRow(svg, drawn[7]!);
    expect(hovers.filter((c) => c != null).at(-1)).toMatchObject({ kind: "band", category: "Housing", facet: "postsub", section: "Services" });
  });

  it("without columns.section a hover reports `facet` and no `section`", () => {
    const hovers: Array<HoverCtx | null> = [];
    const rows = altRows();
    const m = mount(ALT, rows, { width: narrow(ALT, rows), onHover: (c) => { hovers.push(c); } });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    hoverRow(svg, drawnRows(svg)[5]!);
    const last = hovers.filter((c) => c != null).at(-1)!;
    expect(last).toMatchObject({ kind: "band", category: "Energy", facet: "postsub" });
    expect("section" in last).toBe(false);
  });

  it("a stack draws each row's series as one stack in its block, and a tooltipHeader hook reads the pane and section", () => {
    const spec = { ...SECTIONED, chartType: "stacked", barStack: { hover: "tooltip" }, annotations: undefined } as unknown as ChartSpec;
    const rows = sectionedRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    const seen: Array<Record<string, unknown>> = [];
    const m = mount(spec, rows, {
      width: narrow(spec, rows),
      hooks: { tooltipHeader: (c) => { seen.push({ ...c }); return null; } },
    });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(8);
    for (const r of drawn) {
      expect(r.bars.map((b) => b.series).sort()).toEqual(["High", "Low"]);
      expect(r.bars[0]!.top).toBeCloseTo(r.bars[1]!.top, 5);
    }
    hoverRow(svg, drawn[6]!);
    expect(seen.at(-1)).toMatchObject({ kind: "band", category: "Health", facet: "postsub", section: "Services" });
  });

  it("a tooltip hook reads the block's pane as `facet`; valueLabel and afterRender carry none; no hook sees a block value", () => {
    const spec = {
      ...SECTIONED,
      chartType: "stacked",
      barStack: { hover: "tooltip" },
      valueLabels: { show: true },
      annotations: undefined,
    } as unknown as ChartSpec;
    const rows = sectionedRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    const seen: Record<string, Array<Record<string, unknown>>> = { tooltip: [], tooltipHeader: [], valueLabel: [], afterRender: [], onHover: [] };
    const m = mount(spec, rows, {
      width: narrow(spec, rows),
      onHover: (c) => { if (c) seen.onHover!.push({ ...c }); },
      hooks: {
        tooltip: (c) => { seen.tooltip!.push({ ...c }); return null; },
        tooltipHeader: (c) => { seen.tooltipHeader!.push({ ...c }); return null; },
        valueLabel: (c) => { seen.valueLabel!.push({ ...c }); return null; },
        afterRender: (_svg, c) => { seen.afterRender!.push({ ...c }); },
      },
    });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    hoverRow(svg, drawnRows(svg)[6]!);
    expect(seen.tooltip!.at(-1)).toMatchObject({ kind: "band", category: "Health", facet: "postsub" });
    expect(seen.tooltipHeader!.at(-1)).toMatchObject({ kind: "band", category: "Health", facet: "postsub", section: "Services" });
    expect(seen.valueLabel!.length).toBeGreaterThan(0);
    expect(seen.afterRender!.length).toBeGreaterThan(0);
    for (const c of [...seen.valueLabel!, ...seen.afterRender!]) expect(c.facet).toBeUndefined();
    // No context carries a block value or an internal row key: every string is the data's own.
    const blockValues = new Set(fallbackSpec(spec, rows, "blocks").blocks!.keys());
    const strings = Object.values(seen).flat().flatMap((c) => Object.values(c).flatMap((v) => (Array.isArray(v) ? v : [v])))
      .filter((v): v is string => typeof v === "string");
    expect(strings.length).toBeGreaterThan(0);
    for (const s of strings) {
      expect(blockValues.has(s), s).toBe(false);
      expect(s.startsWith(""), s).toBe(false);
    }
  });

  it("distinct pane and section pairs draw and report as their own blocks, whatever characters they hold", () => {
    const hovers: Array<HoverCtx | null> = [];
    const rows = collideRows();
    const m = mount(COLLIDE, rows, { width: narrow(COLLIDE, rows), onHover: (c) => { hovers.push(c); } });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(4);
    for (const h of ["A · BC", "A · C", "AB · BC", "AB · C"]) expect(textY(svg, h), h).toHaveLength(1);
    // Pane a's line: one segment in each of its two blocks.
    expect(segmentsAt(svg, 1).map((s) => [s.y1, s.y2])).toEqual([[drawn[0]!.top, drawn[0]!.bottom], [drawn[1]!.top, drawn[1]!.bottom]]);
    const expected = [
      { facet: "a", section: "b\u0000c" },
      { facet: "a", section: "c" },
      { facet: "a\u0000b", section: "b\u0000c" },
      { facet: "a\u0000b", section: "c" },
    ];
    drawn.forEach((row, i) => {
      hoverRow(svg, row);
      expect(hovers.filter((c) => c != null).at(-1), `row ${i}`).toMatchObject({ category: "X", ...expected[i] });
    });
  });

  // The hover mode and the value-pill default follow the signs over the whole chart, not the block's
  // pane: one pane holding a negative gives every block, an all-positive one included, the hover a
  // diverging stack takes (the card, no pills) and the pill default of a chart with no segment labels.
  const SIGNED = { ...ALT, chartType: "stacked", annotations: undefined } as unknown as ChartSpec;
  const signedRows = (withNegative: boolean): TidyRow[] => rowsOf(["presub", "postsub"].flatMap((substitution) =>
    CATS.flatMap((category, ci) => ["Low", "High"].map((scenario) => ({
      category, substitution, scenario,
      value: String(withNegative && substitution === "presub" && scenario === "High" ? -2 - ci : 1 + ci),
    }))),
  ));
  const pillsShown = (svg: SVGSVGElement): boolean => {
    const g = svg.querySelector("g.tbl-coord");
    return !!g && g.getAttribute("opacity") === "1" && g.querySelectorAll("rect.tbl-coord-pill").length > 0;
  };
  /** Hover the first row of the postsub block (all positive either way) of a narrow mount. */
  function hoverAllPositiveBlock(spec: ChartSpec, withNegative: boolean): SVGSVGElement {
    const rows = signedRows(withNegative);
    expect(validateChart(spec, rows).errors).toEqual([]);
    const m = mount(spec, rows, { width: narrow(spec, rows) });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(2 * CATS.length);
    hoverRow(svg, drawn[CATS.length]!);
    return svg;
  }

  it("an all-positive block hovers as the whole chart does: the card when another pane holds a negative", () => {
    const svg = hoverAllPositiveBlock(SIGNED, true);
    expect(cardShown()).toBe(true);
    expect(pillsShown(svg)).toBe(false);
    document.body.innerHTML = "";
    const allPositive = hoverAllPositiveBlock(SIGNED, false);
    expect(cardShown(), "control: an all-positive chart hovers with pills").toBe(false);
    expect(pillsShown(allPositive)).toBe(true);
  });

  it("an all-positive block takes the whole chart's value-pill default under valueLabels.show", () => {
    const spec = { ...SIGNED, barStack: { hover: "pills" }, valueLabels: { show: true } } as unknown as ChartSpec;
    expect(pillsShown(hoverAllPositiveBlock(spec, true))).toBe(true);
    document.body.innerHTML = "";
    expect(pillsShown(hoverAllPositiveBlock(spec, false)), "control: segment labels on every segment, no pills").toBe(false);
  });

  /** The y of each value pill shown on `svg`. */
  const pillYs = (svg: SVGSVGElement): number[] =>
    svg.querySelector("g.tbl-coord")?.getAttribute("opacity") === "1"
      ? [...svg.querySelectorAll("g.tbl-coord rect.tbl-coord-pill")].map((r) => translateOf(r)[1] + Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2)
      : [];
  const pillsIn = (ys: number[], row: DrawnRow): boolean => ys.length > 0 && ys.every((y) => y >= row.top - 1 && y <= row.bottom + 1);

  it("with columns.section, setHover's opts.facet picks the pane's block that has the row", () => {
    const rows = sectionedRows();
    const m = mount(SECTIONED, rows, { width: narrow(SECTIONED, rows) });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    m.teardown.setHover("Health", { facet: "postsub" });
    expect(pillsIn(pillYs(svg), drawn[6]!)).toBe(true);
    m.teardown.setHover("Health", { facet: "presub" });
    expect(pillsIn(pillYs(svg), drawn[2]!)).toBe(true);
    m.teardown.setHover("Health");
    expect(pillsIn(pillYs(svg), drawn[2]!)).toBe(true);
  });

  it("setHover's opts.facet still picks the row when a selector leaves one pane, and its labels no longer repeat", () => {
    const spec = {
      ...SECTIONED,
      title: "Prices, {pane}",
      title_selectors: {
        pane: { column: "substitution", options: [{ id: "all", label: "both", all: true }, { id: "presub", label: "pre" }, { id: "postsub", label: "post" }] },
      },
    } as unknown as ChartSpec;
    const m = mount(spec, sectionedRows(), { width: 200, selections: { pane: "postsub" } });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    expect(drawn).toHaveLength(4);
    // One pane: no label repeats across its blocks, so the rows are keyed by bare category.
    const keys = [...svg.querySelectorAll("g.tbl-cat-label text")].map((t) => t.getAttribute("data-category"));
    expect(new Set(keys)).toEqual(new Set(["Cars", "Furniture", "Health", "Housing"]));
    const health = drawn[rowLabels(svg).indexOf("Health")]!;
    m.teardown.setHover("Health", { facet: "postsub" });
    expect(pillsIn(pillYs(svg), health)).toBe(true);
    m.teardown.setHover("Health", { facet: "presub" });
    expect(pillYs(svg)).toEqual([]);
  });

  it("setHover draws the row in the block of opts.facet, else in the first block that has it", () => {
    const rows = altRows();
    const m = mount(ALT, rows, { width: narrow(ALT, rows) });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const drawn = drawnRows(svg);
    const pills = (): number[] =>
      svg.querySelector("g.tbl-coord")?.getAttribute("opacity") === "1"
        ? [...svg.querySelectorAll("g.tbl-coord rect.tbl-coord-pill")].map((r) => translateOf(r)[1] + Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2)
        : [];
    const within = (ys: number[], row: DrawnRow): boolean => ys.length > 0 && ys.every((y) => y >= row.top - 1 && y <= row.bottom + 1);
    m.teardown.setHover("Energy", { facet: "postsub" });
    expect(within(pills(), drawn[5]!)).toBe(true);
    m.teardown.setHover("Energy");
    expect(within(pills(), drawn[1]!)).toBe(true);
    m.teardown.setHover("Energy", { facet: "nope" });
    expect(pills()).toEqual([]);
    m.teardown.clearHover();
    expect(pills()).toEqual([]);
  });

  it("onRender reports the one chart once per draw, with no facet; the card's chrome carries across a swap", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const spec = {
      ...ALT,
      title: "Prices, {view}",
      title_selectors: { view: { options: [{ id: "a", label: "levels" }, { id: "b", label: "change" }] } },
    } as unknown as ChartSpec;
    const rows = altRows();
    const t = panesRequiredWidth(spec, rows);
    const m = mount(spec, rows, { width: t + 100, screenChrome: { downloads: false, source: false } });
    await flush();
    expect(m.renders).toHaveLength(2);
    const selector = m.host.querySelector("button.inline-select");
    m.host.querySelector<HTMLElement>('.tbl-legend-item[data-series="High"]')!.click();
    const pinned = (): boolean => m.host.querySelector('.tbl-legend-item[data-series="High"]')?.classList.contains("is-pinned") === true;
    let expected = 2;
    for (let i = 0; i < 3; i++) {
      await resizeTo(m, t - 1);
      expected += 1;
      const svg = chartSvg(m.host)!;
      expect(m.renders, `round ${i}`).toHaveLength(expected);
      expect(m.renders.at(-1)!.svg).toBe(svg);
      expect("facet" in m.renders.at(-1)!).toBe(false);
      expect(pinned()).toBe(true);
      for (const r of svg.querySelectorAll('rect[data-series="Low"]')) expect(r.classList.contains("tbl-dimmed")).toBe(true);
      expect(m.host.querySelector("button.inline-select")).toBe(selector);
      expect(m.host.querySelector(".figure-download-btn")).toBeNull();
      await resizeTo(m, t + HPANE_HYSTERESIS_PX);
      expected += 2;
      expect(paneSvgs(m.host)).toHaveLength(2);
      expect(m.renders).toHaveLength(expected);
      expect(pinned()).toBe(true);
    }
    m.teardown();
  });

  it("the Image button exports the panes, narrow as the live card is", async () => {
    const rows = altRows();
    const m = mount(ALT, rows, { width: 300 });
    expect(chartSvg(m.host)).not.toBeNull();
    m.host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
    await Promise.resolve();
    const [spec, exportRows, opts] = vi.mocked(exportChartPng).mock.calls.at(-1)! as Parameters<typeof exportChartPng>;
    expect(spec.columns!.facet).toBe("substitution");
    expect(exportRows).toBe(rows);
    const out = buildExportSvg(spec, exportRows, opts);
    expect(out.querySelectorAll("svg")).toHaveLength(2);
    const fig = renderFigure(ALT, rows, { width: 900 });
    expect(fig.panes).toHaveLength(2);
  });
});
