// @vitest-environment jsdom
//
// Task 13 (v1.23.0): `legend_group` gives markers one shared legend row and keeps their frame
// labels (O13); xAxis marker labels wrap at 120 px and take the side of their line with room, and
// band labels move inward, so neither runs past the svg's edge (O16, D4). Every check runs on the
// live render (renderChart) and on the PNG export (buildExportSvg), which re-renders from the spec.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { annotationKey } from "../src/engine/annotation-legend";
import {
  annotationLabelWidth,
  edgeLabelWidth,
  FRAME_LABEL_EDGE_PAD,
  fitMarkerLabel,
  wrapMarkerLabel,
  bandLabelInwardDx,
  X_MARKER_LABEL_WRAP_PX,
} from "../src/engine/annotation-paint";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const years = (from: number, n: number): TidyRow[] =>
  Array.from({ length: n }, (_, i) => ({ time: String(from + i), value: String(10 + i) })) as unknown as TidyRow[];

const LINE = { chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" } };

/** The text groups Plot drew whose text matches `re`, with each one's estimated horizontal extent in
 *  the coordinates of its own chart svg: the group's translate plus the text's, anchored by the
 *  group's `text-anchor`, `edgeLabelWidth` wide (Figtree's advances; the widest line of a wrapped
 *  label), the width the engine decides the edge with. */
type Extent = { left: number; right: number; top: number; lines: string[]; anchor: string; svgWidth: number };
function labelExtents(root: Element, re: RegExp): Extent[] {
  const out: Extent[] = [];
  for (const g of Array.from(root.querySelectorAll('g[aria-label="text"]'))) {
    for (const t of Array.from(g.querySelectorAll("text"))) {
      if (!re.test(t.textContent ?? "")) continue;
      const gx = Number(/translate\(([-\d.]+)/.exec(g.getAttribute("transform") ?? "")?.[1] ?? 0);
      const gy = Number(/translate\([-\d.]+,\s*([-\d.]+)/.exec(g.getAttribute("transform") ?? "")?.[1] ?? 0);
      const tx = Number(/translate\(([-\d.]+)/.exec(t.getAttribute("transform") ?? "")?.[1] ?? 0);
      const spans = Array.from(t.querySelectorAll("tspan")).map((s) => s.textContent ?? "");
      const lines = spans.length ? spans : [t.textContent ?? ""];
      const w = Math.max(...lines.map(edgeLabelWidth));
      const anchor = g.getAttribute("text-anchor") ?? "start";
      const x = gx + tx;
      const left = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x;
      const svg = t.closest("svg") as SVGSVGElement;
      out.push({ left, right: left + w, top: gy, lines, anchor, svgWidth: Number(svg.getAttribute("width")) });
    }
  }
  return out;
}

const LAWS = {
  ...LINE,
  annotations: {
    xAxis: [
      { x: "2020", label: "CARES Act and related relief", style: "solid", color: "#007C7A" },
      { x: "2021", label: "American Rescue Plan Act", style: "solid", color: "#007C7A" },
      { x: "2022", label: "Inflation Reduction Act", style: "solid", color: "#007C7A" },
    ],
  },
} as unknown as ChartSpec;

const PANDEMIC = {
  ...LINE,
  annotations: { bands: [{ start: "2020", end: "2022", label: "Pandemic payments" }] },
} as unknown as ChartSpec;

// An export frame whose chart is about as narrow as the live repro (frame inner width minus margins).
const NARROW_FRAME = { frame: { width: 560, height: 420 } };

describe("legend_group (O13)", () => {
  const spec = {
    ...LINE,
    annotations: {
      xAxis: [
        { x: "2001", label: "TCJA", legend_group: "Changes in law", style: "dashed", color: "#007C7A" },
        { x: "2010", label: "ARPA", legend_group: "Changes in law", style: "solid", color: "#C2185B" },
      ],
    },
  } as unknown as ChartSpec;
  const rows = years(1995, 25);

  it("gives two grouped markers ONE legend row, in the first marker's colour and dash", () => {
    const { legendItems } = renderChart(spec, rows, { width: 720, height: 400, document });
    expect(legendItems?.map((i) => i.label)).toEqual(["Changes in law"]);
    expect(legendItems?.[0]).toMatchObject({ color: "#007C7A", dashed: true, markerShape: "line", series: annotationKey("Changes in law") });
  });

  it("keeps both frame labels, live and in the export", () => {
    const live = renderChart(spec, rows, { width: 720, height: 400, document }).svg;
    expect(labelExtents(live, /^(TCJA|ARPA)$/).map((l) => l.lines[0])).toEqual(["TCJA", "ARPA"]);
    const png = buildExportSvg(spec, rows);
    expect(labelExtents(png, /^(TCJA|ARPA)$/).map((l) => l.lines[0])).toEqual(["TCJA", "ARPA"]);
    // The export draws the legend row once.
    const rowTexts = Array.from(png.querySelectorAll("text")).filter((t) => t.textContent === "Changes in law");
    expect(rowTexts).toHaveLength(1);
  });

  it("tags both rules with the group's key, so the row lights them up", () => {
    const live = renderChart(spec, rows, { width: 720, height: 400, document }).svg;
    const tagged = Array.from(live.querySelectorAll(`[data-annotation="${annotationKey("Changes in law")}"]`));
    expect(tagged).toHaveLength(2);
  });

  it("legend: false leaves the group; with the legend off there is no row and the labels stay", () => {
    const one = {
      ...spec,
      annotations: { xAxis: [{ ...spec.annotations!.xAxis![0]!, legend: false }, spec.annotations!.xAxis![1]!] },
    } as ChartSpec;
    const items = renderChart(one, rows, { width: 720, height: 400, document }).legendItems;
    expect(items).toEqual([expect.objectContaining({ label: "Changes in law", color: "#C2185B", dashed: false })]);
    const off = { ...spec, legend: false } as ChartSpec;
    const r = renderChart(off, rows, { width: 720, height: 400, document });
    expect(r.legendItems).toBeNull();
    expect(labelExtents(r.svg, /^(TCJA|ARPA)$/)).toHaveLength(2);
  });
});

describe("legend_group membership", () => {
  const rows = [0, 10, 20, 30, 40].map((x) => ({ time: String(x), value: String(x) })) as unknown as TidyRow[];
  const NUM = { ...LINE, xAxisType: "numeric" };

  it("a member with legend: true keeps its frame label, and a member needs no label", () => {
    const spec = {
      ...NUM,
      annotations: {
        xAxis: [
          { x: "10", label: "Law A", legend_group: "Changes in law", legend: true },
          { x: "20", legend_group: "Changes in law" },
        ],
      },
    } as unknown as ChartSpec;
    const r = renderChart(spec, rows, { width: 720, height: 400, document });
    expect(r.legendItems?.map((i) => i.label)).toEqual(["Changes in law"]);
    expect(labelExtents(r.svg, /^Law A$/)).toHaveLength(1);
    expect(r.svg.querySelectorAll(`[data-annotation="${annotationKey("Changes in law")}"]`)).toHaveLength(2);
  });

  it("the row takes the first DRAWN member's colour: one past a pinned bound does not count", () => {
    const spec = {
      ...NUM,
      xAxisPolicy: { min: 5 },
      annotations: {
        xAxis: [
          { x: "2", label: "Old", legend_group: "Changes in law", color: "#C2185B" },
          { x: "20", label: "New", legend_group: "Changes in law", color: "#007C7A" },
        ],
      },
    } as unknown as ChartSpec;
    const items = renderChart(spec, rows, { width: 720, height: 400, document }).legendItems;
    expect(items).toEqual([expect.objectContaining({ label: "Changes in law", color: "#007C7A" })]);
  });
});

describe("xAxis labels wrap and stay inside (O16, D4)", () => {
  it("wraps a label wider than 120 px to two lines, and leaves a short one alone", () => {
    expect(wrapMarkerLabel("CARES Act and related relief")).toEqual(["CARES Act and", "related relief"]);
    expect(wrapMarkerLabel("TCJA")).toEqual(["TCJA"]);
    for (const line of wrapMarkerLabel("American Rescue Plan Act").slice(0, 1)) {
      expect(annotationLabelWidth(line)).toBeLessThanOrEqual(X_MARKER_LABEL_WRAP_PX);
    }
    // An author's own break is kept as written.
    expect(wrapMarkerLabel("Tax Cuts and Jobs\nAct of 2017")).toEqual(["Tax Cuts and Jobs\nAct of 2017"]);
  });

  it("fitMarkerLabel returns null for a short label inside the svg", () => {
    expect(fitMarkerLabel("TCJA", 200, "start", 4, 507)).toBeNull();
  });

  it("a label crossing the edge on one line wraps, and keeps its side when two lines fit", () => {
    expect(fitMarkerLabel("CARES Act and related relief", 400, "start", 4, 507)).toMatchObject({
      text: "CARES Act and\nrelated relief",
      lines: 2,
      anchor: "start",
      dx: 4,
    });
  });

  it("fitMarkerLabel returns null for a LONG label that fits on one line: it does not wrap", () => {
    expect(fitMarkerLabel("Economic Stimulus Act of 2008", 100, "start", 4, 720)).toBeNull();
  });

  // Numeric x 0-100 at 720 px: a long label at x 60 fits on one line, and its tail reaches the
  // right-hand corner where a yAxis label at the top of the domain sits.
  const NUMERIC_ROWS = [0, 25, 50, 75, 100].map((x) => ({ time: String(x), value: String(x) })) as unknown as TidyRow[];
  const stimulus = (yAxis: unknown[]) =>
    ({
      ...LINE,
      xAxisType: "numeric",
      annotations: { xAxis: [{ x: "60", label: "Economic Stimulus Act of 2008" }], yAxis },
    }) as unknown as ChartSpec;

  it("a long label that fits and collides with nothing stays on one line", () => {
    const svg = renderChart(stimulus([]), NUMERIC_ROWS, { width: 720, height: 400, document }).svg;
    const [l] = labelExtents(svg, /Stimulus/);
    expect(l!.lines).toEqual(["Economic Stimulus Act of 2008"]);
  });

  it("a long label whose one line collides wraps when its two lines can sit higher", () => {
    const svg = renderChart(stimulus([{ y: 100, label: "Assumed ceiling" }]), NUMERIC_ROWS, { width: 720, height: 400, document }).svg;
    const [l] = labelExtents(svg, /Stimulus/);
    expect(l!.lines).toEqual(["Economic Stimulus", "Act of 2008"]);
    expect(l!.anchor).toBe("start");
  });

  it("a left-side label crossing the left edge moves to the right of its line", () => {
    const fit = fitMarkerLabel("Recovery Act", 20, "end", -4, 507)!;
    expect(fit).toMatchObject({ anchor: "start", dx: 4, lines: 1 });
  });

  it("a label too wide for either side is pinned just inside the edge it would cross", () => {
    const right = fitMarkerLabel("Supercalifragilisticexpialidocious", 60, "start", 4, 150)!;
    expect(right.anchor).toBe("end");
    expect(60 + right.dx).toBe(150 - FRAME_LABEL_EDGE_PAD);
    const left = fitMarkerLabel("Supercalifragilisticexpialidocious", 90, "end", -4, 150)!;
    expect(left.anchor).toBe("start");
    expect(90 + left.dx).toBe(FRAME_LABEL_EDGE_PAD);
  });

  it("a label crossing BOTH edges is pinned inside the right one", () => {
    const word = "Supercalifragilisticexpialidocious";
    expect(edgeLabelWidth(word)).toBeGreaterThan(150);
    const fit = fitMarkerLabel(word, 75, "middle", 0, 150)!;
    expect(fit.anchor).toBe("end");
    expect(75 + fit.dx).toBe(150 - FRAME_LABEL_EDGE_PAD);
  });

  it("the edge test uses Figtree's advances, not the conservative estimate: a label whose glyphs fit is not moved", () => {
    // "March survey": 12 characters, 74.4 px at 6.2 px each, about 67 px in Figtree at 11 px.
    const w = edgeLabelWidth("March survey");
    expect(w).toBeLessThan(annotationLabelWidth("March survey"));
    const px = 400 - 4 - w - FRAME_LABEL_EDGE_PAD - 1; // inside a 400 px svg by the table, past it by the estimate
    expect(px + 4 + annotationLabelWidth("March survey")).toBeGreaterThan(400);
    expect(fitMarkerLabel("March survey", px, "start", 4, 400)).toBeNull();
  });

  it("without a rendered width nothing is fitted", () => {
    const svg = renderChart(LAWS, years(1995, 30), { height: 300, document }).svg;
    const cares = labelExtents(svg, /CARES/)[0]!;
    expect(cares.lines).toEqual(["CARES Act and related relief"]);
    expect(cares.anchor).toBe("start");
  });

  it("a horizontal bar's value-axis marker label is fitted at the svg's edge, and drawn as written inside it", () => {
    const at = (x: number) => ({
      chartType: "bar",
      orientation: "horizontal",
      title: "t",
      xAxisType: "categorical",
      columns: { x: "c", value: "v" },
      annotations: { xAxis: [{ x, label: "CARES Act and related relief" }] },
    }) as unknown as ChartSpec;
    const rows = ["A", "B", "C"].map((c, i) => ({ c, v: String(5 + i) })) as unknown as TidyRow[];
    const label = (x: number) => labelExtents(renderChart(at(x), rows, { width: 507, height: 300, document }).svg, /CARES/)[0]!;
    expect(label(9).lines).toEqual(["CARES Act and", "related relief"]);
    expect(label(9).right).toBeLessThanOrEqual(507);
    expect(label(2).lines).toEqual(["CARES Act and related relief"]);
    expect(label(2).anchor).toBe("start");
  });

  it("the C7 repro: every law label ends inside the 507 px svg, live", () => {
    const svg = renderChart(LAWS, years(1995, 30), { width: 507, height: 300, document }).svg;
    const labs = labelExtents(svg, /Act|CARES/);
    expect(labs).toHaveLength(3);
    for (const l of labs) {
      expect(l.right).toBeLessThanOrEqual(507);
      expect(l.left).toBeGreaterThanOrEqual(0);
    }
    // "CARES Act and related relief" (x 433.8 before the fix, anchor start, ~170 px past it) moves
    // to the left of its line. The three labels are a cluster (R6): all three go left, one line each.
    const cares = labs.find((l) => l.lines[0]!.startsWith("CARES"))!;
    expect(cares.lines).toEqual(["CARES Act and related relief"]);
    expect(labs.map((l) => l.anchor)).toEqual(["end", "end", "end"]);
  });

  it("the C7 repro: the labels take stagger rows clear of each other", () => {
    const svg = renderChart(LAWS, years(1995, 30), { width: 507, height: 300, document }).svg;
    const boxes = labelExtents(svg, /Act|CARES/).map((e) => ({ ...e, bottom: e.top + e.lines.length * 13 }));
    expect(boxes).toHaveLength(3);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlapX = a.left < b.right && b.left < a.right;
        const overlapY = a.top < b.bottom && b.top < a.bottom;
        expect(overlapX && overlapY).toBe(false);
      }
  });

  it("the C7 repro ends inside the svg in the export too", () => {
    const png = buildExportSvg(LAWS, years(1995, 30), NARROW_FRAME);
    const labs = labelExtents(png, /Act|CARES/);
    expect(labs).toHaveLength(3);
    for (const l of labs) {
      expect(l.right).toBeLessThanOrEqual(l.svgWidth);
      expect(l.left).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(labs.map((l) => l.anchor)).size).toBe(1);
  });

  it("a middle- or bottom-position label is wrapped and flipped too", () => {
    for (const labelPosition of ["middle", "bottom"]) {
      const spec = {
        ...LINE,
        annotations: { xAxis: [{ x: "2022", label: "CARES Act and related relief", labelPosition }] },
      } as unknown as ChartSpec;
      const svg = renderChart(spec, years(1995, 30), { width: 507, height: 300, document }).svg;
      const [l] = labelExtents(svg, /CARES/);
      expect(l!.right).toBeLessThanOrEqual(507);
      expect(l!.anchor).toBe("end");
      expect(l!.lines).toHaveLength(2);
    }
  });
});

describe("band labels move inward (D4)", () => {
  it("bandLabelInwardDx is null for a label that fits", () => {
    expect(bandLabelInwardDx("Recession", 100, 543)).toBeNull();
  });

  it("the C8 repro: 'Pandemic payments' ends inside the 543 px svg, live", () => {
    const svg = renderChart(PANDEMIC, years(1995, 31), { width: 543, height: 300, document }).svg;
    const [l] = labelExtents(svg, /Pandemic/);
    expect(l).toBeDefined();
    expect(l!.right).toBeLessThanOrEqual(543);
    expect(l!.anchor).toBe("start");
  });

  it("the C8 repro ends inside the svg in the export too", () => {
    const png = buildExportSvg(PANDEMIC, years(1995, 31), NARROW_FRAME);
    const [l] = labelExtents(png, /Pandemic/);
    expect(l).toBeDefined();
    expect(l!.right).toBeLessThanOrEqual(l!.svgWidth);
  });
});
