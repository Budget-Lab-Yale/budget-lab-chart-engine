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
      // Its label's pointer box is drawn over every state, after the last state group.
      const box = svg.querySelector(`rect.statemap-proxy[data-state="${a}"]`)!;
      expect(box.getAttribute("pointer-events")).toBe("all");
      expect([...svg.children].indexOf(box)).toBeGreaterThan([...svg.children].indexOf(states(svg).at(-1)!));
    }
    // 0.45 x 975 = 438.75: at 438 no abbreviation, offshore label or hit box; DC's circle stays.
    const small = renderStatemap(OUTLINE, ROWS, { width: 438, medium: "svg" });
    expect(small.querySelectorAll("text")).toHaveLength(0);
    expect(small.querySelectorAll("rect.statemap-proxy")).toHaveLength(0);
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
    (document.activeElement as SVGGElement).blur();
    // The circle the pointer reaches is the copy painted over Maryland and Virginia: it carries
    // DC's pointer handlers, as does its offshore label's box.
    const top = svg.querySelector<SVGCircleElement>('circle.statemap-proxy[data-state="DC"]')!;
    const children = [...svg.children];
    expect(children.indexOf(top)).toBeGreaterThan(children.indexOf(svg.querySelector('g[data-state="VA"]')!));
    expect(children.indexOf(top)).toBeGreaterThan(children.indexOf(svg.querySelector('g[data-state="MD"]')!));
    expect(top.getAttribute("pointer-events")).toBeNull();
    expect([top.getAttribute("cx"), top.getAttribute("cy")]).toEqual([dot.getAttribute("cx"), dot.getAttribute("cy")]);
    // Nothing painted after it takes the pointer: every later element is pointer-events none, or
    // another state's label box (away in the Atlantic).
    for (const n of children.slice(children.indexOf(top) + 1)) {
      expect(n.getAttribute("pointer-events") === "none" || n.classList.contains("statemap-proxy") || n.classList.contains("statemap-callout")).toBe(true);
    }
    enter(top);
    expect(cardShown()).toBe(true);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("District of Columbia");
    expect(svg.querySelector("circle.statemap-ring")).not.toBeNull();
    leave(top);
    expect(cardShown()).toBe(false);
    const box = svg.querySelector('rect.statemap-proxy[data-state="DC"]')!;
    enter(box);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("District of Columbia");
    leave(box);
    expect(cardShown()).toBe(false);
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

  it("tooltip_value_words reaches the callouts on screen and in the PNG export (CONFIG-SPEC tooltip_value_words)", () => {
    const rows = [{ state: "California", value: "1200000000" }, { state: "Ohio", value: "12" }] as unknown as TidyRow[];
    const spec = withLabels({ ...TILES, value_prefix: "$", tooltip_value_words: true, tooltip_decimals: undefined } as ChartSpec,
      [{ pick: "highest" }]);
    const want = ["Highest: California, $1.2 billion"];
    expect(callouts(liveSvg(mount(spec, rows))).map(calloutText)).toEqual(want);
    expect(callouts(buildExportSvg(spec, rows).querySelector("svg.tbl-statemap")!).map(calloutText)).toEqual(want);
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

  /** The map's extent and each callout's text box, as drawn. */
  function measure(svg: SVGSVGElement) {
    const shapes = states(svg).map((g) => g.querySelector("rect.statemap-tile, path.statemap-path")).filter(Boolean) as Element[];
    const pts = shapes.flatMap((s) => s.tagName === "rect"
      ? [[Number(s.getAttribute("x")), Number(s.getAttribute("y"))],
        [Number(s.getAttribute("x")) + Number(s.getAttribute("width")), Number(s.getAttribute("y")) + Number(s.getAttribute("height"))]]
      : [...s.getAttribute("d")!.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]));
    const boxes = callouts(svg).map((g) => {
      const t = g.querySelector("text")!;
      const spans = [...t.querySelectorAll("tspan")];
      const x = Number(spans[0]!.getAttribute("x"));
      const w = Math.max(...spans.map((s) => measuredLabelWidth(s.textContent!, SM_CALLOUT.fontSize) * 1.04));
      const anchor = t.getAttribute("text-anchor");
      const ys = spans.map((s) => Number(s.getAttribute("y")));
      const line = g.querySelector("line")!;
      return {
        abbr: g.getAttribute("data-state")!, anchor,
        x0: anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x, x1: anchor === "end" ? x : anchor === "middle" ? x + w / 2 : x + w,
        y0: ys[0]! - SM_CALLOUT.lineHeight / 2 - 0.35 * SM_CALLOUT.fontSize,
        y1: ys.at(-1)! + SM_CALLOUT.lineHeight / 2 - 0.35 * SM_CALLOUT.fontSize,
        x2: Number(line.getAttribute("x2")), y2: Number(line.getAttribute("y2")),
      };
    });
    return {
      L: Math.min(...pts.map((q) => q[0]!)), R: Math.max(...pts.map((q) => q[0]!)), B: Math.max(...pts.map((q) => q[1]!)),
      H: Number(svg.getAttribute("height")), boxes,
    };
  }
  const apart = (boxes: ReturnType<typeof measure>["boxes"], gapY: number) => {
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 + gapY - 0.01 <= b.y0 || b.y1 + gapY - 0.01 <= a.y0, `${a.abbr} / ${b.abbr}`).toBe(true);
      }
    }
  };
  const ENTRIES = [{ pick: "highest" }, { pick: "lowest" }, { state: "ME", text: "Maine, {value}" }];

  it("callouts sit outside the map, in the margin nearest their state, never overlap, stay inside the svg, and lead to their state", () => {
    for (const [spec, width] of [[TILES, 720], [TILES, 560], [OUTLINE, 720], [OUTLINE, 1000]] as const) {
      const svg = renderStatemap(withLabels(spec, ENTRIES), ROWS, { width, medium: "svg" });
      const m = measure(svg);
      const T = Math.min(...states(svg).map((g) => g.querySelector("rect.statemap-tile, path.statemap-path")).filter(Boolean)
        .flatMap((s) => s!.tagName === "rect" ? [Number(s!.getAttribute("y"))] : [...s!.getAttribute("d")!.matchAll(/,(-?[\d.]+)/g)].map((q) => Number(q[1]))));
      expect(m.boxes).toHaveLength(3);
      for (const b of m.boxes) {
        expect(b.x0).toBeGreaterThanOrEqual(-0.5);
        expect(b.x1).toBeLessThanOrEqual(width + 0.5);
        expect(b.y0).toBeGreaterThanOrEqual(-0.01);
        expect(b.y1).toBeLessThanOrEqual(m.H + 0.01);
        // Outside the map: wholly left or right of every state shape, or above or below them all.
        expect(b.anchor === "end" ? b.x1 <= m.L : b.anchor === "start" ? b.x0 >= m.R : b.y1 <= T || b.y0 >= m.B).toBe(true);
        // Maine is in the north-east corner: its callout is on the right or above.
        if (b.abbr === "ME") expect(b.anchor === "start" || b.y1 <= T).toBe(true);
        // The leader ends inside the map.
        expect(b.x2).toBeGreaterThan(m.L);
        expect(b.x2).toBeLessThan(m.R);
      }
      // Callouts stacked in one side margin stay SM_CALLOUT.gap apart; any two others do not overlap.
      for (const side of ["end", "start"]) apart(m.boxes.filter((b) => b.anchor === side), SM_CALLOUT.gap);
      apart(m.boxes, 0);
    }
  });

  it("where a side margin would shrink the map below readable size, the callouts go in rows above and below the full-width map", () => {
    const tileW = (svg: SVGSVGElement) => Number(svg.querySelector("rect.statemap-tile")!.getAttribute("width"));
    const mapWidth = (svg: SVGSVGElement) => {
      const xs = [...svg.querySelectorAll("rect.statemap-tile")].flatMap((r) => [Number(r.getAttribute("x")), Number(r.getAttribute("x")) + Number(r.getAttribute("width"))])
        .concat([...svg.querySelectorAll("path.statemap-path")].flatMap((p) => [...p.getAttribute("d")!.matchAll(/(-?[\d.]+),/g)].map((q) => Number(q[1]))));
      return Math.max(...xs) - Math.min(...xs);
    };
    for (const [spec, width] of [[TILES, 400], [TILES, 300], [OUTLINE, 520], [OUTLINE, 360]] as const) {
      const svg = renderStatemap(withLabels(spec, ENTRIES), ROWS, { width, medium: "svg" });
      const plain = renderStatemap(spec, ROWS, { width, medium: "svg" });
      // The map is drawn as with no callouts: full width, same fills.
      expect(fills(svg)).toEqual(fills(plain));
      expect(mapWidth(svg)).toBeCloseTo(mapWidth(plain), 1);
      const m = measure(svg);
      const mapH = Number(plain.getAttribute("height"));
      expect(m.boxes).toHaveLength(3);
      const above = m.boxes.filter((b) => b.y2 > b.y1);
      const below = m.boxes.filter((b) => b.y2 < b.y0);
      expect(above.length + below.length).toBe(3);
      for (const row of [above, below]) {
        // Left to right in their states' order.
        const xs = row.map((b) => b.x2);
        expect(xs).toEqual([...xs].sort((a, b) => a - b));
      }
      for (const b of m.boxes) {
        expect(b.anchor).toBe("middle");
        expect(b.x0).toBeGreaterThanOrEqual(-0.5);
        expect(b.x1).toBeLessThanOrEqual(width + 0.5);
        expect(b.y0).toBeGreaterThanOrEqual(-0.01);
        expect(b.y1).toBeLessThanOrEqual(m.H + 0.01);
      }
      apart(m.boxes, 0);
      expect(m.H).toBeGreaterThan(mapH);
    }
    // Tiles: beside at 720 (tiles of 40px), in rows at 400, where side margins would leave tiles
    // under 28px.
    const beside = renderStatemap(withLabels(TILES, ENTRIES), ROWS, { width: 720, medium: "svg" });
    expect(callouts(beside).some((g) => g.querySelector("text")!.getAttribute("text-anchor") !== "middle")).toBe(true);
    expect(tileW(beside)).toBeGreaterThanOrEqual(SM_CALLOUT.minTile);
    expect(tileW(renderStatemap(withLabels(TILES, ENTRIES), ROWS, { width: 400, medium: "svg" }))).toBe(tileW(renderStatemap(TILES, ROWS, { width: 400, medium: "svg" })));
    expect(SM_CALLOUT.minTile).toBe(28);
    // Outline: at 520, side margins would put the map under 0.45 scale; drawn full width it keeps
    // its abbreviations.
    const outline = renderStatemap(withLabels(OUTLINE, ENTRIES), ROWS, { width: 520, medium: "svg" });
    expect(outline.querySelectorAll(":scope > text")).toHaveLength(51);
    // The PNG export takes the same rows at a narrow frame.
    const spec = withLabels(OUTLINE, ENTRIES);
    const exp = buildExportSvg(spec, ROWS, { frame: { width: 520, height: 600 } }).querySelector("svg.tbl-statemap")!;
    const live = renderStatemap(spec, ROWS, { width: Number(exp.getAttribute("width")), medium: "svg" });
    expect(callouts(exp as SVGSVGElement).map((g) => g.outerHTML)).toEqual(callouts(live).map((g) => g.outerHTML));
  });

  it("callouts are never a pointer target, on either layout, beside or below", () => {
    for (const [spec, width] of [[TILES, 720], [TILES, 400], [OUTLINE, 720], [OUTLINE, 400]] as const) {
      const svg = renderStatemap(withLabels(spec, ENTRIES), ROWS, { width, medium: "html" });
      const cs = callouts(svg);
      expect(cs).toHaveLength(3);
      for (const g of cs) {
        expect(g.getAttribute("pointer-events")).toBe("none");
        for (const n of g.querySelectorAll("line, circle, text")) expect(n.getAttribute("pointer-events")).toBe("none");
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
    const long = renderStatemap(withLabels(TILES, [{ state: "CA", text: "The most returns filed anywhere" }, { state: "ME", text: "The fewest returns, by far" }]), ROWS, { width: 680, medium: "svg" });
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
    for (const w of widths(600)) expect(w).toBeLessThanOrEqual(120);
    const tall = ["CA", "WA", "OR"].map((state) => ({ state, text: "a\nb\nc\nd\ne\nf\ng\nh\ni" }));
    const plain = renderStatemap(TILES, ROWS, { width: 600, medium: "svg" });
    const grown = renderStatemap(withLabels(TILES, tall), ROWS, { width: 600, medium: "svg" });
    expect(Number(grown.getAttribute("height"))).toBe(3 * 9 * SM_CALLOUT.lineHeight + 2 * SM_CALLOUT.gap);
    expect(Number(grown.getAttribute("height"))).toBeGreaterThan(Number(plain.getAttribute("height")));
    expect(grown.getAttribute("viewBox")).toBe(`0 0 600 ${grown.getAttribute("height")}`);
    expect(Number(grown.querySelector("rect.statemap-tile")!.getAttribute("width"))).toBe(40);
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
