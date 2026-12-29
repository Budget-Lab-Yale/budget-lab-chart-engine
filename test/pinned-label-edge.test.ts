// @vitest-environment jsdom
//
// A net total or waterfall level that would cross the svg's edge at a value axis end its author pinned is not drawn,
// live or in the PNG, and each is warned of once. One that fits is drawn, with a warning where it lies on a category name past the `min` end.
import { describe, expect, it, vi } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart, renderFigure } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { bandLabelMode, bandXNames, nameMeets, tblBandXAxis } from "../src/engine/axes";
import { Plot } from "../src/engine/vendor";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { translateOf } from "./helpers/geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const STACK = rowsOf("c,v,s", ["P,5,A", "P,4,B", "Q,9,A", "Q,7,B", "R,30,A", "R,12,B"]);
const LEVELS = (yAxisPolicy: object, extra: object = {}): ChartSpec =>
  spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, valueLabels: { show: true }, yAxisPolicy, ...extra });
const STEPS = rowsOf("c,v,k", ["Start,8,total", "Up,26,", "Down,-60,", "End,4,total"]);
const texts = (root: Element): string[] => [...root.querySelectorAll('g[aria-label="text"][font-weight="700"] text')].map((t) => t.textContent!);
const past = (w: string[]): string[] => w.filter((x) => x.includes("pinned end"));
const says = (what: string, bound: string): string => `${what} does not fit inside the chart at the pinned end of the value axis (yAxisPolicy.${bound}): it is not drawn`;

const everywhere = (s: ChartSpec, rows: TidyRow[], drawn: string[], warned: string[]): void => {
  for (const width of [728, 430]) {
    const d = renderChart(s, rows, { document, width, height: 400 });
    expect(texts(d.svg), String(width)).toEqual(drawn);
    expect(past(d.labelWarnings ?? []), String(width)).toEqual(warned);
  }
  expect(texts(buildExportSvg(s, rows)), "png").toEqual(drawn);
  expect(past(calloutInkWarnings(s, rows)), "validate").toEqual(warned);
};

describe("labels past a pinned end of the value axis", () => {
  const NET = [says('net total "16" of category "Q"', "max: 10"), says('net total "42" of category "R"', "max: 10")];
  it.each([["vertical", { x: "c" }], ["horizontal", { category: "c" }]])("a %s stack's net totals", (orientation, x) => {
    everywhere(spec("stacked", { orientation, columns: { ...x, value: "v", series: "s" }, yAxisPolicy: { min: 0, max: 10 } }), STACK, ["9"], NET);
  });

  it("totals asked for by name too", () => {
    everywhere(spec("stacked", { barStack: { netDisplay: "text" }, yAxisPolicy: { min: 0, max: 10 } }), STACK, ["9"], NET);
  });

  it("a reversed axis names the bound at the end they pass", () => {
    everywhere(spec("stacked", { yAxisPolicy: { min: 10, max: 0 } }), STACK, ["9"], NET.map((w) => w.replace("max: 10", "min: 10")));
  });

  it("a waterfall's levels, at both ends", () => {
    everywhere(LEVELS({ min: -10, max: 10 }), STEPS, ["8", "4"], [says('level label "34" of category "Up"', "max: 10"), says('level label "-26" of category "Down"', "min: -10")]);
  });

  it("one just past the end that fits the margin stays, and so does everything on an axis nobody pinned", () => {
    everywhere(spec("stacked", { yAxisPolicy: { min: 0, max: 10 } }), rowsOf("c,v,s", ["P,10,A", "Q,10.02,A"]), ["10.00", "10.02"], []);
    everywhere(spec("stacked", { yAxisPolicy: { min: 0, max: 42 } }), STACK, ["9", "16", "42"], []);
    everywhere(spec("stacked"), STACK, ["9", "16", "42"], []);
    everywhere(LEVELS({}), STEPS, ["8", "34", "4", "-26"], []);
  });

  it("a hook's text too tall for the top margin", () => {
    const s = spec("stacked", { yAxisPolicy: { min: 0, max: 10 } });
    const d = renderChart(s, rowsOf("c,v,s", ["P,5,A", "Q,10,A"]), { document, width: 728, height: 400, hooks: { valueLabel: ({ rendered }) => `${rendered}\na\nb\nc\nd` } });
    expect(texts(d.svg)).toHaveLength(1);
    expect(past(d.labelWarnings ?? [])).toEqual([says('net total "10\\na\\nb\\nc\\nd" of category "Q"', "max: 10")]);
  });

  describe("nothing keeps off a label that is left out", () => {
    const hooks = { valueLabel: () => Array(60).fill("a wide line of text for a bar").join("\n") };
    const at = (svg: Element, text: string): [number, number] => {
      const t = [...svg.querySelectorAll("text")].filter((e) => e.textContent!.replace(/\s+/g, "") === text.replace(/\s+/g, ""));
      expect(t.length).toBeGreaterThan(0);
      return translateOf(t[t.length - 1]!);
    };
    const same = (s: ChartSpec, bare: ChartSpec, rows: TidyRow[], text: string, out: number): void => {
      const d = renderChart(s, rows, { document, width: 728, height: 400, hooks });
      expect(past(d.labelWarnings ?? [])).toHaveLength(out);
      expect(at(d.svg, text)).toEqual(at(renderChart(bare, rows, { document, width: 728, height: 400 }).svg, text));
      expect(at(buildExportSvg(s, rows, { hooks }), text)).toEqual(at(buildExportSvg(bare, rows), text));
    };
    const pinned = { min: 0, max: 10 };

    it("a callout", () => {
      const s = LEVELS(pinned, { annotations: { points: [{ x: "Q", y: 8, label: "Here" }] } });
      same(s, { ...s, valueLabels: { show: false } } as ChartSpec, rowsOf("c,v,k", ["P,3,total", "Q,5,total"]), "Here", 2);
    });

    it("a reference line's label", () => {
      const s = spec("stacked", { yAxisPolicy: pinned, annotations: { yAxis: [{ y: 8, label: "Target for the year" }] } });
      same(s, { ...s, barStack: { netDisplay: "none" } } as ChartSpec, rowsOf("c,v,s", ["P,3,A", "Q,4,A", "R,9.5,A"]), "Target for the year", 3);
    });
  });

  it("labels left out with their own warning get no second one", () => {
    const nine = rowsOf("c,v,s", Array.from({ length: 20 }, (_, i) => `${2005 + i},${i === 3 ? 9900000 : 2200000},A`));
    const s = spec("stacked", { value_prefix: "$", thousands_separator: true, yAxisPolicy: { min: 0, max: 3000000 } });
    const w = renderChart(s, nine, { document, width: 430, height: 400 }).labelWarnings ?? [];
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/leaves all of them out/);
  });

  const PANES = rowsOf("c,v,k,p", ["Start,5,total,One", "End,8,total,One", "Start,5,total,Two", "End,35,total,Two"]);
  it.each(["shared", "per-pane"])("%s panes name the pane", (mode) => {
    const s = LEVELS({ min: 0, max: 10 }, { columns: { x: "c", value: "v", kind: "k", facet: "p" }, small_multiples: { mode } });
    const warned = [says('level label "35" of category "End" in pane "Two"', "max: 10")];
    const f = renderFigure(s, PANES, { document, height: 320, width: 356, gridWidth: 728, gridGap: 16 });
    expect(f.panes.map((p) => texts(p.svg!))).toEqual([["5", "8"], ["5"]]);
    expect(past(f.labelWarnings ?? [])).toEqual(warned);
    expect(past(calloutInkWarnings(s, PANES))).toEqual(warned);
    expect(texts(buildExportSvg(s, PANES))).toEqual(["5", "8", "5"]);
  });

  describe("one past the pinned min that stands on a category name is drawn, with a warning", () => {
    const on = (what: string, min: number): string => `${what} lies on the category names, past the pinned end of the value axis (yAxisPolicy.min: ${min})`;
    const warned = (s: ChartSpec, rows: TidyRow[]): string[] => {
      const w = calloutInkWarnings(s, rows);
      expect(renderChart(s, rows, { document, width: 728, height: s.orientation === "horizontal" ? 200 : 400 }).labelWarnings).toEqual(w);
      return w;
    };
    const FALL = (low: number, name = "Fall\nof the year"): TidyRow[] => rowsOf("c,v,k", ["Start,5,total", `${name},${low - 5},`, "End,6,total"]);

    it("a level under its bar, where the names have two lines", () => {
      const s = LEVELS({ min: -10, max: 10 });
      expect(warned(s, FALL(-10.05))).toEqual([on('level label "-10.05" of category "Fall\\nof the year"', -10)]);
      expect(texts(buildExportSvg(s, FALL(-10.05)))).toContain("-10.05");
      // On the end itself it has only the warning it had before.
      expect(warned(s, FALL(-10))).toEqual([expect.stringMatching(/^the value axis ends too close/)]);
    });

    it("in a pane, naming it", () => {
      const s = LEVELS({ min: -10, max: 10 }, { columns: { x: "c", value: "v", kind: "k", facet: "p" }, small_multiples: {} });
      const rows = ["One", "Two"].flatMap((p, i) => FALL(i ? -10.05 : -3).map((r) => ({ ...r, p }))) as TidyRow[];
      expect(calloutInkWarnings(s, rows)).toEqual([on('level label "-10.05" of category "Fall\\nof the year" in pane "Two"', -10)]);
    });

    it("a total over a stack below the axis, once it reaches the names", () => {
      const at = (total: number): string[] => warned(spec("stacked", { yAxisPolicy: { min: 10, max: 50 } }), rowsOf("c,v,s", [`P,${total},A`, "Q,30,A"]));
      expect(at(9.5)).toEqual([]);
      expect(at(7)).toEqual([on('net total "7" of category "P"', 10)]);
    });

    it("a total beside a horizontal stack, once it reaches its row's name", () => {
      const s = spec("stacked", { orientation: "horizontal", columns: { category: "c", value: "v", series: "s" }, yAxisPolicy: { min: 10, max: 50 } });
      const at = (name: string, total: number): string[] => warned(s, rowsOf("c,v,s", [`${name},${total},A`, "A long name for a row,30,A"]));
      expect(at("Short", 6)).toEqual([]);
      expect(at("A long name for this row", 6)).toEqual([on('net total "6" of category "A long name for this row"', 10)]);
    });

    it("the names stand where they are drawn, on one line, wrapped, broken, thinned and tilted", () => {
      const size = 10.5;
      const sets: Array<[string[], number, number]> = [
        [["Start", "Fall"], 728, 0], [["Start of the year", "Fall of the year"], 200, 0], [["A\nB", "C"], 728, 0],
        [Array.from({ length: 40 }, (_, i) => String(1980 + i)), 430, 0],
        [["Unquestionably", "Incontrovertibly", "Straightforwardly", "Uncharacteristic", "Disproportionate"], 300, -45],
      ];
      for (const [cats, width, turn] of sets) {
        const band = width / cats.length;
        const mode = bandLabelMode(cats, width);
        const room = { slot: band, left: 40, right: 16 };
        const svg = Plot.plot({ document, width: width + 56, height: 200, marginLeft: 40, marginRight: 16, marginTop: 0, marginBottom: 100, x: { domain: cats, type: "band", padding: 0, round: false, axis: null }, marks: tblBandXAxis(cats, "x", mode, true, room) as never }) as unknown as Element;
        const drawn = [...svg.querySelectorAll("text")].filter((t) => t.getAttribute("fill-opacity") !== "0");
        const names = bandXNames(cats, mode, room, band);
        expect(names).toHaveLength(drawn.length);
        drawn.forEach((t, i) => {
          const [, y] = translateOf(t);
          const spans = [...t.querySelectorAll("tspan")];
          const em = parseFloat(spans[0]?.getAttribute("y") ?? t.getAttribute("y") ?? "0") * size;
          const { box, turn: at } = names[i]!;
          expect(/rotate\(-45\)/.test(t.getAttribute("transform")!), cats[0]).toBe(turn !== 0);
          expect(at != null).toBe(turn !== 0);
          if (at) expect(100 + at.y).toBeCloseTo(y - 0.5, 0);
          expect(100 + box.y0 + 0.71 * size, cats[0]).toBeCloseTo(y + em - 0.5, 0);
          expect(box.y1 - box.y0).toBeCloseTo((Math.max(1, spans.length) - 1 + 0.92) * size, 5);
        });
      }
      // A turned name leaves its corners free.
      const name = { cat: "x", box: { x0: -40, x1: 40, y0: -4, y1: 4 }, turn: { x: 0, y: 0 } };
      const spot = (x: number, y: number): boolean => nameMeets(name, { x0: x - 3, x1: x + 3, y0: y - 3, y1: y + 3 }, 1);
      expect([spot(20, -20), spot(-20, 20), spot(20, 20), spot(-20, -20), spot(0, 0)]).toEqual([true, true, false, false, true]);
    });
  });

  it("the console is told once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const el = document.body.appendChild(document.createElement("div"));
    mountChart(el, { spec: spec("stacked", { yAxisPolicy: { min: 0, max: 10 } }), rows: STACK });
    expect(past(warn.mock.calls.map((c) => String(c[0])))).toEqual(NET);
    warn.mockRestore();
  });
});
