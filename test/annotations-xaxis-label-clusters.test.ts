// @vitest-environment jsdom
//
// R6 (v1.23.0 round 2): xAxis labels close enough to interact are placed as a set. A cluster takes
// one side of its lines and stacks in rows in the order of its lines, so reading order matches line
// order. A label with nothing near it, and a cluster that round 1 already laid out that way, keep
// round 1's placement. The legend row of an xAxis marker draws an upright line swatch. Live render
// (renderChart, renderLegend) and PNG export (buildExportSvg) both.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { renderLegend } from "../src/engine/legend";
import { buildExportSvg } from "../src/embed/export-png";
import {
  edgeLabelWidth,
  fitMarkerLabel,
  placeLabelCluster,
  FRAME_LABEL_EDGE_PAD,
  type ClusterContext,
} from "../src/engine/annotation-paint";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

// The gallery's refunds.csv (task-13), FY1995-FY2025.
const REFUNDS = [
  95.4, 104.1, 109.4, 117.2, 128.3, 140.2, 151.0, 147.8, 156.9, 170.2, 180.5, 192.8, 205.6, 197.1, 248.9, 232.4,
  229.7, 240.1, 245.3, 251.8, 262.4, 270.1, 276.9, 281.3, 298.7, 385.2, 412.6, 398.1, 335.4, 341.9, 352.6,
];
const ROWS = REFUNDS.map((v, i) => ({ time: String(1995 + i), value: String(v) })) as unknown as TidyRow[];

const LAWS_EDGE = {
  chartType: "line",
  xAxisType: "temporal",
  title: "Individual income tax refunds, FY1995-FY2025",
  subtitle: "Billions of dollars",
  columns: { x: "time", value: "value" },
  value_prefix: "$",
  source: "IRS Data Book",
  annotations: {
    xAxis: [
      { x: "2020", label: "CARES Act and related relief", style: "solid", color: "teal" },
      { x: "2021", label: "American Rescue Plan Act", style: "solid", color: "teal" },
      { x: "2022", label: "Inflation Reduction Act", style: "solid", color: "teal" },
    ],
  },
} as unknown as ChartSpec;

/** A drawn xAxis label: its anchor, its svg-x extent by Figtree's advances (edgeLabelWidth, the
 *  width the engine decides the edge with), its stagger offset and its lines, in the coordinates of
 *  its own chart svg. */
type Lab = { text: string; anchor: string; at: number; left: number; right: number; dy: number; lines: string[]; svgWidth: number };
function labels(root: Element, re: RegExp): Lab[] {
  const out: Lab[] = [];
  for (const g of Array.from(root.querySelectorAll('g[aria-label="text"]'))) {
    for (const t of Array.from(g.querySelectorAll("text"))) {
      const text = t.textContent ?? "";
      if (!re.test(text)) continue;
      const tr = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(g.getAttribute("transform") ?? "");
      const gx = Number(tr?.[1] ?? 0);
      const dy = Number(tr?.[2] ?? 0);
      const tx = Number(/translate\(([-\d.]+)/.exec(t.getAttribute("transform") ?? "")?.[1] ?? 0);
      const spans = Array.from(t.querySelectorAll("tspan")).map((s) => s.textContent ?? "");
      const lines = spans.length ? spans : [text];
      const w = Math.max(...lines.map(edgeLabelWidth));
      const anchor = g.getAttribute("text-anchor") ?? "start";
      const at = gx + tx;
      const left = anchor === "end" ? at - w : anchor === "middle" ? at - w / 2 : at;
      const svg = t.closest("svg") as SVGSVGElement;
      out.push({ text, anchor, at, left, right: left + w, dy, lines, svgWidth: Number(svg.getAttribute("width")) });
    }
  }
  return out;
}

const LAW_RE = /^(CARES|American|Inflation)/;
const ORDER = ["CARES", "American", "Inflation"];
const byLine = (ls: Lab[]): Lab[] => ORDER.map((p) => ls.find((l) => l.text.startsWith(p))!);

/** The cluster's layout contract: one side, rows in line order, inside the svg, no two labels
 *  overlapping (13 px a stagger row). */
function expectClusterLayout(ls: Lab[]): void {
  expect(ls).toHaveLength(3);
  const sorted = byLine(ls);
  expect(new Set(sorted.map((l) => l.anchor)).size).toBe(1);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.dy).toBeGreaterThan(sorted[i - 1]!.dy);
  for (const l of sorted) {
    expect(l.left).toBeGreaterThanOrEqual(0);
    expect(l.right).toBeLessThanOrEqual(l.svgWidth);
  }
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i]!;
      const b = sorted[j]!;
      const overlapX = a.left < b.right && b.left < a.right;
      const overlapY = a.dy < b.dy + b.lines.length * 13 && b.dy < a.dy + a.lines.length * 13;
      expect(overlapX && overlapY, `${a.text} / ${b.text}`).toBe(false);
    }
}

describe("a cluster of xAxis labels takes one side, in line order", () => {
  for (const width of [430, 500, 770]) {
    it(`law-labels-edge at ${width} px, live`, () => {
      const svg = renderChart(LAWS_EDGE, ROWS, { width, height: 400, document }).svg;
      expectClusterLayout(labels(svg, LAW_RE));
    });

    it(`law-labels-edge at ${width} px: the export draws what the live chart draws at its width`, () => {
      const png = buildExportSvg(LAWS_EDGE, ROWS, { frame: { width, height: 420 } });
      const exported = labels(png, LAW_RE);
      expectClusterLayout(exported);
      const chartWidth = exported[0]!.svgWidth;
      const live = labels(renderChart(LAWS_EDGE, ROWS, { width: chartWidth, height: 400, document }).svg, LAW_RE);
      const shape = (ls: Lab[]) => byLine(ls).map((l) => ({ anchor: l.anchor, at: l.at.toFixed(2), dy: l.dy, lines: l.lines }));
      expect(shape(exported)).toEqual(shape(live));
    });
  }

  it("at 430 px the three labels sit left of their lines, each on its own row, on one line", () => {
    const ls = byLine(labels(renderChart(LAWS_EDGE, ROWS, { width: 430, height: 400, document }).svg, LAW_RE));
    expect(ls.map((l) => l.anchor)).toEqual(["end", "end", "end"]);
    expect(ls.map((l) => l.lines.length)).toEqual([1, 1, 1]);
    expect(ls.map((l) => l.dy)).toEqual([4.5, 17.5, 30.5]);
  });

  it("a cluster round 1 already laid out on one side in line order is left as it was", () => {
    // The default export frame: all three right of their lines, rows in line order (round 1's
    // greedy stagger), so nothing about it is re-placed.
    const ls = byLine(labels(buildExportSvg(LAWS_EDGE, ROWS), LAW_RE));
    expect(ls.map((l) => l.anchor)).toEqual(["start", "start", "start"]);
    expect(ls.map((l) => l.lines.length)).toEqual([1, 2, 2]);
    expect(ls.map((l) => l.dy)).toEqual([4.5, 17.5, 43.5]);
  });

  for (const own of [{ labelSide: "right" }, { labelDx: 4 }]) {
    it(`an author's ${Object.keys(own)[0]} keeps that label out of the cluster`, () => {
      const spec = {
        ...LAWS_EDGE,
        annotations: {
          xAxis: LAWS_EDGE.annotations!.xAxis!.map((m, i) => (i === 0 ? { ...m, ...own } : m)),
        },
      } as ChartSpec;
      const ls = byLine(labels(renderChart(spec, ROWS, { width: 900, height: 400, document }).svg, LAW_RE));
      // CARES stays right of its line, where the author put it (a cluster of three takes the left
      // at 900 px); the other two are a cluster of their own, on one side, in line order.
      expect(ls[0]!.anchor).toBe("start");
      expect(ls[0]!.lines).toEqual(["CARES Act and related relief"]);
      expect(ls[1]!.anchor).toBe(ls[2]!.anchor);
      expect(ls[2]!.dy).toBeGreaterThan(ls[1]!.dy);
    });
  }

  it("at 900 px the cluster of three takes the left", () => {
    const ls = byLine(labels(renderChart(LAWS_EDGE, ROWS, { width: 900, height: 400, document }).svg, LAW_RE));
    expect(ls.map((l) => l.anchor)).toEqual(["end", "end", "end"]);
  });
});

describe("a single label near the edge behaves as in round 1", () => {
  it("is fitted by fitMarkerLabel alone and sits on the top row", () => {
    const spec = {
      ...LAWS_EDGE,
      annotations: { xAxis: [{ x: "2022", label: "CARES Act and related relief", style: "solid", color: "teal" }] },
    } as unknown as ChartSpec;
    for (const width of [430, 507, 770]) {
      const svg = renderChart(spec, ROWS, { width, height: 400, document }).svg;
      const [l] = labels(svg, /^CARES/);
      expect(l!.dy).toBe(4.5);
      // The line's px, from where the label draws and the side it took.
      const px = l!.at - (l!.anchor === "end" ? -4 : 4);
      const fit = fitMarkerLabel("CARES Act and related relief", px, "start", 4, width);
      if (fit) {
        expect(l!.anchor).toBe(fit.anchor);
        expect(l!.lines.join("\n")).toBe(fit.text);
      } else {
        expect(l!.anchor).toBe("start");
        expect(l!.lines).toEqual(["CARES Act and related relief"]);
      }
      expect(l!.right).toBeLessThanOrEqual(width);
    }
  });
});

describe("placeLabelCluster", () => {
  const hit = (a: [number, number], b: [number, number]): boolean => a[0] < b[1] + 6 && b[0] < a[1] + 6;
  const ctx = (svgWidth: number, members: Array<{ marker: number; px: number }>, left = 40): ClusterContext => ({
    left,
    svgWidth,
    lines: members,
    free: () => true,
    hit,
  });

  it("puts every label on one side and stacks them in line order", () => {
    const members = [
      { marker: 0, px: 300, text: "CARES Act and related relief" },
      { marker: 1, px: 312, text: "American Rescue Plan Act" },
      { marker: 2, px: 324, text: "Inflation Reduction Act" },
    ];
    const out = placeLabelCluster(members, ctx(430, members))!;
    expect(out.map((p) => p.fit.anchor)).toEqual(["end", "end", "end"]);
    expect(out.map((p) => p.row)).toEqual([0, 1, 2]);
  });

  it("prefers the right of the lines when both sides fit", () => {
    const members = [
      { marker: 0, px: 200, text: "Alpha act" },
      { marker: 1, px: 220, text: "Beta act" },
    ];
    const out = placeLabelCluster(members, ctx(900, members))!;
    expect(out.map((p) => p.fit.anchor)).toEqual(["start", "start"]);
    expect(out.map((p) => p.fit.dx)).toEqual([4, 4]);
    expect(out.map((p) => p.row)).toEqual([0, 1]);
  });

  it("of two layouts equal in rows and wraps, takes the one crossing fewer other marker lines", () => {
    // An unlabelled marker line (marker 9) 20 px right of the label's: right of its line the label
    // would cross it, left of it the label crosses nothing.
    const members = [{ marker: 0, px: 300, text: "Alpha act" }];
    const out = placeLabelCluster(members, { ...ctx(900, members), lines: [...members, { marker: 9, px: 320 }] })!;
    expect(out[0]!.fit.anchor).toBe("end");
    expect(placeLabelCluster(members, ctx(900, members))![0]!.fit.anchor).toBe("start");
  });

  it("mixes sides only when no one-side layout fits", () => {
    // A near the plot's left edge cannot go left; B near the svg's right edge cannot go right.
    const members = [
      { marker: 0, px: 60, text: "Leftmost law" },
      { marker: 1, px: 140, text: "Rightmost law" },
    ];
    const out = placeLabelCluster(members, ctx(200, members, 40))!;
    expect(out.map((p) => p.fit.anchor)).toEqual(["start", "end"]);
    for (const p of out) {
      const m = members.find((x) => x.marker === p.marker)!;
      const w = edgeLabelWidth(p.fit.text);
      const l = p.fit.anchor === "end" ? m.px + p.fit.dx - w : m.px + p.fit.dx;
      expect(l).toBeGreaterThanOrEqual(40);
      expect(l + w).toBeLessThanOrEqual(200 - FRAME_LABEL_EDGE_PAD);
    }
  });

  it("wraps a label when only its two-line form fits", () => {
    const members = [
      { marker: 0, px: 300, text: "CARES Act and related relief" },
      { marker: 1, px: 310, text: "Short" },
    ];
    // Right of the lines: CARES on one line runs past 420; left of them it would cross the
    // plot's left edge at 200. Two lines on the right fit.
    const out = placeLabelCluster(members, ctx(420, members, 200))!;
    expect(out[0]!.fit.anchor).toBe("start");
    expect(out[0]!.fit.lines).toBe(2);
  });

  it("returns null when nothing fits, so the caller keeps round 1's placement", () => {
    const members = [
      { marker: 0, px: 60, text: "Supercalifragilisticexpialidocious" },
      { marker: 1, px: 70, text: "Supercalifragilisticexpialidocious" },
    ];
    expect(placeLabelCluster(members, ctx(120, members, 40))).toBeNull();
  });
});

describe("an xAxis marker's legend row draws an upright line swatch", () => {
  const grouped = {
    ...LAWS_EDGE,
    annotations: {
      xAxis: LAWS_EDGE.annotations!.xAxis!.map((m) => ({ ...m, style: "dashed", legend_group: "Changes in law" })),
      yAxis: [{ y: 300, label: "Ceiling", legend: true }],
    },
  } as unknown as ChartSpec;

  it("marks the row vertical, and only the xAxis row", () => {
    const { legendItems } = renderChart(grouped, ROWS, { width: 720, height: 400, document });
    const law = legendItems!.find((i) => i.label === "Changes in law")!;
    const ceiling = legendItems!.find((i) => i.label === "Ceiling")!;
    expect(law.vertical).toBe(true);
    expect(ceiling.vertical).toBeUndefined();
  });

  it("a single marker with legend_group gets a row too, and keeps its frame label", () => {
    const one = {
      ...LAWS_EDGE,
      annotations: { xAxis: [{ x: "2017", label: "TCJA", legend_group: "Changes in law" }] },
    } as unknown as ChartSpec;
    const { legendItems, svg } = renderChart(one, ROWS, { width: 720, height: 400, document });
    expect(legendItems!.map((i) => i.label)).toEqual(["Changes in law"]);
    expect(legendItems![0]!.vertical).toBe(true);
    expect(labels(svg, /^TCJA$/)).toHaveLength(1);
  });

  it("the HTML legend draws it with x1 == x2, in the marker's colour and dash", () => {
    const { legendItems, svg } = renderChart(grouped, ROWS, { width: 720, height: 400, document });
    const parent = document.createElement("div");
    renderLegend(parent, legendItems ?? [], { svg });
    const rows = Array.from(parent.querySelectorAll<HTMLElement>(".tbl-legend-item"));
    const law = rows.find((r) => r.textContent?.includes("Changes in law"))!;
    const line = law.querySelector(".tbl-legend-swatch svg line")!;
    expect(line.getAttribute("x1")).toBe(line.getAttribute("x2"));
    expect(line.getAttribute("y1")).not.toBe(line.getAttribute("y2"));
    expect(line.getAttribute("stroke-dasharray")).toBeTruthy();
    const color = legendItems!.find((i) => i.label === "Changes in law")!.color!;
    expect(line.getAttribute("style")).toContain(`stroke:${color}`);
    // The yAxis row keeps its horizontal swatch.
    const ceil = rows.find((r) => r.textContent?.includes("Ceiling"))!.querySelector(".tbl-legend-swatch svg line")!;
    expect(ceil.getAttribute("y1")).toBe(ceil.getAttribute("y2"));
  });

  it("the PNG export's legend draws it with x1 == x2", () => {
    const png = buildExportSvg(grouped, ROWS);
    const rowText = Array.from(png.querySelectorAll("text")).find((t) => t.textContent === "Changes in law")!;
    expect(rowText).toBeDefined();
    const icons = Array.from(png.querySelectorAll("g.tbl-icon"));
    const lines = icons.map((g) => g.querySelector("line")).filter((l): l is SVGLineElement => l != null);
    const vertical = lines.filter((l) => l.getAttribute("x1") === l.getAttribute("x2"));
    const horizontal = lines.filter((l) => l.getAttribute("y1") === l.getAttribute("y2"));
    expect(vertical).toHaveLength(1);
    expect(vertical[0]!.getAttribute("stroke-dasharray")).toBeTruthy();
    expect(horizontal).toHaveLength(1); // the yAxis "Ceiling" row
  });

  it("an xAxis and a yAxis line sharing a label merge into one row, upright as the first (xAxis) line is", () => {
    const spec = {
      ...LAWS_EDGE,
      annotations: { xAxis: [{ x: "2017", label: "Limit", legend: true }], yAxis: [{ y: 300, label: "Limit", legend: true }] },
    } as unknown as ChartSpec;
    const { legendItems } = renderChart(spec, ROWS, { width: 720, height: 400, document });
    expect(legendItems!.filter((i) => i.label === "Limit").map((i) => i.vertical ?? false)).toEqual([true]);
  });

  it("an overlay and an xAxis line sharing a label merge into one row, flat as the first (overlay) line is", () => {
    const spec = {
      ...LAWS_EDGE,
      annotations: { xAxis: [{ x: "2017", label: "Trend", legend: true }] },
      overlays: [{ slope: 0, intercept: 200, label: "Trend", legend: true }],
    } as unknown as ChartSpec;
    const { legendItems } = renderChart(spec, ROWS, { width: 720, height: 400, document });
    expect(legendItems!.filter((i) => i.label === "Trend").map((i) => i.vertical ?? false)).toEqual([false]);
  });
});
