// @vitest-environment jsdom
// A horizontal chart's value-axis marker label (annotations.xAxis) is fitted to the svg as a
// vertical chart's is (annotation-paint.ts fitMarkerLabel), live and in the PNG export.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { fallbackSpec } from "../src/engine/horizontal-panes";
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

// Print's fixture (latex-templates tests/fixtures/charts/bar-horizontal-marker-gutter): the value axis
// starts at the category gutter, 240px here, so that is where a label's line has to be measured from.
describe("beside a wide category gutter the label is fitted where its line is drawn", () => {
  const WIDE = "Households with a net worth of one billion dollars or more";
  const PINNED = "Oneverylongwordtoowideforeithersideofitslinesoitispinnedinsidethesvgsrightedge".repeat(2);
  // Each value's label crosses the right edge as drawn: 90 on the 728px chart, 92 on the 920px export.
  const near = (x = 90) => ({ x, label: "Near the edge" });
  const rows = (o: Record<string, string>[] = [{}]): TidyRow[] => o.flatMap((extra) =>
    [[WIDE, "20"], ["Middle", "60"], ["Lower", "35"]].map(([group, v]) => ({ group, v, ...extra }))) as unknown as TidyRow[];
  const wide = (markers: unknown[], extra: Record<string, unknown> = {}): ChartSpec =>
    spec("bar", markers, { columns: { x: "group", value: "v" }, yAxisPolicy: { min: 0, max: 100 }, ...extra });
  const both = (s: ChartSpec, r: TidyRow[]): Array<[string, SVGSVGElement]> => [
    ["live", renderChart(s, r, { width: 728, height: 300, document }).svg as SVGSVGElement],
    ["export", [...buildExportSvg(s, r).querySelectorAll("svg")].find((x) => (x as SVGSVGElement).dataset.marginLeft) as SVGSVGElement],
  ];
  /** Inside the svg, and 4px to the left of the line at `x` on the axis as drawn. */
  const expectFlipped = (svg: SVGSVGElement, x: number): void => {
    const l = label(svg, "Near");
    const W = Number(svg.getAttribute("width")), ml = Number(svg.dataset.marginLeft), mr = Number(svg.dataset.marginRight);
    expect(ml).toBeGreaterThan(100);
    expect(l.anchor).toBe("end");
    expect(Math.abs(l.x - (ml + (x / 100) * (W - ml - mr) - 4))).toBeLessThan(1);
    expect(span(l)[1]).toBeLessThanOrEqual(W - FRAME_LABEL_EDGE_PAD);
  };

  const TWO = [{ s: "A" }, { s: "B" }];
  const shapes: Array<[string, Record<string, unknown>, TidyRow[]]> = [
    ["plain", {}, rows()],
    ["grouped", { columns: { x: "group", value: "v", series: "s" } }, rows(TWO)],
    ["sectioned", { columns: { x: "group", value: "v", section: "s" } }, rows(TWO)],
    ["stacked", { chartType: "stacked", columns: { x: "group", value: "v", series: "s" } }, rows([{ s: "A" }])],
    ["dumbbell", { chartType: "dumbbell", columns: { x: "group", value: "v", series: "s" } }, rows(TWO)],
  ];
  for (const [name, extra, r] of shapes) {
    it(`${name}: live`, () => expectFlipped(both(wide([near()], extra), r)[0]![1], 90));
    it(`${name}: in the export`, () => expectFlipped(both(wide([near(92)], extra), r)[1]![1], 92));
  }

  it("a label too wide for either side is pinned inside the right edge", () => {
    for (const [, svg] of both(wide([{ x: 50, label: PINNED, labelPosition: "bottom" }]), rows())) {
      expect(Math.abs(span(label(svg, "Onevery"))[1] - (Number(svg.getAttribute("width")) - FRAME_LABEL_EDGE_PAD))).toBeLessThan(1);
    }
  });

  it("a label on the left of a line near the gutter fits, so it keeps the side its author gave", () => {
    for (const [, svg] of both(wide([{ x: 0, label: "Zero reference", labelSide: "left" }]), rows())) {
      expect(label(svg, "Zero").anchor).toBe("end");
    }
  });

  it("horizontal panes: each pane by its own edges, live and in the export", () => {
    const s = wide([near(85)], { columns: { x: "group", value: "v", facet: "s" }, small_multiples: {} });
    const fig = renderFigure(s, rows(TWO), { width: 1100, document } as never) as { panes: Array<{ svg: SVGSVGElement }> };
    const cells = [...buildExportSvg(s, rows(TWO)).querySelectorAll("svg")].filter((c) => (c as SVGSVGElement).dataset.marginLeft) as SVGSVGElement[];
    for (const svgs of [fig.panes.map((p) => p.svg), cells]) {
      expect(svgs).toHaveLength(2);
      expectFlipped(svgs[0]!, 85); // the pane with the gutter
      expect(span(label(svgs[1]!, "Near"))[1]).toBeLessThanOrEqual(Number(svgs[1]!.getAttribute("width")) - FRAME_LABEL_EDGE_PAD);
    }
  });

  it("horizontal panes folded into one chart, with a line of one pane only", () => {
    const s = wide([{ ...near(), facet: "B" }], { columns: { x: "group", value: "v", facet: "s" }, small_multiples: {} });
    const fb = fallbackSpec(s, rows(TWO), "blocks");
    expectFlipped(renderChart(fb.spec, fb.rows, { width: 728, height: 400, document }).svg as SVGSVGElement, 90);
  });
});
