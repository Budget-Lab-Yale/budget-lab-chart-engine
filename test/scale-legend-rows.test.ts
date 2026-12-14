// @vitest-environment jsdom
//
// A state map whose colour-scale legend staggers its labels onto two rows (scale-legend.ts
// legendModel): the live legend and the PNG export (buildExportSvg, which re-renders from the spec)
// lay the rows out alike, the export makes room for the second row above the map, and the legend's
// linked hover still works. The Chromium layout of the same is in scale-legend-rows.browser.test.ts.
import { describe, it, expect, afterEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { statemapModel } from "../src/engine/marks/statemap";
import { scaleLegendLabels } from "../src/engine/scale-legend";
import { US_STATES } from "../src/engine/us-states";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

// Dollar totals in the hundreds of billions (the gallery's tax-words case): their boundary labels
// collide on one row at any width.
const ROWS = (scale: number): TidyRow[] =>
  US_STATES.map((s, i) => ({ state: s.name, tax: String((5 + ((i * 7919) % 51) * 7) * scale) })) as unknown as TidyRow[];
const BIG = ROWS(1_000_000_000);
const SMALL = ROWS(1);
const SPEC = {
  chartType: "statemap",
  title: "Individual income tax, by state",
  data: "tax.csv",
  value_prefix: "$",
  thousands_separator: true,
  color_scale: { hue: "violet", classes: 5 },
  map: { columns: { state: "state", value: "tax" } },
} as unknown as ChartSpec;

const WIDTH = 600;
function mount(rows: TidyRow[]): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { spec: SPEC, rows, width: WIDTH });
  return host;
}
/** The export at a frame whose inner width is the live card's (frame less 2 x 40px margin). */
const exportAt = (rows: TidyRow[]) => buildExportSvg(SPEC, rows, { frame: { width: WIDTH + 80, height: 600 } });

describe("two-row legend labels on a state map", () => {
  it("live and export label every boundary on the same two rows at the same places", () => {
    const host = mount(BIG);
    const live = [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-label]")];
    const model = statemapModel(SPEC, BIG);
    const all = scaleLegendLabels(model.scale, model.legendFormat, { maxWidth: 1e6 });
    expect(all).toHaveLength(6);
    expect(live.map((n) => n.textContent)).toEqual(all);
    // Live rows: 18px and 34px from the legend's top.
    expect(live.map((n) => n.style.top)).toEqual(["18px", "34px", "18px", "34px", "18px", "34px"]);
    expect(host.querySelector<HTMLElement>(".tbl-scale-legend-bar")!.style.height).toBe("48px");

    const g = exportAt(BIG).querySelector("g.tbl-scale-legend")!;
    const texts = [...g.querySelectorAll("text")];
    expect(texts.map((t) => t.textContent)).toEqual(all);
    // Export rows: baselines 28 and 44, each 10px below the live row's top (the one-row offset).
    expect(texts.map((t) => Number(t.getAttribute("y")))).toEqual([28, 44, 28, 44, 28, 44]);
    expect(g.getAttribute("data-height")).toBe("48");
    // Same horizontal places: live left (or right, for an end-anchored label) as the export's x.
    const liveX = live.map((n) => (n.style.right ? Number(g.getAttribute("data-width")) - parseFloat(n.style.right) : parseFloat(n.style.left)));
    expect(liveX).toEqual(texts.map((t) => Number(t.getAttribute("x"))));
    // Same segments.
    const liveSegs = [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-swatch]")].map((s) => parseFloat(s.style.left));
    expect(liveSegs).toEqual([...g.querySelectorAll("rect[data-scale-swatch]")].map((r) => Number(r.getAttribute("x"))));
  });

  it("the export moves the map down by the second row's 16px, and only then", () => {
    const top = (rows: TidyRow[]): number => {
      const svg = exportAt(rows);
      const legend = svg.querySelector("g.tbl-scale-legend")!;
      const legendTop = Number(/translate\([\d.]+,([\d.]+)\)/.exec(legend.getAttribute("transform")!)![1]);
      return Number(svg.querySelector("svg.tbl-statemap")!.getAttribute("y")) - legendTop;
    };
    expect(exportAt(SMALL).querySelector("g.tbl-scale-legend")!.getAttribute("data-height")).toBe("32");
    expect(top(BIG) - top(SMALL)).toBe(16);
  });

  it("pointing at a segment still lights its class's states", () => {
    const host = mount(BIG);
    const model = statemapModel(SPEC, BIG);
    for (const k of [0, 3]) {
      const seg = host.querySelector(`.figure-legend-slot [data-scale-swatch][data-class="${k}"]`)!;
      seg.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
      const lit = [...host.querySelectorAll("g.statemap-state.statemap-class-hit")].map((s) => s.getAttribute("data-state")).sort();
      const want = model.states.filter((s) => s.value != null && model.scale.classOf(s.value) === k).map((s) => s.abbr).sort();
      expect(want.length).toBeGreaterThan(0);
      expect(lit).toEqual(want);
      seg.dispatchEvent(new PointerEvent("pointerleave", { clientX: 10, clientY: 10, bubbles: true }));
    }
  });
});
