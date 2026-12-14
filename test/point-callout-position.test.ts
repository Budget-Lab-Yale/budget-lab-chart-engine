// @vitest-environment jsdom
//
// `annotations.points[].position` (above | below | left | right): a callout placed on one side of
// its point at the marker clearance auto-placement keeps (6.6px, the marker's radius plus 2), fixed
// like a pinned callout, held inside the plot frame, and never over its own marker. Geometry is read
// off the SVG Plot writes, on the live render and on the PNG export (buildExportSvg re-renders from
// the spec, so it is checked separately).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart } from "../src/engine/index";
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

describe("horizontal charts", () => {
  it("draw no point callout, positioned or pinned, as before", () => {
    const rows = rowsOf([{ c: "A", v: 10 }, { c: "B", v: 20 }]);
    for (const p of [{ position: "right" }, { dx: 10, dy: 5 }]) {
      const spec = { chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: [{ x: "B", y: 20, label: "Callout", ...p }] } };
      for (const [chart, where] of both(spec, rows)) expect(textsMatching(chart, /^Callout$/), `${where} ${JSON.stringify(p)}`).toHaveLength(0);
    }
  });
});
