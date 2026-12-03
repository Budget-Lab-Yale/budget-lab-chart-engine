// @vitest-environment jsdom
//
// MountOptions.cardHeight (live only): the engine sizes the plot so the whole card (header, legend,
// chart, footer) comes to the target height. jsdom has no layout, so the card's height is mocked as
// `chrome + the chart svg's height` (a figure: chrome + its grid rows of pane svgs), and a test
// changes `chrome` with the card's width to stand for a title that wraps only when narrow.
import { describe, it, expect, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});

import { mountChart, CARD_HEIGHT_MIN_PLOT, type MountOptions } from "../src/engine/render-live";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const heightOf = (svg: Element): number => Number(svg.getAttribute("height"));
const plotOf = (svg: SVGSVGElement): number =>
  heightOf(svg) - Number(svg.dataset.marginTop) - Number(svg.dataset.marginBottom);

const LINE = {
  chartType: "line", title: "Effective tariff rate", xAxisType: "numeric", data: "d.csv",
  columns: { x: "x", value: "y" }, source: "The Budget Lab", note: "A note.",
} as unknown as ChartSpec;
const LINE_ROWS = [0, 10, 20, 30].map((x, i) => ({ x: String(x), y: String(i + 1) })) as unknown as TidyRow[];

const FIGURE = {
  ...LINE, columns: { x: "x", value: "y", facet: "f" }, small_multiples: { mode: "shared", columns: 2 },
} as unknown as ChartSpec;
const FIGURE_ROWS = ["P", "Q", "R"].flatMap((f) =>
  [0, 10, 20, 30].map((x, i) => ({ x: String(x), y: String(i + 1), f })),
) as unknown as TidyRow[];

const TIMELINE = {
  chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv", columns: { x: "date", label: "title" },
} as unknown as ChartSpec;
const TIMELINE_ROWS = [
  { date: "2026", title: "Policy begins" }, { date: "2030", title: "First cohort born" },
  { date: "2055", title: "Projection ends" },
] as unknown as TidyRow[];
const TREEMAP = {
  chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv", columns: { x: "category", value: "amount" },
} as unknown as ChartSpec;
const TREEMAP_ROWS = [
  { category: "A", amount: "50" }, { category: "B", amount: "30" }, { category: "C", amount: "20" },
] as unknown as TidyRow[];

// --- mocked layout -----------------------------------------------------------------------------
/** The card's height less its chart's, by card width: 180, or 210 below 500px (the title wraps). */
let chromeAt = (w: number): number => (w < 500 ? 210 : 180);
/** False: the card has no layout yet (a detached or hidden card measures 0). */
let laidOut = true;
const rect = (h: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: h, width: 0, height: h, toJSON: () => ({}) }) as DOMRect;
const cardWidth = (card: HTMLElement): number => card.clientWidth || 720;
function mockLayout(): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (!laidOut) return rect(0);
    if (this instanceof SVGSVGElement && this.closest(".figure-canvas, .figure-pane")) return rect(heightOf(this));
    if (this instanceof HTMLElement && this.classList.contains("figure-card")) {
      const chrome = chromeAt(cardWidth(this));
      const chart = this.querySelector(".figure-canvas > svg");
      if (chart) return rect(chrome + heightOf(chart));
      const panes = [...this.querySelectorAll(".figure-pane > svg")];
      const cols = Number(this.querySelector<HTMLElement>(".figure-grid")!.style.getPropertyValue("--figure-cols"));
      return rect(chrome + Math.ceil(panes.length / cols) * heightOf(panes[0]!));
    }
    return rect(0);
  });
}

/** Minimal ResizeObserver stub — jsdom has none. Same pattern as test/right-legend-resize.test.ts. */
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(exportChartPng).mockClear();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  FakeResizeObserver.instances = [];
  chromeAt = (w) => (w < 500 ? 210 : 180);
  laidOut = true;
  document.body.innerHTML = "";
});

function mount(spec: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  mountChart(host, { spec, rows, width: 720, ...extra });
  return host;
}
const chartSvg = (host: HTMLElement): SVGSVGElement => host.querySelector<SVGSVGElement>(".figure-canvas > svg")!;
const paneSvgs = (host: HTMLElement): SVGSVGElement[] =>
  [...host.querySelectorAll<SVGSVGElement>(".figure-pane > svg")];
const cardOf = (host: HTMLElement): HTMLElement => host.querySelector<HTMLElement>(".figure-card")!;

describe("CONFIG-SPEC Customisation: cardHeight sizes the plot so the card comes to the target", () => {
  it("basic fit: chrome 180 and cardHeight 600 draw a 420px chart", () => {
    mockLayout();
    const host = mount(LINE, LINE_ROWS, { cardHeight: 600 });
    expect(heightOf(chartSvg(host))).toBe(420);
    expect(cardOf(host).getBoundingClientRect().height).toBe(600);
  });

  it("absent, nothing changes: the chart keeps the engine's 400px", () => {
    mockLayout();
    const plain = mount(LINE, LINE_ROWS);
    expect(heightOf(chartSvg(plain))).toBe(400);
  });

  it("a title that wraps at a narrower width takes its space from the plot, and gives it back wider", async () => {
    mockLayout();
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const host = mount(LINE, LINE_ROWS, { cardHeight: 600 });
    expect(heightOf(chartSvg(host))).toBe(420);
    await resizeTo(host, 420);
    expect(heightOf(chartSvg(host))).toBe(390);
    expect(cardOf(host).getBoundingClientRect().height).toBe(600);
    await resizeTo(host, 800);
    expect(heightOf(chartSvg(host))).toBe(420);
    expect(cardOf(host).getBoundingClientRect().height).toBe(600);
  });

  it("cardHeight refit converges within 2 draws per width change", async () => {
    mockLayout();
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    let draws = 0;
    const phases: string[] = [];
    let reported: SVGSVGElement | null = null;
    const host = mount(LINE, LINE_ROWS, {
      cardHeight: 600,
      hooks: { afterRender: () => { draws++; } },
      onRender: ({ phase, svg }) => { phases.push(phase); reported = svg; },
    });
    await Promise.resolve();
    // The mount: a draw at the engine's height, then one at the fitted height. One onRender, handed
    // the svg that stays.
    expect(draws).toBeLessThanOrEqual(2);
    expect(phases).toEqual(["mount"]);
    expect(reported).toBe(chartSvg(host));
    for (const [w, h] of [[420, 390], [800, 420], [450, 390], [460, 390], [700, 420]] as const) {
      draws = 0;
      phases.length = 0;
      await resizeTo(host, w);
      expect(draws, `width ${w}`).toBeLessThanOrEqual(2);
      expect(phases, `width ${w}`).toEqual(["resize"]);
      expect(reported, `width ${w}`).toBe(chartSvg(host));
      expect(heightOf(chartSvg(host)), `width ${w}`).toBe(h);
      // The height change itself fires the observer again (a real ResizeObserver reports height
      // too): the width is unchanged, so nothing is drawn. No feedback loop.
      draws = 0;
      phases.length = 0;
      await resizeTo(host, w);
      expect(draws, `width ${w}, again`).toBe(0);
      expect(phases, `width ${w}, again`).toEqual([]);
    }
    // A width change that leaves the chrome as it was is drawn once, at the height already fitted.
    draws = 0;
    await resizeTo(host, 760);
    expect(draws).toBe(1);
  });

  it(`floor: a target that would leave the plot under ${CARD_HEIGHT_MIN_PLOT}px keeps the plot at it, and the card exceeds the target`, () => {
    expect(CARD_HEIGHT_MIN_PLOT).toBe(120);
    mockLayout();
    const host = mount(LINE, LINE_ROWS, { cardHeight: 250 });
    const svg = chartSvg(host);
    expect(plotOf(svg)).toBe(CARD_HEIGHT_MIN_PLOT);
    expect(cardOf(host).getBoundingClientRect().height).toBeGreaterThan(250);
  });

  it("a card with no layout at mount is fitted on the first resize that finds one", async () => {
    laidOut = false;
    mockLayout();
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const host = mount(LINE, LINE_ROWS, { cardHeight: 600 });
    expect(heightOf(chartSvg(host))).toBe(400);
    laidOut = true;
    await resizeTo(host, 720);
    expect(heightOf(chartSvg(host))).toBe(420);

    laidOut = false;
    chromeAt = () => 100;
    const figure = mount(FIGURE, FIGURE_ROWS, { cardHeight: 700 });
    expect(paneSvgs(figure).map(heightOf)).toEqual([240, 240, 240]);
    laidOut = true;
    await resizeTo(figure, 720);
    expect(paneSvgs(figure).map(heightOf)).toEqual([300, 300, 300]);
  });

  it("a reselect that wraps the title is fitted too, with one onRender", () => {
    mockLayout();
    const spec = {
      ...LINE,
      title: "Effective tariff rate by {dimension}",
      title_selectors: {
        dimension: { options: [{ id: "a", label: "Sector" }, { id: "b", label: "Country of origin" }], default: "a" },
      },
    } as unknown as ChartSpec;
    // The longer option wraps the title.
    chromeAt = () => (document.querySelector("button.inline-select")?.textContent?.includes("Country") ? 210 : 180);
    const phases: string[] = [];
    let reported: SVGSVGElement | null = null;
    const host = mount(spec, LINE_ROWS, {
      cardHeight: 600,
      onRender: ({ phase, svg }) => { phases.push(phase); reported = svg; },
    });
    expect(heightOf(chartSvg(host))).toBe(420);
    host.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    host.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="b"]')!.click();
    expect(heightOf(chartSvg(host))).toBe(390);
    expect(phases).toEqual(["reselect"]);
    expect(reported).toBe(chartSvg(host));
  });
});

describe("CONFIG-SPEC Customisation: cardHeight precedence", () => {
  it("height and cardHeight together throw at mount", () => {
    const host = document.createElement("div");
    expect(() => mountChart(host, { spec: LINE, rows: LINE_ROWS, height: 400, cardHeight: 600 })).toThrow(/height and cardHeight/);
    expect(() => mountChart(host, { spec: FIGURE, rows: FIGURE_ROWS, height: 400, cardHeight: 600 })).toThrow(/height and cardHeight/);
    expect(host.children).toHaveLength(0);
  });

  it("cardHeight wins over min_plot_height", () => {
    mockLayout();
    const spec = { ...LINE, min_plot_height: 500 } as ChartSpec;
    const floored = chartSvg(mount(spec, LINE_ROWS));
    expect(plotOf(floored)).toBe(500);
    const host = mount(spec, LINE_ROWS, { cardHeight: 600 });
    expect(heightOf(chartSvg(host))).toBe(420);
    expect(plotOf(chartSvg(host))).toBeLessThan(500);
  });
});

describe("CONFIG-SPEC Customisation: cardHeight scope", () => {
  it("the PNG export is unaffected: the Image button hands it the same arguments, and they export the same bytes", async () => {
    mockLayout();
    const click = async (host: HTMLElement): Promise<unknown[]> => {
      host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
      await Promise.resolve();
      const calls = vi.mocked(exportChartPng).mock.calls;
      return calls[calls.length - 1]!;
    };
    const plain = await click(mount(LINE, LINE_ROWS));
    const fitted = mount(LINE, LINE_ROWS, { cardHeight: 600 });
    expect(heightOf(chartSvg(fitted))).toBe(420);
    const fittedArgs = await click(fitted);
    expect(fittedArgs).toEqual(plain);
    const [spec, rows, opts] = fittedArgs as Parameters<typeof exportChartPng>;
    expect(sha(buildExportSvg(spec, rows, opts).outerHTML)).toBe(sha(buildExportSvg(LINE, LINE_ROWS).outerHTML));
  });

  it("a small-multiples figure: every pane takes one height, chosen so the whole card comes to the target", async () => {
    mockLayout();
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    chromeAt = (w) => (w < 500 ? 130 : 100);
    const plain = mount(FIGURE, FIGURE_ROWS);
    expect(paneSvgs(plain).map(heightOf)).toEqual([240, 240, 240]);
    // Three panes in two columns: two rows of panes. (700 - 100) / 2 = 300.
    const host = mount(FIGURE, FIGURE_ROWS, { cardHeight: 700 });
    expect(paneSvgs(host).map(heightOf)).toEqual([300, 300, 300]);
    expect(cardOf(host).getBoundingClientRect().height).toBe(700);
    await resizeTo(host, 520);
    expect(paneSvgs(host).map(heightOf)).toEqual([300, 300, 300]);
    // One column below 2 * 240 + 16: three rows; (700 - 130) / 3 = 190.
    await resizeTo(host, 400);
    expect(paneSvgs(host).map(heightOf)).toEqual([190, 190, 190]);
    expect(cardOf(host).getBoundingClientRect().height).toBe(700);
  });

  it("a small-multiples figure keeps each pane's plot at the floor, and wins over min_plot_height", () => {
    mockLayout();
    const host = mount(FIGURE, FIGURE_ROWS, { cardHeight: 300 });
    for (const svg of paneSvgs(host)) expect(plotOf(svg)).toBe(CARD_HEIGHT_MIN_PLOT);
    document.body.innerHTML = "";
    // Chrome 180 at 720px: (700 - 180) / 2 = 260, a plot well under the 400 the spec asks for.
    const spec = { ...FIGURE, min_plot_height: 400 } as ChartSpec;
    expect(paneSvgs(mount(spec, FIGURE_ROWS)).every((svg) => plotOf(svg) === 400)).toBe(true);
    document.body.innerHTML = "";
    const fitted = mount(spec, FIGURE_ROWS, { cardHeight: 700 });
    expect(paneSvgs(fitted).map(heightOf)).toEqual([260, 260, 260]);
    expect(cardOf(fitted).getBoundingClientRect().height).toBe(700);
  });

  it("timeline and treemap ignore it: drawn once, exactly as without it", () => {
    mockLayout();
    for (const [spec, rows] of [[TIMELINE, TIMELINE_ROWS], [TREEMAP, TREEMAP_ROWS]] as const) {
      const plain = mount(spec, rows).innerHTML;
      let draws = 0;
      const host = mount(spec, rows, { cardHeight: 300, hooks: { afterRender: () => { draws++; } } });
      expect(host.innerHTML, spec.chartType).toBe(plain);
      expect(draws, spec.chartType).toBe(1);
    }
  });
});
