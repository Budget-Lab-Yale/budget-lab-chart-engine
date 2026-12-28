// @vitest-environment jsdom
//
// Horizontal panes (1.22.0) in the PNG export (buildExportSvg): always one row of panes side by side,
// whatever the frame, laid out as the wide live mount lays them out. The pane svgs are renderFigure's,
// so the figure's one row order, sections and series reach the download unchanged; the export adds
// the grid (HPANE_GAP between cells), the pane titles (13px bold at the pane's plot edge, bottom-
// aligned so the plots stay level when titles wrap differently) and the height (the rows', not
// figurePaneHeight's fixed one). Slide frames: `fitRows` fits the panes' rows to the frame, its floor
// covering every pane's own marks; `fillPanes` has no effect.
//
// The row oracle is ABSOLUTE geometry, as in test/horizontal-panes-render.test.ts: a rect's centre and a
// label's position are each read under every translate, plus the pane svg's own `y` in the export.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import { buildExportSvg } from "../src/embed/export-png";
import { renderFigure } from "../src/engine/index";
import { horizontalBarChartHeight, horizontalPanesHeight } from "../src/engine/figure";
import { sharedPaneRowOrder, HPANE_GAP } from "../src/engine/horizontal-panes";
import { mountChart } from "../src/engine/render-live";
import { readCategoryBandsH } from "../src/engine/crosshair/dom-geometry";
import { MARGIN, INNER_W, HEADING } from "../src/embed/figure-chrome";
import { NET_DOT_ROW_PX } from "../src/engine/marks/stacked";
import { FIT_ROW_CLEAR_PX } from "../src/engine/figure";
import { timelineTextWidth } from "../src/engine/timeline-text";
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
const rowsOf = (rows: Row[]): TidyRow[] => rows as unknown as TidyRow[];
const ser = (el: Element): string => new XMLSerializer().serializeToString(el);
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const num = (el: Element, a: string): number => Number(el.getAttribute(a));
const heightOf = (svg: Element): number => num(svg, "height");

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
/** Pane 2's rows listed in reverse, so a pane ordering its own rows would misplace them. */
function byFacetRows(cats: string[] = CATS): TidyRow[] {
  const pane = (substitution: string, base: number): Row[] =>
    cats.map((category, i) => ({
      category,
      substitution,
      value: String(i < 4 ? BY_FACET_VALUES[substitution]![i] : base + i),
    }));
  return rowsOf([...pane("presub", 1), ...pane("postsub", 1.5).reverse()]);
}

/** Three stacked panes, small_multiples omitted; pane 2 reversed. */
const STACK3: ChartSpec = {
  chartType: "stacked",
  orientation: "horizontal",
  title: "Three plans",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "plan", series: "part", value: "value" },
} as ChartSpec;
const stack3Rows = (): TidyRow[] =>
  rowsOf(
    ["a", "b", "c"].flatMap((plan, pi) =>
      (pi === 1 ? [...CATS].reverse() : CATS).flatMap((category) =>
        ["Labor", "Capital"].map((part, j) => ({ category, plan, part, value: String(1 + CATS.indexOf(category) + j + pi) })),
      ),
    ),
  );

/** The pane svgs the export composed, in pane order: the <svg> children of the root. */
const panesOf = (root: SVGSVGElement): SVGSVGElement[] =>
  [...root.children].filter((c) => c.tagName.toLowerCase() === "svg") as SVGSVGElement[];
/** The <text> elements drawn on the root itself (titles, chrome), not inside a pane. */
const rootTexts = (root: SVGSVGElement): SVGTextElement[] =>
  [...root.querySelectorAll("text")].filter((t) => t.closest("svg") === root) as SVGTextElement[];
/** The root's text lines that make up `title` (each line's words are the title's), in drawing order. */
const titleLines = (root: SVGSVGElement, title: string): SVGTextElement[] => {
  const words = new Set(title.split(" "));
  return rootTexts(root).filter((t) => {
    const s = t.textContent ?? "";
    return s !== "" && s.split(" ").every((w) => words.has(w)) && title.includes(s);
  });
};

/** The value a horizontal bar rect draws (bars grow from 0), off the pane's own x scale. */
function rectValue(svg: SVGSVGElement, rect: Element): number {
  const sc = (svg as unknown as { scale(n: string): { domain: [number, number]; range: [number, number] } }).scale("x");
  const px = num(rect, "x") + num(rect, "width");
  const [d0, d1] = sc.domain;
  const [r0, r1] = sc.range;
  return d0 + ((px - r0) / (r1 - r0)) * (d1 - d0);
}
/** Each painted bar of a pane, named by its value, with its y-centre within the pane svg. */
function namedRects(svg: SVGSVGElement, values: Map<string, number>): Array<{ name: string; y: number }> {
  const { bands } = readCategoryBandsH(svg, { isFaceted: svg.querySelector('g[aria-label="bar"] > g') != null });
  return bands.flatMap((b) =>
    b.rects
      .filter((r) => num(r, "width") > 0)
      .map((r) => {
        const v = rectValue(svg, r);
        let best = "";
        let bestD = Infinity;
        for (const [k, want] of values) if (Math.abs(want - v) < bestD) [best, bestD] = [k, Math.abs(want - v)];
        expect(bestD).toBeLessThan(0.01);
        return { name: best, y: translateOf(r)[1] + num(r, "y") + num(r, "height") / 2 };
      }),
  );
}
/** The leftmost pane's category labels: text -> y within the pane svg. */
function labelYs(svg: SVGSVGElement): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of svg.querySelectorAll("g.tbl-cat-label text")) out.set(t.textContent ?? "", translateOf(t)[1]);
  return out;
}
const byFacetValues = (pane: string): Map<string, number> =>
  new Map(CATS.map((c, i) => [c, BY_FACET_VALUES[pane]![i]!] as const));

describe("CONFIG-SPEC Horizontal panes: the PNG export draws them side by side in one row", () => {
  for (const [name, spec, rows, n] of [
    ["2 panes", BY_FACET, byFacetRows(), 2],
    ["3 panes", STACK3, stack3Rows(), 3],
  ] as const) {
    for (const frame of [undefined, { width: 640, height: 360 }, { width: 1280, height: 618, logoTop: 20 }]) {
      it(`${name}, ${frame ? `${frame.width}x${frame.height} frame` : "default frame"}: one row, ${HPANE_GAP}px apart, filling the inner width`, () => {
        expect(validateChart(spec, rows).errors).toEqual([]);
        const root = buildExportSvg(spec, rows, frame ? { frame } : {});
        const panes = panesOf(root);
        expect(panes).toHaveLength(n);
        const innerW = (frame?.width ?? 1000) - 2 * MARGIN;
        // One row: every pane at the same y.
        for (const p of panes) expect(num(p, "y")).toBe(num(panes[0]!, "y"));
        // Side by side: each starts HPANE_GAP after the last ends, from the left margin to the right one.
        expect(num(panes[0]!, "x")).toBe(MARGIN);
        for (let i = 1; i < n; i++) {
          expect(num(panes[i]!, "x")).toBeCloseTo(num(panes[i - 1]!, "x") + num(panes[i - 1]!, "width") + HPANE_GAP, 6);
        }
        const last = panes[n - 1]!;
        expect(num(last, "x") + num(last, "width")).toBeCloseTo(MARGIN + innerW, 6);
        // Category labels in the leftmost pane only.
        expect(panes[0]!.querySelectorAll("g.tbl-cat-label text").length).toBe(CATS.length);
        for (const p of panes.slice(1)) expect(p.querySelectorAll("g.tbl-cat-label text").length).toBe(0);
        // Each pane is drawn at the width it was rendered at (its viewBox is not rescaled).
        for (const p of panes) expect(num(p, "width")).toBe(Number((p.getAttribute("viewBox") ?? "").split(" ")[2]));
      });
    }
  }

  it("the pane titles default to the facet values", () => {
    const root = buildExportSvg(STACK3, stack3Rows());
    const texts = rootTexts(root).map((t) => t.textContent);
    for (const v of ["a", "b", "c"]) expect(texts).toContain(v);
  });
});

describe("CONFIG-SPEC Horizontal panes: the PNG export matches the wide live mount", () => {
  const mountWide = (spec: ChartSpec, rows: TidyRow[]): HTMLElement => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec, rows, width: INNER_W });
    return host;
  };

  it("every row sits on its label in every pane, at the live mount's height within the pane", () => {
    const rows = byFacetRows();
    const root = buildExportSvg(BY_FACET, rows);
    const panes = panesOf(root);
    const host = mountWide(BY_FACET, rows);
    const live = [...host.querySelectorAll<SVGSVGElement>(".figure-pane > svg")];
    expect(live).toHaveLength(2);
    // Absolute oracle in the download: the pane's y plus each element's y within the pane.
    const labels = labelYs(panes[0]!);
    expect([...labels.keys()]).toEqual(CATS);
    const labelAbs = new Map([...labels].map(([c, y]) => [c, num(panes[0]!, "y") + y]));
    for (const [i, pane] of (["presub", "postsub"] as const).entries()) {
      const rects = namedRects(panes[i]!, byFacetValues(pane));
      expect(rects.map((r) => r.name).sort()).toEqual([...CATS].sort());
      for (const r of rects) expect(Math.abs(num(panes[i]!, "y") + r.y - labelAbs.get(r.name)!)).toBeLessThanOrEqual(0.5);
      // Parity: the same rows at the same height within the pane as live.
      const liveRects = new Map(namedRects(live[i]!, byFacetValues(pane)).map((r) => [r.name, r.y]));
      for (const r of rects) expect(r.y).toBeCloseTo(liveRects.get(r.name)!, 6);
      expect(heightOf(panes[i]!)).toBe(heightOf(live[i]!));
      expect(num(panes[i]!, "width")).toBe(num(live[i]!, "width"));
    }
    expect(labels).toEqual(labelYs(live[0]!));
  });

  it("titles: the live text, 13px bold in the heading colour, starting at the pane's plot edge", () => {
    for (const [spec, rows] of [
      [BY_FACET, byFacetRows()],
      [STACK3, stack3Rows()],
    ] as const) {
      document.body.innerHTML = "";
      const root = buildExportSvg(spec, rows);
      const panes = panesOf(root);
      const host = mountWide(spec, rows);
      const liveTitles = [...host.querySelectorAll<HTMLElement>(".figure-pane-title")];
      const liveSvgs = [...host.querySelectorAll<SVGSVGElement>(".figure-pane > svg")];
      expect(liveTitles).toHaveLength(panes.length);
      panes.forEach((p, i) => {
        const text = liveTitles[i]!.textContent ?? "";
        const [t] = titleLines(root, text);
        expect(t, text).toBeDefined();
        expect(t!.textContent).toBe(text);
        expect(t!.getAttribute("font-size")).toBe("13");
        expect(t!.getAttribute("font-weight")).toBe("700");
        expect(t!.getAttribute("fill")).toBe(HEADING);
        // Relative to the pane's plot: the export's title x less the pane's x is the plot's left
        // margin, which is live's padding-left on the title.
        expect(num(t!, "x") - num(p, "x")).toBe(Number(p.dataset.marginLeft));
        expect(parseFloat(liveTitles[i]!.style.paddingLeft)).toBe(Number(liveSvgs[i]!.dataset.marginLeft));
        expect(Number(p.dataset.marginLeft)).toBe(Number(liveSvgs[i]!.dataset.marginLeft));
        // Above its pane.
        expect(num(t!, "y")).toBeLessThan(num(p, "y"));
      });
    }
  });

  it("titles that wrap to different line counts keep every pane's plot at one height", () => {
    const LONG = "Post-substitution, after every importer has shifted its purchases toward untariffed sources";
    const spec = {
      ...STACK3,
      small_multiples: { pane_titles: { a: "Before", b: LONG, c: "Long run" } },
    } as ChartSpec;
    const root = buildExportSvg(spec, stack3Rows());
    const panes = panesOf(root);
    const lines = titleLines(root, LONG);
    // Precondition: pane b's title wraps, to lines that each fit beside the plot edge.
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.map((t) => t.textContent).join(" ")).toBe(LONG);
    const roomB = num(panes[1]!, "width") - Number(panes[1]!.dataset.marginLeft);
    for (const t of lines) expect(timelineTextWidth(t.textContent ?? "", 13, 700)).toBeLessThanOrEqual(roomB);
    // The plots are level.
    for (const p of panes) expect(num(p, "y")).toBe(num(panes[0]!, "y"));
    // Bottom-aligned as live: each title's last line sits the same distance above its pane.
    const [before] = titleLines(root, "Before");
    const [longRun] = titleLines(root, "Long run");
    const lastB = lines[lines.length - 1]!;
    expect(num(before!, "y")).toBe(num(lastB, "y"));
    expect(num(longRun!, "y")).toBe(num(lastB, "y"));
    // The band grew with the wrapped lines: the panes sit lower than with one-line titles.
    const short = panesOf(buildExportSvg(STACK3, stack3Rows()));
    expect(num(panes[0]!, "y")).toBe(num(short[0]!, "y") + (num(lastB, "y") - num(lines[0]!, "y")));
    // Every row's bar still sits on its label, across panes.
    const labels = labelYs(panes[0]!);
    for (const p of panes) {
      for (const rect of p.querySelectorAll('g[aria-label="bar"] rect')) {
        const y = num(p, "y") + translateOf(rect)[1] + num(rect, "y") + num(rect, "height") / 2;
        const ys = [...labels.values()].map((ly) => Math.abs(num(panes[0]!, "y") + ly - y));
        expect(Math.min(...ys)).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe("CONFIG-SPEC Horizontal panes: the PNG export's height is the rows'", () => {
  it("the panes take renderFigure's row-sized height, and the image grows with the rows", () => {
    const EIGHT = [...CATS, "Medical", "Transport", "Recreation", "Education"];
    const heights = [CATS, EIGHT].map((cats) => {
      const rows = byFacetRows(cats);
      const root = buildExportSvg(BY_FACET, rows);
      const panes = panesOf(root);
      const paneH = horizontalPanesHeight(BY_FACET, rows, sharedPaneRowOrder(BY_FACET, rows));
      for (const p of panes) expect(heightOf(p)).toBe(paneH);
      // A single chart of one pane's rows: not the 320px vertical figure pane, and not doubled.
      expect(paneH).toBe(horizontalBarChartHeight(BY_FACET, rows.filter((r) => r.substitution === "presub")));
      return { root: heightOf(root), pane: paneH };
    });
    expect(heights[1]!.pane).toBeGreaterThan(heights[0]!.pane);
    expect(heights[1]!.root - heights[0]!.root).toBe(heights[1]!.pane - heights[0]!.pane);
  });

  it("min_plot_height floors the shared pane plot", () => {
    const spec = { ...BY_FACET, min_plot_height: 600 } as ChartSpec;
    const rows = byFacetRows();
    const plain = buildExportSvg(BY_FACET, rows);
    const root = buildExportSvg(spec, rows);
    const panes = panesOf(root);
    for (const p of panes) {
      expect(heightOf(p) - Number(p.dataset.marginTop) - Number(p.dataset.marginBottom)).toBeGreaterThanOrEqual(600);
      expect(heightOf(p)).toBe(heightOf(panes[0]!));
    }
    expect(heightOf(root) - heightOf(plain)).toBe(heightOf(panes[0]!) - heightOf(panesOf(plain)[0]!));
  });
});

/** A stack with Up/Down parts in two panes: pane "a" is all positive (its net is text, no dots), pane
 *  "b" has negatives, so it draws a net dot on every row. Pane b's row marks bind the fitted floor. */
const NET: ChartSpec = {
  chartType: "stacked",
  orientation: "horizontal",
  title: "Net",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "cat", facet: "pane", series: "part", value: "v" },
} as ChartSpec;
const netRows = (n: number): TidyRow[] =>
  rowsOf(
    ["a", "b"].flatMap((pane) =>
      Array.from({ length: n }, (_, i) => [
        { cat: `Category ${i + 1}`, pane, part: "Up", v: String(4 + (i % 3)) },
        { cat: `Category ${i + 1}`, pane, part: "Down", v: pane === "a" ? "1" : "-2" },
      ]).flat(),
    ),
  );
const netDotYs = (svg: SVGSVGElement): number[] =>
  [...svg.querySelectorAll("circle.tbl-net-marker, g.tbl-net-marker circle")]
    .map((c) => translateOf(c)[1] + Number(c.getAttribute("cy") ?? 0))
    .sort((x, y) => x - y);

describe("CONFIG-SPEC Horizontal panes: a frame's fitRows fits the panes' rows; fillPanes does nothing", () => {
  const SLIDE = { width: 1280, height: 618, logoTop: 20 };

  it("fitRows: a figure taller than the frame is fitted to it exactly", () => {
    const rows = byFacetRows(Array.from({ length: 24 }, (_, i) => `Category ${i + 1}`));
    const plain = buildExportSvg(BY_FACET, rows, { frame: SLIDE });
    expect(heightOf(plain)).toBeGreaterThan(SLIDE.height);
    const fitted = buildExportSvg(BY_FACET, rows, { frame: { ...SLIDE, fitRows: true } });
    expect(heightOf(fitted)).toBe(SLIDE.height);
    const [p0, p1] = panesOf(fitted);
    expect(heightOf(p0!)).toBeLessThan(heightOf(panesOf(plain)[0]!));
    expect(heightOf(p1!)).toBe(heightOf(p0!));
  });

  it("fitRows: a figure that already fits is unchanged", () => {
    const rows = byFacetRows();
    expect(ser(buildExportSvg(BY_FACET, rows, { frame: { ...SLIDE, fitRows: true } }))).toBe(
      ser(buildExportSvg(BY_FACET, rows, { frame: SLIDE })),
    );
  });

  it("fitRows: the floor covers every pane's own marks, here pane 2's net dots", () => {
    const rows = netRows(40);
    expect(validateChart(NET, rows).errors).toEqual([]);
    const fitted = buildExportSvg(NET, rows, { frame: { ...SLIDE, fitRows: true } });
    const [a, b] = panesOf(fitted);
    // Precondition: only pane 2 draws net dots.
    expect(netDotYs(a!)).toHaveLength(0);
    const dots = netDotYs(b!);
    expect(dots).toHaveLength(40);
    // The pitch leaves room for the dots and clear space between them.
    const pitch = Math.min(...dots.slice(1).map((y, i) => y - dots[i]!));
    expect(pitch).toBeGreaterThanOrEqual(NET_DOT_ROW_PX + FIT_ROW_CLEAR_PX - 1e-6);
    // The panes' height is the fitted floor of a single chart of pane 2's rows, which binds over pane 1's.
    const single = { ...NET, columns: { x: "cat", series: "part", value: "v" } } as ChartSpec;
    const floorOf = (pane: string): number => horizontalBarChartHeight(single, rows.filter((r) => r.pane === pane), { maxHeight: 1 });
    expect(floorOf("b")).toBeGreaterThan(floorOf("a"));
    expect(heightOf(a!)).toBe(floorOf("b"));
    expect(heightOf(b!)).toBe(floorOf("b"));
    expect(horizontalPanesHeight(NET, rows, sharedPaneRowOrder(NET, rows), { maxHeight: 1 })).toBe(floorOf("b"));
    // The floor binds, so the image comes out taller than the frame.
    expect(heightOf(fitted)).toBeGreaterThan(SLIDE.height);
  });

  it("fitRows: min_plot_height still wins", () => {
    const spec = { ...BY_FACET, min_plot_height: 700 } as ChartSpec;
    const fitted = buildExportSvg(spec, byFacetRows(), { frame: { ...SLIDE, fitRows: true } });
    for (const p of panesOf(fitted)) {
      expect(heightOf(p) - Number(p.dataset.marginTop) - Number(p.dataset.marginBottom)).toBeGreaterThanOrEqual(700);
    }
    expect(heightOf(fitted)).toBeGreaterThan(SLIDE.height);
  });

  it("fillPanes: the same output as without it, short or tall", () => {
    for (const rows of [byFacetRows(), byFacetRows(Array.from({ length: 24 }, (_, i) => `Category ${i + 1}`))]) {
      expect(sha(ser(buildExportSvg(BY_FACET, rows, { frame: { ...SLIDE, fillPanes: true } })))).toBe(
        sha(ser(buildExportSvg(BY_FACET, rows, { frame: SLIDE }))),
      );
      expect(sha(ser(buildExportSvg(BY_FACET, rows, { frame: { ...SLIDE, fillPanes: true, fitRows: true } })))).toBe(
        sha(ser(buildExportSvg(BY_FACET, rows, { frame: { ...SLIDE, fitRows: true } }))),
      );
    }
  });
});

describe("horizontal panes export: the panes are renderFigure's own", () => {
  it("each pane svg is the one renderFigure draws at the export's inner width", () => {
    const rows = byFacetRows();
    const fig = renderFigure(BY_FACET, rows, { gridWidth: INNER_W, gridGap: HPANE_GAP, document, phase: "export" });
    const panes = panesOf(buildExportSvg(BY_FACET, rows));
    fig.panes.forEach((p, i) => {
      const own = p.svg as SVGSVGElement;
      expect(num(panes[i]!, "width")).toBe(fig.columnWidths![i]);
      expect(heightOf(panes[i]!)).toBe(fig.paneHeights![i]);
      expect(panes[i]!.innerHTML).toBe(own.innerHTML);
    });
  });
});

describe("CONFIG-SPEC Horizontal panes: export titles break where the live title does, after a hyphen", () => {
  const HYPHENATED = "Post-substitution-after-importers-shift-purchases";

  it("a hyphenated title wider than its column wraps after hyphens, every line inside the column, plots level", () => {
    const spec = { ...STACK3, small_multiples: { pane_titles: { a: "Before", b: HYPHENATED, c: "Long run" } } } as ChartSpec;
    const root = buildExportSvg(spec, stack3Rows());
    const panes = panesOf(root);
    const room = num(panes[1]!, "width") - Number(panes[1]!.dataset.marginLeft);
    // Precondition: the title has no space and is wider than the room beside the plot edge.
    expect(timelineTextWidth(HYPHENATED, 13, 700)).toBeGreaterThan(room);
    const lines = rootTexts(root)
      .filter((t) => num(t, "x") === num(panes[1]!, "x") + Number(panes[1]!.dataset.marginLeft))
      .filter((t) => HYPHENATED.includes(t.textContent ?? "\u0000"));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    // The lines are the title, split after hyphens, each hyphen kept on the earlier line.
    expect(lines.map((t) => t.textContent).join("")).toBe(HYPHENATED);
    for (const t of lines.slice(0, -1)) expect(t.textContent!.endsWith("-")).toBe(true);
    for (const t of lines) expect(timelineTextWidth(t.textContent ?? "", 13, 700)).toBeLessThanOrEqual(room);
    // The band grew by the extra lines, and every plot is level under it.
    for (const p of panes) expect(num(p, "y")).toBe(num(panes[0]!, "y"));
    const short = panesOf(buildExportSvg(STACK3, stack3Rows()));
    const pitch = num(lines[1]!, "y") - num(lines[0]!, "y");
    expect(pitch).toBe(19);
    expect(num(panes[0]!, "y")).toBe(num(short[0]!, "y") + (lines.length - 1) * pitch);
    // The one-line titles sit on the wrapped title's last line, directly above their plots.
    const [before] = titleLines(root, "Before");
    expect(num(before!, "y")).toBe(num(lines[lines.length - 1]!, "y"));
  });

  // The live card's own breaks are held to these in hpane-title-breaks.browser.test.ts.
  it("a hyphen breaks before a digit only after a letter or digit; it breaks when it opens a word, and when doubled", () => {
    const linesOf = (title: string): string[] => {
      const spec = { ...STACK3, small_multiples: { pane_titles: { a: "A", b: title, c: "C" } } } as ChartSpec;
      const root = buildExportSvg(spec, stack3Rows());
      const panes = panesOf(root);
      const x = num(panes[1]!, "x") + Number(panes[1]!.dataset.marginLeft);
      expect(timelineTextWidth(title, 13, 700)).toBeGreaterThan(num(panes[1]!, "width") - Number(panes[1]!.dataset.marginLeft));
      return rootTexts(root).filter((t) => num(t, "x") === x).map((t) => t.textContent ?? "");
    };
    expect(linesOf("Rate-1234567890123456789012345678901234567890")).toEqual(["Rate-", "1234567890123456789012345678901234567890"]);
    expect(linesOf("(-1234567890123456789012345678901234567890)")).toEqual(["(-1234567890123456789012345678901234567890)"]);
    expect(linesOf("-Substitutionaftershiftingpurchasestowarduntariffed")).toEqual(["-", "Substitutionaftershiftingpurchasestowarduntariffed"]);
    expect(linesOf("Substitutionafter--shiftingpurchasestowarduntariffed")).toEqual([
      "Substitutionafter--",
      "shiftingpurchasestowarduntariffed",
    ]);
  });

  it("a vertical figure's export breaks the same title after a hyphen too, in a band one line taller", () => {
    const LONG = "Post-substitution-after-importers-shift-purchases-toward-untariffed-sources";
    const spec = {
      chartType: "line", title: "T", xAxisType: "numeric", data: "d.csv",
      columns: { x: "x", value: "y", series: "s", facet: "f" },
      small_multiples: { mode: "shared", columns: 3, pane_titles: { a: "Alpha", b: LONG, c: "Gamma" } },
    } as unknown as ChartSpec;
    const rows = rowsOf(["a", "b", "c"].flatMap((f) => [1, 2, 3].map((x) => ({ f, x: String(x), s: "A", y: String(x * 2) }))));
    const root = buildExportSvg(spec, rows);
    const panes = panesOf(root);
    // Precondition: wider than its column at the vertical titles' 11px.
    expect(timelineTextWidth(LONG, 11, 700)).toBeGreaterThan(num(panes[1]!, "width"));
    const parts = rootTexts(root).filter((t) => (t.textContent ?? "").length > 1 && LONG.includes(t.textContent!));
    expect(parts.map((t) => t.textContent)).toEqual(["Post-substitution-after-importers-shift-purchases-", "toward-untariffed-sources"]);
    expect(parts[0]!.getAttribute("font-size")).toBe("11");
    // The panes sit one title line (16px) lower than with a short title.
    const plain = buildExportSvg({ ...spec, small_multiples: { ...spec.small_multiples!, pane_titles: { a: "Alpha", b: "Beta", c: "Gamma" } } } as ChartSpec, rows);
    expect(panesOf(plain).map((p) => num(p, "y") + 16)).toEqual(panes.map((p) => num(p, "y")));
  });
});
