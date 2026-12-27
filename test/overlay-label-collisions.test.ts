// @vitest-environment jsdom
//
// Overlay labels stay inside the plot and clear of each other and of the chart's dots (print-port
// item B5). A label that already does is not moved.
import { describe, it, expect, vi } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { OVERLAY_LABEL_CLASS } from "../src/engine/marks/overlay";
import { edgeLabelWidth, calloutDrawnBox } from "../src/engine/annotation-paint";
import { segMeetsBox, type Seg } from "../src/engine/callout-placement";
import { placeOverlayLabels, type OverlayText, type OverlayLabel, type OverlayLine } from "../src/engine/overlay-label-placement";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

// Counts the calls; the placement itself is the real one.
vi.mock("../src/engine/overlay-label-placement", async (original) => {
  const m = await original<typeof import("../src/engine/overlay-label-placement")>();
  return { ...m, placeOverlayLabels: vi.fn(m.placeOverlayLabels) };
});

interface B { text: string; x0: number; x1: number; y0: number; y1: number }
const translate = (el: Element | null): [number, number] => {
  const m = /translate\(\s*([-\d.]+)(?:[ ,]+([-\d.]+))?/.exec(el?.getAttribute("transform") ?? "");
  return m ? [+m[1]!, +(m[2] ?? 0)] : [0, 0];
};
/** Ink box of each overlay label: 11px a line, centred on its position (or hanging below it). */
function labels(svg: Element): B[] {
  return [...svg.querySelectorAll(`g.${OVERLAY_LABEL_CLASS} text`)].map((t) => {
    const g = t.closest(`g.${OVERLAY_LABEL_CLASS}`)!;
    const [tx, ty] = translate(t);
    const [dx, dy] = translate(g);
    const lines = t.querySelectorAll("tspan").length || 1;
    const text = t.textContent ?? "";
    const w = edgeLabelWidth(t.querySelectorAll("tspan").length ? [...t.querySelectorAll("tspan")].map((s) => s.textContent).join("\n") : text);
    const a = g.getAttribute("text-anchor") ?? "middle";
    const x = tx + dx, y = ty + dy;
    const x0 = a === "start" ? x : a === "end" ? x - w : x - w / 2;
    const dyAttr = t.getAttribute("dy") ?? g.getAttribute("dy") ?? t.getAttribute("y") ?? "";
    const top = dyAttr.startsWith("0.71") ? y : y - 5.5 * lines;
    return { text, x0, x1: x0 + w, y0: top, y1: top + 11 * lines };
  });
}
const dots = (svg: Element) =>
  [...svg.querySelectorAll('g[aria-label="dot"] circle')].map((c) => ({ x: +c.getAttribute("cx")!, y: +c.getAttribute("cy")!, r: +c.getAttribute("r")! }));
const hit = (a: B, b: B): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const covers = (b: B, d: { x: number; y: number; r: number }): boolean =>
  Math.hypot(d.x - Math.max(b.x0, Math.min(d.x, b.x1)), d.y - Math.max(b.y0, Math.min(d.y, b.y1))) < d.r;
function expectClean(svg: Element, frame: { left: number; right: number; top: number; bottom: number }): void {
  const ls = labels(svg);
  expect(ls.length).toBeGreaterThan(0);
  ls.forEach((a, i) => {
    expect(a.x0, `${a.text} left`).toBeGreaterThanOrEqual(frame.left - 1);
    expect(a.x1, `${a.text} right`).toBeLessThanOrEqual(frame.right + 1);
    expect(a.y0, `${a.text} top`).toBeGreaterThanOrEqual(frame.top - 1);
    expect(a.y1, `${a.text} bottom`).toBeLessThanOrEqual(frame.bottom + 1);
    for (const b of ls.slice(i + 1)) expect(hit(a, b), `${a.text} on ${b.text}`).toBe(false);
    for (const d of dots(svg)) expect(covers(a, d), `${a.text} on a dot`).toBe(false);
  });
}
/** Pixel frame of a scatter spanning x 0-10 and the value axis, from its scales. */
function frameOf(svg: unknown): { left: number; right: number; top: number; bottom: number } {
  const s = svg as { scale: (n: string) => { range: number[] } };
  const [x, y] = [s.scale("x").range, s.scale("y").range];
  return { left: Math.min(...x), right: Math.max(...x), top: Math.min(...y), bottom: Math.max(...y) };
}

const spec = (overlays: unknown[], extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType: "scatter", xAxisType: "numeric", title: "t", data: "d.csv", columns: { x: "x", value: "y" }, overlays, ...extra }) as unknown as ChartSpec;
const ROWS = [0, 2, 4, 6, 8, 10].map((x) => ({ x: `${x}`, y: `${x === 0 ? 0 : x + 1}` })) as unknown as TidyRow[];
const OPTS = { width: 720, height: 400, document };
const k = (n: number, o: Record<string, unknown>) => ({ fun: "0.3 * x + k", params: { k: n }, ...o });

describe("overlay labels: inside the plot, clear of each other and of dots (B5)", () => {
  it("pulls a label cut by the right edge back inside, clear of the label it sat on", () => {
    const s = spec([k(8, { labelSide: "middle", label: "right / middle" }), { slope: 0, intercept: 10.8, labelPosition: "middle", label: "abline, middle" }], { yAxisPolicy: { min: 0, max: 12 } });
    for (const width of [720, 360]) {
      const { svg } = renderChart(s, ROWS, { ...OPTS, width });
      expect(labels(svg)).toHaveLength(2);
      expectClean(svg, frameOf(svg));
    }
  });

  it("keeps a label out of the space below the plot", () => {
    const s = spec([{ slope: -6, intercept: 40, domain: "axis", labelSide: "bottom", label: "Steep, far side" }], { yAxisPolicy: { min: 0, max: 12 } });
    const { svg } = renderChart(s, ROWS, OPTS);
    expectClean(svg, frameOf(svg));
  });

  it("moves the later of two overlapping labels and leaves the first where it was", () => {
    const one = labels(renderChart(spec([k(3.2, { label: "First" })]), ROWS, OPTS).svg)[0]!;
    const { svg } = renderChart(spec([k(3.2, { label: "First" }), k(3, { label: "Second" })]), ROWS, OPTS);
    const [a, b] = labels(svg);
    expect(a).toEqual(one);
    expect(hit(a!, b!)).toBe(false);
    // The other side of its own line at the same end is the nearest free place.
    expect(b!.y0).toBeGreaterThan(a!.y1);
    expect(b!.x1).toBeCloseTo(a!.x1, 0);
  });

  it("moves a label off a dot, staying on its own line", () => {
    // The dot at (9.6, 7.4) sits under the default label of y = 0.3x + 4.
    const rows = [...ROWS, { x: "9.6", y: "7.3" }] as unknown as TidyRow[];
    const { svg } = renderChart(spec([k(4, { label: "Trend line" })]), rows, OPTS);
    expectClean(svg, frameOf(svg));
    const plain = labels(renderChart(spec([k(4, { label: "Trend line" })]), ROWS, OPTS).svg)[0]!;
    expect(labels(svg)[0]).not.toEqual(plain);
  });

  it("does not move a label that is inside the plot and clear of everything", () => {
    const { svg } = renderChart(spec([k(3, { label: "Quiet" })]), ROWS, OPTS);
    const y = (svg as unknown as { scale: (n: string) => { apply: (v: number) => number } }).scale("y").apply(6);
    const l = labels(svg)[0]!;
    // `right` / `top`: ends 6px left of the line's end, its middle 7px above it.
    expect(Math.abs((l.y0 + l.y1) / 2 - (y - 7))).toBeLessThanOrEqual(1);
    expect(Math.abs(l.x1 - (frameOf(svg).right - 6))).toBeLessThanOrEqual(1);
  });

  it("never moves a label the author nudged, and routes the others around it", () => {
    // Even a nudge of 0 pins it.
    const pinned = k(3, { label: "Pinned", labelDy: 0 });
    const alone = labels(renderChart(spec([pinned]), ROWS, OPTS).svg)[0]!;
    const { svg } = renderChart(spec([k(3.1, { label: "Free" }), pinned]), ROWS, OPTS);
    const [free, pin] = labels(svg);
    expect(pin).toEqual(alone);
    expect(hit(free!, pin!)).toBe(false);
  });

  it("holds in small multiples and in the PNG export", () => {
    const rows = [
      ["1", "1", "A"], ["2", "2", "A"], ["3", "3", "A"], ["4", "4", "A"],
      ["1", "6", "B"], ["2", "5", "B"], ["3", "5", "B"], ["4", "4", "B"],
    ].flatMap(([x, y, s]) => ["East", "West"].map((region) => ({ x, y, s, region }))) as unknown as TidyRow[];
    const s = spec([{ method: "lm", label: "Fit" }], {
      columns: { x: "x", value: "y", series: "s", facet: "region" }, small_multiples: { columns: 2, mode: "per-pane" },
    });
    for (const p of renderFigure(s, rows, OPTS).panes) {
      expect(labels(p.svg!)).toHaveLength(2);
      expectClean(p.svg!, frameOf(p.svg));
    }
    const flat = spec([{ method: "lm", label: "Fit" }], { columns: { x: "x", value: "y", series: "s" } });
    const one = rows.filter((r) => (r as Record<string, string>).region === "West");
    const live = labels(renderChart(flat, one, OPTS).svg);
    const png = buildExportSvg(flat, one);
    const ls = labels(png);
    expect(ls).toHaveLength(2);
    expect(hit(ls[0]!, ls[1]!)).toBe(false);
    expect(hit(live[0]!, live[1]!)).toBe(false);
    for (const l of ls) for (const d of dots(png)) expect(covers(l, d)).toBe(false);
  });

  it("passes over a nearer place that would cross another overlay line", () => {
    // A dot above the end of y = 7. Alone, the label goes just under its line; with a second line at
    // 6.7 running through that place, it slides along its own line instead.
    const rows = [...ROWS, { x: "9.6", y: "7.3" }] as unknown as TidyRow[];
    const flat = { slope: 0, intercept: 7, domain: "axis", label: "Level" };
    const alone = labels(renderChart(spec([flat]), rows, OPTS).svg)[0]!;
    const { svg } = renderChart(spec([flat, { slope: 0, intercept: 6.7, domain: "axis" }]), rows, OPTS);
    const y = (svg as unknown as { scale: (n: string) => { apply: (v: number) => number } }).scale("y").apply(7);
    expect(alone.y0).toBeGreaterThan(y);
    const l = labels(svg)[0]!;
    expect(l.y1).toBeLessThan(y);
    expect(l.x1).toBeLessThan(alone.x1);
    expectClean(svg, frameOf(svg));
  });

  it("places all the labels once a render, however many there are", () => {
    const s = spec([k(3.2, { label: "First" }), k(3, { label: "Second" }), k(2.8, { label: "Third" })]);
    vi.mocked(placeOverlayLabels).mockClear();
    renderChart(s, ROWS, OPTS);
    expect(placeOverlayLabels).toHaveBeenCalledTimes(1);
    // A second render, at another width, places them afresh.
    renderChart(s, ROWS, { ...OPTS, width: 360 });
    expect(placeOverlayLabels).toHaveBeenCalledTimes(2);
  });

  it("still draws every label, inside the plot, when nothing fits", () => {
    const many = Array.from({ length: 14 }, (_, i) => k(9 + i / 100, { label: `A label far too long to share this frame ${i}` }));
    const { svg } = renderChart(spec(many, { yAxisPolicy: { min: 0, max: 12 } }), ROWS, { ...OPTS, width: 300, height: 160 });
    const ls = labels(svg);
    expect(ls).toHaveLength(14);
    const f = frameOf(svg);
    for (const l of ls) {
      expect(l.y0).toBeGreaterThanOrEqual(f.top - 1);
      expect(l.y1).toBeLessThanOrEqual(f.bottom + 1);
    }
  });
});

describe("overlay labels keep off the marker as drawn, not a circle of its nominal radius", () => {
  const LEVEL = { slope: 0, intercept: 7, label: "ggggg" };
  const base = (extra: Record<string, unknown>) => spec([LEVEL], { yAxisPolicy: { min: 0, max: 10 }, ...extra });
  const rowsOf = (rs: Array<[number, number, string]>) => rs.map(([x, y, g]) => ({ x: `${x}`, y: `${y}`, g })) as unknown as TidyRow[];
  const px = (svg: unknown, axis: string) => (svg as { scale: (n: string) => { apply: (v: number) => number; invert: (v: number) => number } }).scale(axis);
  /** The value whose marker centre sits `gap` px under the label at its default place. */
  const under = (s: ChartSpec, rows: TidyRow[], gap: number): number => {
    const { svg } = renderChart(s, rows, OPTS);
    return px(svg, "y").invert(labels(svg)[0]!.y1 + gap);
  };
  /** Top of the marker drawn centred at (x, y), from its path or circle. */
  const topAt = (svg: Element, x: number, y: number): number => {
    const [cx, cy] = [px(svg, "x").apply(x), px(svg, "y").apply(y)];
    const tops: number[] = [];
    for (const el of svg.querySelectorAll('g[aria-label="dot"] path')) {
      const [tx, ty] = translate(el);
      if (Math.hypot(tx - cx, ty - cy) > 0.5) continue;
      tops.push(...[...el.getAttribute("d")!.matchAll(/-?[\d.]+,(-?[\d.]+)/g)].map((m) => ty + +m[1]!));
    }
    for (const c of svg.querySelectorAll('g[aria-label="dot"] circle')) {
      if (Math.hypot(+c.getAttribute("cx")! - cx, +c.getAttribute("cy")! - cy) < 0.5) tops.push(+c.getAttribute("cy")! - +c.getAttribute("r")!);
    }
    expect(tops.length).toBeGreaterThan(0);
    return Math.min(...tops);
  };

  it("clears a scatter triangle's tip (Codex's case)", () => {
    const s = base({ columns: { x: "x", value: "y", shape: "g" } });
    const at = (y: number, g: string) => rowsOf([[0, 0, "a"], [10, 10, "b"], [5, 0, "c"], [9.8, y, g]]);
    const own = labels(renderChart(s, at(0, "c"), OPTS).svg)[0]!;
    const y = 6.8833333333;
    const tri = renderChart(s, rowsOf([[0, 0, "a"], [10, 10, "b"], [9.8, y, "c"]]), OPTS).svg;
    expect(topAt(tri, 9.8, y)).toBeLessThan(own.y1); // at its default place the label would lie on the tip
    const l = labels(tri)[0]!;
    expect(l).not.toEqual(own);
    expect(l.x1 < px(tri, "x").apply(9.8) - 7 || l.y0 > px(tri, "y").apply(y) || l.y1 <= topAt(tri, 9.8, y)).toBe(true);
    // A circle centred there is clear of the label, which stays.
    const c = under(s, at(0, "c"), 4.6 + 1.5);
    expect(labels(renderChart(s, at(c, "a"), OPTS).svg)[0]).toEqual(own);
    expect(labels(renderChart(s, at(c, "c"), OPTS).svg)[0]).not.toEqual(own);
  });

  it("clears each series' own symbol on a line chart with `points`", () => {
    const s = base({ chartType: "line", points: true, columns: { x: "x", value: "y", series: "g" } });
    const at = (y: number, g: string) => rowsOf([[0, 0, "a"], [0, 0, "b"], [0, 0, "c"], [9.8, y, g], [10, 0, g === "a" ? "b" : "a"]]);
    const own = labels(renderChart(s, at(0, "a"), OPTS).svg)[0]!;
    const y = under(s, at(0, "a"), 3.6 + 1.5);
    expect(labels(renderChart(s, at(y, "a"), OPTS).svg)[0]).toEqual(own);
    const { svg } = renderChart(s, at(y, "c"), OPTS);
    expect(topAt(svg, 9.8, y)).toBeLessThan(own.y1);
    expect(labels(svg)[0]).not.toEqual(own);
  });

  it("clears a bold series' lone point, which draws larger", () => {
    const rows = (y: number) => rowsOf([[0, 0, "a"], [10, 0, "a"], [9.8, y, "b"]]);
    const plain = base({ chartType: "line", columns: { x: "x", value: "y", series: "g" } });
    const bold = { ...plain, series_styles: { b: { bold: true } } } as ChartSpec;
    const own = labels(renderChart(plain, rows(0), OPTS).svg)[0]!;
    const y = under(plain, rows(0), 3 + 1.2);
    expect(labels(renderChart(plain, rows(y), OPTS).svg)[0]).toEqual(own);
    const { svg } = renderChart(bold, rows(y), OPTS);
    expect(topAt(svg, 9.8, y)).toBeLessThan(own.y1);
    expect(labels(svg)[0]).not.toEqual(own);
  });
});

describe("overlay labels on an axis whose ends are equal", () => {
  // Plot puts every value of such an axis mid-frame, so its ends map to one pixel: the frame is the
  // scale's range, not its mapped domain.
  const level = (o: Record<string, unknown>) => ({ slope: 0, intercept: 5, domain: "axis", ...o });
  const TWO = [level({ label: "Above" }), level({ label: "Below", labelSide: "bottom" })];
  const rowsOf = (ps: Array<[number, number]>) => ps.map(([x, y]) => ({ x: `${x}`, y: `${y}` })) as unknown as TidyRow[];
  const cases: Array<[string, Array<[number, number]>]> = [
    ["value axis (Codex's case)", [[0, 5], [10, 5]]],
    ["x axis", [[5, 0], [5, 10]]],
    ["both axes", [[5, 5], [5, 5]]],
  ];
  for (const chartType of ["scatter", "line"]) {
    for (const [name, points] of cases) {
      it(`${chartType}, ${name}: labels on opposite sides of a line keep their sides`, () => {
        const s = spec(TWO, { chartType });
        const { svg } = renderChart(s, rowsOf(points), OPTS);
        for (const el of [svg, buildExportSvg(s, rowsOf(points))]) {
          const [above, below] = labels(el);
          expect(hit(above!, below!)).toBe(false);
          expect(above!.y1).toBeLessThan(below!.y0);
        }
        const px = (n: string, v: number) => (svg as unknown as { scale: (n: string) => { apply: (v: number) => number } }).scale(n).apply(v);
        const [above, below] = labels(svg);
        expect(above!.y1).toBeLessThan(px("y", 5));
        expect(below!.y0).toBeGreaterThan(px("y", 5));
        // Neither has left its default place, ending 6px left of the line's right end.
        const end = px("x", Math.max(...points.map((q) => q[0]))) - 6;
        for (const l of [above!, below!]) expect(Math.abs(l.x1 - end)).toBeLessThanOrEqual(1);
      });
    }
  }

  it("still moves a label off a dot there, and still draws a lone point's dot", () => {
    const flat = spec([level({ label: "Trend line" })]);
    const alone = labels(renderChart(flat, rowsOf([[0, 5], [10, 5]]), OPTS).svg)[0]!;
    const { svg } = renderChart(flat, rowsOf([[0, 5], [9.6, 5], [10, 5]]), OPTS);
    expect(dots(svg).some((d) => covers(alone, d))).toBe(true);
    expectClean(svg, frameOf(svg));

    const rows = [["0", "5"], ["2", "5"], ["4", ""], ["6", "5"], ["8", ""], ["10", "5"]].map(([x, c]) => ({ x, y: "5", c })) as unknown as TidyRow[];
    const col = renderChart(spec([{ column: "c", label: "Column" }]), rows, OPTS).svg;
    expect(col.querySelectorAll(".tbl-overlay-dot circle")).toHaveLength(2);
    expectClean(col, frameOf(col));
  });
});

describe("overlay labels keep off point callouts", () => {
  const flat = (o: Record<string, unknown> = {}) => ({ slope: 0, intercept: 7, domain: "axis", label: "Level", ...o });
  const withPoints = (overlays: unknown[], points: unknown[], extra: Record<string, unknown> = {}) =>
    spec(overlays, { yAxisPolicy: { min: 0, max: 12 }, annotations: { points }, ...extra });
  const BARE = [{ x: "0", y: "1" }, { x: "10", y: "1" }] as unknown as TidyRow[];
  /** A callout's text as painted, halo included, from where it is drawn. */
  const callout = (svg: Element, text: string): B => {
    const t = [...svg.querySelectorAll("text")].find((e) => e.textContent === text && !e.closest(`g.${OVERLAY_LABEL_CLASS}`))!;
    const g = t.closest("g")!;
    const [tx, ty] = translate(t);
    const [dx, dy] = translate(g);
    return { text, ...calloutDrawnBox([text], tx + dx, ty + dy, (g.getAttribute("text-anchor") ?? "middle") as "start" | "middle" | "end", 11) };
  };
  /** Every leader drawn as an arrow shaft. */
  const leaders = (svg: Element): Seg[] =>
    [...svg.querySelectorAll('g[aria-label="arrow"] path')].map((p) => p.getAttribute("d")!.match(/-?[\d.]+/g)!.slice(0, 4).map(Number) as unknown as Seg);
  const both = (s: ChartSpec, rows: TidyRow[]): Array<[string, Element]> => [["live", renderChart(s, rows, OPTS).svg], ["png", buildExportSvg(s, rows)]];

  it("moves a label off a callout's text, live and in the PNG, and never the callout", () => {
    const on = { x: "9.6", y: 7, label: "Callout text", dx: 0, dy: 7, connector: false };
    const s = withPoints([flat()], [on]);
    const alone = withPoints([flat()], []);
    const unlabelled = withPoints([flat({ label: undefined })], [on]);
    for (const [i, [medium, svg]] of both(s, BARE).entries()) {
      const c = callout(svg, "Callout text");
      expect(hit(labels(both(alone, BARE)[i]![1])[0]!, c), `${medium}: they would overprint`).toBe(true);
      expect(labels(svg)).toHaveLength(1);
      expect(hit(labels(svg)[0]!, c), medium).toBe(false);
      expect(c).toEqual(callout(both(unlabelled, BARE)[i]![1], "Callout text"));
    }
  });

  it("moves a label off a callout's leader, live and in the PNG", () => {
    const s = withPoints([flat()], [{ x: "9.8", y: 5, label: "Far off", dx: 0, dy: 130, connector: true }]);
    const alone = withPoints([flat()], []);
    for (const [i, [medium, svg]] of both(s, BARE).entries()) {
      const [leader] = leaders(svg);
      const own = labels(both(alone, BARE)[i]![1])[0]!;
      expect(segMeetsBox(leader!, own), `${medium}: the leader would run through it`).toBe(true);
      expect(hit(own, callout(svg, "Far off")), medium).toBe(false);
      expect(segMeetsBox(leader!, labels(svg)[0]!), medium).toBe(false);
    }
  });

  it("leaves a label that meets no callout where it was", () => {
    const s = withPoints([flat()], [{ x: "5", y: 9, label: "Elsewhere", connector: true }]);
    const alone = withPoints([flat()], []);
    both(s, BARE).forEach(([medium, svg], i) => expect(labels(svg), medium).toEqual(labels(both(alone, BARE)[i]![1])));
  });

  it("keeps a label the author nudged, callout or not", () => {
    const pinned = flat({ labelDy: 0 });
    const on = [{ x: "9.6", y: 7, label: "Callout text", dx: 0, dy: 7, connector: false }];
    expect(labels(renderChart(withPoints([pinned], on), BARE, OPTS).svg)).toEqual(labels(renderChart(withPoints([pinned], []), BARE, OPTS).svg));
  });

  it("does not move a label it moves for another reason onto a callout", () => {
    // The second of two labels on one line goes below it; a callout there sends it further along.
    const two = [flat({ label: "First" }), flat({ label: "Second" })];
    const free = labels(renderChart(withPoints(two, []), BARE, OPTS).svg)[1]!;
    const { svg } = renderChart(withPoints(two, [{ x: "9.6", y: 7, label: "Under", dx: 0, dy: -9, connector: false }]), BARE, OPTS);
    expect(hit(free, callout(svg, "Under"))).toBe(true);
    expect(hit(labels(svg)[1]!, callout(svg, "Under"))).toBe(false);
    expect(hit(labels(svg)[1]!, labels(svg)[0]!)).toBe(false);
  });

  it("holds for a callout placed automatically, on date and collapsed axes, on a histogram and in a pane", () => {
    const clear = (s: ChartSpec, rows: TidyRow[], text: string): void => {
      const { overlays, annotations, ...rest } = s as unknown as Record<string, unknown>;
      const alone = labels(renderChart({ ...rest, overlays } as unknown as ChartSpec, rows, OPTS).svg)[0]!;
      const { svg } = renderChart({ ...rest, overlays, annotations } as unknown as ChartSpec, rows, OPTS);
      const c = callout(svg, text);
      expect(hit(alone, c), `${text} is on the default label`).toBe(true);
      expect(hit(labels(svg)[0]!, c), text).toBe(false);
    };
    clear(withPoints([flat()], [{ x: "9.7", y: 6.9, label: "Auto" }]), BARE, "Auto");
    const dates = [{ x: "2010-01-01", y: "1" }, { x: "2020-01-01", y: "1" }] as unknown as TidyRow[];
    clear(withPoints([flat()], [{ x: "2019-08-01", y: 7, label: "Dated", dx: 0, dy: 7, connector: false }], { chartType: "line", xAxisType: "temporal" }), dates, "Dated");
    // Every value 7: the axis has no span, and all of it is drawn mid-frame.
    const level = [{ x: "0", y: "7" }, { x: "10", y: "7" }] as unknown as TidyRow[];
    clear(spec([flat()], { annotations: { points: [{ x: "9.4", y: 7, label: "Mid", dx: 0, dy: 8, connector: false }] } }), level, "Mid");
    const bins = Array.from({ length: 60 }, (_, i) => ({ x: `${i % 10}`, y: "1" })) as unknown as TidyRow[];
    clear(withPoints([flat({ intercept: 18.05 })], [{ x: "8.5", y: 6, label: "On a bin" }], { chartType: "histogram", columns: { x: "x" }, yAxisPolicy: undefined }), bins, "On a bin");

    const facets = ["East", "West"].flatMap((region) => [{ x: "0", y: "1", region }, { x: "10", y: "1", region }]) as unknown as TidyRow[];
    const panes = (points: unknown[]) =>
      renderFigure(withPoints([flat()], points, { columns: { x: "x", value: "y", facet: "region" }, small_multiples: { columns: 2 } }), facets, OPTS).panes.map((q) => q.svg!);
    const plain = panes([]).map((e) => labels(e)[0]!);
    const [east, west] = panes([{ x: "9", y: 7, label: "Callout text", dx: 0, dy: 7, connector: false, facet: "West" }]);
    expect(labels(east!)[0]).toEqual(plain[0]);
    expect(hit(plain[1]!, callout(west!, "Callout text"))).toBe(true);
    expect(hit(labels(west!)[0]!, callout(west!, "Callout text"))).toBe(false);
  });
});

describe("overlay labels keep off the labels of reference lines and bands", () => {
  const ROWS3 = [{ x: "0", y: "1" }, { x: "10", y: "1" }, { x: "0", y: "11" }] as unknown as TidyRow[];
  const make = (annotated: Record<string, unknown>, overlays: unknown[], extra: Record<string, unknown> = {}) =>
    spec(overlays, { yAxisPolicy: { min: 0, max: 12 }, ...extra, ...annotated });
  const draw: Array<[string, (s: ChartSpec, rows?: TidyRow[]) => Element]> = [
    ["live", (s, rows = ROWS3) => renderChart(s, rows, OPTS).svg],
    ["png", (s, rows = ROWS3) => buildExportSvg(s, rows)],
  ];
  /** The label's box as painted, read from the drawn text: every line's baseline, the glyphs from cap
   *  height to descender, and the halo. */
  const drawnText = (svg: Element, text: string): B => {
    const t = [...svg.querySelectorAll("text")].find((e) => !e.closest(`g.${OVERLAY_LABEL_CLASS}`) && (e.textContent === text || [...e.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") === text))!;
    const g = t.closest("g")!;
    const [tx, ty] = translate(t);
    const [dx, dy] = translate(g);
    const spans = [...t.querySelectorAll("tspan")];
    const em = (el: Element, k: string): number => parseFloat(el.getAttribute(k) ?? "0");
    // Plot puts one line's baseline in `y` (or `dy`), and each further line one em on.
    const first = spans.length ? em(spans[0]!, "y") : t.getAttribute("y") != null ? em(t, "y") : t.getAttribute("dy") != null ? em(t, "dy") : em(g, "dy");
    const n = spans.length || 1;
    const y = ty + dy + first * 11 - ((164 - n * 100) / 200) * 11;
    return { text, ...calloutDrawnBox(spans.length ? spans.map((s) => s.textContent!) : [text], tx + dx, y, (g.getAttribute("text-anchor") ?? "middle") as "start" | "middle" | "end", 11) };
  };
  /** A short flat overlay whose label, at its default place, is centred on `b`. */
  const under = (svg: Element, b: B): Record<string, unknown> => {
    const [o, right, up] = dots(svg);
    const x = ((b.x0 + b.x1) / 2 - o!.x) / ((right!.x - o!.x) / 10);
    const y = 1 + (o!.y - (b.y0 + b.y1) / 2 - 7) / ((o!.y - up!.y) / 10);
    return { fun: `${y}`, domain: [x - 0.6, x + 0.6], labelPosition: "middle", label: "Fit" };
  };

  const T = "Reference";
  const cases: Array<[string, Record<string, unknown>]> = [
    ...["top", "middle", "bottom"].flatMap((labelPosition) =>
      ["left", "middle", "right"].map((labelSide): [string, Record<string, unknown>] => [`xAxis, ${labelPosition}, ${labelSide}`, { annotations: { xAxis: [{ x: "5", label: T, labelPosition, labelSide }] } }])),
    ...["left", "middle", "right"].flatMap((labelPosition) =>
      ["top", "middle", "bottom"].map((labelSide): [string, Record<string, unknown>] => [`yAxis, ${labelPosition}, ${labelSide}`, { annotations: { yAxis: [{ y: 6, label: T, labelPosition, labelSide }] } }])),
    ["yAxis, nudged", { annotations: { yAxis: [{ y: 6, label: T, labelDx: -40, labelDy: 12 }] } }],
    ["xAxis, two lines", { annotations: { xAxis: [{ x: "5", label: "Reference\nline", labelPosition: "top" }] } }],
    ["xAxis, two lines at the foot", { annotations: { xAxis: [{ x: "5", label: "Reference\nline", labelPosition: "bottom" }] } }],
    ["bands", { annotations: { bands: [{ start: "4", end: "7", label: T }] } }],
    ["xAxisPolicy.markers", { xAxisPolicy: { markers: [{ x: "5", label: T }] } }],
    ["xAxisPolicy.bands", { xAxisPolicy: { bands: [{ start: "4", end: "7", label: T }] } }],
    ["yAxisPolicy.markers", { yAxisPolicy: { min: 0, max: 12, markers: [{ y: 6, label: T }] } }],
  ];
  for (const [name, annotated] of cases) {
    it(`${name}: the overlay label moves off, live and in the PNG, and the reference label stays`, () => {
      const text = name.includes("two lines") ? "Reference line" : T;
      for (const [medium, render] of draw) {
        const plain = render(make(annotated, []));
        const b = drawnText(plain, text);
        const o = under(plain, b);
        const alone = labels(render(make({}, [o])))[0]!;
        expect(hit(alone, b), `${medium}: they would overprint`).toBe(true);
        const svg = render(make(annotated, [o]));
        expect(labels(svg)).toHaveLength(1);
        expect(hit(labels(svg)[0]!, b), medium).toBe(false);
        expect(drawnText(svg, text), medium).toEqual(b);
      }
    });
  }

  it("ignores a reference line with no text in the plot", () => {
    for (const [, render] of draw) {
      const [plain, keyed, bare] = [{ label: T }, { label: T, legend: true }, {}].map((o) => ({ annotations: { yAxis: [{ y: 6, ...o }] } }));
      const o = under(render(make(plain!, [])), drawnText(render(make(plain!, [])), T));
      const alone = labels(render(make(bare!, [o])))[0]!;
      const l = labels(render(make(keyed!, [o])))[0]!;
      // A legend row may shift the plot in the export; the label keeps its place against its line.
      expect(l.x0).toBeCloseTo(alone.x0, 6);
      expect(labels(render(make(plain!, [o])))[0]!.y0).not.toBeCloseTo(alone.y0, 1);
    }
    const live = draw[0]![1];
    const o = { slope: 0, intercept: 6.05, domain: "axis", label: "Fit" };
    expect(labels(live(make({ annotations: { yAxis: [{ y: 6, label: T, legend: true }] } }, [o])))).toEqual(labels(live(make({}, [o]))));
  });

  it("leaves a label that meets none of them, and one the author nudged", () => {
    const o = { slope: 0, intercept: 6.05, domain: "axis", label: "Fit" };
    const far = { annotations: { yAxis: [{ y: 9, label: T }], xAxis: [{ x: "2", label: "Date" }], bands: [{ start: "3", end: "4", label: "Band" }] } };
    const near = { annotations: { yAxis: [{ y: 6, label: T }] } };
    for (const [, render] of draw) {
      expect(labels(render(make(far, [o])))).toEqual(labels(render(make({}, [o]))));
      expect(labels(render(make(near, [{ ...o, labelDx: -6 }])))).toEqual(labels(render(make({}, [{ ...o, labelDx: -6 }]))));
      expect(labels(render(make(near, [o])))).not.toEqual(labels(render(make({}, [o]))));
    }
  });

  it("holds on a date axis, on a value axis with no span and in a pane", () => {
    const col = (rows: Array<Record<string, string>>) => rows as unknown as TidyRow[];
    const dated = col([{ x: "2010-01-01", y: "1", c: "6" }, { x: "2020-01-01", y: "1", c: "6" }]);
    const live = draw[0]![1];
    const check = (annotated: Record<string, unknown>, overlay: unknown, extra: Record<string, unknown>, rows: TidyRow[], text: string): void => {
      const svg = live(make(annotated, [overlay], extra), rows);
      const b = drawnText(svg, text);
      expect(hit(labels(live(make({}, [overlay], extra), rows))[0]!, b), text).toBe(true);
      expect(hit(labels(svg)[0]!, b), text).toBe(false);
    };
    const line = { chartType: "line", xAxisType: "temporal" };
    check({ annotations: { yAxis: [{ y: 6, label: "Dated" }] } }, { column: "c", label: "Fit" }, line, dated, "Dated");
    check({ annotations: { xAxis: [{ x: "2019-06-01", label: "Event", labelPosition: "middle", labelDy: 7 }] } }, { column: "c", label: "Fit" }, line, dated, "Event");
    const level = col([{ x: "0", y: "6" }, { x: "10", y: "6" }]);
    check({ annotations: { yAxis: [{ y: 6, label: "Level" }] } }, { slope: 0, intercept: 6, domain: "axis", label: "Fit" }, { yAxisPolicy: undefined }, level, "Level");

    const facets = col(["East", "West"].flatMap((region) => [{ x: "0", y: "1", region }, { x: "10", y: "1", region }]));
    const panes = (yAxis: unknown[]) =>
      renderFigure(make({ annotations: { yAxis } }, [{ slope: 0, intercept: 6, domain: "axis", label: "Fit" }], { columns: { x: "x", value: "y", facet: "region" }, small_multiples: { columns: 2 } }), facets, OPTS).panes.map((q) => q.svg!);
    const plain = panes([]).map((e) => labels(e)[0]!);
    panes([{ y: 6, label: "Shared" }]).forEach((svg, i) => {
      const b = drawnText(svg, "Shared");
      expect(hit(plain[i]!, b)).toBe(true);
      expect(hit(labels(svg)[0]!, b)).toBe(false);
    });
  });
});

describe("placeOverlayLabels: the rule in pixels", () => {
  const frame = { x0: 0, x1: 400, y0: 0, y1: 300 };
  // A flat line at y 150 with a 40x11 label over its right end, as `right` / `top` puts it.
  const flat = (y: number): OverlayLine => ({ runs: [[{ x: 0, y }, { x: 400, y }]], dots: [] });
  const label = (y: number, line: number, o: Partial<OverlayLabel> = {}): OverlayLabel =>
    ({ box: { x0: 354, x1: 394, y0: y - 12.5, y1: y - 1.5 }, pinned: false, side: "top", anchor: { x: 400, y }, line, ...o });
  const place = (dots: Array<{ x: number; y: number; r: number }>, labels = [label(150, 0)], lines = [flat(150)]) =>
    placeOverlayLabels(labels, lines, dots, frame);

  it("leaves a label a pixel or more from a dot, and moves one nearer than that", () => {
    const r = 4;
    expect(place([{ x: 374, y: 137.5 - r - 1, r }])).toEqual([{ dx: 0, dy: 0 }]);
    // To the other side of the line, 3px below it.
    expect(place([{ x: 374, y: 137.5 - r - 0.9, r }])).toEqual([{ dx: 0, dy: 150 + 3 - 137.5 }]);
  });

  it("slides along the line, 12px at a time, when both sides at its end are taken", () => {
    const dots = [{ x: 390, y: 140, r: 4 }, { x: 390, y: 160, r: 4 }];
    const [m] = place(dots);
    // Centred 36px in from the end: right edge at 384, 2px clear of dots that start at 386.
    expect(m!.dx).toBe(400 - 36 - 20 - 354);
    expect(m!.dy).toBe(150 - 3 - 11 - 137.5);
  });

  it("prefers a place that crosses no other overlay line", () => {
    // Taken above by a dot; below, another line runs 8px under this one all along.
    const lines = [flat(150), flat(158)];
    const [m] = place([{ x: 374, y: 142, r: 4 }], [label(150, 0)], lines);
    expect(m!.dy).toBeLessThan(0); // above its line still, further along
    expect(m!.dx).toBeLessThan(0);
  });

  it("covers a dot rather than another label when it must cover something", () => {
    // A line too short to slide along: a label over it, a dot under it.
    const short: OverlayLine = { runs: [[{ x: 370, y: 150 }, { x: 378, y: 150 }]], dots: [] };
    const over = label(150, 0, { pinned: true });
    const free = label(150, 0, { anchor: { x: 378, y: 150 } });
    const [, m] = place([{ x: 374, y: 160, r: 4 }], [over, free], [short]);
    expect(m).toEqual({ dx: 0, dy: 150 + 3 - 137.5 });
  });

  it("looks no further along the line than the frame's width plus its height", () => {
    // Flat to x 200, then ten zigzags to a label at the right end; dots everywhere past x 140. The
    // clear stretch is 87px of flat line beyond the zigzags. The frame's reach is 400 + 300.
    const zigzag = (height: number): OverlayLine => ({
      runs: [[{ x: 0, y: 150 }, ...Array.from({ length: 11 }, (_, i) => ({ x: 200 + 20 * i, y: 150 - (i % 2) * height }))]],
      dots: [],
    });
    const cloud: Array<{ x: number; y: number; r: number }> = [];
    for (let x = 140; x <= 400; x += 10) for (let y = 0; y <= 300; y += 10) cloud.push({ x, y, r: 5 });
    const right = (height: number): number => 394 + place(cloud, [label(150, 0)], [zigzag(height)])[0]!.dx;
    // 40px zigzags are 447px of line: the clear stretch is within reach, and is taken.
    expect(right(40)).toBeLessThanOrEqual(133);
    // 100px ones are 1020px: it is out of reach, so the label stays among the dots.
    expect(right(100)).toBeGreaterThan(140);
  });

  describe("with callouts", () => {
    const box = (x0: number, y0: number, w = 40, h = 11) => ({ x0, x1: x0 + w, y0, y1: y0 + h });
    const FAR = box(5, 5);
    const at = (callouts: OverlayText[], dots: Array<{ x: number; y: number; r: number }> = [], line = flat(150), others: OverlayLine[] = []) =>
      placeOverlayLabels([label(150, 0, { anchor: line.runs[0]!.at(-1)! })], [line, ...others], dots, frame, callouts)[0]!;
    // Too short to slide along: one place above the line, one below.
    const short: OverlayLine = { runs: [[{ x: 370, y: 150 }, { x: 378, y: 150 }]], dots: [] };
    const ABOVE = box(354, 137);
    const BELOW = box(354, 154);

    it("moves only when the ink meets the callout's painted box", () => {
      expect(at([{ box: box(354, 148.5) }])).toEqual({ dx: 0, dy: 0 }); // edge to edge
      expect(at([{ box: box(354, 148.4) }])).not.toEqual({ dx: 0, dy: 0 });
    });

    it("moves off a leader, and off the marker a leader ends in", () => {
      expect(at([{ box: FAR, leader: [374, 100, 374, 145] }])).toEqual({ dx: 0, dy: 150 + 3 - 137.5 });
      expect(at([{ box: FAR, leader: [374, 100, 374, 137.5] }])).toEqual({ dx: 0, dy: 0 });
      expect(at([{ box: FAR, end: { x: 374, y: 135, r: 3.6 } }])).toEqual({ dx: 0, dy: 150 + 3 - 137.5 });
      expect(at([{ box: FAR, end: { x: 374, y: 133.8, r: 3.6 } }])).toEqual({ dx: 0, dy: 0 });
    });

    it("covers a dot, a leader or a line rather than a callout, and a leader rather than a dot", () => {
      const dot = (y: number) => ({ x: 374, y, r: 4 });
      const under = { dx: 0, dy: 150 + 3 - 137.5 };
      const stay = { dx: 0, dy: 0 };
      expect(at([{ box: ABOVE }], [dot(158)], short)).toEqual(under);
      expect(at([{ box: BELOW }], [dot(142)], short)).toEqual(stay);
      expect(at([{ box: ABOVE }, { box: FAR, leader: [374, 153, 374, 200] }], [], short)).toEqual(under);
      expect(at([{ box: ABOVE }], [], short, [flat(158)])).toEqual(under);
      expect(at([{ box: FAR, leader: [374, 153, 374, 200] }], [dot(142)], short)).toEqual(under);
      expect(at([{ box: FAR, leader: [374, 100, 374, 145] }], [dot(158)], short)).toEqual(stay);
      // A leader on both sides, or a callout on both: nothing better, so it stays.
      expect(at([{ box: FAR, leader: [374, 100, 374, 200] }], [], short)).toEqual(stay);
      expect(at([{ box: ABOVE }, { box: BELOW }], [], short)).toEqual(stay);
      // Another overlay line rather than a leader.
      expect(at([{ box: FAR, leader: [374, 100, 374, 145] }], [], short, [flat(158)])).toEqual(under);
    });

    it("covers a callout rather than another label", () => {
      const taken = label(150, 0, { pinned: true });
      const [, m] = placeOverlayLabels([taken, label(150, 0, { anchor: { x: 378, y: 150 } })], [short], [], frame, [{ box: BELOW }]);
      expect(m).toEqual({ dx: 0, dy: 150 + 3 - 137.5 });
    });
  });

  it("pushes a label inside the frame even when its line offers no place there", () => {
    const tiny = { x0: 0, x1: 400, y0: 144, y1: 156 };
    const [m] = placeOverlayLabels([label(150, 0)], [flat(150)], [], tiny);
    expect(137.5 + m!.dy).toBe(144);
  });
});
