// @vitest-environment jsdom
// The line carried up to a horizontal chart's marker label keeps 1.5px, from its painted edge, off every other
// label's text, live and in the PNG export: by the side the labels take, else by a cut round the text.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { stackMarkerLabels, type StackLabel } from "../src/engine/marker-stack";
import { barRects, boxesMeet, labelBox, type Box } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

type Marker = { x: number; label: string; [k: string]: unknown };
const chart = (xAxis: Marker[], extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType: "bar", orientation: "horizontal", title: "T", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" }, yAxisPolicy: { min: -100, max: 100 }, annotations: { xAxis }, ...extra }) as unknown as ChartSpec;
const rowsOf = (o: Record<string, number>, sec = false): TidyRow[] => Object.entries(o).map(([c, v]) => ({ c, v: String(v), ...(sec ? { sec: "One" } : {}) })) as unknown as TidyRow[];
const both = (s: ChartSpec, rows: TidyRow[], width = 728): Array<[string, Element]> => [
  ["live", renderChart(s, rows, { width, height: 160, heightFromModel: true, document }).svg],
  ["png", [...buildExportSvg(s, rows).querySelectorAll("svg")].find((x) => (x as SVGSVGElement).dataset.marginLeft)!],
];
/** Every painted piece of every carried line, as wide as it is painted. */
const pieces = (svg: Element): Array<Box & { x: number; top: number }> =>
  [...svg.querySelectorAll("g.tbl-marker-stem path")].flatMap((p) => {
    const [x, y] = translateOf(p);
    const w = Number(p.getAttribute("stroke-width") ?? p.parentElement!.getAttribute("stroke-width") ?? 1);
    const n = (p.getAttribute("d")!.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    const out: Array<Box & { x: number; top: number }> = [];
    const top = y + Math.min(...n.filter((_, i) => i % 2 === 1));
    for (let i = 0; i + 3 < n.length; i += 4) out.push({ x: x + n[i]!, top, x0: x + n[i]! - w / 2, x1: x + n[i]! + w / 2, y0: y + n[i + 3]!, y1: y + n[i + 1]! });
    return out;
  });
/** The labels another label's carried line comes within 1.5px of. A label's own line stops at its top (lower where a cut
 *  takes that), 4px from its text, or at the foot of one centred on it. The helper's boxes are 3% wide, which the inset takes back. */
const crossed = (svg: Element, labels: string[]): string[] =>
  labels.filter((l) => {
    const b = labelBox(svg, l);
    const wide = ((b.x1 - b.x0) * 0.03) / 1.03;
    const [x0, x1] = b.anchor === "start" ? [b.x0, b.x1 - wide] : b.anchor === "end" ? [b.x0 + wide, b.x1] : [b.x0 + wide / 2, b.x1 - wide / 2];
    const own = (p: { x: number; top: number }): boolean =>
      b.anchor === "middle" ? p.x > x0 && p.x < x1 && p.top > b.y0 : p.top > b.y0 - 1 && Math.abs((b.anchor === "start" ? x0 - 4 : x1 + 4) - p.x) < 0.1;
    return pieces(svg).some((p) => !own(p) && boxesMeet(p, { x0: x0 - 1.4, x1: x1 + 1.4, y0: b.y0 - 1.4, y1: b.y1 + 1.4 }));
  });

const SECTIONED = { columns: { x: "c", value: "v", section: "sec" } };
const AB = rowsOf({ A: 60, B: -60 }, true);
const HAND: Marker = { x: -16, label: "Label number 1", labelDy: 18 };
const LATE: Marker = { x: -13, label: "Label number 3", style: "solid" };

describe("the line carried up to a marker label", () => {
  it("goes round a label placed by hand, taking the other side when it leaves the lowest clear place", () => {
    for (const x of [-13, -20]) for (const strokeWidth of [undefined, 8]) for (const [at, svg] of both(chart([HAND, { ...LATE, x, ...(strokeWidth ? { strokeWidth } : {}) }], SECTIONED), AB)) {
      // At -13 the new above-row floor removes the old low left-hand place. At -20,
      // the left side still clears the hand-placed label without climbing over it.
      if (x === -20) expect(labelBox(svg, "Label number 3").anchor, at).toBe("end");
      expect(crossed(svg, ["Label number 1"]), at).toEqual([]);
      expect(boxesMeet(labelBox(svg, "Label number 1"), labelBox(svg, "Label number 3")), at).toBe(false);
      const [first] = barRects(svg);
      expect(boxesMeet(labelBox(svg, "Label number 3"), first!), at).toBe(false);
    }
  });

  it("is cut round the text where the author fixed the side, by its painted width", () => {
    for (const strokeWidth of [1, 8]) for (const [at, svg] of both(chart([HAND, { ...LATE, labelSide: "right", strokeWidth }], SECTIONED), AB)) {
      expect(labelBox(svg, "Label number 3").anchor, at).toBe("start");
      expect(pieces(svg).length, at).toBe(2);
      expect(crossed(svg, ["Label number 1"]), at).toEqual([]);
    }
  });

  it("random charts: no carried line on another label's text", () => {
    let seed = 11;
    const rnd = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let cut = 0;
    let lines = 0;
    for (let k = 0; k < 120; k++) {
      const n = 2 + Math.floor(rnd() * 4);
      const x = -40 + rnd() * 80;
      const markers = Array.from({ length: n }, (_, i): Marker => ({
        x: Math.round((x + rnd() * 24) * 10) / 10, label: `Label ${i} of ${"some ".repeat(1 + Math.floor(rnd() * 3))}length`,
        ...(rnd() < 0.25 ? { labelDy: Math.round(rnd() * 40) } : rnd() < 0.2 ? { labelSide: rnd() < 0.5 ? "left" : "right" } : {}),
        ...(rnd() < 0.3 ? { strokeWidth: 1 + Math.round(rnd() * 8) } : {}),
      }));
      const rows = rowsOf(Object.fromEntries(["A", "B", "C"].map((c) => [c, Math.round(rnd() * 160 - 80)])));
      const svg = renderChart(chart(markers), rows, { width: rnd() < 0.5 ? 430 : 728, height: 160, heightFromModel: true, document }).svg;
      const drawn = markers.map((m) => m.label);
      const texts = [...svg.querySelectorAll("text")].map((t) => [...t.querySelectorAll("tspan")].map((s) => s.textContent).join("\n") || t.textContent!);
      const asDrawn = drawn.map((l) => texts.find((t) => t.replace(/\n/g, " ") === l)!);
      expect(crossed(svg, asDrawn), JSON.stringify(markers)).toEqual([]);
      const stems = svg.querySelectorAll("g.tbl-marker-stem path").length;
      lines += stems;
      cut += pieces(svg).length > stems ? 1 : 0;
    }
    expect(lines).toBeGreaterThan(100);
    expect(cut).toBeGreaterThan(5);
  });

  it("tries no more than 64 choices of sides, and two for a set of more than six", () => {
    const run = (n: number): number => {
      let asked = 0;
      const labels: StackLabel[] = [
        ...Array.from({ length: n }, (_, i) => ({ marker: i, home: "", px: 300 + i * 3, text: `Label ${i}`, anchor: "start" as const, dx: 4, engineSide: true, stroke: 6 })),
        { marker: 99, home: "", px: 280, text: "Placed by hand over all of them", anchor: "start", dx: 4, engineSide: false, labelDy: 15 },
      ];
      stackMarkerLabels(labels, { left: 0, svgWidth: 700, topDy: -6, base: () => { asked++; return 0; } });
      return asked;
    };
    // Each automatic label now also asks for its above-row baseline (at most three calls).
    // Still bounded by 1 initial layout + 65 retries, or 1 + 3 for more than six labels.
    expect(run(6)).toBeLessThanOrEqual(66 + 3 * 6);
    expect(run(7)).toBeLessThanOrEqual(4 + 3 * 7);
  });
});
