// @vitest-environment jsdom
//
// `thousands_separator: true` groups the value-axis tick labels with a comma (`2,000`, not `2000`),
// on screen and in the PNG export, on a vertical value axis and on a horizontal bar's value axis.
// Absent, the ticks keep their ungrouped `toFixed` text. A tickLabel hook still wins.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { groupThousands, makeTickFormatter } from "../src/engine/scales";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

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
