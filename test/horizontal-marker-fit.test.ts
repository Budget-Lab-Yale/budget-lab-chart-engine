// @vitest-environment jsdom
// A horizontal chart's value-axis marker label (annotations.xAxis) is fitted to the svg as a
// vertical chart's is (annotation-paint.ts fitMarkerLabel), live and in the PNG export.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { edgeLabelWidth, FRAME_LABEL_EDGE_PAD } from "../src/engine/annotation-paint";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ROWS = [["North", 12, 30], ["South", 18, 22], ["East", 5, 41]].flatMap(([g, a, b]) => [
  { group: g, s: "A", v: String(a) }, { group: g, s: "B", v: String(b) },
]) as unknown as TidyRow[];
const spec = (chartType: string, markers: unknown[], extra: Record<string, unknown> = {}): ChartSpec => ({
  chartType, title: "t", xAxisType: "categorical", orientation: "horizontal", data: "d.csv",
  columns: { x: "group", series: "s", value: "v" }, annotations: { xAxis: markers }, ...extra,
}) as unknown as ChartSpec;
const live = (s: ChartSpec, width = 728): SVGSVGElement => renderChart(s, ROWS, { width, height: 300, document }).svg as SVGSVGElement;

/** The label whose text starts with `t`: its lines, anchor and x, and its <text>'s y. */
function label(svg: Element, t: string) {
  const el = [...svg.querySelectorAll("text")].find((x) => x.textContent!.startsWith(t))!;
  const attr = (a: string): string | null => el.getAttribute(a) ?? el.closest(`[${a}]`)?.getAttribute(a) ?? null;
  const shifts: number[][] = [];
  for (let n: Element | null = el; n && n.tagName !== "svg"; n = n.parentElement) {
    const m = /translate\(([-\d.]+)(?:,([-\d.]+))?/.exec(n.getAttribute("transform") ?? "");
    if (m) shifts.push([Number(m[1]), Number(m[2] ?? 0)]);
  }
  const lines = el.querySelectorAll("tspan").length ? [...el.querySelectorAll("tspan")].map((s) => s.textContent!) : [el.textContent!];
  return { lines, anchor: attr("text-anchor") ?? "start", x: shifts.reduce((s, p) => s + p[0]!, 0), y: shifts.reduce((s, p) => s + p[1]!, 0) };
}
const span = (l: ReturnType<typeof label>): [number, number] => {
  const w = Math.max(...l.lines.map(edgeLabelWidth));
  return l.anchor === "end" ? [l.x - w, l.x] : l.anchor === "middle" ? [l.x - w / 2, l.x + w / 2] : [l.x, l.x + w];
};

describe("a value-axis marker label on a horizontal chart stays inside the svg", () => {
  for (const type of ["dumbbell", "bar", "stacked"]) {
    it(`${type}: a label past the right edge moves to the left of its line; one inside keeps its place`, () => {
      const hi = type === "stacked" ? "100" : "60";
      const l = live(spec(type, [{ x: "25", label: "Target" }, { x: hi, label: "Far" }]));
      const far = label(l, "Far");
      expect(far.anchor).toBe("end");
      expect(span(far)[1]).toBeLessThanOrEqual(728 - FRAME_LABEL_EDGE_PAD);
      expect(label(l, "Target").anchor).toBe("start");
    });
  }

  it("moves in the PNG export too", () => {
    expect(label(buildExportSvg(spec("dumbbell", [{ x: "60", label: "Far" }]), ROWS), "Far").anchor).toBe("end");
  });

  it("a long label wraps, and its two lines rise so the last sits where one line would", () => {
    const long = label(live(spec("dumbbell", [{ x: "60", label: "A long reference label for this value" }])), "A long");
    expect(long.lines).toHaveLength(2);
    expect(span(long)[1]).toBeLessThanOrEqual(728 - FRAME_LABEL_EDGE_PAD);
    const one = label(live(spec("dumbbell", [{ x: "60", label: "Far" }])), "Far");
    expect(one.y - long.y).toBeCloseTo(11, 5);
  });

  it("an author's own line breaks are kept, and not raised", () => {
    const two = label(live(spec("dumbbell", [{ x: "60", label: "Far\nout" }])), "Far");
    expect(two.lines).toEqual(["Far", "out"]);
    expect(two.anchor).toBe("end");
    expect(two.y).toBeCloseTo(label(live(spec("dumbbell", [{ x: "60", label: "Far" }])), "Far").y, 5);
  });

  it("follows a value axis that a pinned range moves", () => {
    const s = spec("dumbbell", [{ x: "25", label: "Target" }, { x: "50", label: "Edge" }], { yAxisPolicy: { min: 0, max: 50 } });
    expect(label(live(s), "Target").anchor).toBe("start");
    expect(label(live(s), "Edge").anchor).toBe("end");
  });
});
