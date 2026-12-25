// @vitest-environment jsdom
//
// A dumbbell of three or more series stands its gap labels outside the plot, under a header naming the
// pair they measure: a column right of a horizontal plot, a row over a vertical one. Two series keep
// the labels among the dots (dumbbell-gap-label.test.ts).
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { translateOf } from "./helpers/geometry";

const SPEC = {
  chartType: "dumbbell", title: "t", data: "d.csv", xAxisType: "categorical",
  columns: { x: "g", series: "s", value: "v" }, gap_annotation: true,
} as unknown as ChartSpec;
const spec = (extra: object): ChartSpec => ({ ...SPEC, ...extra }) as ChartSpec;
const tidy = (o: Record<string, Record<string, number>>, extra: object = {}): TidyRow[] =>
  Object.entries(o).flatMap(([g, s]) => Object.entries(s).map(([k, v]) => ({ g, s: k, v: String(v), ...extra }))) as unknown as TidyRow[];
const THREE = tidy({ North: { A: 12, B: 30, C: 20 }, South: { A: 22, B: 18, C: 25 }, East: { A: 5, B: 41, C: 30 }, West: { A: 27, B: 35, C: 31 } });
const TWO = THREE.filter((r) => (r as Record<string, string>).s !== "C");
const VERTICAL = { orientation: "vertical" };

const at = (el: Element, root: Element): [number, number] => {
  let [x, y] = [0, 0];
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    const t = translateOf(n);
    x += t[0]; y += t[1];
  }
  return [x, y];
};
const read = (svg: Element) => {
  const n = (k: string) => Number(svg.getAttribute(k));
  return {
    width: n("width"),
    right: n("width") - n("data-margin-right"),
    top: n("data-margin-top"),
    labels: [...svg.querySelectorAll("g.tbl-dumbbell-gap text")].map((t) => ({ text: t.textContent, x: at(t, svg)[0], y: at(t, svg)[1], w: 0 })),
    header: [...svg.querySelectorAll("g.tbl-dumbbell-gap-header text")].map((t) => [...(t.querySelectorAll("tspan").length ? t.querySelectorAll("tspan") : [t])].map((l) => l.textContent).join(" ")),
    dots: [...svg.querySelectorAll('g[aria-label="dot"] circle')].map((c) => ({
      cat: c.getAttribute("data-category"), x: at(c, svg)[0] + Number(c.getAttribute("cx")), y: at(c, svg)[1] + Number(c.getAttribute("cy")),
    })),
  };
};
const live = (s: ChartSpec, rows: TidyRow[], width = 640) => read(renderChart(s, rows, { width, height: 300, document }).svg);
const png = (s: ChartSpec, rows: TidyRow[]) => read(buildExportSvg(s, rows, {}).querySelector("svg[data-margin-right]")!);
const rowsOf = (d: ReturnType<typeof read>["dots"], k: "x" | "y") => [...new Set(d.map((p) => +p[k].toFixed(2)))].sort((a, b) => a - b);

describe.each([["live", live], ["export", png]] as const)("three series, horizontal, %s", (_, draw) => {
  it("every label is right of the plot, on its row, under one header", () => {
    const c = draw(SPEC, THREE);
    expect(c.header).toEqual(["Gap, A to B"]);
    expect(c.labels.map((l) => l.text)).toEqual(["Δ18.0", "Δ4.0", "Δ36.0", "Δ8.0"]);
    for (const l of c.labels) expect(l.x).toBeGreaterThan(c.right + 16);
    expect(c.labels.map((l) => +l.y.toFixed(2))).toEqual(rowsOf(c.dots, "y"));
    expect(Math.max(...c.dots.map((d) => d.x))).toBeLessThanOrEqual(c.right);
  });
  it("two series keep the labels in the plot, with no header and the usual margin", () => {
    const c = draw(SPEC, TWO);
    expect(c.header).toEqual([]);
    expect(c.width - c.right).toBe(16);
    for (const l of c.labels) expect(l.x).toBeLessThan(c.right);
  });
});

describe("what the header and the labels say", () => {
  it("names the pair by display label, in the order the spec gives it", () => {
    expect(live(spec({ gap_annotation: { series_a: "C", series_b: "A" }, series_labels: { C: "Collected", A: "Law" } }), THREE).header).toEqual(["Gap, Collected to Law"]);
    expect(live(spec({ series_order: ["C", "A", "B"] }), THREE).header).toEqual(["Gap, C to A"]);
  });
  it("two equal values print a zero, and a row missing one of the pair prints nothing", () => {
    const rows = tidy({ North: { A: 5, B: 5, C: 9 }, South: { A: 4, C: 7 }, East: { A: 2, B: 3, C: 4 } });
    expect(live(SPEC, rows).labels.map((l) => l.text)).toEqual(["Δ0.0", "Δ1.0"]);
  });
  it("sections: one header, and the column holds every section's rows", () => {
    const rows = THREE.map((r, i) => ({ ...r, sec: i < 6 ? "One" : "Two" })) as unknown as TidyRow[];
    const c = live(spec({ columns: { x: "g", series: "s", value: "v", section: "sec" } }), rows);
    expect(c.header).toEqual(["Gap, A to B"]);
    expect(c.labels.map((l) => +l.y.toFixed(2))).toEqual(rowsOf(c.dots, "y"));
  });
});

describe("row height", () => {
  const long = spec({ series_labels: { A: "Current law as enacted", B: "Collected after behavior" } });
  const many = tidy(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`G${i}`, { A: i % 7, B: 9 + (i % 5), C: 5 }])));
  const pitch = (c: ReturnType<typeof read>) => { const y = rowsOf(c.dots, "y"); return +(y[1]! - y[0]!).toFixed(2); };
  it.each([["few rows", THREE], ["many rows", many]])("a header of several lines adds height and takes none from the rows (%s)", (_, rows) => {
    expect(png(long, rows).top).toBeGreaterThan(png(SPEC, rows).top);
    expect(pitch(png(long, rows))).toBe(pitch(png(SPEC, rows)));
  });
  it("fitted rows still compress to 16px", () => {
    const svg = buildExportSvg(long, many, { frame: { width: 640, height: 300, fitRows: true } }).querySelector("svg[data-margin-right]")!;
    expect(pitch(read(svg))).toBe(16);
  });
});

describe.each([["live", live], ["export", png]] as const)("three series, vertical, %s", (_, draw) => {
  it("every label is over the plot, above its own column", () => {
    const c = draw(spec(VERTICAL), THREE);
    expect(c.header).toEqual(["Gap, A to B"]);
    expect(c.labels.map((l) => +l.x.toFixed(1))).toEqual(rowsOf(c.dots, "x").map((x) => +x.toFixed(1)));
    for (const l of c.labels) expect(l.y).toBeLessThan(c.top - 16); // clear of the top tick label
    expect(new Set(c.labels.map((l) => l.y)).size).toBe(1);
    expect(Math.min(...c.dots.map((d) => d.y))).toBeGreaterThanOrEqual(c.top);
  });
});

describe("vertical, crowded", () => {
  const nine = tidy(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`G${i}`, { A: 10, B: 14, C: 12 }])));
  it("labels wider than their columns take a second line", () => {
    expect(new Set(live(spec(VERTICAL), nine, 640).labels.map((l) => l.y)).size).toBe(1);
    const c = live(spec({ ...VERTICAL, value_format: { suffix: "pp" } }), nine, 360);
    const lines = new Set(c.labels.map((l) => l.y));
    expect(lines.size).toBe(2);
    for (const y of lines) {
      const xs = c.labels.filter((l) => l.y === y).map((l) => l.x);
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(40);
    }
  });
  it("min_plot_height counts the plot, not the lines over it", () => {
    const h = 400;
    const svg = buildExportSvg(spec({ ...VERTICAL, min_plot_height: h }), THREE, { frame: { width: 640, height: 300 } }).querySelector("svg[data-margin-right]")!;
    const n = (k: string) => Number(svg.getAttribute(k));
    expect(n("height") - n("data-margin-top") - n("data-margin-bottom")).toBeGreaterThanOrEqual(h);
  });
});

describe("small multiples", () => {
  const cols = { ...VERTICAL, columns: { x: "g", series: "s", value: "v", facet: "p" }, value_format: { suffix: "pp" } };
  const crowd = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`G${i}`, { A: 10, B: 14, C: 12 }]));
  const rows = [...tidy({ G0: { A: 1, B: 2 }, G1: { A: 3, B: 5 } }, { p: "two series" }), ...tidy(crowd, { p: "crowded" }), ...tidy({ G0: { C: 4 } }, { p: "no pair" })];
  it.each(["shared", "per-pane"])("%s: every pane keeps the same lines, so the plots align, and a pane of two series labels like the rest", (mode) => {
    const panes = renderFigure(spec({ ...cols, small_multiples: { columns: 3, mode } }), rows, { width: 300, gridWidth: 900, height: 320, document }).panes.map((p) => read(p.svg!));
    expect(new Set(panes.map((p) => p.top)).size).toBe(1);
    expect(panes.map((p) => p.header)).toEqual([["Gap, A to B"], ["Gap, A to B"], []]);
    expect(new Set(panes[1]!.labels.map((l) => l.y)).size).toBeGreaterThan(1);
    for (const p of panes) for (const l of p.labels) expect(l.y).toBeLessThan(p.top - 16);
  });
});

describe("callouts", () => {
  it.each([["horizontal", {}], ["vertical", VERTICAL]])("%s: a callout stays inside the plot, off the gap labels", (_, o) => {
    const s = spec({ ...o, annotations: { points: [{ x: "East", y: 41, label: "The widest gap of all" }] } });
    const svg = renderChart(s, THREE, { width: 640, height: 300, document }).svg;
    const c = read(svg);
    const t = [...svg.querySelectorAll("text")].find((e) => /widest/.test(e.textContent ?? ""))!;
    const [x, y] = at(t, svg);
    expect(y).toBeGreaterThan(c.top);
    expect(x).toBeLessThan(c.right);
  });
});
