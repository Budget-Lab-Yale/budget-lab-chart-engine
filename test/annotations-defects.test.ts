// @vitest-environment jsdom
//
// Annotation defects from the IRS Data Book inventory (O28, O31/D3, D2), and callouts held inside
// the plot frame (round 3, which replaced D10), each pinned on the
// live render and on the PNG export (buildExportSvg re-renders from the spec, so it is checked
// separately). Geometry is read off the SVG Plot writes: a mark's <g> carries its dx/dy (and a band
// scale's half-bandwidth) as a translate, each <text>/<rect>/<line> its own position.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { validateChart } from "../src/spec/validate";
import { edgeLabelWidth, FRAME_LABEL_EDGE_PAD } from "../src/engine/annotation-paint";
import { measuredLabelWidth } from "../src/engine/axes";
import { shiftIntoFrame } from "../src/engine/callout-placement";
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

  it("is dashed by default and paints over the bars, its label too, live and in the PNG export", () => {
    const spec = { ...base, annotations: { xAxis: [{ x: "1996", label: "Law", color: "#A63D40" }, { x: "1997", label: "Solid", color: "#007C7A", style: "solid" }] } };
    for (const svg of [render(spec, rows), buildExportSvg(spec as unknown as ChartSpec, rows)]) {
      const chart = svg.querySelector("svg.tblchart") ?? svg;
      const marks = [...chart.children];
      const ruleOf = (color: string) =>
        marks.findIndex((g) => g.getAttribute("aria-label") === "rule" && g.getAttribute("stroke")?.toUpperCase() === color);
      const barIdx = marks.findIndex((g) => g.getAttribute("aria-label") === "bar");
      const dashed = ruleOf("#A63D40");
      expect(barIdx).toBeGreaterThanOrEqual(0);
      expect(dashed).toBeGreaterThan(barIdx);
      expect(marks[dashed]!.getAttribute("stroke-dasharray")).toBe("3 2");
      // An author's `style: solid` still draws solid.
      expect(marks[ruleOf("#007C7A")]!.getAttribute("stroke-dasharray")).toBeNull();
      const label = textsMatching(chart, /^Law$/)[0]!.closest("g")!;
      expect(marks.indexOf(label)).toBeGreaterThan(barIdx);
    }
    // On a categorical line, over the line.
    const line = [...render({ ...spec, chartType: "line" }, rows).children];
    const lineIdx = line.findIndex((g) => g.getAttribute("aria-label") === "line");
    expect(lineIdx).toBeGreaterThanOrEqual(0);
    expect(line.findIndex((g) => g.getAttribute("aria-label") === "rule" && g.getAttribute("stroke")?.toUpperCase() === "#A63D40")).toBeGreaterThan(lineIdx);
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
describe("O31/D3: a bar callout belongs to its bar", () => {
  // The gallery case: the Data Book's change in gross collections, three callouts.
  const changes: Array<[string, number]> = [
    ["FY2010", -2.1], ["FY2011", 4.3], ["FY2012", 3.8], ["FY2013", 6.0], ["FY2014", 9.2], ["FY2015", 7.7],
    ["FY2016", 1.2], ["FY2017", -1.4], ["FY2018", 3.0], ["FY2019", -0.9], ["FY2020", -3.6], ["FY2021", 19.0],
  ];
  const rows = rowsOf(changes.map(([category, value]) => ({ category, value })));
  const base = { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "category", value: "value" }, value_suffix: "%" };
  const CALLOUTS = [
    { x: "FY2021", y: 19.0, label: "FY2021: +19.0%, COVID-19 funds and more" },
    { x: "FY2020", y: -3.6, label: "FY2020: -3.6%" },
    { x: "FY2010", y: -2.1, label: "FY2010: -2.1%" },
  ];
  const spec = { ...base, annotations: { points: CALLOUTS } };

  type Box = { x0: number; x1: number; y0: number; y1: number };
  const hits = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  /** The chart's own svg: the export nests it in the composed one. */
  const chartOf = (svg: Element): Element => svg.querySelector("svg.tblchart") ?? svg;
  const frameOf = (chart: Element) => {
    const n = (k: string) => Number(chart.getAttribute(k));
    return { left: n("data-margin-left"), right: n("width") - n("data-margin-right"), top: n("data-margin-top"), bottom: n("height") - n("data-margin-bottom") };
  };
  const barsOf = (chart: Element): Array<Box & { cx: number }> =>
    [...chart.querySelectorAll('g[aria-label="bar"] rect')].map((r) => {
      const [gx, gy] = translateOf(r.parentElement);
      const x0 = Number(r.getAttribute("x")) + gx;
      const y0 = Number(r.getAttribute("y")) + gy;
      return { x0, x1: x0 + Number(r.getAttribute("width")), y0, y1: y0 + Number(r.getAttribute("height")), cx: x0 + Number(r.getAttribute("width")) / 2 };
    });
  /** A callout's lines, anchor x and estimated glyph box (Figtree advances at the 600 weight's ~3% wider). */
  const calloutOf = (chart: Element, re: RegExp) => {
    const t = textsMatching(chart, re)[0]!;
    const fs = Number(t.parentElement?.getAttribute("font-size"));
    const spans = [...t.querySelectorAll("tspan")];
    const lines = spans.length ? spans.map((s) => s.textContent ?? "") : [t.textContent ?? ""];
    const ys = lineBaselines(t);
    const x = textPoint(t)[0];
    const w = Math.max(...lines.map((l) => measuredLabelWidth(l, fs) * 1.03));
    const box: Box = { x0: x - w / 2, x1: x + w / 2, y0: ys[0]! - 0.71 * fs, y1: ys.at(-1)! + 0.21 * fs };
    return { t, lines, x, box, anchor: t.parentElement?.getAttribute("text-anchor") ?? "middle", spans };
  };
  const shownCategoryLabels = (chart: Element): Box[] =>
    [...chart.querySelectorAll("g.tbl-cat-label text")]
      .filter((t) => t.getAttribute("fill-opacity") !== "0")
      .map((t) => {
        const fs = Number(t.parentElement?.getAttribute("font-size"));
        const [x, y] = textPoint(t);
        const w = measuredLabelWidth(t.textContent ?? "", fs);
        return { x0: x - w / 2, x1: x + w / 2, y0: y - 0.71 * fs, y1: y + 0.21 * fs };
      });

  /** Every placement promise, on one rendered chart. Returns the callouts the frame's edge moved
   *  inward, as "<x>+" (moved right) or "<x>-" (moved left). */
  function checkPlacement(svg: Element, where: string): Set<string> {
    const shifted = new Set<string>();
    const chart = chartOf(svg);
    const frame = frameOf(chart);
    const bars = barsOf(chart);
    const cats = shownCategoryLabels(chart);
    expect(bars).toHaveLength(12);
    const placed = CALLOUTS.map((c) => ({ c, bar: bars[changes.findIndex(([k]) => k === c.x)]!, g: calloutOf(chart, new RegExp(`^${c.x}:`)) }));
    for (const { c, bar, g } of placed) {
      const msg = `${where} ${c.x}`;
      // Every line centred on the block: Plot's middle anchor, one x for all lines.
      expect(g.anchor, msg).toBe("middle");
      expect(new Set(g.spans.map((s) => s.getAttribute("x"))).size, msg).toBeLessThanOrEqual(1);
      // Centred on its bar, unless the frame's edge pushed it inward; then it is against that edge
      // (its glyphs within 2px of it: the 1.5px halo rim the layout reserves, and Plot's half-pixel
      // offset).
      const off = (g.box.x0 + g.box.x1) / 2 - bar.cx;
      if (Math.abs(off) > 1) {
        if (off > 0) expect(g.box.x0 - frame.left, msg).toBeLessThanOrEqual(2);
        else expect(frame.right - g.box.x1, msg).toBeLessThanOrEqual(2);
        shifted.add(`${c.x}${off > 0 ? "+" : "-"}`);
      }
      // Outside its bar, on the side away from the baseline, 6px off the bar's end.
      if (c.y >= 0) near(bar.y0 - g.box.y1, 6, 1);
      else near(g.box.y0 - bar.y1, 6, 1);
      // Inside the plot frame: below the svg's top margin (so clear of the title, legend and logo
      // above it) and above the category labels.
      expect(g.box.y0, msg).toBeGreaterThanOrEqual(frame.top - 0.5);
      expect(g.box.y1, msg).toBeLessThanOrEqual(frame.bottom + 0.5);
      expect(g.box.x0, msg).toBeGreaterThanOrEqual(frame.left - 1);
      expect(g.box.x1, msg).toBeLessThanOrEqual(frame.right + 1);
      for (const k of cats) expect(hits(g.box, k), `${msg} on a category label`).toBe(false);
      for (const b of bars) expect(hits(g.box, b), `${msg} on a bar`).toBe(false);
      for (const o of placed) if (o.g !== g) expect(hits(g.box, o.g.box), `${msg} on another callout`).toBe(false);
    }
    return shifted;
  }

  for (const [width, height] of [[430, 300], [500, 320], [770, 400]] as const) {
    it(`at ${width}px each callout is centred on its bar, outside it, inside the frame and clear of everything, live and in the PNG export`, () => {
      const live = checkPlacement(render(spec, rows, width, height), `live ${width}`);
      checkPlacement(buildExportSvg(spec as unknown as ChartSpec, rows, { frame: { width, height: 420 } }), `export ${width}`);
      // FY2010's block, wider than the room left of its bar's centre, moves right; FY2021's left.
      expect([...live].sort()).toEqual(["FY2010+", "FY2021-"]);
    });
  }

  it("the PNG export draws every callout exactly as the live chart does at the same size", () => {
    const ex = buildExportSvg(spec as unknown as ChartSpec, rows, { frame: { width: 500, height: 420 } });
    const chart = chartOf(ex);
    const live = render(spec, rows, Number(chart.getAttribute("width")), Number(chart.getAttribute("height")));
    for (const c of CALLOUTS) {
      const re = new RegExp(`^${c.x}:`);
      expect(textsMatching(live, re)[0]!.parentElement!.outerHTML).toBe(textsMatching(chart, re)[0]!.parentElement!.outerHTML);
    }
  });

  it("without maxWidth a callout wraps at two bar pitches, never under 100px; maxWidth sets the wrap", () => {
    const fs = 11;
    const widest = (svg: Element) => Math.max(...calloutOf(chartOf(svg), /^FY2021:/).lines.map((l) => measuredLabelWidth(l, fs) * 1.03 + 3));
    const pitch = (svg: Element) => { const b = barsOf(chartOf(svg)); return b[1]!.cx - b[0]!.cx; };
    const narrow = render(spec, rows, 430);
    expect(2 * pitch(narrow)).toBeLessThan(100);
    expect(calloutOf(narrow, /^FY2021:/).lines).toEqual(["FY2021: +19.0%,", "COVID-19 funds", "and more"]);
    expect(widest(narrow)).toBeLessThanOrEqual(100);
    const wide = render(spec, rows, 1200);
    expect(widest(wide)).toBeGreaterThan(100);
    expect(widest(wide)).toBeLessThanOrEqual(2 * pitch(wide));
    expect(calloutOf(wide, /^FY2021:/).lines).toHaveLength(2);
    const set = { ...base, annotations: { points: [{ ...CALLOUTS[0]!, maxWidth: 60 }] } };
    expect(calloutOf(render(set, rows, 1200), /^FY2021:/).lines.length).toBeGreaterThan(3);
  });

  it("the value axis grows a nice step to hold a callout, at either end, unless the end is pinned", () => {
    const yDomain = (svg: Element) => (svg as unknown as { scale: (n: string) => { domain: number[] } }).scale("y").domain;
    expect(yDomain(render(base, rows, 430, 260))).toEqual([-5, 20]);
    // The three-line callout over FY2021 needs room above the bar; FY2020's below its bar needs it under.
    expect(yDomain(render(spec, rows, 430, 260))).toEqual([-10, 30]);
    // Decided at each render's size: the PNG export's taller plot needs less.
    const tickTexts = (svg: Element) => [...chartOf(svg).querySelectorAll("g.tbl-y-tick-label text")].map((x) => x.textContent);
    expect(tickTexts(render(spec, rows, 430, 260))).toEqual(["-10%", "0%", "10%", "20%", "30%"]);
    expect(tickTexts(buildExportSvg(spec as unknown as ChartSpec, rows))).toEqual(["-5%", "0%", "5%", "10%", "15%", "20%", "25%"]);
    const pinned = yDomain(render({ ...spec, yAxisPolicy: { min: -5, max: 20 } }, rows, 430, 260));
    expect(pinned).toEqual([-5, 20]);
  });

  it("measures a {value} label as drawn, so the block still fits the frame", () => {
    const s = {
      ...base,
      annotations: { points: [{ x: "FY2021", y: 19, label: "Collections grew {value} in FY2021", value_format: { decimals: 1, prefix: "+", suffix: " percent from the prior fiscal year" } }] },
    };
    for (const width of [430, 500, 770]) {
      for (const svg of [render(s, rows, width, 260), buildExportSvg(s as unknown as ChartSpec, rows, { frame: { width, height: 420 } })]) {
        const chart = chartOf(svg);
        const frame = frameOf(chart);
        const g = calloutOf(chart, /^Collections/);
        expect(g.lines.join(" ")).toContain("+19.0 percent from the prior fiscal year");
        expect(g.box.y0, `${width}`).toBeGreaterThanOrEqual(frame.top - 0.5);
        expect(g.box.x0, `${width}`).toBeGreaterThanOrEqual(frame.left - 1);
        expect(g.box.x1, `${width}`).toBeLessThanOrEqual(frame.right + 1);
      }
    }
  });

  it("an end pinned by yAxisPolicy stays exactly where it is while the other end grows", () => {
    const yDomain = (svg: Element) => (svg as unknown as { scale: (n: string) => { domain: number[] } }).scale("y").domain;
    // Six-line callouts: the free end has to grow more than one step, where nicing both ends moved the
    // pinned one too ([-10, 40], [-20, 30]).
    const six = "One\nTwo\nThree\nFour\nFive\nSix";
    const up = { ...base, yAxisPolicy: { min: -5 }, annotations: { points: [{ x: "FY2021", y: 19, label: six }] } };
    expect(yDomain(render({ ...up, annotations: undefined }, rows, 430, 260))).toEqual([-5, 20]);
    const upDomain = yDomain(render(up, rows, 430, 260));
    expect(upDomain[0]).toBe(-5);
    expect(upDomain[1]).toBeGreaterThan(20);
    const down = { ...base, yAxisPolicy: { max: 25 }, annotations: { points: [{ x: "FY2020", y: -3.6, label: six }] } };
    expect(yDomain(render({ ...down, annotations: undefined }, rows, 430, 260))).toEqual([-5, 25]);
    const downDomain = yDomain(render(down, rows, 430, 260));
    expect(downDomain[1]).toBe(25);
    expect(downDomain[0]).toBeLessThan(-5);
  });

  it("grows the axis to at most twice its span; callouts that still do not fit are held inside the frame", () => {
    const yDomain = (svg: Element) => (svg as unknown as { scale: (n: string) => { domain: number[] } }).scale("y").domain;
    const many = { ...base, annotations: { points: changes.map(([c, v]) => ({ x: c, y: v, label: `${c}: ${v}% change in collections` })) } };
    const plain = yDomain(render(base, rows, 430, 300));
    const tallestOf = (chart: Element) => Math.max(...barsOf(chart).map((b) => b.y1 - b.y0));
    const pairs = [
      [render(many, rows, 430, 300), render(base, rows, 430, 300)],
      [buildExportSvg(many as unknown as ChartSpec, rows, { frame: { width: 430, height: 420 } }), buildExportSvg(base as unknown as ChartSpec, rows, { frame: { width: 430, height: 420 } })],
    ] as const;
    let atEdge = 0;
    for (const [svg, without] of pairs) {
      const chart = chartOf(svg);
      const frame = frameOf(chart);
      const ticks = [...chart.querySelectorAll("g.tbl-y-tick-label text")].map((x) => parseFloat(x.textContent ?? ""));
      expect(Math.max(...ticks) - Math.min(...ticks)).toBeLessThanOrEqual(2 * (plain[1]! - plain[0]!));
      // The tallest bar keeps at least half the height it has without callouts.
      expect(tallestOf(chart)).toBeGreaterThanOrEqual(0.5 * tallestOf(chartOf(without)) - 1);
      for (const [c] of changes) {
        const g = calloutOf(chart, new RegExp(`^${c}:`));
        // Held by its box with the white halo's 1.5px rim included, so the halo stays inside too
        // (0.5px: Plot's half-pixel offset).
        expect(g.box.y0 - 1.5, c).toBeGreaterThanOrEqual(frame.top - 0.501);
        expect(g.box.y1 + 1.5, c).toBeLessThanOrEqual(frame.bottom + 0.501);
        if (g.box.y0 - 1.5 < frame.top + 1 || g.box.y1 + 1.5 > frame.bottom - 1) atEdge++;
      }
    }
    // The hold did fire: some callout rests against an edge.
    expect(atEdge).toBeGreaterThan(0);
  });

  it("on a stacked chart a callout clears the net total printed above its stack", () => {
    const stacked = rowsOf(["A", "B", "C"].flatMap((c) => [{ c, s: "x", v: c === "B" ? 15 : 10 }, { c, s: "y", v: 5 }]));
    const s = { chartType: "stacked", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", series: "s" }, annotations: { points: [{ x: "B", y: 20, label: "Peak year" }] } };
    for (const svg of [render(s, stacked), buildExportSvg(s as unknown as ChartSpec, stacked)]) {
      const chart = chartOf(svg);
      const net = textsMatching(chart, /^20$/).find((x) => x.parentElement?.getAttribute("font-weight") === "700")!;
      expect(net).toBeDefined();
      const fs = Number(net.parentElement!.getAttribute("font-size"));
      const nb = lineBaselines(net)[0]!;
      const [nx] = textPoint(net);
      const nw = measuredLabelWidth("20", fs) * 1.08;
      const netBox: Box = { x0: nx - nw / 2, x1: nx + nw / 2, y0: nb - 0.71 * fs, y1: nb + 0.21 * fs };
      const g = calloutOf(chart, /^Peak year$/);
      expect(hits(g.box, netBox)).toBe(false);
      near(netBox.y0 - g.box.y1, 6, 1);
    }
  });

  it("clears a taller bar its block spans, and stacks beyond another callout instead of overlapping it", () => {
    const r = rowsOf(([["A", 10], ["B", 30], ["C", 12], ["D", 11], ["E", 5]] as const).map(([c, v]) => ({ category: c, value: v })));
    const s = {
      ...base,
      annotations: { points: [{ x: "A", y: 10, label: "A wide label over a short bar" }, { x: "C", y: 12, label: "Another wide label here" }, { x: "D", y: 11, label: "And a third one" }] },
    };
    for (const svg of [render(s, r, 320, 300), buildExportSvg(s as unknown as ChartSpec, r, { frame: { width: 360, height: 420 } })]) {
      const chart = chartOf(svg);
      const bars = barsOf(chart);
      const boxes = [/^A wide/, /^Another/, /^And a/].map((re) => calloutOf(chart, re).box);
      for (const box of boxes) for (const b of bars) expect(hits(box, b)).toBe(false);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(hits(boxes[i]!, boxes[j]!)).toBe(false);
      // A's block spans B, the tall bar: it sits 6px above B, not on it. C's spans B too, and stacks
      // 4px above A's.
      near(bars[1]!.y0 - boxes[0]!.y1, 6, 1);
      near(boxes[0]!.y0 - boxes[1]!.y1, 4, 1);
    }
  });

  it("a stacked chart's callout clears the whole stack", () => {
    const stacked = rowsOf(["A", "B", "C"].flatMap((c) => [{ c, s: "x", v: c === "B" ? 15 : 10 }, { c, s: "y", v: 5 }]));
    const s = { chartType: "stacked", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", series: "s" }, barStack: { netDisplay: "none" }, annotations: { points: [{ x: "B", y: 15, label: "Inside the stack, wrapped" }] } };
    const chart = render(s, stacked);
    const top = Math.min(...barsOf(chart).map((b) => b.y0));
    near(top - calloutOf(chart, /^Inside/).box.y1, 6, 1);
  });

  it("on a reversed value axis a positive bar hangs down, so its callout sits below its end", () => {
    const rev = rowsOf(Array.from({ length: 6 }, (_, i) => ({ category: String(2010 + i), value: 20 + i * 10 })));
    const s = { ...base, yAxisPolicy: { min: 100, max: 0 }, annotations: { points: [{ x: "2013", y: 50, label: "Two lines\nbelow it" }] } };
    for (const svg of [render(s, rev), buildExportSvg(s as unknown as ChartSpec, rev)]) {
      const chart = chartOf(svg);
      const bar = barsOf(chart)[3]!;
      expect(bar.y0).toBeLessThan(bar.y1 - 50); // hangs from the top
      const g = calloutOf(chart, /^Two lines/);
      expect(g.lines.length).toBeGreaterThan(1);
      near(g.box.y0 - bar.y1, 6, 1);
    }
  });

  it("in a shared-mode figure the shared axis grows, so the callout fits in its pane and every pane keeps one axis", () => {
    const fr = rowsOf(["A", "B"].flatMap((f) => Array.from({ length: 6 }, (_, i) => ({ f, c: `FY${2014 + i}`, v: f === "A" && i === 3 ? 95 : 40 + i }))));
    const fbase = { ...base, columns: { x: "c", value: "v", facet: "f" }, small_multiples: { columns: 2, mode: "shared" } };
    const fspec = { ...fbase, annotations: { points: [{ x: "FY2017", y: 95, label: "FY2017: +19.0%, COVID-19 funds and more", facet: "A" }] } };
    const tops = (s: Record<string, unknown>) =>
      renderFigure(s as unknown as ChartSpec, fr, { document, width: 507, gridWidth: 507, height: 300 }).panes.map(
        (p) => (p.svg as unknown as { scale: (n: string) => { domain: number[] } }).scale("y").domain[1],
      );
    expect(tops(fbase)).toEqual([100, 100]);
    const grown = tops(fspec);
    expect(grown[0]).toBeGreaterThan(100);
    expect(grown[1]).toBe(grown[0]);
    const pane = renderFigure(fspec as unknown as ChartSpec, fr, { document, width: 507, gridWidth: 507, height: 300 }).panes[0]!.svg!;
    expect(calloutOf(pane, /^FY2017:/).box.y0).toBeGreaterThanOrEqual(frameOf(pane).top - 0.5);
  });

  it("an explicit dx or dy places the callout as written", () => {
    const s = { ...base, annotations: { points: [{ x: "FY2021", y: 19, label: "Pinned", dy: -20 }, { x: "FY2010", y: -2.1, label: "Nudged", dx: 10 }] } };
    const chart = render(s, rows);
    const pinned = textsMatching(chart, /^Pinned$/)[0]!;
    // dy -20 (+ = up) with the default middle line anchor: centred 20px below the point, on the bar.
    near(textPoint(pinned)[1] - barsOf(chart)[11]!.y0, 20);
    expect(pinned.getAttribute("y")).toBe("0.32em");
    const nudged = textsMatching(chart, /^Nudged$/)[0]!;
    expect(nudged.parentElement?.getAttribute("text-anchor")).toBe("start");
  });

  it("a line chart's callout keeps its default placement", () => {
    const lineRows = rowsOf(Array.from({ length: 6 }, (_, i) => ({ time: String(2010 + i), value: 10 + i })));
    const spec = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, annotations: { points: [{ x: "2012", y: 14, label: "Here" }] } }; // off the line
    const t = textsMatching(render(spec, lineRows), /^Here$/)[0]!;
    expect(t.parentElement?.getAttribute("transform")).toMatch(/translate\(0\.5,-5\.5\)/);
  });
});

// ---------------------------------------------------------------------------------------------
// Callouts stay inside the plot frame (round 3; replaces D10, which hid the tick labels under one)
// ---------------------------------------------------------------------------------------------
describe("a points callout's text stays inside the plot frame", () => {
  const rows = rowsOf(Array.from({ length: 12 }, (_, i) => ({ time: String(2010 + i), value: i === 8 ? 73519 : 90000 + i * 500 })));
  const base = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, thousands_separator: true, yAxisPolicy: { min: 70000 } };
  type Box = { x0: number; x1: number; y0: number; y1: number };
  const chartOf = (svg: Element): Element => svg.querySelector("svg.tblchart") ?? svg;
  const frameOf = (chart: Element) => {
    const n = (k: string) => Number(chart.getAttribute(k));
    return { left: n("data-margin-left"), right: n("width") - n("data-margin-right"), top: n("data-margin-top"), bottom: n("height") - n("data-margin-bottom") };
  };
  /** A text's estimated glyph box (Figtree advances, the 600 weight ~3% wider), from where Plot drew it. */
  const glyphBox = (t: Element): Box => {
    const fs = Number(t.parentElement?.getAttribute("font-size") ?? 11);
    const spans = [...t.querySelectorAll("tspan")];
    const lines = spans.length ? spans.map((s) => s.textContent ?? "") : [t.textContent ?? ""];
    const ys = lineBaselines(t);
    const x = textPoint(t)[0];
    const w = Math.max(...lines.map((l) => measuredLabelWidth(l, fs) * 1.03));
    const a = t.parentElement?.getAttribute("text-anchor") ?? "middle";
    const x0 = a === "start" ? x : a === "end" ? x - w : x - w / 2;
    return { x0, x1: x0 + w, y0: ys[0]! - 0.71 * fs, y1: ys.at(-1)! + 0.21 * fs };
  };
  const inside = (b: Box, f: ReturnType<typeof frameOf>, msg: string): void => {
    expect(b.y0, `${msg} top`).toBeGreaterThanOrEqual(f.top - 0.6);
    expect(b.y1, `${msg} bottom`).toBeLessThanOrEqual(f.bottom + 0.6);
    expect(b.x0, `${msg} left`).toBeGreaterThanOrEqual(f.left - 0.6);
    expect(b.x1, `${msg} right`).toBeLessThanOrEqual(f.right + 0.6);
  };
  const calloutIn = (svg: Element, re: RegExp) => {
    const chart = chartOf(svg);
    return { chart, frame: frameOf(chart), box: glyphBox(textsMatching(chart, re)[0]!) };
  };

  it("unit: shifts a box inward by the least distance on each axis, and leaves one that fits alone", () => {
    const f = { x0: 44, x1: 491, y0: 18, y1: 270 };
    expect(shiftIntoFrame({ x0: 100, x1: 200, y0: 260, y1: 280 }, f)).toEqual([0, -10]); // past the bottom: up
    expect(shiftIntoFrame({ x0: 100, x1: 200, y0: 10, y1: 30 }, f)).toEqual([0, 8]); // past the top: down
    expect(shiftIntoFrame({ x0: 30, x1: 90, y0: 100, y1: 120 }, f)).toEqual([14, 0]); // past the left: right
    expect(shiftIntoFrame({ x0: 450, x1: 500, y0: 100, y1: 120 }, f)).toEqual([-9, 0]); // past the right: left
    expect(shiftIntoFrame({ x0: 470, x1: 520, y0: 265, y1: 290 }, f)).toEqual([-29, -20]); // a corner: both
    expect(shiftIntoFrame({ x0: 44, x1: 491, y0: 18, y1: 270 }, f)).toEqual([0, 0]); // exactly the frame
    // Too big to fit: start at the top / the left.
    expect(shiftIntoFrame({ x0: 100, x1: 200, y0: 200, y1: 500 }, f)).toEqual([0, -182]);
    expect(shiftIntoFrame({ x0: 100, x1: 600, y0: 100, y1: 120 }, f)).toEqual([-56, 0]);
  });

  it("the gallery case: a callout pinned onto the year row is held above it, inside the plot, live and in the PNG export", () => {
    // The Data Book's 6-3 placement: `y` at the axis floor and 14px below it, on the year labels.
    const spec = { ...base, annotations: { points: [{ x: "2018", y: 70000, label: "FY2018: 73,519 (-21,192)", dy: -14 }] } };
    for (const [svg, where] of [[render(spec, rows), "live"], [buildExportSvg(spec as unknown as ChartSpec, rows), "export"]] as const) {
      const { chart, frame, box } = calloutIn(svg, /^FY2018/);
      inside(box, frame, where);
      // Moved by the least shift: its bottom sits on the frame's bottom edge (the halo's 1.5px rim
      // above it), not further up.
      near(frame.bottom - box.y1, 1.5, 1);
      // Every year label is shown and the callout is clear of all of them.
      const years = textsMatching(chart, /^20\d\d$/);
      expect(years.length, where).toBeGreaterThan(0);
      for (const y of years) {
        expect(y.getAttribute("fill-opacity"), `${where} ${y.textContent}`).toBeNull();
        expect(glyphBox(y).y0, `${where} ${y.textContent}`).toBeGreaterThan(box.y1);
      }
    }
  });

  it("a callout pinned into the y tick labels moves right, onto the plot, and every tick label stays", () => {
    const spec = { ...base, annotations: { points: [{ x: "2010", y: 80000, label: "Starting level, 2010", dx: -40, dy: 0 }] } };
    const svg = render(spec, rows);
    const { frame, box } = calloutIn(svg, /^Starting level/);
    inside(box, frame, "live");
    near(box.x0 - frame.left, 1.5, 1);
    expect(svg.querySelectorAll('text[fill-opacity="0"]')).toHaveLength(0);
    // Its anchor is kept: still end-anchored, as the author's negative dx says.
    expect(textsMatching(svg, /^Starting level/)[0]!.parentElement?.getAttribute("text-anchor")).toBe("end");
  });

  it("past the top and past the right edge, a pinned callout moves down and left into the plot", () => {
    const spec = { ...base, annotations: { points: [{ x: "2021", y: 95500, label: "A long label at the last year", dx: 8, dy: 300 }] } };
    for (const [svg, where] of [[render(spec, rows), "live"], [buildExportSvg(spec as unknown as ChartSpec, rows), "export"]] as const) {
      const { frame, box } = calloutIn(svg, /^A long label/);
      inside(box, frame, where);
      near(box.y0 - frame.top, 1.5, 1);
      near(frame.right - box.x1, 1.5, 1);
    }
  });

  it("an auto-placed callout on a point at the top of the frame drops inside it", () => {
    const top = rowsOf(Array.from({ length: 6 }, (_, i) => ({ time: String(2010 + i), value: i === 3 ? 100 : 40 + i })));
    const spec = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, yAxisPolicy: { max: 100 }, annotations: { points: [{ x: "2013", y: 100, label: "Peak" }] } };
    const { frame, box } = calloutIn(render(spec, top), /^Peak$/);
    inside(box, frame, "live");
  });

  it("on a bar chart a pinned callout below the frame moves up off the category labels", () => {
    const barRows = rowsOf(["A", "B", "C", "D"].map((c, i) => ({ c, v: i === 1 ? -50 : 20 + i })));
    const spec = {
      chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" },
      annotations: { points: [{ x: "B", y: -60, label: "Deepest", dy: -12 }] }, // -60: the frame bottom
    };
    const svg = render(spec, barRows);
    const { chart, frame, box } = calloutIn(svg, /^Deepest$/);
    inside(box, frame, "live");
    for (const t of chart.querySelectorAll("g.tbl-cat-label text")) {
      expect(t.getAttribute("fill-opacity")).toBeNull();
      expect(glyphBox(t).y0).toBeGreaterThan(box.y1);
    }
  });

  it("a moved callout's leader still runs from the label to its point", () => {
    const spec = { ...base, annotations: { points: [{ x: "2018", y: 73519, label: "FY2018 low", dy: -40, connector: true }] } };
    const svg = render(spec, rows);
    const { frame, box } = calloutIn(svg, /^FY2018 low$/);
    inside(box, frame, "live");
    const path = svg.querySelector('g[aria-label="arrow"] path');
    expect(path).not.toBeNull();
    const nums = (path!.getAttribute("d") ?? "").match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
    const [gx, gy] = offsetOf(path!.parentElement);
    const [x1, y1, x2, y2] = [nums[0]! + gx, nums[1]! + gy, nums.at(-2)! + gx, nums.at(-1)! + gy];
    // It leaves the moved label (below the point) and runs straight up, stopping 6.6px short of the point, where it ends in a marker.
    const pointY = (svg as unknown as { scale: (n: string) => { apply: (v: number) => number } }).scale("y").apply(73519);
    expect(y1).toBeGreaterThan(y2);
    expect(y1).toBeLessThanOrEqual(box.y0 + 1);
    near(y2 - pointY, 6.6, 1);
    near(x1, x2, 0.01);
    const markers = [...svg.querySelectorAll('g[aria-label="callout marker"] circle')];
    expect(markers).toHaveLength(1);
    near(Number(markers[0]!.getAttribute("cy")) + offsetOf(markers[0]!.parentElement)[1], pointY, 1);
  });

  /** The first leader's two ends, in svg px: [label end x, y, point end x, y]. */
  const leaderEnds = (svg: Element): number[] | null => {
    const path = svg.querySelector('g[aria-label="arrow"] path');
    if (!path) return null;
    const nums = (path.getAttribute("d") ?? "").match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
    const [gx, gy] = offsetOf(path.parentElement);
    return [nums[0]! + gx, nums[1]! + gy, nums.at(-2)! + gx, nums.at(-1)! + gy];
  };
  const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  /** Whether the segment from (x1, y1) to (x2, y2) passes through the box (sampled every 0.25px). */
  const crosses = (b: Box, [x1, y1, x2, y2]: number[]): boolean => {
    const n = Math.ceil(Math.hypot(x2! - x1!, y2! - y1!) * 4);
    for (let i = 0; i <= n; i++) {
      const x = x1! + ((x2! - x1!) * i) / n;
      const y = y1! + ((y2! - y1!) * i) / n;
      if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return true;
    }
    return false;
  };

  it("placement sees a label where the hold puts it: one held off the right edge is kept clear of its neighbour", () => {
    // The scorecard shape: the rightmost point's label, held ~18px left, lands on its neighbour's,
    // which sits clear of it at their default positions (~40px apart at this width).
    const pts = rowsOf([
      { x: 0, y: 0, p: "far" },
      { x: 10, y: 4, p: "2025a" },
      { x: 9.1, y: 4, p: "2026a" },
    ]);
    const spec = {
      chartType: "scatter", title: "t", xAxisType: "numeric", columns: { x: "x", value: "y", point_label: "p" },
      annotations: { points: [{ point: "2025a", label: "{point_label}", connector: true }, { point: "2026a", label: "{point_label}", connector: true }] },
    };
    for (const [svg, where] of [[render(spec, pts), "live"], [buildExportSvg(spec as unknown as ChartSpec, pts), "export"]] as const) {
      const chart = chartOf(svg);
      const frame = frameOf(chart);
      const a = glyphBox(textsMatching(chart, /^2025a$/)[0]!);
      const b = glyphBox(textsMatching(chart, /^2026a$/)[0]!);
      inside(a, frame, `${where} 2025a`);
      expect(overlaps(a, b), `${where} 2025a on 2026a`).toBe(false);
    }
  });

  it("an auto-placed label avoids a pinned one at its held position, not where its dy alone put it", () => {
    const flat = rowsOf(Array.from({ length: 12 }, (_, i) => ({ time: String(2010 + i), value: 90000 + i * 500 })));
    const spec = {
      chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, yAxisPolicy: { min: 85000, max: 96000 },
      annotations: { points: [{ x: "2015", y: 92500, label: "Pinned note here", dy: 400 }, { x: "2015", y: 95800, label: "Auto note here" }] },
    };
    const svg = render(spec, flat);
    const frame = frameOf(svg);
    const pinned = glyphBox(textsMatching(svg, /^Pinned note/)[0]!);
    const auto = glyphBox(textsMatching(svg, /^Auto note/)[0]!);
    inside(pinned, frame, "pinned");
    near(pinned.y0 - frame.top, 1.5, 1); // held down to the top edge
    inside(auto, frame, "auto");
    expect(overlaps(pinned, auto)).toBe(false);
  });

  it("a label the hold moved sideways starts its leader outside its own text", () => {
    for (const p of [
      { x: "2010", y: 80000, label: "Starting level, 2010", dx: -40, dy: 20, connector: true }, // end-anchored, pushed right past its point
      { x: "2021", y: 85000, label: "A fairly long label at the end", dy: 25, connector: true }, // centred, pushed left off the right edge
    ]) {
      const svg = render({ ...base, annotations: { points: [p] } }, rows);
      const box = glyphBox(textsMatching(svg, new RegExp(`^${p.label.slice(0, 8)}`))[0]!);
      const ends = leaderEnds(svg);
      expect(ends, p.label).not.toBeNull();
      expect(crosses(box, ends!), `${p.label}: leader crosses its text`).toBe(false);
      // It still ends at the point, which has no marker.
      const sc = svg as unknown as { scale: (n: string) => { apply: (v: unknown) => number } };
      const [px, py] = [sc.scale("x").apply(new Date(Number(p.x), 0, 1)), sc.scale("y").apply(p.y)];
      near(Math.hypot(ends![2]! - px, ends![3]! - py), 0, 1);
    }
  });

  it("a connector callout only the hold moved draws no leader", () => {
    // A lone scorecard label on the rightmost point, overhanging only the right margin: held ~18px
    // left of its 12px-up default, far enough that a leader would have room.
    const pts = rowsOf([{ x: 0, y: 0, p: "far" }, { x: 10, y: 4, p: "2025a" }]);
    const spec = {
      chartType: "scatter", title: "t", xAxisType: "numeric", columns: { x: "x", value: "y", point_label: "p" },
      annotations: { points: [{ point: "2025a", label: "{point_label}", connector: true }] },
    };
    const svg = render(spec, pts);
    const box = glyphBox(textsMatching(svg, /^2025a$/)[0]!);
    inside(box, frameOf(svg), "2025a");
    expect(textPoint(textsMatching(svg, /^2025a$/)[0]!)[0]).toBeLessThan(frameOf(svg).right - 10);
    expect(svg.querySelector('g[aria-label="arrow"]')).toBeNull();
  });

  it("a label wider than the frame starts at its left edge, overrunning only the right margin", () => {
    const label = "An annotation far too long to fit across this narrow plot frame at any offset";
    const spec = { ...base, annotations: { points: [{ x: "2016", y: 86240, label, dy: -20 }] } };
    const svg = render(spec, rows, 300, 300);
    const frame = frameOf(svg);
    const box = glyphBox(textsMatching(svg, /^An annotation/)[0]!);
    expect(box.x1 - box.x0).toBeGreaterThan(frame.right - frame.left);
    near(box.x0 - frame.left, 1.5, 1);
  });

  it("a column of auto-placed labels taller than the frame is held inside it, its labels overlapping", () => {
    const labels = Array.from({ length: 12 }, (_, i) => `Note number ${i + 1}`);
    const spec = { ...base, annotations: { points: labels.map((label) => ({ x: "2014", y: 92000, label })) } };
    const svg = render(spec, rows, 507, 140);
    const frame = frameOf(svg);
    const boxes = labels.map((l) => glyphBox(textsMatching(svg, new RegExp(`^${l}$`))[0]!));
    expect(boxes.reduce((s, b) => s + (b.y1 - b.y0), 0)).toBeGreaterThan(frame.bottom - frame.top);
    boxes.forEach((b, i) => inside(b, frame, labels[i]!));
  });

  it("a callout inside the frame is not moved", () => {
    const spec = { ...base, annotations: { points: [{ x: "2014", y: 92000, label: "Clear of the axes", dy: -20 }] } };
    const t = textsMatching(render(spec, rows), /^Clear of the axes$/)[0]!;
    // dy -20 (+ = up): exactly 20px below the point, as written.
    expect(t.parentElement?.getAttribute("transform")).toMatch(/translate\(0\.5,20\.5\)/);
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
