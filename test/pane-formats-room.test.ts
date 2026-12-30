// @vitest-environment jsdom
//
// `small_multiples.pane_formats` where it meets the room a chart makes for its ticks and labels: each pane's text is
// measured as that pane prints it, and the panes of a figure still take one margin on each side.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { measuredLabelWidth } from "../src/engine/axes";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { cutBarWarnings } from "../src/engine/figure";
import { renderFigure } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { validateSpec } from "../src/spec/validate";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { barRects, labelBox, boxesMeet } from "./helpers/callout-geometry";

describe("merge: shared marker room and painted keys", () => {
  it("keeps horizontal rows and top labels level without enabling unsupported pane formats", () => {
    const s = spec("bar", LONG, {
      orientation: "horizontal", yAxisPolicy: { min: 0, max: 40 },
      annotations: { xAxis: [{ x: 35, label: "Average of\nall rows" }] },
    });
    // Horizontal panes share a value axis. Rendering directly bypasses validation;
    // the rejected overrides must not silently become a new supported feature.
    expect(validateSpec(s).errors?.some((e) => e.includes("pane_formats is not supported on horizontal panes"))).toBe(true);
    const rows = rowsOf({ Dollars: [12, 20, 15], Percent: [38, 20, 15] });
    const plain = { ...s, small_multiples: { mode: "per-pane", columns: 2 } } as ChartSpec;
    const plots = (s: ChartSpec) => [
      renderFigure(s, rows, { document, gridWidth: 1000, height: 220 }).panes.map((p) => p.svg!),
      [...buildExportSvg(s, rows).querySelectorAll<SVGSVGElement>("svg")].filter((v) => v.dataset.marginLeft),
    ];
    const controls = plots(plain);
    plots(s).forEach((svgs, route) => {
      expect(svgs).toHaveLength(2);
      expect(svgs.map((v) => v.outerHTML)).toEqual(controls[route]!.map((v) => v.outerHTML));
      const boxes = svgs.map((v) => labelBox(v, "Average of\nall rows"));
      expect(boxes[0]!.y0).toBeCloseTo(boxes[1]!.y0, 5);
      const tops = svgs.map((v) => barRects(v).map((b) => b.y0));
      expect(tops[0]).toHaveLength(3);
      expect(tops[0]).toEqual(tops[1]);
      boxes.forEach((b, i) => expect(b.y1 + 4).toBeLessThan(Math.min(...tops[i]!)));
    });
  });

  it("retains split painted chips and each pane's reference legend values on page and export", () => {
    const s = spec("bar", { Dollars: { value_prefix: "$" }, Percent: { value_suffix: "%" } }, {
      columns: { x: "c", value: "v", series: "s", facet: "m" }, bar_color: "#663399",
      annotations: { yAxis: [{ y: 2.5, label: "Target {value}", legend: true }] },
    });
    const rows = [
      { c: "a", v: "4", s: "One", m: "Dollars" },
      { c: "a", v: "3", s: "One", m: "Percent" },
      { c: "a", v: "5", s: "Two", m: "Percent" },
    ] as TidyRow[];
    const fig = renderFigure(s, rows, { document, gridWidth: 728, height: 320 });
    const key = fig.legendItems!.find((k) => k.series === "One")!;
    expect(key.paints?.map((p) => p.color)).toEqual(["#663399", "#0072B2"]);
    const label = "Target $2.5 / 2.5%";
    expect(fig.legendItems!.map((k) => k.label)).toContain(label);
    const host = document.body.appendChild(document.createElement("div"));
    const handle = mountChart(host, { spec: s, rows, width: 900 });
    try {
      expect(host.textContent).toContain(label);
      const annotation = host.querySelector<HTMLElement>(".tbl-legend-item[data-annotation]")!.dataset.annotation;
      const lines = [...host.querySelectorAll("svg [data-annotation]")];
      expect(lines).toHaveLength(2);
      expect(lines.map((e) => e.getAttribute("data-annotation"))).toEqual([annotation, annotation]);
      const fills = (root: Element, selector: string) => [...root.querySelectorAll<SVGElement>(selector)].map((e) => e.style.fill);
      // The DOM gives a style's colour back as rgb(): write each expected hex through a style to compare like with like.
      const expected = ["#663399", "#0072B2", "#E69F00"].map((hex) => {
        const probe = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        probe.style.fill = hex;
        return probe.style.fill;
      });
      expect(fills(host, ".tbl-legend-swatch rect")).toEqual(expected);
      const png = buildExportSvg(s, rows);
      expect(texts(png)).toContain(label);
      expect(fills(png, ".tbl-icon rect")).toEqual(expected);
    } finally {
      handle();
      host.remove();
    }
  });

  it("moves a reference label using the text printed in its own pane", () => {
    const rows = ["Dollars", "Percent"].flatMap((m) =>
      Array.from({ length: 11 }, (_, i) => ({ m, c: String(i), v: i < 8 ? "1" : "5.15" })),
    ) as TidyRow[];
    const formats = { Dollars: { value_prefix: "$" }, Percent: { value_suffix: "%" } };
    const make = (typed: boolean, held = false) => spec("line", formats, {
      xAxisType: "numeric", yAxisPolicy: { min: 0, max: 10 },
      annotations: { yAxis: ["Dollars", "Percent"].map((facet) => ({
        y: 5, facet, label: typed ? `Reference ${facet === "Dollars" ? "$5" : "5%"}` : "Reference {value}",
        ...(held ? { labelPosition: "right" } : {}),
      })) },
    });
    const typed = everywhere(make(true), rows);
    const held = everywhere(make(false, true), rows);
    everywhere(make(false), rows).forEach(([at, svgs], route) => {
      expect(svgs).toHaveLength(2);
      svgs.forEach((svg, i) => {
        const label = i === 0 ? "Reference $5" : "Reference 5%";
        const box = labelBox(svg, label);
        expect(box, at).toEqual(labelBox(typed[route]![1][i]!, label));
        expect(box, at).not.toEqual(labelBox(held[route]![1][i]!, label));
      });
    });
  });

  it("darkens amber hover pills while retaining each pane's value format", () => {
    const s = spec("bar", {
      Dollars: { value_prefix: "$", tooltip_decimals: 1 },
      Percent: { value_suffix: "%", tooltip_decimals: 2 },
    }, { bar_color: "#E69F00" });
    const rows = rowsOf({ Dollars: [4, 5], Percent: [4, 5] });
    const host = document.body.appendChild(document.createElement("div"));
    const handle = mountChart(host, { spec: s, rows, width: 900 });
    try {
      handle.setHover("a");
      const pills = [...host.querySelectorAll<SVGElement>(".tbl-coord-pill-text")];
      expect(pills.map((p) => p.textContent)).toEqual(["$4.0", "4.00%"]);
      expect(pills.map((p) => p.getAttribute("fill")?.toUpperCase())).toEqual(["#985E00", "#985E00"]);
    } finally {
      handle();
      host.remove();
    }
  });
});

type Extra = Record<string, unknown>;
const spec = (chartType: string, formats: Extra, extra: Extra = {}): ChartSpec =>
  ({
    chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", facet: "m" }, ...extra,
    small_multiples: { mode: "per-pane", columns: 2, pane_formats: formats },
  }) as unknown as ChartSpec;
const rowsOf = (panes: Record<string, number[]>, more: Record<string, string> = {}): TidyRow[] =>
  Object.entries(panes).flatMap(([m, vs]) => vs.map((v, i) => ({ m, c: "abcdefgh"[i], v: String(v), ...more }))) as unknown as TidyRow[];
const live = (s: ChartSpec, rows: TidyRow[], o: Extra = {}): SVGSVGElement[] =>
  renderFigure(s, rows, { document, gridWidth: 728, gridGap: 16, width: 356, height: 320, ...o }).panes.map((p) => p.svg as SVGSVGElement);
/** Each pane, live at two widths and in the PNG. */
const everywhere = (s: ChartSpec, rows: TidyRow[]): Array<[string, SVGSVGElement[]]> => [
  ["728", live(s, rows)],
  ["430", live(s, rows, { gridWidth: 430, width: 430, columns: 1 })],
  ["png", [...buildExportSvg(s, rows).querySelectorAll<SVGSVGElement>("svg")].filter((v) => v.dataset.marginLeft)],
];
const lines = (t: Element): string[] => { const l = [...t.querySelectorAll("tspan")]; return l.length ? l.map((x) => x.textContent!) : [t.textContent!]; };
const ticks = (svg: Element): string[][] => [...svg.querySelectorAll("g.tbl-y-tick-label text")].map(lines);
const texts = (svg: Element): string[] => [...svg.querySelectorAll("text")].map((t) => lines(t).join(" "));
const tickEnd = (svg: Element): number => Math.max(...ticks(svg).flat().map((l) => measuredLabelWidth(l, 10.5)));
const margins = (svgs: SVGSVGElement[]): string[] => [...new Set(svgs.map((v) => `${v.dataset.marginLeft}/${v.dataset.marginRight}`))];
const domain = (svg: Element): number[] => (svg as any).scale("y").domain;

const LONG = { Dollars: { value_prefix: "$", value_suffix: " billion dollars" }, Percent: { value_suffix: "%" } };
const BARS = rowsOf({ Dollars: [30, 28, 31, 29], Percent: [3, 5, 2, 4] });

describe("the margin for value ticks", () => {
  it("bars: one margin for the row, from the pane whose own ticks are widest", () => {
    for (const [at, svgs] of everywhere(spec("bar", LONG), BARS)) {
      expect(svgs, at).toHaveLength(2);
      expect(margins(svgs), at).toHaveLength(1);
      expect(Number(svgs[0]!.dataset.marginLeft), at).toBeGreaterThan(44);
      for (const v of svgs) expect(Math.min(...barRects(v).map((b) => b.x0)) - tickEnd(v), at).toBeGreaterThanOrEqual(3.9);
    }
    // The other pane's format alone asks for nothing.
    expect(margins(live(spec("bar", { Percent: { value_suffix: "%" } }), BARS))).toEqual(["44/16"]);
  });
  it("lines: a tick is measured against the marks in its own pane's format", () => {
    for (const [at, svgs] of everywhere(spec("line", LONG), BARS)) {
      expect(margins(svgs), at).toHaveLength(1);
      expect(Number(svgs[0]!.dataset.marginLeft), at).toBeGreaterThan(44);
    }
    expect(margins(live(spec("line", { Percent: { value_suffix: "%" } }), BARS))).toEqual(["44/16"]);
  });
  it("where one pane's ticks would take half of the plots, neither margin moves", () => {
    const svgs = live(spec("bar", { ...LONG, Dollars: { value_suffix: " billion inflation-adjusted dollars of federal revenue in each year" } }), BARS);
    expect(margins(svgs)).toEqual(["44/16"]);
  });
  it("ticks of several lines are thinned in the pane that has them, not beside it", () => {
    const formats = { Dollars: { value_suffix: "\nbillion\ndollars" }, Percent: { value_suffix: "%" } };
    const same = rowsOf({ Dollars: [30, 28, 31, 29], Percent: [30, 28, 31, 29] });
    const [a, b] = live(spec("bar", formats), same, { height: 170 });
    expect(ticks(a!).length).toBeGreaterThan(1);
    expect(ticks(b!).length).toBeGreaterThan(ticks(a!).length);
    expect(margins([a!, b!])).toHaveLength(1);
  });
});

describe("a pane's own axis_units", () => {
  // Trillions of dollars as given, in one pane, are drawn as the same chart of billions is.
  const units = (chartType: string, extra: Extra = {}) => (scaled: boolean): [ChartSpec, TidyRow[]] => [
    spec(chartType, { Dollars: { value_prefix: "$", value_suffix: " billion dollars", thousands_separator: true, ...(scaled ? { axis_units: "billion" } : {}) }, Percent: { value_suffix: "%" } }, extra),
    rowsOf({ Dollars: [3000, 2800, 3100, 2900].map((v) => v * (scaled ? 1e9 : 1)), Percent: [3, 5, 2, 4] }),
  ];
  const levels = { valueLabels: { show: true }, columns: { x: "c", value: "v", facet: "m" } };
  for (const [type, extra] of [["bar", {}], ["line", {}], ["stacked", {}], ["waterfall", levels]] as Array<[string, Extra]>) {
    it(`${type}: ticks, margins and labels are those of the printed values`, () => {
      const of = units(type, extra);
      const [scaled, given] = [everywhere(...of(true)), everywhere(...of(false))];
      scaled.forEach(([at, svgs], i) => {
        expect(svgs.map(texts), at).toEqual(given[i]![1].map(texts));
        expect(margins(svgs), at).toEqual(margins(given[i]![1]));
        expect(Number(svgs[0]!.dataset.marginLeft), at).toBeGreaterThan(44);
      });
    });
  }
  it("a reference line's label takes one right margin, and is measured as its pane prints it", () => {
    const at = (scaled: boolean): SVGSVGElement[] => {
      const [s, rows] = units("bar", { annotations: { yAxis: [{ y: scaled ? 1.5e12 : 1500, label: "The average of {value}", facet: "Dollars" }] } })(scaled);
      expect(validateSpec(s).errors ?? []).toEqual([]);
      return live(s, rows, { gridWidth: 1216, width: 600 });
    };
    const [scaled, given] = [at(true), at(false)];
    expect(margins(scaled)).toEqual(margins(given));
    expect(margins(scaled)).toHaveLength(1);
    expect(Number(scaled[0]!.dataset.marginRight)).toBeGreaterThan(16);
    const label = [...scaled[0]!.querySelectorAll("text")].map((t) => lines(t).join("\n")).find((t) => t.startsWith("The average"))!;
    expect(label.replace(/\n/g, " ")).toBe("The average of $1,500 billion dollars");
    const box = labelBox(scaled[0]!, label);
    expect(barRects(scaled[0]!).some((b) => boxesMeet(box, b))).toBe(false);
  });
});

describe("room for a waterfall's levels", () => {
  const WIDE = { Dollars: { value_suffix: " billion dollars" }, Percent: { value_suffix: "%" } };
  const STEPS = rowsOf({ Dollars: [30, 5, -4, 6, 3, -2], Percent: [30, 5, -4, 6, 3, -2] });
  const falls = (formats: Extra, extra: Extra = {}): ChartSpec => spec("waterfall", formats, { valueLabels: { show: true }, ...extra });
  const levels = (svg: Element): string[][] => [...svg.querySelectorAll('g[aria-label="text"][font-weight="700"] text')].map(lines);
  it("the labels are broken for the pane whose own are too wide, and no other", () => {
    const [a, b] = live(falls(WIDE), STEPS, { height: 420, gridWidth: 1016, width: 500 });
    expect(levels(a!).length).toBe(6);
    expect(Math.max(...levels(a!).map((l) => l.length))).toBeGreaterThan(1);
    expect(levels(b!).every((l) => l.length === 1)).toBe(true);
    expect(margins([a!, b!])).toHaveLength(1);
  });
  it("a pinned axis: every pane leaves the top margin of the most lines any one prints", () => {
    const pinned = { yAxisPolicy: { max: 45 } };
    const top = (svg: Element): number => Math.min(...(svg as any).scale("y").range);
    const [a, b] = live(falls({ Dollars: { value_suffix: "\nbillion\ndollars" } }, pinned), STEPS, { height: 420 });
    const [plain] = live(falls({ Percent: { value_suffix: "%" } }, pinned), STEPS, { height: 420 });
    expect(top(a!)).toBe(top(b!));
    expect(top(a!)).toBeGreaterThan(top(plain!));
  });
  it("under a title selector, each pane's axis is measured in its own format", () => {
    const FILTER = { title: "{o}", title_selectors: { o: { column: "o", options: [{ id: "x", label: "x" }, { id: "y", label: "y" }], default: "x" } } };
    const rows = ["x", "y"].flatMap((o) => rowsOf({ Dollars: [95, 4, -3], Percent: [95, 4, -3] }, { o }));
    const at = (formats: Extra): number[][] => live(falls(formats, FILTER), rows, { height: 180 }).map(domain);
    const [a, b] = at({ Dollars: { value_suffix: "\nbillion\ndollars" } });
    expect(a![1]).toBeGreaterThan(b![1]!);
  });
});

describe("the {value} of a label that is measured", () => {
  it("a callout held over a bar is named with the decimals it prints", () => {
    const LABEL = "A long note on the South, {value}, that wants a good deal more room than its row has past the bar";
    const s = { ...spec("stacked", {}), columns: { x: "c", value: "v", series: "s" }, orientation: "horizontal", yAxisPolicy: { min: 0, max: 10 }, valueLabels: { show: true, decimals: 1 }, barStack: { netDisplay: "none" }, annotations: { points: [{ x: "b", y: 9.64, label: LABEL }] }, small_multiples: undefined } as unknown as ChartSpec;
    const rows = [["a", 9.8], ["b", 9.64], ["c", 9.9]].map(([c, v]) => ({ c, v: String(v), s: "A" })) as unknown as TidyRow[];
    const w = calloutInkWarnings(s, rows).filter((x) => x.includes("within 4px"));
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("South, 9.6, that");
  });
  it("a reference line's box is that of the decimals its value needs", () => {
    const rows = rowsOf({ Dollars: [12, 14, 13, 12], Percent: [12, 14, 13, 12] });
    const s = (label: string): ChartSpec => spec("bar", { Dollars: { value_prefix: "$" } }, { annotations: { yAxis: [{ y: 5.25, label, facet: "Dollars" }] } });
    const [token, typed] = ["The cap is {value}", "The cap is $5.25"].map((l) => live(s(l), rows));
    expect(texts(token![0]!)).toContain("The cap is $5.25");
    expect(margins(token!)).toEqual(margins(typed!));
    expect(Number(token![0]!.dataset.marginRight)).toBeGreaterThan(16);
  });
});

describe("a tickLabel hook", () => {
  const calls = (s: ChartSpec): number => {
    let n = 0;
    live(s, BARS, { hooks: { tickLabel: (c: { rendered: string }) => { n++; return c.rendered; } } });
    return n;
  };
  for (const type of ["bar", "line", "waterfall"]) {
    it(`${type}: is called no more under pane_formats, but once for each format a legend row prints`, () => {
      const show = type === "waterfall" ? { valueLabels: { show: true } } : {};
      const notes = (legend: boolean): Extra => ({ ...show, annotations: { yAxis: [{ y: 4, label: "Mean {value}", legend }] } });
      const plain = (legend: boolean): number => calls({ ...spec(type, {}, notes(legend)), small_multiples: { mode: "per-pane", columns: 2 } } as unknown as ChartSpec);
      expect(calls(spec(type, LONG, notes(false)))).toBe(plain(false));
      expect(calls(spec(type, LONG, notes(true)))).toBe(plain(true) + 1);
    });
  }
});

describe("callouts on bars, in panes with their own formats", () => {
  const FORMATS = { Dollars: { value_prefix: "$", axis_units: "billion", value_suffix: "B" }, Percent: { value_suffix: "%" } };
  const cols = { columns: { x: "c", series: "s", value: "v", facet: "m" } };
  const V: Record<string, number[][]> = { Dollars: [[4.5e9, 6e9], [5e9, 3e9]], Percent: [[7.25, 5], [4, 6]] };
  const ROWS = Object.entries(V).flatMap(([m, cs]) => cs.flatMap((vs, i) => vs.map((v, k) => ({ m, c: "ab"[i], s: "st"[k], v: String(v) })))) as unknown as TidyRow[];
  const point = (m: string, c: string, s: string, label = "{value}", more: Extra = {}): Extra => ({ facet: m, x: c, series: s, label, ...more });
  const has = (svg: Element, t: string): boolean => texts(svg).includes(t);

  it("print {value} as their own pane does, on every route, and their own value_format over it", () => {
    const s = spec("bar", FORMATS, { ...cols, annotations: { points: [point("Dollars", "a", "s"), point("Percent", "a", "s"), point("Percent", "b", "t", "{value}", { value_format: { prefix: "~", decimals: 1 } })] } });
    for (const [at, [a, b]] of everywhere(s, ROWS)) {
      expect(has(a!, "$4.5B"), at).toBe(true);
      expect(has(b!, "7.25%") && has(b!, "~6.0"), at).toBe(true);
    }
  });

  it("are left out of every pane where one's own format is too wide for its bars", () => {
    const points = Object.keys(V).flatMap((m) => ["a", "b"].flatMap((c) => ["s", "t"].map((s) => point(m, c, s))));
    const at = (formats: Extra) => spec("bar", formats, { ...cols, annotations: { points } });
    const wide = { ...FORMATS, Dollars: { ...FORMATS.Dollars, value_suffix: " billion in 2026 dollars a year" } };
    for (const [w, svgs] of everywhere(at(FORMATS), ROWS)) for (const v of svgs) expect(texts(v).filter((t) => /^\$[\d.]+B$|^[\d.]+%$/.test(t)).length, w).toBeGreaterThanOrEqual(4);
    expect(calloutInkWarnings(at(FORMATS), ROWS)).toEqual([]);
    const plain = spec("bar", wide, cols);
    for (const [k, [w, svgs]] of everywhere(at(wide), ROWS).entries()) expect(svgs.map(texts), w).toEqual(everywhere(plain, ROWS)[k]![1].map(texts));
    const said = calloutInkWarnings(at(wide), ROWS);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/not every value has room at its own bar \("\$[\d.]+ billion in 2026 dollars a year" of "[st]" at x "[ab]", pane "Dollars"/);
  });

  it("are emphasized on hover in place of the pill, typed in the pane's unit or as {value}; other pills keep the pane's format", () => {
    const s = spec("bar", FORMATS, { ...cols, annotations: { points: [point("Dollars", "a", "s", "$4.5B"), point("Percent", "a", "s")] } });
    const el = document.body.appendChild(document.createElement("div"));
    const chart = mountChart(el, { spec: s, rows: ROWS, width: 838, height: 420 });
    const weight = (t: string): string | null => [...el.querySelectorAll("text")].find((x) => x.textContent === t && !x.closest(".tbl-coord"))!.parentElement!.getAttribute("font-weight");
    chart.setHover("a");
    expect([weight("$4.5B"), weight("7.25%")]).toEqual(["700", "700"]);
    const pills = [...el.querySelectorAll(".tbl-coord-pill-text")].map((x) => x.textContent!);
    expect(pills).toHaveLength(2);
    expect(pills[0]).toMatch(/^\$6.*B$/);
    expect(pills[1]).toBe("5.00%");
    chart.setHover(null);
    expect([weight("$4.5B"), weight("7.25%")]).toEqual(["600", "600"]);
    el.remove();
  });

  it("a bar cut by a pinned end is named in the data's units, in its own pane", () => {
    const s = spec("bar", { Dollars: { axis_units: "billion" } }, { ...cols, yAxisPolicy: { min: 0, max: 5.5e9 } });
    expect(cutBarWarnings(s, ROWS)).toEqual(['the value axis is pinned (yAxisPolicy.max: 5500000000) short of the end of this bar, which is cut there: "a" of "t", pane "Dollars" (6000000000)']);
  });

  it("clear their pane's net dots alike, whatever the panes print", () => {
    const rows = ["Dollars", "Percent"].flatMap((m) => [["a", "s", 6], ["a", "t", -5.6], ["b", "s", 5], ["b", "t", -1]].map(([c, s, v]) => ({ m, c, s, v: String(v) }))) as unknown as TidyRow[];
    const s = spec("stacked", { Dollars: { value_prefix: "$" }, Percent: { value_prefix: "$" } }, { ...cols, annotations: { points: ["Dollars", "Percent"].map((m) => ({ facet: m, x: "a", y: 0.4, label: "Net {value}", position: "above" })) } });
    const other = { ...s, small_multiples: { mode: "per-pane", columns: 2 }, value_prefix: "$" } as unknown as ChartSpec;
    for (const [k, [w, svgs]] of everywhere(s, rows).entries()) {
      const same = everywhere(other, rows)[k]![1];
      svgs.forEach((v, i) => expect(labelBox(v, "Net $0.4"), w).toEqual(labelBox(same[i]!, "Net $0.4")));
    }
  });
});

describe("a label at the top over a line or dot, in panes with their own formats", () => {
  // Only the first pane's label has a mark under it (9.7 is under its letters at every size drawn here): the axis of the other
  // stays where it is.
  const rows = [
    ...[["a", 3], ["b", 9.7], ["c", 9.7], ["d", 4]].map(([c, v]) => ({ m: "Dollars", c, v: String(v) })),
    ...[["a", 9], ["b", 2], ["c", 2], ["d", 9.9]].map(([c, v]) => ({ m: "Percent", c, v: String(v) })),
  ] as unknown as TidyRow[];
  const times = (k: number): TidyRow[] => rows.map((r) => ({ ...r, ...(r.m === "Dollars" ? { v: String(Math.round(Number(r.v) * 10 * k) / 10) } : {}) })) as TidyRow[];
  const mark = { annotations: { xAxis: [{ x: "b", label: "A label" }] } };
  for (const type of ["line", "area", "dotplot"]) {
    const affixes: Array<[string, Extra]> = [["short", { Dollars: { value_prefix: "$" }, Percent: { value_suffix: "%" } }], ["wide", LONG], ["two lines", { Dollars: { value_suffix: "\nbillion" }, Percent: { value_suffix: "%" } }]];
    for (const [name, formats] of affixes) {
      it(`${type}, ${name}: the pane's own axis runs on, on every route, and its ticks take their room`, () => {
        const bare = everywhere(spec(type, formats), rows);
        everywhere(spec(type, formats, mark), rows).forEach(([at, svgs], i) => {
          const [a, b] = svgs;
          expect(domain(a!)[1], at).toBeGreaterThan(domain(bare[i]![1][0]!)[1]!);
          expect(domain(b!), at).toEqual(domain(bare[i]![1][1]!));
          expect(margins(svgs), at).toHaveLength(1);
          expect(ticks(a!).at(-1)!.join(" "), at).toMatch(name === "short" ? /^\$/ : /billion/);
        });
        expect(calloutInkWarnings(spec(type, formats, mark), rows)).toEqual([]);
      });
    }
    it(`${type}: the axis runs on as far with axis_units as without`, () => {
      const f = (units: boolean): Extra => ({ Dollars: { value_prefix: "$", value_suffix: " bn", ...(units ? { axis_units: "billion" } : {}) }, Percent: { value_suffix: "%" } });
      const given = everywhere(spec(type, f(false), mark), rows);
      everywhere(spec(type, f(true), mark), times(1e9)).forEach(([at, svgs], i) => {
        expect(svgs.map(ticks), at).toEqual(given[i]![1].map(ticks));
        expect(domain(svgs[0]!)[1]! / 1e9, at).toBeCloseTo(domain(given[i]![1][0]!)[1]!, 6);
      });
    });
  }
  it("a pinned axis stays, and validate names the pane", () => {
    const s = spec("line", LONG, { ...mark, yAxisPolicy: { min: 0, max: 10 } });
    for (const [at, svgs] of everywhere(s, rows)) expect(svgs.map(domain), at).toEqual([[0, 10], [0, 10]]);
    const warned = calloutInkWarnings(s, rows);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("Dollars");
    expect(warned[0]).toContain("is on a line or dot of the data");
  });
  it("under a title selector, the axis runs on for the option that needs it, in the pane's format", () => {
    const both = [...rows.map((r) => ({ ...r, w: "One" })), ...rows.map((r) => ({ ...r, w: "Two", v: "1" }))] as unknown as TidyRow[];
    const s = spec("line", LONG, { ...mark, title: "{w}", title_selectors: { w: { options: ["Two", "One"], default: "Two", column: "w" } } });
    const own = domain(live(spec("line", LONG, mark), rows)[0]!);
    expect(domain(live(s, both)[0]!)[1]).toBe(own[1]);
  });
});

describe("the legend key of panes with their own formats", () => {
  const cols = { columns: { x: "c", value: "v", series: "s", facet: "m" } };
  const two = [["a", "One", 4, "Dollars"], ["b", "One", 6, "Dollars"], ["a", "One", 3, "Percent"], ["a", "Two", 5, "Percent"], ["b", "One", 2, "Percent"], ["b", "Two", 7, "Percent"]]
    .map(([c, s, v, m]) => ({ c, s, v: String(v), m })) as unknown as TidyRow[];
  it("is that of the figure without them, painted or hatched", () => {
    for (const extra of [{ bar_color: "violet" }, { bar_color: "violet", series_patterns: { One: "/" } }, { category_colors: { a: "amber" } }]) {
      const key = (formats: Extra): unknown => renderFigure(spec("bar", formats, { ...cols, ...extra }), two, { document, width: 356, height: 320 }).legendItems!.map((i) => [i.series, i.color, i.hatch?.id, i.hatch?.ground]);
      const plain = key({});
      expect(plain).toHaveLength(2);
      expect(key(LONG)).toEqual(plain);
    }
  });
});
