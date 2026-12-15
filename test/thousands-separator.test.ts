// @vitest-environment jsdom
//
// `thousands_separator: true` groups every value a chart prints with a comma (`2,000`, not `2000`),
// on screen and in the PNG export: the value-axis ticks (vertical, and a horizontal bar's), the hover
// values and the value labels (second describe). Absent, each keeps its ungrouped `toFixed` text. A
// tickLabel hook still wins. Backs the CONFIG-SPEC `thousands_separator` row sentence by sentence.
import { describe, it, expect, beforeEach } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { groupThousands, makeTickFormatter } from "../src/engine/scales";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { formatValue } from "../src/engine/live/hover-options";
import { fallbackSpec } from "../src/engine/horizontal-panes";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { mountHover, cardText, coordTexts, hoverFirstMark, hoverPlotAt, BAR_MARK, DOT_MARK } from "./helpers/hover-harness";

const LINE = {
  chartType: "line",
  title: "T",
  xAxisType: "temporal",
  value_prefix: "$",
  data: "d.csv",
} as unknown as ChartSpec;
const ROWS = [
  { time: "2020", value: "1500" },
  { time: "2021", value: "4200" },
  { time: "2022", value: "6100" },
] as unknown as TidyRow[];

const BAR = {
  chartType: "bar",
  title: "T",
  xAxisType: "categorical",
  orientation: "horizontal",
  columns: { x: "cat", value: "value" },
  data: "d.csv",
} as unknown as ChartSpec;
const BAR_ROWS = [
  { cat: "A", value: "2500" },
  { cat: "B", value: "7400" },
] as unknown as TidyRow[];

describe("groupThousands", () => {
  it("groups the integer digits and leaves the sign and decimals alone", () => {
    expect(groupThousands("0")).toBe("0");
    expect(groupThousands("999")).toBe("999");
    expect(groupThousands("1000")).toBe("1,000");
    expect(groupThousands("-1234567.25")).toBe("-1,234,567.25");
    expect(groupThousands("12.5")).toBe("12.5");
  });

  it("makeTickFormatter groups only when asked, and puts the prefix after the minus sign", () => {
    const aff = { prefix: "$", suffix: "" };
    expect(makeTickFormatter([0, 2000], aff)(-2000)).toBe("-$2000");
    expect(makeTickFormatter([0, 2000], aff, true)(-2000)).toBe("-$2,000");
    expect(makeTickFormatter([0, 0.5, 1000.5], aff, true)(1000.5)).toBe("$1,000.5");
  });
});

describe("thousands_separator on a chart", () => {
  const texts = (spec: ChartSpec, rows: TidyRow[]): string[] => {
    const { svg } = renderChart(spec, rows, { width: 640, height: 400, document });
    return Array.from(svg.querySelectorAll("text")).map((t) => (t.textContent ?? "").trim());
  };

  it("absent: a value tick reads $2000", () => {
    const t = texts(LINE, ROWS);
    expect(t).toContain("$2000");
    expect(t.some((s) => s.includes(","))).toBe(false);
  });

  it("set: the same tick reads $2,000, live and in the PNG export", () => {
    const spec = { ...LINE, thousands_separator: true } as ChartSpec;
    const live = texts(spec, ROWS);
    expect(live).toContain("$2,000");
    expect(live).not.toContain("$2000");
    const png = Array.from(buildExportSvg(spec, ROWS).querySelectorAll("text")).map((t) => (t.textContent ?? "").trim());
    expect(png).toContain("$2,000");
    expect(png).not.toContain("$2000");
  });

  it("set: a horizontal bar's value axis groups too", () => {
    expect(texts(BAR, BAR_ROWS)).toContain("2000");
    const t = texts({ ...BAR, thousands_separator: true } as ChartSpec, BAR_ROWS);
    expect(t).toContain("2,000");
    expect(t).not.toContain("2000");
  });

  it("set: an annotation's {value} token follows the grouped tick format", () => {
    const ann = { annotations: { yAxis: [{ y: 2500, label: "Cap {value}" }] } };
    expect(texts({ ...LINE, ...ann } as ChartSpec, ROWS)).toContain("Cap $2500");
    expect(texts({ ...LINE, ...ann, thousands_separator: true } as ChartSpec, ROWS)).toContain("Cap $2,500");
  });

  it("a tickLabel hook still replaces the tick text", () => {
    const spec = { ...LINE, thousands_separator: true } as ChartSpec;
    const { svg } = renderChart(spec, ROWS, { width: 640, height: 400, document, hooks: { tickLabel: (v) => `v${v}` } });
    const t = Array.from(svg.querySelectorAll("text")).map((x) => x.textContent ?? "");
    expect(t).toContain("v2000");
  });

  it("validation: accepted on a chart with a value axis, rejected on a timeline and a treemap", () => {
    expect(validateSpec({ ...LINE, thousands_separator: true }).valid).toBe(true);
    expect(validateSpec({ ...LINE, thousands_separator: "yes" }).valid).toBe(false);
    const timeline = validateSpec({ chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv", thousands_separator: true });
    expect(timeline.errors.join(" ")).toContain("thousands_separator");
    const treemap = validateSpec({ chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv", thousands_separator: true });
    expect(treemap.errors.join(" ")).toContain("thousands_separator");
  });
});

// Every value a chart prints groups under the option, not just the value axis: hover values (the
// card, the coordinated cursor's pills, a bar's pills, the scatter card's y row) and the printed
// value labels (stacked segment + net, waterfall running total, dumbbell gap, a `points` / `yAxis`
// / value-axis `xAxis` label's `{value}`, with or without `value_format`). Each case pins the text
// off and on, so a surface the option does not reach fails here. Review Focus 5: a negative decimal
// with a prefix reads `-$1,234.5`.
describe("thousands_separator on hover values and value labels", () => {
  const ON = { thousands_separator: true };
  const svgTexts = (svg: SVGSVGElement): string[] =>
    Array.from(svg.querySelectorAll("text")).map((t) => (t.textContent ?? "").trim());
  const live = (spec: ChartSpec, rows: TidyRow[]): string[] =>
    svgTexts(renderChart(spec, rows, { width: 640, height: 400, document }).svg);
  const png = (spec: ChartSpec, rows: TidyRow[]): string[] => svgTexts(buildExportSvg(spec, rows));

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("formatValue groups only when asked, after the minus sign and inside the prefix", () => {
    const aff = { prefix: "$", suffix: "" };
    expect(formatValue(-1234.5, aff, 1)).toBe("-$1234.5");
    expect(formatValue(-1234.5, aff, 1, true)).toBe("-$1,234.5");
    expect(formatValue(1234567, aff, 0, true)).toBe("$1,234,567");
  });

  const HOVER_LINE = { ...LINE, tooltip_decimals: 1 } as ChartSpec;
  const HOVER_ROWS = [
    { time: "2020", value: "1500" },
    { time: "2021", value: "-1234.5" },
    { time: "2022", value: "6100" },
  ] as unknown as TidyRow[];

  it("line hover card value", () => {
    const off = mountHover(HOVER_LINE, HOVER_ROWS);
    hoverPlotAt(off.svgs[0]!, 0.5);
    expect(cardText()).toContain("-$1234.5");
    off.teardown();
    document.body.innerHTML = "";
    const on = mountHover({ ...HOVER_LINE, ...ON } as ChartSpec, HOVER_ROWS);
    hoverPlotAt(on.svgs[0]!, 0.5);
    expect(cardText()).toContain("-$1,234.5");
    expect(cardText()).not.toContain("1234.5");
  });

  it("coordinated cursor pill on a small-multiples figure", () => {
    const fig = {
      ...HOVER_LINE,
      columns: { x: "time", value: "value", facet: "pane" },
      small_multiples: { columns: 2 },
    } as unknown as ChartSpec;
    const rows = ["P1", "P2"].flatMap((pane) => HOVER_ROWS.map((r) => ({ ...r, pane }))) as unknown as TidyRow[];
    const read = (spec: ChartSpec): string[] => {
      document.body.innerHTML = "";
      const m = mountHover(spec, rows, true);
      hoverPlotAt(m.svgs[0]!, 0.5);
      return coordTexts(m.svgs[1]!);
    };
    expect(read(fig)).toContain("-$1234.5");
    expect(read({ ...fig, ...ON } as ChartSpec)).toContain("-$1,234.5");
  });

  it("bar hover pill", () => {
    const bar = { ...BAR, orientation: "vertical", value_prefix: "$", tooltip_decimals: 1 } as unknown as ChartSpec;
    const rows = [{ cat: "A", value: "-1234.5" }, { cat: "B", value: "2000" }] as unknown as TidyRow[];
    const read = (spec: ChartSpec): string[] => {
      document.body.innerHTML = "";
      const m = mountHover(spec, rows);
      hoverFirstMark(m.svgs[0]!, BAR_MARK);
      return coordTexts(m.svgs[0]!);
    };
    expect(read(bar)).toContain("-$1234.5");
    expect(read({ ...bar, ...ON } as ChartSpec)).toContain("-$1,234.5");
  });

  it("scatter hover card y row; its x row groups either way", () => {
    const scatter = {
      chartType: "scatter", title: "T", xAxisType: "numeric", value_prefix: "$", tooltip_decimals: 1,
      columns: { x: "x", value: "y" }, data: "d.csv",
    } as unknown as ChartSpec;
    const rows = [{ x: "1500", y: "-1234.5" }] as unknown as TidyRow[];
    const read = (spec: ChartSpec): string => {
      document.body.innerHTML = "";
      const m = mountHover(spec, rows);
      m.svgs[0]!.querySelector<SVGElement>(DOT_MARK)!.dispatchEvent(
        new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }),
      );
      return cardText();
    };
    const off = read(scatter);
    expect(off).toContain("-$1234.5");
    expect(off).toContain("1,500");
    const on = read({ ...scatter, ...ON } as ChartSpec);
    expect(on).toContain("-$1,234.5");
    expect(on).toContain("1,500");
  });

  const STACK = {
    chartType: "stacked", title: "T", xAxisType: "categorical", value_prefix: "$", data: "d.csv",
    series_order: ["Up", "Down"], valueLabels: { show: true, decimals: 1 }, barStack: { netDisplay: "text" },
  } as unknown as ChartSpec;
  const STACK_ROWS = [
    { time: "A", series: "Up", value: "3000" }, { time: "A", series: "Down", value: "-4234.5" },
    { time: "B", series: "Up", value: "2500" }, { time: "B", series: "Down", value: "-1000" },
  ] as unknown as TidyRow[];

  it("stacked segment and net labels, live and in the PNG export", () => {
    const off = live(STACK, STACK_ROWS);
    expect(off).toContain("$4234.5"); // a segment prints its magnitude
    expect(off).toContain("-$1234.5"); // the net keeps its minus
    for (const t of [live({ ...STACK, ...ON } as ChartSpec, STACK_ROWS), png({ ...STACK, ...ON } as ChartSpec, STACK_ROWS)]) {
      expect(t).toContain("$4,234.5");
      expect(t).toContain("$3,000.0");
      expect(t).toContain("-$1,234.5");
      expect(t).not.toContain("-$1234.5");
    }
  });

  const WATERFALL = {
    chartType: "waterfall", title: "T", xAxisType: "categorical", value_prefix: "$", data: "d.csv",
    columns: { x: "time", value: "value", kind: "kind" }, valueLabels: { show: true, decimals: 1 },
  } as unknown as ChartSpec;
  const WATERFALL_ROWS = [
    { time: "Start", value: "2000", kind: "total" },
    { time: "Cut", value: "-3234.5", kind: "delta" },
  ] as unknown as TidyRow[];

  it("waterfall running-total labels, live and in the PNG export", () => {
    const off = live(WATERFALL, WATERFALL_ROWS);
    expect(off).toContain("-$1234.5");
    expect(off).toContain("$2000.0");
    for (const t of [live({ ...WATERFALL, ...ON } as ChartSpec, WATERFALL_ROWS), png({ ...WATERFALL, ...ON } as ChartSpec, WATERFALL_ROWS)]) {
      expect(t).toContain("-$1,234.5");
      expect(t).toContain("$2,000.0");
    }
  });

  it("waterfall hover delta pill", () => {
    const read = (spec: ChartSpec): string[] => {
      document.body.innerHTML = "";
      const m = mountHover(spec, WATERFALL_ROWS);
      const rect = m.svgs[0]!.querySelectorAll<SVGRectElement>(BAR_MARK)[1]!;
      const cx = +(rect.getAttribute("x") ?? 0) + +(rect.getAttribute("width") ?? 0) / 2;
      m.svgs[0]!.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
        new PointerEvent("pointermove", { clientX: cx, clientY: 200, bubbles: true }),
      );
      return coordTexts(m.svgs[0]!);
    };
    expect(read(WATERFALL)).toContain("-$3234.5");
    expect(read({ ...WATERFALL, ...ON } as ChartSpec)).toContain("-$3,234.5");
  });

  const DUMBBELL = {
    chartType: "dumbbell", title: "T", xAxisType: "categorical", data: "d.csv",
    columns: { category: "c", series: "s", value: "v" },
    gap_annotation: { series_a: "a", series_b: "b", format: { prefix: "$", decimals: 1 } },
  } as unknown as ChartSpec;
  const DUMBBELL_ROWS = [
    { c: "Q1", s: "a", v: "0" }, { c: "Q1", s: "b", v: "1234.5" },
    { c: "Q2", s: "a", v: "10" }, { c: "Q2", s: "b", v: "20" },
  ] as unknown as TidyRow[];

  it("dumbbell gap annotation through its value_format, live and in the PNG export", () => {
    expect(live(DUMBBELL, DUMBBELL_ROWS)).toContain("Δ$1234.5");
    for (const t of [live({ ...DUMBBELL, ...ON } as ChartSpec, DUMBBELL_ROWS), png({ ...DUMBBELL, ...ON } as ChartSpec, DUMBBELL_ROWS)]) {
      expect(t).toContain("Δ$1,234.5");
      expect(t).toContain("Δ$10.0");
    }
  });

  it("points label {value}: the tick-format fallback and an explicit value_format", () => {
    const ann = (p: Record<string, unknown>): ChartSpec =>
      ({ ...LINE, annotations: { points: [{ x: "2021", label: "P {value}", ...p }] } }) as unknown as ChartSpec;
    const fallback = ann({ y: 2500 });
    expect(live(fallback, ROWS)).toContain("P $2500");
    expect(live({ ...fallback, ...ON } as ChartSpec, ROWS)).toContain("P $2,500");
    // value_format keeps its own sign placement (the prefix before the minus), grouped or not.
    const explicit = ann({ y: -1234.5, value_format: { prefix: "$", decimals: 1 } });
    expect(live(explicit, ROWS)).toContain("P $-1234.5");
    for (const t of [live({ ...explicit, ...ON } as ChartSpec, ROWS), png({ ...explicit, ...ON } as ChartSpec, ROWS)]) {
      expect(t).toContain("P $-1,234.5");
    }
  });

  it("yAxis label {value} through value_format, in the frame and on its legend row", () => {
    const spec = {
      ...LINE,
      annotations: { yAxis: [{ y: 2500, label: "Cap {value}", value_format: { prefix: "$", decimals: 0 } }] },
    } as unknown as ChartSpec;
    expect(live(spec, ROWS)).toContain("Cap $2500");
    expect(live({ ...spec, ...ON } as ChartSpec, ROWS)).toContain("Cap $2,500");
    const keyed = {
      ...spec,
      ...ON,
      annotations: { yAxis: [{ y: 2500, label: "Cap {value}", legend: true, value_format: { prefix: "$", decimals: 0 } }] },
    } as unknown as ChartSpec;
    const { legendItems } = renderChart(keyed, ROWS, { width: 640, height: 400, document });
    expect(legendItems?.map((i) => i.label)).toContain("Cap $2,500");
    expect(png(keyed, ROWS).join(" ")).toContain("Cap $2,500");
  });

  it("xAxis label {value} through value_format on a horizontal bar, stack and dumbbell, whose value axis is x", () => {
    const marker = { annotations: { xAxis: [{ x: 2500, label: "Cap {value}", value_format: { prefix: "$", decimals: 0 } }] } };
    const stack = { ...STACK, orientation: "horizontal", valueLabels: undefined, barStack: undefined } as unknown as ChartSpec;
    const cases: Array<[ChartSpec, TidyRow[]]> = [[BAR, BAR_ROWS], [stack, STACK_ROWS], [DUMBBELL, DUMBBELL_ROWS]];
    for (const [base, rows] of cases) {
      const spec = { ...base, ...marker } as unknown as ChartSpec;
      expect(live(spec, rows), base.chartType).toContain("Cap $2500");
      expect(live({ ...spec, ...ON } as ChartSpec, rows), base.chartType).toContain("Cap $2,500");
      expect(png({ ...spec, ...ON } as ChartSpec, rows), base.chartType).toContain("Cap $2,500");
    }
    const keyed = {
      ...BAR,
      ...ON,
      annotations: { xAxis: [{ x: 2500, label: "Cap {value}", legend: true, value_format: { prefix: "$", decimals: 0 } }] },
    } as unknown as ChartSpec;
    const { legendItems } = renderChart(keyed, BAR_ROWS, { width: 640, height: 400, document });
    expect(legendItems?.map((i) => i.label)).toContain("Cap $2,500");
  });

  it("xAxis label {value} with no value_format: the raw x groups where x is the value axis, not on a numeric x", () => {
    const marker = { annotations: { xAxis: [{ x: "2500", label: "Cap {value}" }] } };
    const spec = { ...BAR, ...marker } as unknown as ChartSpec;
    expect(live(spec, BAR_ROWS)).toContain("Cap 2500");
    expect(png(spec, BAR_ROWS)).toContain("Cap 2500");
    expect(live({ ...spec, ...ON } as ChartSpec, BAR_ROWS)).toContain("Cap 2,500");
    expect(png({ ...spec, ...ON } as ChartSpec, BAR_ROWS)).toContain("Cap 2,500");
    const numeric = {
      chartType: "line", title: "T", xAxisType: "numeric", columns: { x: "x", value: "y" }, data: "d.csv", ...ON,
      annotations: { xAxis: [{ x: "2500", label: "At {value}" }] },
    } as unknown as ChartSpec;
    const rows = [{ x: "1000", y: "1" }, { x: "4000", y: "2" }] as unknown as TidyRow[];
    expect(live(numeric, rows)).toContain("At 2500");
    expect(png(numeric, rows)).toContain("At 2500");
  });

  it("the horizontal panes' narrow fallback: a pane line's xAxis {value} groups as it is substituted", () => {
    const spec = {
      ...BAR,
      columns: { x: "cat", value: "value", series: "pane", facet: "pane" },
      small_multiples: { columns: 2 },
      annotations: { xAxis: [{ x: 2500, facet: "P1", label: "Cap {value}", value_format: { prefix: "$", decimals: 0 } }] },
    } as unknown as ChartSpec;
    const rows = ["P1", "P2"].flatMap((pane) => BAR_ROWS.map((r) => ({ ...r, pane }))) as unknown as TidyRow[];
    const label = (s: ChartSpec): string | undefined => fallbackSpec(s, rows, "grouped").spec.annotations?.xAxis?.[0]?.label;
    expect(label(spec)).toBe("P1: Cap $2500");
    expect(label({ ...spec, ...ON } as ChartSpec)).toBe("P1: Cap $2,500");
  });

  it("numeric x is out of scope: its ticks and an xAxis marker's {value} on it read the same either way", () => {
    const numeric = {
      chartType: "line", title: "T", xAxisType: "numeric", columns: { x: "x", value: "y" }, data: "d.csv",
      annotations: { xAxis: [{ x: 2500, label: "At {value}", value_format: { decimals: 0 } }] },
    } as unknown as ChartSpec;
    const rows = [{ x: "1000", y: "1" }, { x: "4000", y: "2" }] as unknown as TidyRow[];
    const off = live(numeric, rows);
    const on = live({ ...numeric, ...ON } as ChartSpec, rows);
    expect(off).toContain("2,000");
    expect(off).toContain("At 2500");
    expect(on.filter((t) => /^[\d,]+$/.test(t))).toEqual(off.filter((t) => /^[\d,]+$/.test(t)));
    expect(on).toContain("At 2500");
  });
});
