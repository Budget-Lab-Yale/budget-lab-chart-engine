// @vitest-environment jsdom
// A timeline label the frame would cut as it really draws gets room: the track's end moves in for an
// end label, down to a floor, and any other label slides or wraps (print's rule: latex-templates
// tblchart_timeline.lua M.whole, M.track_ends).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { layoutTimeline, layoutTimelineWhole, trackEnds, verticalFrameWidth, TL_GEOM, type LayoutEvent, type TimelineLayout, type TimelineLayoutInput } from "../src/engine/timeline-layout";
import { pinTimeline, prepareTimeline, renderTimeline, resolveTimelineOrientation, timelineExportFrame, timelineHeight } from "../src/engine/marks/timeline";
import { buildExportSvg } from "../src/embed/export-png";
import { timelineRealWidth, timelineTextWidth, type TimelineWeight } from "../src/engine/timeline-text";
import { resolveTimelineConfig } from "../src/spec/timeline";
import { parseDate } from "../src/spec/parse-time";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ARROWS = "A → B → C → D → E → F";
let id = 0;
const ev = (start: string, title: string, o: Partial<LayoutEvent> = {}): LayoutEvent => ({
  id: id++, start: parseDate(start), end: null, ongoing: false, category: "", dateText: start.slice(0, 4),
  title, description: null, projected: false, ...o,
});
const input = (events: LayoutEvent[], o: Partial<TimelineLayoutInput> = {}): TimelineLayoutInput => ({
  events, width: 728, orientation: "horizontal", spacing: "proportional", lanes: null, axis: false,
  labelWidth: 150, maxRows: 2, ...o,
});
/** The table's width, `k` times over: a page font that draws wider than the estimate. */
const wider = (k: number) => (s: string, z: number, w: TimelineWeight): number => timelineTextWidth(s, z, w) * k;
const box = (l: TimelineLayout, e: LayoutEvent) => l.labels.find((x) => x.id === e.id)!.box;
const cx = (l: TimelineLayout, e: LayoutEvent): number => l.markers.find((m) => m.id === e.id)!.cx;
/** The most any label line crosses [left, width] at its real width. */
const overhang = (l: TimelineLayout, width: (s: string, z: number, w: TimelineWeight) => number): number =>
  Math.max(...l.labels.flatMap((lab) => lab.lines.map((ln) => {
    const w = ln.role === "date" ? width(ln.text, 13, 700) : width(ln.text, ln.role === "title" ? 12 : 11, 500);
    const x0 = ln.x - (ln.anchor === "middle" ? w / 2 : ln.anchor === "end" ? w : 0);
    return Math.max((l.orientation === "horizontal" ? l.rules[0]!.x1 : 0) - x0, x0 + w - l.width);
  })));

describe("timelineRealWidth", () => {
  it("is the estimate for text the table covers, and wider for Figtree's arrows", () => {
    expect(timelineRealWidth("Policy begins", 12, 500)).toBe(timelineTextWidth("Policy begins", 12, 500));
    expect(timelineRealWidth(ARROWS, 12, 500) - timelineTextWidth(ARROWS, 12, 500)).toBeGreaterThan(5);
  });
});

describe("trackEnds", () => {
  it("unpinned: the limits themselves", () => {
    expect(trackEnds(4.5, 700, 60, 650, 0, 1)).toEqual([60, 650]);
    expect(trackEnds(4.5, 700, 2, 720, 0, 1)).toEqual([4.5, 700]);
  });
  it("pinned: the first and last dates stay clear of their limits, as far apart as they can be", () => {
    for (const [u0, u1] of [[0.1, 0.9], [0.4, 0.6], [0, 0.5], [0.5, 1], [0.05, 0.98]] as const) {
      const [r0, r1] = trackEnds(4.5, 700, 80, 640, u0, u1);
      const at = (u: number): number => r0 * (1 - u) + r1 * u;
      expect(r0).toBeGreaterThanOrEqual(4.5 - 1e-6);
      expect(r1).toBeLessThanOrEqual(700 + 1e-6);
      expect(at(u0)).toBeGreaterThanOrEqual(80 - 1e-5);
      expect(at(u1)).toBeLessThanOrEqual(640 + 1e-5);
    }
  });
});

describe("room for a cut end label, across", () => {
  const first = ev("2001", ARROWS), last = ev("2020", ARROWS);
  const middle = [ev("2008", "Rule"), ev("2014", "Review")];

  it("moves the track's end in by half the extra width, on that side only, and keeps the lines", () => {
    const inp = input([first, ...middle, ev("2020", "End")]);
    const before = layoutTimeline(inp);
    const after = layoutTimelineWhole(inp, timelineRealWidth);
    const extra = timelineRealWidth(ARROWS, 12, 500) - timelineTextWidth(ARROWS, 12, 500);
    expect(overhang(before, timelineRealWidth)).toBeCloseTo(extra / 2, 6);
    expect(overhang(after, timelineRealWidth)).toBeLessThanOrEqual(1e-6);
    expect(cx(after, first) - cx(before, first)).toBeCloseTo(extra / 2, 6);
    expect(cx(after, inp.events[3]!)).toBe(cx(before, inp.events[3]!));
    expect(after.labels[0]!.lines.map((l) => l.text)).toEqual(["2001", ARROWS]);
  });

  it("both ends, and in lanes right of the names", () => {
    for (const lanes of [null, [{ key: "a", label: "House" }, { key: "b", label: "Senate" }]]) {
      const l = layoutTimelineWhole(input([{ ...first, category: "a" }, { ...last, category: "b" }], { lanes, width: 520 }), timelineRealWidth);
      expect(overhang(l, timelineRealWidth)).toBeLessThanOrEqual(1e-6);
      for (const e of [first, last]) expect((box(l, e).x0 + box(l, e).x1) / 2).toBeCloseTo(cx(l, e), 6);
    }
  });

  it("with nothing cut the layout is unchanged", () => {
    const inp = input([ev("2001", "Start"), first, ev("2020", "End")].map((e, i) => ({ ...e, start: parseDate(String(2001 + i * 9)) })), { axis: true });
    expect(layoutTimelineWhole(inp, timelineRealWidth)).toEqual(layoutTimeline(inp));
  });

  it("the floor: the end that needs less gets room, then neither, and every label stays whole", () => {
    const wide = (n: number): string => Array.from({ length: n }, () => "word").join(" ");
    const both = [ev("2001", wide(10)), ev("2020", wide(8))];
    const seen = new Set<string>();
    for (let width = 480; width <= 700; width += 5) {
      const inp = input(both, { width, labelWidth: 400 });
      const real = wider(1.4);
      const base = layoutTimeline(inp), l = layoutTimelineWhole(inp, real);
      const moved = [cx(l, both[0]!) - cx(base, both[0]!) > 1e-6, cx(base, both[1]!) - cx(l, both[1]!) > 1e-6];
      seen.add(moved.join());
      const track = cx(l, both[1]!) - cx(l, both[0]!);
      expect(track).toBeGreaterThanOrEqual(Math.min(width / 3, cx(base, both[1]!) - cx(base, both[0]!)) - 1e-6);
      expect(overhang(l, real)).toBeLessThanOrEqual(1e-6);
    }
    expect([...seen].sort()).toEqual(["false,false", "false,true", "true,true"]);
  });
});

describe("a cut label, down", () => {
  const title = "A → B → C → D → E → F → G → H → I → J → K → L → M → N → O → P → Q → R → S → T";
  it("wraps in its column by its real width; the track stays", () => {
    const inp = input([ev("2001", title), ev("2020", "End")], { orientation: "vertical", width: 340 });
    const before = layoutTimeline(inp), after = layoutTimelineWhole(inp, timelineRealWidth);
    expect(overhang(before, timelineRealWidth)).toBeGreaterThan(1);
    expect(overhang(after, timelineRealWidth)).toBeLessThanOrEqual(0.5);
    expect(after.labels[0]!.lines.filter((l) => l.role === "title").map((l) => l.text).join(" ")).toBe(title);
    expect(after.markers).toHaveLength(2);
  });

  it("the PNG's trimmed frame widens for it instead", () => {
    const one = "A → B → C → D → E → F → G → H → I → J → K → L → M → N → O → P"; // fits the widest column, not the trimmed frame
    const spec = { chartType: "timeline", xAxisType: "temporal", title: "t", data: "d.csv", orientation: "vertical" } as ChartSpec;
    const rows = [{ time: "2001", label: one }, { time: "2020", label: "End" }] as TidyRow[];
    const { chartW, budgetWidth } = timelineExportFrame(spec, rows);
    const frameInput = input([ev("2001", one), ev("2020", "End")], { orientation: "vertical", width: budgetWidth! });
    const trimmed = verticalFrameWidth(frameInput, TL_GEOM.minLiveWidth, () => 0);
    expect(chartW).toBeGreaterThan(trimmed + 5);
    expect(chartW).toBeLessThanOrEqual(budgetWidth!);
    const l = renderTimeline(spec, rows, { width: chartW, document, timelineBudgetWidth: budgetWidth! }).svg;
    expect(Number(l.getAttribute("height"))).toBe(timelineHeight(spec, rows, chartW, undefined, budgetWidth));
    expect(buildExportSvg(spec, rows).querySelector(".tbl-timeline-label")!.textContent).toContain(one);
    for (const t of buildExportSvg(spec, rows).querySelectorAll(".tbl-timeline-label text")) {
      const w = timelineRealWidth(t.textContent!, Number(t.getAttribute("font-size")), Number(t.getAttribute("font-weight")) as TimelineWeight);
      expect(Number(t.getAttribute("x")) + w).toBeLessThanOrEqual(chartW + 0.5);
    }
  });
});

describe("drawn", () => {
  const spec = { chartType: "timeline", xAxisType: "temporal", title: "t", data: "d.csv" } as ChartSpec;
  const rows = [{ time: "2001", label: ARROWS }, { time: "2010", label: "Mid" }, { time: "2020", label: "End" }] as TidyRow[];
  it("the export makes the same room as the screen", () => {
    const at = (svg: Element): string => svg.querySelector(".tbl-timeline-marker")!.getAttribute("cx")!;
    const width = timelineExportFrame(spec, rows).chartW;
    const live = at(renderTimeline(spec, rows, { width, document }).svg);
    expect(at(buildExportSvg(spec, rows))).toBe(live);
    expect(Number(live)).toBeCloseTo(timelineRealWidth(ARROWS, 12, 500) / 2, 1);
  });
});

/** Print's own results (texlua on its tblchart_timeline.lua, TZ=UTC), over random timelines where it made
 *  room for a label or pinned the axis. `k` and `arrow` stand in for the page's font: the table's width
 *  times k, and `arrow` px more per arrow. */
describe("print's results", () => {
  interface Case {
    spec: ChartSpec; rows: TidyRow[]; width: number; k: number; arrow: number;
    print: { orientation: "horizontal" | "vertical"; height: number; boxes: number[][]; marks: number[][] };
  }
  const cases = JSON.parse(readFileSync("test/fixtures/timeline-print.json", "utf8")) as Case[];
  it("covers both orientations and pinned axes", () => {
    expect(cases).toHaveLength(100);
  });
  it.each(cases.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    const real = (s: string, z: number, w: TimelineWeight): number =>
      Math.max(timelineTextWidth(s, z, w), timelineTextWidth(s.trim(), z, w) * c.k + (s.split("→").length - 1) * c.arrow);
    const { events: all, seriesNames } = prepareTimeline(c.spec, c.rows);
    const { events, domain } = pinTimeline(c.spec, all);
    const orientation = resolveTimelineOrientation(c.spec, c.rows, c.width);
    expect(orientation).toBe(c.print.orientation);
    const cfg = resolveTimelineConfig(c.spec);
    const lanes = cfg.lanes && (orientation === "horizontal" || seriesNames.length === 2) ? seriesNames.map((k) => ({ key: k, label: k })) : null;
    const l = layoutTimelineWhole({
      events, width: c.width, orientation, spacing: cfg.spacing, lanes, axis: cfg.axis, labelWidth: cfg.labelWidth,
      maxRows: cfg.maxRows, ...(domain ? { domain } : {}),
    }, real);
    expect(l.height).toBe(c.print.height);
    const near = (got: number[][], want: number[][]): void => {
      expect(got.length).toBe(want.length);
      got.forEach((g, i) => g.forEach((v, j) => expect(Math.abs(v - want[i]![j]!), `row ${i}`).toBeLessThanOrEqual(0.002)));
    };
    near(l.labels.map((b) => [b.id, b.box.x0, b.box.y0, b.box.x1, b.box.y1]), c.print.boxes);
    near([...l.markers.map((m) => [m.id, m.cx]), ...l.spans.map((s) => [s.id, s.x])], c.print.marks);
  });
});

it("keeps the marker inside the frame however little room there is", () => {
  const l = layoutTimelineWhole(input([ev("2001", ARROWS), ev("2020", ARROWS)], { width: 280 }), wider(2));
  for (const m of l.markers) expect(m.cx).toBeGreaterThanOrEqual(TL_GEOM.dotR);
});
