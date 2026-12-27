// @vitest-environment jsdom
// `dx` and `dy` on a state map's callouts (src/engine/marks/statemap-offsets.ts). The rule is print's
// too: fixtures/statemap-offsets-print.txt is what print's own code (latex-templates,
// lua/tblchart_statemap_tuck.lua at d481e3b, run under texlua with the web's 502px cap on the tile
// map) gives for the same inputs.
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  drawStatemap, layoutCallouts, renderStatemap, statemapModel, statemapWarnings,
  type CalloutBox, type CalloutLayout, type PlacedCallout, type StatemapLabel, type StatemapLayout,
} from "../src/engine/marks/statemap";
import { attachStatemapHover, STATEMAP_DIMMED } from "../src/engine/statemap-hover";
import { scaleLegendHtml } from "../src/engine/scale-legend";
import { buildExportSvg } from "../src/embed/export-png";
import { STATE_TILES } from "../src/engine/assets/us-states-tiles";
import { US_STATES } from "../src/engine/us-states";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec, MapLabel } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => document.body.replaceChildren());

const NAME: Record<string, string> = Object.fromEntries(US_STATES.map((s) => [s.abbr, s.name]));
const TEXT: Record<string, (a: string, i: number) => string> = {
  short: (a) => NAME[a]!,
  value: (a, i) => `${i === 0 ? "Highest: " : ""}${NAME[a]}, 12.3%`,
  long: (a) => `The state of ${NAME[a]} has seen its returns grow faster than the country as a whole, year after year`,
};
/** `IL:10:8,SC`: Illinois with dx 10 and dy 8, South Carolina with neither. */
const lay = (layout: StatemapLayout, width: number, kind: string, set: string): CalloutLayout =>
  layoutCallouts(set.split(",").map((c, i) => {
    const [abbr, dx, dy] = c.split(":");
    return { state: { abbr }, text: TEXT[kind]!(abbr!, i), ...(dx != null ? { dx: Number(dx), dy: Number(dy) } : {}) };
  }) as unknown as StatemapLabel[], layout, width);
const of = (l: CalloutLayout, abbr: string): PlacedCallout => l.callouts.find((c) => c.label.state.abbr === abbr)!;
const px = (b: CalloutBox): number[] => [b.x0, b.y0, b.x1, b.y1];
const near = (got: readonly number[], want: readonly number[], at = ""): void => {
  expect(got, at).toHaveLength(want.length);
  got.forEach((v, i) => expect(Math.abs(v - want[i]!), `${at} [${i}] ${v} for ${want[i]}`).toBeLessThan(0.001));
};
const tile = (a: string, l: CalloutLayout): CalloutBox => {
  const t = STATE_TILES[a]!;
  const [x, y] = [l.frame.left + t.col * 42 * l.frame.k, l.frame.top + t.row * 42 * l.frame.k];
  return { x0: x, y0: y, x1: x + 40 * l.frame.k, y1: y + 40 * l.frame.k };
};

const ROWS = US_STATES.map((s, i) => ({ state: s.name, value: String(i) })) as unknown as TidyRow[];
const spec = (labels: MapLabel[], layout: StatemapLayout = "tiles"): ChartSpec =>
  ({ chartType: "statemap", title: "t", data: "d.csv", map: { layout, labels } }) as unknown as ChartSpec;
const IL = { state: "IL", text: "{state}, {value}" };

describe("state map callout offsets: the same as print", () => {
  const lines = readFileSync("test/fixtures/statemap-offsets-print.txt", "utf8").split(/\r?\n/).filter(Boolean);
  // Print's lines for one input: its callouts, and what is bare, held, covered or on a plate.
  const wanted = (rest: string[]): string[] => rest.filter((r) => !r.startsWith("HI ") || r.split(" ").length > 3);
  it("the fixture has states alone and in sets, on both layouts, and reaches every branch of the rule", () => {
    expect(lines.length).toBeGreaterThan(200);
    const seen = new Set(lines.flatMap((line) => {
      const [, placed, , , , , ...rest] = line.split("|");
      return wanted(rest).map((w) => w.split(" ")[0]!).map((w) => (["bare", "held", "covers", "plate"].includes(w) ? w : placed!));
    }));
    expect([...seen].sort()).toEqual(["bare", "clear", "covers", "held", "margins", "plate", "relaxed"]);
  });
  // In parts, every line in one of them, so that no test runs near its timeout on a loaded machine.
  const PARTS = 8;
  it.each(Array.from({ length: PARTS }, (_, i) => i + 1))(`every line of it: texts, leaders, frames, plates and what is held or covered (part %i of ${PARTS})`, (part) => {
    const mine = lines.filter((_, i) => i % PARTS === part - 1);
    expect(mine.length).toBeGreaterThan(200 / PARTS);
    for (const line of mine) {
      const [job, placed, k, left, top, height, ...rest] = line.split("|");
      const [layout, width, kind, set] = job!.split(" ") as [StatemapLayout, string, string, string];
      const l = lay(layout, Number(width), kind, set);
      expect(l.placed, job).toBe(placed);
      near([l.frame.k, l.frame.left, l.frame.top, l.height], [k, left, top, height].map(Number), job);
      const want = wanted(rest);
      const got = [
        ...l.callouts.map((c) => [c.label.state.abbr, c.side, c.dot, c.lines.length, ...px(c.box), ...c.from, ...c.to]),
        ...l.callouts.filter((c) => c.bare).map((c) => ["bare", c.label.state.abbr]),
        ...(l.offsets?.held ?? []).map((h) => ["held", h.label.state.abbr, h.by]),
        ...(l.offsets?.covers ?? []).map(([a, b]) => ["covers", a.state.abbr, b.state.abbr]),
        ...(l.offsets?.plates ?? []).map((p) => ["plate", p.label.state.abbr, ...px(p.box), ...p.names]),
      ];
      expect(got.length, job).toBe(want.length);
      want.forEach((w, i) => {
        const parts = w.split(" ");
        expect(got[i]!.length, `${job}: ${w}`).toBe(parts.length);
        parts.forEach((v, j) => {
          const g = got[i]![j]!;
          if (typeof g === "number") expect(Math.abs(g - Number(v)), `${job}: ${w} [${j}] ${g}`).toBeLessThan(0.001);
          else expect(String(g), `${job}: ${w}`).toBe(v);
        });
      });
    }
  }, 60_000);
});

describe("state map callout offsets", () => {
  it("dx moves the text right and dy moves it up, 1px for 1px; the leader follows and keeps its end", () => {
    for (const layout of ["tiles", "outline"] as const) {
      const a = lay(layout, 720, "value", "IL,SC");
      const b = lay(layout, 720, "value", "IL:10:8,SC");
      const [p, q] = [of(a, "IL"), of(b, "IL")];
      near(px(q.box), [p.box.x0 + 10, p.box.y0 - 8, p.box.x1 + 10, p.box.y1 - 8]);
      expect(q.textX - p.textX).toBeCloseTo(10, 9);
      expect(q.to).toEqual(p.to);
      expect(q.from[1]).toBeCloseTo(p.from[1] - 8, 9);
      // The other callout and the map stay.
      expect(of(b, "SC")).toEqual(of(a, "SC"));
      expect(b.frame).toEqual(a.frame);
    }
  });

  it("an offset of 0 changes nothing, the layout's own fields included", () => {
    expect(lay("tiles", 720, "value", "IL:0:0,SC").offsets).toBeUndefined();
    const [a, b] = ["IL:0:0,SC", "IL,SC"].map((s) => lay("outline", 480, "long", s));
    expect(a!.callouts.map((c) => [c.box, c.from, c.to])).toEqual(b!.callouts.map((c) => [c.box, c.from, c.to]));
    expect([a!.frame, a!.height]).toEqual([b!.frame, b!.height]);
  });

  it("the frame grows by what a moved text overhangs; past a side the map narrows; past what it can, the text is held", () => {
    const base = lay("tiles", 720, "value", "IL,SC");
    const up = lay("tiles", 720, "value", "IL:0:190,SC");
    expect(up.frame.top).toBeGreaterThan(10);
    expect(of(up, "IL").box.y0).toBeCloseTo(0, 9);
    expect(up.height).toBe(Math.ceil(up.map.y1));
    expect(base.frame.top).toBe(0);
    // Maine's text past the right edge; California's past the left, with room enough beside the tiles.
    const side = lay("outline", 720, "value", "ME:120:0,SC");
    expect(side.frame.k).toBeLessThan(lay("outline", 720, "value", "ME,SC").frame.k);
    expect(side.frame.k).toBeGreaterThanOrEqual(0.45);
    expect(of(side, "ME").box.x1).toBeCloseTo(720, 3);
    expect(side.offsets!.held).toEqual([]);
    const slid = lay("tiles", 720, "value", "CA:-20:0,SC");
    expect(slid.frame.k).toBe(1);
    expect(slid.frame.left).toBeGreaterThan(base.frame.left);
    expect(of(slid, "CA").box.x0).toBeCloseTo(0, 3);
    const held = lay("tiles", 720, "value", "ME:-2000:0,SC");
    expect(of(held, "ME").box.x0).toBe(0);
    expect(held.offsets!.held[0]!.by).toBeGreaterThan(1000);
  });

  it("a text over its own state has no leader and no dot", () => {
    const svg = renderStatemap(spec([{ ...IL, dy: -45 }]), ROWS, { width: 720, medium: "svg" });
    const g = svg.querySelector("g.statemap-callout")!;
    expect(g.querySelectorAll("line, circle")).toHaveLength(0);
    expect(g.querySelector("text")!.textContent).toBe("Illinois, 13.00");
    expect(renderStatemap(spec([IL]), ROWS, { width: 720, medium: "svg" }).querySelectorAll("g.statemap-callout > :is(line, circle)")).toHaveLength(2);
  });

  it("a text moved over the map is on a white plate 3px round it, over the map and under every callout, live and exported", () => {
    const s = spec([{ state: "SC", text: "{state}" }, { ...IL, dx: 60, dy: -40 }]);
    for (const layout of ["tiles", "outline"] as const) {
      const sp = { ...s, map: { ...s.map, layout } } as ChartSpec;
      const live = drawStatemap(sp, ROWS, { width: 720, medium: "html" });
      const out = buildExportSvg(sp, ROWS).querySelector("svg.tbl-statemap")!;
      for (const svg of [live.svg, out]) {
        const plates = [...svg.querySelectorAll("rect.statemap-callout-plate")];
        expect(plates).toHaveLength(1);
        expect(plates[0]!.getAttribute("fill")).toBe("#FFFFFF");
        expect(plates[0]!.getAttribute("pointer-events")).toBe("none");
        const kids = [...svg.children];
        // The plate, then both callouts' casings, then the callouts, and nothing after them.
        const at = kids.indexOf(plates[0]!);
        expect(kids.slice(at + 1).map((k) => k.getAttribute("class"))).toEqual([
          "statemap-callout-casing", "statemap-callout-casing", "statemap-callout", "statemap-callout",
        ]);
      }
      const b = of(live.layout, "IL").box;
      near(px(live.layout.offsets!.plates[0]!.box), [b.x0 - 3, b.y0 - 3, b.x1 + 3, b.y1 + 3]);
    }
    expect(renderStatemap(spec([{ ...IL, dx: 1, dy: 1 }]), ROWS, { width: 720, medium: "svg" }).querySelector(".statemap-callout-plate")).toBeNull();
  });

  it("the plate stays inside the frame and names every abbreviation it meets", () => {
    const l = lay("tiles", 326, "value", "ME:-2000:0,SC");
    const p = l.offsets!.plates.find((q) => q.label.state.abbr === "ME");
    if (p) expect(p.box.x0).toBe(0);
    const on = lay("tiles", 720, "value", "IL:60:-40");
    const [plate] = on.offsets!.plates;
    const under = Object.keys(STATE_TILES).filter((a) => {
      const t = tile(a, on);
      const [cx, cy] = [(t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2];
      return cx > plate!.box.x0 && cx < plate!.box.x1 && cy > plate!.box.y0 && cy < plate!.box.y1;
    });
    expect(under.length).toBeGreaterThan(0);
    for (const a of under) expect(plate!.names).toContain(a);
  });

  it("the legend's hover does not dim the plate, and pointing at a state under it still rings the state", () => {
    const s = spec([{ ...IL, dx: 60, dy: -40 }]);
    const { svg, model, layout } = drawStatemap(s, ROWS, { width: 720, medium: "html" });
    const legend = scaleLegendHtml(model.scale, model.legendFormat, { doc: document, decimals: 0, maxWidth: 720 });
    document.body.append(legend, svg);
    const detach = attachStatemapHover(svg, { states: statemapModel(s, ROWS).states, showTooltip: false, scale: model.scale, legend });
    legend.querySelector("[data-scale-swatch]")!.dispatchEvent(new PointerEvent("pointerenter"));
    expect(svg.querySelectorAll(`.${STATEMAP_DIMMED}`).length).toBeGreaterThan(10);
    expect(svg.querySelector(".statemap-callout-plate")!.classList.contains(STATEMAP_DIMMED)).toBe(false);
    const under = layout.offsets!.plates[0]!.names[0]!;
    svg.querySelector(`g[data-state="${under}"]`)!.dispatchEvent(new PointerEvent("pointerenter"));
    expect(svg.querySelector(".statemap-ring")).not.toBeNull();
    detach();
  });

  it("both forms of a label take them, live and in the export", () => {
    const y = (labels: MapLabel[], svg: (s: ChartSpec) => Element): number =>
      Number(svg(spec(labels)).querySelector("g.statemap-callout tspan")!.getAttribute("y"));
    const text = "Top";
    for (const draw of [
      (s: ChartSpec): Element => renderStatemap(s, ROWS, { width: 720, medium: "html" }),
      (s: ChartSpec): Element => buildExportSvg(s, ROWS).querySelector("svg.tbl-statemap")!,
    ]) {
      expect(y([{ pick: "lowest", text }], draw) - y([{ pick: "lowest", text, dy: -4 }], draw)).toBeCloseTo(-4, 1);
      expect(y([IL], draw) - y([{ ...IL, dy: 7 }], draw)).toBeCloseTo(7, 1);
    }
  });
});

describe("state map callout offsets: validation", () => {
  const errors = (l: unknown): string[] => validateSpec(spec([l as MapLabel])).errors;
  it("numbers from -2000 to 2000, on both forms", () => {
    for (const ok of [{ ...IL, dx: 12.5, dy: -7 }, { pick: "highest", dy: 4 }, { ...IL, dx: 2000, dy: -2000 }, { ...IL, dx: 0 }]) expect(errors(ok)).toEqual([]);
    expect(errors({ ...IL, dx: 3000 })).toEqual(["map.labels[0].dx is 3000; it must be from -2000 to 2000 (px)"]);
    expect(errors({ pick: "lowest", dy: -2000.5 })).toEqual(["map.labels[0].dy is -2000.5; it must be from -2000 to 2000 (px)"]);
  });
  it("text, .inf and .nan are refused", () => {
    for (const bad of ["4", Infinity, NaN]) {
      expect(errors({ pick: "lowest", dx: bad }).join("\n")).toMatch(/map\/labels\/0\/dx: must be number/);
      expect(errors({ ...IL, dy: bad })).not.toEqual([]);
    }
  });
});

describe("state map callout offsets: what tbl-chart validate warns of", () => {
  it("nothing without an offset, or with one that keeps the text clear", () => {
    expect(statemapWarnings(spec([IL]), ROWS)).toEqual([]);
    expect(statemapWarnings(spec([{ ...IL, dx: 5, dy: 3 }]), ROWS)).toEqual([]);
  });
  it("a text held at the edge, one over the map with the names it covers, and two that overlap", () => {
    const [held] = statemapWarnings(spec([{ ...IL, dx: -2000, dy: 30 }]), ROWS);
    expect(held).toMatch(/^map\.labels\[0\] \("Illinois, 13.00"\): at 920px wide, its dx puts the text \d+px past the chart's edge, and the map cannot be narrowed enough to make room; the text is held at the edge$/);
    const over = statemapWarnings(spec([{ ...IL, dx: 60, dy: -40 }]), ROWS);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatch(/^map\.labels\[0\] \("Illinois, 13.00"\): at 920px wide, the text lies over the map, so it is drawn on a white plate, which covers the name of [A-Z]{2}(, [A-Z]{2})*$/);
    // One text put exactly on the other. A skipped entry (blank text) keeps the others' indexes.
    const labels = (o: object): MapLabel[] => [{ state: "TX", text: " " }, { state: "CA", text: "{state}" }, { state: "FL", text: "{state}", ...o }];
    const plain = drawStatemap(spec(labels({})), ROWS, { width: 920, medium: "svg" }).layout;
    const [a, b] = [of(plain, "CA").box, of(plain, "FL").box];
    // California's text, with no offset, would move out of the way, so it has one of its own.
    const both = labels({ dx: a.x0 - b.x0, dy: b.y0 - a.y0 });
    (both[1] as { dx?: number }).dx = 1;
    const covers = statemapWarnings(spec(both), ROWS).filter((w) => w.includes("on the text of"));
    expect(covers).toEqual([`map.labels[1] ("California"): at 920px wide, its dx and dy put the text on the text of map.labels[2] ("Florida")`]);
  });
});
