// @vitest-environment jsdom
//
// Horizontal panes (1.22.0) in the live mount: mountChart draws them in one row (no column reflow),
// titles each pane at its plot's left edge, and hovers them as one figure. A hover on a row strips that
// row in every pane, bolds its label, and puts each pane's value pill on that row, whatever order a
// pane's own data arrives in.
//
// The oracle is ABSOLUTE geometry, as in test/horizontal-panes-render.test.ts: a row is located by the
// leftmost pane's label (its own translate), a pill by its rect's centre, a strip by its extent, and a
// pill is named by the value it prints, never by a key. Nothing compares a local y with a label's.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { mountChart, type MountOptions } from "../src/engine/render-live";
import { HPANE_GAP, HPANE_TITLE_FONT_PX, panesRequiredWidth } from "../src/engine/horizontal-panes";
import { CHART_CSS } from "../src/embed/styles";
import { TOKENS_CSS } from "../src/theme/tokens";
import { TBL } from "../src/engine/theme";
import { validateChart } from "../src/spec/validate";
import { mockRect1to1 } from "./helpers/hover-harness";
import { translateOf } from "./helpers/geometry";
import type { ChartSpec } from "../src/spec/types";
import type { HoverCtx } from "../src/spec/hooks";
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

type Row = Record<string, string>;
const rowsOf = (rows: Row[]): TidyRow[] => rows as unknown as TidyRow[];

const CATS = ["Food", "Energy", "Housing", "Apparel"];

/** State of Tariffs' consumer-prices shape: panes = substitution, each pane coloured by it. */
const BY_FACET: ChartSpec = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "substitution", series: "substitution", value: "value" },
  series_colors: { presub: "blue", postsub: "amber" },
  small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
} as ChartSpec;
const BY_FACET_VALUES: Record<string, number[]> = { presub: [1.1, 2.2, 3.3, 4.4], postsub: [1.6, 2.7, 3.8, 4.9] };
/** Pane 2's rows listed in reverse; `blank` empties one of pane 2's cells. */
function byFacetRows({ blank }: { blank?: string } = {}): TidyRow[] {
  const pane = (substitution: string): Row[] =>
    CATS.map((category, i) => ({
      category,
      substitution,
      value: substitution === "postsub" && category === blank ? "" : String(BY_FACET_VALUES[substitution]![i]),
    }));
  return rowsOf([...pane("presub"), ...pane("postsub").reverse()]);
}

/** Facet != series: grouped bars Low/High in each pane, pane 2 reversed. */
const GROUPED: ChartSpec = {
  ...BY_FACET,
  columns: { x: "category", facet: "substitution", series: "scenario", value: "value" },
  series_colors: undefined,
} as ChartSpec;
function groupedRows(): TidyRow[] {
  const pane = (substitution: string, base: number): Row[] =>
    CATS.flatMap((category, ci) =>
      ["Low", "High"].map((scenario, si) => ({ category, substitution, scenario, value: String(base + ci + si * 0.25) })),
    );
  return rowsOf([...pane("presub", 1), ...pane("postsub", 1.5).reverse()]);
}

/** A stack with a negative segment hovers with its card (tooltip mode); pane 2 reversed. */
const STACK_NEG: ChartSpec = {
  ...GROUPED,
  chartType: "stacked",
  columns: { x: "category", facet: "substitution", series: "part", value: "value" },
  series_order: ["Up", "Down"],
} as ChartSpec;
/** `blank` empties both of pane 2's cells in that row. */
function stackNegRows({ blank }: { blank?: string } = {}): TidyRow[] {
  const pane = (substitution: string, base: number): Row[] =>
    CATS.flatMap((category, ci) => {
      const v = (s: string): string => (substitution === "postsub" && category === blank ? "" : s);
      return [
        { category, substitution, part: "Up", value: v(String(base + ci)) },
        { category, substitution, part: "Down", value: v(String(-(ci + 1) * 0.5)) },
      ];
    });
  return rowsOf([...pane("presub", 2), ...pane("postsub", 3).reverse()]);
}

interface Mounted {
  host: HTMLElement;
  svgs: SVGSVGElement[];
  hovers: Array<HoverCtx | null>;
  teardown: ReturnType<typeof mountChart>;
}

function mount(spec: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}): Mounted {
  expect(validateChart(spec, rows).errors).toEqual([]);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const hovers: Array<HoverCtx | null> = [];
  const teardown = mountChart(host, { spec, rows, width: 838, onHover: (c) => { hovers.push(c); }, ...extra });
  const svgs = [...host.querySelectorAll<SVGSVGElement>(".figure-pane svg")];
  svgs.forEach(mockRect1to1);
  return { host, svgs, hovers, teardown };
}

/** The leftmost pane's row labels: text → absolute y (a label sits at its row's centre by its own
 *  translate). */
function labelYs(svg: SVGSVGElement): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of svg.querySelectorAll("g.tbl-cat-label text")) out.set(t.textContent ?? "", translateOf(t)[1]);
  return out;
}

/** Point the mouse at absolute y in `svg`, mid-plot. */
function hoverAtY(svg: SVGSVGElement, y: number): void {
  const vb = svg.viewBox.baseVal;
  const ml = Number(svg.dataset.marginLeft);
  svg.querySelector(".tbl-band-crosshair-hit")!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: ml + (vb.width - ml) / 2, clientY: y, bubbles: true }),
  );
}

const coordShown = (svg: SVGSVGElement): boolean => svg.querySelector("g.tbl-coord")?.getAttribute("opacity") === "1";

/** The coordinated strip's absolute [top, bottom] in a pane, or null when none is drawn. */
function stripOf(svg: SVGSVGElement): [number, number] | null {
  if (!coordShown(svg)) return null;
  const r = svg.querySelector("g.tbl-coord .tbl-coord-region");
  if (!r) return null;
  const top = translateOf(r)[1] + Number(r.getAttribute("y"));
  return [top, top + Number(r.getAttribute("height"))];
}

/** Each value pill a pane draws: its printed value, the name before it (a horizontal bar's pill
 *  reads "<row>: <value>", a grouped one's "<row>, <series>: <value>"), and its rect's absolute
 *  centre y. */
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

const lastHover = (m: Mounted): HoverCtx | null | undefined => m.hovers.filter((c) => c != null).at(-1);

describe("CONFIG-SPEC Horizontal panes: the live mount draws them", () => {
  it("mountChart draws one pane svg per facet value, side by side in one row", () => {
    const m = mount(BY_FACET, byFacetRows());
    expect(m.svgs).toHaveLength(2);
    const grid = m.host.querySelector<HTMLElement>(".figure-grid")!;
    expect(grid.style.getPropertyValue("--figure-cols")).toBe("2");
    expect(grid.style.gridTemplateColumns.split(" ")).toHaveLength(2);
  });

  it("no column reflow: three panes stay in one row at 1000px and at the narrowest width that draws them", () => {
    const spec = { ...STACK_NEG, series_order: undefined, small_multiples: undefined } as ChartSpec;
    const rows = rowsOf(
      ["a", "b", "c"].flatMap((substitution, pi) =>
        CATS.map((category, ci) => ({ category, substitution, part: "x", value: String(1 + ci + pi) })),
      ),
    );
    const narrowest = panesRequiredWidth(spec, rows);
    expect(narrowest).toBeLessThan(1000);
    for (const width of [1000, narrowest]) {
      document.body.innerHTML = "";
      const m = mount(spec, rows, { width });
      const grid = m.host.querySelector<HTMLElement>(".figure-grid")!;
      expect(m.svgs, `width ${width}`).toHaveLength(3);
      expect(grid.style.getPropertyValue("--figure-cols"), `width ${width}`).toBe("3");
      const cols = grid.style.gridTemplateColumns.split(" ").map((w) => parseFloat(w));
      expect(cols, `width ${width}`).toHaveLength(3);
      // The cells and the 20px gaps tile the width.
      expect(cols.reduce((s, w) => s + w, 0) + 2 * HPANE_GAP).toBeCloseTo(width, 6);
      expect(grid.classList.contains("figure-grid--hpanes")).toBe(true);
      // No pane_titles: each pane is titled by its facet value.
      expect([...m.host.querySelectorAll(".figure-pane-title")].map((e) => e.textContent)).toEqual(["a", "b", "c"]);
    }
  });

  it("the grid's column gap in CHART_CSS is HPANE_GAP, the gap the pane widths leave", () => {
    const rule = /\.figure-grid--hpanes\s*\{([^}]*)\}/.exec(CHART_CSS)?.[1] ?? "";
    expect(rule).toMatch(new RegExp(`column-gap:\\s*${HPANE_GAP}px`));
  });
});

describe("CONFIG-SPEC Horizontal panes: pane titles", () => {
  it("each title starts at its pane's plot-left edge (the svg's left margin in its cell)", () => {
    const m = mount(BY_FACET, byFacetRows());
    const titles = [...m.host.querySelectorAll<HTMLElement>(".figure-pane-title")];
    expect(titles.map((t) => t.textContent)).toEqual(["Pre-substitution", "Post-substitution"]);
    titles.forEach((t, i) => {
      expect(t.classList.contains("figure-pane-title--hpane")).toBe(true);
      // The svg sits at its cell's left edge (display: block), so its plot starts margin-left into
      // the cell; the title's text starts padding-left into it.
      expect(Math.abs(parseFloat(t.style.paddingLeft) - Number(m.svgs[i]!.dataset.marginLeft))).toBeLessThanOrEqual(1);
    });
    expect(parseFloat(titles[0]!.style.paddingLeft)).toBeGreaterThan(20); // the label column
  });

  it("the horizontal-pane title class is 13px / 700 in the heading colour; the vertical pane title is unchanged", () => {
    const rule = /\.figure-pane-title--hpane\s*\{([^}]*)\}/.exec(CHART_CSS)?.[1] ?? "";
    expect(rule).toMatch(new RegExp(`font-size:\\s*${HPANE_TITLE_FONT_PX}px`));
    expect(HPANE_TITLE_FONT_PX).toBe(13);
    expect(rule).toMatch(/font-weight:\s*700/);
    expect(rule).toMatch(/color:\s*var\(--tbl-text-heading\)/);
    expect(TOKENS_CSS).toMatch(new RegExp(`--tbl-text-heading:\\s*${TBL.color.heading}`, "i"));
    const vertical = /\.figure-pane-title\s*\{([^}]*)\}/.exec(CHART_CSS)?.[1] ?? "";
    expect(vertical).toMatch(/font-size:\s*11px/);
  });
});

describe("CONFIG-SPEC Events: onHover on horizontal panes — coordinated across panes, pane 2's data reversed", () => {
  it("hovering pane 1's Food row strips Food in every pane, bolds its label, and each pane's pill sits on Food", () => {
    const m = mount(BY_FACET, byFacetRows());
    const ys = labelYs(m.svgs[0]!);
    expect([...ys.keys()]).toEqual(CATS);
    const food = ys.get("Food")!;
    hoverAtY(m.svgs[0]!, food);
    const want = [["1.10"], ["1.60"]];
    m.svgs.forEach((svg, i) => {
      const strip = stripOf(svg);
      expect(strip, `pane ${i}`).not.toBeNull();
      expect(strip![0]).toBeLessThan(food);
      expect(strip![1]).toBeGreaterThan(food);
      // The strip is Food's row alone: the next row's label lies outside it.
      expect(strip![1]).toBeLessThan(ys.get("Energy")!);
      const pills = pillsOf(svg);
      expect(pills.map((p) => p.text), `pane ${i}`).toEqual(want[i]);
      expect(pills.map((p) => p.name), `pane ${i}`).toEqual(["Food"]);
      for (const p of pills) expect(Math.abs(p.y - food)).toBeLessThanOrEqual(0.5);
    });
    const label = [...m.svgs[0]!.querySelectorAll("g.tbl-cat-label text")].find((t) => t.textContent === "Food")!;
    expect(label.getAttribute("font-weight")).toBe("700");
    // In the leftmost pane the shade runs under the label column, from the svg's left edge.
    const region = m.svgs[0]!.querySelector("g.tbl-coord .tbl-coord-region")!;
    expect(Number(region.getAttribute("x"))).toBe(0);
    expect(Number(m.svgs[0]!.dataset.marginLeft)).toBeGreaterThan(20);
    expect(lastHover(m)).toMatchObject({ kind: "band", category: "Food", facet: "presub" });
    expect(lastHover(m)).not.toHaveProperty("section");
  });

  it("every row, hovered in either pane, lands on its own row in both panes and reports its category", () => {
    const m = mount(BY_FACET, byFacetRows());
    const ys = labelYs(m.svgs[0]!);
    for (const [paneIdx, facet] of [[0, "presub"], [1, "postsub"]] as const) {
      CATS.forEach((cat, ci) => {
        hoverAtY(m.svgs[paneIdx]!, ys.get(cat)!);
        expect(lastHover(m), `${facet} ${cat}`).toMatchObject({ kind: "band", category: cat, facet });
        m.svgs.forEach((svg, i) => {
          const pills = pillsOf(svg);
          const v = BY_FACET_VALUES[i === 0 ? "presub" : "postsub"]![ci]!;
          expect(pills.map((p) => p.text), `${facet} ${cat} pane ${i}`).toEqual([v.toFixed(2)]);
          expect(Math.abs(pills[0]!.y - ys.get(cat)!)).toBeLessThanOrEqual(0.5);
        });
      });
    }
  });

  it("grouped panes: each pane's pills are its own row's two values, on that row", () => {
    const m = mount(GROUPED, groupedRows());
    const ys = labelYs(m.svgs[0]!);
    hoverAtY(m.svgs[1]!, ys.get("Housing")!);
    expect(lastHover(m)).toMatchObject({ kind: "band", category: "Housing", facet: "postsub" });
    [[1, 2], [1.5, 2.5]].forEach(([base], i) => {
      const pills = pillsOf(m.svgs[i]!);
      expect(pills.map((p) => p.text).sort()).toEqual([(base! + 2).toFixed(2), (base! + 2.25).toFixed(2)].sort());
      expect(pills.map((p) => p.name).sort()).toEqual(["Housing, High", "Housing, Low"]);
      // Two bars around the row's centre, each pill on its own bar inside the strip.
      const strip = stripOf(m.svgs[i]!)!;
      for (const p of pills) expect(p.y > strip[0] && p.y < strip[1]).toBe(true);
      expect(Math.abs((pills[0]!.y + pills[1]!.y) / 2 - ys.get("Housing")!)).toBeLessThanOrEqual(0.5);
    });
  });

  it("a blank value cell draws no strip and no pill in its pane; its row still hovers, and the other pane shows it", () => {
    const m = mount(BY_FACET, byFacetRows({ blank: "Energy" }));
    const ys = labelYs(m.svgs[0]!);
    hoverAtY(m.svgs[1]!, ys.get("Energy")!);
    expect(lastHover(m)).toMatchObject({ kind: "band", category: "Energy", facet: "postsub", series: [], values: {} });
    expect(pillsOf(m.svgs[0]!).map((p) => p.text)).toEqual(["2.20"]);
    const strip = stripOf(m.svgs[0]!)!;
    expect(strip[0] < ys.get("Energy")! && strip[1] > ys.get("Energy")!).toBe(true);
    expect(pillsOf(m.svgs[1]!)).toEqual([]);
    expect(stripOf(m.svgs[1]!)).toBeNull();
    // The pointer on the other pane: the blank pane still draws nothing for the row.
    hoverAtY(m.svgs[0]!, ys.get("Energy")!);
    expect(pillsOf(m.svgs[0]!).map((p) => p.text)).toEqual(["2.20"]);
    expect(stripOf(m.svgs[1]!)).toBeNull();
    // The rows past it are untouched by the blank: Housing still pills on Housing in pane 2.
    hoverAtY(m.svgs[1]!, ys.get("Housing")!);
    const p = pillsOf(m.svgs[1]!);
    expect(p.map((x) => x.text)).toEqual(["3.80"]);
    expect(Math.abs(p[0]!.y - ys.get("Housing")!)).toBeLessThanOrEqual(0.5);
  });

  it("grouped panes, one series' cell blank: the row is still shaded in that pane and the other series pilled", () => {
    const rows = groupedRows().map((r) =>
      (r.substitution === "postsub" && r.category === "Energy" && r.scenario === "High" ? { ...r, value: "" } : r),
    ) as TidyRow[];
    const m = mount(GROUPED, rows);
    const ys = labelYs(m.svgs[0]!);
    hoverAtY(m.svgs[1]!, ys.get("Energy")!);
    const strip = stripOf(m.svgs[1]!)!;
    expect(strip[0] < ys.get("Energy")! && strip[1] > ys.get("Energy")!).toBe(true);
    expect(pillsOf(m.svgs[1]!).map((p) => p.text)).toEqual(["2.50"]);
    expect(pillsOf(m.svgs[0]!).map((p) => p.text).sort()).toEqual(["2.00", "2.25"]);
  });

  it("card hover, a row blank in one pane: that pane draws no highlight, card or echo for it; the row still reports", () => {
    const m = mount(STACK_NEG, stackNegRows({ blank: "Energy" }));
    const ys = labelYs(m.svgs[0]!);
    const tipShown = (): boolean => document.querySelector<HTMLElement>(".tbl-tooltip")?.style.opacity === "1";
    const hlShown = (svg: SVGSVGElement): boolean => svg.querySelector(".tbl-band-crosshair-hl")?.getAttribute("opacity") === "0.12";
    // Pointer on the blank pane: nothing there, the other pane echoes the row, onHover reports it.
    hoverAtY(m.svgs[1]!, ys.get("Food")!);
    expect(tipShown()).toBe(true);
    hoverAtY(m.svgs[1]!, ys.get("Energy")!);
    expect(lastHover(m)).toMatchObject({ kind: "band", category: "Energy", facet: "postsub", series: [], values: {} });
    expect(tipShown()).toBe(false);
    expect(hlShown(m.svgs[1]!)).toBe(false);
    const echo = stripOf(m.svgs[0]!)!;
    expect(echo[0] < ys.get("Energy")! && echo[1] > ys.get("Energy")!).toBe(true);
    // Pointer on the other pane: its card and highlight, and no echo on the blank pane.
    hoverAtY(m.svgs[0]!, ys.get("Energy")!);
    expect(tipShown()).toBe(true);
    expect(hlShown(m.svgs[0]!)).toBe(true);
    expect(stripOf(m.svgs[1]!)).toBeNull();
  });

  it("setHover on a row blank in one pane draws nothing in that pane, in pills and card hover alike", () => {
    const card = mount(STACK_NEG, stackNegRows({ blank: "Energy" }));
    card.teardown.setHover("Energy");
    expect(stripOf(card.svgs[0]!)).not.toBeNull();
    expect(stripOf(card.svgs[1]!)).toBeNull();
    card.teardown.setHover("Energy", { facet: "postsub", card: true });
    expect(document.querySelector<HTMLElement>(".tbl-tooltip")?.style.opacity).not.toBe("1");
    expect(card.svgs[1]!.querySelector(".tbl-band-crosshair-hl")?.getAttribute("opacity")).not.toBe("0.12");
    card.teardown();
    document.body.innerHTML = "";
    const pills = mount(BY_FACET, byFacetRows({ blank: "Energy" }));
    pills.teardown.setHover("Energy");
    expect(pillsOf(pills.svgs[0]!).map((p) => p.text)).toEqual(["2.20"]);
    expect(Math.abs(pillsOf(pills.svgs[0]!)[0]!.y - labelYs(pills.svgs[0]!).get("Energy")!)).toBeLessThanOrEqual(0.5);
    expect(stripOf(pills.svgs[1]!)).toBeNull();
    expect(pillsOf(pills.svgs[1]!)).toEqual([]);
  });

  it("a stack that hovers with its card echoes a strip on the other pane, on the hovered row", () => {
    const m = mount(STACK_NEG, stackNegRows());
    const ys = labelYs(m.svgs[0]!);
    hoverAtY(m.svgs[1]!, ys.get("Housing")!);
    expect(lastHover(m)).toMatchObject({ kind: "band", category: "Housing", facet: "postsub" });
    const tip = document.querySelector<HTMLElement>(".tbl-tooltip")!;
    expect(tip.style.opacity).toBe("1");
    expect(tip.textContent).toContain("Housing");
    expect(pillsOf(m.svgs[0]!)).toEqual([]);
    // Pane 1 echoes the row it did not hover, under its bolded label.
    const strip = stripOf(m.svgs[0]!)!;
    expect(strip[0] < ys.get("Housing")! && strip[1] > ys.get("Housing")!).toBe(true);
    expect(strip[1]).toBeLessThan(ys.get("Apparel")!);
    const label = [...m.svgs[0]!.querySelectorAll("g.tbl-cat-label text")].find((t) => t.textContent === "Housing")!;
    expect(label.getAttribute("font-weight")).toBe("700");
    // The hovered pane draws its own row highlight on the same row.
    const hl = m.svgs[1]!.querySelector(".tbl-band-crosshair-hl")!;
    const top = Number(hl.getAttribute("y"));
    expect(hl.getAttribute("opacity")).toBe("0.12");
    expect(top < ys.get("Housing")! && top + Number(hl.getAttribute("height")) > ys.get("Housing")!).toBe(true);
  });
});

// Task 14's sectioned fixture: two sections, "Total" repeated in both, pane 2's rows reversed (it
// reaches the sections, and each section's rows, in the opposite order).
const SECTIONS: Array<[string, string[]]> = [
  ["Goods", ["Alpha", "Beta", "Total"]],
  ["Services", ["Gamma", "Delta", "Total"]],
];
const SECTIONED: ChartSpec = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Sections in panes",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "pane", series: "pane", section: "sec", value: "value" },
  small_multiples: { pane_order: ["a", "b"] },
} as ChartSpec;
function sectionedRows(): TidyRow[] {
  const out: Row[] = [];
  ["a", "b"].forEach((pane, pi) => {
    let k = 0;
    const list = SECTIONS.flatMap(([sec, cats]) => cats.map((category) => ({ pane, sec, category, value: String(1 + k++ + pi * 0.3) })));
    out.push(...(pi === 1 ? list.reverse() : list));
  });
  return rowsOf(out);
}

describe("CONFIG-SPEC Events: onHover on horizontal panes with sections", () => {
  it("a hover on pane 2 at each row reports the section and category col 0's header and label name there", () => {
    const m = mount(SECTIONED, sectionedRows());
    const col0 = m.svgs[0]!;
    const headers = [...col0.querySelectorAll('g[font-weight="700"] text')]
      .map((t) => ({ label: t.textContent ?? "", y: translateOf(t)[1] }))
      .sort((a, b) => a.y - b.y);
    const labels = [...col0.querySelectorAll("g.tbl-cat-label text")]
      .map((t) => ({ text: t.textContent ?? "", y: translateOf(t)[1] }))
      .sort((a, b) => a.y - b.y);
    expect(labels.map((l) => l.text)).toEqual(SECTIONS.flatMap(([, c]) => c));
    let k = 0;
    for (const l of labels) {
      const section = headers.filter((h) => h.y < l.y).at(-1)!.label;
      hoverAtY(m.svgs[1]!, l.y);
      expect(lastHover(m), `row ${l.text} under ${section}`).toMatchObject({ kind: "band", category: l.text, section, facet: "b" });
      // Pane 2's pill is that row's own value, on that row.
      const pills = pillsOf(m.svgs[1]!);
      expect(pills.map((p) => p.text)).toEqual([(1 + k + 0.3).toFixed(2)]);
      expect(Math.abs(pills[0]!.y - l.y)).toBeLessThanOrEqual(0.5);
      k++;
    }
  });
});

describe("CONFIG-SPEC Horizontal panes: legend and handle", () => {
  it("a legend pin dims the other series in every pane", () => {
    const m = mount(GROUPED, groupedRows());
    m.host.querySelector<HTMLElement>('.tbl-legend-item[data-series="Low"]')!.click();
    for (const svg of m.svgs) {
      const high = [...svg.querySelectorAll('rect[data-series="High"]')];
      const low = [...svg.querySelectorAll('rect[data-series="Low"]')];
      expect(high.length).toBe(4);
      expect(high.every((r) => r.classList.contains("tbl-dimmed"))).toBe(true);
      expect(low.some((r) => r.classList.contains("tbl-dimmed"))).toBe(false);
    }
  });

  it("setHover(category) draws the row in every pane; with facet, that pane alone, active", () => {
    const m = mount(BY_FACET, byFacetRows());
    const ys = labelYs(m.svgs[0]!);
    m.teardown.setHover("Housing");
    m.svgs.forEach((svg, i) => {
      const pills = pillsOf(svg);
      expect(pills.map((p) => p.text)).toEqual([BY_FACET_VALUES[i === 0 ? "presub" : "postsub"]![2]!.toFixed(2)]);
      expect(Math.abs(pills[0]!.y - ys.get("Housing")!)).toBeLessThanOrEqual(0.5);
    });
    m.teardown.setHover("Apparel", { facet: "postsub" });
    expect(coordShown(m.svgs[0]!)).toBe(false);
    expect(m.svgs[1]!.querySelector("g.tbl-coord text.tbl-coord-pill-text")?.getAttribute("font-weight")).toBe("700");
    expect(Math.abs(pillsOf(m.svgs[1]!)[0]!.y - ys.get("Apparel")!)).toBeLessThanOrEqual(0.5);
    m.teardown.clearHover();
    expect(m.svgs.map(coordShown)).toEqual([false, false]);
  });

  it("onRender fires once per pane with its facet and plot geometry", async () => {
    const seen: Array<{ facet?: string; left: number }> = [];
    mount(BY_FACET, byFacetRows(), { onRender: (c) => { seen.push({ facet: c.facet, left: c.plot?.x ?? NaN }); } });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen.map((s) => s.facet)).toEqual(["presub", "postsub"]);
    expect(seen[0]!.left).toBeGreaterThan(seen[1]!.left);
  });

  it("teardown leaves no .tbl-tooltip shown, sends onHover(null), and the panes stop answering the pointer", () => {
    const m = mount(STACK_NEG, stackNegRows());
    const ys = labelYs(m.svgs[0]!);
    hoverAtY(m.svgs[0]!, ys.get("Food")!);
    expect(document.querySelector<HTMLElement>(".tbl-tooltip")?.style.opacity).toBe("1");
    m.teardown();
    expect(m.hovers.at(-1)).toBeNull();
    const tip = document.querySelector<HTMLElement>(".tbl-tooltip");
    expect(tip == null || tip.style.opacity !== "1").toBe(true);
    const before = m.hovers.length;
    for (const svg of m.svgs) {
      svg.querySelector(".tbl-band-crosshair-hit")?.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 300, clientY: ys.get("Energy")!, bubbles: true }),
      );
    }
    expect(m.hovers.length).toBe(before);
    expect(m.svgs.map(coordShown)).toEqual([false, false]);
    // The card is one element shared per parent (crosshair/card.ts): teardown hides it, it stays.
    expect(document.querySelectorAll(".tbl-tooltip").length).toBe(1);
    expect(document.querySelector<HTMLElement>(".tbl-tooltip")!.style.opacity).not.toBe("1");
  });
});
