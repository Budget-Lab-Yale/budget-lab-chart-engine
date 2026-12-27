// @vitest-environment jsdom
// The white casing under a state map callout's leader and end dot (src/engine/marks/statemap.ts), so
// that the leader reads over a dark state: 1.5px of white each side, as the callout's text has.
import { describe, it, expect, afterEach } from "vitest";
import { drawStatemap, statemapModel, STATEMAP_CASING_CLASS } from "../src/engine/marks/statemap";
import { attachStatemapHover, STATEMAP_DIMMED } from "../src/engine/statemap-hover";
import { scaleLegendHtml } from "../src/engine/scale-legend";
import { buildExportSvg } from "../src/embed/export-png";
import { US_STATES } from "../src/engine/us-states";
import type { ChartSpec, MapLabel } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => document.body.replaceChildren());

const ROWS = US_STATES.map((s, i) => ({ state: s.name, value: String(i) })) as unknown as TidyRow[];
const LAYOUTS = ["tiles", "outline"] as const;
const spec = (layout: string, labels?: MapLabel[]): ChartSpec =>
  ({ chartType: "statemap", title: "t", data: "d.csv", map: { layout, ...(labels ? { labels } : {}) } }) as unknown as ChartSpec;
const label = (state: string, more = {}): MapLabel => ({ state, text: "{state}, {value}", ...more }) as MapLabel;
const both = (s: ChartSpec): Element[] => [
  drawStatemap(s, ROWS, { width: 720, medium: "html" }).svg,
  buildExportSvg(s, ROWS).querySelector("svg.tbl-statemap")!,
];
const ends = (l: Element): (string | null)[] => ["x1", "y1", "x2", "y2"].map((a) => l.getAttribute(a));
const num = (e: Element, a: string): number => Number(e.getAttribute(a));

describe("state map callout casing", () => {
  it("is white, 1.5px wider than the leader and the dot on every side, on both layouts, live and exported", () => {
    for (const layout of LAYOUTS) for (const svg of both(spec(layout, [label("IL"), label("CA")]))) {
      const casings = [...svg.querySelectorAll(`g.${STATEMAP_CASING_CLASS}`)];
      const callouts = [...svg.querySelectorAll("g.statemap-callout")];
      expect(casings).toHaveLength(2);
      casings.forEach((g, i) => {
        const [under, over] = [g, callouts[i]!].map((e) => e.querySelector("line")!);
        expect(ends(under!)).toEqual(ends(over!));
        expect(under!.getAttribute("stroke")).toBe("#FFFFFF");
        expect(num(under!, "stroke-width") - num(over!, "stroke-width")).toBe(3);
        const [disc, dot] = [g, callouts[i]!].map((e) => e.querySelector("circle")!);
        expect([num(disc!, "cx"), num(disc!, "cy")]).toEqual([num(dot!, "cx"), num(dot!, "cy")]);
        expect(disc!.getAttribute("fill")).toBe("#FFFFFF");
        // The dot's own white ring covers the outer half of its stroke's width.
        expect(num(disc!, "r") - (num(dot!, "r") - num(dot!, "stroke-width") / 2)).toBe(1.5);
      });
    }
  });

  it("every casing is after the map and before every callout, so none cuts another callout's leader or text", () => {
    for (const layout of LAYOUTS) for (const svg of both(spec(layout, [label("IL"), label("CA"), label("MD")]))) {
      const kinds = [...svg.children].map((k) => k.getAttribute("class"));
      expect(kinds.slice(-6)).toEqual([...Array(3).fill(STATEMAP_CASING_CLASS), ...Array(3).fill("statemap-callout")]);
      expect(kinds.slice(0, -6)).not.toContain(STATEMAP_CASING_CLASS);
    }
  });

  it("a leader with no dot has a casing with none, ending where the leader ends", () => {
    for (const svg of both(spec("outline", [label("DC")]))) {
      const g = svg.querySelector(`g.${STATEMAP_CASING_CLASS}`)!;
      expect(g.querySelector("circle")).toBeNull();
      expect(ends(g.querySelector("line")!)).toEqual(ends(svg.querySelector("g.statemap-callout line")!));
      // No cap, which would run on over DC's circle or an Atlantic label.
      expect(g.querySelector("line")!.hasAttribute("stroke-linecap")).toBe(false);
    }
  });

  it("no leader, no casing: a map with no callouts, and a text over its own state", () => {
    for (const layout of LAYOUTS) for (const svg of both(spec(layout))) expect(svg.querySelector(`.${STATEMAP_CASING_CLASS}`)).toBeNull();
    for (const svg of both(spec("tiles", [label("IL", { dy: -45 })]))) {
      expect(svg.querySelector("g.statemap-callout")).not.toBeNull();
      expect(svg.querySelector(`.${STATEMAP_CASING_CLASS}`)).toBeNull();
    }
  });

  it("never dims, is no pointer target, and is under a hovered state's ring", () => {
    for (const layout of LAYOUTS) {
      const s = spec(layout, [label("IL")]);
      const { svg, model } = drawStatemap(s, ROWS, { width: 720, medium: "html" });
      const legend = scaleLegendHtml(model.scale, model.legendFormat, { doc: document, decimals: 0, maxWidth: 720 });
      document.body.append(legend, svg);
      const detach = attachStatemapHover(svg, { states: statemapModel(s, ROWS).states, showTooltip: false, scale: model.scale, legend });
      const casing = svg.querySelector(`g.${STATEMAP_CASING_CLASS}`)!;
      for (const seg of legend.querySelectorAll("[data-scale-swatch]")) {
        seg.dispatchEvent(new PointerEvent("pointerenter"));
        expect(svg.querySelectorAll(`.${STATEMAP_DIMMED}`).length).toBeGreaterThan(10);
        expect(casing.classList.contains(STATEMAP_DIMMED)).toBe(false);
        seg.dispatchEvent(new PointerEvent("pointerleave"));
      }
      expect([casing, ...casing.children].map((e) => e.getAttribute("pointer-events"))).toEqual(["none", "none", "none"]);
      svg.querySelector('g[data-state="IL"]')!.dispatchEvent(new PointerEvent("pointerenter"));
      expect(svg.lastElementChild!.getAttribute("class")).toBe("statemap-ring");
      detach();
    }
  });
});
