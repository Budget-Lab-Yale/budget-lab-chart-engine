// @vitest-environment jsdom
//
// Callouts on vertical grouped bars: the category is the `fx` facet, the series sits on `x`
// inside it. A callout with `series` lands over that series' bar; without one it centres on the
// group.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const rows: TidyRow[] = [
  { time: "G1", series: "a", value: "4" },
  { time: "G1", series: "b", value: "6" },
  { time: "G2", series: "a", value: "5" },
  { time: "G2", series: "b", value: "3" },
] as TidyRow[];

const spec = (points: unknown[]): ChartSpec => ({
  chartType: "bar",
  title: "t",
  xAxisType: "categorical",
  data: "x",
  annotations: { points },
} as ChartSpec);

const textsNamed = (svg: SVGSVGElement, re: RegExp): SVGTextElement[] =>
  Array.from(svg.querySelectorAll("text")).filter((t) => re.test(t.textContent ?? "")) as SVGTextElement[];

/** Absolute x of a text: its own x attribute or translate, plus every ancestor translate. */
function absX(el: Element): number {
  let x = 0;
  for (let n: Element | null = el; n && n.tagName.toLowerCase() !== "svg"; n = n.parentElement) {
    const m = /translate\(([-\d.]+)/.exec(n.getAttribute("transform") ?? "");
    if (m) x += Number(m[1]);
    if (n === el && n.getAttribute("x")) x += Number(n.getAttribute("x"));
  }
  return x;
}

describe("callouts on vertical grouped bars", () => {
  it("draws a series callout over that series' bar, in the right group", () => {
    const { svg } = renderChart(
      spec([
        { x: "G2", series: "a", label: "CALL_A" },
        { x: "G2", series: "b", label: "CALL_B" },
        { x: "G1", series: "b", label: "CALL_G1" },
      ]),
      rows,
      { width: 720, height: 400, document },
    );
    const a = textsNamed(svg, /^CALL_A$/);
    const b = textsNamed(svg, /^CALL_B$/);
    const g1 = textsNamed(svg, /^CALL_G1$/);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(g1).toHaveLength(1);
    // Series a sits left of series b inside G2, and G1 sits left of G2.
    expect(absX(a[0]!)).toBeLessThan(absX(b[0]!));
    expect(absX(g1[0]!)).toBeLessThan(absX(a[0]!));
  });

  it("centres a callout without series on its group", () => {
    const { svg } = renderChart(
      spec([
        { x: "G2", y: 7, label: "GROUP" },
        { x: "G2", series: "a", label: "CALL_A" },
        { x: "G2", series: "b", label: "CALL_B" },
      ]),
      rows,
      { width: 720, height: 400, document },
    );
    const gx = absX(textsNamed(svg, /^GROUP$/)[0]!);
    expect(gx).toBeGreaterThan(absX(textsNamed(svg, /^CALL_A$/)[0]!));
    expect(gx).toBeLessThan(absX(textsNamed(svg, /^CALL_B$/)[0]!));
  });
});

/** Absolute y: own y attribute or translate, plus every ancestor translate. */
function absY(el: Element): number {
  let y = 0;
  for (let n: Element | null = el; n && n.tagName.toLowerCase() !== "svg"; n = n.parentElement) {
    const m = /translate\(([-\d.]+),\s*([-\d.]+)/.exec(n.getAttribute("transform") ?? "");
    if (m) y += Number(m[2]);
    // A text's own `y` is in em (line offset), not px: only a rect's counts.
    const own = n === el ? n.getAttribute("y") : null;
    if (own && !own.endsWith("em")) y += Number(own);
  }
  return y;
}

describe("grouped-bar callout layout", () => {
  const signed: TidyRow[] = [
    { time: "G1", series: "a", value: "4" },
    { time: "G1", series: "b", value: "-3" },
    { time: "G2", series: "a", value: "5" },
    { time: "G2", series: "b", value: "2" },
  ] as TidyRow[];
  it("sits beyond the bar end, away from the baseline", () => {
    const { svg } = renderChart(
      spec([
        { x: "G1", series: "a", label: "UP" },
        { x: "G1", series: "b", label: "DOWN" },
      ]),
      signed,
      { width: 720, height: 400, document },
    );
    const rects = Array.from(svg.querySelectorAll('g[aria-label="bar"] rect'));
    // Rects draw facet by facet in data-row order: G1 a, G1 b, G2 a, G2 b.
    const aTop = absY(rects[0]!);
    const bRect = rects[1]!;
    const bBottom = absY(bRect) + Number(bRect.getAttribute("height"));
    const up = textsNamed(svg, /^UP$/)[0]!;
    const down = textsNamed(svg, /^DOWN$/)[0]!;
    expect(absY(up)).toBeLessThan(aTop);
    expect(absY(down)).toBeGreaterThan(bBottom);
  });
});

/** Attribute on the text or its nearest ancestor that sets it (Plot puts mark styles on the <g>). */
function inherited(el: Element, attr: string): string | null {
  for (let n: Element | null = el; n && n.tagName.toLowerCase() !== "svg"; n = n.parentElement) {
    const v = n.getAttribute(attr);
    if (v !== null) return v;
  }
  return null;
}

describe("callout halo and size", () => {
  it("prints at the house size with the halo, and without it in white on a dark bar", () => {
    const { svg } = renderChart(
      { ...spec([
        { x: "G1", series: "a", label: "PLAIN" },
        { x: "G1", series: "b", label: "BARE", position: "below", color: "#FFFFFF" },
      ]), series_colors: { a: "blue", b: "navy" } },
      rows,
      { width: 720, height: 400, document },
    );
    const [plain, bare] = [textsNamed(svg, /^PLAIN$/)[0]!, textsNamed(svg, /^BARE$/)[0]!];
    expect(inherited(plain, "stroke")).toBe("#FFFFFF");
    expect(inherited(bare, "stroke")).toBeNull();
    expect(inherited(bare, "fill")).toBe("#FFFFFF");
    for (const t of [plain, bare]) expect(inherited(t, "font-size")).toBe("11");
  });
});

describe("two callouts too wide to stand side by side", () => {
  it("one is lifted over the other", () => {
    const even = [{ time: "G1", series: "a", value: "5" }, { time: "G1", series: "b", value: "5" }] as TidyRow[];
    const { svg } = renderChart(spec([{ x: "G1", series: "a", label: "WIDE_LABEL_A" }, { x: "G1", series: "b", label: "WIDE_LABEL_B" }]), even, { width: 240, height: 400, document });
    const [a, b] = [/^WIDE_LABEL_A/, /^WIDE_LABEL_B/].map((re) => absY(textsNamed(svg, re)[0]!));
    expect(Math.abs(a! - b!)).toBeGreaterThan(1);
  });
});
