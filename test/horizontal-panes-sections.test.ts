// @vitest-environment jsdom
//
// Horizontal panes (1.22.0) with sections (`columns.section` + `columns.facet`). The section headers
// are drawn in the label column only, and every pane draws the figure's rows, sections and section
// gaps, so at every row the label, its section header and the bar in every pane name the same
// (section, category). This is where the A38 defect lived: values beside the wrong section header.
//
// The oracle reads ABSOLUTE geometry, as test/horizontal-panes-render.test.ts does: each pane's bars
// through the hover layer's own reader (crosshair/dom-geometry.ts readCategoryBandsH, which adds the
// fy group translations), each named by the value it draws, against the absolute y of the leftmost
// pane's labels and headers. A label is named by its text and the header above it, never by its key,
// so the oracle does not trust the keying it checks. A rect's local `y` is never compared with a
// label's `y`.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { renderFigure } from "../src/engine/index";
import type { FigureRenderResult, FigurePane } from "../src/engine/index";
import { sharedPaneRowOrder } from "../src/engine/horizontal-panes";
import { readCategoryBandsH } from "../src/engine/crosshair/dom-geometry";
import { SECTION_LABEL_INDENT, sectionGapPx } from "../src/engine/axes";
import { categoryBand } from "../src/engine/marks/category-band";
import type { PreparedRow } from "../src/engine/marks/index";
import { validateChart } from "../src/spec/validate";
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

type Row = Record<string, string>;
type Sections = Array<[string, string[]]>;
type Kind = "facet = series" | "grouped" | "stacked";

/** Two sections, no label repeated. */
const PLAIN: Sections = [
  ["Goods", ["Alpha", "Beta"]],
  ["Services", ["Gamma", "Delta", "Epsilon"]],
];
/** "Total" in both sections: two rows that both read "Total". */
const REPEAT: Sections = [
  ["Goods", ["Alpha", "Beta", "Total"]],
  ["Services", ["Gamma", "Delta", "Total"]],
];
const SCENARIOS = ["Low", "High"];

function specOf(kind: Kind, panes: string[]): ChartSpec {
  const series = kind === "facet = series" ? "pane" : kind === "grouped" ? "scen" : "part";
  return {
    chartType: kind === "stacked" ? "stacked" : "bar",
    orientation: "horizontal",
    title: "Sections in panes",
    xAxisType: "categorical",
    data: "data.csv",
    columns: { x: "category", facet: "pane", series, section: "sec", value: "value" },
    small_multiples: { pane_order: panes },
  } as ChartSpec;
}

/** Every (pane, section, category, series) value distinct, so a rect's length names it: row index +
 *  0.3 a pane + 0.1 a scenario. */
const valueOf = (row: number, pane: number, scen: number): number => 1 + row + pane * 0.3 + scen * 0.1;

/** The rows of `panes`, the second pane's listed in reverse (it reaches the sections, and each
 *  section's categories, in the opposite order), a third's with its sections swapped. Also the
 *  value map each pane's rects are named by: `section|category` (`|scenario` on grouped bars). */
function fixture(kind: Kind, sections: Sections, panes: string[]): { rows: TidyRow[]; values: Map<string, number>[] } {
  const values: Map<string, number>[] = [];
  const rows: Row[] = [];
  panes.forEach((pane, pi) => {
    const own = new Map<string, number>();
    let list: Row[] = [];
    let ri = 0;
    const perSection = sections.map(([sec, cats]) =>
      cats.flatMap((category) => {
        const row = ri++;
        const scens = kind === "grouped" ? SCENARIOS : [kind === "stacked" ? "x" : pane];
        return scens.map((scen, si) => {
          const v = valueOf(row, pi, si);
          own.set(kind === "grouped" ? `${sec}|${category}|${scen}` : `${sec}|${category}`, v);
          const seriesCol = kind === "grouped" ? "scen" : kind === "stacked" ? "part" : "pane";
          return { pane, sec, category, [seriesCol]: scen, value: String(v) } as Row;
        });
      }),
    );
    if (pi === 1) list = perSection.flat().reverse();
    else if (pi === 2) list = [...perSection].reverse().flat();
    else list = perSection.flat();
    rows.push(...list);
    values.push(own);
  });
  return { rows: rows as unknown as TidyRow[], values };
}

const svgOf = (p: FigurePane): SVGSVGElement => p.svg as SVGSVGElement;
const render = (spec: ChartSpec, rows: TidyRow[], opts: { height?: number } = {}): FigureRenderResult =>
  renderFigure(spec, rows, { width: 720, document, ...opts });

/** A pane's section headers (bold text in the label column): label, absolute top y, absolute x. */
function headersOf(svg: SVGSVGElement): Array<{ label: string; y: number; x: number }> {
  return [...svg.querySelectorAll('g[font-weight="700"] text')]
    .map((t) => ({ label: t.textContent ?? "", y: translateOf(t)[1], x: translateOf(t)[0] }))
    .sort((a, b) => a.y - b.y);
}

/** The header a y sits under: the last one whose top is above it. */
function headerAbove(headers: Array<{ label: string; y: number }>, y: number): string | undefined {
  return headers.filter((h) => h.y < y).at(-1)?.label;
}

/** The leftmost pane's row labels, each named `section|text` by the header above it, at its absolute
 *  y (a label sits at its row's centre by its own translate; its `y` is a baseline offset in em). */
function labelsOf(svg: SVGSVGElement): Array<{ name: string; y: number; x: number }> {
  const headers = headersOf(svg);
  return [...svg.querySelectorAll("g.tbl-cat-label text")]
    .map((t) => {
      const [x, y] = translateOf(t);
      return { name: `${headerAbove(headers, y)}|${t.textContent ?? ""}`, y, x };
    })
    .sort((a, b) => a.y - b.y);
}

/** The value a horizontal bar rect draws (bars grow from 0), off the pane's own x scale. */
function rectValue(svg: SVGSVGElement, rect: SVGRectElement): number {
  const sc = (svg as unknown as { scale(n: string): { domain: [number, number]; range: [number, number] } }).scale("x");
  const px = Number(rect.getAttribute("x")) + Number(rect.getAttribute("width"));
  const [d0, d1] = sc.domain;
  const [r0, r1] = sc.range;
  return d0 + ((px - r0) / (r1 - r0)) * (d1 - d0);
}

/** Every bar a pane paints, named by its value, with its absolute centre y. */
function barsOf(p: FigurePane, values: Map<string, number>): Array<{ name: string; y: number }> {
  const svg = svgOf(p);
  const { bands } = readCategoryBandsH(svg, { isFaceted: svg.querySelector('g[aria-label="bar"] > g') != null });
  return bands.flatMap((b) =>
    b.rects
      .filter((r) => Number(r.getAttribute("width")) > 0)
      .map((r) => {
        const v = rectValue(svg, r);
        let name = "";
        let d = Infinity;
        for (const [k, want] of values) if (Math.abs(want - v) < d) [name, d] = [k, Math.abs(want - v)];
        expect(d).toBeLessThan(0.01);
        return { name, y: translateOf(r)[1] + Number(r.getAttribute("y")) + Number(r.getAttribute("height")) / 2 };
      }),
  );
}

/** `section|category` of a bar's name (drops a grouped bar's scenario). */
const rowOf = (name: string): string => name.split("|").slice(0, 2).join("|");

/** Each row's absolute centre in a pane: the mean of its bars' centres. */
function rowCentres(bars: Array<{ name: string; y: number }>): Map<string, number> {
  const acc = new Map<string, number[]>();
  for (const b of bars) acc.set(rowOf(b.name), [...(acc.get(rowOf(b.name)) ?? []), b.y]);
  return new Map([...acc].map(([k, ys]) => [k, ys.reduce((s, y) => s + y, 0) / ys.length]));
}

const expectedRows = (sections: Sections): string[] => sections.flatMap(([s, cats]) => cats.map((c) => `${s}|${c}`));

/** The core oracle. At every absolute row centre the leftmost pane's label, the header above it and
 *  the bar in EVERY pane name the same (section, category); every pane holds every row at the same
 *  y; each header sits between the same two rows in every pane. */
function expectAligned(fig: FigureRenderResult, values: Map<string, number>[], sections: Sections): void {
  const col0 = svgOf(fig.panes[0]!);
  const labels = labelsOf(col0);
  const headers = headersOf(col0);
  const want = expectedRows(sections);
  expect(labels.map((l) => l.name)).toEqual(want);
  expect(headers.map((h) => h.label)).toEqual(sections.map(([s]) => s));
  const labelY = new Map(labels.map((l) => [l.name, l.y]));
  const centres = fig.panes.map((p, i) => {
    const bars = barsOf(p, values[i]!);
    expect(bars.length).toBe(values[i]!.size);
    for (const b of bars) {
      // The label nearest the bar names its (section, category) ...
      const nearest = [...labelY].sort((a, z) => Math.abs(a[1] - b.y) - Math.abs(z[1] - b.y))[0]![0];
      expect(nearest).toBe(rowOf(b.name));
      // ... and so does the header above it.
      expect(headerAbove(headers, b.y)).toBe(b.name.split("|")[0]);
    }
    const c = rowCentres(bars);
    expect([...c.keys()].sort()).toEqual([...want].sort());
    // Each row's centre is its label's (a grouped row's bars sit around it).
    for (const [row, y] of c) expect(Math.abs(y - (labelY.get(row) as number))).toBeLessThanOrEqual(0.5);
    return c;
  });
  // Bar for bar, every pane is pane 0 (a grouped row's scenario keeps its sub-row slot).
  const pos0 = new Map(barsOf(fig.panes[0]!, values[0]!).map((b) => [b.name, b.y]));
  fig.panes.forEach((p, i) => {
    for (const b of barsOf(p, values[i]!)) expect(Math.abs(b.y - (pos0.get(b.name) as number))).toBeLessThanOrEqual(0.5);
  });
  // Each header between the same rows in every pane: below the previous section's last row centre,
  // above its own section's first.
  for (const [k, [sec, cats]] of sections.entries()) {
    const h = headers.find((x) => x.label === sec)!;
    for (const c of centres) {
      expect(h.y).toBeLessThan(c.get(`${sec}|${cats[0]}`)!);
      if (k > 0) {
        const [prevSec, prevCats] = sections[k - 1]!;
        expect(h.y).toBeGreaterThan(c.get(`${prevSec}|${prevCats.at(-1)}`)!);
      }
    }
  }
}

describe("CONFIG-SPEC Horizontal panes: sections align when pane data reaches sections in a different order", () => {
  for (const kind of ["facet = series", "grouped", "stacked"] as const) {
    for (const [name, sections] of [
      ["no repeated label", PLAIN],
      ["a label repeated across sections", REPEAT],
    ] as const) {
      it(`${kind}, ${name}: label, header and every pane's bar name the same (section, category)`, () => {
        const panes = kind === "stacked" ? ["a", "b", "c"] : ["a", "b"];
        const { rows, values } = fixture(kind, sections, panes);
        const spec = specOf(kind, panes);
        expect(validateChart(spec, rows).errors).toEqual([]);
        const fig = render(spec, rows);
        expect(fig.panes.map((p) => p.value)).toEqual(panes);
        expectAligned(fig, values, sections);
      });
    }
  }

  it("sections follow section_order in every pane, and the order the leftmost pane's rows reach them without it", () => {
    const panes = ["a", "b"];
    const { rows, values } = fixture("facet = series", PLAIN, panes);
    // Pane b's rows reach Services first; the leftmost pane's order wins.
    expectAligned(render(specOf("facet = series", panes), rows), values, PLAIN);
    const flipped: Sections = [PLAIN[1]!, PLAIN[0]!];
    const spec = { ...specOf("facet = series", panes), section_order: ["Services", "Goods"] } as ChartSpec;
    expectAligned(render(spec, rows), values, flipped);
  });

  it("section_labels head the sections in the label column", () => {
    const panes = ["a", "b"];
    const { rows } = fixture("facet = series", PLAIN, panes);
    const spec = { ...specOf("facet = series", panes), section_labels: { Goods: "Goods (all)" } } as ChartSpec;
    expect(headersOf(svgOf(render(spec, rows).panes[0]!)).map((h) => h.label)).toEqual(["Goods (all)", "Services"]);
  });
});

describe("CONFIG-SPEC Horizontal panes: a label repeated across sections is one row per section in every pane", () => {
  it("the figure keys its rows by section and category, and every pane draws both rows", () => {
    const panes = ["a", "b"];
    const { rows, values } = fixture("facet = series", REPEAT, panes);
    const spec = specOf("facet = series", panes);
    const order = sharedPaneRowOrder(spec, rows);
    expect(order.sectionKeyed).toBe(true);
    const fig = render(spec, rows);
    for (const p of fig.panes) expect(p.rowOrder).toEqual(order.categories);
    expect(order.categories.length).toBe(6);
    expect(labelsOf(svgOf(fig.panes[0]!)).filter((l) => l.name.endsWith("|Total")).map((l) => l.name)).toEqual([
      "Goods|Total",
      "Services|Total",
    ]);
    expectAligned(fig, values, REPEAT);
  });

  it("decided once for the figure: a repeat only one pane's rows show still keys every pane alike", () => {
    // Pane a also has an "Alpha" row in Services, in a series series_order leaves out: validation does
    // not compare it (CONFIG-SPEC: these rules read the rows the panes draw), but it makes "Alpha" a
    // label that repeats across sections in pane a's rows and in no other pane's. A pane that decided
    // its own keying drew its rows under keys the figure's row order does not hold.
    const panes = ["a", "b"];
    const { rows, values } = fixture("grouped", PLAIN, panes);
    const extra = { pane: "a", sec: "Services", category: "Alpha", scen: "Hidden", value: "9" } as unknown as TidyRow;
    const spec = { ...specOf("grouped", panes), series_order: SCENARIOS } as ChartSpec;
    const all = [...rows, extra];
    expect(validateChart(spec, all).errors).toEqual([]);
    expect(sharedPaneRowOrder(spec, all).sectionKeyed).toBe(true);
    const fig = render(spec, all);
    expect(fig.panes[1]!.rowOrder).toEqual(fig.panes[0]!.rowOrder);
    expectAligned(fig, values, PLAIN);
  });
});

describe("CONFIG-SPEC Horizontal panes: section headers in the label column only, the same 14px indent and 33px gap", () => {
  for (const kind of ["facet = series", "grouped", "stacked"] as const) {
    it(`${kind}: headers only in col 0, labels 14px in, every pane the same 33px gap`, () => {
      const panes = ["a", "b", "c"].slice(0, kind === "stacked" ? 3 : 2);
      const { rows, values } = fixture(kind, PLAIN, panes);
      const fig = render(specOf(kind, panes), rows);
      const col0 = svgOf(fig.panes[0]!);
      const headers = headersOf(col0);
      expect(headers.length).toBe(2);
      // Headers and labels only in the label column.
      for (const p of fig.panes.slice(1)) {
        expect(headersOf(svgOf(p))).toEqual([]);
        expect(svgOf(p).querySelectorAll("g.tbl-cat-label text").length).toBe(0);
      }
      // Each label sits 14px right of its header.
      expect(SECTION_LABEL_INDENT).toBe(14);
      for (const l of labelsOf(col0)) {
        const h = headers.find((x) => x.label === l.name.split("|")[0])!;
        expect(l.x - h.x).toBeCloseTo(SECTION_LABEL_INDENT, 6);
      }
      // The gap before Services: the row pitch plus 33px, in every pane.
      expect(sectionGapPx()).toBe(33);
      fig.panes.forEach((p, i) => {
        const c = rowCentres(barsOf(p, values[i]!));
        const pitch = c.get("Goods|Beta")! - c.get("Goods|Alpha")!;
        expect(c.get("Services|Delta")! - c.get("Services|Gamma")!).toBeCloseTo(pitch, 6);
        expect(c.get("Services|Gamma")! - c.get("Goods|Beta")!).toBeCloseTo(pitch + 33, 6);
      });
    });
  }

  it("a host height too small for full gaps shrinks them alike in every pane, and the rows stay aligned", () => {
    const panes = ["a", "b"];
    const { rows, values } = fixture("grouped", PLAIN, panes);
    const fig = render(specOf("grouped", panes), rows, { height: 120 });
    const gaps = fig.panes.map((p, i) => {
      const c = rowCentres(barsOf(p, values[i]!));
      return c.get("Services|Gamma")! - c.get("Goods|Beta")! - (c.get("Goods|Beta")! - c.get("Goods|Alpha")!);
    });
    expect(gaps[0]!).toBeLessThan(33);
    expect(gaps[1]!).toBeCloseTo(gaps[0]!, 6);
    expectAligned(fig, values, PLAIN);
  });
});

describe("categoryBand: a horizontal pane groups the figure's rows by the figure's sections", () => {
  const spec = specOf("facet = series", ["a", "b"]);
  // The pane's own rows put A in S2 and hold no row for C; the figure's sections say otherwise.
  const data = [
    { _xc: "A", _section: "S2", series: "a", _y: 1 },
    { _xc: "B", _section: "S2", series: "a", _y: 2 },
  ] as unknown as PreparedRow[];
  const shared = new Map([
    ["A", "S1"],
    ["B", "S2"],
    ["C", "S2"],
  ]);

  it("takes each row's section from the figure, not from the pane's rows", () => {
    const band = categoryBand(data, "_xc", ["A", "B", "C"], spec, true, shared);
    expect(band.sectioned).toBe(true);
    expect(band.bandDomain).toEqual(["A", "B", "C"]);
    expect(band.topSectionHeader).toEqual({ category: "A", label: "S1" });
    expect(band.sectionHeaders).toEqual([{ category: "B", label: "S2" }]);
  });

  it("without the figure's sections, reads them off the pane's rows (a single chart, unchanged)", () => {
    const band = categoryBand(data, "_xc", ["A", "B"], spec, true);
    expect(band.topSectionHeader).toEqual({ category: "A", label: "S2" });
    expect(band.sectionHeaders).toEqual([]);
  });
});
