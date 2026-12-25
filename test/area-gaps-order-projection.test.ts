// @vitest-environment jsdom
//
// Area charts: an overlay label over the projected fade, the projected mark of a chart with one x, a
// blank as a gap in its band, and rows out of x order. Each checked live and in the PNG's re-render.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { cardText, hoverPlotAt, mountHover } from "./helpers/hover-harness";

const OPTS = { width: 720, height: 400, document } as const;
const AREA = {
  chartType: "area",
  title: "T",
  xAxisType: "numeric",
  columns: { x: "x", series: "s", value: "v" },
  data: "d.csv",
} as unknown as ChartSpec;
const withSpec = (o: Record<string, unknown>): ChartSpec => ({ ...AREA, ...o }) as unknown as ChartSpec;
type Cell = string | number | null;
const rows = (cells: Array<[Cell, string, Cell, Cell?]>): TidyRow[] =>
  cells.map(([x, s, v, p]) => ({ x: String(x), s, v: v == null ? "" : String(v), proj: String(p ?? "") })) as unknown as TidyRow[];

const both = (spec: ChartSpec, data: TidyRow[]): Array<[string, Element]> => [
  ["live", renderChart(spec, data, OPTS).svg as unknown as Element],
  ["export", buildExportSvg(spec, data, {}) as unknown as Element],
];
const bands = (svg: Element): Element[] => Array.from(svg.querySelectorAll('g[aria-label="area"] path[data-series]'));
const band = (svg: Element, s: string): Element | undefined => bands(svg).find((p) => p.getAttribute("data-series") === s);
/** A band's closed pieces, each its vertices in px. */
const pieces = (p: Element | undefined): Array<Array<[number, number]>> =>
  (p?.getAttribute("d") ?? "")
    .split("M")
    .slice(1)
    .map((d) => d.replace("Z", "").split("L").map((v) => v.split(",").map(Number) as [number, number]));
const dots = (svg: Element): Element[] => Array.from(svg.querySelectorAll(".tbl-area-point circle"));
const veils = (svg: Element): Element[] => Array.from(svg.querySelectorAll('g[aria-label="rect"][fill-opacity="0.8"] rect'));
const follows = (a: Element, b: Element): boolean => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const near = (a: number | undefined, b: number | undefined): void => {
  expect(a).toBeDefined();
  expect(Math.abs(a! - b!)).toBeLessThan(0.02);
};

describe("an overlay's label inside an area's projected stretch", () => {
  const DATA = rows([
    [2020, "A", 3], [2021, "A", 4], [2022, "A", 5, 1], [2023, "A", 6, 1],
    [2020, "B", 2], [2021, "B", 2], [2022, "B", 2, 1], [2023, "B", 3, 1],
  ]);
  const spec = withSpec({
    projected_field: "proj",
    overlays: [{ slope: 0, intercept: 4, label: "Target" }],
    annotations: { xAxis: [{ x: "2022", label: "Now" }] },
  });

  it("paints fill, overlay line, veil, label, x marker, in that order", () => {
    for (const [where, svg] of both(spec, DATA)) {
      const veil = veils(svg)[0]!;
      const line = svg.querySelector(".tbl-overlay-line")!;
      const label = svg.querySelector(".tbl-overlay-label")!;
      const text = Array.from(svg.querySelectorAll("text")).find((n) => n.textContent === "Now")!;
      const rule = Array.from(svg.querySelectorAll('[aria-label="rule"]')).at(-1)!;
      expect(follows(rule, text), where).toBe(true);
      expect(follows(line, veil), where).toBe(true);
      expect(follows(veil, label), where).toBe(true);
      expect(rule, where).toBeTruthy();
      expect(follows(label, rule), where).toBe(true);
    }
  });

  it("without a projection the label stays in the overlay layer, right after its line", () => {
    const plain = withSpec({ overlays: spec.overlays });
    for (const [, svg] of both(plain, DATA)) {
      expect(veils(svg)).toHaveLength(0);
      expect(follows(svg.querySelector(".tbl-overlay-line")!, svg.querySelector(".tbl-overlay-label")!)).toBe(true);
    }
  });
});

describe("an area chart with one x, projected", () => {
  const spec = withSpec({ projected_field: "proj", points: true });
  const hollow = (d: Element): boolean => {
    const g = d.closest("g")!;
    const of = (n: string): string | null => d.getAttribute(n) ?? g.getAttribute(n);
    return of("fill")!.toLowerCase() === "#ffffff" && of("stroke")!.toLowerCase() !== "#ffffff";
  };

  it("draws no veil, and hollow dots in the series' colours", () => {
    for (const [where, svg] of both(spec, rows([[2020, "A", 3, 1], [2020, "B", 2, 1]]))) {
      expect(svg.querySelectorAll('g[aria-label="rect"]'), where).toHaveLength(0);
      expect(dots(svg).map((d) => d.getAttribute("data-series"))).toEqual(["A", "B"]);
      expect(dots(svg).every(hollow), where).toBe(true);
      expect(new Set(dots(svg).map((d) => d.getAttribute("stroke"))).size).toBe(2);
    }
  });

  it("keeps filled dots where a series there is not projected, and where none is", () => {
    for (const p of [[1, 0], [0, 0]] as const) {
      for (const [, svg] of both(spec, rows([[2020, "A", 3, p[0]], [2020, "B", 2, p[1]]]))) {
        expect(dots(svg)).toHaveLength(2);
        expect(dots(svg).some(hollow)).toBe(false);
      }
    }
  });

  it("the same under a pinned range wider than the point", () => {
    const pinned = withSpec({ projected_field: "proj", points: true, xAxisPolicy: { min: 2018, max: 2022 } });
    for (const [, svg] of both(pinned, rows([[2020, "A", 3, 1]]))) {
      expect(svg.querySelectorAll('g[aria-label="rect"]')).toHaveLength(0);
      expect(dots(svg).every(hollow)).toBe(true);
    }
  });

  it("the same where the only other x is blank, or spells the same number another way", () => {
    for (const other of [[2021, "A", null, 1], ["2020.0", "B", 2, 1]] as Array<[Cell, string, Cell, Cell]>) {
      for (const [, svg] of both(spec, rows([[2020, "A", 3, 1], other]))) {
        expect(svg.querySelectorAll('g[aria-label="rect"]')).toHaveLength(0);
        expect(dots(svg).length).toBeGreaterThan(0);
        expect(dots(svg).every(hollow)).toBe(true);
      }
    }
  });

  it("a lone projected value beside a blank is hollow too, and over the veil", () => {
    const data = rows([
      [1, "A", 3], [2, "A", 3], [3, "A", 3, 1], [4, "A", 3, 1],
      [1, "B", 1], [2, "B", 1], [3, "B", null, 1], [4, "B", 2, 1],
    ]);
    for (const [, svg] of both(spec, data)) {
      expect(dots(svg)).toHaveLength(1);
      expect(hollow(dots(svg)[0]!)).toBe(true);
      expect(follows(veils(svg)[0]!, dots(svg)[0]!)).toBe(true);
    }
  });

  it("with an x beside it, the veil still runs from that x (control)", () => {
    for (const [, svg] of both(spec, rows([[2019, "A", 3], [2020, "A", 3, 1]]))) expect(veils(svg)).toHaveLength(1);
  });
});

describe("a blank value in an area", () => {
  const STACK = rows([
    [1, "A", 3], [2, "A", 4], [3, "A", 3], [4, "A", 5], [5, "A", 4],
    [1, "B", 2], [2, "B", 2], [3, "B", null], [4, "B", 3], [5, "B", 2],
    [1, "C", 1], [2, "C", 2], [3, "C", 2], [4, "C", 1], [5, "C", 2],
  ]);

  it("breaks its own band and leaves the others whole; the band above rests on the one below", () => {
    for (const [where, svg] of both(AREA, STACK)) {
      expect(["A", "B", "C"].map((s) => pieces(band(svg, s)).length), where).toEqual([1, 2, 1]);
      const b = pieces(band(svg, "B"));
      const [a] = pieces(band(svg, "A"));
      const [c] = pieces(band(svg, "C"));
      // B's pieces cover x 1-2 and 4-5 only.
      near(Math.max(...b[0]!.map((p) => p[0])), a![1]![0]);
      near(Math.min(...b[1]!.map((p) => p[0])), a![3]![0]);
      // At x 3 C's base (the return leg of its outline) is A's top.
      near(c![7]![0], a![2]![0]);
      near(c![7]![1], a![2]![1]);
    }
  });

  it("a stack of negatives leaves the gap too, and does not reach up to 0", () => {
    const data = rows([
      [1, "A", -2], [2, "A", -1], [3, "A", -3], [4, "A", -2],
      [1, "B", -3], [2, "B", -4], [3, "B", null], [4, "B", -2],
      [5, "A", -2], [5, "B", -2],
    ]);
    for (const [, svg] of both(AREA, data)) {
      const b = pieces(band(svg, "B"));
      expect(b).toHaveLength(2);
      const zero = pieces(band(svg, "A"))[0]!.at(-1)![1];
      for (const p of b.flat()) expect(p[1]).toBeGreaterThan(zero + 1);
    }
  });

  it("a value between two blanks draws a dot at the top of its band, tagged with its series", () => {
    const data = rows([
      [1, "A", 3], [2, "A", 4], [3, "A", 3], [4, "A", 5],
      [1, "B", 2], [2, "B", null], [3, "B", 2], [4, "B", null],
    ]);
    for (const [, svg] of both(AREA, data)) {
      const ds = dots(svg);
      // x 1 is alone too: the blank at x 2 is its only neighbour.
      expect(ds.map((d) => d.getAttribute("data-series"))).toEqual(["B", "B"]);
      const a = pieces(band(svg, "A"))[0]!;
      near(Number(ds[1]!.getAttribute("cx")), a[2]![0]);
      expect(Number(ds[1]!.getAttribute("cy"))).toBeLessThan(a[2]![1] - 5);
    }
  });

  it("no dot where nothing is blank: a series with one row draws as it did", () => {
    for (const [, svg] of both(AREA, rows([[1, "A", 3], [2, "A", 4], [2, "B", 1]]))) expect(dots(svg)).toHaveLength(0);
  });

  it("an all-blank series draws no path, and the others keep their own tags", () => {
    const data = rows([[1, "A", null], [2, "A", null], [1, "B", 1], [2, "B", 2], [1, "C", 1], [2, "C", 2]]);
    for (const [, svg] of both(withSpec({ series_order: ["A", "B", "C"] }), data)) {
      expect(bands(svg).map((p) => p.getAttribute("data-series"))).toEqual(["B", "C"]);
      expect(svg.querySelectorAll('g[aria-label="area"] path')).toHaveLength(2);
    }
  });

  it("hover at the blank lists the other series, and their sum as the Total", () => {
    const m = mountHover(AREA, STACK);
    hoverPlotAt(m.svgs[0]!, 0.5);
    const card = cardText();
    expect(card).toMatch(/A:\s3\.00/);
    expect(card).toMatch(/C:\s2\.00/);
    expect(card).not.toContain("B");
    expect(card).toMatch(/Total:\s5\.00/);
    m.teardown();
  });
});

describe("a callout leader's end over an area with a gap", () => {
  const cells = (b2: Cell, extra: Array<[Cell, string, Cell]> = []): TidyRow[] =>
    rows([[1, "A", 1], [2, "A", 1], [3, "A", 1], [1, "B", 10], [2, "B", b2], [3, "B", 10], ...extra]);
  const at = (x: string, y: number): ChartSpec =>
    withSpec({ annotations: { points: [{ x, y, label: "Here", connector: true, dx: 45, dy: 45 }] } });
  const endDots = (spec: ChartSpec, data: TidyRow[]): number[] =>
    both(spec, data).map(([, svg]) => svg.querySelectorAll(".tbl-callout-point circle").length);

  it("gets a dot in the empty space of either side of one series' gap, and at the blank", () => {
    for (const x of ["1.5", "2", "2.5"]) expect(endDots(at(x, 5), cells(null)), x).toEqual([1, 1]);
  });

  it("gets none on a band: the other series' in the gap, or either with no blank (control)", () => {
    expect(endDots(at("1.5", 0.5), cells(null))).toEqual([0, 0]);
    expect(endDots(at("1.5", 5), cells(10))).toEqual([0, 0]);
  });

  it("follows a band that rests on the one below, and each sign's own stack", () => {
    // C is 4 tall over the gap: its band runs 11-15 at x 1 to 1-5 at x 2, so 6-10 at x 1.5.
    const c: Array<[Cell, string, Cell]> = [[1, "C", 4], [2, "C", 4], [3, "C", 4]];
    expect(endDots(at("1.5", 8), cells(null, c))).toEqual([0, 0]);
    expect(endDots(at("1.5", 4), cells(null, c))).toEqual([1, 1]);
    const mixed = rows([[1, "A", 6], [2, "A", 6], [1, "B", -5], [2, "B", -5]]);
    expect(endDots(at("1.5", 4), mixed)).toEqual([0, 0]);
    expect(endDots(at("1.5", -3), mixed)).toEqual([0, 0]);
  });
});

describe("area rows out of x order", () => {
  const SORTED: Array<[Cell, string, Cell]> = [
    [1, "B", 2], [2, "B", 3], [3, "B", 2], [1, "A", 1], [2, "A", 2], [3, "A", 4],
  ];
  const SHUFFLED = [SORTED[2]!, SORTED[3]!, SORTED[1]!, SORTED[5]!, SORTED[0]!, SORTED[4]!];

  it("draws the bands the ordered rows draw, in the same stack order", () => {
    const want = both(AREA, rows(SORTED));
    both(AREA, rows(SHUFFLED)).forEach(([where, svg], i) => {
      expect(bands(svg).map((p) => p.getAttribute("data-series")), where).toEqual(["B", "A"]);
      expect(bands(svg).map((p) => p.getAttribute("d"))).toEqual(bands(want[i]![1]).map((p) => p.getAttribute("d")));
    });
  });

  it("the same on a date axis, and for a category order one series does not follow", () => {
    const at = (names: string[], cells: Array<[Cell, string, Cell]>) => rows(cells.map(([x, s, v]) => [names[Number(x) - 1]!, s, v]));
    const dates = ["2020-01-01", "2020-02-01", "2020-03-01"];
    const temporal = withSpec({ xAxisType: "temporal" });
    const d = (spec: ChartSpec, data: TidyRow[]) => bands(renderChart(spec, data, OPTS).svg as unknown as Element).map((p) => p.getAttribute("d"));
    expect(d(temporal, at(dates, SHUFFLED))).toEqual(d(temporal, at(dates, SORTED)));
    // A category axis runs in the order the categories first appear.
    const cat = withSpec({ xAxisType: "categorical" });
    const mixed = [...SORTED.slice(0, 3), SORTED[5]!, SORTED[3]!, SORTED[4]!];
    expect(d(cat, at(["p", "q", "r"], mixed))).toEqual(d(cat, at(["p", "q", "r"], SORTED)));
  });

  it("leaves the rows it was given alone", () => {
    const data = rows(SHUFFLED);
    const before = JSON.stringify(data);
    const { dataInScope } = renderChart(AREA, data, OPTS) as unknown as { dataInScope?: Array<{ time: string }> };
    expect(JSON.stringify(data)).toBe(before);
    if (dataInScope) expect(dataInScope.map((r) => r.time)).toEqual(SHUFFLED.map((r) => String(r[0])));
  });

  it("a pinned bound fits the y-axis to the band as drawn", () => {
    const spec = withSpec({ xAxisPolicy: { max: 25 } });
    const cells: Array<[Cell, string, Cell]> = [[10, "A", 1], [20, "A", 1], [30, "A", 100], [40, "A", 1]];
    const dom = (c: Array<[Cell, string, Cell]>) => (renderChart(spec, rows(c), OPTS).svg as unknown as { scale(n: string): { domain: number[] } }).scale("y").domain;
    expect(dom([cells[2]!, cells[0]!, cells[3]!, cells[1]!])).toEqual(dom(cells));
  });
});
