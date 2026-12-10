// @vitest-environment jsdom
//
// Three default-on axis/line defect fixes (engine 1.23.0, the IRS Data Book's D1, D5, D9):
// - D1: a line point with no defined neighbour on either side draws a dot (it was a one-point
//   subpath, `M x,yZ`, about 1 px wide), live and in the PNG export.
// - D5: an end value-tick label whose estimated box crosses the svg edge anchors inward, its end
//   (or start) on the edge.
// - D9: crowded year categories draw flat, every k-th shown, never tilted.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { estimateLabelWidth, measuredLabelWidth, yearLabelsShown } from "../src/engine/axes";
import { TBL } from "../src/engine/theme";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const W = { document } as const;
const asRows = (rs: Array<Record<string, string>>): TidyRow[] => rs as unknown as TidyRow[];
const spec = (s: Record<string, unknown>): ChartSpec => ({ title: "t", data: "d.csv", ...s }) as unknown as ChartSpec;

/** A text element's x in svg user units: its own translate plus its mark group's. */
function svgX(t: Element): number {
  const own = Number(/translate\(([-\d.e]+)/.exec(t.getAttribute("transform") ?? "")?.[1] ?? 0);
  const g = t.parentElement;
  const grp = Number(/translate\(([-\d.e]+)/.exec(g?.getAttribute("transform") ?? "")?.[1] ?? 0);
  return own + grp;
}

// ---------------------------------------------------------------------------------------- D1
describe("D1: a lone line point draws a dot", () => {
  // Inventory repro C2: 2000-2006, 2003 and 2005 blank. 2004 sits between two gaps; 2006 has a gap
  // before it and the series' end after it.
  const rows = asRows(
    [2000, 2001, 2002, 2003, 2004, 2005, 2006].map((y) => ({
      time: String(y),
      value: y === 2003 || y === 2005 ? "" : String(y - 1990),
    })),
  );
  const s = spec({ chartType: "line", xAxisType: "temporal", columns: { x: "time", value: "value" } });

  const lonePoints = (svg: Element) => [...svg.querySelectorAll(".tbl-lone-point circle")];

  it("draws a circle at each one-point subpath, radius strokeWidth * 1.5, in the line's colour", () => {
    const { svg } = renderChart(s, rows, { ...W, width: 600, height: 300 });
    const d = svg.querySelector('g[aria-label="line"] path')!.getAttribute("d")!;
    // The one-point subpaths are still in the line's path; the dots sit on them.
    const subpaths = [...d.matchAll(/M([-\d.]+),([-\d.]+)Z/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(subpaths).toEqual([[403.918, 96], [584, 70]]);
    const dots = lonePoints(svg);
    expect(dots.length).toBe(2);
    const lineG = svg.querySelector('g[aria-label="line"]')!;
    const path = lineG.querySelector("path")!;
    const lineColour = path.getAttribute("stroke") ?? lineG.getAttribute("stroke");
    dots.forEach((c, i) => {
      const g = c.closest("g[aria-label='dot']")!;
      // Same group offset as the line, so the circle's own centre is the subpath's point.
      expect(g.getAttribute("transform")).toBe(lineG.getAttribute("transform"));
      expect(Number(c.getAttribute("cx"))).toBeCloseTo(subpaths[i]![0]!, 2);
      expect(Number(c.getAttribute("cy"))).toBeCloseTo(subpaths[i]![1]!, 2);
      expect(Number(c.getAttribute("r") ?? g.getAttribute("r"))).toBe(TBL.strokeWidth.solid * 1.5);
      expect(c.getAttribute("fill") ?? g.getAttribute("fill")).toBe(lineColour);
      // Tagged like the line, so it dims with it.
      expect(c.getAttribute("data-series")).toBe(path.getAttribute("data-series"));
    });
  });

  it("draws the same dots in the PNG export", () => {
    const svg = buildExportSvg(s, rows);
    expect(lonePoints(svg).length).toBe(2);
  });

  it("a bold series' dot takes the bold stroke's radius", () => {
    const two = asRows([
      ...rows.map((r) => ({ ...(r as unknown as Record<string, string>), series: "A" })),
      ...rows.map((r) => ({ ...(r as unknown as Record<string, string>), series: "B", value: r.value === "" ? "" : "1" })),
    ]);
    const sb = spec({
      chartType: "line",
      xAxisType: "temporal",
      columns: { x: "time", value: "value", series: "series" },
      series_styles: { B: { bold: true } },
    });
    const { svg } = renderChart(sb, two, { ...W, width: 600, height: 300 });
    const rBy = new Map<string, number[]>();
    for (const c of lonePoints(svg)) {
      const g = c.closest("g[aria-label='dot']")!;
      const r = Number(c.getAttribute("r") ?? g.getAttribute("r"));
      rBy.set(c.getAttribute("data-series")!, [...(rBy.get(c.getAttribute("data-series")!) ?? []), r]);
    }
    expect(rBy.get("A")).toEqual([3, 3]);
    expect(rBy.get("B")).toEqual([4.5, 4.5]);
  });

  it("a first point followed by a gap is lone too", () => {
    const r = asRows([2000, 2001, 2002, 2003].map((y) => ({ time: String(y), value: y === 2001 ? "" : "5" })));
    const { svg } = renderChart(s, r, { ...W, width: 600, height: 300 });
    expect(lonePoints(svg).length).toBe(1);
  });

  it("a line without lone points, or with point markers on, draws no extra dot", () => {
    const full = asRows([2000, 2001, 2002].map((y) => ({ time: String(y), value: "1" })));
    expect(lonePoints(renderChart(s, full, { ...W, width: 600, height: 300 }).svg).length).toBe(0);
    const pts = spec({ ...s, points: true });
    expect(lonePoints(renderChart(pts, rows, { ...W, width: 600, height: 300 }).svg).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------- D5
describe("D5: an edge value-tick label stays inside the svg", () => {
  // Inventory repro C11c: horizontal bar at 431 px, value axis pinned 0-63,000, last tick "$70,000"
  // centred at x 415 with a 16 px right margin, about 41 px wide.
  const rows = asRows(["A", "B", "C", "D"].map((c, i) => ({ category: c, value: String(41000 + i * 5500) })));
  const hbar = spec({
    chartType: "bar",
    orientation: "horizontal",
    xAxisType: "categorical",
    value_prefix: "$",
    thousands_separator: true,
    columns: { x: "category", value: "value" },
    yAxisPolicy: { min: 0, max: 63000 },
  });
  const ticks = (svg: Element) => [...svg.querySelectorAll("text")].filter((t) => /^\$[\d,]+$/.test(t.textContent ?? ""));

  it("anchors the right end tick `end`, its end on the svg edge, clear of its neighbour", () => {
    const { svg } = renderChart(hbar, rows, { ...W, width: 431, height: 300 });
    const ts = ticks(svg);
    const last = ts.find((t) => t.textContent === "$70,000")!;
    expect(last.getAttribute("text-anchor")).toBe("end");
    expect(svgX(last)).toBeCloseTo(431, 5);
    const prev = ts.find((t) => t.textContent === "$60,000")!;
    expect(prev.getAttribute("text-anchor")).toBeNull();
    const lastLeft = svgX(last) - measuredLabelWidth("$70,000");
    const prevRight = svgX(prev) + measuredLabelWidth("$60,000") / 2;
    expect(lastLeft).toBeGreaterThan(prevRight);
  });

  it("on the top tick row too", () => {
    const { svg } = renderChart(spec({ ...hbar, x_axis_ticks: "both" }), rows, { ...W, width: 431, height: 300 });
    const ends = ticks(svg).filter((t) => t.textContent === "$70,000");
    expect(ends.length).toBe(2);
    for (const t of ends) expect(t.getAttribute("text-anchor")).toBe("end");
  });

  it("does the same in the PNG export", () => {
    const svg = buildExportSvg(hbar, rows, { frame: { width: 431, height: 300 } });
    const last = ticks(svg).find((t) => t.textContent === "$70,000")!;
    expect(last.getAttribute("text-anchor")).toBe("end");
  });

  it("leaves a tick that fits alone", () => {
    const small = asRows(["A", "B"].map((c, i) => ({ category: c, value: String(40 + i * 10) })));
    const s = spec({ chartType: "bar", orientation: "horizontal", xAxisType: "categorical", columns: { x: "category", value: "value" } });
    const { svg } = renderChart(s, small, { ...W, width: 431, height: 300 });
    const labels = [...svg.querySelectorAll("text")].filter((t) => /^\d+$/.test(t.textContent ?? ""));
    expect(labels.length).toBeGreaterThan(2);
    for (const t of labels) expect(t.getAttribute("text-anchor")).toBeNull();
  });

  it("a numeric x axis' end tick anchors inward too", () => {
    const pts = asRows([0, 40000, 80000].map((x) => ({ x: String(x), value: String(x / 1000) })));
    const s = spec({
      chartType: "scatter",
      xAxisType: "numeric",
      x_value_prefix: "$",
      columns: { x: "x", value: "value" },
    });
    const { svg } = renderChart(s, pts, { ...W, width: 431, height: 300 });
    const last = [...svg.querySelectorAll('g[aria-label="x-axis tick label"] text')].at(-1)!;
    expect(last.textContent).toBe("$80,000");
    expect(last.getAttribute("text-anchor")).toBe("end");
    expect(svgX(last)).toBeCloseTo(431, 5);
    const exported = buildExportSvg(s, pts, { frame: { width: 431, height: 300 } });
    const lastExported = [...exported.querySelectorAll('g[aria-label="x-axis tick label"] text')].at(-1)!;
    expect(lastExported.getAttribute("text-anchor")).toBe("end");
  });
});

// ---------------------------------------------------------------------------------------- D9
describe("D9: crowded year categories thin instead of tilting", () => {
  // Inventory repro C1: 31 FY bars at 431 px, labels 11 px apart, all rotate(-45).
  const fyRows = asRows(Array.from({ length: 31 }, (_, i) => ({ category: `FY${1995 + i}`, value: String(100 + i) })));
  const bar = spec({ chartType: "bar", xAxisType: "categorical", columns: { x: "category", value: "value" } });
  const labels = (svg: Element) => [...svg.querySelectorAll(".tbl-cat-label text")];
  const visible = (ts: Element[]) => ts.filter((t) => t.getAttribute("fill-opacity") !== "0");

  const expectThinned = (svg: Element, n: number, firstText: string, lastText: string) => {
    const ts = labels(svg);
    // Every category keeps its label element (the hover tagging maps them by index).
    expect(ts.length).toBe(n);
    for (const t of ts) expect(t.getAttribute("transform") ?? "").not.toMatch(/rotate/);
    const shown = visible(ts);
    expect(shown.length).toBeLessThan(n);
    expect(shown[0]!.textContent).toBe(firstText);
    expect(shown.at(-1)!.textContent).toBe(lastText);
    const w = Math.max(...ts.map((t) => estimateLabelWidth(t.textContent ?? "")));
    const xs = shown.map(svgX);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(w + 4);
  };

  it("FY labels: flat, every k-th, first and last shown", () => {
    const { svg } = renderChart(bar, fyRows, { ...W, width: 431, height: 300 });
    expectThinned(svg, 31, "FY1995", "FY2025");
    // 371 px over 31 bars: an 11.9 px pitch against 34.65 + 4 px, so k = 4 (3 steps is 35.7 px);
    // FY2025 (index 30) takes the place of FY2023 (28), the stride label before it.
    const shownAt = labels(svg).flatMap((t, i) => (t.getAttribute("fill-opacity") === "0" ? [] : [i]));
    expect(shownAt).toEqual([0, 4, 8, 12, 16, 20, 24, 30]);
  });

  it("the last label never displaces the first", () => {
    // 60 px over three labels: k = 3, so the last (index 2) would sit beside the first.
    expect(yearLabelsShown(["FY2001", "FY2002", "FY2003"], 60)).toEqual([true, false, false]);
    // On the stride already: shown with no swap.
    expect(yearLabelsShown(["2001", "2002", "2003", "2004", "2005"], 100)).toEqual([true, false, true, false, true]);
  });

  it("bare YYYY labels too", () => {
    const rows = asRows((fyRows as unknown as Array<Record<string, string>>).map((r) => ({ ...r, category: r.category!.slice(2) })));
    const { svg } = renderChart(bar, rows, { ...W, width: 431, height: 300 });
    expectThinned(svg, 31, "1995", "2025");
  });

  it("does the same in the PNG export", () => {
    const svg = buildExportSvg(bar, fyRows, { frame: { width: 431, height: 300 } });
    expectThinned(svg, 31, "FY1995", "FY2025");
  });

  it("grouped (fx) year bars thin too", () => {
    const rows = asRows(
      Array.from({ length: 31 }, (_, i) => ["a", "b"].map((s) => ({ category: String(1995 + i), series: s, value: String(100 + i) }))).flat(),
    );
    const g = spec({ chartType: "bar", xAxisType: "categorical", columns: { x: "category", value: "value", series: "series" } });
    const { svg } = renderChart(g, rows, { ...W, width: 431, height: 300 });
    expectThinned(svg, 31, "1995", "2025");
  });

  it("year labels that clear stay as they were", () => {
    const rows = asRows(Array.from({ length: 6 }, (_, i) => ({ category: String(2000 + i), value: "1" })));
    const { svg } = renderChart(bar, rows, { ...W, width: 431, height: 300 });
    for (const t of labels(svg)) {
      expect(t.getAttribute("fill-opacity")).toBeNull();
      expect(t.getAttribute("transform") ?? "").not.toMatch(/rotate/);
    }
  });

  it("non-year categories keep the current rule (rotate)", () => {
    const rows = asRows(Array.from({ length: 31 }, (_, i) => ({ category: `Group${i}`, value: "1" })));
    const { svg } = renderChart(bar, rows, { ...W, width: 431, height: 300 });
    const ts = labels(svg);
    expect(ts.every((t) => /rotate\(-45\)/.test(t.getAttribute("transform") ?? ""))).toBe(true);
    expect(visible(ts).length).toBe(31);
  });
});
