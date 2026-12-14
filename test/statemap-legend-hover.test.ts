// @vitest-environment jsdom
// A state map's legend, live: the stepped bar in the card's legend slot and its linked hover with
// the map (statemap-hover.ts). Pointing at or focusing a segment highlights its class's states and
// dims the rest; pointing at or focusing a state rings its segment. Backs CONFIG-SPEC "statemap"
// "Legend hover".
import { describe, it, expect, afterEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { statemapModel } from "../src/engine/marks/statemap";
import { US_STATES } from "../src/engine/us-states";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

const value2022 = (i: number): number => 250_000 + i * 97_331;
const value2023 = (i: number): number => 260_000 + ((i * 7919) % 51) * 211_009;
const RETURNS: TidyRow[] = US_STATES.flatMap((s, i) => [
  { year: "2022", state: s.name, value: s.abbr === "DC" ? "" : String(value2022(i)), note: "" },
  { year: "2023", state: s.name, value: String(value2023(i)), note: "" },
]) as unknown as TidyRow[];
const year = (y: string): TidyRow[] => RETURNS.filter((r) => r.year === y);

const MAP: ChartSpec = {
  chartType: "statemap",
  title: "Returns filed by state, {year}",
  title_selectors: { year: { column: "year", options: [{ id: "2022" }, { id: "2023" }], default: "2023" } },
  data: "returns.csv",
  map: { columns: { state: "state", value: "value", note: "note" } },
} as unknown as ChartSpec;
const OUTLINE: ChartSpec = { ...MAP, map: { ...MAP.map, layout: "outline", labels: [{ pick: "highest" }] } } as ChartSpec;

function mount(spec: ChartSpec, extra: Record<string, unknown> = {}): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { spec, rows: RETURNS, width: 720, ...extra });
  return host;
}
const svgOf = (host: HTMLElement) => host.querySelector<SVGSVGElement>(".figure-canvas svg.tbl-statemap")!;
const segment = (host: HTMLElement, k: number) =>
  host.querySelector<HTMLElement>(`.figure-legend-slot [data-scale-swatch][data-class="${k}"]`)!;
const noDataSwatch = (host: HTMLElement) => host.querySelector<HTMLElement>(".figure-legend-slot [data-scale-nodata]")!;
const hit = (host: HTMLElement): string[] =>
  [...svgOf(host).querySelectorAll("g.statemap-state.statemap-class-hit")].map((g) => g.getAttribute("data-state")!).sort();
const dimmed = (host: HTMLElement): string[] =>
  [...svgOf(host).querySelectorAll("g.statemap-state.tbl-dimmed")].map((g) => g.getAttribute("data-state")!).sort();
const marked = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>(".figure-legend-slot .is-marked")].map((e) => e.dataset.class ?? "nodata");
const enter = (el: Element) => el.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
const leave = (el: Element) => el.dispatchEvent(new PointerEvent("pointerleave", { clientX: 10, clientY: 10, bubbles: true }));

/** The states of class k under the scale the map draws for `rows`. */
function statesOf(spec: ChartSpec, rows: TidyRow[], k: number | "nodata"): string[] {
  const m = statemapModel(spec, rows);
  return m.states.filter((s) => (s.value == null ? k === "nodata" : m.scale.classOf(s.value) === k)).map((s) => s.abbr).sort();
}
const ALL = US_STATES.map((s) => s.abbr).sort();

describe("statemap legend: one stepped bar", () => {
  it("draws one segment per class, each focusable and named by its range and state count", () => {
    const host = mount(MAP);
    const model = statemapModel(MAP, year("2023"));
    const segs = [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-swatch]")];
    expect(segs).toHaveLength(model.scale.steps.length);
    segs.forEach((el, k) => {
      expect(el.tabIndex).toBe(0);
      const n = statesOf(MAP, year("2023"), k).length;
      expect(el.getAttribute("aria-label")).toMatch(new RegExp(`^\\d[\\d,.]* to \\d[\\d,.]*: ${n} states?$`));
    });
    // A year with a no-data state adds the swatch, named with its count.
    host.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="2022"]')!.click();
    expect(noDataSwatch(host).getAttribute("aria-label")).toBe("No data: 1 state");
  });
});

describe("statemap legend: hover reveals a segment's bounds", () => {
  // Long labels ("$341,000,000,000"), so a narrow card drops some.
  const TAX_ROWS = US_STATES.map((s, i) => ({ state: s.name, tax: s.abbr === "WY" ? "" : String((5 + ((i * 7919) % 51) * 7) * 1_000_000_000) })) as unknown as TidyRow[];
  const TAX: ChartSpec = {
    chartType: "statemap", title: "Individual income tax, by state", data: "inline",
    value_prefix: "$", thousands_separator: true, color_scale: { hue: "violet", classes: 6 },
    map: { columns: { state: "state", value: "tax" } },
  } as unknown as ChartSpec;
  const mountTax = (width: number): HTMLElement => {
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: TAX, rows: TAX_ROWS, width });
    return host;
  };
  const shownPills = (host: HTMLElement): string[] =>
    [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-reveal]")].filter((p) => p.style.display !== "none").map((p) => p.textContent ?? "");
  const resting = (host: HTMLElement): string[] =>
    [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-label]")].filter((n) => n.style.visibility !== "hidden").map((n) => n.textContent ?? "");
  const allLabels = (host: HTMLElement): string[] =>
    [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-label]")].map((n) => n.textContent ?? "");
  const boundsOf = (k: number): string[] => {
    const m = statemapModel(TAX, TAX_ROWS);
    const f = (v: number): string => `$${v.toLocaleString("en-US")}`;
    const b = [m.scale.steps[0]!.from, ...m.scale.breaks, m.scale.steps.at(-1)!.to].map(f);
    return [b[k]!, b[k + 1]!];
  };

  it("pointing at or focusing a segment shows its two bounds, even one the narrow legend dropped; leaving restores", () => {
    const host = mountTax(400);
    const rest = allLabels(host);
    // The narrow legend drops break labels but keeps both ends.
    expect(rest.filter((l) => l !== "No data").length).toBeLessThan(7);
    expect(rest[0]).toBe(boundsOf(0)[0]);
    let revealedDropped = false;
    for (let k = 0; k < 6; k++) {
      enter(segment(host, k));
      expect(shownPills(host), `${k}`).toEqual(boundsOf(k));
      if (boundsOf(k).some((b) => !rest.includes(b))) revealedDropped = true;
      // A resting label that reads as a shown bound is covered by it, so hidden.
      for (const b of boundsOf(k)) expect(resting(host)).not.toContain(b);
      leave(segment(host, k));
      expect(shownPills(host)).toEqual([]);
      expect(resting(host)).toEqual(rest);
    }
    expect(revealedDropped).toBe(true);
    segment(host, 3).dispatchEvent(new FocusEvent("focus"));
    expect(shownPills(host)).toEqual(boundsOf(3));
    segment(host, 3).dispatchEvent(new FocusEvent("blur"));
    expect(shownPills(host)).toEqual([]);
  });

  it("pointing at a state shows its segment's bounds; a no-data state shows none", () => {
    const host = mountTax(400);
    const model = statemapModel(TAX, TAX_ROWS);
    for (const abbr of ["CA", "TX", "VT"]) {
      const s = model.states.find((x) => x.abbr === abbr)!;
      const g = svgOf(host).querySelector(`g[data-state="${abbr}"]`)!;
      enter(g);
      expect(shownPills(host)).toEqual(boundsOf(model.scale.classOf(s.value!)));
      leave(g);
      expect(shownPills(host)).toEqual([]);
    }
    const wy = svgOf(host).querySelector('g[data-state="WY"]')!;
    enter(wy);
    expect(marked(host)).toEqual(["nodata"]);
    expect(shownPills(host)).toEqual([]);
    expect(resting(host)).toEqual(allLabels(host));
  });

  it("focusing a state from the keyboard shows its segment's bounds too", () => {
    const host = mountTax(400);
    const model = statemapModel(TAX, TAX_ROWS);
    const ca = model.states.find((x) => x.abbr === "CA")!;
    const g = svgOf(host).querySelector<SVGGElement>('g[data-state="CA"]')!;
    g.dispatchEvent(new FocusEvent("focus"));
    expect(shownPills(host)).toEqual(boundsOf(model.scale.classOf(ca.value!)));
    g.dispatchEvent(new FocusEvent("blur"));
    expect(shownPills(host)).toEqual([]);
  });

  it("keeps both end labels on a card too narrow for them side by side, reaching past it", () => {
    const host = mountTax(200);
    const labels = allLabels(host).filter((l) => l !== "No data");
    const m = statemapModel(TAX, TAX_ROWS);
    const f = (v: number): string => "$" + v.toLocaleString("en-US");
    expect(labels).toEqual([f(m.scale.steps[0]!.from), f(m.scale.steps.at(-1)!.to)]);
    const block = host.querySelector<HTMLElement>(".figure-legend-slot .tbl-scale-legend-bar")!;
    const blockW = Number.parseFloat(block.style.width);
    expect(blockW).toBeGreaterThan(200);
    // Each segment's revealed bounds stay inside the block, which widens to hold them.
    for (let k = 0; k < 6; k++) {
      enter(segment(host, k));
      const pills = [...host.querySelectorAll<HTMLElement>(".figure-legend-slot [data-scale-reveal]")].filter((p) => p.style.display !== "none");
      expect(pills).toHaveLength(2);
      for (const p of pills) {
        expect(Number.parseFloat(p.style.left)).toBeGreaterThanOrEqual(0);
        expect(Number.parseFloat(p.style.left) + Number.parseFloat(p.style.width), `${k}`).toBeLessThanOrEqual(blockW);
      }
      leave(segment(host, k));
    }
  });

  it("a single class's one label is kept on a card narrower than it", () => {
    const rows = US_STATES.map((s) => ({ state: s.name, tax: "5212200000" })) as unknown as TidyRow[];
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: TAX, rows, width: 60 });
    expect(allLabels(host)).toEqual(["$5,212,200,000"]);
    const block = host.querySelector<HTMLElement>(".figure-legend-slot .tbl-scale-legend-bar")!;
    expect(Number.parseFloat(block.style.width)).toBeGreaterThan(60);
  });

  it("the segments' screen-reader names are unchanged by the reveal", () => {
    const host = mountTax(400);
    const names = (): string[] => [...host.querySelectorAll(".figure-legend-slot [role=img]")].map((e) => e.getAttribute("aria-label")!);
    const before = names();
    expect(before[0]).toMatch(/^\$[\d,]+ to \$[\d,]+: \d+ states?$/);
    enter(segment(host, 2));
    expect(names()).toEqual(before);
    expect(host.querySelectorAll(".figure-legend-slot [data-scale-reveal]:not([aria-hidden=true])")).toHaveLength(0);
  });

  it("the PNG shows the resting labels, as the live legend at the frame's inner width, with no reveal even mid-hover", () => {
    for (const frameW of [480, 640, 1000]) {
      const host = mountTax(frameW - 80);
      enter(segment(host, 1));
      const out = buildExportSvg(TAX, TAX_ROWS, { frame: { width: frameW, height: 800 } });
      const g = out.querySelector<SVGGElement>("g.tbl-scale-legend")!;
      expect(g.querySelector("[data-scale-reveal]")).toBeNull();
      expect([...g.querySelectorAll("text")].map((n) => n.textContent), `${frameW}`).toEqual(allLabels(host));
      document.body.replaceChildren();
    }
    // The default frame, sized from the legend's width: still the same resting labels as live at its inner width.
    const out = buildExportSvg(TAX, TAX_ROWS);
    const frameW = Number(out.getAttribute("width"));
    const g = out.querySelector<SVGGElement>("g.tbl-scale-legend")!;
    expect(Number(g.getAttribute("data-width"))).toBeLessThanOrEqual(frameW - 80);
    const host = mountTax(frameW - 80);
    expect([...g.querySelectorAll("text")].map((n) => n.textContent)).toEqual(allLabels(host));
  });
});

describe("statemap legend: linked hover", () => {
  it("pointing at segment k gives exactly class k's states the highlight and dims every other; leaving restores", () => {
    const host = mount(MAP);
    for (const k of [0, 2, 4]) {
      const want = statesOf(MAP, year("2023"), k);
      expect(want.length).toBeGreaterThan(0);
      enter(segment(host, k));
      expect(hit(host)).toEqual(want);
      expect(dimmed(host)).toEqual(ALL.filter((a) => !want.includes(a)));
      expect(marked(host)).toEqual([String(k)]);
      leave(segment(host, k));
      expect(hit(host)).toEqual([]);
      expect(dimmed(host)).toEqual([]);
      expect(marked(host)).toEqual([]);
    }
  });

  it("focusing a segment from the keyboard does the same; blur restores", () => {
    const host = mount(MAP);
    segment(host, 1).focus();
    expect(document.activeElement).toBe(segment(host, 1));
    expect(hit(host)).toEqual(statesOf(MAP, year("2023"), 1));
    segment(host, 1).blur();
    expect(hit(host)).toEqual([]);
    expect(dimmed(host)).toEqual([]);
  });

  it("a click on a segment is not keyboard focus: the highlight goes when the pointer leaves", () => {
    const host = mount(MAP);
    const seg = segment(host, 2);
    enter(seg);
    seg.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    seg.focus();
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(document.activeElement).toBe(seg);
    leave(seg);
    expect(dimmed(host)).toEqual([]);
    expect(marked(host)).toEqual([]);
  });

  it("pointing at a state rings its segment; leaving clears it", () => {
    const host = mount(MAP);
    const model = statemapModel(MAP, year("2023"));
    for (const abbr of ["CA", "WY", "TX"]) {
      const s = model.states.find((x) => x.abbr === abbr)!;
      const g = svgOf(host).querySelector(`g[data-state="${abbr}"]`)!;
      enter(g);
      expect(marked(host)).toEqual([String(model.scale.classOf(s.value!))]);
      // A state hover dims nothing.
      expect(dimmed(host)).toEqual([]);
      leave(g);
      expect(marked(host)).toEqual([]);
    }
  });

  it("a no-data state rings the no-data swatch, and the swatch highlights the no-data states", () => {
    const host = mount(MAP, { selections: { year: "2022" } });
    const dc = svgOf(host).querySelector('g[data-state="DC"]')!;
    enter(dc);
    expect(marked(host)).toEqual(["nodata"]);
    leave(dc);
    enter(noDataSwatch(host));
    expect(hit(host)).toEqual(["DC"]);
    expect(dimmed(host)).toHaveLength(50);
    leave(noDataSwatch(host));
    expect(dimmed(host)).toEqual([]);
  });

  it("after a year switch the mapping uses that year's breaks", () => {
    const host = mount(MAP);
    host.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="2022"]')!.click();
    const k = 3;
    const want = statesOf(MAP, year("2022"), k);
    expect(want).not.toEqual(statesOf(MAP, year("2023"), k));
    enter(segment(host, k));
    expect(hit(host)).toEqual(want);
    const model = statemapModel(MAP, year("2022"));
    const ca = model.states.find((s) => s.abbr === "CA")!;
    leave(segment(host, k));
    enter(svgOf(host).querySelector('g[data-state="CA"]')!);
    expect(marked(host)).toEqual([String(model.scale.classOf(ca.value!))]);
  });

  it("after a menu option patches the scale, the mapping uses the patched breaks", () => {
    const patched = { breaks: [1_000_000, 3_000_000, 6_000_000] };
    const spec = {
      ...MAP,
      controls: [{ kind: "menu", id: "m", label: "Scale", options: [{ id: "a", label: "Quantile" }, { id: "b", label: "Fixed", patch: { color_scale: patched } }] }],
    } as unknown as ChartSpec;
    const host = mount(spec);
    const wrap = [...host.querySelectorAll<HTMLElement>(".figure-controls .inline-select-wrap")].at(-1)!;
    wrap.querySelector<HTMLButtonElement>(".inline-select")!.click();
    wrap.querySelector<HTMLElement>('li[data-id="b"]')!.click();
    expect(host.querySelectorAll(".figure-legend-slot [data-scale-swatch]")).toHaveLength(4);
    const want = statesOf({ ...MAP, color_scale: patched } as ChartSpec, year("2023"), 1);
    expect(want.length).toBeGreaterThan(0);
    enter(segment(host, 1));
    expect(hit(host)).toEqual(want);
  });

  it("on the outline, a state's abbreviation, offshore label and leader dim with it; callouts never dim", () => {
    const host = mount(OUTLINE);
    const svg = svgOf(host);
    const want = statesOf(OUTLINE, year("2023"), 0);
    enter(segment(host, 0));
    expect(hit(host)).toEqual(want);
    const pieces = [...svg.querySelectorAll<SVGElement>("[data-state]:not(g.statemap-state):not(.statemap-callout):not(.statemap-proxy)")];
    expect(pieces.filter((p) => p.tagName === "text").length).toBeGreaterThan(40);
    // Offshore labels' leaders are among them.
    expect(pieces.filter((p) => p.tagName === "line").length).toBeGreaterThan(0);
    for (const p of pieces) {
      expect(p.classList.contains("tbl-dimmed"), `${p.tagName} ${p.getAttribute("data-state")}`).toBe(!want.includes(p.getAttribute("data-state")!));
    }
    expect(svg.querySelectorAll(".statemap-callout.tbl-dimmed")).toHaveLength(0);
    expect(svg.querySelectorAll(".statemap-callout").length).toBeGreaterThan(0);
    leave(segment(host, 0));
    expect(svg.querySelectorAll(".tbl-dimmed")).toHaveLength(0);
  });

  it("is live only: the PNG export built mid-hover has no highlight, dimming or ring", () => {
    const host = mount(MAP);
    enter(segment(host, 2));
    const out = buildExportSvg(MAP, RETURNS);
    expect(out.querySelector(".tbl-dimmed, .statemap-class-hit, .is-marked")).toBeNull();
    expect(out.querySelectorAll("g.tbl-scale-legend [data-scale-swatch]")).toHaveLength(5);
  });

  it("on the outline, DC's dashed no-data circle drawn over its neighbours dims with it", () => {
    const host = mount(OUTLINE, { selections: { year: "2022" } });
    const dash = svgOf(host).querySelector('circle.statemap-proxy[data-state="DC"]')!;
    expect(dash).not.toBeNull();
    enter(segment(host, 0));
    expect(dash.classList.contains("tbl-dimmed")).toBe(true);
    leave(segment(host, 0));
    enter(noDataSwatch(host));
    expect(dash.classList.contains("tbl-dimmed")).toBe(false);
  });

  it("the live legend is no wider than the card", () => {
    for (const width of [720, 360, 240]) {
      const host = mount(MAP, { width, selections: { year: "2022" } });
      const block = host.querySelector<HTMLElement>(".figure-legend-slot .tbl-scale-legend-bar")!;
      const nd = noDataSwatch(host);
      expect(Number.parseFloat(nd.style.left) + Number.parseFloat(nd.style.width)).toBeLessThanOrEqual(width);
      expect(Number.parseFloat(block.style.width)).toBeGreaterThan(0);
      document.body.replaceChildren();
    }
  });

  it("with legend: false the map hovers as before and nothing is linked", () => {
    const host = mount({ ...MAP, legend: false } as ChartSpec);
    const g = svgOf(host).querySelector('g[data-state="CA"]')!;
    enter(g);
    expect(svgOf(host).querySelector("rect.statemap-ring")).not.toBeNull();
    expect(svgOf(host).querySelectorAll(".tbl-dimmed")).toHaveLength(0);
  });
});
