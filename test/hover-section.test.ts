// @vitest-environment jsdom
//
// The onHover payload names the hovered row's section (Ruling 77). Two rows can share a category
// across sections, so `category` alone cannot say which one the pointer is on. `section` follows
// `category`'s convention: the raw data value (not its `section_labels` name), and absent on a chart
// without sections.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import type { BandHoverCtx } from "../src/engine/crosshair";
import { mockRect1to1 } from "./helpers/hover-harness";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { translateOf } from "./helpers/geometry";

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

const INCOME = "Ranked by income";
const WEALTH = "Ranked by net worth";
const RAW: Array<[string, string, number, number]> = [
  [INCOME, "Top 1%", 25.8, 17.3],
  [INCOME, "Top 0.1%", 28.7, 21.1],
  [WEALTH, "Top 1%", 27.3, 13.2],
  [WEALTH, "Billionaires", 30.6, 8.0],
];
const rowsOf = (sign = 1): TidyRow[] =>
  RAW.flatMap(([ranking, group, a, b]) => [
    { ranking, group, measure: "Cash", rate: String(a) },
    { ranking, group, measure: "Accrual", rate: String(sign * b) },
  ]) as TidyRow[];

const base = {
  orientation: "horizontal",
  title: "t",
  xAxisType: "categorical",
  columns: { x: "group", series: "measure", value: "rate", section: "ranking" },
  series_order: ["Cash", "Accrual"],
  data: "d.csv",
};
const BAR = { ...base, chartType: "bar" } as ChartSpec;
const STACKED = { ...base, chartType: "stacked" } as ChartSpec;

function translateY(el: Element): number {
  return translateOf(el)[1];
}
/** Row centres, top to bottom: the mean of each row's rect centres. */
function rowCentres(svg: SVGSVGElement): number[] {
  const byFacet = new Map<Element, number[]>();
  for (const r of Array.from(svg.querySelectorAll('g[aria-label="bar"] rect'))) {
    const c = translateY(r.parentElement!) + Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2;
    const g = r.parentElement!;
    byFacet.set(g, [...(byFacet.get(g) ?? []), c]);
  }
  return [...byFacet.values()].map((cs) => (Math.min(...cs) + Math.max(...cs)) / 2).sort((a, b) => a - b);
}

function mount(spec: ChartSpec, rows: TidyRow[]) {
  const seen: Array<BandHoverCtx | null> = [];
  const events: unknown[] = [];
  const c = document.createElement("div");
  document.body.appendChild(c);
  c.addEventListener("tbl-hover", (e) => events.push((e as CustomEvent).detail));
  mountChart(c, { spec, rows, width: 720, onHover: (x) => seen.push(x as BandHoverCtx | null) });
  const svgs = Array.from(c.querySelectorAll<SVGSVGElement>(".figure-canvas svg"));
  expect(svgs).toHaveLength(1);
  svgs.forEach(mockRect1to1);
  const hover = (svg: SVGSVGElement, y: number) =>
    svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(new PointerEvent("pointermove", { clientX: 400, clientY: y, bubbles: true }));
  const last = () => seen.filter((x): x is BandHoverCtx => x != null).at(-1)!;
  return { svgs, hover, last, events };
}

describe("onHover reports the hovered row's section", () => {
  for (const [name, spec, sign] of [
    ["grouped bar", BAR, 1],
    ["stacked (pills)", STACKED, 1],
    ["stacked (net dot, card)", STACKED, -1],
  ] as Array<[string, ChartSpec, number]>) {
    it(`${name}: the two 'Top 1%' rows report their own sections`, () => {
      const { svgs, hover, last, events } = mount(spec, rowsOf(sign));
      const ys = rowCentres(svgs[0]!);
      expect(ys).toHaveLength(4);
      hover(svgs[0]!, ys[0]!);
      expect(last()).toMatchObject({ category: "Top 1%", section: INCOME });
      hover(svgs[0]!, ys[2]!);
      expect(last()).toMatchObject({ category: "Top 1%", section: WEALTH, values: { Cash: 27.3, Accrual: sign * 13.2 } });
      // The bubbling event carries the same object.
      expect(events.at(-1)).toEqual(last());
    });
  }

  it("a sectioned chart without a repeated label reports the section too", () => {
    const rows = rowsOf().filter((r) => !(r.ranking === WEALTH && r.group === "Top 1%"));
    const { svgs, hover, last } = mount(BAR, rows);
    const ys = rowCentres(svgs[0]!);
    hover(svgs[0]!, ys[2]!);
    expect(last()).toMatchObject({ category: "Billionaires", section: WEALTH });
  });

  it("section and category are the raw values, not their section_labels / x_labels names", () => {
    const spec = { ...BAR, section_labels: { [WEALTH]: "By net worth" }, x_labels: { "Top 1%": "Top 1 percent" } } as ChartSpec;
    const { svgs, hover, last } = mount(spec, rowsOf());
    hover(svgs[0]!, rowCentres(svgs[0]!)[2]!);
    expect(last().section).toBe(WEALTH);
    expect(last().category).toBe("Top 1%");
  });

  it("section_order putting the second section first: onHover reports the section of the row under the pointer", () => {
    const spec = { ...BAR, section_order: [WEALTH, INCOME] } as ChartSpec;
    const { svgs, hover, last } = mount(spec, rowsOf());
    const ys = rowCentres(svgs[0]!);
    expect(ys).toHaveLength(4);
    hover(svgs[0]!, ys[0]!);
    expect(last()).toMatchObject({ category: "Top 1%", section: WEALTH });
    expect("facet" in last()).toBe(false);
  });

  it("a chart without sections has no section field", () => {
    const spec = { ...BAR, columns: { x: "group", series: "measure", value: "rate" } } as ChartSpec;
    const rows = rowsOf().filter((r) => r.ranking === INCOME);
    const { svgs, hover, last } = mount(spec, rows);
    hover(svgs[0]!, rowCentres(svgs[0]!)[0]!);
    expect(last().category).toBe("Top 1%");
    expect("section" in last()).toBe(false);
  });
});

// A blank `columns.section` cell is a row with no section: `tooltip_section: true` puts no prefix on
// its card header, even when `section_labels` names "". (c13ae3f gated the prefix on `!= null` and
// read " · A" / "X · A" here; the default header must be what it always was.)
describe("CONFIG-SPEC tooltip_section: a blank section cell adds no header prefix", () => {
  const blankRows = (sign = 1): TidyRow[] => [
    { ranking: "", group: "A", measure: "Cash", rate: "3" },
    { ranking: "", group: "A", measure: "Accrual", rate: String(sign * 4) },
    { ranking: INCOME, group: "B", measure: "Cash", rate: "7" },
    { ranking: INCOME, group: "B", measure: "Accrual", rate: String(sign * 9) },
  ] as TidyRow[];
  const cardHead = (): string => document.body.querySelector(".tbl-tooltip .tbl-tooltip-head")?.textContent ?? "";
  const tipShown = (): boolean => document.body.querySelector<HTMLElement>(".tbl-tooltip")?.style.opacity === "1";
  const DUMBBELL = { ...base, chartType: "dumbbell", columns: { category: "group", series: "measure", value: "rate", section: "ranking" } };

  /** Mount with no hooks and no onHover, hover the row at `y` on the hit rect, return the header. */
  function headerAt(spec: ChartSpec, rows: TidyRow[], pick: (svg: SVGSVGElement) => number): string {
    const c = document.createElement("div");
    document.body.appendChild(c);
    mountChart(c, { spec, rows, width: 720 });
    const svg = c.querySelector<SVGSVGElement>(".figure-canvas svg")!;
    mockRect1to1(svg);
    svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 400, clientY: pick(svg), bubbles: true }),
    );
    expect(tipShown()).toBe(true);
    return cardHead();
  }
  const dotRowY = (svg: SVGSVGElement): number => {
    const ys = Array.from(svg.querySelectorAll('g[aria-label="dot"] circle'))
      .map((d) => translateOf(d.parentElement!)[1] + Number(d.getAttribute("cy")));
    return Math.min(...ys);
  };
  const firstRowY = (svg: SVGSVGElement): number => rowCentres(svg)[0]!;

  for (const labels of [undefined, { "": "X" }]) {
    const tag = labels ? ' with section_labels {"": "X"}' : "";
    it(`horizontal dumbbell${tag}: header "A"`, () => {
      const spec = { ...DUMBBELL, tooltip_section: true, ...(labels ? { section_labels: labels } : {}) } as ChartSpec;
      expect(headerAt(spec, blankRows(), dotRowY)).toBe("A");
    });
    it(`stacked (net dot, card)${tag}: header "A"`, () => {
      const spec = { ...STACKED, tooltip_section: true, ...(labels ? { section_labels: labels } : {}) } as ChartSpec;
      expect(headerAt(spec, blankRows(-1), firstRowY)).toBe("A");
    });
  }

  it("control: a non-blank section still prefixes the header", () => {
    const spec = { ...STACKED, tooltip_section: true } as ChartSpec;
    const ys = (svg: SVGSVGElement) => rowCentres(svg)[1]!;
    expect(headerAt(spec, blankRows(-1), ys)).toBe(`${INCOME} · B`);
  });
});
