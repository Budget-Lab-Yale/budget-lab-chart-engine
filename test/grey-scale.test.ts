// @vitest-environment jsdom
//
// The neutral grey tonal scale (Style-Guide palette 0.3.0): `grey-50` … `grey-700` (alias `gray-*`)
// at the hue tiers' L* values. A full colour family — named tiers, `series_ramp: grey`,
// `barStack.mono.base: grey` — that is NOT categorical, so nothing ever assigns it automatically.
// The plain `grey` token stays `#6D6D6D` and stays OFF the grey ramp: `locateOnRamp` placing it
// there would move the hatch and treemap output of every published figure that uses `grey`.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { resolveColor, rampScale, monoScale, tblColorScale, locateOnRamp } from "../src/engine/palette";
import { monoBaseError } from "../src/spec/color-ref";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const GREY: Record<string, string> = {
  "50": "#D4D4D4",
  "100": "#B9B9B9",
  "200": "#9E9E9E",
  "300": "#848484",
  "400": "#6A6A6A",
  "500": "#525252",
  "600": "#3B3B3B",
  "700": "#262626",
};
const GREY_HEXES = new Set(Object.values(GREY));

const BAR = {
  chartType: "bar",
  title: "t",
  data: "d.csv",
  xAxisType: "categorical",
  columns: { x: "time", value: "value", series: "series" },
} as unknown as ChartSpec;

const ROWS = ["A", "B", "C"].flatMap((series, si) =>
  ["2020", "2021"].map((time, i) => ({ time, series, value: String(si + i + 1) })),
) as unknown as TidyRow[];

const fills = (svg: Element): Map<string, string> => {
  const m = new Map<string, string>();
  for (const r of svg.querySelectorAll('g[aria-label="bar"] rect[data-series]')) {
    m.set(r.getAttribute("data-series")!, r.getAttribute("fill")!.toUpperCase());
  }
  return m;
};

describe("grey tier names", () => {
  it("every grey-<tier> and gray-<tier> resolves to its tier hex", () => {
    for (const [tier, hex] of Object.entries(GREY)) {
      expect(resolveColor(`grey-${tier}`)?.toUpperCase()).toBe(hex);
      expect(resolveColor(`gray-${tier}`)?.toUpperCase()).toBe(hex);
    }
  });

  it("plain grey and gray are unchanged", () => {
    expect(resolveColor("grey")?.toUpperCase()).toBe("#6D6D6D");
    expect(resolveColor("gray")?.toUpperCase()).toBe("#6D6D6D");
  });

  it("validation accepts a tier and rejects a tier grey does not ship, naming the real tiers", () => {
    expect(validateSpec({ ...BAR, series_colors: { A: "grey-100" } }).valid).toBe(true);
    expect(validateSpec({ ...BAR, series_colors: { A: "gray-700" } }).valid).toBe(true);
    for (const bad of ["grey-800", "grey-250"]) {
      const r = validateSpec({ ...BAR, series_colors: { A: bad } });
      expect(r.valid).toBe(false);
      expect(r.errors.join("\n")).toMatch(/"grey" ships tiers 50 100 200 300 400 500 600 700/);
    }
  });
});

describe("series_ramp: grey", () => {
  it("validates for grey and gray", () => {
    expect(validateSpec({ ...BAR, series_ramp: "grey" } as ChartSpec).valid).toBe(true);
    expect(validateSpec({ ...BAR, series_ramp: "gray" } as ChartSpec).valid).toBe(true);
  });

  it("3 shades are tiers 100, 400, 700, the same for the alias", () => {
    expect(rampScale("grey", 3).map((h) => h.toUpperCase())).toEqual([GREY["100"], GREY["400"], GREY["700"]]);
    expect(rampScale("gray", 3)).toEqual(rampScale("grey", 3));
  });

  it("paints a rendered chart's series in grey tiers, live and export alike", () => {
    const spec = { ...BAR, series_ramp: "grey" } as ChartSpec;
    const want = new Map([
      ["A", GREY["100"]],
      ["B", GREY["400"]],
      ["C", GREY["700"]],
    ]);
    expect(fills(renderChart(spec, ROWS).svg)).toEqual(want);
    expect(fills(buildExportSvg(spec, ROWS))).toEqual(want);
  });
});

describe("barStack.mono.base: grey", () => {
  it("is a valid mono base, and monoScale pulls the grey tiers darkest-first", () => {
    expect(monoBaseError("barStack.mono.base", "grey")).toBeNull();
    expect(monoBaseError("barStack.mono.base", "gray")).toBeNull();
    expect(monoScale("grey", 4).map((h) => h.toUpperCase())).toEqual([GREY["700"], GREY["600"], GREY["500"], GREY["400"]]);
  });

  it("a rendered mono stack paints only grey tiers", () => {
    const spec = { ...BAR, chartType: "stacked", barStack: { mono: { base: "grey" } } } as unknown as ChartSpec;
    expect(validateSpec(spec).valid).toBe(true);
    const painted = [...fills(renderChart(spec, ROWS).svg).values()];
    expect(painted).toHaveLength(3);
    for (const f of painted) expect(GREY_HEXES.has(f)).toBe(true);
  });
});

describe("grey is never assigned automatically", () => {
  it("no grey tier is in the default or the extended palette", () => {
    for (const c of [...tblColorScale(14), ...tblColorScale(30, { extended: true })]) {
      expect(GREY_HEXES.has(c.toUpperCase())).toBe(false);
    }
  });
});

describe("ramp location (hatch, treemap)", () => {
  it("plain grey stays off the grey ramp, so its published output cannot move", () => {
    expect(locateOnRamp("#6D6D6D")).toBeNull();
  });

  it("a grey tier hex locates on the grey ramp", () => {
    const loc = locateOnRamp(GREY["200"]!);
    expect(loc?.family).toBe("grey");
    expect(loc?.index).toBe(2);
  });
});
