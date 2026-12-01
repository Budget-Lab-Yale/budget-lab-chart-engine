// @vitest-environment jsdom
//
// `series_groups` in the live legend: hovering or pinning a group row lights every member and dims
// the rest; `onLegendSelect` reports member keys, never the row's synthetic `group:<index>` key; a
// click on a member's line pins its group row; the pin survives a redraw. Harness as in
// test/legend-pins-redraw.test.ts and test/click-to-pin-parity.test.ts.
import { describe, it, expect, afterEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/hover-classes";
import { TBL } from "../src/engine/theme";
import { mountHover, hoverPlotAt, cardHtml } from "./helpers/hover-harness";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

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

type Doc = Document & { elementsFromPoint?: (x: number, y: number) => Element[] };
const doc = document as Doc;
const originalEFP = doc.elementsFromPoint;

afterEach(() => {
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  FakeResizeObserver.instances = [];
  doc.elementsFromPoint = originalEFP;
  document.body.replaceChildren();
});

const YEARS = ["2020", "2021", "2022"];
const INDUSTRIES = Array.from({ length: 19 }, (_, i) => `ind${String(i + 1).padStart(2, "0")}`);
const rowsOf = (series: string[], extra: Record<string, string> = {}): TidyRow[] =>
  series.flatMap((s, si) => YEARS.map((time, i) => ({ time, series: s, value: String(si + i + 1), ...extra }))) as unknown as TidyRow[];

const JOLTS = {
  chartType: "line",
  title: "t",
  data: "inline",
  xAxisType: "numeric",
  columns: { x: "time", value: "value", series: "series" },
  series_colors: { Overall: "black" },
  series_groups: [{ label: "Industries", series: "rest" }],
} as unknown as ChartSpec;
const ROWS = rowsOf(["Overall", ...INDUSTRIES]);

const row = (c: HTMLElement, s: string): HTMLElement =>
  c.querySelector<HTMLElement>(`.tbl-legend-item[data-series="${s}"]`)!;
/** Series whose marks are NOT dimmed, across every svg in the container. */
const brightSeries = (c: HTMLElement): string[] =>
  [...new Set(
    [...c.querySelectorAll("svg [data-series]")]
      .filter((el) => !el.classList.contains("tbl-dimmed"))
      .map((el) => el.getAttribute("data-series")!),
  )].sort();
const dimmedSeries = (c: HTMLElement): string[] =>
  [...new Set([...c.querySelectorAll("svg .tbl-dimmed[data-series]")].map((el) => el.getAttribute("data-series")!))].sort();

function mount(spec: ChartSpec, rows: TidyRow[], seen: string[][] = []): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { spec, rows, width: 900, onLegendSelect: (c) => seen.push(c.active) });
  return host;
}

describe("series_groups: live legend", () => {
  it("group row pins all members: every member lit, Overall dimmed; onLegendSelect gets the 19 member keys", () => {
    const seen: string[][] = [];
    const host = mount(JOLTS, ROWS, seen);
    row(host, "group:0").click();
    expect(row(host, "group:0").getAttribute("aria-pressed")).toBe("true");
    expect(brightSeries(host)).toEqual(INDUSTRIES);
    expect(dimmedSeries(host)).toEqual(["Overall"]);
    const last = seen.at(-1)!;
    expect([...last].sort()).toEqual(INDUSTRIES);
    expect(last).not.toContain("group:0");
    // Unpinning clears everything.
    row(host, "group:0").click();
    expect(dimmedSeries(host)).toEqual([]);
    expect(seen.at(-1)).toEqual([]);
  });

  it("hovering the group row lights every member and reports member keys", () => {
    const seen: string[][] = [];
    const host = mount(JOLTS, ROWS, seen);
    row(host, "group:0").dispatchEvent(new Event("pointerenter"));
    expect(brightSeries(host)).toEqual(INDUSTRIES);
    expect([...seen.at(-1)!].sort()).toEqual(INDUSTRIES);
    row(host, "group:0").dispatchEvent(new Event("pointerleave"));
    expect(dimmedSeries(host)).toEqual([]);
  });

  it("pinning Overall alone dims every member; pinning both rows dims nothing", () => {
    const seen: string[][] = [];
    const host = mount(JOLTS, ROWS, seen);
    row(host, "Overall").click();
    expect(brightSeries(host)).toEqual(["Overall"]);
    expect(dimmedSeries(host)).toEqual(INDUSTRIES);
    expect(seen.at(-1)).toEqual(["Overall"]);
    row(host, "group:0").click();
    expect(dimmedSeries(host)).toEqual([]);
    expect([...seen.at(-1)!].sort()).toEqual(["Overall", ...INDUSTRIES].sort());
  });

  it("a click on a member's line pins its group row", () => {
    const seen: string[][] = [];
    const host = mount(JOLTS, ROWS, seen);
    const svg = host.querySelector<SVGSVGElement>(".figure-canvas svg")!;
    const hits = [...svg.querySelectorAll('[data-series="ind07"]')];
    expect(hits.length).toBeGreaterThan(0);
    const overlay = svg.querySelector(CROSSHAIR_HIT_SELECTOR)!;
    doc.elementsFromPoint = () => [overlay, ...hits, svg];
    overlay.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
    expect(row(host, "group:0").getAttribute("aria-pressed")).toBe("true");
    expect(brightSeries(host)).toEqual(INDUSTRIES);
    expect([...seen.at(-1)!].sort()).toEqual(INDUSTRIES);
  });

  it("a group pin survives a width-driven redraw", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const seen: string[][] = [];
    const host = mount(JOLTS, ROWS, seen);
    row(host, "group:0").click();
    const before = seen.length;
    await resizeTo(host, 700);
    expect(row(host, "group:0").getAttribute("aria-pressed")).toBe("true");
    expect(brightSeries(host)).toEqual(INDUSTRIES);
    expect(seen.length).toBe(before);
  });

  it("the hover card keeps one row per member, under its series_labels name, keyed in the group colour", () => {
    const spec = { ...JOLTS, series_labels: { ind01: "Mining" } } as unknown as ChartSpec;
    const { svgs } = mountHover(spec, ROWS);
    hoverPlotAt(svgs[0]!, 0.95);
    const rows = [...new DOMParser().parseFromString(cardHtml(), "text/html").querySelectorAll(".tbl-tooltip-row")];
    expect(rows.length).toBe(20);
    const mining = rows.find((r) => r.textContent!.includes("Mining"))!;
    expect(mining.querySelector("svg line")!.getAttribute("style")!.toLowerCase()).toContain(`stroke:${TBL.color.annotationDim.toLowerCase()}`);
    expect(rows.some((r) => r.textContent!.includes("Industries"))).toBe(false);
    expect(rows.filter((r) => r.textContent!.includes("ind19")).length).toBe(1);
  });

  it("small multiples: the figure legend's group row dims and lights across every pane", () => {
    const rows = (["P", "Q"] as const).flatMap((pane) => rowsOf(["Overall", "a", "b", "c"], { pane }));
    const spec = {
      ...JOLTS,
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2 },
      series_groups: [{ label: "Sectors", series: ["a", "b", "c"] }],
      series_colors: {},
    } as unknown as ChartSpec;
    const seen: string[][] = [];
    const host = mount(spec, rows, seen);
    expect(host.querySelectorAll(".figure-pane svg").length).toBe(2);
    row(host, "group:0").click();
    expect(brightSeries(host)).toEqual(["a", "b", "c"]);
    expect(dimmedSeries(host)).toEqual(["Overall"]);
    for (const svg of host.querySelectorAll(".figure-pane svg")) {
      expect(svg.querySelectorAll('.tbl-dimmed[data-series="Overall"]').length).toBeGreaterThan(0);
    }
    expect([...seen.at(-1)!].sort()).toEqual(["a", "b", "c"]);
  });
});
