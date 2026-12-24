// @vitest-environment jsdom
//
// Auto-placement for point-callout labels, as rendered: a callout WITHOUT an explicit dx/dy is moved
// off what it would sit on; one WITH an explicit dx or dy is pinned and the others route around it.
// The rule itself is tested in callout-placement.test.ts, and what it clears in callout-dodge.test.ts.
import { describe, it, expect } from "vitest";
import { parse as parseYaml } from "yaml";
import { MARK_POINT_R } from "../src/engine/theme";
import { renderChart } from "../src/engine/index";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { translateOf } from "./helpers/geometry";
import { barRects, boxMeetsDisk, boxesMeet, circles, labelBox, leaders, segMeetsBox } from "./helpers/callout-geometry";

// ---------------------------------------------------------------------------
// Rendered — the four-callout scorecard shape from the issue
// ---------------------------------------------------------------------------

const rowsOf = (o: Record<string, string>[]): TidyRow[] => o as unknown as TidyRow[];
const LABEL_CHAR_PX = 6.2;
const LABEL_ROW_H = 13;

const SCORECARD = {
  title: "T",
  chartType: "scatter",
  xAxisType: "numeric",
  data: "d.csv",
  columns: { x: "x", value: "y", series: "g", point_label: "period" },
} as unknown as ChartSpec;

// Two points share an exact x; the other two sit within a few px of them. Their labels all default
// to 6px above their point, so they overlap in every pairing.
const ROWS = rowsOf([
  { x: "2.5936", y: "-0.121", g: "Recent", period: "2025a" },
  { x: "2.3211", y: "-0.150", g: "Recent", period: "2025b" },
  { x: "2.3211", y: "-0.140", g: "Recent", period: "2025b*" },
  { x: "2.2850", y: "-0.130", g: "Recent", period: "2026a" },
  { x: "0.5", y: "-1.5", g: "Earlier", period: "2001" },
  { x: "3.5", y: "1.5", g: "Earlier", period: "2009" },
  // Interior and isolated: the byte-identity gate needs a point whose CENTRED label sits wholly
  // inside the frame, which the two rows above (the x-domain's own endpoints, so px lands exactly
  // on an inner edge) cannot provide. MID shares 2009's y and sits ~145px to its left — clear of
  // 2009's centred label box, inside its flipped one.
  { x: "2.845", y: "1.5", g: "Earlier", period: "MID" },
  { x: "1.5", y: "0.4", g: "Earlier", period: "LONE" },
]);

const withPoints = (points: unknown[]): ChartSpec => ({ ...SCORECARD, annotations: { points } }) as unknown as ChartSpec;

/** Absolute (x, y) of a <text>, accumulating every translate() up to the <svg> (Plot puts the mark's
 *  dx/dy on the group and the data position on the element). */
function absPos(el: Element): { x: number; y: number } {
  const [x, y] = translateOf(el);
  return { x, y };
}

function labelBoxes(svg: SVGSVGElement, labels: string[]): Array<{ label: string; x0: number; x1: number; y: number }> {
  return labels.map((label) => {
    const el = Array.from(svg.querySelectorAll("text")).find((t) => t.textContent === label);
    expect(el, label).toBeDefined();
    const { x, y } = absPos(el!);
    const w = label.length * LABEL_CHAR_PX;
    return { label, x0: x - w / 2, x1: x + w / 2, y };
  });
}

// Labels spread to exactly one row apart come back from the transform arithmetic a rounding hair
// under 13, so the vertical test carries an epsilon.
const boxesOverlap = (a: { x0: number; x1: number; y: number }, b: { x0: number; x1: number; y: number }): boolean =>
  a.x0 < b.x1 && b.x0 < a.x1 && Math.abs(a.y - b.y) < LABEL_ROW_H - 1e-6;

describe("annotations.points — rendered auto-placement", () => {
  const FOUR = ["2025a", "2025b", "2025b*", "2026a"];

  it("four colliding callouts with no dx/dy render four labels whose estimated boxes do not overlap", () => {
    const { svg } = renderChart(withPoints(FOUR.map((p) => ({ point: p, label: "{point_label}" }))), ROWS, { width: 720, height: 400, document });
    const boxes = labelBoxes(svg as SVGSVGElement, FOUR);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        expect(boxesOverlap(boxes[i]!, boxes[j]!), `${boxes[i]!.label} vs ${boxes[j]!.label}`).toBe(false);
      }
    }
  });

  it("the same callouts WOULD overlap at their default offsets (the test above is not vacuous)", () => {
    // Pin every label with an explicit dy equal to the default, so placement leaves them alone.
    const { svg } = renderChart(withPoints(FOUR.map((p) => ({ point: p, label: "{point_label}", dy: 6 }))), ROWS, { width: 720, height: 400, document });
    const boxes = labelBoxes(svg as SVGSVGElement, FOUR);
    expect(boxesOverlap(boxes[1]!, boxes[2]!)).toBe(true);
  });

  it("an explicit dy on one callout is preserved exactly while the others move around it", () => {
    const pinnedAlone = renderChart(withPoints([{ point: "2025b*", label: "{point_label}", dy: 20 }]), ROWS, { width: 720, height: 400, document });
    const all = renderChart(
      withPoints(FOUR.map((p) => (p === "2025b*" ? { point: p, label: "{point_label}", dy: 20 } : { point: p, label: "{point_label}" }))),
      ROWS,
      { width: 720, height: 400, document },
    );
    const alone = labelBoxes(pinnedAlone.svg as SVGSVGElement, ["2025b*"])[0]!;
    const boxes = labelBoxes(all.svg as SVGSVGElement, FOUR);
    const pinned = boxes[2]!;
    expect(pinned.y).toBe(alone.y);
    expect(pinned.x0).toBe(alone.x0);
    for (const b of boxes) if (b !== pinned) expect(boxesOverlap(b, pinned), b.label).toBe(false);
  });

  it("an explicit dx also pins (the figure7 fixture shape: connector + dx) — its position is unchanged by a neighbour", () => {
    const one = renderChart(withPoints([{ point: "2025b", label: "Peak", connector: true, dx: -16 }]), ROWS, { width: 720, height: 400, document });
    const two = renderChart(
      withPoints([{ point: "2025b", label: "Peak", connector: true, dx: -16 }, { point: "2025b*", label: "Other", connector: true }]),
      ROWS,
      { width: 720, height: 400, document },
    );
    const a = labelBoxes(one.svg as SVGSVGElement, ["Peak"])[0]!;
    const b = labelBoxes(two.svg as SVGSVGElement, ["Peak"])[0]!;
    expect(b.y).toBe(a.y);
    expect(b.x0).toBe(a.x0);
  });

  it("a callout that collides with nothing keeps its default offset exactly", () => {
    // Away from any marker the default is 6px up: pinning it with an explicit `dy: 6` must land on
    // the same pixel. Over a marker it is raised to where `position: above` puts it.
    const free = { x: "1.5", y: -0.6, label: "Free" };
    const one = (p: unknown): SVGSVGElement => renderChart(withPoints([p]), ROWS, { width: 720, height: 400, document }).svg as SVGSVGElement;
    const { svg } = renderChart(withPoints([free, { point: "LONE", label: "Lonely" }]), ROWS, { width: 720, height: 400, document });
    const [f, l] = labelBoxes(svg as SVGSVGElement, ["Free", "Lonely"]);
    expect(f).toEqual(labelBoxes(one({ ...free, dy: 6 }), ["Free"])[0]);
    expect(l).toEqual(labelBoxes(one({ point: "LONE", label: "Lonely", position: "above" }), ["Lonely"])[0]);
  });

  it("two wrapped (maxWidth) labels at one point are spread by two rows, not one", () => {
    // maxWidth: 10 forces one word per line, so each label is two text rows tall.
    const { svg } = renderChart(
      withPoints([{ point: "2025b", label: "Alpha beta", maxWidth: 10 }, { point: "2025b*", label: "Gamma delta", maxWidth: 10 }]),
      ROWS,
      { width: 720, height: 400, document },
    );
    const texts = Array.from(svg.querySelectorAll("text"));
    const a = texts.find((t) => (t.textContent ?? "").includes("Alpha"))!;
    const g = texts.find((t) => (t.textContent ?? "").includes("Gamma"))!;
    expect(a.querySelectorAll("tspan").length).toBe(2);
    expect(Math.abs(absPos(a).y - absPos(g).y)).toBeGreaterThanOrEqual(2 * LABEL_ROW_H - 1e-6);
  });

  it("runs on a categorical x-axis: two callouts on one point are told apart", () => {
    const spec = {
      title: "T", chartType: "line", xAxisType: "categorical", data: "d.csv",
      annotations: { points: [{ x: "a", y: 1, label: "One" }, { x: "a", y: 1, label: "Two" }] },
    } as unknown as ChartSpec;
    const rows = rowsOf([{ time: "a", series: "s", value: "1" }, { time: "b", series: "s", value: "2" }]);
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    expect(boxesMeet(labelBox(svg, "One"), labelBox(svg, "Two"))).toBe(false);
  });

  it("is gated off when the render has no width/height: colliding callouts keep their default offsets", () => {
    const { svg } = renderChart(withPoints([{ point: "2025b", label: "PLAIN" }, { point: "2025b*", label: "STAR" }]), ROWS, { document });
    const [plain, star] = labelBoxes(svg as SVGSVGElement, ["PLAIN", "STAR"]);
    // 2025b and 2025b* share an x and differ by 0.01 in y, so at the default offset the two labels
    // overlap by a row — which placement would otherwise have fixed.
    expect(Math.abs(plain!.y - star!.y)).toBeLessThan(LABEL_ROW_H);
  });

  it("two callouts on one spot part above and below it, touching their points, with no leader", () => {
    const { svg } = renderChart(
      withPoints([{ point: "2025b", label: "{point_label}", connector: true }, { point: "2025b*", label: "{point_label}", connector: true }]),
      ROWS,
      { width: 720, height: 400, document },
    );
    const boxes = labelBoxes(svg as SVGSVGElement, ["2025b", "2025b*"]);
    expect(boxesOverlap(boxes[0]!, boxes[1]!)).toBe(false);
    for (const label of ["2025b", "2025b*"]) for (const d of circles(svg)) expect(boxMeetsDisk(labelBox(svg, label), d), label).toBe(false);
    expect(svg.querySelectorAll('g[aria-label="arrow"] path').length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Rendered — the horizontal flip at the frame edges, and explicit line breaks
// ---------------------------------------------------------------------------

// The inner plot frame at 720x400 (TBL_MARGIN_LEFT 44, TBL_MARGIN_RIGHT 16). Plot adds a half-pixel
// crisp-edge offset to text, so the edge assertions carry a 1px tolerance. The two thresholds are
// asymmetric: CANVAS_RIGHT on the right (a label overhanging only the empty right margin does not
// flip; the frame hold shifts it inside instead), FRAME_LEFT on the left (that margin holds the
// y-tick labels).
const FRAME_LEFT = 44;
const FRAME_RIGHT = 720 - 16;
const CANVAS_RIGHT = 720;
// 28 chars — the unreadable label from the 1.14.0 visual review, wide enough (~174px) that a
// centred box at either frame edge hangs well outside it.
const LONG = "2026a at x=2.285011857607663";

/** One callout label's anchor (null is Plot's omitted default, "middle") and the absolute box that
 *  anchor puts it in — the estimate the flip decision is made on. */
function anchoredBox(svg: SVGSVGElement, label: string): { anchor: string | null; x: number; y: number; x0: number; x1: number } {
  const el = Array.from(svg.querySelectorAll("text")).find((t) => (t.textContent ?? "") === label);
  expect(el, label).toBeDefined();
  const anchor = (el!.parentElement as Element).getAttribute("text-anchor");
  const { x, y } = absPos(el!);
  const w = label.length * LABEL_CHAR_PX;
  const x0 = anchor === "end" ? x - w : anchor === "start" ? x : x - w / 2;
  return { anchor, x, y, x0, x1: x0 + w };
}

/** A row's point px (plus Plot's half-pixel text offset, as `anchoredBox` reads it): a one-letter
 *  label pinned end-anchored 3px left of the point lies inside the frame (its 1.5px halo rim
 *  included), so it is drawn as written. */
function pointX(period: string): number {
  const { svg } = renderChart(withPoints([{ point: period, label: "x", dx: -3, dy: -20 }]), ROWS, { width: 720, height: 400, document });
  return anchoredBox(svg as SVGSVGElement, "x").x + 3;
}

describe("annotations.points — labels that would leave the frame flip to the inside", () => {
  it("a long auto-placed label at the right edge is anchored end and drawn 6px LEFT of its point", () => {
    const { svg } = renderChart(withPoints([{ x: "3.5", y: 0.4, label: LONG }]), ROWS, { width: 720, height: 400, document });
    const b = anchoredBox(svg as SVGSVGElement, LONG);
    expect(b.anchor).toBe("end");
    expect(b.x1).toBeLessThanOrEqual(FRAME_RIGHT + 1);
    expect(b.x).toBeCloseTo(pointX("2009") - 6, 6);
  });

  it("runs on a temporal axis too, where the last point also sits on the inner right edge", () => {
    const spec = {
      title: "T", chartType: "line", xAxisType: "temporal", data: "d.csv",
      annotations: { points: [{ x: "2021-12-01", y: 1.5, label: LONG }] }, // below the line
    } as unknown as ChartSpec;
    const rows = rowsOf([
      { time: "2021-01-01", series: "a", value: "1" },
      { time: "2021-06-15", series: "a", value: "2" },
      { time: "2021-12-01", series: "a", value: "3" },
    ]);
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const b = anchoredBox(svg as SVGSVGElement, LONG);
    expect(b.anchor).toBe("end");
    expect(b.x1).toBeLessThanOrEqual(FRAME_RIGHT + 1);
  });

  it("is gated off on a categorical x-axis, which has no numeric domain to measure px against", () => {
    const spec = {
      title: "T", chartType: "bar", xAxisType: "categorical", data: "d.csv",
      annotations: { points: [{ x: "b", y: 1, label: LONG }] },
    } as unknown as ChartSpec;
    const rows = rowsOf([{ time: "a", series: "s", value: "1" }, { time: "b", series: "s", value: "2" }]);
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    expect(anchoredBox(svg as SVGSVGElement, LONG).anchor).toBeNull();
  });

  it("the same label centred would have run off the CANVAS (the test above is not vacuous)", () => {
    // The centred box the flip is decided on, from the point's px (a pinned label is held inside the
    // frame, so a pinned render no longer shows it hanging off).
    expect(pointX("2009") + (LONG.length * LABEL_CHAR_PX) / 2).toBeGreaterThan(CANVAS_RIGHT);
  });

  it("a right-side label that overhangs the FRAME but stays on the canvas does NOT flip; it is shifted inside", () => {
    // The asymmetry: centred, it would overhang only the empty right margin, so it keeps the middle
    // anchor, and the frame hold moves it left by the least shift (less than half its width), where
    // a flip would have put it wholly left of its point.
    const auto = renderChart(withPoints([{ point: "2009", label: "Right" }]), ROWS, { width: 720, height: 400, document });
    const a = anchoredBox(auto.svg as SVGSVGElement, "Right");
    const px = pointX("2009");
    expect(px + ("Right".length * LABEL_CHAR_PX) / 2).toBeGreaterThan(FRAME_RIGHT);
    expect(px + ("Right".length * LABEL_CHAR_PX) / 2).toBeLessThanOrEqual(CANVAS_RIGHT);
    expect(a.anchor).toBeNull();
    expect(a.x).toBeLessThan(px);
    expect(a.x).toBeGreaterThan(px - ("Right".length * LABEL_CHAR_PX) / 2);
  });

  it("a right-side label whose flip would overrun the LEFT gutter stays centred", () => {
    // ~694px wide at the right edge of a 660px frame: it runs off the canvas centred, but anchoring
    // it end would put its start 3.6px from the canvas left, inside the tick-label gutter. Flipping
    // would only trade which end is cut off, so it does not happen.
    const nearlyFrameWide = LONG.repeat(4);
    const { svg } = renderChart(withPoints([{ point: "2009", label: nearlyFrameWide }]), ROWS, { width: 720, height: 400, document });
    expect(anchoredBox(svg as SVGSVGElement, nearlyFrameWide).anchor).toBeNull();
  });

  it("and the mirror: a left-side label whose flip would run off the CANVAS stays centred", () => {
    // The same ~694px label on the LEFTmost point. Centred it crosses the frame edge into the
    // gutter, so the left threshold asks for a flip; anchored start it would end at 744px, past the
    // 720px canvas. Same expression, opposite direction.
    const nearlyFrameWide = LONG.repeat(4);
    const { svg } = renderChart(withPoints([{ point: "2001", label: nearlyFrameWide }]), ROWS, { width: 720, height: 400, document });
    expect(anchoredBox(svg as SVGSVGElement, nearlyFrameWide).anchor).toBeNull();
  });

  it("mirrors at the left edge: anchored start and drawn to the RIGHT of its point", () => {
    const { svg } = renderChart(withPoints([{ point: "2001", label: LONG }]), ROWS, { width: 720, height: 400, document });
    const b = anchoredBox(svg as SVGSVGElement, LONG);
    expect(b.anchor).toBe("start");
    expect(b.x0).toBeGreaterThanOrEqual(FRAME_LEFT - 1);
  });

  it("a left-side label still inside the canvas flips, because that margin is the tick-label gutter", () => {
    // 14 chars (~87px) centred on the leftmost point: its left edge lands at 0.6px, on the canvas
    // but well inside the y-tick-label gutter. The right threshold would have let this pass; the
    // left one must not.
    const label = "Left edge here";
    const { svg } = renderChart(withPoints([{ point: "2001", label }]), ROWS, { width: 720, height: 400, document });
    const pinned = renderChart(withPoints([{ point: "2001", label, dy: 6 }]), ROWS, { width: 720, height: 400, document });
    const centred = anchoredBox(pinned.svg as SVGSVGElement, label);
    expect(centred.x0).toBeGreaterThan(0);
    expect(centred.x0).toBeLessThan(FRAME_LEFT);
    const b = anchoredBox(svg as SVGSVGElement, label);
    expect(b.anchor).toBe("start");
    expect(b.x0).toBeGreaterThanOrEqual(FRAME_LEFT - 1);
  });

  it("a label that overruns BOTH limits keeps the middle anchor — no anchor fits, so nothing moves", () => {
    // ~1215px wide centred on an interior point: it runs off the canvas on the right and into the
    // gutter on the left at once, so a flip could only make it worse.
    const tooWide = LONG.repeat(7);
    const { svg } = renderChart(withPoints([{ point: "MID", label: tooWide }]), ROWS, { width: 720, height: 400, document });
    expect(anchoredBox(svg as SVGSVGElement, tooWide).anchor).toBeNull();
  });

  it("a label that fits keeps the middle anchor and the identical position (byte-identity gate)", () => {
    const at = { x: "2.845", y: 0.4, label: "Fits" };
    const auto = renderChart(withPoints([at]), ROWS, { width: 720, height: 400, document });
    // `dx: 0` pins the callout at the same middle anchor and the same default dy, so a flip is the
    // only thing that could separate the two renders.
    const pinned = renderChart(withPoints([{ ...at, dx: 0 }]), ROWS, { width: 720, height: 400, document });
    const a = anchoredBox(auto.svg as SVGSVGElement, "Fits");
    const p = anchoredBox(pinned.svg as SVGSVGElement, "Fits");
    expect(a).toEqual(p);
    expect(a.anchor).toBeNull();
  });

  it("the vertical sweep sees the FLIPPED box: a neighbour clear of the centred label collides with the flipped one", () => {
    const { svg } = renderChart(
      withPoints([{ point: "2009", label: LONG }, { point: "MID", label: "Mid" }]),
      ROWS,
      { width: 720, height: 400, document },
    );
    const long = anchoredBox(svg as SVGSVGElement, LONG);
    const mid = anchoredBox(svg as SVGSVGElement, "Mid");
    // The flip put LONG's box over MID's, so placement had to separate them vertically.
    expect(long.x0).toBeLessThan(mid.x1);
    expect(Math.abs(long.y - mid.y)).toBeGreaterThanOrEqual(LABEL_ROW_H - 1e-6);
  });

  it("without the flip those two labels would not collide (the collision is the flip's own doing)", () => {
    // The centred LONG box, from its point's px, starts right of the centred Mid box's end.
    const longX0 = pointX("2009") - (LONG.length * LABEL_CHAR_PX) / 2;
    const midX1 = pointX("MID") + ("Mid".length * LABEL_CHAR_PX) / 2;
    expect(longX0).toBeGreaterThan(midX1);
  });

  it("is gated off with the rest of placement when the render has no width/height", () => {
    const { svg } = renderChart(withPoints([{ point: "2009", label: LONG }]), ROWS, { document });
    expect(anchoredBox(svg as SVGSVGElement, LONG).anchor).toBeNull();
  });
});

describe("annotations.points — an explicit newline is a hard line break", () => {
  const lines = (svg: SVGSVGElement, first: string): string[] => {
    const el = Array.from(svg.querySelectorAll("text")).find((t) => (t.textContent ?? "").startsWith(first))!;
    const tspans = Array.from(el.querySelectorAll("tspan"));
    return tspans.length ? tspans.map((t) => t.textContent ?? "") : [el.textContent ?? ""];
  };

  it("survives maxWidth wrapping, which used to destroy it", () => {
    const { svg } = renderChart(withPoints([{ point: "MID", label: "brk one\nbrk two", maxWidth: 200 }]), ROWS, { width: 720, height: 400, document });
    expect(lines(svg as SVGSVGElement, "brk one")).toEqual(["brk one", "brk two"]);
  });

  it("is honoured with no maxWidth, as before", () => {
    const { svg } = renderChart(withPoints([{ point: "MID", label: "brk one\nbrk two" }]), ROWS, { width: 720, height: 400, document });
    expect(lines(svg as SVGSVGElement, "brk one")).toEqual(["brk one", "brk two"]);
  });

  it("each segment still wraps at word boundaries within maxWidth", () => {
    const { svg } = renderChart(withPoints([{ point: "MID", label: "alpha beta\ngamma", maxWidth: 10 }]), ROWS, { width: 720, height: 400, document });
    expect(lines(svg as SVGSVGElement, "alpha")).toEqual(["alpha", "beta", "gamma"]);
  });

  it("reaches the renderer as a real newline from both YAML spellings an author would use", () => {
    // The break has to survive the spec file, not just the API: a double-quoted "\n" and a literal
    // block scalar are the two ways a figure author writes one.
    const parsed = parseYaml('dq: "line one\\nline two"\nblock: |-\n  line one\n  line two\n') as Record<string, string>;
    expect(parsed.dq).toBe("line one\nline two");
    expect(parsed.block).toBe("line one\nline two");
    for (const label of [parsed.dq!, parsed.block!]) {
      const { svg } = renderChart(withPoints([{ point: "MID", label, maxWidth: 200 }]), ROWS, { width: 720, height: 400, document });
      expect(lines(svg as SVGSVGElement, "line one")).toEqual(["line one", "line two"]);
    }
  });

  it("the placement box counts the lines the text actually draws", () => {
    // Two two-line labels on points 0.01 apart in y: they must clear each other by TWO rows, which
    // they only do if 6b's box saw both hard-broken lines that 6c drew.
    const { svg } = renderChart(
      withPoints([{ point: "2025b", label: "one\ntwo", maxWidth: 200 }, { point: "2025b*", label: "three\nfour", maxWidth: 200 }]),
      ROWS,
      { width: 720, height: 400, document },
    );
    const a = Array.from(svg.querySelectorAll("text")).find((t) => (t.textContent ?? "").startsWith("one"))!;
    const b = Array.from(svg.querySelectorAll("text")).find((t) => (t.textContent ?? "").startsWith("three"))!;
    expect(a.querySelectorAll("tspan").length).toBe(2);
    expect(b.querySelectorAll("tspan").length).toBe(2);
    expect(Math.abs(absPos(a).y - absPos(b).y)).toBeGreaterThanOrEqual(2 * LABEL_ROW_H - 1e-6);
  });
});

// ---------------------------------------------------------------------------
// Rendered — connector leader defaults: 12px offset, headless line, gap at the marker
// ---------------------------------------------------------------------------

/** Every arrow-mark path in the plot, as its `d` string. */
function leaderPaths(svg: SVGSVGElement): string[] {
  return Array.from(svg.querySelectorAll('g[aria-label="arrow"] path')).map((p) => p.getAttribute("d") ?? "");
}

/** The two endpoints of a leader path. A headless leader is exactly `M x1,y1 L x2,y2`. */
function leaderEnds(d: string): { start: { x: number; y: number }; end: { x: number; y: number } } {
  const m = /^M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*L\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*$/.exec(d.trim());
  expect(m, d).not.toBeNull();
  return { start: { x: Number(m![1]), y: Number(m![2]) }, end: { x: Number(m![3]), y: Number(m![4]) } };
}

const DOT_GROUPS = (svg: SVGSVGElement): number => svg.querySelectorAll('g[aria-label="dot"]').length;

describe("annotations.points — connector leader defaults", () => {
  const DIMS = { width: 720, height: 400, document };

  it("a connector label's default offset is 12px above the point", () => {
    // Pinning the same callout with `dy: 12` must land on the identical pixel. LONE is interior and
    // isolated, so neither the vertical sweep nor the frame-edge flip can move it.
    const auto = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true }]), ROWS, DIMS);
    const pinned = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 12 }]), ROWS, DIMS);
    const a = labelBoxes(auto.svg as SVGSVGElement, ["Lonely"])[0]!;
    const p = labelBoxes(pinned.svg as SVGSVGElement, ["Lonely"])[0]!;
    expect(a.y).toBe(p.y);
    expect(a.x0).toBe(p.x0);
  });

  it("and it is 6px lower than the old 28px default (this test is not vacuous)", () => {
    const auto = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true }]), ROWS, DIMS);
    const old = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 28 }]), ROWS, DIMS);
    const a = labelBoxes(auto.svg as SVGSVGElement, ["Lonely"])[0]!;
    const o = labelBoxes(old.svg as SVGSVGElement, ["Lonely"])[0]!;
    expect(a.y - o.y).toBeCloseTo(16, 6);
  });

  it("away from any marker the default is 6px above the point, 12px with a connector", () => {
    const at = { x: "1.5", y: -0.6, label: "Free" };
    const y = (p: object): number => labelBoxes(renderChart(withPoints([p]), ROWS, DIMS).svg as SVGSVGElement, ["Free"])[0]!.y;
    expect(y(at)).toBe(y({ ...at, dy: 6 }));
    expect(y({ ...at, connector: true })).toBe(y({ ...at, dy: 12 }));
  });

  it("an auto-placed callout sitting at its default draws NO leader and no fallback marker", () => {
    const { svg } = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true }]), ROWS, DIMS);
    const bare = renderChart(withPoints([{ point: "LONE", label: "Lonely" }]), ROWS, DIMS);
    expect(leaderPaths(svg as SVGSVGElement)).toEqual([]);
    // The fallback dot must not stand in for the leader either: same number of dot marks as the
    // identical chart with no connector at all.
    expect(DOT_GROUPS(svg as SVGSVGElement)).toBe(DOT_GROUPS(bare.svg as SVGSVGElement));
  });

  it("a pinned callout at that same 12px offset has no room for a leader either", () => {
    // The leader starts at the label's EDGE now, not at its anchor, so a one-row label needs about
    // 19px of offset before a shaft fits between its own text (half a row plus 2) and the marker
    // gap (6.6). At the 12px default there is nothing left to draw — and drawing it anyway is what
    // ran a line up through the label's own text. Pinned further out it appears.
    const tight = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 12 }]), ROWS, DIMS);
    expect(leaderPaths(tight.svg as SVGSVGElement)).toEqual([]);
    const roomy = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 30 }]), ROWS, DIMS);
    expect(leaderPaths(roomy.svg as SVGSVGElement).length).toBe(1);
  });

  it("four colliding callouts: no label on a marker or another label, no leader through a label", () => {
    const labels = ["2025a", "2025b", "2025b*", "2026a"];
    const { svg } = renderChart(withPoints(labels.map((k) => ({ point: k, label: k, connector: true }))), ROWS, DIMS);
    const boxes = labels.map((l) => labelBox(svg, l));
    const callouts = circles(svg).filter((d) => d.x > 400 && Math.abs(d.y - 235) < 40); // the four points
    boxes.forEach((b, i) => {
      for (const o of boxes.slice(i + 1)) expect(boxesMeet(b, o)).toBe(false);
      for (const d of callouts) expect(boxMeetsDisk(b, d), labels[i]).toBe(false);
      for (const s of leaders(svg)) expect(segMeetsBox(s, b), labels[i]).toBe(false);
    });
    expect(callouts).toHaveLength(4);
  });

  it("draws a shaft from exactly 15.1px of offset — the two insets added together", () => {
    // The documented threshold, gated rather than asserted in prose: half a 13px row plus 2 at the
    // label, plus MARK_POINT_R + 2 at the marker. One px below it nothing is drawn; one px above it
    // a (hairline) shaft is. An earlier draft of the docs claimed ~19px, which was the figure for a
    // COMFORTABLE shaft, not for the code's actual cut-off.
    const threshold = LABEL_ROW_H / 2 + 2 + (MARK_POINT_R + 2);
    expect(threshold).toBeCloseTo(15.1, 10);
    const below = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 15 }]), ROWS, DIMS);
    expect(leaderPaths(below.svg as SVGSVGElement)).toEqual([]);
    const above = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 16 }]), ROWS, DIMS);
    expect(leaderPaths(above.svg as SVGSVGElement).length).toBe(1);
  });

  it("a PINNED label is never swept, so it may sit over another callout's marker", () => {
    // The marker-clearance rule reaches auto-placed labels only: a `dx`/`dy` box is `fixed` and is
    // excluded from every placement column, so it is never tested against a disk. That is the same
    // exemption pinning already carries for the frame-edge flip and the placement clamp, and CONFIG-SPEC
    // says so — this gates it. Pinned straight down onto the neighbouring callout's point.
    const pinned = withPoints([
      { point: "2025b", label: "2025b", dy: -12 },
      { point: "2025b*", label: "2025b*", dy: -12 },
    ]);
    const a = labelBoxes(renderChart(pinned, ROWS, DIMS).svg as SVGSVGElement, ["2025b", "2025b*"]);
    // Both sit exactly where `dy: -12` puts them: 12px BELOW their own points, which on this
    // fixture (the two points are 1.2px apart) lands each label across the other's marker.
    const solo = labelBoxes(
      renderChart(withPoints([{ point: "2025b", label: "2025b", dy: -12 }]), ROWS, DIMS).svg as SVGSVGElement,
      ["2025b"],
    );
    expect(a[0]!.y).toBe(solo[0]!.y);
    expect(Math.abs(a[0]!.y - a[1]!.y)).toBeLessThan(LABEL_ROW_H);
  });

  it("a leader with no room is not emitted at all — no mark, not an empty path", () => {
    // It used to be pushed regardless and Plot dropped its geometry, leaving an empty `d`. The mark
    // is now never created, and the categorical dot fallback must not stand in for it: that
    // fallback is for an axis with no pixel geometry, not for a label touching its own point.
    const { svg } = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 4 }]), ROWS, DIMS);
    expect(svg.querySelectorAll('g[aria-label="arrow"]').length).toBe(0);
    const bare = renderChart(withPoints([{ point: "LONE", label: "Lonely" }]), ROWS, DIMS);
    expect(DOT_GROUPS(svg as SVGSVGElement)).toBe(DOT_GROUPS(bare.svg as SVGSVGElement));
  });

  it("a purely LATERAL edge flip earns NO leader — the label still hugs its point", () => {
    // The flip moves a label 6px sideways and leaves it 12px above its own point; a leader there is
    // a ~7px stub that reads as noise, so only a VERTICAL push (or an explicit dx/dy) draws one.
    const { svg } = renderChart(withPoints([{ x: "3.5", y: 0.4, label: LONG, connector: true }]), ROWS, DIMS);
    // Non-vacuity: the flip really did fire — the label is anchored away from the right edge.
    expect(anchoredBox(svg as SVGSVGElement, LONG).anchor).toBe("end");
    expect(leaderPaths(svg as SVGSVGElement)).toEqual([]);
  });

  it("paints every leader BENEATH every callout label, so a shaft cannot cross out text", () => {
    // The defect this gates: the callout label was pushed into `marks` inline, inside the
    // per-callout loop, so callout N+1's shaft was drawn AFTER callout N's label and straight over
    // it — and the white LABEL_HALO cannot rescue text that a later stroke paints on. The label
    // belongs in `labelMarks`, which assemble-plot pushes after every line and rect for exactly
    // this reason; point callouts were the one annotation not using it. Placement minimises
    // crossings but cannot always reach zero, so the paint order is what keeps the text readable.
    const four = ["one", "two", "three", "four", "five", "six", "seven", "eight"].map((label) => ({ point: "2025b", label, connector: true }));
    const { svg } = renderChart(withPoints(four), ROWS, DIMS);
    const kids = Array.from(svg.children);
    const arrowIdx = kids.map((g, i) => (g.getAttribute("aria-label") === "arrow" ? i : -1)).filter((i) => i >= 0);
    const labelIdx = kids
      .map((g, i) => (Array.from(g.querySelectorAll("text")).some((x) => four.some((c) => c.label === (x.textContent ?? "").trim())) ? i : -1))
      .filter((i) => i >= 0);
    // Non-vacuity: there really are leaders and callout labels to order.
    expect(arrowIdx.length).toBeGreaterThan(0);
    expect(labelIdx.length).toBeGreaterThan(0);
    expect(Math.max(...arrowIdx)).toBeLessThan(Math.min(...labelIdx));
  });

  it("gives up half a row plus 2 at the label and MARK_POINT_R + 2 at the point", () => {
    // dx: 0, dy: 30 pins the label straight above the point, so the whole 30px is vertical and the
    // shaft is what survives both insets. Asserting the LENGTH pins both ends at once; the old
    // form reconstructed the point from the shaft's start, which only held while the shaft began
    // at the label's anchor.
    const { svg } = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dx: 0, dy: 30 }]), ROWS, DIMS);
    const { start, end } = leaderEnds(leaderPaths(svg as SVGSVGElement)[0]!);
    const expected = 30 - (LABEL_ROW_H / 2 + 2) - (MARK_POINT_R + 2);
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeCloseTo(expected, 6);
  });

  it("owes nothing horizontally when dx anchors the box by the edge facing the point", () => {
    // With an explicit dx the label is anchored BY that edge, so the shaft starts 2px out rather
    // than half a box in: 40px of offset less 2 at the label and 6.6 at the marker.
    const { svg } = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dx: -40, dy: 0 }]), ROWS, DIMS);
    const { start, end } = leaderEnds(leaderPaths(svg as SVGSVGElement)[0]!);
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeCloseTo(40 - 2 - (MARK_POINT_R + 2), 6);
  });

  it("the leader is a plain two-point line in the callout's colour, with no arrowhead geometry", () => {
    const { svg } = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 30, color: "#C1121F" }]), ROWS, DIMS);
    // Plot hoists the constant stroke onto the mark's <g>; the path carries only the geometry.
    const g = svg.querySelector('g[aria-label="arrow"]')!;
    expect(g.getAttribute("stroke")).toBe("#C1121F");
    const d = leaderPaths(svg as SVGSVGElement)[0]!;
    // An arrowhead is appended to the shaft as a second `M…L…L…` run; a headless leader has exactly
    // one M, one L and no third coordinate pair.
    expect(d.trim()).toMatch(/^M-?[\d.]+,-?[\d.]+L-?[\d.]+,-?[\d.]+$/);
    expect(Array.from(d.matchAll(/[ML]/g)).length).toBe(2);
    expect(svg.querySelector('g[aria-label="arrow"] path')!.getAttribute("marker-end")).toBeNull();
  });

  it("with no width/height, where no leader can be drawn either, only a PINNED callout keeps the fallback dot", () => {
    // The leader needs the rendered dimensions to convert its px offset into data space, and so
    // does placement — so an auto-placed callout here is always at its default and draws nothing.
    const bare = renderChart(withPoints([{ point: "LONE", label: "Lonely" }]), ROWS, { document });
    const auto = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true }]), ROWS, { document });
    const pinned = renderChart(withPoints([{ point: "LONE", label: "Lonely", connector: true, dy: 20 }]), ROWS, { document });
    expect(leaderPaths(auto.svg as SVGSVGElement)).toEqual([]);
    expect(DOT_GROUPS(auto.svg as SVGSVGElement)).toBe(DOT_GROUPS(bare.svg as SVGSVGElement));
    expect(DOT_GROUPS(pinned.svg as SVGSVGElement)).toBe(DOT_GROUPS(bare.svg as SVGSVGElement) + 1);
  });

  it("on a categorical axis a pinned connector callout draws its leader, not a dot", () => {
    const spec = (points: unknown[]) =>
      ({
        title: "T", chartType: "bar", xAxisType: "categorical", data: "d.csv",
        annotations: { points },
      }) as unknown as ChartSpec;
    const rows = rowsOf([{ time: "a", series: "s", value: "1" }, { time: "b", series: "s", value: "2" }]);
    const { svg } = renderChart(spec([{ x: "a", y: 1, label: "One", connector: true, dy: 30 }]), rows, DIMS);
    expect(DOT_GROUPS(svg as SVGSVGElement)).toBe(0);
    const [s, ...rest] = leaders(svg);
    expect(rest).toEqual([]);
    // 30px, less half a row and 2px at the label, and 6.6px at the point.
    expect(Math.hypot(s!.x1 - s!.x0, s!.y1 - s!.y0)).toBeCloseTo(30 - (LABEL_ROW_H / 2 + 2) - (MARK_POINT_R + 2), 6);
    const top = Math.min(...barRects(svg).filter((b) => b.x0 < 300).map((b) => b.y0));
    expect(Math.abs(top - s!.y1 - (MARK_POINT_R + 2))).toBeLessThan(1);
  });
});
