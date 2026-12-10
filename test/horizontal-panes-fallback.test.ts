// @vitest-environment jsdom
//
// Horizontal panes (1.22.0), the live narrow fallback (F1): a card narrower than the panes need draws
// one chart in their place. When `columns.series` is the facet column that chart is grouped bars, one
// bar per pane in each row, in the pane's colour, with each facet-scoped value line drawn full height
// in its pane's colour and labelled with the pane title. One controller (live/hpanes-controller.ts)
// owns the card and swaps only its body, so the header, title selectors, legend pins and the handle
// carry across a swap. The PNG export always draws the panes.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});

import { mountChart, type MountOptions, type RenderCtx } from "../src/engine/render-live";
import {
  HPANE_GAP,
  HPANE_HYSTERESIS_PX,
  HPANE_MIN_PLOT_WIDTH,
  fallbackSpec,
  horizontalPanesGutter,
  panesRequiredWidth,
  resolveHorizontalPaneLayout,
  sharedPaneRowOrder,
} from "../src/engine/horizontal-panes";
import { renderFigure } from "../src/engine/index";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { resolveColor, tblColorScale } from "../src/engine/palette";
import type { HoverCtx } from "../src/spec/hooks";
import { TBL_MARGIN_RIGHT, SHARED_LABELLESS_MARGIN_LEFT } from "../src/engine/theme";
import { validateChart } from "../src/spec/validate";
import { normalizeSpec } from "../src/engine/util";
import { mockRect1to1 } from "./helpers/hover-harness";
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

/** Minimal ResizeObserver stub (jsdom has none), as test/card-height.test.ts. */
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
const BLUE = resolveColor("blue")!.toLowerCase();
const AMBER = resolveColor("amber")!.toLowerCase();

/** State of Tariffs' consumer-prices shape, with the per-pane total lines it injects (facet-scoped,
 *  in a neutral colour of their own). */
const BY_FACET: ChartSpec = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "substitution", series: "substitution", value: "value" },
  series_colors: { presub: "blue", postsub: "amber" },
  small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
  annotations: {
    xAxis: [
      { x: "1.9", label: "Total {value}%", facet: "presub", color: "grey" },
      { x: "2.4", label: "Total {value}%", facet: "postsub", color: "grey" },
    ],
  },
} as ChartSpec;
const VALUES: Record<string, number[]> = { presub: [1.1, 2.2, 3.3, 4.4], postsub: [1.6, 2.7, 3.8, 4.9], longrun: [1.3, 2.4, 3.5, 4.6] };
/** Pane 2's rows listed in reverse. */
function byFacetRows(panes = ["presub", "postsub"]): TidyRow[] {
  return rowsOf(
    panes.flatMap((substitution, p) => {
      const rows = CATS.map((category, i) => ({ category, substitution, value: String(VALUES[substitution]![i]) }));
      return p === 1 ? rows.reverse() : rows;
    }),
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

/** The single chart's row labels: text → absolute y. */
function labelYs(svg: SVGSVGElement): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of svg.querySelectorAll("g.tbl-cat-label text")) out.set(t.textContent ?? "", translateOf(t)[1]);
  return out;
}
/** Each bar: its fill and its absolute centre y. */
function bars(svg: SVGSVGElement): Array<{ fill: string; y: number; series: string }> {
  return [...svg.querySelectorAll<SVGRectElement>('g[aria-label="bar"] rect')].map((r) => ({
    fill: (r.getAttribute("fill") ?? r.closest("g")?.getAttribute("fill") ?? "").toLowerCase(),
    y: translateOf(r)[1] + Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2,
    series: r.getAttribute("data-series") ?? "",
  }));
}
/** The value lines (annotations.xAxis): stroke, top and bottom, and the label drawn beside each. */
function valueLines(svg: SVGSVGElement): Array<{ stroke: string; y1: number; y2: number }> {
  return [...svg.querySelectorAll<SVGGElement>('g[class^="tbl-annotation-vline"]')].map((g) => {
    const line = g.querySelector("line")!;
    return {
      stroke: (g.getAttribute("stroke") ?? "").toLowerCase(),
      y1: translateOf(line)[1] + Number(line.getAttribute("y1")),
      y2: translateOf(line)[1] + Number(line.getAttribute("y2")),
    };
  });
}
const texts = (svg: SVGSVGElement): string[] => [...svg.querySelectorAll("text")].map((t) => t.textContent ?? "");
const legendTexts = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.textContent?.trim() ?? "");

const coordShown = (svg: SVGSVGElement): boolean => svg.querySelector("g.tbl-coord")?.getAttribute("opacity") === "1";
/** Each value pill: its printed value, the name before it ("<row>: " or "<row>, <series>: "), and
 *  its rect's absolute centre y. */
function pillsOf(svg: SVGSVGElement): Array<{ text: string; name: string; y: number }> {
  if (!coordShown(svg)) return [];
  return [...svg.querySelectorAll("g.tbl-coord rect.tbl-coord-pill")].map((r) => {
    const printed = r.nextElementSibling?.textContent ?? "";
    const at = printed.lastIndexOf(": ");
    return {
      text: printed.slice(at + 2),
      name: at < 0 ? "" : printed.slice(0, at),
      y: translateOf(r)[1] + Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2,
    };
  });
}

describe("horizontal panes: the width the panes need", () => {
  it("panesRequiredWidth is the label column, HPANE_MIN_PLOT_WIDTH per pane and HPANE_GAP between them", () => {
    for (const panes of [["presub", "postsub"], ["presub", "postsub", "longrun"]]) {
      const rows = byFacetRows(panes);
      const gutter = horizontalPanesGutter(BY_FACET, sharedPaneRowOrder(BY_FACET, rows));
      expect(gutter).toBeGreaterThan(30);
      const n = panes.length;
      expect(panesRequiredWidth(BY_FACET, rows)).toBe(gutter + n * HPANE_MIN_PLOT_WIDTH + (n - 1) * HPANE_GAP);
    }
    expect(HPANE_MIN_PLOT_WIDTH).toBe(160);
    expect(HPANE_GAP).toBe(20);
  });

  it("a pane drawn at panesRequiredWidth keeps a plot of HPANE_MIN_PLOT_WIDTH less its margins", () => {
    const rows = byFacetRows(["presub", "postsub", "longrun"]);
    const fig = renderFigure(BY_FACET, rows, { gridWidth: panesRequiredWidth(BY_FACET, rows), gridGap: HPANE_GAP });
    const floor = HPANE_MIN_PLOT_WIDTH - TBL_MARGIN_RIGHT - SHARED_LABELLESS_MARGIN_LEFT;
    for (const p of fig.panes) {
      const svg = p.svg as SVGSVGElement;
      const plot = Number(svg.getAttribute("width")) - Number(svg.dataset.marginLeft) - Number(svg.dataset.marginRight);
      expect(plot).toBeGreaterThanOrEqual(floor - 0.5);
    }
  });

  it("resolveHorizontalPaneLayout: grouped when the series is the facet, blocks otherwise; panes at the threshold", () => {
    const rows = byFacetRows();
    const t = panesRequiredWidth(BY_FACET, rows);
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t)).toBe("panes");
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t - 1)).toBe("grouped");
    const blocks = { ...BY_FACET, columns: { ...BY_FACET.columns, series: "scenario" } } as ChartSpec;
    const blockRows = rowsOf(
      (rows as unknown as Row[]).flatMap((r) => ["Low", "High"].map((scenario) => ({ ...r, scenario }))),
    );
    const tb = panesRequiredWidth(blocks, blockRows);
    expect(resolveHorizontalPaneLayout(blocks, blockRows, tb - 1)).toBe("blocks");
    expect(resolveHorizontalPaneLayout(blocks, blockRows, tb)).toBe("panes");
  });

  it("hysteresis: below the threshold → grouped; +10 after grouped → still grouped; +24 → panes", () => {
    const rows = byFacetRows();
    const t = panesRequiredWidth(BY_FACET, rows);
    expect(HPANE_HYSTERESIS_PX).toBe(24);
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t - 1, "panes")).toBe("grouped");
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t + 10, "grouped")).toBe("grouped");
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t + 23, "grouped")).toBe("grouped");
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t + 24, "grouped")).toBe("panes");
    expect(resolveHorizontalPaneLayout(BY_FACET, rows, t + 10, "panes")).toBe("panes");
  });
});

describe("horizontal panes: fallbackSpec", () => {
  it("grouped: the drawn panes' rows, pane_order as series_order, pane titles as series labels", () => {
    const spec = {
      ...BY_FACET,
      series_labels: { postsub: "After" },
      small_multiples: { ...BY_FACET.small_multiples, pane_order: ["postsub", "presub"] },
    } as ChartSpec;
    const rows = byFacetRows(["presub", "postsub", "longrun"]);
    const fb = fallbackSpec(spec, rows, "grouped");
    expect(fb.rows).toHaveLength(8);
    expect(new Set(fb.rows.map((r) => r.substitution))).toEqual(new Set(["presub", "postsub"]));
    // The panes' legend order: the figure's series list (here the rows' order), the drawn panes only.
    expect(fb.spec.series_order).toEqual(["presub", "postsub"]);
    expect(fb.spec.series_labels).toEqual({ presub: "Pre-substitution", postsub: "After" });
    expect(fb.spec.columns!.facet).toBeUndefined();
    expect(fb.spec.small_multiples).toBeUndefined();
    // The figure's palette list: every row's series, as renderFigure reads them.
    expect(fb.paletteSeries).toEqual(["presub", "postsub", "longrun"]);
  });

  it("grouped: series_order intersects pane_order; facet-scoped lines are recoloured, prefixed and unscoped", () => {
    const spec = {
      ...BY_FACET,
      series_order: ["postsub", "presub"],
      small_multiples: { ...BY_FACET.small_multiples, pane_order: ["presub", "postsub"] },
      annotations: {
        xAxis: [
          ...BY_FACET.annotations!.xAxis!,
          { x: "3", label: "Long run", facet: "longrun" },
          { x: "1", label: "Every pane", color: "grey" },
        ],
      },
    } as ChartSpec;
    const fb = fallbackSpec(spec, byFacetRows(["presub", "postsub", "longrun"]), "grouped");
    expect(fb.spec.series_order).toEqual(["postsub", "presub"]);
    expect(fb.spec.annotations!.xAxis).toEqual([
      { x: "1.9", label: "Pre-substitution: Total 1.9%", color: resolveColor("blue") },
      { x: "2.4", label: "Post-substitution: Total 2.4%", color: resolveColor("amber") },
      { x: "1", label: "Every pane", color: "grey" },
    ]);
  });

  it("a stacked spec coloured by its facet becomes a bar: each pane is one series, which one chart would stack", () => {
    const fb = fallbackSpec({ ...BY_FACET, chartType: "stacked" } as ChartSpec, byFacetRows(), "grouped");
    expect(fb.spec.chartType).toBe("bar");
  });
});

describe("CONFIG-SPEC Horizontal panes: narrow fallback, columns.series is the facet column", () => {
  it("below panesRequiredWidth the mount draws one grouped chart: two bars per row in the panes' colours", () => {
    const rows = byFacetRows();
    expect(validateChart(BY_FACET, rows).errors).toEqual([]);
    const m = mount(BY_FACET, rows, { width: panesRequiredWidth(BY_FACET, rows) - 1 });
    expect(paneSvgs(m.host)).toHaveLength(0);
    expect(m.host.querySelector(".figure-grid")).toBeNull();
    const svg = chartSvg(m.host)!;
    expect(svg).not.toBeNull();
    const ys = labelYs(svg);
    expect([...ys.keys()]).toEqual(CATS);
    const all = bars(svg);
    expect(all).toHaveLength(8);
    for (const [cat, y] of ys) {
      // The two bars nearest the label are its row's, one in each pane's colour, pre above post.
      const row = [...all].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y)).slice(0, 2).sort((a, b) => a.y - b.y);
      expect(row.map((b) => b.fill), cat).toEqual([BLUE, AMBER]);
      expect(row.map((b) => b.series), cat).toEqual(["presub", "postsub"]);
    }
    expect(legendTexts(m.host)).toEqual(["Pre-substitution", "Post-substitution"]);
  });

  it("each facet-scoped line runs the full height in its pane's colour, labelled with the pane title", () => {
    const rows = byFacetRows();
    // An unscoped line as well, which draws as on a single chart: its own colour and label.
    const spec = {
      ...BY_FACET,
      annotations: { xAxis: [...BY_FACET.annotations!.xAxis!, { x: "3.6", label: "Target", color: "grey" }] },
    } as ChartSpec;
    expect(validateChart(spec, rows).errors).toEqual([]);
    const m = mount(spec, rows, { width: panesRequiredWidth(spec, rows) - 1 });
    const svg = chartSvg(m.host)!;
    const lines = valueLines(svg);
    const GREY = resolveColor("grey")!.toLowerCase();
    expect(lines.map((l) => l.stroke).sort()).toEqual([BLUE, AMBER, GREY].sort());
    expect(texts(svg)).toContain("Target");
    const top = Number(svg.dataset.marginTop);
    const bottom = Number(svg.getAttribute("height")) - Number(svg.dataset.marginBottom);
    for (const l of lines) {
      expect(l.y1).toBeLessThanOrEqual(top + 0.5);
      expect(l.y2).toBeGreaterThanOrEqual(bottom - 0.5);
    }
    expect(texts(svg)).toContain("Pre-substitution: Total 1.9%");
    expect(texts(svg)).toContain("Post-substitution: Total 2.4%");
  });

  it("a pane pane_order leaves out is left out: two series, two legend keys, no line of its own", () => {
    // The third pane's line names a pane not drawn, which validation rejects; the mount does not
    // validate, and the fallback drops it as the panes do.
    const spec = {
      ...BY_FACET,
      series_colors: undefined,
      small_multiples: { ...BY_FACET.small_multiples, pane_order: ["presub", "postsub"] },
      annotations: { xAxis: [...BY_FACET.annotations!.xAxis!, { x: "3.1", label: "Long run total", facet: "longrun" }] },
    } as ChartSpec;
    const rows = byFacetRows(["presub", "postsub", "longrun"]);
    const m = mount(spec, rows, { width: 300 });
    const svg = chartSvg(m.host)!;
    expect(new Set(bars(svg).map((b) => b.series))).toEqual(new Set(["presub", "postsub"]));
    expect(new Set(bars(svg).map((b) => b.fill)).size).toBe(2);
    expect(legendTexts(m.host)).toEqual(["Pre-substitution", "Post-substitution"]);
    expect(valueLines(svg)).toHaveLength(2);
    expect(texts(svg).some((t) => t.includes("Long run total"))).toBe(false);
  });

  it("a series keeps the colour its pane drew it in, whatever order the rows reach the panes", () => {
    const spec = { ...BY_FACET, series_colors: undefined } as ChartSpec;
    // Rows reach postsub first; pane_order draws presub first.
    const rows = rowsOf([...(byFacetRows(["postsub", "presub"]) as unknown as Row[])]);
    const withOrder = { ...spec, small_multiples: { ...spec.small_multiples, pane_order: ["presub", "postsub"] } } as ChartSpec;
    const fig = renderFigure(withOrder, rows, { width: 900 });
    const paneFill = (i: number): string => bars(fig.panes[i]!.svg as SVGSVGElement)[0]!.fill;
    const m = mount(withOrder, rows, { width: 300 });
    const svg = chartSvg(m.host)!;
    const fillOf = (s: string): string => bars(svg).find((b) => b.series === s)!.fill;
    expect(fillOf("presub")).toBe(paneFill(0));
    expect(fillOf("postsub")).toBe(paneFill(1));
    expect(paneFill(0)).not.toBe(paneFill(1));
    // Side by side in the panes' legend order (the rows reach postsub first), and the legend in it.
    for (const [cat, y] of labelYs(svg)) {
      const row = [...bars(svg)].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y)).slice(0, 2).sort((a, b) => a.y - b.y);
      expect(row.map((b) => b.series), cat).toEqual(["postsub", "presub"]);
    }
    expect(legendTexts(m.host)).toEqual(["Post-substitution", "Pre-substitution"]);
  });

  it("a stacked chart coloured by its facet draws the panes' bars side by side, not stacked", () => {
    const spec = { ...BY_FACET, chartType: "stacked", annotations: undefined } as ChartSpec;
    const rows = byFacetRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    const m = mount(spec, rows, { width: 300 });
    const svg = chartSvg(m.host)!;
    for (const [cat, y] of labelYs(svg)) {
      const row = [...bars(svg)].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y)).slice(0, 2).sort((a, b) => a.y - b.y);
      expect(row.map((b) => b.series), cat).toEqual(["presub", "postsub"]);
      expect(row[1]!.y - row[0]!.y, cat).toBeGreaterThan(2);
    }
  });

  it("a normalized stack coloured by its facet draws its panes at every width, never the grouped bars", async () => {
    const spec = { ...BY_FACET, chartType: "stacked", barStack: { normalize: true }, value_suffix: "%", annotations: undefined } as unknown as ChartSpec;
    const rows = byFacetRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    expect(resolveHorizontalPaneLayout(spec, rows, 200)).toBe("panes");
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const m = mount(spec, rows, { width: 300 });
    expect(chartSvg(m.host)).toBeNull();
    expect(paneSvgs(m.host)).toHaveLength(2);
    await resizeTo(m, 200);
    expect(chartSvg(m.host)).toBeNull();
    expect(paneSvgs(m.host)).toHaveLength(2);
  });

  it("at panesRequiredWidth the panes are drawn, just above it too", () => {
    const rows = byFacetRows();
    const t = panesRequiredWidth(BY_FACET, rows);
    for (const width of [t, t + 1]) {
      document.body.innerHTML = "";
      const m = mount(BY_FACET, rows, { width });
      expect(paneSvgs(m.host), `width ${width}`).toHaveLength(2);
      expect(chartSvg(m.host)).toBeNull();
    }
  });

  it("with sections, the grouped bars sit inside the section blocks", () => {
    const SECTIONS: Array<[string, string[]]> = [["Goods", ["Food", "Apparel"]], ["Services", ["Shelter", "Medical"]]];
    const spec = {
      ...BY_FACET,
      annotations: undefined,
      columns: { ...BY_FACET.columns, section: "sector" },
    } as ChartSpec;
    const rows = rowsOf(
      ["presub", "postsub"].flatMap((substitution, p) =>
        SECTIONS.flatMap(([sector, cats], si) =>
          cats.map((category, ci) => ({ category, substitution, sector, value: String(1 + p + si * 2 + ci) })),
        ),
      ),
    );
    expect(validateChart(spec, rows).errors).toEqual([]);
    const m = mount(spec, rows, { width: 300 });
    const svg = chartSvg(m.host)!;
    const headers = [...svg.querySelectorAll("text")].filter((t) => t.textContent === "Goods" || t.textContent === "Services");
    const headerY = (name: string): number => translateOf(headers.find((h) => h.textContent === name)!)[1];
    expect(headers).toHaveLength(2);
    expect(headerY("Goods")).toBeLessThan(headerY("Services"));
    const ys = labelYs(svg);
    const all = bars(svg);
    for (const [sector, cats] of SECTIONS) {
      for (const cat of cats) {
        const y = ys.get(cat)!;
        const row = [...all].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y)).slice(0, 2);
        expect(row.map((b) => b.fill).sort(), cat).toEqual([BLUE, AMBER].sort());
        // Below its own header, and above the next section's.
        expect(Math.min(...row.map((b) => b.y))).toBeGreaterThan(headerY(sector));
        if (sector === "Goods") expect(Math.max(...row.map((b) => b.y))).toBeLessThan(headerY("Services"));
      }
    }
  });

  it("the Image button exports the panes, narrow as the live card is", async () => {
    const rows = byFacetRows();
    const m = mount(BY_FACET, rows, { width: 300 });
    expect(chartSvg(m.host)).not.toBeNull();
    m.host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
    await Promise.resolve();
    const [spec, exportRows, opts] = vi.mocked(exportChartPng).mock.calls.at(-1)! as Parameters<typeof exportChartPng>;
    // The host's spec, as mountChart reads it (normalizeSpec fills small_multiples.mode).
    expect(spec).toEqual(normalizeSpec(BY_FACET));
    expect(spec.columns!.facet).toBe("substitution");
    expect(exportRows).toBe(rows);
    const out = buildExportSvg(spec, exportRows, opts);
    const titles = [...out.querySelectorAll("text")].map((t) => t.textContent);
    expect(titles).toContain("Pre-substitution");
    expect(titles).toContain("Post-substitution");
    expect(titles.some((t) => t?.startsWith("Pre-substitution: "))).toBe(false);
  });
});

describe("CONFIG-SPEC Horizontal panes: the narrow fallback keeps the card across a swap", () => {
  const SELECTOR_SPEC = {
    ...BY_FACET,
    // A stack with a negative value hovers with its card, so the panes make the shared tooltip.
    chartType: "stacked",
    title: "Consumer prices, {view}",
    title_selectors: { view: { options: [{ id: "levels", label: "levels" }, { id: "change", label: "change" }] } },
  } as unknown as ChartSpec;

  it("crossing the threshold 5 times leaves one tooltip div and keeps pins", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const rows = rowsOf((byFacetRows() as unknown as Row[]).map((r, i) => (i === 1 ? { ...r, value: "-0.8" } : r)));
    expect(validateChart(SELECTOR_SPEC, rows).errors).toEqual([]);
    const t = panesRequiredWidth(SELECTOR_SPEC, rows);
    const m = mount(SELECTOR_SPEC, rows, { width: t + 100 });
    await flush();
    const selector = m.host.querySelector("button.inline-select");
    expect(selector).not.toBeNull();
    expect(m.renders).toHaveLength(2);
    expect(document.querySelectorAll(".tbl-tooltip")).toHaveLength(1);
    m.host.querySelector<HTMLElement>('.tbl-legend-item[data-series="postsub"]')!.click();
    const pinned = (): boolean =>
      m.host.querySelector('.tbl-legend-item[data-series="postsub"]')?.classList.contains("is-pinned") === true;
    expect(pinned()).toBe(true);
    let expected = 2;
    // Down past the threshold, into the hysteresis band (still grouped), and back out past it.
    for (let i = 0; i < 5; i++) {
      await resizeTo(m, t - 1);
      expected += 1;
      expect(chartSvg(m.host), `round ${i}: narrow`).not.toBeNull();
      expect(m.renders, `round ${i}: narrow`).toHaveLength(expected);
      await resizeTo(m, t + 10);
      expected += 1;
      expect(chartSvg(m.host), `round ${i}: in the band`).not.toBeNull();
      expect(m.renders).toHaveLength(expected);
      await resizeTo(m, t + HPANE_HYSTERESIS_PX + 5);
      expected += 2;
      expect(paneSvgs(m.host), `round ${i}: wide`).toHaveLength(2);
      expect(m.renders, `round ${i}: wide`).toHaveLength(expected);
      expect(pinned(), `round ${i}`).toBe(true);
      expect(m.host.querySelector("button.inline-select")).toBe(selector);
      // Pinned postsub: presub's bars are dimmed in every pane, postsub's are not.
      for (const svg of paneSvgs(m.host)) {
        for (const r of svg.querySelectorAll('rect[data-series="presub"]')) expect(r.classList.contains("tbl-dimmed")).toBe(true);
        for (const r of svg.querySelectorAll('rect[data-series="postsub"]')) expect(r.classList.contains("tbl-dimmed")).toBe(false);
      }
    }
    await resizeTo(m, t - 1);
    const svg = chartSvg(m.host)!;
    expect(pinned()).toBe(true);
    for (const r of svg.querySelectorAll('rect[data-series="presub"]')) expect(r.classList.contains("tbl-dimmed")).toBe(true);
    expect(document.querySelectorAll(".tbl-tooltip")).toHaveLength(1);
    // Each draw reported its own svgs, phase "resize" after the mount.
    expect(m.renders.slice(2).every((c) => c.phase === "resize")).toBe(true);
    expect(m.renders.at(-1)!.svg).toBe(svg);
    expect(m.renders.at(-1)!.facet).toBeUndefined();
  });

  it("after a swap, setHover drives the new body; screenChrome still applies", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const rows = byFacetRows();
    const t = panesRequiredWidth(BY_FACET, rows);
    const m = mount(BY_FACET, rows, { width: t + 100, screenChrome: { downloads: false, source: false } });
    expect(m.host.querySelector(".figure-download-btn")).toBeNull();
    await resizeTo(m, t - 1);
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const ys = labelYs(svg);
    m.teardown.setHover("Food");
    const pills = pillsOf(svg);
    expect(pills.map((p) => p.text).sort()).toEqual(["1.10", "1.60"]);
    expect(pills.map((p) => p.name).sort()).toEqual(["Food, Post-substitution", "Food, Pre-substitution"]);
    for (const p of pills) expect(Math.abs(p.y - ys.get("Food")!)).toBeLessThanOrEqual(12);
    m.teardown.clearHover();
    expect(coordShown(svg)).toBe(false);
    expect(m.host.querySelector(".figure-download-btn")).toBeNull();
    expect(m.host.querySelector(".figure-source")).toBeNull();
    // Inside the hysteresis band the fallback stays; at its edge the panes come back and take the
    // hover again.
    await resizeTo(m, t + HPANE_HYSTERESIS_PX - 1);
    expect(chartSvg(m.host)).not.toBeNull();
    expect(paneSvgs(m.host)).toHaveLength(0);
    await resizeTo(m, t + HPANE_HYSTERESIS_PX);
    const panes = paneSvgs(m.host);
    expect(panes).toHaveLength(2);
    m.teardown.setHover("Housing");
    expect(panes.map((p) => pillsOf(p).map((x) => x.text))).toEqual([["3.30"], ["3.80"]]);
    m.teardown();
    expect(panes.map(coordShown)).toEqual([false, false]);
  });

  it("onRender at mount reports the fallback chart once, with no facet", async () => {
    const rows = byFacetRows();
    const m = mount(BY_FACET, rows, { width: 300 });
    await flush();
    expect(m.renders).toHaveLength(1);
    expect(m.renders[0]!.phase).toBe("mount");
    expect(m.renders[0]!.svg).toBe(chartSvg(m.host));
    expect("facet" in m.renders[0]!).toBe(false);
  });
});

// --- Fix round 1 (F1–F7) --------------------------------------------------------------------------

/** Mount `spec` wide (`wide`), read what the panes show, then resize below the threshold. */
async function wideThenNarrow(
  spec: ChartSpec,
  rows: TidyRow[],
  extra: Partial<MountOptions> = {},
): Promise<{ m: Mounted; t: number; panes: { keys: string[]; labels: string[]; fills: Map<string, string> } }> {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  const t = panesRequiredWidth(spec, rows);
  const m = mount(spec, rows, { width: t + 100, ...extra });
  const svgs = paneSvgs(m.host);
  expect(svgs.length).toBeGreaterThan(1);
  const fills = new Map<string, string>();
  for (const svg of svgs) for (const b of bars(svg)) if (!fills.has(b.series)) fills.set(b.series, b.fill);
  const keys = [...m.host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.dataset.series ?? "");
  const panes = { keys, labels: [...labelYs(svgs[0]!).keys()], fills };
  await resizeTo(m, t - 1);
  expect(chartSvg(m.host)).not.toBeNull();
  return { m, t, panes };
}
const fillsOf = (svg: SVGSVGElement): Map<string, string> => {
  const out = new Map<string, string>();
  for (const b of bars(svg)) if (!out.has(b.series)) out.set(b.series, b.fill);
  return out;
};
/** Each value line's stroke, by facet: BY_FACET's two lines are drawn in annotation order
 *  (`tbl-annotation-vline-0` is presub's, `-1` postsub's). */
function lineStrokes(svg: SVGSVGElement): Map<string, string> {
  const out = new Map<string, string>();
  ["presub", "postsub"].forEach((facet, i) => {
    const g = svg.querySelector(`g.tbl-annotation-vline-${i}`);
    if (g) out.set(facet, (g.getAttribute("stroke") ?? "").toLowerCase());
  });
  return out;
}

describe("CONFIG-SPEC Horizontal panes: narrow cards, colour", () => {
  it("series_colors keyed by the facet value: the fallback's bars are the panes' colours", async () => {
    const { m, panes } = await wideThenNarrow(BY_FACET, byFacetRows());
    expect(fillsOf(chartSvg(m.host)!)).toEqual(panes.fills);
    expect([...panes.fills.values()]).toEqual([BLUE, AMBER]);
  });

  it("highlightSeries dims the same pane in both, and each line takes its bars' painted colour, pinned or not", async () => {
    const spec = { ...BY_FACET, highlightSeries: ["postsub"] } as ChartSpec;
    const { m, panes } = await wideThenNarrow(spec, byFacetRows());
    const svg = chartSvg(m.host)!;
    const fills = fillsOf(svg);
    expect(fills).toEqual(panes.fills);
    expect(fills.get("presub")).not.toBe(BLUE);
    const strokes = lineStrokes(svg);
    expect(strokes.get("presub")).toBe(fills.get("presub"));
    expect(strokes.get("postsub")).toBe(fills.get("postsub"));
    m.host.querySelector<HTMLElement>('.tbl-legend-item[data-series="presub"]')!.click();
    expect(lineStrokes(svg)).toEqual(strokes);
    expect(fillsOf(svg)).toEqual(fills);
  });

  for (const [name, extra] of [
    ["bar_color", { series_colors: undefined, bar_color: "red" }],
    ["category_colors", { series_colors: undefined, category_colors: { Food: "red", Energy: "red", Housing: "red", Apparel: "red" } }],
    ["a mono stack", { series_colors: undefined, chartType: "stacked", barStack: { mono: { base: "green" } } }],
  ] as const) {
    it(`${name}: the panes paint one colour, the fallback the series colours, and each line its bars'`, async () => {
      const spec = { ...BY_FACET, ...extra } as unknown as ChartSpec;
      const { m, panes } = await wideThenNarrow(spec, byFacetRows());
      const svg = chartSvg(m.host)!;
      const fills = fillsOf(svg);
      const series = tblColorScale(2).map((c) => c.toLowerCase());
      expect([...fills.values()]).toEqual(series);
      expect([...panes.fills.values()]).not.toEqual(series);
      const strokes = lineStrokes(svg);
      expect(strokes.get("presub")).toBe(fills.get("presub"));
      expect(strokes.get("postsub")).toBe(fills.get("postsub"));
    });
  }
});

describe("CONFIG-SPEC Horizontal panes: narrow cards, one pane left", () => {
  /** The one value line's stroke (a lone line draws as a dashed rule). */
  const lineStroke = (svg: SVGSVGElement): string | undefined =>
    svg.querySelector('g[aria-label="rule"][stroke-dasharray]')?.getAttribute("stroke")?.toLowerCase();
  const ONE = {
    ...BY_FACET, series_colors: undefined,
    small_multiples: { ...BY_FACET.small_multiples, pane_order: ["presub"] },
    annotations: { xAxis: [BY_FACET.annotations!.xAxis![0]!] },
  };
  it("bar_color: the bars are painted it, as the pane paints them, and the pane's line takes it", () => {
    const spec = { ...ONE, bar_color: "red" } as unknown as ChartSpec;
    const rows = byFacetRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    const m = mount(spec, rows, { width: panesRequiredWidth(spec, rows) - 1 });
    const svg = chartSvg(m.host)!;
    const red = resolveColor("red")!.toLowerCase();
    expect(new Set(bars(svg).map((b) => b.fill))).toEqual(new Set([red]));
    expect(lineStroke(svg)).toBe(red);
  });

  it("category_colors: the bars take their categories' colours and the line keeps its own colour", () => {
    const spec = { ...ONE, category_colors: { Food: "red", Energy: "teal" } } as unknown as ChartSpec;
    const rows = byFacetRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    const m = mount(spec, rows, { width: panesRequiredWidth(spec, rows) - 1 });
    const svg = chartSvg(m.host)!;
    expect(new Set(bars(svg).map((b) => b.fill))).toContain(resolveColor("teal")!.toLowerCase());
    expect(lineStroke(svg)).toBe(resolveColor("grey")!.toLowerCase());
  });
});

describe("CONFIG-SPEC Horizontal panes: narrow cards, order and legend", () => {
  it("the rows come in the panes' order, sections included, and the legend in the panes' order", async () => {
    // A's rows First/Second, B's Second/First; pane_order draws B first, so the panes read Second/First.
    const spec = {
      ...BY_FACET,
      annotations: undefined,
      series_colors: undefined,
      columns: { ...BY_FACET.columns, section: "sector" },
      small_multiples: { pane_titles: { A: "Pane A", B: "Pane B" }, pane_order: ["B", "A"] },
    } as ChartSpec;
    const row = (category: string, substitution: string, sector: string, value: string): Row => ({ category, substitution, sector, value });
    const rows = rowsOf([
      row("First", "A", "Goods", "1"), row("Second", "A", "Goods", "2"), row("Third", "A", "Services", "3"), row("Fourth", "A", "Services", "4"),
      row("Fourth", "B", "Services", "5"), row("Third", "B", "Services", "6"), row("Second", "B", "Goods", "7"), row("First", "B", "Goods", "8"),
    ]);
    expect(validateChart(spec, rows).errors).toEqual([]);
    const { m, panes } = await wideThenNarrow(spec, rows);
    expect(panes.labels).toEqual(["Fourth", "Third", "Second", "First"]);
    const svg = chartSvg(m.host)!;
    expect([...labelYs(svg).entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k)).toEqual(panes.labels);
    const keys = (): string[] => [...m.host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.dataset.series ?? "");
    expect(keys()).toEqual(panes.keys);
  });

  it("an existing series_labels entry names a pane in place of its title", async () => {
    const spec = { ...BY_FACET, series_labels: { presub: "Before" } } as ChartSpec;
    const { m } = await wideThenNarrow(spec, byFacetRows());
    expect(legendTexts(m.host)).toEqual(["Before", "Post-substitution"]);
  });
});

describe("CONFIG-SPEC Horizontal panes: narrow cards, lines", () => {
  it("a line keyed in the legend keeps its label, and a pin on it carries both ways", async () => {
    const spec = {
      ...BY_FACET,
      annotations: { xAxis: [{ x: "1.9", label: "Target", facet: "presub", legend: true }] },
    } as ChartSpec;
    const rows = byFacetRows();
    const key = '.tbl-legend-item[data-annotation="__annotation:Target"]';
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const t = panesRequiredWidth(spec, rows);
    const m = mount(spec, rows, { width: t + 100 });
    m.host.querySelector<HTMLElement>(key)!.click();
    expect(m.host.querySelector(key)!.classList.contains("is-pinned")).toBe(true);
    await resizeTo(m, t - 1);
    expect(chartSvg(m.host)).not.toBeNull();
    expect(m.host.querySelector(key)?.classList.contains("is-pinned")).toBe(true);
    expect(m.host.querySelector(key)!.textContent?.trim()).toBe("Target");
    await resizeTo(m, t + HPANE_HYSTERESIS_PX);
    expect(paneSvgs(m.host)).toHaveLength(2);
    expect(m.host.querySelector(key)?.classList.contains("is-pinned")).toBe(true);
  });

  it("legend-keyed lines of two panes sharing a label are prefixed with their pane titles, one legend row each", () => {
    const spec = {
      ...BY_FACET,
      annotations: { xAxis: [
        { x: "1.9", label: "Target", facet: "presub", legend: true },
        { x: "2.4", label: "Target", facet: "postsub", legend: true },
      ] },
    } as ChartSpec;
    const rows = byFacetRows();
    expect(validateChart(spec, rows).errors).toEqual([]);
    expect(fallbackSpec(spec, rows, "grouped").spec.annotations!.xAxis!.map((l) => l.label)).toEqual([
      "Pre-substitution: Target", "Post-substitution: Target",
    ]);
    const m = mount(spec, rows, { width: panesRequiredWidth(spec, rows) - 1 });
    expect(chartSvg(m.host)).not.toBeNull();
    const keys = [...m.host.querySelectorAll<HTMLElement>(".tbl-legend-item[data-annotation]")].map((b) => b.textContent?.trim());
    expect(keys).toEqual(["Pre-substitution: Target", "Post-substitution: Target"]);
  });

  it("a {value} in a pane title is drawn as written, before the line's own substituted label", () => {
    const spec = {
      ...BY_FACET,
      small_multiples: { pane_titles: { presub: "Pre {value}", postsub: "Post" } },
    } as ChartSpec;
    const m = mount(spec, byFacetRows(), { width: 300 });
    const shown = texts(chartSvg(m.host)!).map((s) => s.replaceAll("\u2060", ""));
    expect(shown).toContain("Pre {value}: Total 1.9%");
    expect(shown).toContain("Post: Total 2.4%");
  });

  const FILTERED = {
    ...BY_FACET,
    title: "Prices, {pane}",
    annotations: {
      xAxis: [
        { x: "1.9", label: "Only pre", facet: "presub" },
        { x: "2.4", label: "Only post", facet: "postsub" },
      ],
    },
    title_selectors: {
      pane: {
        column: "substitution",
        options: [{ id: "all", label: "both", all: true }, { id: "presub", label: "pre" }, { id: "postsub", label: "post" }],
      },
    },
  } as unknown as ChartSpec;
  const choose = (host: HTMLElement, id: string): void => {
    host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    host.querySelector<HTMLLIElement>(`li[data-id="${id}"]`)!.click();
  };

  it("a line whose pane a title selector leaves undrawn is not drawn, at mount and after a reselect", () => {
    const rows = byFacetRows();
    const m = mount(FILTERED, rows, { width: 200, selections: { pane: "presub" } });
    const lineTexts = (): string[] => texts(chartSvg(m.host)!).filter((s) => s.includes("Only"));
    expect(chartSvg(m.host)).not.toBeNull();
    expect(lineTexts()).toEqual(["Pre-substitution: Only pre"]);
    choose(m.host, "postsub");
    expect(lineTexts()).toEqual(["Post-substitution: Only post"]);
    choose(m.host, "all");
    expect(lineTexts().sort()).toEqual(["Post-substitution: Only post", "Pre-substitution: Only pre"]);
  });
});

describe("CONFIG-SPEC Horizontal panes: narrow cards, hover and handle", () => {
  it("a hover on the one chart reports no facet, and setHover ignores opts.facet", () => {
    const rows = byFacetRows();
    const hovers: Array<HoverCtx | null> = [];
    const m = mount(BY_FACET, rows, { width: 300, onHover: (c) => { hovers.push(c); } });
    const svg = chartSvg(m.host)!;
    mockRect1to1(svg);
    const ys = labelYs(svg);
    const vb = svg.viewBox.baseVal;
    const ml = Number(svg.dataset.marginLeft);
    svg.querySelector(".tbl-band-crosshair-hit")!.dispatchEvent(
      new PointerEvent("pointermove", { clientX: ml + (vb.width - ml) / 2, clientY: ys.get("Food")!, bubbles: true }),
    );
    const last = hovers.filter((c) => c != null).at(-1)!;
    expect((last as { category?: string }).category).toBe("Food");
    expect("facet" in last).toBe(false);
    m.teardown.setHover("Housing", { facet: "presub" });
    expect(pillsOf(svg).map((p) => p.text).sort()).toEqual(["3.30", "3.80"]);
  });
});

describe("CONFIG-SPEC Events: onRender mount after a synchronous swap from the one chart to the panes", () => {
  it("every svg on screen when the mount call fires gets one mount call", async () => {
    // Option "all" draws three panes, too many for the card; "core" draws two, which fit.
    const spec = {
      ...BY_FACET,
      annotations: undefined,
      series_colors: undefined,
      title: "Prices, {scope}",
      title_selectors: { scope: { column: "scope", options: [{ id: "all", label: "all", all: true }, { id: "core", label: "core" }] } },
    } as unknown as ChartSpec;
    const rows = rowsOf(
      (byFacetRows(["presub", "postsub", "longrun"]) as unknown as Row[]).map((r) => ({ ...r, scope: r.substitution === "longrun" ? "extra" : "core" })),
    );
    const three = panesRequiredWidth(spec, rows);
    const two = panesRequiredWidth(spec, rows.filter((r) => r.scope === "core"));
    expect(two).toBeLessThan(three - 1);
    const seen: Array<{ phase: string; facet?: string; svg: SVGSVGElement }> = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec, rows, width: three - 1, onRender: (c) => { seen.push({ phase: c.phase, facet: c.facet, svg: c.svg }); } });
    expect(chartSvg(host)).not.toBeNull();
    host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    host.querySelector<HTMLLIElement>('li[data-id="core"]')!.click();
    expect(paneSvgs(host)).toHaveLength(2);
    await flush();
    await flush();
    expect(seen.map((s) => `${s.phase}:${s.facet}`)).toEqual([
      "reselect:presub", "reselect:postsub", "mount:presub", "mount:postsub",
    ]);
    const mounts = seen.filter((s) => s.phase === "mount").map((s) => s.svg);
    expect(mounts).toEqual(paneSvgs(host));
  });
});
