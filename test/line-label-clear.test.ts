// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { clearLineLabels } from "../src/engine/line-label-marks";
import type { TickScene } from "../src/engine/tick-marks";
import type { ChartSpec, YAxisMarker } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { boxesMeet, chartOf, labelBox, linePoints, segMeetsBox, textBox } from "./helpers/callout-geometry";

const LABEL = "Reference threshold";
const opts = { document, width: 728, height: 400 };
const rows = (values: number[]): TidyRow[] => values.map((v, x) => ({ x: String(x), v: String(v), s: "One" }));
const covered = rows([1, 1, 1, 1, 1, 1, 1, 1, 5.15, 5.15, 5.15]);
const bothBlocked = [...rows(Array(11).fill(5.15)), ...rows(Array(11).fill(4.75)).map((r) => ({ ...r, s: "Two" }))];
const spec = (marker: Partial<YAxisMarker> = {}, extra: Partial<ChartSpec> = {}): ChartSpec => ({
  chartType: "line", xAxisType: "numeric", data: "data.csv", title: "Reference labels", legend: false,
  columns: { x: "x", value: "v", series: "s" }, yAxisPolicy: { min: 0, max: 10 },
  annotations: { yAxis: [{ y: 5, label: LABEL, ...marker }] }, ...extra,
});
const box = (s: ChartSpec, data = covered) => labelBox(renderChart(s, data, opts).svg, LABEL);

describe("horizontal reference labels clear of data marks", () => {
  it("avoids the reviewer's early series end name on page and export", () => {
    const data = [...covered, ...rows(Array(6).fill(5.2)).map((r) => ({ ...r, s: "Second series" }))];
    const s = spec({}, { end_labels: true });
    for (const svg of [renderChart(s, data, opts).svg, chartOf(buildExportSvg(s, data))]) {
      expect(boxesMeet(labelBox(svg, LABEL), labelBox(svg, "Second series"))).toBe(false);
      const size = { document, width: Number(svg.getAttribute("width")), height: Number(svg.getAttribute("height")) };
      const held = labelBox(renderChart(spec({ labelPosition: "right" }, { end_labels: true }), data, size).svg, LABEL);
      const matching = renderChart(s, data, size);
      const placed = labelBox(svg, LABEL);
      if (placed.x1 === held.x1 && placed.y0 === held.y0) expect(matching.labelWarnings?.some((w) => w.includes("line or dot"))).toBe(true);
      else expect(placed.x1 < held.x1 || placed.y0 > held.y0).toBe(true);
      expect(labelBox(matching.svg, LABEL)).toEqual(labelBox(svg, LABEL));
    }
  });

  for (const pinned of [false, true]) {
    it(`avoids ${pinned ? "pinned" : "automatic"} overlay text`, () => {
      const s = spec({}, { overlays: [{ slope: 0, intercept: 5, domain: [0, 7], label: "Overlay text", ...(pinned ? { labelDx: 0 } : {}) }] });
      for (const svg of [renderChart(s, covered, opts).svg, chartOf(buildExportSvg(s, covered))]) {
        expect(boxesMeet(labelBox(svg, LABEL), labelBox(svg, "Overlay text"))).toBe(false);
      }
      expect(box(s).x1).toBeLessThan(box(spec({ labelPosition: "right" })).x1);
    });
  }

  it("keeps moved labels off dumbbell gap text without any callouts", () => {
    // Only the rightmost stem crosses the reference. Its gap text is too wide to fit
    // on its right, so placeColumnGapLabels puts it on the left, in the reference's
    // first otherwise-clear destination. Earlier stems stay below this search row.
    const data = rows(Array(11).fill(1)).flatMap((r, i) => [
      { ...r, v: i === 10 ? "4.5" : "1" },
      { ...r, s: "Two", v: i === 10 ? "5.9" : "2" },
    ]);
    const extra: Partial<ChartSpec> = {
      chartType: "dumbbell", orientation: "vertical", xAxisType: "categorical",
      gap_annotation: { series_a: "One", series_b: "Two", format: { prefix: "Difference " } },
    };
    const s = spec({}, extra);
    for (const svg of [renderChart(s, data, opts).svg, chartOf(buildExportSvg(s, data))]) {
      const size = { document, width: Number(svg.getAttribute("width")), height: Number(svg.getAttribute("height")) };
      const ref = labelBox(svg, LABEL);
      const held = labelBox(renderChart(spec({ labelPosition: "right" }, extra), data, size).svg, LABEL);
      const gaps = [...svg.querySelectorAll(".tbl-dumbbell-gap text")];
      expect(gaps).toHaveLength(11);
      const withoutGaps = labelBox(renderChart(spec({}, { ...extra, gap_annotation: false }), data, size).svg, LABEL);
      expect(withoutGaps.x0).toBeLessThan(held.x0);
      expect(gaps.some((gap) => boxesMeet(withoutGaps, textBox(gap)))).toBe(true);
      expect(ref.x0).toBeLessThan(withoutGaps.x0);
      for (const gap of gaps) expect(boxesMeet(ref, textBox(gap))).toBe(false);
    }
  });

  it("keeps moved labels off value ticks that extend into the plot", () => {
    const extra = { value_prefix: "Long value tick ".repeat(7) };
    for (const y of [4, 5, 6]) {
      const data = covered.map((r) => ({ ...r, v: Number(r.v) > 5 ? String(y + 0.15) : r.v! }));
      const s = spec({ y }, extra);
      for (const svg of [renderChart(s, data, opts).svg, chartOf(buildExportSvg(s, data))]) {
        const ref = labelBox(svg, LABEL);
        const ticks = [...svg.querySelectorAll(".tbl-y-tick-label text")];
        expect(ticks.length).toBeGreaterThan(0);
        for (const tick of ticks) expect(boxesMeet(ref, textBox(tick))).toBe(false);
      }
    }
  });

  for (const swapped of [false, true]) {
    it(`uses the drawn area stack order (${swapped ? "covered" : "clear"} after restacking)`, () => {
      const data = covered.flatMap((r) => [
        { ...r, s: swapped ? "Two" : "One" },
        { ...r, v: "2", s: swapped ? "One" : "Two" },
      ]);
      const extra = { chartType: "area" as const, series_order: ["One", "Two"] };
      const options = { ...opts, stackOrder: ["Two", "One"] };
      const placed = labelBox(renderChart(spec({}, extra), data, options).svg, LABEL);
      const held = labelBox(renderChart(spec({ labelPosition: "right" }, extra), data, options).svg, LABEL);
      if (swapped) expect(placed.x1).toBeLessThan(held.x1 - 20);
      else expect(placed).toEqual(held);
    });
  }

  for (const hand of [true, false]) {
    it(`avoids the final box of a ${hand ? "hand placed" : "automatic"} callout`, () => {
      const s = spec();
      s.annotations!.points = [{ x: "7", y: 5, label: "Callout text", ...(hand ? { dy: 7 } : {}) }];
      const svg = renderChart(s, covered, opts).svg;
      expect(boxesMeet(labelBox(svg, LABEL), labelBox(svg, "Callout text"))).toBe(false);
      expect(labelBox(svg, LABEL).x1).toBeLessThan(box(spec({ labelPosition: "right" })).x1);
      const exported = chartOf(buildExportSvg(s, covered));
      expect(boxesMeet(labelBox(exported, LABEL), labelBox(exported, "Callout text"))).toBe(false);
      const matching = renderChart(s, covered, { document, width: Number(exported.getAttribute("width")), height: Number(exported.getAttribute("height")) }).svg;
      expect(labelBox(matching, LABEL)).toEqual(labelBox(exported, LABEL));
    });
  }

  for (const kind of ["xAxis", "bands"] as const) {
    it(`avoids settled ${kind} text near the top`, () => {
      const s = spec({ y: 9.4 });
      if (kind === "xAxis") s.annotations!.xAxis = [{ x: 6, label: "Other label" }];
      else s.annotations!.bands = [{ start: "6", end: "7", label: "Other label" }];
      const data = covered.map((r) => ({ ...r, v: Number(r.v) > 5 ? "9.55" : r.v! }));
      const svg = renderChart(s, data, opts).svg;
      expect(boxesMeet(labelBox(svg, LABEL), labelBox(svg, "Other label"))).toBe(false);
      expect(labelBox(svg, LABEL).x1).toBeLessThan(box(spec({ y: 9.4, labelPosition: "right" }), data).x1);
      const exported = chartOf(buildExportSvg(s, data));
      expect(boxesMeet(labelBox(exported, LABEL), labelBox(exported, "Other label"))).toBe(false);
    });
  }

  it("delivers one unresolved warning through renderChart and the live console", () => {
    const all = bothBlocked;
    const warnings = renderChart(spec(), all, opts).labelWarnings!.filter((w) => w.includes("line or dot"));
    expect(warnings).toHaveLength(1);
    expect(calloutInkWarnings(spec(), all).filter((w) => w.includes("line or dot"))).toEqual(warnings);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const container = document.createElement("div");
    document.body.append(container);
    let unmount: (() => void) | undefined;
    try {
      unmount = mountChart(container, { spec: spec(), rows: all, width: 728, height: 400 });
      expect(warn.mock.calls.filter((args) => args.join(" ").includes("line or dot"))).toHaveLength(1);
    } finally {
      unmount?.();
      container.remove();
      warn.mockRestore();
    }
  });

  it("moves a covered default left along its line until its halo is 4px clear", () => {
    const svg = renderChart(spec(), covered, opts).svg;
    const moved = labelBox(svg, LABEL);
    const held = box(spec({ labelPosition: "right" }));
    expect(moved.x1).toBeLessThan(held.x1 - 20);
    expect(moved.y0).toBe(held.y0);
    expect(moved.y1).toBe(held.y1);
    const padded = { x0: moved.x0 - 5.5, x1: moved.x1 + 5.5, y0: moved.y0 - 5.5, y1: moved.y1 + 5.5 };
    for (const path of linePoints(svg)) for (let i = 1; i < path.length; i++) {
      const [x0, y0] = path[i - 1]!;
      const [x1, y1] = path[i]!;
      expect(segMeetsBox({ x0, y0, x1, y1 }, padded)).toBe(false);
    }
  });

  it("leaves a clear default at the explicit default position", () => {
    const clear = rows(Array(11).fill(1));
    expect(box(spec(), clear)).toEqual(box(spec({ labelPosition: "right" }), clear));
  });

  for (const marker of [{ labelPosition: "right" as const }, { labelDx: 0 }, { labelDy: 0 }]) {
    it(`respects ${Object.keys(marker)[0]}, including zero`, () => {
      expect(box(spec(marker))).toEqual(box(spec(marker), rows(Array(11).fill(1))));
      expect(calloutInkWarnings(spec(marker), covered).filter((w) => w.includes("line or dot"))).toEqual([]);
    });
  }

  it("stays on its default side and warns once when both sides are blocked", () => {
    const all = bothBlocked;
    expect(box(spec(), all)).toEqual(box(spec({ labelPosition: "right" }), all));
    expect(calloutInkWarnings(spec(), all).filter((w) => w.includes(LABEL) && w.includes("line or dot"))).toHaveLength(1);
  });

  for (const reversed of [false, true]) for (const label of [LABEL, "Reference\nthreshold"]) {
    it(`flips with exact bottom geometry (${reversed ? "reversed" : "normal"}, ${label})`, () => {
      const data = rows(Array(11).fill(reversed ? 4.85 : 5.15));
      const extra = { yAxisPolicy: { min: reversed ? 10 : 0, max: reversed ? 0 : 10 } };
      const s = spec({ label }, extra);
      const rendered = renderChart(s, data, opts);
      const flipped = labelBox(rendered.svg, label);
      expect(flipped).toEqual(labelBox(renderChart(spec({ label, labelSide: "bottom" }, extra), data, opts).svg, label));
      expect(flipped.y0).toBeGreaterThan(labelBox(renderChart(spec({ label, labelPosition: "right" }, extra), data, opts).svg, label).y1);
      expect(rendered.labelWarnings?.filter((w) => w.includes("line or dot")) ?? []).toEqual([]);
      expect(calloutInkWarnings(s, data).filter((w) => w.includes("line or dot"))).toEqual([]);
    });
  }

  for (const labelSide of ["top", "bottom"] as const) {
    it(`never flips an explicit ${labelSide} side`, () => {
      const data = rows(Array(11).fill(labelSide === "top" ? 5.15 : 4.75));
      expect(box(spec({ labelSide }), data)).toEqual(box(spec({ labelSide, labelPosition: "right" }), data));
      expect(calloutInkWarnings(spec({ labelSide }), data).filter((w) => w.includes("line or dot"))).toHaveLength(1);
    });
  }

  it("searches along the bottom after its default is blocked, with the author's bottom geometry", () => {
    const data = [...rows(Array(11).fill(5.15)), ...covered.map((r) => ({ ...r, s: "Two", v: Number(r.v) > 5 ? "4.75" : "1" }))];
    const flipped = box(spec(), data);
    expect(flipped).toEqual(box(spec({ labelSide: "bottom" }), data));
    expect(flipped.x1).toBeLessThan(box(spec({ labelSide: "bottom", labelPosition: "right" }), data).x1);
  });

  it("page, mount and export agree for a flipped label", () => {
    const data = rows(Array(11).fill(5.15));
    const exported = chartOf(buildExportSvg(spec(), data));
    const size = { document, width: Number(exported.getAttribute("width")), height: Number(exported.getAttribute("height")) };
    const expected = labelBox(exported, LABEL);
    expect(labelBox(renderChart(spec(), data, size).svg, LABEL)).toEqual(expected);
    expect(labelBox(renderChart(spec({ labelSide: "bottom" }), data, size).svg, LABEL)).toEqual(expected);
    const container = document.createElement("div");
    document.body.append(container);
    const unmount = mountChart(container, { spec: spec(), rows: data, width: size.width, height: size.height });
    try { expect(labelBox(chartOf(container), LABEL)).toEqual(expected); }
    finally { unmount(); container.remove(); }
  });

  it("keeps a flipped label off held callout text on page and export", () => {
    const data = rows(Array(11).fill(5.15));
    const s = spec();
    s.annotations!.points = [{ x: "9", y: 4.75, label: "Held callout", dx: 0, dy: 0 }];
    for (const svg of [renderChart(s, data, opts).svg, chartOf(buildExportSvg(s, data))]) {
      const size = { document, width: Number(svg.getAttribute("width")), height: Number(svg.getAttribute("height")) };
      const originalBottom = labelBox(renderChart(spec({ labelSide: "bottom", labelPosition: "right" }), data, size).svg, LABEL);
      const callout = labelBox(svg, "Held callout");
      expect(boxesMeet(originalBottom, callout)).toBe(true);
      const flipped = labelBox(svg, LABEL);
      expect(flipped.y0).toBe(originalBottom.y0);
      expect(flipped.x1).toBeLessThan(originalBottom.x1);
      expect(boxesMeet(flipped, callout)).toBe(false);
    }
  });

  for (const chartType of ["line", "area", "scatter", "dotplot", "dumbbell"] as const) {
    it(`${chartType}: moves on a categorical axis`, () => {
      // Keep both endpoints below the label on the left: a 1-to-7 stem would block that space.
      const data = chartType === "dumbbell" ? covered.flatMap((r) => [r, { ...r, v: Number(r.v) > 5 ? "7" : "2", s: "Two" }]) : covered;
      const extra = { chartType, xAxisType: "categorical" as const, orientation: "vertical" as const };
      expect(box(spec({}, extra), data).x1).toBeLessThan(box(spec({ labelPosition: "right" }, extra), data).x1);
    });
  }

  it("dumbbell: stays and warns when categorical stems leave no stretch wide enough", () => {
    const data = rows(Array(11).fill(1)).flatMap((r) => [r, { ...r, v: "7", s: "Two" }]);
    const extra = { chartType: "dumbbell" as const, xAxisType: "categorical" as const, orientation: "vertical" as const };
    expect(box(spec({}, extra), data)).toEqual(box(spec({ labelPosition: "right" }, extra), data));
    expect(calloutInkWarnings(spec({}, extra), data).filter((w) => w.includes(LABEL) && w.includes("line or dot"))).toHaveLength(1);
  });

  it("moves on a temporal axis", () => {
    const data = covered.map((r, i) => ({ ...r, x: `2020-${String(i + 1).padStart(2, "0")}-01` }));
    const extra = { xAxisType: "temporal" as const };
    expect(box(spec({}, extra), data).x1).toBeLessThan(box(spec({ labelPosition: "right" }, extra), data).x1);
  });

  it("uses screen directions on a reversed value axis", () => {
    const reversed = { yAxisPolicy: { min: 10, max: 0 } };
    const data = covered.map((r) => ({ ...r, v: Number(r.v) > 5 ? "4.85" : "9" }));
    expect(box(spec({}, reversed), data).x1).toBeLessThan(box(spec({ labelPosition: "right" }, reversed), data).x1);
  });

  it("also places legacy yAxisPolicy markers and reports their unresolved collisions", () => {
    const s = spec({}, { annotations: undefined, yAxisPolicy: { min: 0, max: 10, markers: [{ y: 5, label: LABEL }] } });
    expect(box(s).x1).toBeLessThan(box(spec({ labelPosition: "right" })).x1);
    expect(calloutInkWarnings(s, bothBlocked).filter((w) => w.includes(LABEL))).toHaveLength(1);
  });

  for (const labelSide of ["middle", "bottom"] as const) {
    it(`keeps the ${labelSide} side when sliding`, () => {
      const data = covered.map((r) => ({ ...r, v: Number(r.v) > 5 ? (labelSide === "middle" ? "5" : "4.7") : r.v! }));
      const placed = box(spec({ labelSide }), data);
      const held = box(spec({ labelSide, labelPosition: "right" }), data);
      expect(placed.x1).toBeLessThan(held.x1);
      expect(placed.y0).toBe(held.y0);
    });
  }

  it("page and export place a moved label alike at matching chart dimensions", () => {
    const exported = chartOf(buildExportSvg(spec(), covered));
    const size = { document, width: Number(exported.getAttribute("width")), height: Number(exported.getAttribute("height")) };
    const live = renderChart(spec(), covered, size).svg;
    expect(labelBox(live, LABEL)).toEqual(labelBox(exported, LABEL));
    expect(labelBox(live, LABEL).x1).toBeLessThan(labelBox(renderChart(spec({ labelPosition: "right" }), covered, size).svg, LABEL).x1);
    const container = document.createElement("div");
    document.body.append(container);
    const unmount = mountChart(container, { spec: spec(), rows: covered, width: size.width, height: size.height });
    try {
      expect(labelBox(chartOf(container), LABEL)).toEqual(labelBox(exported, LABEL));
    } finally {
      unmount();
      container.remove();
    }
  });
});

describe("the horizontal search geometry", () => {
  const label = { box: { x0: 70, x1: 90, y0: 40, y1: 50 }, letters: [{ x0: 72, x1: 88, y0: 42, y1: 48 }], held: false };
  const scene: Omit<TickScene, "ticks" | "plates"> = {
    frame: { x0: 0, x1: 120, y0: 0, y1: 100 }, yDomain: [0, 100], x: { domain: [0, 120] }, clipped: true,
    marks: { paths: [{ points: [[80, 100], [80, 0]], half: 1 }], dots: [] },
  };
  it("tries the opposite default first, then nearest steps while avoiding text and 4px of data", () => {
    const opposite = { x0: 70, x1: 90, y0: 60, y1: 70 };
    const full = { ...scene, marks: { paths: [{ points: [[0, 55], [120, 55]] as Array<[number, number]>, half: 1 }], dots: [] } };
    const l = { ...label, opposite };
    expect(clearLineLabels([l], full)).toEqual([{ shift: 0, covered: false, flipped: true }]);
    expect(clearLineLabels([l], full, [opposite])).toEqual([{ shift: -20, covered: false, flipped: true }]);
    // A second mark reaches into the opposite box's 4px padding, even without touching its halo.
    const blocked = { ...full, marks: { ...full.marks, paths: [...full.marks.paths, { points: [[0, 42], [120, 42]] as Array<[number, number]>, half: 1 }] } };
    expect(clearLineLabels([l], blocked)).toEqual([{ shift: 0, covered: true }]);
  });
  it("takes the nearest 2px step, left before right on a tie, with 4px off the stroke", () => {
    // At -14 the halo's right edge is 76, only 3px from the stroke at 79. -16 leaves 5px.
    expect(clearLineLabels([label], scene)).toEqual([{ shift: -16, covered: false }]);
  });
  it("takes the equally near right position when another label occupies the left", () => {
    const other = { box: { x0: 52, x1: 68, y0: 40, y1: 50 }, letters: [], held: true };
    expect(clearLineLabels([label, other], scene)[0]).toEqual({ shift: 16, covered: false });
  });
  it("does not fall back to a place with less than 4px clearance", () => {
    const narrow = { ...scene, frame: { ...scene.frame, x0: 60, x1: 100 }, x: { domain: [60, 100] as [number, number] } };
    expect(clearLineLabels([label], narrow)).toEqual([{ shift: 0, covered: true }]);
  });
  it("prepares a 10,000-point obstacle once for a blocked search", () => {
    let reads = 0;
    const path = {
      get points(): Array<[number, number]> {
        reads++;
        return Array.from({ length: 10000 }, (_, i) => [i * 120 / 9999, 55]);
      },
      half: 1,
    };
    expect(clearLineLabels([label], { ...scene, marks: { paths: [path], dots: [] } })).toEqual([{ shift: 0, covered: true }]);
    expect(reads).toBe(1);
  });
  it("avoids settled annotation boxes as well as horizontal labels", () => {
    expect(clearLineLabels([label], scene, [{ x0: 52, x1: 68, y0: 40, y1: 50 }])[0]).toEqual({ shift: 16, covered: false });
  });
  it("does not move for marks in a gap between lines of text", () => {
    const gap = { ...label, box: { x0: 70, x1: 90, y0: 30, y1: 60 }, letters: [{ x0: 72, x1: 88, y0: 32, y1: 38 }, { x0: 72, x1: 88, y0: 52, y1: 58 }] };
    const line = { ...scene, marks: { paths: [{ points: [[0, 55], [120, 55]] as Array<[number, number]>, half: 1 }], dots: [] } };
    expect(clearLineLabels([gap], line)).toEqual([{ shift: 0, covered: false }]);
  });
});
