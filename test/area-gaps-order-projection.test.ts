// @vitest-environment jsdom
//
// Area charts: an overlay label over the projected fade, the projected mark of a chart with one x, a
// blank as zero thickness in its band, and rows out of x order. Each checked live and in the PNG's re-render.
import { describe, it, expect, vi } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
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

  it("the same where another row spells the same number another way", () => {
    for (const [, svg] of both(spec, rows([[2020, "A", 3, 1], ["2020.0", "B", 2, 1]]))) {
      expect(svg.querySelectorAll('g[aria-label="rect"]')).toHaveLength(0);
      expect(dots(svg)).toHaveLength(2);
      expect(dots(svg).every(hollow)).toBe(true);
    }
  });

  it("a blank at a second x gives the band a width, so it fades there and draws no dot", () => {
    for (const [, svg] of both(spec, rows([[2020, "A", 3, 1], [2021, "A", null, 1]]))) {
      expect(veils(svg)).toHaveLength(1);
      expect(dots(svg)).toHaveLength(0);
    }
  });

  it("with an x beside it, the veil still runs from that x (control)", () => {
    for (const [, svg] of both(spec, rows([[2019, "A", 3], [2020, "A", 3, 1]]))) expect(veils(svg)).toHaveLength(1);
  });
});

/** A band's base and top in px at `x` px, off its drawn outline (each piece out along the top, back along
 *  the base). `x` must not be one of the band's own vertices. */
const spanAt = (p: Element, x: number): [number, number] | undefined => {
  const over = pieces(p).filter((v) => Math.min(...v.map((q) => q[0])) < x && x < Math.max(...v.map((q) => q[0])));
  expect(over.length).toBeLessThan(2);
  const v = over[0];
  if (!v) return undefined;
  const n = v.length / 2;
  const at = (leg: Array<[number, number]>): number | undefined => {
    const i = leg.findIndex((q, k) => k > 0 && leg[k - 1]![0] < x && x < q[0]);
    if (i < 0) return undefined;
    const [a, b] = [leg[i - 1]!, leg[i]!];
    return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
  };
  const top = at(v.slice(0, n));
  const base = at(v.slice(n).reverse());
  return top == null || base == null ? undefined : [Math.min(top, base), Math.max(top, base)];
};
/** No white space and no overlap anywhere in the stack: at every x sampled across it, the bands run edge
 *  to edge from end to end, and 0 lies among them. */
const expectSolid = (svg: Element, label: string): void => {
  const all = bands(svg);
  const xs = all.flatMap((p) => pieces(p).flat().map((q) => q[0]));
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  const zero = (svg as unknown as { scale?: (n: string) => { apply(v: number): number } }).scale?.("y").apply(0);
  for (let i = 0; i < 97; i++) {
    const x = lo + ((hi - lo) * (i + 0.4871)) / 97;
    const spans = all.map((p) => spanAt(p, x));
    expect(spans.every(Boolean), `${label}: every band spans x ${x}`).toBe(true);
    const s = (spans as Array<[number, number]>).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (let k = 1; k < s.length; k++) expect(Math.abs(s[k]![0] - s[k - 1]![1]), `${label}: at x ${x}`).toBeLessThan(0.05);
    if (zero != null) {
      expect(s[0]![0], label).toBeLessThan(zero + 0.05);
      expect(s.at(-1)![1], label).toBeGreaterThan(zero - 0.05);
    }
  }
};
/** Every upright stretch of the bands' outlines (a line the stroke shows with no band beside it to edge),
 *  other than the edges a band has at the two ends of the chart. */
const strayLines = (svg: Element): string[] => {
  const all = bands(svg);
  const xs = all.flatMap((p) => pieces(p).flat().map((q) => q[0]));
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  return all.flatMap((p) =>
    pieces(p).flatMap((v) =>
      v.flatMap((a, i) => {
        const b = v[(i + 1) % v.length]!;
        const upright = Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) > 0.05;
        return upright && a[0] > lo + 0.01 && a[0] < hi - 0.01 ? [`${p.getAttribute("data-series")} ${a} to ${b}`] : [];
      }),
    ),
  );
};
const ORDERS = [["A", "B", "C"], ["A", "C", "B"], ["B", "A", "C"], ["B", "C", "A"], ["C", "A", "B"], ["C", "B", "A"]];
/** One row per cell, x 1, 2, 3...; `undefined` leaves the row out. */
const table = (t: Record<string, Array<number | null | undefined>>): TidyRow[] =>
  rows(Object.entries(t).flatMap(([s, vs]) => vs.flatMap((v, i) => (v === undefined ? [] : [[i + 1, s, v] as [Cell, string, Cell]]))));

describe("a blank value in an area", () => {
  const STACK = table({ A: [3, 4, 3, 5, 4], B: [2, 2, null, 3, 2], C: [1, 2, 2, 1, 2] });

  const SOLID: Record<string, TidyRow[]> = {
    "a blank mid-run": STACK,
    "blanks at both ends": table({ A: [3, 4, 3, 5], B: [null, 2, 2, null], C: [1, 2, 2, 1] }),
    "blanks in a row, and in two series at one x": table({ A: [3, 4, 3, 5, 6], B: [2, null, null, 2, 3], C: [1, 2, null, 1, 1] }),
    "a value between blanks": table({ A: [3, 4, 3, 5, 6], B: [2, null, 4, null, 3], C: [1, 2, 2, 1, 1] }),
    "all negative": table({ A: [-3, -4, -3, -5], B: [-2, -2, null, -3], C: [-1, -2, -2, -1] }),
    "all negative, with zeros": table({ A: [-3, -4, -3, -5], B: [-2, 0, -2, 0], C: [-1, -2, 0, -1] }),
    "mixed signs": table({ A: [3, 4, 3, 5], B: [-2, -2, null, -3], C: [1, null, 2, 1] }),
    "a sign change across blanks": table({ A: [3, 4, 3, 5, 4], B: [2, null, null, -3, -2], C: [-1, -2, -2, -1, -2] }),
    "a sign change across blanks, from negative": table({ A: [3, 4, 3, 5, 4], B: [-2, null, null, 3, 2], C: [-1, -2, -2, -1, -2] }),
    "two sign changes": table({ A: [3, 4, 3, 5, 4], B: [2, null, -3, null, 2], C: [-1, -2, -2, -1, -2] }),
    "a sign change across a zero": table({ A: [3, 4, 3], B: [2, 0, -3], C: [1, 2, 2] }),
    "rows left out": table({ A: [3, 4, 1, 5, 4], B: [2, 2, undefined, 3, 2], C: [undefined, 2, 2, 1, undefined] }),
  };
  for (const [name, data] of Object.entries(SOLID)) {
    it(`leaves no white space in any stack order: ${name}`, () => {
      for (const order of ORDERS) {
        for (const [where, svg] of both(withSpec({ series_order: order }), data)) {
          expect(bands(svg)).toHaveLength(3);
          expectSolid(svg, `${where} ${order}`);
          expect(strayLines(svg), `${where} ${order}`).toEqual([]);
        }
        // The order a legend click restacks to.
        const live = renderChart(AREA, data, { ...OPTS, stackOrder: order }).svg as unknown as Element;
        expect(bands(live).map((p) => p.getAttribute("data-series"))).toEqual(order);
        expectSolid(live, `restacked ${order}`);
        expect(strayLines(live), `restacked ${order}`).toEqual([]);
      }
    });
  }

  it("keeps each band's outline the same length in every order, so a restack can slide it", () => {
    for (const data of Object.values(SOLID)) {
      const counts = ORDERS.map((stackOrder) => {
        const svg = renderChart(AREA, data, { ...OPTS, stackOrder }).svg as unknown as Element;
        return ["A", "B", "C"].map((s) => pieces(band(svg, s)).map((v) => v.length));
      });
      for (const c of counts) expect(c).toEqual(counts[0]);
    }
  });

  it("the band tapers to nothing at its own place, from the x on each side, and the one above follows", () => {
    for (const [where, svg] of both(AREA, STACK)) {
      const [a, b, c] = ["A", "B", "C"].map((s) => pieces(band(svg, s))[0]!);
      expect([a!.length, b!.length, c!.length], where).toEqual([10, 10, 10]);
      // Vertex 2 is x 3 on the way out (top), vertex 7 is x 3 on the way back (base).
      for (const v of [b![2]!, b![7]!, c![7]!]) {
        near(v[0], a![2]![0]);
        near(v[1], a![2]![1]);
      }
      expect(c![7]![1] - c![2]![1]).toBeGreaterThan(5);
      expect(dots(svg)).toHaveLength(0);
    }
  });

  it("where the side of zero changes, the outline closes on one side and starts again on the other", () => {
    const data = table({ A: [3, 4, 3, 5, 4], B: [2, null, null, -3, -2], C: [-1, -2, -2, -1, -2] });
    for (const [where, svg] of both(withSpec({ series_order: ["A", "C", "B"] }), data)) {
      const [a, b, c] = ["A", "B", "C"].map((s) => pieces(band(svg, s)));
      expect([a!.length, b!.length, c!.length], where).toEqual([1, 2, 1]);
      const [above, below] = b!;
      // x 1 to 3 on A's top, then x 3 to 5 under C; at x 3 each piece is a point.
      expect([above!.length, below!.length]).toEqual([6, 6]);
      for (const v of [above![2]!, above![3]!]) {
        near(v[0], a![0]![2]![0]);
        near(v[1], a![0]![2]![1]);
      }
      for (const v of [below![0]!, below![5]!]) {
        near(v[0], c![0]![2]![0]);
        near(v[1], c![0]![2]![1]);
      }
    }
  });

  it("in a stack of negatives the place is under the bands above it, not at 0, for a zero too", () => {
    for (const empty of [null, 0]) {
      for (const [, svg] of both(AREA, table({ A: [-2, -1, -3, -2], B: [-3, -4, empty, -2] }))) {
        const a = pieces(band(svg, "A"))[0]!;
        const b = pieces(band(svg, "B"))[0]!;
        near(b[2]![1], a[2]![1]);
        expect(b[2]![1]).toBeGreaterThan(a.at(-1)![1] + 5);
      }
    }
  });

  it("a value between two blanks is a peak, with no dot", () => {
    for (const [, svg] of both(AREA, table({ A: [3, 4, 3, 5], B: [null, null, 2, null] }))) {
      const a = pieces(band(svg, "A"))[0]!;
      const b = pieces(band(svg, "B"))[0]!;
      expect(dots(svg)).toHaveLength(0);
      for (const i of [0, 1, 3]) near(b[i]![1], a[i]![1]);
      expect(b[2]![1]).toBeLessThan(a[2]![1] - 5);
    }
  });

  it("an all-blank series draws no path, and the others keep their own tags", () => {
    const data = table({ A: [null, null], B: [1, 2], C: [1, 2] });
    for (const [, svg] of both(withSpec({ series_order: ["A", "B", "C"] }), data)) {
      expect(bands(svg).map((p) => p.getAttribute("data-series"))).toEqual(["B", "C"]);
      expect(svg.querySelectorAll('g[aria-label="area"] path')).toHaveLength(2);
    }
  });

  it("the same on date and category axes", () => {
    const at = (names: string[]) => (STACK as unknown as Array<{ x: string }>).map((r) => ({ ...r, x: names[Number(r.x) - 1]! })) as unknown as TidyRow[];
    const axes: Array<[string, string[]]> = [
      ["temporal", ["2020", "2021", "2022", "2023", "2024"]],
      ["categorical", ["v", "z", "w", "y", "u"]],
    ];
    for (const [xAxisType, names] of axes) {
      for (const drop of [false, true]) {
        const data = at(names).filter((r) => !drop || (r as unknown as { v: string }).v !== "");
        for (const [where, svg] of both(withSpec({ xAxisType }), data)) expectSolid(svg, `${where} ${xAxisType}`);
      }
    }
  });

  it("in each pane of a small-multiples figure", () => {
    const data = ["p", "q"].flatMap((pane) =>
      (table({ A: [3, 4, 3, 5], B: pane === "p" ? [2, null, 2, 3] : [2, 2, 2, null], C: [1, 2, 2, 1] }) as unknown as object[]).map((r) => ({ ...r, pane })),
    ) as unknown as TidyRow[];
    const spec = withSpec({ columns: { x: "x", series: "s", value: "v", facet: "pane" }, small_multiples: { columns: 2 } });
    const live = Array.from((renderFigure(spec, data, OPTS) as unknown as { panes: Array<{ svg: Element }> }).panes).map((p) => p.svg);
    expect(live).toHaveLength(2);
    for (const svg of live) expectSolid(svg, "pane");
    const png = Array.from((buildExportSvg(spec, data, {}) as unknown as Element).querySelectorAll('g[aria-label="area"]'));
    expect(png).toHaveLength(2);
    for (const g of png) expectSolid(g, "exported pane");
  });

  it("a legend click restacks with no white space, and settles there", async () => {
    const m = mountHover(AREA, STACK);
    const row = Array.from(document.querySelectorAll<HTMLElement>("[data-series]")).find(
      (e) => e.getAttribute("data-series") === "B" && !e.closest("svg"),
    )!;
    // The morph asks for one frame at a time until it ends, so it has ended when none is outstanding.
    let asked = 0;
    let outstanding = 0;
    const real = window.requestAnimationFrame.bind(window);
    const spy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      asked++;
      outstanding++;
      return real((now) => {
        cb(now); // may ask for the next frame, before this one is counted off
        outstanding--;
      });
    });
    try {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(asked, "the click starts a morph").toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, 600)); // at least this long, so a late move is seen too
      await vi.waitFor(() => expect(outstanding, "frames outstanding").toBe(0), { timeout: 20_000, interval: 25 });
    } finally {
      spy.mockRestore();
    }
    const svg = document.querySelector('g[aria-label="area"]')!.closest("svg")!;
    expect(bands(svg).map((p) => p.getAttribute("data-series"))).toEqual(["B", "A", "C"]);
    expectSolid(svg, "clicked");
    m.teardown();
  }, 30_000);

  it("under a pinned x range the y-axis fits the taper where the bound cuts it", () => {
    // B grows from nothing at x 20 to 20 at x 30, so the stack is 1 + 10 at the bound.
    const data = rows([[10, "A", 1], [20, "A", 1], [30, "A", 1], [10, "B", null], [20, "B", null], [30, "B", 20]]);
    const dom = (renderChart(withSpec({ xAxisPolicy: { max: 25 } }), data, OPTS).svg as unknown as { scale(n: string): { domain: number[] } }).scale("y").domain;
    expect(dom[1]).toBeGreaterThanOrEqual(11);
    expect(dom[1]).toBeLessThan(21);
  });

  it("a series callout with no y points at the band's own place, negatives included", () => {
    const spec = withSpec({ annotations: { points: [{ x: "3", series: "B", label: "Here", connector: true, dx: 60, dy: 40 }] } });
    for (const empty of [null, 0]) {
      const data = table({ A: [-2, -1, -3, -2], B: [-3, -4, empty, -2] });
      const draw = (s: ChartSpec): string[] => both(s, data).map(([, svg]) => svg.outerHTML);
      const at = (y: number): ChartSpec =>
        withSpec({ annotations: { points: [{ x: "3", y, series: "B", label: "Here", connector: true, dx: 60, dy: 40 }] } });
      expect(draw(spec)).toEqual(draw(at(-3)));
      expect(draw(spec)).not.toEqual(draw(at(0)));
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

describe("a callout leader's end over an area with a blank", () => {
  const cells = (b2: Cell, extra: Array<[Cell, string, Cell]> = []): TidyRow[] =>
    rows([[1, "A", 1], [2, "A", 1], [3, "A", 1], [1, "B", 10], [2, "B", b2], [3, "B", 10], ...extra]);
  const at = (x: string, y: number): ChartSpec =>
    withSpec({ annotations: { points: [{ x, y, label: "Here", connector: true, dx: 45, dy: 45 }] } });
  const endDots = (spec: ChartSpec, data: TidyRow[]): number[] =>
    both(spec, data).map(([, svg]) => svg.querySelectorAll(".tbl-callout-point circle").length);

  it("follows the taper: a dot over it, none inside it", () => {
    // The stack's top runs from 11 at x 1 to 1 at x 2: 6 at x 1.5.
    for (const x of ["1.5", "2.5"]) {
      expect(endDots(at(x, 8), cells(null)), x).toEqual([1, 1]);
      expect(endDots(at(x, 4), cells(null)), x).toEqual([0, 0]);
      expect(endDots(at(x, 8), cells(10)), x).toEqual([0, 0]);
    }
    expect(endDots(at("2", 5), cells(null))).toEqual([1, 1]);
  });

  it("follows each sign's own stack", () => {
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
