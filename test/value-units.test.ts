// @vitest-environment jsdom
//
// `data_units`, `axis_units` and `axis_decimals`. `data_units` says what the data's numbers count and
// reaches hover values only: without `tooltip_units` the hover prints the number then the unit word
// ("+$0.21 trillion"); with it, the value is scaled to base units first. `axis_units` prints the value
// axis in a unit (no word, digits grouped): the ticks, the value labels, the `{value}` token through
// the tick format, and a statemap's legend, on screen and in the PNG export. `axis_decimals` sets the
// fewest decimals the ticks and a statemap's legend print. Backs the CONFIG-SPEC rows of the three
// fields and the sentences they changed in the `tooltip_units`, `tooltip_decimals`,
// `thousands_separator` and `subtitle` rows.
import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { formatHoverAmount, rescale, valueAxisFormat, type HoverRounding } from "../src/engine/number-words";
import { makeTickFormatter } from "../src/engine/scales";
import { renderChart } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { statemapModel } from "../src/engine/marks/statemap";
import { fallbackSpec } from "../src/engine/horizontal-panes";
import { scaleLegendLabels } from "../src/engine/scale-legend";
import { US_STATES } from "../src/engine/us-states";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { validateSpec } from "../src/spec/validate";
import { mountHover, cardText, coordTexts, hoverPlotAt, BAR_MARK } from "./helpers/hover-harness";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

beforeEach(() => {
  document.body.innerHTML = "";
});

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const spec = (s: Record<string, unknown>): ChartSpec => ({ title: "t", data: "d.csv", ...s }) as unknown as ChartSpec;
const rows = (r: Array<Record<string, string>>): TidyRow[] => r as unknown as TidyRow[];
const DOLLARS = { prefix: "$", suffix: "" };
const R = (o: Partial<HoverRounding>): HoverRounding => ({ unitDecimals: 1, plainDecimals: 2, group: false, ...o });

const texts = (svg: SVGSVGElement): string[] => Array.from(svg.querySelectorAll("text")).map((t) => (t.textContent ?? "").trim());
const live = (s: ChartSpec, r: TidyRow[]): string[] => texts(renderChart(s, r, { width: 640, height: 400, document }).svg);
const png = (s: ChartSpec, r: TidyRow[]): string[] => texts(buildExportSvg(s, r));

// The task-11 collections (dollars) and the task-12 bridge (trillions of dollars).
const COLLECTIONS = rows([
  ["2019-01-01", "Individual income tax", "1717857000000"],
  ["2020-01-01", "Individual income tax", "1608000000000"],
  ["2021-01-01", "Individual income tax", "2155000000000"],
  ["2019-01-01", "Corporate income tax", "263000000000"],
  ["2020-01-01", "Corporate income tax", "264000000000"],
  ["2021-01-01", "Corporate income tax", "371000000000"],
].map(([time, series, value]) => ({ time: time!, series: series!, value: value! })));
const LINE = { chartType: "line", xAxisType: "temporal", value_prefix: "$" };

const BRIDGE = rows([
  ["FY2023 collections", "4.70", "total"],
  ["Individual income tax", "0.21", "delta"],
  ["Employment taxes", "0.11", "delta"],
  ["Business income taxes", "-0.04", "delta"],
  ["FY2024 collections", "", "total"],
].map(([time, value, kind]) => ({ time: time!, value: value!, kind: kind! })));
const WATERFALL = { chartType: "waterfall", xAxisType: "categorical", columns: { x: "time", value: "value", kind: "kind" }, value_prefix: "$" };

/** Hover the nth bar's centre through the band hit rect. */
function hoverNthBar(svg: SVGSVGElement, n: number): void {
  const vb = svg.viewBox.baseVal;
  const mark = Array.from(svg.querySelectorAll<SVGGraphicsElement>(BAR_MARK))[n]!;
  const cx = parseFloat(mark.getAttribute("x")!) + parseFloat(mark.getAttribute("width") ?? "0") / 2;
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: cx, clientY: vb.height / 2, bubbles: true }),
  );
}

/** Every waterfall pill, hovering each bar in turn. */
function waterfallPills(extra: Record<string, unknown>): string[] {
  document.body.innerHTML = "";
  const m = mountHover(spec({ ...WATERFALL, ...extra }), BRIDGE);
  const out: string[] = [];
  for (let i = 0; i < 5; i++) {
    hoverNthBar(m.svgs[0]!, i);
    out.push(...coordTexts(m.svgs[0]!));
  }
  return out;
}

describe("formatters", () => {
  it("rescale moves a value between count units by an exact power of ten", () => {
    expect(rescale(0.21, "trillion")).toBe(210e9);
    expect(rescale(4.7, "trillion", "billion")).toBe(4700);
    expect(rescale(1.5e12, undefined, "billion")).toBe(1500);
    expect(rescale(1500, "million", "billion")).toBe(1.5);
    expect(rescale(7, "thousand", "thousand")).toBe(7);
  });

  it.each([
    // data_units without tooltip_units: the number at the plain decimals, then the word.
    [0.21, R({ dataUnits: "trillion" }), "$0.21 trillion"],
    [-0.04, R({ dataUnits: "trillion" }), "-$0.04 trillion"],
    [1234.5, R({ dataUnits: "million", group: true }), "$1,234.50 million"],
    [0.214, R({ dataUnits: "trillion", significant: 2 }), "$0.21 trillion"],
    // With tooltip_units: scaled to base units first.
    [0.21, R({ dataUnits: "trillion", units: "auto" }), "$210.0 billion"],
    [0.21, R({ dataUnits: "trillion", units: "million" }), "$210,000.0 million"],
    [4.7, R({ dataUnits: "trillion", units: "auto", unitDecimals: 2 }), "$4.70 trillion"],
    [950, R({ dataUnits: "thousand", units: "auto", plainDecimals: 0 }), "$950,000"],
  ])("formatHoverAmount(%s)", (v, o, want) => {
    expect(formatHoverAmount(v, DOLLARS, o)).toBe(want);
  });

  it("valueAxisFormat is undefined unless axis_units or axis_decimals is set", () => {
    expect(valueAxisFormat(spec({ chartType: "line" }))).toBeUndefined();
    expect(valueAxisFormat(spec({ chartType: "line", data_units: "trillion" }))).toBeUndefined();
    const f = valueAxisFormat(spec({ chartType: "line", data_units: "trillion", axis_units: "billion" }))!;
    expect(f.scale(4.7)).toBe(4700);
    expect(f.group).toBe(true);
    const d = valueAxisFormat(spec({ chartType: "line", axis_decimals: 2 }))!;
    expect([d.scale(4.7), d.minDecimals, d.group]).toEqual([4.7, 2, false]);
  });

  it("makeTickFormatter with an axis format: in the unit, grouped, at least axis_decimals places", () => {
    const billions = valueAxisFormat(spec({ axis_units: "billion" }));
    expect([0, 1.5e12, 2e12].map(makeTickFormatter([0, 5e11, 1e12, 1.5e12, 2e12], DOLLARS, false, billions)))
      .toEqual(["$0", "$1,500", "$2,000"]);
    // A tick that needs more decimals than axis_decimals still prints its own value.
    const zero = valueAxisFormat(spec({ axis_decimals: 0 }));
    expect([0, 0.5, 1].map(makeTickFormatter([0, 0.5, 1], undefined, false, zero))).toEqual(["0.0", "0.5", "1.0"]);
    const two = valueAxisFormat(spec({ axis_decimals: 2 }));
    expect(makeTickFormatter([0, 2000, 4000], DOLLARS, false, two)(2000)).toBe("$2000.00");
  });
});

describe("data_units: hover only", () => {
  it("waterfall pills print the number, then the unit word (task-12 bridge)", () => {
    const pills = waterfallPills({ data_units: "trillion" });
    expect(pills).toEqual(expect.arrayContaining(["$4.70 trillion", "+$0.21 trillion", "+$0.11 trillion", "-$0.04 trillion", "$4.98 trillion"]));
    expect(waterfallPills({})).toEqual(expect.arrayContaining(["$4.70", "+$0.21"]));
  });

  it("with tooltip_units, the value is scaled to base units first", () => {
    expect(waterfallPills({ data_units: "trillion", tooltip_units: "auto" })).toEqual(expect.arrayContaining(["+$210.0 billion", "$4.7 trillion"]));
    expect(waterfallPills({ data_units: "trillion", tooltip_units: "million" })).toContain("+$210,000.0 million");
  });

  it("tooltip_significant_digits without tooltip_units: the rounded number, then the word", () => {
    expect(waterfallPills({ data_units: "trillion", tooltip_significant_digits: 1 })).toEqual(expect.arrayContaining(["+$0.2 trillion", "$5 trillion"]));
  });

  it("a line card: tooltip_decimals, else 2, then the word", () => {
    const r = rows(["2020-01-01", "2021-01-01"].map((time, i) => ({ time, series: "S", value: String(1.5 + i) })));
    mountHover(spec({ ...LINE, data_units: "billion" }), r);
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$1.50 billion");
    document.body.innerHTML = "";
    mountHover(spec({ ...LINE, data_units: "billion", tooltip_decimals: 1 }), r);
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$1.5 billion");
  });

  it("changes nothing drawn: ticks and value labels, live and in the PNG export", () => {
    const base = spec({ ...WATERFALL, valueLabels: { show: true } });
    const on = spec({ ...WATERFALL, valueLabels: { show: true }, data_units: "trillion" });
    expect(buildExportSvg(on, BRIDGE).outerHTML).toBe(buildExportSvg(base, BRIDGE).outerHTML);
    const liveSvg = (s: ChartSpec): string => mountHover(s, BRIDGE).container.querySelector(".figure-canvas svg")!.outerHTML;
    expect(liveSvg(on)).toBe(liveSvg(base));
    expect(live(on, BRIDGE)).toContain("$4.70");
  });
});

describe("axis_units: the value axis's scale", () => {
  it("line ticks in billions, grouped, with no unit word, live and in the PNG export (task-11)", () => {
    const s = spec({ ...LINE, axis_units: "billion", subtitle: "Billions of dollars" });
    for (const t of [live(s, COLLECTIONS), png(s, COLLECTIONS)]) {
      expect(t).toEqual(expect.arrayContaining(["$1,500", "$2,000"]));
      expect(t.some((x) => /^\$.*billion$|1500000000000/.test(x))).toBe(false);
    }
    // The subtitle prints as written; nothing adds the unit to it.
    expect(png(s, COLLECTIONS)).toContain("Billions of dollars");
    // Without it the ticks print in dollars.
    expect(live(spec(LINE), COLLECTIONS)).toContain("$1500000000000");
  });

  it("grouped whether or not thousands_separator is set", () => {
    expect(live(spec({ ...LINE, axis_units: "billion", thousands_separator: false }), COLLECTIONS)).toContain("$2,000");
  });

  it("the hover keeps its own unit word: tooltip_units auto reads $1.7 trillion; without it, dollars", () => {
    const m = mountHover(spec({ ...LINE, axis_units: "billion", tooltip_units: "auto" }), COLLECTIONS);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$1.7 trillion");
    document.body.innerHTML = "";
    const p = mountHover(spec({ ...LINE, axis_units: "billion" }), COLLECTIONS);
    hoverPlotAt(p.svgs[0]!, 0);
    expect(cardText()).toContain("$1717857000000.00");
  });

  it("with data_units: base units divided by the axis unit; waterfall running totals and ticks", () => {
    const s = spec({ ...WATERFALL, valueLabels: { show: true }, data_units: "trillion", axis_units: "billion" });
    for (const t of [live(s, BRIDGE), png(s, BRIDGE)]) {
      expect(t).toEqual(expect.arrayContaining(["$4,700", "$4,910", "$5,020", "$4,980", "$5,000"]));
      expect(t).not.toContain("$4.70");
    }
    // The hover is untouched by axis_units.
    expect(waterfallPills({ data_units: "trillion", axis_units: "billion" })).toContain("+$0.21 trillion");
  });

  it("a waterfall's pills keep the data's precision while its labels count theirs in the axis unit", () => {
    const s = spec({ ...WATERFALL, valueLabels: { show: true }, data_units: "trillion", axis_units: "billion" });
    // Labels: 0 decimals in billions.
    expect(live(s, BRIDGE)).toEqual(expect.arrayContaining(["$4,700", "$4,910"]));
    // Pills: 2 decimals, as the data (4.70, 0.21) needs.
    expect(waterfallPills({ valueLabels: { show: true }, data_units: "trillion", axis_units: "billion" }))
      .toEqual(expect.arrayContaining(["$4.70 trillion", "+$0.21 trillion"]));
  });

  it("an xAxis label's {value} on a horizontal bar prints its x in the unit; a value_format keeps its own", () => {
    const r = rows([{ cat: "A", value: "2500000" }, { cat: "B", value: "7400000" }]);
    const base = { chartType: "bar", xAxisType: "categorical", orientation: "horizontal", columns: { x: "cat", value: "value" }, value_prefix: "$" };
    const s = spec({ ...base, axis_units: "thousand", annotations: { xAxis: [{ x: 2500000, label: "Cap {value}" }, { x: 5000000, label: "At {value}", value_format: { decimals: 0 } }] } });
    for (const t of [live(s, r), png(s, r)]) {
      expect(t).toContain("Cap 2,500");
      expect(t).toContain("At 5000000");
    }
    expect(live(spec({ ...base, annotations: s.annotations }), r)).toContain("Cap 2500000");
    const keyed = spec({ ...base, axis_units: "thousand", annotations: { xAxis: [{ x: 2550000, label: "Cap {value}", legend: true }] } });
    const { legendItems } = renderChart(keyed, r, { width: 640, height: 400, document });
    expect(legendItems?.map((i) => i.label)).toContain("Cap 2,550");
  });

  it("the horizontal panes' narrow fallback: a pane line's xAxis {value} prints its x in the unit as it is substituted", () => {
    const base = {
      chartType: "bar", xAxisType: "categorical", orientation: "horizontal", value_prefix: "$",
      columns: { x: "cat", value: "value", series: "pane", facet: "pane" },
      small_multiples: { columns: 2, pane_titles: { P1: "First" } },
      annotations: { xAxis: [{ x: 2500000, facet: "P1", label: "Cap {value}" }, { x: 5000000, facet: "P2", label: "At {value}", value_format: { decimals: 0 } }] },
    };
    const r = rows(["P1", "P2"].flatMap((pane) => [{ cat: "A", value: "2500000", pane }, { cat: "B", value: "7400000", pane }]));
    const labels = (s: ChartSpec): Array<string | undefined> => fallbackSpec(s, r, "grouped").spec.annotations!.xAxis!.map((m) => m.label);
    expect(labels(spec({ ...base, axis_units: "thousand" }))).toEqual(["First: Cap 2,500", "P2: At 5000000"]);
    expect(labels(spec(base))).toEqual(["First: Cap 2500000", "P2: At 5000000"]);
    // Drawn as the narrow card draws it.
    const fb = fallbackSpec(spec({ ...base, axis_units: "thousand" }), r, "grouped");
    const drawn = texts(renderChart(fb.spec, fb.rows, { width: 400, height: 400, paletteSeries: fb.paletteSeries, document }).svg);
    expect(drawn).toContain("First: Cap 2,500");
  });

  it("stacked segment and net labels", () => {
    const s = spec({
      chartType: "stacked", xAxisType: "categorical", value_prefix: "$", series_order: ["Up", "Down"],
      valueLabels: { show: true }, barStack: { netDisplay: "text" }, axis_units: "million",
    });
    const r = rows([
      { time: "A", series: "Up", value: "3000000000" }, { time: "A", series: "Down", value: "-4234500000" },
      { time: "B", series: "Up", value: "2500000000" }, { time: "B", series: "Down", value: "-1000000000" },
    ]);
    for (const t of [live(s, r), png(s, r)]) {
      expect(t).toEqual(expect.arrayContaining(["$4,234.5", "$3,000.0", "-$1,234.5", "$1,500.0"]));
    }
  });

  it("a dumbbell's gap labels, in the unit of the axis beside them", () => {
    const s = spec({
      chartType: "dumbbell", xAxisType: "categorical", columns: { x: "cat", value: "value", series: "series" },
      gap_annotation: true, axis_units: "thousand",
    });
    const r = rows([
      { cat: "A", series: "Lo", value: "2000" }, { cat: "A", series: "Hi", value: "5500" },
      { cat: "B", series: "Lo", value: "1000" }, { cat: "B", series: "Hi", value: "3000" },
    ]);
    const t = live(s, r);
    expect(t).toContain("Δ3.5");
    // The axis is in thousands all the same.
    expect(t).toContain("6");
    expect(t).not.toContain("6000");
  });

  it("a horizontal bar's value axis", () => {
    const s = spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", columns: { x: "cat", value: "value" }, axis_units: "thousand" });
    const r = rows([{ cat: "A", value: "2500000" }, { cat: "B", value: "7400000" }]);
    expect(live(s, r)).toContain("2,000");
    expect(live(s, r)).not.toContain("2000000");
  });

  it("the {value} token through the tick format; a value_format keeps its own", () => {
    const ann = { annotations: { yAxis: [{ y: 2e12, label: "Cap {value}" }, { y: 1e12, label: "At {value}", value_format: { decimals: 0 } }] } };
    const s = spec({ ...LINE, axis_units: "billion", ...ann });
    for (const t of [live(s, COLLECTIONS), png(s, COLLECTIONS)]) {
      expect(t).toContain("Cap $2,000");
      expect(t).toContain("At 1000000000000");
    }
    const keyed = spec({ ...LINE, axis_units: "billion", annotations: { yAxis: [{ y: 2e12, label: "Cap {value}", legend: true }] } });
    const { legendItems } = renderChart(keyed, COLLECTIONS, { width: 640, height: 400, document });
    expect(legendItems?.map((i) => i.label)).toContain("Cap $2,000");
    const bar = spec({
      chartType: "bar", xAxisType: "categorical", value_prefix: "$", axis_units: "billion",
      annotations: { points: [{ x: "B", y: 2.5e12, label: "Peak {value}" }] },
    });
    const r = rows([{ time: "A", value: "1500000000000" }, { time: "B", value: "2500000000000" }]);
    for (const t of [live(bar, r), png(bar, r)]) expect(t).toContain("Peak $2,500");
  });
});

describe("axis_decimals", () => {
  it("the ticks print at least that many decimals, live and in the PNG export", () => {
    const s = spec({ ...LINE, axis_units: "billion", axis_decimals: 1 });
    for (const t of [live(s, COLLECTIONS), png(s, COLLECTIONS)]) expect(t).toContain("$1,500.0");
    const plain = spec({ ...LINE, axis_decimals: 2 });
    const r = rows([{ time: "2020", value: "1500" }, { time: "2021", value: "4200" }, { time: "2022", value: "6100" }]);
    expect(live(plain, r)).toContain("$2000.00");
  });

  it("reaches the {value} token through the tick format, not the value labels or hover values", () => {
    const r = rows([{ time: "2020", value: "1500" }, { time: "2021", value: "4200" }, { time: "2022", value: "6100" }]);
    const ann = { annotations: { yAxis: [{ y: 2500, label: "Cap {value}" }] } };
    expect(live(spec({ ...LINE, axis_decimals: 2, ...ann }), r)).toContain("Cap $2500.00");
    const stack = {
      chartType: "stacked", xAxisType: "categorical", series_order: ["Up", "Down"], valueLabels: { show: true },
    };
    const sr = rows([{ time: "A", series: "Up", value: "3" }, { time: "A", series: "Down", value: "2.5" }]);
    const on = live(spec({ ...stack, axis_decimals: 3 }), sr);
    expect(on).toContain("3.000"); // a tick
    expect(on).toEqual(expect.arrayContaining(["2.5", "5.5"]));
    expect(on).not.toContain("2.500");
    expect(on).not.toContain("5.500");
    const m = mountHover(spec({ ...LINE, axis_decimals: 3 }), r);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$1500.00");
  });
});

// A statemap has no axis: its legend is its scale. Values like the task-9 tax amounts.
const TAX = rows(US_STATES.map((s, i) => ({ state: s.name, tax: String(560_000_000 + i * 1_371_234_567) })));
const MAP = spec({
  chartType: "statemap", value_prefix: "$", map: { columns: { state: "state", value: "tax" } },
});

describe("statemap", () => {
  const mount = (s: ChartSpec): HTMLElement => {
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: s, rows: TAX, width: 720 });
    return host;
  };
  const legendLabels = (host: HTMLElement): Array<string | null> =>
    [...host.querySelectorAll(".figure-legend-slot [data-scale-label]")].map((e) => e.textContent);
  const exportLabels = (s: ChartSpec): Array<string | null> =>
    [...buildExportSvg(s, TAX).querySelectorAll("g.tbl-scale-legend > text")].map((t) => t.textContent);

  it("axis_units: the legend labels in the unit, grouped; axis_decimals sets their places; live = export", () => {
    const s = { ...MAP, axis_units: "billion", axis_decimals: 1 } as ChartSpec;
    const labels = legendLabels(mount(s));
    expect(labels.length).toBeGreaterThanOrEqual(4);
    for (const l of labels) expect(l).toMatch(/^\$\d{1,3}(,\d{3})*\.\d$/);
    const model = statemapModel(s, TAX);
    expect(model.legendDecimals).toBe(1);
    expect(labels).toEqual(scaleLegendLabels(model.scale, model.legendFormat, { decimals: 1, maxWidth: 720 }));
    expect(exportLabels(s)).toEqual(labels);
    // Without the fields the labels are whole dollars.
    for (const l of legendLabels(mount(MAP))) expect(l).toMatch(/^\$\d{9,}$/);
  });

  it("legend format under axis_units: $37.2 for 37230000000 at one decimal", () => {
    const model = statemapModel({ ...MAP, axis_units: "billion", axis_decimals: 1 } as ChartSpec, TAX);
    expect(model.legendFormat(37230000000, model.legendDecimals)).toBe("$37.2");
  });

  it("legend numbers stay distinct however small the unit makes them (1 and 2 under trillion)", () => {
    const small = rows(US_STATES.map((s, i) => ({ state: s.name, tax: String(1 + (i % 2)) })));
    const s = { ...MAP, axis_units: "trillion" } as ChartSpec;
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: s, rows: small, width: 720 });
    const labels = [...host.querySelectorAll(".figure-legend-slot [data-scale-label]")].map((e) => e.textContent);
    expect(labels).toEqual(["$0.000000000001", "$0.000000000002"]);
    expect([...buildExportSvg(s, small).querySelectorAll("g.tbl-scale-legend > text")].map((t) => t.textContent)).toEqual(labels);
  });

  it("under axis_decimals alone the legend adds as many decimals as two numbers need, past three", () => {
    const close = rows(US_STATES.map((s, i) => ({ state: s.name, tax: String(1 + (i % 2) * 0.00001) })));
    const s = { ...MAP, axis_decimals: 0 } as ChartSpec;
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: s, rows: close, width: 720 });
    const labels = [...host.querySelectorAll(".figure-legend-slot [data-scale-label]")].map((e) => e.textContent);
    // Five decimals, two past the three the legend adds on its own.
    expect(labels).toEqual(["$1.00000", "$1.00001"]);
    expect([...buildExportSvg(s, close).querySelectorAll("g.tbl-scale-legend > text")].map((t) => t.textContent)).toEqual(labels);
    // Without either field the legend stops at three more: the two numbers read the same.
    const plain = document.createElement("div");
    document.body.append(plain);
    mountChart(plain, { spec: MAP, rows: close, width: 720 });
    const capped = [...plain.querySelectorAll(".figure-legend-slot [data-scale-label]")].map((e) => e.textContent);
    expect(capped.length).toBeGreaterThan(0);
    expect(new Set(capped).size).toBe(1);
  });

  it("axis_decimals wins over value_format.decimals", () => {
    expect(statemapModel({ ...MAP, value_format: { decimals: 3 }, axis_decimals: 1 } as ChartSpec, TAX).legendDecimals).toBe(1);
    expect(statemapModel({ ...MAP, value_format: { decimals: 3 } } as ChartSpec, TAX).legendDecimals).toBe(3);
  });

  it("data_units reaches the hover card value, the tile labels and the {value} callout; the legend only with axis_units", () => {
    const r = rows(US_STATES.map((s, i) => ({ state: s.name, tax: String(0.5 + i) })));
    const s = { ...MAP, data_units: "billion", map: { columns: { state: "state", value: "tax" }, labels: [{ pick: "lowest" }] } } as ChartSpec;
    const model = statemapModel(s, r);
    const al = model.states.find((x) => x.abbr === "AL")!;
    expect(al.valueText).toBe("$0.50 billion");
    expect(model.labels[0]!.text).toBe("Lowest: Alabama, $0.50 billion");
    expect(statemapModel({ ...s, tooltip_units: "million" } as ChartSpec, r).states.find((x) => x.abbr === "AL")!.valueText).toBe("$500.0 million");
    // The legend is as without data_units, until axis_units is set.
    const plain = statemapModel({ ...MAP } as ChartSpec, r);
    expect(model.legendFormat(10.5, 0)).toBe(plain.legendFormat(10.5, 0));
    expect(statemapModel({ ...s, axis_units: "million" } as ChartSpec, r).legendFormat(10.5, 0)).toBe("$10,500");
  });
});

describe("validation", () => {
  const bar = (extra: Record<string, unknown>) => validateSpec(spec({ chartType: "bar", xAxisType: "categorical", ...extra }));

  it("accepts each unit and axis_decimals 0 to 10", () => {
    for (const u of ["thousand", "million", "billion", "trillion"]) {
      expect(bar({ data_units: u, axis_units: u }).errors).toEqual([]);
    }
    for (const n of [0, 10]) expect(bar({ axis_decimals: n }).errors).toEqual([]);
  });

  it("rejects a bad unit (auto included) and axis_decimals outside 0 to 10 or not whole", () => {
    for (const f of ["data_units", "axis_units"]) {
      expect(bar({ [f]: "auto" }).valid, f).toBe(false);
      expect(bar({ [f]: "billions" }).errors.join("\n"), f).toMatch(new RegExp(f));
    }
    for (const n of [-1, 11, 1.5]) expect(bar({ axis_decimals: n }).valid, String(n)).toBe(false);
  });

  it("rejected on a treemap and a timeline, accepted on a statemap", () => {
    const fields: Record<string, unknown> = { data_units: "billion", axis_units: "billion", axis_decimals: 1 };
    for (const [f, v] of Object.entries(fields)) {
      expect(validateSpec(spec({ chartType: "treemap", xAxisType: "categorical", [f]: v })).errors.join("\n"))
        .toContain(`${f} is not supported on chartType "treemap"`);
      expect(validateSpec(spec({ chartType: "timeline", xAxisType: "temporal", [f]: v })).errors.join("\n"))
        .toContain(`${f} is not supported on chartType "timeline"`);
    }
    expect(validateSpec({ ...MAP, ...fields } as ChartSpec).errors).toEqual([]);
  });
});
