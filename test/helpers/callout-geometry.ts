// Where callouts, their leaders and the marks they point at are drawn, in svg px, read off the
// rendered SVG. Not a test file. Boxes use the engine's font advances (no canvas in jsdom).
import { measuredLabelWidth } from "../../src/engine/axes";
import { translateOf } from "./geometry";

export type Box = { x0: number; x1: number; y0: number; y1: number };
export type Seg = { x0: number; y0: number; x1: number; y1: number };

/** The chart's own svg inside a render or an export. */
export const chartOf = (svg: Element): Element => svg.querySelector("svg.tblchart") ?? svg;

/** The glyph box (cap height to descender) of the one text that reads `label`. */
export function labelBox(chart: Element, label: string): Box & { anchor: string } {
  const found = [...chart.querySelectorAll("text")].filter((t) => ([...t.querySelectorAll("tspan")].map((s) => s.textContent).join("\n") || t.textContent) === label);
  if (found.length !== 1) throw new Error(`${found.length} texts read "${label}"`);
  return textBox(found[0]!);
}

export function textBox(t: Element): Box & { anchor: string } {
  const g = t.parentElement!;
  const fs = Number(g.getAttribute("font-size") ?? 11);
  const spans = [...t.querySelectorAll("tspan")];
  const lines = spans.length ? spans.map((s) => s.textContent ?? "") : [t.textContent ?? ""];
  const [x, y] = translateOf(t);
  const em = (el: Element, a: string): number => parseFloat(el.getAttribute(a) ?? "0") * fs;
  let base = y + em(t, "y");
  const bases = spans.length
    ? spans.map((s) => {
        if (s.getAttribute("y") != null) base = y + em(s, "y");
        return (base += em(s, "dy"));
      })
    : [base];
  const w = Math.max(...lines.map((l) => measuredLabelWidth(l, fs) * 1.03));
  const anchor = g.getAttribute("text-anchor") ?? "middle";
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  return { x0, x1: x0 + w, y0: Math.min(...bases) - 0.71 * fs, y1: Math.max(...bases) + 0.21 * fs, anchor };
}

/** Every callout leader, from the label's end to the point's. */
export function leaders(chart: Element): Seg[] {
  const out: Seg[] = [];
  for (const p of chart.querySelectorAll('g[aria-label="arrow"] path')) {
    const n = (p.getAttribute("d") ?? "").match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number) ?? [];
    const [x, y] = translateOf(p);
    if (n.length === 4) out.push({ x0: n[0]! + x, y0: n[1]! + y, x1: n[2]! + x, y1: n[3]! + y });
  }
  for (const p of chart.querySelectorAll('g[aria-label="vector"] path')) {
    const n = (p.getAttribute("d") ?? "").match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number) ?? [];
    const [x, y] = translateOf(p);
    const a = (Number(/rotate\((-?[\d.e-]+)\)/.exec(p.getAttribute("transform") ?? "")?.[1] ?? 0) * Math.PI) / 180;
    const l = -n[3]!;
    out.push({ x0: x, y0: y, x1: x + l * Math.sin(a), y1: y - l * Math.cos(a) });
  }
  return out;
}

export const circles = (chart: Element): Array<{ x: number; y: number; r: number }> =>
  [...chart.querySelectorAll('g[aria-label="dot"] circle')].map((c) => {
    const [x, y] = translateOf(c);
    return { x: Number(c.getAttribute("cx")) + x, y: Number(c.getAttribute("cy")) + y, r: Number(c.getAttribute("r")) };
  });

/** The drawn bars, sorted down the page. */
export const barRects = (chart: Element): Box[] =>
  [...chart.querySelectorAll('g[aria-label="bar"] rect')]
    .map((r) => {
      const n = (k: string): number => Number(r.getAttribute(k));
      const [x, y] = translateOf(r);
      return { x0: n("x") + x, x1: n("x") + n("width") + x, y0: n("y") + y, y1: n("y") + n("height") + y };
    })
    .sort((a, b) => a.y0 - b.y0);

/** The vertices of the chart's series lines. */
export const linePoints = (chart: Element): Array<Array<[number, number]>> =>
  [...chart.querySelectorAll('g[aria-label="line"] path')].map((p) => {
    const n = (p.getAttribute("d") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
    return n.reduce<Array<[number, number]>>((out, v, i) => (i % 2 ? (out.at(-1)!.push(v), out) : [...out, [v] as unknown as [number, number]]), []);
  });

export const boxesMeet = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
export const boxMeetsDisk = (b: Box, d: { x: number; y: number; r: number }): boolean =>
  Math.hypot(d.x - Math.min(Math.max(d.x, b.x0), b.x1), d.y - Math.min(Math.max(d.y, b.y0), b.y1)) < d.r;
/** Whether a segment runs through a box (sampled every quarter px). */
export const segMeetsBox = (s: Seg, b: Box): boolean => {
  const n = Math.max(1, Math.ceil(Math.hypot(s.x1 - s.x0, s.y1 - s.y0) * 4));
  for (let i = 0; i <= n; i++) {
    const x = s.x0 + ((s.x1 - s.x0) * i) / n;
    const y = s.y0 + ((s.y1 - s.y0) * i) / n;
    if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return true;
  }
  return false;
};
