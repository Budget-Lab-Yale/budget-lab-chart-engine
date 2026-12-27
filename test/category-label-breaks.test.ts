// @vitest-environment jsdom
// A line break its author wrote in a category: every line of the label is drawn below the axis, with
// room for it, on every chart with a categorical x, live and in the PNG export.
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { bandAxisLines, bandLabelLines, bandLabelMarginBottom, bandLabelMode } from "../src/engine/axes";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { textBox, type Box } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";

const CATS = ["Households\nwith children", "Single\nadults", "Retired", "Everyone else"];
const plain = (c: string): string => c.replace(/\n/g, " ");
const rows = (cats: string[], series = ["A", "B"]): TidyRow[] =>
  cats.flatMap((g, i) => series.map((s, k) => ({ g, s, p: s, v: String(5 + 3 * i + k) }))) as unknown as TidyRow[];
const spec = (chartType: string, columns: Record<string, string>, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "g", value: "v", ...columns }, ...extra }) as unknown as ChartSpec;

const plots = (root: Element): SVGSVGElement[] => [root, ...root.querySelectorAll("svg")].filter((x) => (x as SVGSVGElement).dataset?.marginLeft) as SVGSVGElement[];
const linesOf = (t: Element): string[] => { const s = [...t.querySelectorAll("tspan")]; return s.length ? s.map((x) => x.textContent!) : [t.textContent!]; };
const labels = (svg: Element, cats: string[]): Element[] =>
  cats.map((c) => {
    const found = [...svg.querySelectorAll("text")].filter((t) => linesOf(t).join(" ") === plain(c));
    expect(found, plain(c)).toHaveLength(1);
    return found[0]!;
  });
const frameBottom = (svg: SVGSVGElement): number => Number(svg.getAttribute("height")) - Number(svg.dataset.marginBottom);
/** Every label wholly between the axis and the svg's foot. */
const expectBelow = (svg: SVGSVGElement, cats: string[]): void => {
  for (const t of labels(svg, cats)) {
    const b = textBox(t);
    expect(b.y0, linesOf(t).join("|")).toBeGreaterThanOrEqual(frameBottom(svg));
    expect(b.y1, linesOf(t).join("|")).toBeLessThanOrEqual(Number(svg.getAttribute("height")));
  }
};

const ONE = ["A"];
const TYPES: Array<[string, ChartSpec, TidyRow[]]> = [
  ["bar", spec("bar", {}), rows(CATS, ONE)],
  ["grouped bar", spec("bar", { series: "s" }), rows(CATS)],
  ["stacked", spec("stacked", { series: "s" }), rows(CATS)],
  ["line", spec("line", { series: "s" }), rows(CATS)],
  ["area", spec("area", { series: "s" }), rows(CATS)],
  ["dotplot", spec("dotplot", { series: "s" }), rows(CATS)],
  ["waterfall", spec("waterfall", {}), rows(CATS, ONE)],
  ["vertical dumbbell", spec("dumbbell", { series: "s" }, { orientation: "vertical" }), rows(CATS)],
];

describe("a line break in a category", () => {
  for (const [name, s, r] of TYPES) {
    it(`${name}: every line below the axis, live and in the PNG export`, () => {
      const live = renderChart(s, r, { width: 900, height: 360, document }).svg as SVGSVGElement;
      for (const svg of [...plots(live), ...plots(buildExportSvg(s, r))]) {
        expectBelow(svg, CATS);
        expect(labels(svg, CATS).map(linesOf)).toEqual([["Households", "with children"], ["Single", "adults"], ["Retired"], ["Everyone else"]]);
      }
    });
  }

  it("its first line stands level with a one-line label, which stays where it was", () => {
    for (const series of [undefined, "s"]) {
      const at = (cats: string[]): number[] => {
        const svg = renderChart(spec("bar", series ? { series } : {}), rows(cats, series ? ["A", "B"] : ONE), { width: 900, height: 360, document }).svg as SVGSVGElement;
        return labels(svg, cats).map((t) => textBox(t).y0 - frameBottom(svg));
      };
      const broken = at(CATS);
      const unbroken = at(CATS.map(plain));
      broken.forEach((y, i) => expect(y).toBeCloseTo(unbroken[i]!, 5));
    }
  });

  it("panes keep one baseline when only one of them has a break", () => {
    const r = [
      ...rows(CATS, ["P"]),
      ...rows(CATS.map(plain), ["Q"]),
    ];
    for (const mode of ["shared", "per-pane"]) {
      const s = spec("bar", { facet: "p" }, { small_multiples: { columns: 2, mode } });
      const live = renderFigure(s, r, { width: 1800, gridWidth: 1800, height: 260, document, columns: 2 } as never).panes.map((p) => p.svg as SVGSVGElement);
      for (const [p, q] of [live, plots(buildExportSvg(s, r))]) {
        expect(frameBottom(p!)).toBe(frameBottom(q!));
        expectBelow(p!, CATS);
        expectBelow(q!, CATS.map(plain));
      }
    }
  });

  it("horizontal row labels keep their lines, centred on the row", () => {
    const s = spec("bar", {}, { orientation: "horizontal" });
    const svg = renderChart(s, rows(CATS, ONE), { width: 700, height: 200, document }).svg as SVGSVGElement;
    expect(labels(svg, CATS).map(linesOf)[0]).toEqual(["Households", "with children"]);
    const boxes = labels(svg, CATS).map(textBox);
    boxes.slice(1).forEach((b, i) => expect(b.y0).toBeGreaterThan(boxes[i]!.y1));
  });

  it("the layout is chosen by the widest line, and a label too wide even so is split again, then tilted", () => {
    const cats = ["aaaaaaaaaa\nbbbbbbbbbb", "cc"];
    // 10 characters are estimated at 57.75px, 21 at 121.
    expect(bandLabelMode(cats, 2 * 58)).toBe("single");
    expect(bandLabelMode(cats, 2 * 57)).toBe("rotate");
    const uneven = "one\ntwo three four";
    expect(bandLabelMode([uneven, "cc"], 2 * 60)).toBe("wrap");
    expect(bandLabelLines(uneven, "wrap", 60)).toEqual(["one two", "three four"]);
    expect(bandLabelLines(uneven, "wrap", 90)).toEqual(["one", "two three four"]);
    // Tilted, two 10.5px lines need 2 * 10.5 * √2 = 29.7px of the slot.
    const tilted = (slot: number, left = 99) => bandAxisLines([uneven, "cc"], "rotate", { slot, left, right: 99 })[0];
    expect(tilted(30)).toEqual(["one", "two three four"]);
    expect(tilted(29)).toEqual(["one two three four"]);
    expect(tilted(29, 5)).toEqual(["one", "two three four"]);
  });

  const short = (n: number): string[] => Array.from({ length: n }, (_, i) => `C${i}`);

  it("a tilted axis draws a broken label on its own lines where there is room, and on one where there is not", () => {
    const draw = (n: number): string[] => {
      const cats = [...short(3), "Households\nwith children", ...Array.from({ length: n - 4 }, (_, i) => `Unincorporated${i}`)];
      const svg = renderChart(spec("bar", {}), rows(cats, ONE), { width: 460, height: 360, document }).svg as SVGSVGElement;
      const label = labels(svg, cats)[3]!;
      expect(label.getAttribute("transform")).toContain("rotate(-45)");
      return linesOf(label);
    };
    // 28 characters: 162px by the estimate, too long for one line, but 133px as drawn.
    const cats = [...short(3), "Group 4\nwith a break\nor two", ...short(24).slice(4)];
    const svg = renderChart(spec("bar", {}), rows(cats, ONE), { width: 728, height: 400, document }).svg as SVGSVGElement;
    expect(linesOf(labels(svg, cats)[3]!)).toEqual(["Group 4 with a break or two"]);
    expect(draw(6)).toEqual(["Households", "with children"]);
    expect(draw(20)).toEqual(["Households with children"]);
  });

  /** Where a label turned 45° about its anchor is drawn. */
  const tiltedBox = (t: Element): Box => {
    expect(t.getAttribute("transform")).toContain("rotate(-45)");
    const [px, py] = translateOf(t);
    const b = textBox(t);
    const at = [b.x0, b.x1].flatMap((x) => [b.y0, b.y1].map((y) => [px + ((x - px) + (y - py)) * Math.SQRT1_2, py + ((y - py) - (x - px)) * Math.SQRT1_2]));
    const [xs, ys] = [at.map((p) => p[0]!), at.map((p) => p[1]!)];
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  it("a tilted label that would run past the room below the axis on one line keeps its lines, which fit", () => {
    const wide = "WWWWWWWWWWWW\nWWWWWWWWWWWW";
    const s = spec("bar", {});
    for (const [cats, r] of [[[...short(10), wide, ...short(20).slice(11)], ONE], [[wide, ...short(19)], ONE]] as const) {
      const rs = rows([...cats], [...r]);
      for (const svg of [renderChart(s, rs, { width: 460, height: 360, document }).svg as SVGSVGElement, ...plots(buildExportSvg(s, rs))]) {
        const t = labels(svg, [wide])[0]!;
        expect(linesOf(t)).toHaveLength(2);
        const b = tiltedBox(t);
        expect(b.y0).toBeGreaterThanOrEqual(frameBottom(svg));
        expect(b.y1).toBeLessThanOrEqual(Number(svg.getAttribute("height")));
      }
    }
  });

  it("whatever a broken label's lines, on one line it lies wholly inside the svg, and its room is that of its lines", () => {
    let joined = 0;
    let kept = 0;
    for (const text of ["i", "a", "W"]) {
      for (const len of [4, 8, 10, 14, 18]) {
        for (const at of [0, 1, 10, 22]) {
          for (const facet of [false, true]) {
            const broken = `${text.repeat(len)}\n${text.repeat(len - 1)}`;
            const cats = short(23).map((c, i) => (i === at ? broken : c));
            const s = facet ? spec("bar", { facet: "p" }, { small_multiples: { columns: 2 } }) : spec("bar", {});
            const r = rows(cats, facet ? ["P", "Q"] : ONE);
            const svgs = facet
              ? renderFigure(s, r, { width: 728, gridWidth: 728, height: 300, document, columns: 2 } as never).panes.map((p) => p.svg as SVGSVGElement)
              : [renderChart(s, r, { width: 500, height: 360, document }).svg as SVGSVGElement];
            for (const svg of svgs) {
              const t = labels(svg, [broken])[0]!;
              if (!t.getAttribute("transform")!.includes("rotate")) continue;
              if (linesOf(t).length > 1) { kept++; continue; }
              joined++;
              const b = tiltedBox(t);
              const name = `${broken} at ${at}${facet ? " in a pane" : ""}`;
              expect(b.y0, name).toBeGreaterThanOrEqual(frameBottom(svg));
              expect(b.y1, name).toBeLessThanOrEqual(Number(svg.getAttribute("height")));
              expect(b.x0, name).toBeGreaterThanOrEqual(-1);
              expect(b.x1, name).toBeLessThanOrEqual(Number(svg.getAttribute("width")) + 1);
            }
          }
        }
      }
    }
    expect(joined).toBeGreaterThan(20);
    expect(kept).toBeGreaterThan(20);
  });

  it("each further line adds room; an axis with no break keeps the room it had", () => {
    expect([1, 2, 3].map((n) => bandLabelMarginBottom([Array(n).fill("a").join("\n")], "single"))).toEqual([22, 33, 43]);
    expect([1, 2, 3].map((n) => bandLabelMarginBottom([Array(n).fill("a").join("\n")], "wrap"))).toEqual([36, 36, 47]);
    expect(bandLabelMarginBottom(CATS.map(plain), "single")).toBe(22);
  });
});
