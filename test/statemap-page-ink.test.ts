// @vitest-environment jsdom
// The outline map's in-state abbreviations take the ink of what is under them (Hawaii's centroid is
// open sea, so its label takes the page's ink), and a map with no values has a legend of only
// "No data".
import { describe, it, expect, afterEach } from "vitest";
import { renderStatemap, statemapModel, SM_OUTLINE, OUTLINE_OFFSHORE } from "../src/engine/marks/statemap";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { US_STATES } from "../src/engine/us-states";
import { TBL } from "../src/engine/theme";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => document.body.replaceChildren());

const spec = (o: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType: "statemap", title: "t", data: "d.csv", map: { layout: "outline" }, ...o }) as unknown as ChartSpec;
/** Every state valued, `top` highest (the darkest class). */
const rows = (top: string): TidyRow[] =>
  US_STATES.map((s, i) => ({ state: s.name, value: String(s.abbr === top ? 1000 : i) })) as unknown as TidyRow[];
const abbr = (svg: Element, a: string): Element =>
  [...svg.querySelectorAll(`text[data-state="${a}"]`)].find((t) => t.textContent === a)!;

describe("outline abbreviations", () => {
  it("Hawaii's is the heading ink in the darkest class, live and exported, at every size that draws it", () => {
    const r = rows("HI");
    expect(statemapModel(spec(), r).states.find((s) => s.abbr === "HI")!.ink.toUpperCase()).toBe("#FFFFFF");
    for (const width of [975, 720, 600, Math.ceil(975 * SM_OUTLINE.minLabelScale)]) {
      const svg = renderStatemap(spec(), r, { width, medium: "html", document });
      expect(abbr(svg, "HI").getAttribute("fill"), String(width)).toBe(TBL.color.heading);
    }
    expect(abbr(buildExportSvg(spec(), r), "HI").getAttribute("fill")).toBe(TBL.color.heading);
  });

  it("Hawaii's is the heading ink in a tier 300 class, whose own ink is white", () => {
    const seven = spec({ color_scale: { hue: "blue", classes: 7 } });
    const r = US_STATES.map((s, i) => ({ state: s.name, value: String(s.abbr === "HI" ? 17.5 : i) })) as unknown as TidyRow[];
    const hi = statemapModel(seven, r).states.find((s) => s.abbr === "HI")!;
    expect([hi.fill, hi.ink]).toEqual(["#3689CB", "#FFFFFF"]);
    expect(abbr(renderStatemap(seven, r, { width: 975, medium: "html", document }), "HI").getAttribute("fill")).toBe(TBL.color.heading);
    expect(abbr(buildExportSvg(seven, r), "HI").getAttribute("fill")).toBe(TBL.color.heading);
  });

  it("Hawaii's keeps a dark ink that already reads on the page: the heading ink in a light class, the no-data grey", () => {
    const light = US_STATES.map((s, i) => ({ state: s.name, value: String(s.abbr === "HI" ? -1 : i) })) as unknown as TidyRow[];
    const none = US_STATES.map((s, i) => ({ state: s.name, value: s.abbr === "HI" ? "" : String(i) })) as unknown as TidyRow[];
    for (const r of [light, none]) {
      const ink = statemapModel(spec(), r).states.find((s) => s.abbr === "HI")!.ink;
      expect(ink.toUpperCase()).not.toBe("#FFFFFF");
      expect(abbr(renderStatemap(spec(), r, { width: 975, medium: "html", document }), "HI").getAttribute("fill")).toBe(ink);
    }
  });

  it("every other in-state abbreviation keeps its fill's ink, at every size", () => {
    const r = rows("TX");
    const model = statemapModel(spec(), r);
    const offshore = new Set(OUTLINE_OFFSHORE.flatMap((c) => c.states));
    for (const width of [975, 600, 440]) {
      const svg = renderStatemap(spec(), r, { width, medium: "html", document });
      for (const s of model.states) {
        if (s.abbr === "HI" || offshore.has(s.abbr)) continue;
        expect(abbr(svg, s.abbr).getAttribute("fill"), `${s.abbr} ${width}`).toBe(s.ink);
      }
    }
  });
});

describe("a map with no values", () => {
  const EMPTY = US_STATES.map((s) => ({ state: s.name, value: "" })) as unknown as TidyRow[];
  const liveLegend = (s: ChartSpec): HTMLElement => {
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: s, rows: EMPTY, width: 720 });
    return host.querySelector<HTMLElement>(".tbl-scale-legend")!;
  };

  for (const [name, o] of [["sequential", {}], ["diverging", { color_scale: { type: "diverging" } }], ["equal", { color_scale: { breaks: "equal" } }]] as const) {
    it(`${name}: the legend is the No data swatch alone, live and exported`, () => {
      const live = liveLegend(spec(o));
      expect(live.querySelectorAll("[data-scale-swatch]")).toHaveLength(0);
      expect([...live.querySelectorAll("[data-scale-label]")].map((e) => e.textContent)).toEqual(["No data"]);
      expect(live.querySelector("[data-scale-nodata]")!.getAttribute("aria-label")).toBe("No data: 51 states");
      const png = buildExportSvg(spec(o), EMPTY).querySelector("g.tbl-scale-legend")!;
      expect(png.querySelectorAll("[data-scale-swatch]")).toHaveLength(0);
      expect([...png.querySelectorAll("text")].map((e) => e.textContent)).toEqual(["No data"]);
      expect(png.querySelector("[data-scale-nodata]")!.getAttribute("transform")).toMatch(/^translate\(0,/);
    });
  }

  it("a list of breaks keeps its classes: they are the author's, not read from the data", () => {
    const live = liveLegend(spec({ color_scale: { breaks: [10, 20] } }));
    expect(live.querySelectorAll("[data-scale-swatch]")).toHaveLength(3);
  });
});
