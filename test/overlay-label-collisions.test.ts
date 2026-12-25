// @vitest-environment jsdom
//
// Overlay labels stay inside the plot and clear of each other and of the chart's dots (print-port
// item B5). A label that already does is not moved.
import { describe, it, expect, vi } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { OVERLAY_LABEL_CLASS } from "../src/engine/marks/overlay";
import { edgeLabelWidth } from "../src/engine/annotation-paint";
import { placeOverlayLabels, type OverlayLabel, type OverlayLine } from "../src/engine/overlay-label-placement";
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

  it("pushes a label inside the frame even when its line offers no place there", () => {
    const tiny = { x0: 0, x1: 400, y0: 144, y1: 156 };
    const [m] = placeOverlayLabels([label(150, 0)], [flat(150)], [], tiny);
    expect(137.5 + m!.dy).toBe(144);
  });
});
