// @vitest-environment jsdom
//
// Annotation defects from the IRS Data Book inventory (O28, O31/D3, D10, D2), each pinned on the
// live render and on the PNG export (buildExportSvg re-renders from the spec, so it is checked
// separately). Geometry is read off the SVG Plot writes: a mark's <g> carries its dx/dy (and a band
// scale's half-bandwidth) as a translate, each <text>/<rect>/<line> its own position.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { validateChart } from "../src/spec/validate";
import { edgeLabelWidth, FRAME_LABEL_EDGE_PAD } from "../src/engine/annotation-paint";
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

/** translate(x, y) of an element's own transform attribute, or [0, 0]. */
function translateOf(el: Element | null): [number, number] {
  const m = /translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/.exec(el?.getAttribute("transform") ?? "");
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
}

/** The sum of the translates on `el` and every ancestor below the svg (a facet adds a level). */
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

/** A <text>'s anchor point in svg px. */
const textPoint = (t: Element): [number, number] => offsetOf(t);

/** |a - b| <= tol: Plot shifts a mark's group by half a pixel for crisp strokes, so positions read
 *  off two different marks agree to within that. */
const near = (a: number, b: number, tol = 0.6): void => {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
};

const textsMatching = (svg: Element, re: RegExp): SVGTextElement[] =>
  [...svg.querySelectorAll("text")].filter((t) => re.test(t.textContent ?? "")) as SVGTextElement[];

/** The baseline y (svg px) of every line of a multi-line Plot text, from its tspans' em offsets. */
function lineBaselines(t: Element): number[] {
  const fs = Number(t.parentElement?.getAttribute("font-size") ?? 11);
  const [, y0] = textPoint(t);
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

// ---------------------------------------------------------------------------------------------
// O28: an xAxis marker on a categorical axis
// ---------------------------------------------------------------------------------------------
describe("O28: xAxis markers on a categorical axis", () => {
  const years = ["1995", "1996", "1997", "1998"];
  const rows = rowsOf(years.map((y, i) => ({ time: y, value: i + 1 })));
  const base = { chartType: "bar", xAxisType: "categorical", title: "t", columns: { x: "time", value: "value" } };

  /** The x (svg px) of every rule an xAxis marker drew: Plot writes a ruleX as <line x1=x2>. */
  const markerRuleXs = (svg: Element, color: string): number[] =>
    [...svg.querySelectorAll('g[aria-label="rule"] line')]
      .filter((l) => l.closest("[stroke]")?.getAttribute("stroke")?.toUpperCase() === color.toUpperCase())
      .map((l) => Number(l.getAttribute("x1")) + offsetOf(l.parentElement)[0]);

  it("E2: draws the rule at the centre of the category's bar, with its label", () => {
    const spec = { ...base, annotations: { xAxis: [{ x: "1996", label: "Law", color: "#A63D40" }] } };
    for (const svg of [render(spec, rows), buildExportSvg(spec as unknown as ChartSpec, rows)]) {
      const bars = [...svg.querySelectorAll('g[aria-label="bar"] rect')].map((r) => ({
        x: Number(r.getAttribute("x")) + translateOf(r.parentElement)[0],
        w: Number(r.getAttribute("width")),
      }));
      expect(bars).toHaveLength(4);
      const xs = markerRuleXs(svg, "#A63D40");
      expect(xs).toHaveLength(1);
      near(xs[0]!, bars[1]!.x + bars[1]!.w / 2);
      const label = textsMatching(svg, /^Law$/);
      expect(label).toHaveLength(1);
      expect(textPoint(label[0]!)[0]).toBeGreaterThan(xs[0]!); // labelSide right: just right of the line
    }
  });

  it("on a categorical line it draws at the category's point, where its axis label is centred", () => {
    const spec = { ...base, chartType: "line", annotations: { xAxis: [{ x: "1997", label: "L", color: "#A63D40" }] } };
    const svg = render(spec, rows);
    const xs = markerRuleXs(svg, "#A63D40");
    expect(xs).toHaveLength(1);
    const tick = textsMatching(svg, /^1997$/)[0]!;
    near(xs[0]!, textPoint(tick)[0]);
  });

  it("on grouped bars it draws at the centre of the category's group", () => {
    const grouped = rowsOf(years.flatMap((y, i) => [{ time: y, s: "a", value: i + 1 }, { time: y, s: "b", value: i + 2 }]));
    const spec = { ...base, columns: { x: "time", value: "value", series: "s" }, annotations: { xAxis: [{ x: "1998", label: "L", color: "#A63D40" }] } };
    const svg = render(spec, grouped);
    const xs = markerRuleXs(svg, "#A63D40");
    expect(xs).toHaveLength(1);
    const tick = textsMatching(svg, /^1998$/)[0]!;
    near(xs[0]!, textPoint(tick)[0]);
  });

  it("a label near the right edge stays inside the svg", () => {
    const spec = { ...base, annotations: { xAxis: [{ x: "1998", label: "A long reference line label here" }] } };
    const svg = render(spec, rows);
    const t = textsMatching(svg, /long reference/)[0]!;
    // Moved to the left of its line (anchor end), so it ends at its line, inside the svg.
    expect(t.parentElement?.getAttribute("text-anchor")).toBe("end");
  });

  it("a value not among the categories is a validation error", () => {
    const spec = { ...base, data: "d.csv", annotations: { xAxis: [{ x: "2001", label: "L" }] } };
    const r = validateChart(spec, rows);
    expect(r.valid).toBe(false);
    expect(r.errors.join("\n")).toMatch(/annotations\.xAxis\[0\]\.x names category "2001" not found in x column "time"/);
    const legacy = { ...base, data: "d.csv", xAxisPolicy: { markers: [{ x: "1996" }, { x: 1999 }] } };
    expect(validateChart(legacy, rows).errors.join("\n")).toMatch(/xAxisPolicy\.markers\[1\]\.x names category "1999"/);
    expect(validateChart({ ...base, data: "d.csv", annotations: { xAxis: [{ x: 1996, label: "L" }] } }, rows).valid).toBe(true);
  });

  it("is not checked where x is the value axis (horizontal bars) or the axis is not categorical", () => {
    const hbar = { ...base, data: "d.csv", orientation: "horizontal", annotations: { xAxis: [{ x: "2.5", label: "Avg" }] } };
    expect(validateChart(hbar, rows).valid).toBe(true);
    const line = { ...base, chartType: "line", xAxisType: "temporal", data: "d.csv", annotations: { xAxis: [{ x: "2001", label: "L" }] } };
    expect(validateChart(line, rows).valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// O31 / D3: callouts on a bar chart
// ---------------------------------------------------------------------------------------------
describe("O31/D3: bar-chart callouts sit clear of their bar", () => {
  const rows = rowsOf(Array.from({ length: 12 }, (_, i) => ({ time: String(2010 + i), value: i === 6 ? 120 : i === 3 ? -40 : 50 + i })));
  const base = { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "time", value: "value" } };
  const barOf = (svg: Element, i: number) => {
    const r = [...svg.querySelectorAll('g[aria-label="bar"] rect')][i]!;
    const [gx, gy] = translateOf(r.parentElement);
    const x = Number(r.getAttribute("x")) + gx;
    const y = Number(r.getAttribute("y")) + gy;
    return { x, y, w: Number(r.getAttribute("width")), bottom: y + Number(r.getAttribute("height")) };
  };

  it("C4b: every line of a wrapped callout on a positive bar is above the bar, its last 8px above", () => {
    const spec = { ...base, annotations: { points: [{ x: "2016", y: 120, label: "FY2016: +19.0%, COVID-19 funds and more words", maxWidth: 130 }] } };
    for (const svg of [render(spec, rows), buildExportSvg(spec as unknown as ChartSpec, rows)]) {
      const bar = barOf(svg, 6);
      const t = textsMatching(svg, /COVID/)[0]!;
      const lines = lineBaselines(t);
      expect(lines).toHaveLength(3);
      for (const b of lines) expect(b).toBeLessThan(bar.y);
      // The last line's baseline sits 8px above the bar's end (Plot's lineAnchor "bottom").
      near(bar.y - lines[2]!, 8);
      near(textPoint(t)[0], bar.x + bar.w / 2);
    }
  });

  it("a callout on a negative bar sits 16px below its end, every line under it", () => {
    const spec = { ...base, annotations: { points: [{ x: "2013", y: -40, label: "FY2013: down sharply this year", maxWidth: 90 }] } };
    const svg = render(spec, rows);
    const bar = barOf(svg, 3);
    const t = textsMatching(svg, /^FY2013/)[0]!;
    expect(t.parentElement?.getAttribute("dy") ?? "").toBe("");
    const fs = Number(t.parentElement?.getAttribute("font-size"));
    const lines = lineBaselines(t);
    expect(lines.length).toBeGreaterThan(1);
    // lineAnchor "top": the first line's top (baseline less one cap height, 0.71em) is 16px below.
    near(lines[0]! - 0.71 * fs - bar.bottom, 16);
    for (const b of lines) expect(b - 0.71 * fs).toBeGreaterThan(bar.bottom);
  });

  it("a callout within 40px of the frame's left or right edge is anchored inward", () => {
    const spec = { ...base, annotations: { points: [{ x: "2010", y: 50, label: "First year" }, { x: "2021", y: 61, label: "Last year" }, { x: "2015", y: 55, label: "Middle" }] } };
    const svg = render(spec, rows);
    expect(textsMatching(svg, /^First year$/)[0]!.parentElement?.getAttribute("text-anchor")).toBe("start");
    expect(textsMatching(svg, /^Last year$/)[0]!.parentElement?.getAttribute("text-anchor")).toBe("end");
    expect(textsMatching(svg, /^Middle$/)[0]!.parentElement?.getAttribute("text-anchor")).toBeNull();
  });

  it("an explicit dy or dx still wins", () => {
    const spec = { ...base, annotations: { points: [{ x: "2016", y: 120, label: "Pinned", dy: 20 }, { x: "2010", y: 50, label: "Edge", dx: 0 }] } };
    const svg = render(spec, rows);
    const t = textsMatching(svg, /^Pinned$/)[0]!;
    const bar = barOf(svg, 6);
    // dy 20 (+ = up) with the default middle line anchor: centred 20px above the point.
    near(bar.y - textPoint(t)[1], 20);
    expect(t.getAttribute("y")).toBe("0.32em");
    // dx 0 on the first bar: centred as written, not anchored inward; its dy is still the bar rule's.
    const edge = textsMatching(svg, /^Edge$/)[0]!;
    expect(edge.parentElement?.getAttribute("text-anchor")).toBeNull();
    near(barOf(svg, 0).y - textPoint(edge)[1], 8);
  });

  it("applies to a stacked chart too", () => {
    const stacked = rowsOf(["A", "B", "C"].flatMap((c) => [{ c, s: "x", v: c === "B" ? 15 : 10 }, { c, s: "y", v: 5 }])); // B tallest: 20
    const spec = { chartType: "stacked", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", series: "s" }, annotations: { points: [{ x: "B", y: 20, label: "Top of the stack, wrapped", maxWidth: 60 }] } };
    const svg = render(spec, stacked);
    const t = textsMatching(svg, /^Top of/)[0]!;
    const lines = lineBaselines(t);
    expect(lines.length).toBeGreaterThan(1);
    const top = Math.min(...[...svg.querySelectorAll('g[aria-label="bar"] rect')].map((r) => Number(r.getAttribute("y")) + offsetOf(r.parentElement)[1]));
    near(top - lines.at(-1)!, 8);
  });

  it("on a reversed value axis a positive bar grows down, so its callout sits 16px below its end", () => {
    const rev = rowsOf(Array.from({ length: 6 }, (_, i) => ({ c: String(2010 + i), v: 20 + i * 10 })));
    const spec = {
      chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, yAxisPolicy: { min: 100, max: 0 },
      annotations: { points: [{ x: "2013", y: 50, label: "A wrapped callout on a reversed axis", maxWidth: 80 }] },
    };
    for (const svg of [render(spec, rev), buildExportSvg(spec as unknown as ChartSpec, rev)]) {
      const bar = barOf(svg, 3);
      expect(bar.y).toBeLessThan(bar.bottom - 50); // hangs from the top
      const t = textsMatching(svg, /^A wrapped/)[0]!;
      const fs = Number(t.parentElement?.getAttribute("font-size"));
      const lines = lineBaselines(t);
      expect(lines.length).toBeGreaterThan(1);
      near(lines[0]! - 0.71 * fs - bar.bottom, 16);
      for (const b of lines) expect(b - 0.71 * fs).toBeGreaterThan(bar.bottom);
    }
  });

  describe("a wrapped callout on a bar reaching the axis top raises the axis", () => {
    const tall = rowsOf(Array.from({ length: 8 }, (_, i) => ({ c: `FY${2014 + i}`, v: i === 5 ? 95 : 40 + i })));
    const callout = { x: "FY2019", y: 95, label: "FY2019: +19.0%, COVID-19 funds and more", maxWidth: 100 };
    const spec = { ...base, columns: { x: "c", value: "v" }, annotations: { points: [callout] } };
    const topTick = (svg: Element): number => Math.max(...[...svg.querySelectorAll("g.tbl-y-tick-label text")].map((t) => Number(t.textContent)));

    it("every line stays inside the svg, live and in the PNG export", () => {
      const plain = render({ ...base, columns: { x: "c", value: "v" } }, tall);
      expect(topTick(plain)).toBe(100);
      // At 300px tall the label would start above the svg, so the axis rises (to 120). The export is
      // 750px tall: there it fits under the plain axis, which stays at 100.
      for (const [svg, raised] of [[render(spec, tall), true], [buildExportSvg(spec as unknown as ChartSpec, tall), false]] as const) {
        const t = textsMatching(svg, /^FY2019:/)[0]!;
        const fs = Number(t.parentElement?.getAttribute("font-size"));
        const lines = lineBaselines(t);
        expect(lines.length).toBe(3);
        expect(lines[0]! - 0.71 * fs).toBeGreaterThanOrEqual(0);
        expect(topTick(svg)).toBe(raised ? 120 : 100);
        // Still clear of its bar, 8px above it.
        near(barOf(svg, 5).y - lines[2]!, 8);
      }
    });

    it("in a shared-mode figure the shared axis rises, so the label fits in its pane and every pane keeps one axis", () => {
      const fr = rowsOf(["A", "B"].flatMap((f) => Array.from({ length: 6 }, (_, i) => ({ f, c: `FY${2014 + i}`, v: f === "A" && i === 3 ? 95 : 40 + i }))));
      const fbase = { ...base, columns: { x: "c", value: "v", facet: "f" }, small_multiples: { columns: 2, mode: "shared" } };
      const fspec = { ...fbase, annotations: { points: [{ x: "FY2017", y: 95, label: "FY2017: +19.0%, COVID-19 funds and more", maxWidth: 80, facet: "A" }] } };
      const tops = (s: Record<string, unknown>) =>
        renderFigure(s as unknown as ChartSpec, fr, { document, width: 507, gridWidth: 507, height: 300 }).panes.map(
          (p) => (p.svg as unknown as { scale: (n: string) => { domain: number[] } }).scale("y").domain[1],
        );
      expect(tops(fbase)).toEqual([100, 100]);
      expect(tops(fspec)).toEqual([120, 120]);
      const pane = renderFigure(fspec as unknown as ChartSpec, fr, { document, width: 507, gridWidth: 507, height: 300 }).panes[0]!.svg!;
      const t = textsMatching(pane, /^FY2017:/)[0]!;
      expect(lineBaselines(t)[0]! - 0.71 * Number(t.parentElement?.getAttribute("font-size"))).toBeGreaterThanOrEqual(0);
      expect(topTick(buildExportSvg(fspec as unknown as ChartSpec, fr))).toBe(120);
    });

    it("does not raise a top pinned by yAxisPolicy.max", () => {
      expect(topTick(render({ ...spec, yAxisPolicy: { max: 100 } }, tall))).toBe(100);
    });

    it("does not raise the axis for a one-line callout, which always fits", () => {
      const one = { ...spec, annotations: { points: [{ x: "FY2019", y: 95, label: "+19.0%" }] } };
      expect(topTick(render(one, tall))).toBe(100);
    });
  });

  it("a line chart's callout keeps its default placement", () => {
    const lineRows = rowsOf(Array.from({ length: 6 }, (_, i) => ({ time: String(2010 + i), value: 10 + i })));
    const spec = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, annotations: { points: [{ x: "2012", y: 12, label: "Here" }] } };
    const t = textsMatching(render(spec, lineRows), /^Here$/)[0]!;
    expect(t.parentElement?.getAttribute("transform")).toMatch(/translate\(0\.5,-5\.5\)/);
  });
});

// ---------------------------------------------------------------------------------------------
// D10: a tick label under a callout is hidden
// ---------------------------------------------------------------------------------------------
describe("D10: tick labels under a callout are hidden", () => {
  const rows = rowsOf(Array.from({ length: 12 }, (_, i) => ({ time: String(2010 + i), value: i === 8 ? 0 : 50 + i })));
  const base = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, yAxisPolicy: { min: 0 } };
  const hidden = (svg: Element, re: RegExp) => textsMatching(svg, re).filter((t) => t.getAttribute("fill-opacity") === "0").map((t) => t.textContent);

  it("hides the year labels a low-point callout sits on, and only those", () => {
    // The Data Book's 6-3 case: a callout placed under the low point lands on the year labels.
    const spec = { ...base, annotations: { points: [{ x: "2018", y: 0, label: "FY2018: 73,519 (-21,192)", dy: -14 }] } };
    const live = render(spec, rows);
    expect(hidden(live, /^20\d\d$/)).toEqual(["2017", "2018", "2019"]);
    expect(textsMatching(live, /^FY2018/)[0]!.getAttribute("fill-opacity")).toBeNull();
    // The export draws wider, so the callout spans fewer years; the one under it is hidden there too.
    expect(hidden(buildExportSvg(spec as unknown as ChartSpec, rows), /^20\d\d$/)).toEqual(["2018"]);
  });

  it("hides a y tick label a callout covers", () => {
    const spec = { ...base, annotations: { points: [{ x: "2010", y: 30, label: "Starting level, 2010", dx: -40, dy: 0 }] } };
    const svg = render(spec, rows);
    expect(hidden(svg, /^\d+$/)).toEqual(["30"]);
  });

  it("hides a rotated category label a callout covers, and not its neighbours", () => {
    const cats = ["Agriculture and forestry", "Mining and quarrying", "Utilities and power", "Construction trades", "Manufacturing goods", "Wholesale trade", "Retail trade", "Transportation", "Information services", "Finance and insurance"];
    const r = rowsOf(cats.map((c, i) => ({ c, v: 10 + i })));
    const spec = {
      chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" },
      // y 0 is the frame bottom; 30px under it is the rotated labels' band.
      annotations: { points: [{ x: "Wholesale trade", y: 0, label: "Note", dy: -30 }] },
    };
    const svg = render(spec, r, 400);
    expect(textsMatching(svg, /Manufacturing goods/)[0]!.getAttribute("transform")).toMatch(/rotate\(-45\)/);
    expect(hidden(svg, /\w \w/)).toEqual(["Manufacturing goods"]);
  });

  it("leaves every tick label alone when no callout meets one", () => {
    const spec = { ...base, annotations: { points: [{ x: "2014", y: 54, label: "Clear of the axes" }] } };
    const svg = render(spec, rows);
    expect(svg.querySelectorAll('text[fill-opacity="0"]')).toHaveLength(0);
  });

  it("hides a category label a callout is placed on", () => {
    const barRows = rowsOf(["A", "B", "C", "D"].map((c, i) => ({ c, v: i === 1 ? -50 : 20 + i })));
    const spec = {
      chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" },
      annotations: { points: [{ x: "B", y: -60, label: "Deepest", dy: -12 }] }, // -60: the frame bottom
    };
    const svg = render(spec, barRows);
    expect(hidden(svg, /^[A-D]$/)).toEqual(["B"]);
  });
});

// ---------------------------------------------------------------------------------------------
// D2: bands on an annual temporal axis cover their years
// ---------------------------------------------------------------------------------------------
describe("D2: a band on annual data covers half a year either side", () => {
  const rows = rowsOf(Array.from({ length: 10 }, (_, i) => ({ time: String(2015 + i), value: 10 + i })));
  const base = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" } };
  const bandRects = (svg: Element) =>
    [...svg.querySelectorAll('g[aria-label="rect"] rect')].map((r) => ({ x: Number(r.getAttribute("x")), w: Number(r.getAttribute("width")) }));
  const yearX = (svg: Element, y: string) => textPoint(textsMatching(svg, new RegExp(`^${y}$`))[0]!)[0];

  it("R3: a one-year band is one year wide, from mid-2019 to mid-2020", () => {
    const spec = { ...base, annotations: { bands: [{ start: "2020", end: "2020", label: "Pandemic" }, { start: "2016", end: "2017", label: "Two" }] } };
    for (const svg of [render(spec, rows, 600), buildExportSvg(spec as unknown as ChartSpec, rows)]) {
      const [one, two] = bandRects(svg);
      const year = yearX(svg, "2021") - yearX(svg, "2020"); // 2020 is 366 days, as is 2019-07-01..2020-07-01
      expect(one!.w).toBeGreaterThan(0);
      expect(one!.w).toBeCloseTo(year, 6);
      // Centred on the 2020 point, to within the half-pixel group offset and the half day by which
      // 1 July is not mid-year.
      near(one!.x + one!.w / 2, yearX(svg, "2020"), 1);
      // A two-year band covers both its years whole: mid-2015 to mid-2017.
      near(two!.x, (yearX(svg, "2015") + yearX(svg, "2016")) / 2, 1);
      near(two!.x + two!.w, (yearX(svg, "2017") + yearX(svg, "2018")) / 2, 1);
    }
  });

  it("never widens the axis: a band at the data's end stops at the frame", () => {
    const spec = { ...base, annotations: { bands: [{ start: "2022", end: "2024", label: "Extrapolated" }] } };
    const svg = render(spec, rows, 600);
    const plain = render(base, rows, 600);
    const [b] = bandRects(svg);
    expect(yearX(svg, "2024")).toBe(yearX(plain, "2024"));
    near(b!.x + b!.w, yearX(svg, "2024"));
    near(b!.x, (yearX(svg, "2021") + yearX(svg, "2022")) / 2, 1);
  });

  it("a band's rug block covers what the band covers", () => {
    const spec = { ...base, annotations: { bands: [{ start: "2020", end: "2020", label: "Pandemic", rug: true }] } };
    for (const svg of [render(spec, rows, 600), buildExportSvg(spec as unknown as ChartSpec, rows)]) {
      const [band] = bandRects(svg);
      const block = svg.querySelector("g.tbl-rug rect")!;
      near(Number(block.getAttribute("x")), band!.x, 0.5);
      near(Number(block.getAttribute("width")), band!.w, 0.5);
      expect(band!.w).toBeGreaterThan(20);
    }
  });

  it("leaves bands on monthly data where they were", () => {
    const monthly = rowsOf(Array.from({ length: 24 }, (_, i) => ({ time: `20${20 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`, value: i })));
    const spec = { ...base, annotations: { bands: [{ start: "2020-03-01", end: "2020-05-01" }] } };
    const svg = render(spec, monthly, 600);
    const plain = render({ ...base, annotations: { xAxis: [{ x: "2020-03-01" }, { x: "2020-05-01" }] } }, monthly, 600);
    const lines = [...plain.querySelectorAll('g[aria-label="rule"] line')].map((l) => Number(l.getAttribute("x1")));
    const [b] = bandRects(svg);
    expect(b!.x).toBeCloseTo(lines.at(-2)!, 6);
    expect(b!.x + b!.w).toBeCloseTo(lines.at(-1)!, 6);
  });

  it("C8: a band label near the right edge still ends inside the svg after the padding (O30 not needed)", () => {
    const long = rowsOf(Array.from({ length: 31 }, (_, i) => ({ time: String(1995 + i), value: 10 + i })));
    const spec = { ...base, annotations: { bands: [{ start: "2020", end: "2022", label: "Pandemic payments" }] } };
    const svg = render(spec, long, 543);
    const t = textsMatching(svg, /^Pandemic payments$/)[0]!;
    const [x] = textPoint(t);
    // Within Plot's half-pixel group offset of the edge test Task 13 applies.
    expect(x + edgeLabelWidth("Pandemic payments")).toBeLessThanOrEqual(543 - FRAME_LABEL_EDGE_PAD + 0.5);
    expect(x).toBeGreaterThan(0);
  });
});
