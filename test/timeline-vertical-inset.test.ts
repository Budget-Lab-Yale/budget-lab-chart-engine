// @vitest-environment jsdom
//
// Where a vertical timeline sits across the chart (print-port item B3): its left margin is a tenth
// of the chart's width, or half the spare width where that is less.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { TL_GEOM } from "../src/engine/timeline-layout";
import { timelineTextWidth } from "../src/engine/timeline-text";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ROWS = [
  { x: "1990", label: "Study begins", kind: "a" }, { x: "1995", label: "First follow-up", kind: "b" },
  { x: "2005", label: "Second follow-up", kind: "a" }, { x: "2020", label: "Final wave", kind: "b" },
] as unknown as TidyRow[];
const SPEC = {
  chartType: "timeline", xAxisType: "temporal", title: "t", orientation: "vertical", data: "d.csv", columns: { x: "x", label: "label" },
} as unknown as ChartSpec;
const num = (el: Element, a: string): number => Number(el.getAttribute(a));

/** Left and right edge of everything drawn: label, lane-name and tick text, and markers. */
function ink(svg: Element): [number, number] {
  const spans: Array<[number, number]> = [];
  for (const t of svg.querySelectorAll(".tbl-timeline-label text, .tbl-timeline-lane-label tspan, .tbl-timeline-tick")) {
    const el = t.tagName === "tspan" ? t.parentElement! : t;
    const w = timelineTextWidth(t.textContent ?? "", num(el, "font-size"), el.getAttribute("font-weight") === "700" ? 700 : 500);
    const x = num(t, "x");
    spans.push(el.getAttribute("text-anchor") === "end" ? [x - w, x] : [x, x + w]);
  }
  for (const c of svg.querySelectorAll(".tbl-timeline-marker")) spans.push([num(c, "cx") - TL_GEOM.dotR, num(c, "cx") + TL_GEOM.dotR]);
  return [Math.min(...spans.map((s) => s[0])), Math.max(...spans.map((s) => s[1]))];
}

describe("vertical timeline: left margin (B3)", () => {
  const variants: Array<[string, Record<string, unknown>, number]> = [
    // The block starts 4px left of a marker when nothing is left of the track.
    ["points", {}, 4],
    ["axis", { timeline: { axis: true } }, 0],
    ["lanes", { timeline: { lanes: true }, columns: { x: "x", label: "label", series: "kind" } }, 0],
  ];
  for (const [name, extra, pad] of variants) {
    it(`starts a tenth of the width in, when there is room (${name})`, () => {
      for (const width of [720, 1000, 1400]) {
        const [lo, hi] = ink(renderChart({ ...SPEC, ...extra } as ChartSpec, ROWS, { width }).svg);
        expect(lo - pad, `@${width}`).toBeCloseTo(width / 10, 1);
        expect(width - hi).toBeGreaterThan(lo); // the spare width is on the right
      }
    });
  }

  it("keeps equal margins when the spare width is under a fifth of the chart", () => {
    // A title that wraps fills most of a phone-width chart.
    const rows = ROWS.map((r) => ({ ...r, label: `${(r as Record<string, string>).label}, with a title long enough to wrap in a narrow chart` })) as TidyRow[];
    const width = 300;
    const [lo, hi] = ink(renderChart(SPEC, rows, { width }).svg);
    expect(lo - 4).toBeLessThan(width / 10);
    expect(lo - 4).toBeCloseTo(width - hi - 4, 1);
  });

  it("applies to the live switch to vertical and to the PNG export", () => {
    const live = renderChart({ ...SPEC, orientation: "horizontal" } as ChartSpec, ROWS, { width: 440, timelineOrientation: "vertical" } as never).svg;
    expect(ink(live)[0] - 4).toBeCloseTo(44, 1);
    // Short labels: the portrait frame's 280px floor leaves spare width.
    const png = buildExportSvg(SPEC, ROWS).querySelector("svg.tbl-timeline")!;
    expect(num(png, "width")).toBe(280);
    expect(ink(png)[0] - 4).toBeCloseTo(28, 1);
  });
});
