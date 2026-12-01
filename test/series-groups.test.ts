// @vitest-environment jsdom
//
// `series_groups` (line and scatter charts): many series collapse into one legend row and draw in one
// colour (default `annotationDim`) beneath every ungrouped series. `rest` takes every series no other
// group lists and that has no `series_colors` entry. Members take no palette or ramp position, the
// hover card keeps a row per member, and the PNG export draws the group row and no member rows.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { buildColorMap } from "../src/engine/color-map";
import { rampScale, resolveColor, tblColorScale } from "../src/engine/palette";
import { resolveTooltipIcons } from "../src/engine/icon";
import { resolveSeriesGroups, GROUP_KEY_PATTERN, groupKey } from "../src/spec/series-groups";
import { validateSpec, validateChart } from "../src/spec/validate";
import { TBL } from "../src/engine/theme";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const DIM = TBL.color.annotationDim.toLowerCase();
const BASE = tblColorScale(2).map((c) => c.toLowerCase());
const BLACK = resolveColor("black")!.toLowerCase();
const AMBER = resolveColor("amber")!.toLowerCase();

const YEARS = ["2020", "2021", "2022"];
const INDUSTRIES = Array.from({ length: 19 }, (_, i) => `ind${String(i + 1).padStart(2, "0")}`);
const rowsOf = (series: string[], extra: Record<string, string> = {}): TidyRow[] =>
  series.flatMap((s, si) => YEARS.map((time, i) => ({ time, series: s, value: String(si + i + 1), ...extra }))) as unknown as TidyRow[];

const line = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "line",
    title: "t",
    data: "d.csv",
    xAxisType: "numeric",
    columns: { x: "time", value: "value", series: "series" },
    ...extra,
  }) as unknown as ChartSpec;
const scatter = (extra: Record<string, unknown> = {}): ChartSpec => line({ chartType: "scatter", ...extra });

/** The jolts "gray" figure: 19 industries in a `rest` group behind an Overall line kept out of
 *  `rest` by its `series_colors` entry. Overall is listed first in the data. */
const JOLTS_ROWS = rowsOf(["Overall", ...INDUSTRIES]);
const JOLTS = (extra: Record<string, unknown> = {}): ChartSpec =>
  line({
    series_colors: { Overall: "black" },
    series_groups: [{ label: "Industries", series: "rest" }],
    ...extra,
  });

const linePaths = (svg: Element): Element[] => [...svg.querySelectorAll('g[aria-label="line"] path[data-series]')];
const strokeOf = (p: Element): string =>
  (p.getAttribute("stroke") ?? p.closest('g[aria-label="line"]')?.getAttribute("stroke") ?? "").toLowerCase();
const strokeWidthOf = (p: Element): string | null =>
  p.getAttribute("stroke-width") ?? p.closest('g[aria-label="line"]')?.getAttribute("stroke-width") ?? null;
const strokes = (svg: Element): Map<string, string> =>
  new Map(linePaths(svg).map((p) => [p.getAttribute("data-series")!, strokeOf(p)]));
/** A legend icon primitive's stroke: icon.ts writes it into the `style` attribute. */
const iconStroke = (el: Element | null | undefined): string | undefined =>
  /stroke:([^;]+)/.exec(el?.getAttribute("style") ?? "")?.[1]?.toLowerCase();
const pathOrder = (svg: Element): string[] => linePaths(svg).map((p) => p.getAttribute("data-series")!);

describe("resolveSeriesGroups", () => {
  it("rest takes every series no group lists and with no series_colors entry", () => {
    const spec = line({
      series_colors: { O: "black" },
      series_groups: [{ label: "A", series: ["x", "y"] }, { label: "R", series: "rest" }],
    });
    const m = resolveSeriesGroups(spec, ["O", "x", "p", "y", "q"]);
    expect([...m.entries()]).toEqual([["x", 0], ["p", 1], ["y", 0], ["q", 1]]);
  });

  it("only the given series are members; no series_groups gives an empty map", () => {
    const spec = line({ series_groups: [{ label: "A", series: ["x", "gone"] }] });
    expect([...resolveSeriesGroups(spec, ["x", "z"]).entries()]).toEqual([["x", 0]]);
    expect(resolveSeriesGroups(line(), ["x"]).size).toBe(0);
  });

  it("the group key is group:<index>, matched by GROUP_KEY_PATTERN", () => {
    expect(groupKey(3)).toBe("group:3");
    expect(GROUP_KEY_PATTERN.test("group:12")).toBe(true);
    expect(GROUP_KEY_PATTERN.test("group:a")).toBe(false);
    expect(GROUP_KEY_PATTERN.test("xgroup:1")).toBe(false);
  });
});

describe("series_groups: colours", () => {
  it("the default group colour is the structural annotationDim grey, #BBBBBB", () => {
    expect(TBL.color.annotationDim).toBe("#BBBBBB");
  });

  it("members share group colour: every member stroke is annotationDim; Overall keeps its series_colors black", () => {
    const { svg } = renderChart(JOLTS(), JOLTS_ROWS);
    const s = strokes(svg);
    expect(s.size).toBe(20);
    for (const ind of INDUSTRIES) expect(s.get(ind), ind).toBe(DIM);
    expect(s.get("Overall")).toBe(BLACK);
  });

  it("ungrouped series keep first palette slots: two ungrouped series after 10 listed members get BASE[0], BASE[1]", () => {
    const members = INDUSTRIES.slice(0, 10);
    const { svg, colors } = renderChart(
      line({ series_groups: [{ label: "M", series: members }] }),
      rowsOf([...members, "U1", "U2"]),
    );
    const s = strokes(svg);
    expect(s.get("U1")).toBe(BASE[0]);
    expect(s.get("U2")).toBe(BASE[1]);
    for (const m of members) expect(s.get(m)).toBe(DIM);
    expect(colors.get("U1")!.toLowerCase()).toBe(BASE[0]);
  });

  it("a group colour resolves through the palette like series_colors", () => {
    const { svg } = renderChart(
      line({ series_groups: [{ label: "A", series: ["x", "y"], color: "amber" }] }),
      rowsOf(["x", "y", "U"]),
    );
    const s = strokes(svg);
    expect(s.get("x")).toBe(AMBER);
    expect(s.get("y")).toBe(AMBER);
    expect(s.get("U")).toBe(BASE[0]);
  });

  it("explicit + rest: A takes amber, Rest takes annotationDim, an ungrouped series_colors series keeps its colour", () => {
    const spec = line({
      series_colors: { O: "black" },
      series_groups: [{ label: "A", series: ["x", "y"], color: "amber" }, { label: "Rest", series: "rest" }],
    });
    const { svg, legendItems } = renderChart(spec, rowsOf(["O", "x", "p", "y", "q"]));
    const s = strokes(svg);
    expect(Object.fromEntries(s)).toEqual({ x: AMBER, y: AMBER, p: DIM, q: DIM, O: BLACK });
    expect(legendItems!.map((r) => [r.series, r.label, r.members ?? null])).toEqual([
      ["O", "O", null],
      ["group:0", "A", ["x", "y"]],
      ["group:1", "Rest", ["p", "q"]],
    ]);
  });

  it("ramp + group: members take no ramp position", () => {
    const { svg } = renderChart(
      line({ series_ramp: "blue", series_groups: [{ label: "G", series: ["m1", "m2", "m3", "m4"] }] }),
      rowsOf(["m1", "a", "m2", "b", "m3", "c", "m4"]),
    );
    const s = strokes(svg);
    expect([s.get("a"), s.get("b"), s.get("c")]).toEqual(rampScale("blue", 3).map((c) => c.toLowerCase()));
    for (const m of ["m1", "m2", "m3", "m4"]) expect(s.get(m)).toBe(DIM);
  });

  it("buildColorMap: groups given ⇒ members take the group colour; positions count only the rest", () => {
    const groups = new Map([["m", "#123456"]]);
    const m = buildColorMap(["m", "a", "b"], undefined, undefined, { groups });
    expect([...m.entries()]).toEqual([["m", "#123456"], ["a", tblColorScale(2)[0]], ["b", tblColorScale(2)[1]]]);
    // With a figure's palette order too.
    const fig = buildColorMap(["b"], undefined, ["m", "a", "b"], { groups });
    expect(fig.get("b")).toBe(tblColorScale(2)[1]);
  });

  it("buildColorMap: no groups (or an empty map) is the unchanged palette", () => {
    const names = ["a", "b", "c"];
    const plain = buildColorMap(names);
    expect(buildColorMap(names, undefined, undefined, { groups: new Map() })).toEqual(plain);
    expect(buildColorMap(names, undefined, undefined, { groups: undefined })).toEqual(plain);
  });
});

describe("series_groups: legend", () => {
  it("legend collapses: [Overall, Industries] with 19 members, a line swatch in the group colour", () => {
    const { legendItems } = renderChart(JOLTS(), JOLTS_ROWS);
    expect(legendItems!.map((r) => r.label)).toEqual(["Overall", "Industries"]);
    const g = legendItems![1]!;
    expect(g.series).toBe("group:0");
    expect(g.members).toEqual(INDUSTRIES);
    expect(g.markerShape).toBe("line");
    expect(g.color!.toLowerCase()).toBe(DIM);
    expect(legendItems![0]!.members).toBeUndefined();
  });

  it("the group row comes after every ungrouped row, whatever the data order", () => {
    const { legendItems } = renderChart(
      line({ series_groups: [{ label: "G", series: ["m1", "m2"] }] }),
      rowsOf(["m1", "a", "m2", "b"]),
    );
    expect(legendItems!.map((r) => r.series)).toEqual(["a", "b", "group:0"]);
  });

  it("member labels come from series_labels in the hover-card key rows, one row per member, in the group colour", () => {
    const { legendItems, seriesKeyRows } = renderChart(JOLTS({ series_labels: { ind01: "Mining" } }), JOLTS_ROWS);
    expect(seriesKeyRows.length).toBe(20);
    expect(seriesKeyRows.find((r) => r.series === "ind01")!.label).toBe("Mining");
    const icons = resolveTooltipIcons({ legendItems, keyRows: seriesKeyRows });
    for (const ind of INDUSTRIES) expect(icons.get(ind)!.color!.toLowerCase(), ind).toBe(DIM);
    expect(icons.has("group:0")).toBe(true);
  });

  it("empty group dropped: a group whose members are absent from the rows gets no legend row", () => {
    const { legendItems } = renderChart(
      line({ series_groups: [{ label: "Gone", series: ["zz"] }, { label: "Here", series: ["a"] }] }),
      rowsOf(["a", "b", "c"]),
    );
    expect(legendItems!.map((r) => r.series)).toEqual(["b", "c", "group:1"]);
  });

  it("a group whose members series_order leaves out gets no legend row", () => {
    const { legendItems } = renderChart(
      line({ series_order: ["a", "b"], series_groups: [{ label: "G", series: ["c"] }] }),
      rowsOf(["a", "b", "c"]),
    );
    expect(legendItems!.map((r) => r.series)).toEqual(["a", "b"]);
  });

  it("a rest group with nothing left to take gets no legend row", () => {
    const { legendItems } = renderChart(
      line({ series_colors: { a: "black" }, series_groups: [{ label: "G", series: ["b"] }, { label: "R", series: "rest" }] }),
      rowsOf(["a", "b"]),
    );
    expect(legendItems!.map((r) => r.series)).toEqual(["a", "group:0"]);
  });

  it("legendKey hook: a group row passes series group:<index>, live and in the export", () => {
    const seen: Array<[string, string]> = [];
    buildExportSvg(JOLTS(), JOLTS_ROWS, {
      hooks: { legendKey: (ctx) => { seen.push([ctx.series, ctx.medium]); return null; } },
    });
    expect(seen).toEqual([["Overall", "svg"], ["group:0", "svg"]]);
  });

  it("live legend renders the group row as a button keyed group:0 with a line swatch", async () => {
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    const seen: string[] = [];
    mountChart(host, {
      spec: JOLTS(),
      rows: JOLTS_ROWS,
      width: 720,
      hooks: { legendKey: (ctx) => { if (ctx.medium === "html") seen.push(ctx.series); return null; } },
    });
    const rows = [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => [b.dataset.series, b.textContent]);
    expect(rows).toEqual([["Overall", "Overall"], ["group:0", "Industries"]]);
    const swatch = host.querySelector('.tbl-legend-item[data-series="group:0"] .tbl-legend-swatch line');
    expect(iconStroke(swatch)).toBe(DIM);
    expect(seen).toEqual(["Overall", "group:0"]);
    document.body.innerHTML = "";
  });

  it("a right-hand legend lists the rows in reverse, so the group row comes first, live and in the export", async () => {
    const spec = line({ legendPosition: "right", series_groups: [{ label: "G", series: ["m1", "m2"] }] });
    const rows = rowsOf(["a", "m1", "b", "m2"]);
    const labels = ["a", "b", "G"];
    const svg = buildExportSvg(spec, rows);
    const exported = [...svg.querySelectorAll("text")]
      .filter((t) => !t.closest("svg.tblchart") && labels.includes(t.textContent ?? ""))
      .map((t) => t.textContent);
    expect(exported).toEqual(["G", "b", "a"]);
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec, rows, width: 900 });
    expect([...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.dataset.series)).toEqual(["group:0", "b", "a"]);
    document.body.innerHTML = "";
  });

  it("export legend has the group row and no per-member rows", () => {
    const svg = buildExportSvg(JOLTS(), JOLTS_ROWS);
    const legendTexts = [...svg.querySelectorAll("text")]
      .filter((t) => !t.closest("svg.tblchart"))
      .map((t) => t.textContent);
    expect(legendTexts).toContain("Industries");
    expect(legendTexts).toContain("Overall");
    for (const ind of INDUSTRIES) expect(legendTexts).not.toContain(ind);
    const icons = [...svg.querySelectorAll("g.tbl-icon")].filter((g) => !g.closest("svg.tblchart"));
    expect(icons.length).toBe(2);
    expect(iconStroke(icons[1]!.querySelector("line"))).toBe(DIM);
    // And the chart itself, re-rendered for the export, paints the members in the group colour.
    const chart = svg.querySelector("svg.tblchart")!;
    expect(strokes(chart).get("ind05")).toBe(DIM);
  });
});

describe("series_groups: draw order", () => {
  it("the CONFIG-SPEC example: industries grey behind a bold black Overall, legend [Overall, Industries]", () => {
    const { svg, legendItems } = renderChart(JOLTS({ series_styles: { Overall: { bold: true } } }), JOLTS_ROWS);
    expect(legendItems!.map((r) => r.label)).toEqual(["Overall", "Industries"]);
    const overall = linePaths(svg).at(-1)!;
    expect(overall.getAttribute("data-series")).toBe("Overall");
    expect(strokeOf(overall)).toBe(BLACK);
    expect(strokeWidthOf(overall)).toBe("3");
    for (const ind of INDUSTRIES) expect(strokes(svg).get(ind)).toBe(DIM);
  });

  it("members drawn beneath: every member path precedes Overall's path", () => {
    // Overall listed LAST in the data too, so the order is not the data order.
    const { svg } = renderChart(JOLTS(), rowsOf([...INDUSTRIES.slice(0, 5), "Overall", ...INDUSTRIES.slice(5)]));
    const order = pathOrder(svg);
    expect(order[order.length - 1]).toBe("Overall");
    expect(order.length).toBe(20);
  });

  it("members beneath even when Overall comes first in the data", () => {
    const order = pathOrder(renderChart(JOLTS(), JOLTS_ROWS).svg);
    expect(order).toEqual([...INDUSTRIES, "Overall"]);
  });

  it("bold member: drawn 3px in the group colour, above the non-bold members and beneath every ungrouped series", () => {
    const spec = line({
      series_styles: { m2: { bold: true }, U2: { bold: true } },
      series_groups: [{ label: "G", series: ["m1", "m2", "m3"] }],
    });
    const { svg } = renderChart(spec, rowsOf(["U1", "m1", "m2", "U2", "m3"]));
    // R2: members (non-bold, then bold), ungrouped non-bold, ungrouped bold.
    expect(pathOrder(svg)).toEqual(["m1", "m3", "m2", "U1", "U2"]);
    const m2 = linePaths(svg).find((p) => p.getAttribute("data-series") === "m2")!;
    expect(strokeWidthOf(m2)).toBe("3");
    expect(strokeOf(m2)).toBe(DIM);
  });

  it("a dashed member is still drawn dashed, beneath the ungrouped series", () => {
    const spec = line({
      series_styles: { m1: { dashed: true } },
      series_groups: [{ label: "G", series: ["m1", "m2"] }],
    });
    const { svg } = renderChart(spec, rowsOf(["U", "m1", "m2"]));
    expect(pathOrder(svg)).toEqual(["m1", "m2", "U"]);
    const m1 = linePaths(svg)[0]!;
    expect(m1.getAttribute("stroke-dasharray") ?? m1.closest("g")!.getAttribute("stroke-dasharray")).toBe(TBL.dashArray);
  });

  it("points: member dots are drawn before the ungrouped series' dots", () => {
    const { svg } = renderChart(JOLTS({ points: true }), JOLTS_ROWS);
    const dots = [...svg.querySelectorAll('g[aria-label="dot"] [data-series]')].map((d) => d.getAttribute("data-series"));
    expect(dots.length).toBe(60);
    expect(dots.slice(-3)).toEqual(["Overall", "Overall", "Overall"]);
  });
});

describe("series_groups: scatter", () => {
  const SC_ROWS = rowsOf(["a", "b", "m1", "m2"]);
  const SPEC = scatter({ series_groups: [{ label: "Others", series: ["m1", "m2"] }] });

  it("scatter group: member dots in the group colour, drawn first; the legend row is a point swatch", () => {
    const { svg, legendItems } = renderChart(SPEC, SC_ROWS);
    const dots = [...svg.querySelectorAll('g[aria-label="dot"] circle[data-series]')];
    expect(dots.length).toBe(12);
    const series = dots.map((d) => d.getAttribute("data-series"));
    expect(series.slice(0, 6).every((s) => s === "m1" || s === "m2")).toBe(true);
    for (const d of dots) {
      const s = d.getAttribute("data-series")!;
      const fill = d.getAttribute("fill")!.toLowerCase();
      if (s.startsWith("m")) expect(fill, s).toBe(DIM);
      else expect(fill).toBe(BASE[s === "a" ? 0 : 1]);
    }
    expect(legendItems!.map((r) => [r.series, r.markerShape])).toEqual([
      ["a", "point"],
      ["b", "point"],
      ["group:0", "point"],
    ]);
    expect(legendItems!.at(-1)!.color!.toLowerCase()).toBe(DIM);
  });

  it("scatter with the shape channel on the series: the group row is a plain circle", () => {
    const { legendItems } = renderChart(
      scatter({ columns: { x: "time", value: "value", series: "series", shape: "series" }, series_groups: [{ label: "Others", series: ["m1", "m2"] }] }),
      SC_ROWS,
    );
    const g = legendItems!.find((r) => r.series === "group:0")!;
    expect([g.markerShape, g.markerSymbol]).toEqual(["point", "circle"]);
  });

  it("scatter with a separate shape channel: the group row is a chip, like the series rows", () => {
    const rows = rowsOf(["a", "b", "m1", "m2"]).map((r, i) => ({ ...r, kind: i % 2 ? "k1" : "k2" })) as unknown as TidyRow[];
    const { legendItems } = renderChart(
      scatter({ columns: { x: "time", value: "value", series: "series", shape: "kind" }, series_groups: [{ label: "Others", series: ["m1", "m2"] }] }),
      rows,
    );
    expect(legendItems!.map((r) => [r.series, r.markerShape])).toEqual([
      ["a", "chip"],
      ["b", "chip"],
      ["group:0", "chip"],
    ]);
    expect(legendItems!.at(-1)!.color!.toLowerCase()).toBe(DIM);
  });

  it("scatter export legend: one point row for the group", () => {
    const svg = buildExportSvg(SPEC, SC_ROWS);
    const legendTexts = [...svg.querySelectorAll("text")].filter((t) => !t.closest("svg.tblchart")).map((t) => t.textContent);
    expect(legendTexts).toContain("Others");
    expect(legendTexts).not.toContain("m1");
  });
});

describe("series_groups: small multiples", () => {
  const rows = (["P", "Q"] as const).flatMap((pane) =>
    rowsOf(pane === "P" ? ["Overall", "a", "b", "c"] : ["Overall", "b", "c"], { pane }),
  );
  const spec = line({
    columns: { x: "time", value: "value", series: "series", facet: "pane" },
    small_multiples: { columns: 2 },
    series_groups: [{ label: "Sectors", series: ["a", "b", "c"] }],
  });

  it("group row in the figure legend; members in the group colour in every pane; Overall BASE[0] in both", () => {
    const fig = renderFigure(spec, rows);
    expect(fig.legendItems!.map((r) => [r.series, r.members ?? null])).toEqual([
      ["Overall", null],
      ["group:0", ["a", "b", "c"]],
    ]);
    for (const pane of fig.panes) {
      const s = strokes(pane.svg!);
      expect(s.get("Overall")).toBe(BASE[0]);
      for (const m of ["a", "b", "c"]) if (s.has(m)) expect(s.get(m)).toBe(DIM);
      expect(pathOrder(pane.svg!).at(-1)).toBe("Overall");
    }
  });

  it("the figure's PNG export shows the group row and no member rows", () => {
    const svg = buildExportSvg(spec, rows);
    const legendTexts = [...svg.querySelectorAll("text")].filter((t) => !t.closest('svg[class*="tblchart"]')).map((t) => t.textContent);
    expect(legendTexts).toContain("Sectors");
    expect(legendTexts.filter((t) => t === "a" || t === "b" || t === "c")).toEqual([]);
  });
});

describe("series_groups: one member present", () => {
  const RED = resolveColor("red")!.toLowerCase();
  const ONE = rowsOf(["a"]);
  const GROUPED = (extra: Record<string, unknown> = {}): ChartSpec =>
    line({ series_groups: [{ label: "Industries", series: "rest" }], ...extra });
  const exportedLabels = (svg: Element): Array<string | null> =>
    [...svg.querySelectorAll("text")].filter((t) => !t.closest('svg[class*="tblchart"]')).map((t) => t.textContent);

  it("a lone member keeps its group's legend row, line and scatter, live and in the export", async () => {
    for (const spec of [GROUPED(), scatter({ series_groups: [{ label: "Industries", series: "rest" }] })]) {
      const { legendItems } = renderChart(spec, ONE);
      expect(legendItems!.map((r) => [r.series, r.label, r.members])).toEqual([["group:0", "Industries", ["a"]]]);
      expect(exportedLabels(buildExportSvg(spec, ONE))).toContain("Industries");
    }
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: GROUPED(), rows: ONE, width: 720 });
    expect([...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((b) => b.dataset.series)).toEqual(["group:0"]);
    document.body.innerHTML = "";
  });

  it("CONFIG-SPEC annotation legend: a lone grouped series with a keyed annotation keeps its group row beside the annotation row", () => {
    const annotations = { yAxis: [{ y: 2, label: "Threshold", legend: true }] };
    const spec = GROUPED({ annotations });
    expect(renderChart(spec, ONE).legendItems!.map((r) => r.label)).toEqual(["Industries", "Threshold"]);
    const labels = exportedLabels(buildExportSvg(spec, ONE));
    expect(labels).toContain("Industries");
    expect(labels).toContain("Threshold");
    // Control: the same series ungrouped gets a legend of the annotation row alone.
    expect(renderChart(line({ annotations }), ONE).legendItems!.map((r) => r.label)).toEqual(["Threshold"]);
  });

  it("a lone ungrouped series still draws no legend (unchanged)", () => {
    expect(renderChart(line(), ONE).legendItems).toBeNull();
  });

  it("a figure that resolves to one member keeps the group row, in the figure legend and its export", () => {
    const rows = (["P", "Q"] as const).flatMap((pane) => rowsOf(["a"], { pane }));
    const spec = GROUPED({ columns: { x: "time", value: "value", series: "series", facet: "pane" }, small_multiples: { columns: 2 } });
    expect(renderFigure(spec, rows).legendItems!.map((r) => r.series)).toEqual(["group:0"]);
    expect(exportedLabels(buildExportSvg(spec, rows))).toContain("Industries");
  });

  const SELECTOR = { k: { options: [{ id: "x", label: "X", color: "red" }, { id: "y", label: "Y" }] } };

  it("the title-selector accent never recolours a lone group member: standalone, live and export", async () => {
    const spec = GROUPED({ title: "t {k}", title_selectors: SELECTOR });
    const r = renderChart(spec, ONE, { accentColor: resolveColor("red")! });
    expect(strokes(r.svg).get("a")).toBe(DIM);
    expect(r.legendItems![0]!.color!.toLowerCase()).toBe(DIM);
    const ex = buildExportSvg(spec, ONE, { selections: { k: "x" } });
    expect(strokes(ex.querySelector("svg.tblchart")!).get("a")).toBe(DIM);
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec, rows: ONE, width: 720 });
    expect(strokes(host.querySelector(".figure-canvas svg")!).get("a")).toBe(DIM);
    expect(iconStroke(host.querySelector('.tbl-legend-item[data-series="group:0"] .tbl-legend-swatch line'))).toBe(DIM);
    document.body.innerHTML = "";
  });

  it("control: the accent still recolours a lone ungrouped series", () => {
    const spec = line({ title: "t {k}", title_selectors: SELECTOR });
    expect(strokes(renderChart(spec, ONE, { accentColor: resolveColor("red")! }).svg).get("a")).toBe(RED);
  });

  it("the accent never recolours group members in single-series panes: figure, live and export", async () => {
    const rows = [...rowsOf(["a"], { pane: "P" }), ...rowsOf(["b"], { pane: "Q" })];
    const spec = GROUPED({
      title: "t {k}",
      title_selectors: SELECTOR,
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2 },
    });
    const fig = renderFigure(spec, rows, { accentColor: resolveColor("red")! });
    expect(fig.legendItems!.map((r) => [r.series, r.color!.toLowerCase()])).toEqual([["group:0", DIM]]);
    for (const pane of fig.panes) for (const c of strokes(pane.svg!).values()) expect(c).toBe(DIM);
    const ex = buildExportSvg(spec, rows, { selections: { k: "x" } });
    for (const svg of ex.querySelectorAll('svg[class*="tblchart"]')) for (const c of strokes(svg).values()) expect(c).toBe(DIM);
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec, rows, width: 900 });
    const panes = [...host.querySelectorAll(".figure-pane svg")];
    expect(panes.length).toBe(2);
    for (const svg of panes) for (const c of strokes(svg).values()) expect(c).toBe(DIM);
    expect(iconStroke(host.querySelector('.tbl-legend-item[data-series="group:0"] .tbl-legend-swatch line'))).toBe(DIM);
    document.body.innerHTML = "";
  });
});

describe("series_groups: group key style", () => {
  it("the group row is bold when every member is bold, and not when only some are", () => {
    const all = renderChart(
      line({ series_styles: { m1: { bold: true }, m2: { bold: true } }, series_groups: [{ label: "G", series: ["m1", "m2"] }] }),
      rowsOf(["a", "m1", "m2"]),
    ).legendItems!.at(-1)!;
    expect(all.bold).toBe(true);
    const some = renderChart(
      line({ series_styles: { m1: { bold: true } }, series_groups: [{ label: "G", series: ["m1", "m2"] }] }),
      rowsOf(["a", "m1", "m2"]),
    ).legendItems!.at(-1)!;
    expect("bold" in some).toBe(false);
  });
});

describe("series_groups: absent", () => {
  it("no series_groups: no legend row carries members, and series draw in data order", () => {
    const { svg, legendItems } = renderChart(line(), rowsOf(["a", "b", "c"]));
    expect(legendItems!.some((r) => "members" in r)).toBe(false);
    expect(pathOrder(svg)).toEqual(["a", "b", "c"]);
  });
});

describe("series_groups validation", () => {
  const ok = line({ series_groups: [{ label: "G", series: ["a"] }] });
  const ROWS = rowsOf(["a", "b"]);

  it("accepts a line or scatter chart with groups", () => {
    expect(validateSpec(ok).errors).toEqual([]);
    expect(validateSpec(scatter({ series_groups: [{ label: "G", series: "rest" }] })).errors).toEqual([]);
    expect(validateChart(ok, ROWS)).toEqual({ valid: true, errors: [] });
  });

  it("accepts series_groups on a small-multiples line chart", () => {
    const fm = line({
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2 },
      series_groups: [{ label: "G", series: "rest" }],
    });
    expect(validateSpec(fm).errors).toEqual([]);
  });

  const AXIS: Record<string, string> = {
    bar: "categorical", stacked: "categorical", area: "numeric", dotplot: "categorical",
    waterfall: "categorical", histogram: "numeric", dumbbell: "categorical",
  };
  for (const [chartType, xAxisType] of Object.entries(AXIS)) {
    it(`rejects series_groups on chartType ${chartType}`, () => {
      const r = validateSpec({ ...ok, chartType, xAxisType } as unknown as ChartSpec);
      expect(r.errors).toContain(`series_groups is supported on chartType "line" and "scatter" only (got "${chartType}")`);
    });
  }

  it("rejects series_groups on a timeline and a treemap (fields those chart types reject)", () => {
    const tl = validateSpec({ chartType: "timeline", title: "t", xAxisType: "temporal", data: "d", series_groups: [{ label: "G", series: "rest" }] });
    expect(tl.errors.some((e) => e.includes("series_groups"))).toBe(true);
    const tm = validateSpec({ chartType: "treemap", title: "t", xAxisType: "categorical", data: "d", series_groups: [{ label: "G", series: "rest" }] });
    expect(tm.errors.some((e) => e.includes("series_groups"))).toBe(true);
  });

  it("two rest groups is an error", () => {
    const r = validateSpec(line({ series_groups: [{ label: "A", series: "rest" }, { label: "B", series: "rest" }] }));
    expect(r.errors).toContain(`series_groups: only one group may use "rest" (groups 0 and 1 both do)`);
    const three = validateSpec(line({ series_groups: ["A", "B", "C"].map((label) => ({ label, series: "rest" })) }));
    expect(three.errors).toContain(`series_groups: only one group may use "rest" (groups 0, 1 and 2 all do)`);
  });

  it("a series in two groups is an error naming it and both groups", () => {
    const r = validateSpec(line({ series_groups: [{ label: "A", series: ["x", "y"] }, { label: "B", series: ["y"] }] }));
    expect(r.errors).toContain(`series_groups: series "y" is listed in group 0 ("A") and group 1 ("B") — a series may belong to one group`);
  });

  it("a series listed twice in one group fails the schema", () => {
    expect(validateSpec(line({ series_groups: [{ label: "A", series: ["x", "x"] }] })).valid).toBe(false);
  });

  it("an empty member list and an unknown series value fail the schema", () => {
    expect(validateSpec(line({ series_groups: [{ label: "A", series: [] }] })).valid).toBe(false);
    expect(validateSpec(line({ series_groups: [{ label: "A", series: "others" }] })).valid).toBe(false);
    expect(validateSpec(line({ series_groups: [{ label: "A" }] })).valid).toBe(false);
    expect(validateSpec(line({ series_groups: [{ label: "A", series: "rest", extra: 1 }] })).valid).toBe(false);
  });

  it("an empty or blank label is an error", () => {
    const r = validateSpec(line({ series_groups: [{ label: "  ", series: "rest" }] }));
    expect(r.errors).toContain(`series_groups[0].label is empty — a group's label is its legend row`);
    expect(validateSpec(line({ series_groups: [{ label: "", series: "rest" }] })).errors).toContain(
      `series_groups[0].label is empty — a group's label is its legend row`,
    );
  });

  it("an explicit member with a series_colors entry is an error naming both fields and the series", () => {
    const r = validateSpec(line({ series_colors: { x: "black" }, series_groups: [{ label: "A", series: ["x"] }] }));
    expect(r.errors).toContain(
      `series_groups[0] lists series "x", which also has a series_colors entry — a member is drawn in its group's colour, so remove one of the two`,
    );
  });

  it("a series_colors entry beside a rest group is not an error (it keeps the series out of rest)", () => {
    expect(validateSpec(JOLTS()).errors).toEqual([]);
  });

  it("a non-colour group color is handled like series_colors", () => {
    const r = validateSpec(line({ series_groups: [{ label: "A", series: "rest", color: "grayish" }] }));
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.startsWith(`series_groups[0].color: "grayish" is not a known color name or a CSS color`))).toBe(true);
    expect(validateSpec(line({ series_groups: [{ label: "A", series: "rest", color: "#cccccc" }] })).errors).toEqual([]);
    expect(validateSpec(line({ series_groups: [{ label: "A", series: "rest", color: "blue-200" }] })).errors).toEqual([]);
  });

  it("an unknown member key is a data error naming the field", () => {
    const bad = line({ series_groups: [{ label: "G", series: ["a", "Nope"] }] });
    expect(validateSpec(bad).valid).toBe(true);
    const r = validateChart(bad, ROWS);
    expect(r.errors).toContain(`series_groups[0].series names series ["Nope"] not found in the data (data series: ["a","b"])`);
  });

  it("a data series key shaped like a group key is an error when series_groups is set, and fine otherwise", () => {
    const rows = rowsOf(["a", "group:0"]);
    const r = validateChart(ok, rows);
    expect(r.errors).toContain(
      `series "group:0": a series key of the form group:<number> is reserved for series_groups legend rows — rename the series`,
    );
    expect(validateChart(line(), rows)).toEqual({ valid: true, errors: [] });
  });
});
