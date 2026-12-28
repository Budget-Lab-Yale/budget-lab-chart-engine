// @vitest-environment jsdom
//
// Horizontal panes with a section header wider than the whole figure: it wraps to the figure's width,
// every pane opens the same room for the extra lines, and the figure grows by it. A header that fits
// the figure is drawn as before, on one line, however far it runs past the label column.
import { describe, it, expect, vi } from "vitest";
import { renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { validateChart } from "../src/spec/validate";
import { timelineTextWidth } from "../src/engine/timeline-text";
import { translateOf } from "./helpers/geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

const WIDTH = 730;
const LINE = 13;
const FITS = "A header longer than its label column that runs on over the first pane's plot, not past the figure's edge";
const TWO = "Goods whose prices move with the tariff on the country that sells them, whether they are bought for the household or by a firm that passes the cost on";
const rows = ["P", "Q"].flatMap((p) =>
  [["a", "G1"], ["b", "G2"], ["c", "G2"], ["d", "G3"]].flatMap(([c, g]) => ["A", "B"].map((s) => ({ c, g, p, s, v: "2" }))),
) as unknown as TidyRow[];
const spec = (labels: Record<string, string>, chartType = "stacked", extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType, orientation: "horizontal", title: "T", xAxisType: "categorical", data: "d.csv",
    columns: { x: "c", facet: "p", series: "s", section: "g", value: "v" }, section_labels: labels, ...extra,
  }) as unknown as ChartSpec;
const draw = (s: ChartSpec, opts = {}) => renderFigure(s, rows, { gridWidth: WIDTH, gridGap: 20, ...opts });
/** Each bar's top in the pane's svg, by every translate above it. */
const barTops = (svg: SVGSVGElement): number[] =>
  [...svg.querySelectorAll('g[aria-label="bar"] rect')].map((r) => {
    let y = Number(r.getAttribute("y"));
    for (let e = r.parentElement; e && e !== (svg as unknown as HTMLElement); e = e.parentElement) y += translateOf(e)[1] ?? 0;
    return y;
  });
const linesOf = (svg: SVGSVGElement, label: string): string[] => {
  const t = [...svg.querySelectorAll("text")].find((e) => (e.textContent ?? "").replace(/\s/g, "") === label.replace(/\s/g, ""))!;
  const spans = [...t.querySelectorAll("tspan")];
  return spans.length ? spans.map((e) => e.textContent!) : [t.textContent!];
};

describe("a section header over horizontal panes", () => {
  for (const type of ["bar", "stacked"]) {
    it(`${type}: wraps to the figure's width, and every pane keeps its rows level under it`, () => {
      expect(validateChart(spec({ G1: TWO, G3: TWO }, type), rows).errors).toEqual([]);
      const plain = draw(spec({}, type));
      const fig = draw(spec({ G1: TWO, G3: TWO }, type));
      expect(timelineTextWidth(TWO, 13, 700)).toBeGreaterThan(WIDTH);
      const [p, q] = fig.panes.map((x) => x.svg!);
      const lines = linesOf(p!, TWO);
      expect(lines).toHaveLength(2);
      expect(lines.join(" ")).toBe(TWO);
      for (const l of lines) expect(timelineTextWidth(l, 13, 700)).toBeLessThanOrEqual(WIDTH);
      // One line over the rows and one in each of the two gaps, whichever section needs it.
      expect(fig.paneHeights!.map((h, i) => h - plain.paneHeights![i]!)).toEqual([3 * LINE, 3 * LINE]);
      for (const svg of [p!, q!]) expect(Number(svg.getAttribute("height"))).toBe(fig.paneHeights![0]);
      expect(barTops(q!)).toEqual(barTops(p!));
      const moved = barTops(p!).map((y, i) => Math.round(y - barTops(plain.panes[0]!.svg!)[i]!));
      expect([...new Set(moved)]).toEqual([LINE, 2 * LINE, 3 * LINE]);
    });
  }

  it("one that fits the figure stays on one line and adds no room", () => {
    expect(timelineTextWidth(FITS, 13, 700)).toBeLessThanOrEqual(WIDTH);
    const plain = draw(spec({}));
    const fig = draw(spec({ G1: FITS, G2: FITS }));
    expect(linesOf(fig.panes[0]!.svg!, FITS)).toEqual([FITS]);
    expect(fig.paneHeights).toEqual(plain.paneHeights);
    expect(fig.panes[1]!.svg!.outerHTML).toBe(plain.panes[1]!.svg!.outerHTML);
  });

  it("the PNG: rows fitted to a frame leave the wrapped lines their room", () => {
    const many = ["P", "Q"].flatMap((p) => Array.from({ length: 24 }, (_, i) => ({ c: `r${i}`, g: i < 12 ? "G1" : "G2", p, s: "A", v: "2" }))) as unknown as TidyRow[];
    const size = (labels: Record<string, string>): number =>
      Number(buildExportSvg(spec(labels), many, { frame: { width: WIDTH + 80, height: 760, fitRows: true } }).getAttribute("height"));
    expect(size({ G1: TWO, G2: TWO })).toBe(size({}));
  });
});
