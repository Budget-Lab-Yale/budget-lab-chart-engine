// @vitest-environment jsdom
// chartType: statemap, `map.layout: outline` and `map.labels` (on both layouts): the outline's
// shapes, fills, no data and DC, its hover and keyboard, the callouts (picks, tokens, placement),
// the PNG export, and the CONFIG-SPEC sentences they back.
import { describe, it, expect, afterEach } from "vitest";
import { validateSpec } from "../src/spec/validate";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import {
  renderStatemap, statemapModel, statemapLabels, SM_OUTLINE, SM_CALLOUT, NO_DATA_DASH, OUTLINE_OFFSHORE,
} from "../src/engine/marks/statemap";
import { statemapNeighbour, SIDE_STEP_COST } from "../src/engine/statemap-hover";
import { US_STATES } from "../src/engine/us-states";
import { OUTLINE_VIEWBOX } from "../src/engine/assets/us-states-outline";
import { measuredLabelWidth } from "../src/engine/axes";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

// Data Book-shaped: returns filed by state in one year; Wyoming withheld (no data), DC with a value.
const valueOf = (i: number): number => 260_000 + ((i * 7919) % 51) * 211_009;
const ROWS: TidyRow[] = US_STATES.map((s, i) => ({
  state: s.name,
  value: s.abbr === "WY" ? "" : String(valueOf(i)),
  note: s.abbr === "WY" ? "Withheld to avoid disclosure." : "",
})) as unknown as TidyRow[];
const valued = US_STATES.map((s, i) => ({ s, v: s.abbr === "WY" ? null : valueOf(i) })).filter((x) => x.v != null);
const MAX = valued.reduce((a, b) => (b.v! > a.v! ? b : a));
const MIN = valued.reduce((a, b) => (b.v! < a.v! ? b : a));

const TILES: ChartSpec = {
  chartType: "statemap",
  title: "Returns filed by state",
  data: "returns.csv",
  map: { columns: { note: "note" } },
  thousands_separator: true,
  tooltip_decimals: 0,
} as unknown as ChartSpec;
const OUTLINE: ChartSpec = { ...TILES, map: { ...TILES.map, layout: "outline" } } as ChartSpec;
const withLabels = (spec: ChartSpec, labels: unknown[]): ChartSpec => ({ ...spec, map: { ...spec.map, labels } }) as ChartSpec;

const states = (svg: SVGSVGElement) => [...svg.querySelectorAll<SVGGElement>("g.statemap-state")];
const shapeFill = (g: Element): string | null =>
  g.querySelector("rect.statemap-tile, path.statemap-path, circle.statemap-dot")!.getAttribute("fill");
const fills = (svg: SVGSVGElement): Record<string, string | null> =>
  Object.fromEntries(states(svg).map((g) => [g.getAttribute("data-state"), shapeFill(g)]));
const callouts = (svg: SVGSVGElement) => [...svg.querySelectorAll<SVGGElement>("g.statemap-callout")];
const calloutText = (g: Element): string => [...g.querySelectorAll("tspan")].map((t) => t.textContent).join(" ");

function mount(spec: ChartSpec, rows: TidyRow[], width = 720): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { spec, rows, width });
  return host;
}
const liveSvg = (host: HTMLElement) => host.querySelector<SVGSVGElement>(".figure-canvas svg.tbl-statemap")!;
const tip = () => document.body.querySelector<HTMLElement>(".tbl-tooltip");
const cardShown = () => tip()?.style.opacity === "1";
const enter = (g: Element) => g.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
const leave = (g: Element) => g.dispatchEvent(new PointerEvent("pointerleave", { clientX: 10, clientY: 10, bubbles: true }));

describe("statemap outline layout", () => {
  it("draws 50 state outlines and DC's circle, one focusable group each, in order of name", () => {
    const svg = renderStatemap(OUTLINE, ROWS, { width: 720, medium: "html" });
    const gs = states(svg);
    expect(gs).toHaveLength(51);
    expect(svg.querySelectorAll("g.statemap-state > path.statemap-path")).toHaveLength(50);
    expect(svg.querySelectorAll("g.statemap-state > circle.statemap-dot")).toHaveLength(1);
    expect(svg.querySelector('g[data-state="DC"] > circle.statemap-dot')).not.toBeNull();
    expect(svg.querySelectorAll("rect.statemap-tile")).toHaveLength(0);
    const names = gs.map((g) => US_STATES.find((s) => s.abbr === g.getAttribute("data-state"))!.name);
    expect(names).toEqual([...names].sort());
    expect(names[0]).toBe("Alabama");
    expect(names[8]).toBe("District of Columbia");
    for (const g of gs) {
      expect(g.getAttribute("tabindex")).toBe("0");
      expect(g.getAttribute("role")).toBe("img");
    }
    expect(gs.find((g) => g.getAttribute("data-state") === "CA")!.getAttribute("aria-label")).toMatch(/^California: [\d,]+$/);
  });

  it("is the 975 x 610 frame scaled to the width, never past full size", () => {
    const at = (w: number) => renderStatemap(OUTLINE, ROWS, { width: w, medium: "svg" });
    expect(at(720).getAttribute("height")).toBe(String(Math.ceil(610 * 720 / 975)));
    expect(at(1200).getAttribute("height")).toBe("610");
    // Full size at 1200 is centred: Maine's easternmost point (x 950 or so in the frame) shifts by
    // half the spare 225px.
    const xs = (svg: SVGSVGElement, abbr: string) =>
      [...svg.querySelector(`g[data-state="${abbr}"] path`)!.getAttribute("d")!.matchAll(/(-?[\d.]+),/g)].map((m) => Number(m[1]));
    expect(Math.max(...xs(at(1200), "ME")) - Math.max(...xs(at(975), "ME"))).toBeCloseTo(112.5, 0);
    expect(Math.max(...xs(at(720), "ME"))).toBeLessThanOrEqual(720);
    expect(OUTLINE_VIEWBOX).toEqual({ width: 975, height: 610 });
    // Alaska and Hawaii inset at the lower left.
    for (const a of ["AK", "HI"]) {
      const [x, y] = statemapModel(OUTLINE, ROWS).states.find((s) => s.abbr === a)!.at;
      expect(x).toBeLessThan(330);
      expect(y).toBeGreaterThan(450);
    }
  });

  it("fills each state exactly as the tiles layout does for the same data", () => {
    const tiles = fills(renderStatemap(TILES, ROWS, { width: 720, medium: "svg" }));
    const outlineSvg = renderStatemap(OUTLINE, ROWS, { width: 720, medium: "svg" });
    expect(outlineSvg.querySelectorAll("path.statemap-path")).toHaveLength(50);
    const outline = fills(outlineSvg);
    expect(Object.keys(outline).sort()).toEqual(Object.keys(tiles).sort());
    expect(outline).toEqual(tiles);
    expect(new Set(Object.values(outline)).size).toBeGreaterThan(2);
    // States meet along a thin white border.
    for (const p of outlineSvg.querySelectorAll("path.statemap-path")) {
      expect([p.getAttribute("stroke"), p.getAttribute("stroke-width")]).toEqual(["#FFFFFF", String(SM_OUTLINE.border)]);
    }
  });

  it("a no-data state takes the pale fill and a dashed outline drawn over its neighbours; no-data DC a dashed circle", () => {
    const rows = ROWS.map((r) => (r.state === "District of Columbia" ? { ...r, value: "" } : r)) as TidyRow[];
    const svg = renderStatemap(OUTLINE, rows, { width: 720, medium: "svg" });
    const model = statemapModel(OUTLINE, rows);
    const wy = svg.querySelector('g[data-state="WY"] path')!;
    expect(wy.getAttribute("fill")).toBe(model.scale.noData.fill);
    const dashes = [...svg.querySelectorAll(":scope > path[stroke-dasharray]")];
    expect(dashes).toHaveLength(1);
    expect(dashes[0]!.getAttribute("d")).toBe(wy.getAttribute("d"));
    expect(dashes[0]!.getAttribute("stroke-dasharray")).toBe(NO_DATA_DASH);
    expect(dashes[0]!.getAttribute("fill")).toBe("none");
    // After every state group, so no neighbour's border covers it.
    const children = [...svg.children];
    expect(children.indexOf(dashes[0]!)).toBeGreaterThan(children.indexOf(states(svg).at(-1)!));
    const dc = svg.querySelector('g[data-state="DC"] circle.statemap-dot')!;
    expect(dc.getAttribute("fill")).toBe(model.scale.noData.fill);
    expect(dc.getAttribute("stroke-dasharray")).toBe(NO_DATA_DASH);
  });

  it("DC is a 3px-radius circle at its centroid, drawn again over the states after it, with a leader to an offshore DC label", () => {
    const svg = renderStatemap(OUTLINE, ROWS, { width: 975, medium: "svg" });
    const dots = [...svg.querySelectorAll("circle")].filter((c) => c.getAttribute("cx") === "827.8" && c.getAttribute("cy") === "267.3");
    expect(dots).toHaveLength(2);
    for (const d of dots) expect(d.getAttribute("r")).toBe(String(SM_OUTLINE.dcRadius));
    const children = [...svg.children];
    expect(children.indexOf(dots[1]!)).toBeGreaterThan(children.indexOf(svg.querySelector('g[data-state="VA"]')!));
    const label = [...svg.querySelectorAll(":scope > text")].find((t) => t.textContent === "DC")!;
    expect(label).toBeDefined();
    // Outside the coast: east of Delaware's easternmost point (x 863.7 in the frame).
    expect(Number(label.getAttribute("x"))).toBeGreaterThan(864);
    const leader = [...svg.querySelectorAll(":scope > line")].find((l) => Number(l.getAttribute("y1")) === Number(label.getAttribute("y")) - SM_OUTLINE.fontSize * 0.35)!;
    expect(leader).toBeDefined();
    // It stops 1px short of the circle's rim.
    expect(Math.hypot(Number(leader.getAttribute("x2")) - 827.8, Number(leader.getAttribute("y2")) - 267.3)).toBeCloseTo(SM_OUTLINE.dcRadius + 1, 1);
  });

  it("abbreviations: at each centroid in the fill's ink, the small north-eastern states offshore, none below 0.45 scale", () => {
    const svg = renderStatemap(OUTLINE, ROWS, { width: 975, medium: "svg" });
    const texts = [...svg.querySelectorAll(":scope > text")];
    expect(texts.map((t) => t.textContent).sort()).toEqual(US_STATES.map((s) => s.abbr).sort());
    const model = statemapModel(OUTLINE, ROWS);
    const ks = texts.find((t) => t.textContent === "KS")!;
    expect(ks.getAttribute("x")).toBe("456.2");
    expect(ks.getAttribute("fill")).toBe(model.states.find((s) => s.abbr === "KS")!.ink);
    expect(ks.getAttribute("font-size")).toBe(String(SM_OUTLINE.fontSize));
    const offshore = OUTLINE_OFFSHORE.flatMap((c) => c.states);
    expect(offshore).toEqual(["VT", "NH", "MA", "RI", "CT", "NJ", "DE", "MD", "DC"]);
    // One leader per offshore label.
    expect(svg.querySelectorAll(":scope > line")).toHaveLength(offshore.length);
    // Michigan, Florida and Louisiana are moved off their centroids.
    for (const [a, cx] of [["MI", 669.5], ["FL", 767.6], ["LA", 576.3]] as const) {
      expect(Number(texts.find((x) => x.textContent === a)!.getAttribute("x"))).not.toBeCloseTo(cx, 0);
    }
    for (const a of offshore) {
      const t = texts.find((x) => x.textContent === a)!;
      expect(t.getAttribute("text-anchor")).toBeNull(); // starts at its column
      expect(svg.querySelector(`g[data-state="${a}"] rect.statemap-hit`)).not.toBeNull();
    }
    // 0.45 x 975 = 438.75: at 438 no abbreviation, offshore label or hit box; DC's circle stays.
    const small = renderStatemap(OUTLINE, ROWS, { width: 438, medium: "svg" });
    expect(small.querySelectorAll("text")).toHaveLength(0);
    expect(small.querySelectorAll("rect.statemap-hit")).toHaveLength(0);
    expect(small.querySelector("circle.statemap-dot")).not.toBeNull();
    expect(renderStatemap(OUTLINE, ROWS, { width: 439, medium: "svg" }).querySelectorAll(":scope > text")).toHaveLength(51);
  });

  it("the PNG export draws the outline, from the same model", () => {
    const exp = buildExportSvg(OUTLINE, ROWS);
    const map = exp.querySelector("svg.tbl-statemap")!;
    expect(map.querySelectorAll("path.statemap-path")).toHaveLength(50);
    expect(map.querySelectorAll("circle.statemap-dot")).toHaveLength(1);
    expect(map.querySelector("[tabindex]")).toBeNull();
    expect(fills(map as SVGSVGElement)).toEqual(fills(renderStatemap(OUTLINE, ROWS, { width: 720, medium: "svg" })));
  });
});

describe("statemap outline hover and keyboard", () => {
  it("pointing at a state rings its outline and shows its card", () => {
    const host = mount(OUTLINE, ROWS);
    const svg = liveSvg(host);
    const ca = svg.querySelector('g[data-state="CA"]')!;
    enter(ca);
    expect(cardShown()).toBe(true);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("California");
    const ring = svg.querySelector("path.statemap-ring")!;
    expect(ring.getAttribute("d")).toBe(ca.querySelector("path")!.getAttribute("d"));
    expect(ring.getAttribute("stroke-width")).toBe("2");
    expect(ring.getAttribute("fill")).toBe("none");
    expect(svg.lastElementChild).toBe(ring);
    leave(ca);
    expect(svg.querySelector(".statemap-ring")).toBeNull();
    expect(cardShown()).toBe(false);
  });

  it("DC hovers and focuses like a state: a ring just outside its circle, and its card", () => {
    const host = mount(OUTLINE, ROWS);
    const svg = liveSvg(host);
    const dc = svg.querySelector<SVGGElement>('g[data-state="DC"]')!;
    enter(dc);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("District of Columbia");
    const ring = svg.querySelector("circle.statemap-ring")!;
    const dot = dc.querySelector("circle.statemap-dot")!;
    expect(ring.getAttribute("cx")).toBe(dot.getAttribute("cx"));
    expect(Number(ring.getAttribute("r"))).toBe(SM_OUTLINE.dcRadius + 1);
    leave(dc);
    expect(cardShown()).toBe(false);
    dc.focus();
    expect(document.activeElement).toBe(dc);
    expect(cardShown()).toBe(true);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("District of Columbia");
    // Its offshore label's hit box is inside its group: pointing at the label points at DC.
    expect(dc.querySelector("rect.statemap-hit")!.getAttribute("pointer-events")).toBe("all");
  });

  it("the arrow keys move to the nearest state in that direction, measured between centroids", () => {
    const model = statemapModel(OUTLINE, ROWS);
    const at = (a: string) => model.states.find((s) => s.abbr === a)!;
    const step = (a: string, key: string) => statemapNeighbour(model.states, at(a), key, SIDE_STEP_COST.outline)?.abbr ?? null;
    expect(step("KS", "ArrowRight")).toBe("MO");
    expect(step("KS", "ArrowLeft")).toBe("CO");
    expect(step("KS", "ArrowDown")).toBe("OK");
    expect(step("KS", "ArrowUp")).toBe("NE");
    expect(step("CA", "ArrowRight")).toBe("NV");
    expect(step("MD", "ArrowLeft")).toBe("DC");
    expect(step("ME", "ArrowRight")).toBeNull();
    const host = mount(OUTLINE, ROWS);
    const ks = liveSvg(host).querySelector<SVGGElement>('g[data-state="KS"]')!;
    ks.focus();
    ks.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement?.getAttribute("data-state")).toBe("MO");
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("Missouri");
    // The live map steps with the outline's side cost: at the tiles' 2, Left from Kansas is Nebraska.
    expect(statemapNeighbour(model.states, at("KS"), "ArrowLeft")?.abbr).toBe("NE");
    ks.focus();
    ks.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(document.activeElement?.getAttribute("data-state")).toBe("CO");
  });
});

describe("statemap labels", () => {
  const fmt = (v: number) => v.toLocaleString("en-US");

  it("pick: highest and lowest label the drawn states with the most and least, in the default text", () => {
    for (const spec of [TILES, OUTLINE]) {
      const svg = renderStatemap(withLabels(spec, [{ pick: "highest" }, { pick: "lowest" }]), ROWS, { width: 720, medium: "svg" });
      const cs = callouts(svg);
      expect(cs.map((g) => g.getAttribute("data-state"))).toEqual(expect.arrayContaining([MAX.s.abbr, MIN.s.abbr]));
      expect(cs.map(calloutText).sort()).toEqual([
        `Highest: ${MAX.s.name}, ${fmt(MAX.v!)}`,
        `Lowest: ${MIN.s.name}, ${fmt(MIN.v!)}`,
      ].sort());
    }
  });

  it("picks resolve on the rows drawn: the year a title selector shows", () => {
    const rows = [
      { year: "2022", state: "Texas", value: "9" }, { year: "2022", state: "Ohio", value: "1" },
      { year: "2023", state: "Texas", value: "2" }, { year: "2023", state: "Ohio", value: "8" },
    ] as unknown as TidyRow[];
    const spec = withLabels({
      ...TILES, title: "Returns, {year}",
      title_selectors: { year: { column: "year", default: "2023", options: [{ id: "2022" }, { id: "2023" }] } },
    } as ChartSpec, [{ pick: "highest", text: "{state}" }]);
    const host = mount(spec, rows);
    expect(callouts(liveSvg(host)).map(calloutText)).toEqual(["Ohio"]);
    const exp22 = buildExportSvg(spec, rows, { selections: { year: "2022" } });
    expect(callouts(exp22.querySelector("svg.tbl-statemap")!).map(calloutText)).toEqual(["Texas"]);
  });

  it("text tokens: {state} is the name, {value} the hover format (affixes, grouping, words); No data when it has none", () => {
    const labels = (spec: ChartSpec, entries: unknown[]) =>
      statemapModel(withLabels(spec, entries), ROWS).labels.map((l) => l.text);
    expect(labels(TILES, [{ state: "ca", text: "{state} ({value}) {other}" }])).toEqual([
      `California (${fmt(valueOf(US_STATES.findIndex((s) => s.abbr === "CA")))}) {other}`,
    ]);
    expect(labels({ ...TILES, thousands_separator: false, value_prefix: "$", tooltip_decimals: undefined } as ChartSpec, [{ state: "CA", text: "{value}" }]))
      .toEqual([`$${valueOf(US_STATES.findIndex((s) => s.abbr === "CA")).toFixed(2)}`]);
    const big = [{ state: "Texas", value: "641732000000" }, { state: "Ohio", value: "12" }] as unknown as TidyRow[];
    expect(statemapModel(withLabels({ ...TILES, value_prefix: "$", tooltip_value_words: true, tooltip_decimals: undefined } as ChartSpec,
      [{ pick: "highest", text: "{value}" }, { pick: "lowest", text: "{value}" }]), big).labels.map((l) => l.text))
      .toEqual(["$641.7 billion", "$12.00"]);
    expect(labels(TILES, [{ state: "Wyoming", text: "{state}: {value}" }])).toEqual(["Wyoming: No data"]);
    expect(labels({ ...TILES, value_suffix: " returns" } as ChartSpec, [{ state: "CA", text: "{value}" }]))
      .toEqual([`${fmt(valueOf(US_STATES.findIndex((s) => s.abbr === "CA")))} returns`]);
  });

  it("a state takes one callout, the first entry's; a blank text draws none; no values, no pick", () => {
    const model = statemapModel(OUTLINE, ROWS);
    const fmtv = (v: number) => String(v);
    expect(statemapLabels([{ pick: "highest" }, { state: MAX.s.abbr, text: "again" }, { pick: "lowest", text: " " }], model.states, fmtv)
      .map((l) => l.state.abbr)).toEqual([MAX.s.abbr]);
    const empty = statemapModel(OUTLINE, [{ state: "Ohio", value: "" }] as unknown as TidyRow[]);
    expect(statemapLabels([{ pick: "highest" }, { pick: "lowest" }], empty.states, fmtv)).toEqual([]);
    // A tie: the first by name.
    const tie = statemapModel(TILES, [{ state: "Texas", value: "5" }, { state: "Ohio", value: "5" }] as unknown as TidyRow[]);
    expect(tie.labels).toEqual([]);
    expect(statemapLabels([{ pick: "highest" }], tie.states, fmtv)[0]!.state.abbr).toBe("OH");
  });

  it("callouts sit beside the map on their state's side, never overlap, stay inside the svg, and lead to their state", () => {
    const entries = [{ pick: "highest" }, { pick: "lowest" }, { state: "ME", text: "Maine, {value}" }];
    for (const [spec, width] of [[TILES, 720], [TILES, 400], [OUTLINE, 720], [OUTLINE, 1000]] as const) {
      const svg = renderStatemap(withLabels(spec, entries), ROWS, { width, medium: "svg" });
      const H = Number(svg.getAttribute("height"));
      const shapes = states(svg).map((g) => g.querySelector("rect.statemap-tile, path.statemap-path")).filter(Boolean);
      const mapXs = shapes.flatMap((s) => s!.tagName === "rect"
        ? [Number(s!.getAttribute("x")), Number(s!.getAttribute("x")) + Number(s!.getAttribute("width"))]
        : [...s!.getAttribute("d")!.matchAll(/(-?[\d.]+),/g)].map((m) => Number(m[1])));
      const mapL = Math.min(...mapXs);
      const mapR = Math.max(...mapXs);
      const boxes = callouts(svg).map((g) => {
        const t = g.querySelector("text")!;
        const spans = [...t.querySelectorAll("tspan")];
        const x = Number(spans[0]!.getAttribute("x"));
        const w = Math.max(...spans.map((s) => measuredLabelWidth(s.textContent!, SM_CALLOUT.fontSize) * 1.04));
        const end = t.getAttribute("text-anchor") === "end";
        const ys = spans.map((s) => Number(s.getAttribute("y")));
        return {
          abbr: g.getAttribute("data-state")!, x0: end ? x - w : x, x1: end ? x : x + w,
          y0: ys[0]! - SM_CALLOUT.lineHeight / 2 - 0.35 * SM_CALLOUT.fontSize,
          y1: ys.at(-1)! + SM_CALLOUT.lineHeight / 2 - 0.35 * SM_CALLOUT.fontSize, end, line: g.querySelector("line")!,
        };
      });
      expect(boxes).toHaveLength(3);
      for (const b of boxes) {
        expect(b.x0).toBeGreaterThanOrEqual(-0.5);
        expect(b.x1).toBeLessThanOrEqual(width + 0.5);
        expect(b.y0).toBeGreaterThanOrEqual(-0.01);
        expect(b.y1).toBeLessThanOrEqual(H + 0.01);
        // Beside the map: wholly left or right of every state shape.
        expect(b.end ? b.x1 <= mapL : b.x0 >= mapR).toBe(true);
        // Maine is east: its callout is on the right.
        if (b.abbr === "ME") expect(b.end).toBe(false);
        // The leader leaves the text's map-facing edge and ends inside the map.
        const x2 = Number(b.line.getAttribute("x2"));
        expect(x2).toBeGreaterThan(mapL);
        expect(x2).toBeLessThan(mapR);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 + SM_CALLOUT.gap - 0.01 <= b.y0 || b.y1 + SM_CALLOUT.gap - 0.01 <= a.y0;
          expect(apart, `${spec.map?.layout ?? "tiles"} ${width}: ${a.abbr} / ${b.abbr}`).toBe(true);
        }
      }
    }
  });

  it("in the house callout style: annotation size, weight 600, heading ink, a white halo, a 1px leader and an end dot", () => {
    const svg = renderStatemap(withLabels(OUTLINE, [{ pick: "highest" }]), ROWS, { width: 720, medium: "svg" });
    const g = callouts(svg)[0]!;
    const t = g.querySelector("text")!;
    expect([t.getAttribute("font-size"), t.getAttribute("font-weight"), t.getAttribute("fill"), t.getAttribute("stroke"), t.getAttribute("stroke-width"), t.getAttribute("paint-order")])
      .toEqual(["11", "600", "#1A1A2E", "#FFFFFF", "3", "stroke"]);
    expect(g.querySelector("line")!.getAttribute("stroke-width")).toBe("1");
    const dot = g.querySelector("circle")!;
    expect(dot.getAttribute("cx")).toBe(g.querySelector("line")!.getAttribute("x2"));
    // On top of every state and abbreviation.
    expect(svg.lastElementChild).toBe(g);
    // Alone on its side, it sits at its state's height: the leader is level.
    const line = g.querySelector("line")!;
    expect(line.getAttribute("y1")).toBe(line.getAttribute("y2"));
  });

  it("the tiles stay at full size when the callouts fit the margins, and shrink to make room when they do not", () => {
    const tileW = (svg: SVGSVGElement) => Number(svg.querySelector("rect.statemap-tile")!.getAttribute("width"));
    const short = renderStatemap(withLabels(TILES, [{ state: "CA", text: "Most" }]), ROWS, { width: 720, medium: "svg" });
    expect(tileW(short)).toBe(40);
    expect(short.getAttribute("height")).toBe(renderStatemap(TILES, ROWS, { width: 720, medium: "svg" }).getAttribute("height"));
    const long = renderStatemap(withLabels(TILES, [{ state: "CA", text: "The most returns filed anywhere" }, { state: "ME", text: "The fewest returns, by far" }]), ROWS, { width: 600, medium: "svg" });
    expect(tileW(long)).toBeLessThan(40);
  });

  it("the PNG export draws the callouts, and the legend above the map clears them", () => {
    const spec = withLabels(OUTLINE, [{ pick: "highest" }, { pick: "lowest" }]);
    const exp = buildExportSvg(spec, ROWS);
    const map = exp.querySelector("svg.tbl-statemap")!;
    expect(map.querySelectorAll("path.statemap-path")).toHaveLength(50);
    expect(callouts(map as SVGSVGElement).map(calloutText).sort()).toEqual([
      `Highest: ${MAX.s.name}, ${fmt(MAX.v!)}`, `Lowest: ${MIN.s.name}, ${fmt(MIN.v!)}`,
    ].sort());
    const legend = exp.querySelector("g.tbl-scale-legend")!;
    const legendTop = Number(/translate\([\d.]+,([\d.]+)\)/.exec(legend.getAttribute("transform")!)![1]);
    expect(legendTop + Number(legend.getAttribute("data-height"))).toBeLessThanOrEqual(Number(map.getAttribute("y")));
    // The callouts are the live ones at the export's width.
    const live = renderStatemap(spec, ROWS, { width: Number(map.getAttribute("width")), medium: "svg" });
    expect(callouts(map as SVGSVGElement).map((g) => g.outerHTML)).toEqual(callouts(live).map((g) => g.outerHTML));
  });

  it("{value} is the value, not the tooltip_text_column cell", () => {
    const rows = ROWS.map((r) => ({ ...r, cell: "see note" })) as unknown as TidyRow[];
    const m = statemapModel(withLabels({ ...TILES, tooltip_text_column: "cell" } as ChartSpec, [{ state: "CA", text: "{value}" }]), rows);
    expect(m.labels[0]!.text).toBe(fmt(valueOf(US_STATES.findIndex((s) => s.abbr === "CA"))));
    expect(m.states.find((s) => s.abbr === "CA")!.valueText).toBe("see note");
  });

  it("text wider than 140px, or a fifth of the width, wraps; the map grows taller for callouts that need it", () => {
    const long = "Most returns filed in any state in the year, by a wide margin";
    const lines = (width: number) => callouts(renderStatemap(withLabels(TILES, [{ state: "CA", text: long }]), ROWS, { width, medium: "svg" }))[0]!
      .querySelectorAll("tspan");
    const widths = (width: number) => [...lines(width)].map((s) => measuredLabelWidth(s.textContent!, SM_CALLOUT.fontSize) * 1.04);
    expect(lines(1000).length).toBeGreaterThan(1);
    for (const w of widths(1000)) expect(w).toBeLessThanOrEqual(140);
    expect(Math.max(...widths(1000))).toBeGreaterThan(100);
    for (const w of widths(400)) expect(w).toBeLessThanOrEqual(80);
    const tall = ["CA", "WA", "OR"].map((state) => ({ state, text: "a\nb\nc\nd\ne\nf" }));
    const plain = renderStatemap(TILES, ROWS, { width: 300, medium: "svg" });
    const grown = renderStatemap(withLabels(TILES, tall), ROWS, { width: 300, medium: "svg" });
    expect(Number(grown.getAttribute("height"))).toBe(3 * 6 * SM_CALLOUT.lineHeight + 2 * SM_CALLOUT.gap);
    expect(Number(grown.getAttribute("height"))).toBeGreaterThan(Number(plain.getAttribute("height")));
    expect(grown.getAttribute("viewBox")).toBe(`0 0 300 ${grown.getAttribute("height")}`);
  });

  it("validation: map.layout and map.labels are accepted on a statemap", () => {
    expect(validateSpec(withLabels(OUTLINE, [{ pick: "highest", text: "{state}" }, { state: "DC", text: "Capital" }])).errors).toEqual([]);
    expect(validateSpec({ ...TILES, map: { layout: "globe" } } as unknown as ChartSpec).errors.join("\n")).toMatch(/layout/);
  });
});

// Goldens for the new spec: the outline with callouts (a no-data state, DC labelled), live and export.
describe("statemap outline goldens", () => {
  const SPEC = withLabels({
    ...OUTLINE,
    subtitle: "Number of individual income tax returns",
    note: "Returns filed during the fiscal year.",
    source: "IRS Statistics of Income, Data Book Table 5",
  } as ChartSpec, [{ pick: "highest" }, { pick: "lowest" }, { state: "DC", text: "{state}: {value}" }]);
  it("outline with labels at 720", async () => {
    await expect(renderStatemap(SPEC, ROWS, { width: 720, medium: "html" }).outerHTML).toMatchFileSnapshot("./fixtures/statemap-outline.golden.svg");
  });
  it("outline export frame", async () => {
    await expect(buildExportSvg(SPEC, ROWS).outerHTML).toMatchFileSnapshot("./fixtures/export/statemap-outline.golden.svg");
  });
});
