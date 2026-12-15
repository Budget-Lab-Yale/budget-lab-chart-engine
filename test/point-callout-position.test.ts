// @vitest-environment jsdom
//
// `annotations.points[].position` (above | below | left | right): a callout placed on one side of
// its point at the marker clearance auto-placement keeps (6.6px, the marker's radius plus 2), fixed
// like a pinned callout, held inside the plot frame, and never over its own marker. Geometry is read
// off the SVG Plot writes, on the live render and on the PNG export (buildExportSvg re-renders from
// the spec, so it is checked separately).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { validateChart } from "../src/spec/validate";
import { measuredLabelWidth } from "../src/engine/axes";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const rowsOf = (rs: Array<Record<string, string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]))) as unknown as TidyRow[];

const render = (spec: Record<string, unknown>, rows: TidyRow[], width = 507, height = 300): SVGSVGElement =>
  renderChart(spec as unknown as ChartSpec, rows, { document, width, height }).svg;

/** Live and export renders of one spec, each as its chart svg. */
const both = (spec: Record<string, unknown>, rows: TidyRow[]): Array<[Element, string]> => [
  [chartOf(render(spec, rows)), "live"],
  [chartOf(buildExportSvg(spec as unknown as ChartSpec, rows)), "export"],
];

const chartOf = (svg: Element): Element => svg.querySelector("svg.tblchart") ?? svg;

function translateOf(el: Element | null): [number, number] {
  const m = /translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/.exec(el?.getAttribute("transform") ?? "");
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
}
function offsetOf(el: Element | null): [number, number] {
  let x = 0;
  let y = 0;
  for (let e = el; e && e.tagName.toLowerCase() !== "svg"; e = e.parentElement) {
    const [dx, dy] = translateOf(e);
    x += dx;
    y += dy;
  }
  return [x, y];
}
const textsMatching = (svg: Element, re: RegExp): SVGTextElement[] =>
  [...svg.querySelectorAll("text")].filter((t) => re.test(t.textContent ?? "")) as SVGTextElement[];
const near = (a: number, b: number, tol: number, msg?: string): void => {
  expect(Math.abs(a - b), `${msg ?? ""} ${a} vs ${b}`).toBeLessThanOrEqual(tol);
};

function lineBaselines(t: Element): number[] {
  const fs = Number(t.parentElement?.getAttribute("font-size") ?? 11);
  const [, y0] = offsetOf(t);
  const spans = [...t.querySelectorAll("tspan")];
  if (!spans.length) {
    const y = t.getAttribute("y");
    return [y0 + (y?.endsWith("em") ? parseFloat(y) * fs : Number(y ?? 0))];
  }
  let y = y0;
  return spans.map((s) => {
    const a = s.getAttribute("y");
    const d = s.getAttribute("dy");
    if (a != null) y = y0 + parseFloat(a) * fs;
    if (d != null) y += parseFloat(d) * fs;
    return y;
  });
}

type Box = { x0: number; x1: number; y0: number; y1: number };
/** A callout's estimated glyph box (Figtree advances, the 600 weight ~3% wider), cap height to
 *  descender, from where Plot drew it. */
const glyphBox = (t: Element): Box => {
  const fs = Number(t.parentElement?.getAttribute("font-size") ?? 11);
  const spans = [...t.querySelectorAll("tspan")];
  const lines = spans.length ? spans.map((s) => s.textContent ?? "") : [t.textContent ?? ""];
  const ys = lineBaselines(t);
  const x = offsetOf(t)[0];
  const w = Math.max(...lines.map((l) => measuredLabelWidth(l, fs) * 1.03));
  const a = anchorOf(t);
  const x0 = a === "start" ? x : a === "end" ? x - w : x - w / 2;
  return { x0, x1: x0 + w, y0: ys[0]! - 0.71 * fs, y1: ys.at(-1)! + 0.21 * fs };
};
const anchorOf = (t: Element): string => t.parentElement?.getAttribute("text-anchor") ?? "middle";
const frameOf = (chart: Element) => {
  const n = (k: string) => Number(chart.getAttribute(k));
  return { left: n("data-margin-left"), right: n("width") - n("data-margin-right"), top: n("data-margin-top"), bottom: n("height") - n("data-margin-bottom") };
};
const inside = (b: Box, f: ReturnType<typeof frameOf>, msg: string): void => {
  expect(b.y0, `${msg} top`).toBeGreaterThanOrEqual(f.top - 0.6);
  expect(b.y1, `${msg} bottom`).toBeLessThanOrEqual(f.bottom + 0.6);
  expect(b.x0, `${msg} left`).toBeGreaterThanOrEqual(f.left - 0.6);
  expect(b.x1, `${msg} right`).toBeLessThanOrEqual(f.right + 0.6);
};
/** Every scatter marker's centre and radius, in svg px. */
const markers = (chart: Element): Array<{ x: number; y: number; r: number }> =>
  [...chart.querySelectorAll('g[aria-label="dot"] circle')].map((c) => {
    const [gx, gy] = offsetOf(c.parentElement);
    return { x: Number(c.getAttribute("cx")) + gx, y: Number(c.getAttribute("cy")) + gy, r: Number(c.getAttribute("r")) };
  });
/** Whether the box, grown by the 1.5px halo rim, meets the disk. */
const coversDisk = (b: Box, d: { x: number; y: number; r: number }): boolean => {
  const rim = 1.5;
  const cx = Math.min(Math.max(d.x, b.x0 - rim), b.x1 + rim);
  const cy = Math.min(Math.max(d.y, b.y0 - rim), b.y1 + rim);
  return Math.hypot(cx - d.x, cy - d.y) < d.r;
};
const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// A scatter whose corners fix the domain at [0, 10] on both axes, with interior points to label.
const PTS = rowsOf([
  { x: 0, y: 0, p: "corner0" },
  { x: 10, y: 10, p: "corner1" },
  { x: 2, y: 3, p: "pa" },
  { x: 4, y: 7, p: "pb" },
  { x: 6, y: 3, p: "pr" },
  { x: 8, y: 7, p: "pl" },
]);
const scatter = (points: Array<Record<string, unknown>>): Record<string, unknown> => ({
  chartType: "scatter",
  title: "t",
  xAxisType: "numeric",
  columns: { x: "x", value: "y", point_label: "p" },
  annotations: { points },
});
/** The marker of the row whose x,y are given (data units on the [0, 10] domain). */
const markerAt = (chart: Element, x: number, y: number) => {
  const f = frameOf(chart);
  const px = f.left + (x / 10) * (f.right - f.left);
  const py = f.bottom - (y / 10) * (f.bottom - f.top);
  const m = markers(chart).find((d) => Math.abs(d.x - px) < 2 && Math.abs(d.y - py) < 2);
  expect(m, `marker at ${x},${y}`).toBeDefined();
  return m!;
};

describe("validation", () => {
  const base = { chartType: "line", title: "t", xAxisType: "temporal", data: "d.csv", columns: { x: "time", value: "value" } };
  const errorsOf = (p: Record<string, unknown>): string[] => {
    const r = validateChart({ ...base, annotations: { points: [{ x: "2020", y: 1, label: "L" }, { x: "2021", y: 1, label: "M", ...p }] } });
    return r.valid ? [] : r.errors;
  };

  it("accepts each of the four positions", () => {
    for (const position of ["above", "below", "left", "right"]) expect(errorsOf({ position }), position).toEqual([]);
  });

  it("rejects any other value", () => {
    expect(errorsOf({ position: "top" }).join(" ")).toMatch(/position/);
  });

  it("rejects position with dx or dy, naming the entry", () => {
    for (const extra of [{ dx: 4 }, { dy: -4 }, { dx: 0, dy: 0 }]) {
      const errs = errorsOf({ position: "above", ...extra });
      expect(errs.length, JSON.stringify(extra)).toBe(1);
      expect(errs[0]).toMatch(/^annotations\.points\[1\]/);
      expect(errs[0]).toMatch(/position/);
      expect(errs[0]).toMatch(Object.keys(extra).length === 2 ? /dx.*dy|dy.*dx/ : new RegExp(Object.keys(extra)[0]!));
    }
  });
});

describe("each position sits on its side of the point at 6.6px, live and in the PNG export", () => {
  const spec = scatter([
    { point: "pa", label: "above", position: "above" },
    { point: "pb", label: "below", position: "below" },
    { point: "pr", label: "right", position: "right" },
    { point: "pl", label: "left", position: "left" },
  ]);

  it("above, below, right and left", () => {
    for (const [chart, where] of both(spec, PTS)) {
      const at = (label: string) => {
        const t = textsMatching(chart, new RegExp(`^${label}$`))[0]!;
        expect(t, `${where} ${label}`).toBeDefined();
        return { t, b: glyphBox(t) };
      };
      // above: centred over the point, its descender line 6.6px above the point's centre.
      {
        const m = markerAt(chart, 2, 3);
        const { t, b } = at("above");
        expect(anchorOf(t)).toBe("middle");
        near(m.y - b.y1, 6.6, 0.8, `${where} above gap`);
        near((b.x0 + b.x1) / 2, m.x, 0.8, `${where} above centred`);
      }
      // below: centred under it, its cap height 6.6px below.
      {
        const m = markerAt(chart, 4, 7);
        const { t, b } = at("below");
        expect(anchorOf(t)).toBe("middle");
        near(b.y0 - m.y, 6.6, 0.8, `${where} below gap`);
        near((b.x0 + b.x1) / 2, m.x, 0.8, `${where} below centred`);
      }
      // right: anchored by its left edge 6.6px right of the point, on the point's line.
      {
        const m = markerAt(chart, 6, 3);
        const { t, b } = at("right");
        expect(anchorOf(t)).toBe("start");
        near(b.x0 - m.x, 6.6, 0.8, `${where} right gap`);
        near(offsetOf(t)[1], m.y, 0.8, `${where} right vertical centre`);
      }
      // left: anchored by its right edge 6.6px left of the point.
      {
        const m = markerAt(chart, 8, 7);
        const { t, b } = at("left");
        expect(anchorOf(t)).toBe("end");
        near(m.x - b.x1, 6.6, 0.8, `${where} left gap`);
        near(offsetOf(t)[1], m.y, 0.8, `${where} left vertical centre`);
      }
      // None covers any marker (its own included), halo and all.
      for (const label of ["above", "below", "right", "left"]) {
        for (const m of markers(chart)) expect(coversDisk(at(label).b, m), `${where} ${label} covers a marker`).toBe(false);
      }
    }
  });

  it("a multi-line label keeps the 6.6px gap at its near edge", () => {
    const s = scatter([
      { point: "pa", label: "two\nlines up", position: "above" },
      { point: "pb", label: "two\nlines down", position: "below" },
    ]);
    for (const [chart, where] of both(s, PTS)) {
      const up = glyphBox(textsMatching(chart, /^two/)[0]!);
      const down = glyphBox(textsMatching(chart, /^two/)[1]!);
      near(markerAt(chart, 2, 3).y - up.y1, 6.6, 0.8, `${where} above`);
      near(down.y0 - markerAt(chart, 4, 7).y, 6.6, 0.8, `${where} below`);
    }
  });

  it("on a vertical bar chart it sits beside the bar's value like a pinned callout, outside the bar layout", () => {
    const bars = rowsOf(["A", "B", "C", "D"].map((c, i) => ({ c, v: [5, 8, 3, 6][i]! })));
    // Long enough that the bar layout would wrap it and lift it over the taller neighbours (B, D).
    const label = "A label long enough to span both neighbouring bars";
    const spec = { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: [{ x: "C", y: 3, label, position: "above" }] } };
    for (const [chart, where] of both(spec, bars)) {
      const rects = [...chart.querySelectorAll('g[aria-label="bar"] rect')].map((r) => {
        const [gx, gy] = offsetOf(r.parentElement);
        return { x: Number(r.getAttribute("x")) + gx, y: Number(r.getAttribute("y")) + gy, w: Number(r.getAttribute("width")) };
      });
      const c = rects[2]!;
      const t = textsMatching(chart, /^A label long/)[0]!;
      expect(t.querySelectorAll("tspan"), `${where} not wrapped`).toHaveLength(0);
      const b = glyphBox(t);
      near(c.y - b.y1, 6.6, 0.8, `${where} gap above the bar`);
      near((b.x0 + b.x1) / 2, c.x + c.w / 2, 0.8, `${where} centred on the bar`);
    }
  });
});

describe("the gap is measured from the marker drawn at the point, whatever its symbol", () => {
  // Shapes in MARKER_SYMBOLS order: circle, square, triangle, diamond, star.
  const SHAPED = rowsOf([
    { x: 0, y: 0, p: "corner0", s: "c", f: "A" },
    { x: 10, y: 10, p: "corner1", s: "c", f: "A" },
    { x: 1, y: 1, p: "sq", s: "q", f: "A" },
    { x: 2, y: 3, p: "tri", s: "t", f: "A" },
    { x: 4, y: 7, p: "star", s: "s", f: "A" },
    { x: 6, y: 3, p: "dia", s: "d", f: "A" },
    { x: 8, y: 7, p: "star2", s: "s", f: "A" },
    { x: 5, y: 5, p: "round", s: "c", f: "A" },
  ]);
  const points = [
    { point: "tri", label: "tri above", position: "above" },
    { point: "star", label: "star below", position: "below" },
    { point: "dia", label: "dia right", position: "right" },
    { point: "star2", label: "star left", position: "left" },
    { point: "round", label: "round above", position: "above" },
  ];
  const shaped = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...scatter(points),
    columns: { x: "x", value: "y", point_label: "p", shape: "s" },
    shape_order: ["c", "q", "t", "d", "s"],
    ...extra,
  });
  type Marker = { x: number; y: number; up: number; down: number; left: number; right: number };
  /** The symbol marker drawn nearest the point (x, y) in data units, with its path's reach. */
  const symbolAt = (chart: Element, x: number, y: number): Marker => {
    const f = frameOf(chart);
    const px = f.left + (x / 10) * (f.right - f.left);
    const py = f.bottom - (y / 10) * (f.bottom - f.top);
    const all = [...chart.querySelectorAll('g[aria-label="dot"] path')].map((el) => {
      const [gx, gy] = offsetOf(el);
      const pts = [...(el.getAttribute("d") ?? "").matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      return {
        x: gx, y: gy,
        up: Math.max(...pts.map((q) => -q[1]!)), down: Math.max(...pts.map((q) => q[1]!)),
        left: Math.max(...pts.map((q) => -q[0]!)), right: Math.max(...pts.map((q) => q[0]!)),
      };
    });
    const m = all.find((d) => Math.abs(d.x - px) < 2 && Math.abs(d.y - py) < 2);
    expect(m, `symbol at ${x},${y}`).toBeDefined();
    return m!;
  };
  /** Glyph edge to marker edge on the facing side, for each labelled shape. */
  const clearances = (chart: Element) => {
    const box = (re: RegExp) => glyphBox(textsMatching(chart, re)[0]!);
    const tri = symbolAt(chart, 2, 3);
    const star = symbolAt(chart, 4, 7);
    const dia = symbolAt(chart, 6, 3);
    const star2 = symbolAt(chart, 8, 7);
    const round = symbolAt(chart, 5, 5);
    return {
      tri: { gap: tri.y - tri.up - box(/^tri above$/).y1, m: tri, b: box(/^tri above$/) },
      star: { gap: box(/^star below$/).y0 - (star.y + star.down), m: star, b: box(/^star below$/) },
      dia: { gap: box(/^dia right$/).x0 - (dia.x + dia.right), m: dia, b: box(/^dia right$/) },
      star2: { gap: star2.x - star2.left - box(/^star left$/).x1, m: star2, b: box(/^star left$/) },
      round: { centre: round.y - box(/^round above$/).y1, m: round },
    };
  };
  const haloClear = (b: Box, m: Marker): boolean =>
    b.x0 - 1.5 >= m.x + m.right || b.x1 + 1.5 <= m.x - m.left || b.y0 - 1.5 >= m.y + m.down || b.y1 + 1.5 <= m.y - m.up;

  it("a triangle, star and diamond: 2px beyond the tip it faces, live and in the PNG export; a circle keeps 6.6", () => {
    for (const [chart, where] of both(shaped(), SHAPED)) {
      const c = clearances(chart);
      for (const k of ["tri", "star", "dia", "star2"] as const) {
        near(c[k].gap, 2, 0.8, `${where} ${k} glyphs 2px past its marker`);
        expect(haloClear(c[k].b, c[k].m), `${where} ${k} halo clear of its marker`).toBe(true);
      }
      // The tips reach past the 4.6px circle radius, so these gaps are wider than 6.6.
      expect(c.tri.m.up, `${where} triangle tip`).toBeGreaterThan(5);
      expect(c.star.m.down, `${where} star tip`).toBeGreaterThan(5);
      near(c.round.centre, 6.6, 0.8, `${where} circle`);
    }
  });

  it("in a small-multiples pane, at the pane's larger radius", () => {
    const single = clearances(chartOf(render(shaped(), SHAPED)));
    const rows = rowsOf([...SHAPED, ...SHAPED].map((r, i) => ({ ...(r as unknown as Record<string, string>), f: i < SHAPED.length ? "A" : "B" })));
    const spec = shaped({ columns: { x: "x", value: "y", point_label: "p", shape: "s", facet: "f" }, small_multiples: { columns: 2 }, annotations: { points: points.map((p) => ({ ...p, facet: "A" })) } });
    const pane = renderFigure(spec as unknown as ChartSpec, rows, { document, width: 800, gridWidth: 800, height: 320 }).panes[0]!.svg!;
    const c = clearances(chartOf(pane));
    for (const k of ["tri", "star", "dia", "star2"] as const) {
      near(c[k].gap, 2, 0.8, `pane ${k}`);
      expect(haloClear(c[k].b, c[k].m), `pane ${k} halo`).toBe(true);
    }
    expect(c.tri.m.up, "the pane draws a larger triangle").toBeGreaterThan(single.tri.m.up + 0.5);
  });

  it("a line's `points` markers and a dumbbell's dots count too", () => {
    // Series markers in MARKER_SYMBOLS order: a, circle; b, square; c, triangle.
    const lineRows = rowsOf(["a", "b", "c"].flatMap((s, k) => [2010, 2011, 2012].map((t) => ({ t, v: 10 + k * 10 + (t - 2010), s }))));
    const line = {
      chartType: "line", title: "t", xAxisType: "temporal", points: true, columns: { x: "t", value: "v", series: "s" }, yAxisPolicy: { min: 0, max: 50 },
      annotations: { points: [{ x: "2011", series: "c", label: "on c", position: "above" }, { x: "2011", series: "a", label: "on a", position: "below" }, { x: "2011", y: 11, label: "no series", position: "above" }] },
    };
    for (const [chart, where] of both(line, lineRows)) {
      const tris = [...chart.querySelectorAll('g[aria-label="dot"] path')].map((el) => {
        const [x, y] = offsetOf(el);
        const ys = [...(el.getAttribute("d") ?? "").matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)/g)].map((m) => Number(m[2]));
        return { x, y, up: Math.max(...ys.map((v) => -v)) };
      });
      const label = glyphBox(textsMatching(chart, /^on c$/)[0]!);
      const cx = (label.x0 + label.x1) / 2;
      const m = tris.filter((d) => Math.abs(d.x - cx) < 1).sort((p, q) => p.y - q.y)[0]!; // series c: the top line
      expect(m.up, `${where} a triangle`).toBeGreaterThan(4);
      near(m.y - m.up - label.y1, 2, 0.8, `${where} 2px above the triangle's tip`);
      // A circle marker smaller than the scatter one keeps 6.6 from its centre.
      const below = glyphBox(textsMatching(chart, /^on a$/)[0]!);
      const ma = tris.filter((d) => Math.abs(d.x - cx) < 1).sort((p, q) => q.y - p.y)[0]!;
      near(below.y0 - ma.y, 6.6, 0.8, `${where} 6.6 below the small circle`);
      // No row or series named: the widest symbol drawn (the triangle) decides, on series a's circle.
      const free = glyphBox(textsMatching(chart, /^no series$/)[0]!);
      const fx = (free.x0 + free.x1) / 2;
      const under = tris.filter((d) => Math.abs(d.x - fx) < 1).sort((p, q) => q.y - p.y)[0]!;
      near(under.y - free.y1, m.up + 2, 0.8, `${where} the triangle's reach on a circle`);
    }
    const db = rowsOf([{ c: "A", v: 10, s: "x" }, { c: "A", v: 30, s: "y" }, { c: "B", v: 12, s: "x" }, { c: "B", v: 20, s: "y" }]);
    const dumbbell = {
      chartType: "dumbbell", orientation: "vertical", title: "t", xAxisType: "categorical", dot_radius: 8, columns: { category: "c", value: "v", series: "s" },
      annotations: { points: [{ x: "B", y: 20, label: "big dot", position: "above" }] },
    };
    for (const [chart, where] of both(dumbbell, db)) {
      const dots = [...chart.querySelectorAll('g[aria-label="dot"] circle')].map((c) => {
        const [gx, gy] = offsetOf(c.parentElement);
        return { x: Number(c.getAttribute("cx")) + gx, y: Number(c.getAttribute("cy")) + gy, r: Number(c.getAttribute("r")) };
      });
      const b = glyphBox(textsMatching(chart, /^big dot$/)[0]!);
      const cx = (b.x0 + b.x1) / 2;
      const d = dots.filter((q) => Math.abs(q.x - cx) < 1 && q.y > b.y1).sort((p, q) => p.y - q.y)[0]!;
      expect(d.r).toBe(8);
      near(d.y - b.y1, 10, 0.8, `${where} 2px beyond the 8px dot`);
    }
  });

  it("the opposite-side rule reads the symbol's reach: a star a held label would graze takes the other side", () => {
    // Put a star just high enough above the frame's bottom edge that its `below` label is held up
    // 1.5px: the glyphs still clear the tip, the halo does not, though it clears a 4.6px circle.
    const probe = chartOf(render(shaped(), SHAPED));
    const f = frameOf(probe);
    const down = symbolAt(probe, 4, 7).down;
    const py = f.bottom - (0.71 + 0.21) * 11 - 2 - down;
    const yv = ((f.bottom - py) / (f.bottom - f.top)) * 10;
    const rows = rowsOf([...(SHAPED as unknown as Array<Record<string, string>>), { x: "5", y: String(yv), p: "low", s: "s", f: "A" }]);
    const spec = { ...shaped(), annotations: { points: [{ point: "low", label: "low star", position: "below" }] } };
    const chart = chartOf(render(spec, rows));
    const m = symbolAt(chart, 5, yv);
    const b = glyphBox(textsMatching(chart, /^low star$/)[0]!);
    near(m.y - m.up - b.y1, 2, 0.8, "above its star instead");
    expect(haloClear(b, m)).toBe(true);
  });
});

describe("a position callout is fixed: auto-placed callouts avoid it", () => {
  it("an auto label that would sit on it moves; the position label stays on its side", () => {
    // pa's auto label sits 6px above (3, 3); a `right` callout on pq, just left of it, lies there.
    const rows = rowsOf([
      { x: 0, y: 0, p: "corner0" },
      { x: 10, y: 10, p: "corner1" },
      { x: 3, y: 3, p: "pa" },
      { x: 1.6, y: 3.2, p: "pq" },
    ]);
    const auto = { point: "pa", label: "Auto label" };
    const alone = glyphBox(textsMatching(chartOf(render(scatter([auto]), rows)), /^Auto label$/)[0]!);
    for (const [chart, where] of both(scatter([auto, { point: "pq", label: "Position label", position: "right" }]), rows)) {
      const pos = glyphBox(textsMatching(chart, /^Position label$/)[0]!);
      const a = glyphBox(textsMatching(chart, /^Auto label$/)[0]!);
      expect(overlaps(pos, a), `${where} overlap`).toBe(false);
      if (where === "live") {
        expect(overlaps(pos, alone), "the auto label's default spot is under the position label").toBe(true);
        expect(Math.abs(a.y0 - alone.y0), "the auto label moved").toBeGreaterThan(1);
      }
      const m = markerAt(chart, 1.6, 3.2);
      near(pos.x0 - m.x, 6.6, 0.8, `${where} position label still on its side`);
    }
  });
});

describe("a position callout is exempt from the marker clearance, as a pinned one is", () => {
  it("it stays on its side over another callout's marker", () => {
    // pq's `right` label runs over pa's marker, 0.4 units to its right on the same line.
    const rows = rowsOf([{ x: 0, y: 0, p: "corner0" }, { x: 10, y: 10, p: "corner1" }, { x: 3, y: 3, p: "pa" }, { x: 2.6, y: 3, p: "pq" }]);
    const spec = scatter([{ point: "pa", label: "A" }, { point: "pq", label: "Position label", position: "right" }]);
    for (const [chart, where] of both(spec, rows)) {
      const b = glyphBox(textsMatching(chart, /^Position label$/)[0]!);
      const m = markerAt(chart, 2.6, 3);
      expect(coversDisk(b, markerAt(chart, 3, 3)), `${where} over pa's marker`).toBe(true);
      near(b.x0 - m.x, 6.6, 0.8, `${where} still at its gap`);
      near(offsetOf(textsMatching(chart, /^Position label$/)[0]!)[1], m.y, 0.8, `${where} still on its line`);
    }
  });
});

describe("the frame hold keeps a position callout inside the plot, off its own marker", () => {
  it("held sideways by the least distance: `above` on the rightmost point stays above it", () => {
    const rows = rowsOf([{ x: 0, y: 0, p: "corner0" }, { x: 10, y: 8, p: "corner1" }, { x: 5, y: 10, p: "top" }]);
    for (const [chart, where] of both(scatter([{ point: "corner1", label: "A long label on the corner", position: "above" }]), rows)) {
      const f = frameOf(chart);
      const m = markerAt(chart, 10, 8);
      const b = glyphBox(textsMatching(chart, /^A long label/)[0]!);
      inside(b, f, where);
      near(f.right - b.x1, 1.5, 1, `${where} least shift: on the right edge, halo inside`);
      near(m.y - b.y1, 6.6, 0.8, `${where} still above, at the gap`);
      expect(coversDisk(b, m), `${where} covers its marker`).toBe(false);
    }
  });

  it("where holding it on its side would cover its marker, it takes the opposite side", () => {
    // `below` on a point on the frame's bottom edge, `right` on one on its right edge.
    const rows = rowsOf([{ x: 0, y: 0, p: "corner0" }, { x: 10, y: 10, p: "corner1" }, { x: 5, y: 0, p: "floor" }, { x: 10, y: 5, p: "wall" }]);
    const spec = scatter([
      { point: "floor", label: "floor label", position: "below" },
      { point: "wall", label: "wall label", position: "right" },
    ]);
    for (const [chart, where] of both(spec, rows)) {
      const f = frameOf(chart);
      const floor = glyphBox(textsMatching(chart, /^floor label$/)[0]!);
      const wall = textsMatching(chart, /^wall label$/)[0]!;
      const wb = glyphBox(wall);
      const mf = markerAt(chart, 5, 0);
      const mw = markerAt(chart, 10, 5);
      inside(floor, f, `${where} floor`);
      inside(wb, f, `${where} wall`);
      near(mf.y - floor.y1, 6.6, 0.8, `${where} floor label above its point`);
      expect(anchorOf(wall)).toBe("end");
      near(mw.x - wb.x1, 6.6, 0.8, `${where} wall label left of its point`);
      expect(coversDisk(floor, mf)).toBe(false);
      expect(coversDisk(wb, mw)).toBe(false);
    }
  });
});

describe("leaders follow the pinned rules", () => {
  const leaderPath = (chart: Element) => chart.querySelector('g[aria-label="arrow"] path');

  it("at the gap a connector has no room for a shaft and draws none", () => {
    const spec = scatter(["above", "below", "left", "right"].map((position, i) => ({ point: ["pa", "pb", "pr", "pl"][i], label: position, position, connector: true })));
    for (const [chart, where] of both(spec, PTS)) expect(leaderPath(chart), where).toBeNull();
  });

  it("one the hold moved far from its point draws its leader, as a pinned callout does", () => {
    const rows = rowsOf([{ x: 0, y: 0, p: "corner0" }, { x: 10, y: 8, p: "corner1" }, { x: 5, y: 10, p: "top" }]);
    const spec = scatter([{ point: "corner1", label: "A long label on the corner", position: "above", connector: true }]);
    for (const [chart, where] of both(spec, rows)) expect(leaderPath(chart), where).not.toBeNull();
    // The same label auto-placed (no position), only held, draws none.
    const auto = scatter([{ point: "corner1", label: "A long label on the corner", connector: true }]);
    expect(leaderPath(chartOf(render(auto, rows)))).toBeNull();
  });
});

describe("where point callouts are not drawn", () => {
  const cat = rowsOf([{ c: "A", v: 10, s: "x", f: "p" }, { c: "B", v: 20, s: "x", f: "p" }, { c: "A", v: 5, s: "y", f: "q" }, { c: "B", v: 8, s: "y", f: "q" }]);
  const one = rowsOf([{ c: "A", v: 10 }, { c: "B", v: 20 }]);
  const kinds = [{ position: "right" }, { dx: 10, dy: 5 }, {}];
  const drawn = (spec: Record<string, unknown>, rows: TidyRow[], figure = false): number[] => {
    if (figure) {
      return renderFigure(spec as unknown as ChartSpec, rows, { document, width: 600, gridWidth: 600, height: 300 }).panes.map((p) => textsMatching(p.svg!, /^Callout$/).length);
    }
    return both(spec, rows).map(([chart]) => textsMatching(chart, /^Callout$/).length);
  };
  const withCallout = (s: Record<string, unknown>, k: Record<string, unknown>) => ({ title: "t", xAxisType: "categorical", ...s, annotations: { points: [{ x: "B", y: 20, label: "Callout", ...k }] } });

  it("a horizontal bar, stacked or dumbbell (horizontal panes included) and horizontal grouped bars draw none, however placed", () => {
    const none: Array<[string, Record<string, unknown>, TidyRow[], boolean?]> = [
      ["horizontal bar", { chartType: "bar", orientation: "horizontal", columns: { x: "c", value: "v" } }, one],
      ["horizontal stacked", { chartType: "stacked", orientation: "horizontal", columns: { x: "c", value: "v", series: "s" } }, cat],
      ["dumbbell (horizontal by default)", { chartType: "dumbbell", columns: { category: "c", value: "v", series: "s" } }, cat],
      ["horizontal panes", { chartType: "bar", orientation: "horizontal", columns: { x: "c", value: "v", facet: "f" } }, cat, true],
      ["horizontal grouped bars", { chartType: "bar", orientation: "horizontal", columns: { x: "c", value: "v", series: "s" } }, cat],
    ];
    for (const [name, s, rows, fig] of none) {
      for (const k of kinds) expect(drawn(withCallout(s, k), rows, fig), `${name} ${JSON.stringify(k)}`).toEqual([0, 0]);
    }
    // Control: the vertical forms draw it, grouped bars included (centred on the group without `series`).
    for (const [name, s, rows] of [
      ["bar", { chartType: "bar", columns: { x: "c", value: "v" } }, one],
      ["stacked", { chartType: "stacked", columns: { x: "c", value: "v", series: "s" } }, cat],
      ["vertical dumbbell", { chartType: "dumbbell", orientation: "vertical", columns: { category: "c", value: "v", series: "s" } }, cat],
      ["grouped bars", { chartType: "bar", columns: { x: "c", value: "v", series: "s" } }, cat],
    ] as Array<[string, Record<string, unknown>, TidyRow[]]>) {
      for (const k of kinds) expect(drawn(withCallout(s, k), rows), `${name} ${JSON.stringify(k)}`).toEqual([1, 1]);
    }
  });

  it("a timeline, treemap or statemap rejects annotations", () => {
    const ann = { annotations: { points: [{ x: "A", y: 1, label: "Callout" }] } };
    for (const s of [
      { chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv", columns: { x: "date", label: "title" } },
      { chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv", columns: { x: "category", value: "amount" } },
      { chartType: "statemap", title: "T", data: "d.csv" },
    ]) {
      const r = validateChart({ ...s, ...ann });
      expect(r.valid, s.chartType).toBe(false);
      expect(r.valid ? "" : r.errors.join(" "), s.chartType).toMatch(/annotations/);
      expect(validateChart(s).valid, `${s.chartType} without annotations`).toBe(true);
    }
  });
});
