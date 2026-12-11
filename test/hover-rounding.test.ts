// @vitest-environment jsdom
//
// `tooltip_units` and `tooltip_significant_digits`: how hover values round, on every chart type that
// hovers: the floating card, the coordinated cursor's value pills (standalone bar/stack/waterfall
// and every small-multiples pane), and the legend-highlight pills. Both are opt-in: without them a
// hover is unchanged.
import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { formatHoverAmount, significantFixed, type HoverRounding } from "../src/engine/number-words";
import {
  mountHover, cardText, cardHtml, coordTexts, hoverFirstMark, hoverPlotAt,
  BAR_MARK, HIST_MARK, DOT_MARK,
} from "./helpers/hover-harness";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { validateSpec } from "../src/spec/validate";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

beforeEach(() => {
  document.body.innerHTML = "";
});

// jsdom has no canvas: return null quietly; text measurement takes the same fallback either way.
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const spec = (s: Record<string, unknown>): ChartSpec => ({ title: "t", data: "inline", ...s }) as unknown as ChartSpec;
const rows = (r: Array<Record<string, string>>): TidyRow[] => r as unknown as TidyRow[];
const DOLLARS = { prefix: "$", suffix: "" };
const NONE = { prefix: "", suffix: "" };

/** The rounding hoverValueFormat builds for a spec with no `tooltip_decimals`. */
const R = (o: Partial<HoverRounding>): HoverRounding => ({ unitDecimals: 1, plainDecimals: 0, group: false, ...o });

describe("formatHoverAmount", () => {
  it.each([
    // auto: the largest of million / billion / trillion the value reaches, one decimal.
    ["auto", 641732e6, DOLLARS, R({ units: "auto" }), "$641.7 billion"],
    ["auto", 22.9e6, NONE, R({ units: "auto" }), "22.9 million"],
    ["auto", -1.2e12, DOLLARS, R({ units: "auto" }), "-$1.2 trillion"],
    ["auto", 5.31e15, NONE, R({ units: "auto" }), "5,310.0 trillion"],
    // Rounding up across a word moves to the next one, never "1,000.0 million".
    ["auto", 999_999_999, NONE, R({ units: "auto" }), "1.0 billion"],
    ["auto", 999_999.999, NONE, R({ units: "auto" }), "1.0 million"],
    // auto under a million: grouped digits, at tooltip_decimals, else 0.
    ["auto", 95226, DOLLARS, R({ units: "auto" }), "$95,226"],
    ["auto", 95226.456, DOLLARS, R({ units: "auto", plainDecimals: 2 }), "$95,226.46"],
    ["auto", 999_999, NONE, R({ units: "auto" }), "999,999"],
    ["auto", 0, NONE, R({ units: "auto" }), "0"],
    // A value that rounds to zero carries no minus sign.
    ["auto", -0.001, NONE, R({ units: "auto" }), "0"],
    // Tiny values at significant digits: no toFixed past 100 places.
    ["none", 1e-100, NONE, R({ significant: 3 }), `0.${"0".repeat(99)}100`],
    ["none", 0.000123, NONE, R({ significant: 3 }), "0.000123"],
    ["auto", -0.000123, DOLLARS, R({ units: "auto", significant: 3 }), "-$0.000123"],
    // A fixed unit divides at any size and groups the integer part.
    ["million", 1_717_857e6, DOLLARS, R({ units: "million" }), "$1,717,857.0 million"],
    ["million", 500, NONE, R({ units: "million" }), "0.0 million"],
    ["thousand", 95226, DOLLARS, R({ units: "thousand" }), "$95.2 thousand"],
    ["billion", -641732e6, DOLLARS, R({ units: "billion", unitDecimals: 0 }), "-$642 billion"],
    ["trillion", 641732e6, NONE, R({ units: "trillion", unitDecimals: 2 }), "0.64 trillion"],
    // tooltip_decimals with a unit.
    ["auto", 641732e6, DOLLARS, R({ units: "auto", unitDecimals: 2 }), "$641.73 billion"],
    // Significant digits, after unit scaling; no decimal zeros past them.
    ["auto", 641732e6, DOLLARS, R({ units: "auto", significant: 3 }), "$642 billion"],
    ["auto", 1.5e9, DOLLARS, R({ units: "auto", significant: 3 }), "$1.50 billion"],
    ["auto", 1.5e9, DOLLARS, R({ units: "auto", significant: 2 }), "$1.5 billion"],
    ["auto", 999.97e6, NONE, R({ units: "auto", significant: 3 }), "1.00 billion"],
    ["auto", 95226, NONE, R({ units: "auto", significant: 2 }), "95,000"],
    ["million", 1_717_857e6, NONE, R({ units: "million", significant: 3 }), "1,720,000 million"],
    ["auto", -1.234e12, DOLLARS, R({ units: "auto", significant: 2 }), "-$1.2 trillion"],
    // Significant digits with no unit: grouped only under thousands_separator.
    ["none", 1234.5678, NONE, R({ significant: 3 }), "1230"],
    ["none", 1234.5678, NONE, R({ significant: 3, group: true }), "1,230"],
    ["none", 0.012345, { prefix: "", suffix: "%" }, R({ significant: 2 }), "0.012%"],
    ["none", 0, NONE, R({ significant: 3 }), "0"],
    ["none", -12.345, DOLLARS, R({ significant: 3 }), "-$12.3"],
    ["auto", Number.NaN, NONE, R({ units: "auto" }), "—"],
  ])("%s: %s → %s", (_label, v, affixes, o, out) => {
    expect(formatHoverAmount(v as number, affixes, o as HoverRounding)).toBe(out);
  });

  it("significantFixed", () => {
    expect(significantFixed(641.7, 3)).toBe("642");
    expect(significantFixed(1.5, 3)).toBe("1.50");
    expect(significantFixed(0.012345, 3)).toBe("0.0123");
    expect(significantFixed(999.7, 3)).toBe("1000");
    expect(significantFixed(1717857, 3)).toBe("1720000");
    expect(significantFixed(0, 3)).toBe("0");
    expect(significantFixed(3, 1)).toBe("3");
    expect(significantFixed(1e-100, 3)).toBe(`0.${"0".repeat(99)}100`);
    expect(significantFixed(0.000123, 3)).toBe("0.000123");
    expect(significantFixed(1.5e21, 2)).toBe("1500000000000000000000");
  });
});

// ---------------------------------------------------------------------------
// Fixtures: Data Book-shaped dollar amounts.
// ---------------------------------------------------------------------------

const BIG = { A: 641732e6, B: 22.9e6 };
const catRows = (pane?: string): TidyRow[] =>
  rows([
    { time: "Up", series: "S", value: String(BIG.A) },
    { time: "Down", series: "S", value: String(BIG.B) },
  ].map((r) => ({ ...(pane ? { pane } : {}), ...r })));
const twoPanes = (): TidyRow[] => [...catRows("P1"), ...catRows("P2")];
const PANES = { columns: { x: "time", value: "value", series: "series", facet: "pane" }, small_multiples: { columns: 2 } };
const PANES_CARD = { ...PANES, small_multiples: { columns: 2, coordinated_cursor: false } };

const lineRows = (pane?: string): TidyRow[] =>
  rows(["2020-01-01", "2021-01-01", "2022-01-01"].map((t, i) => ({
    ...(pane ? { pane } : {}),
    time: t, series: "S", value: String(BIG.A * (i + 1)),
  })));

const wfRows = (pane?: string): TidyRow[] =>
  rows([["Start", String(BIG.A), "total"], ["Up", String(BIG.B), "delta"], ["Down", "-1200000000", "delta"], ["End", "", "total"]]
    .map(([t, v, k]) => ({ ...(pane ? { pane } : {}), time: t!, value: v!, kind: k! })));
const WF_COLS = (f: boolean) => ({ columns: { x: "time", value: "value", kind: "kind", ...(f ? { facet: "pane" } : {}) } });

/** Hover the nth bar's centre through the band hit rect (the first bar of a waterfall is a total). */
function hoverNthBar(svg: SVGSVGElement, n: number): void {
  const vb = svg.viewBox.baseVal;
  const mark = Array.from(svg.querySelectorAll<SVGGraphicsElement>(BAR_MARK))[n]!;
  const cx = parseFloat(mark.getAttribute("x")!) + parseFloat(mark.getAttribute("width") ?? "0") / 2;
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: cx, clientY: vb.height / 2, bubbles: true }),
  );
}

const AUTO = { tooltip_units: "auto", value_prefix: "$" };

describe("tooltip_units: auto", () => {
  it("line: the card", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", ...AUTO }), lineRows());
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$641.7 billion");
  });

  it("area and categorical-x line: the card", () => {
    mountHover(spec({ chartType: "area", xAxisType: "temporal", ...AUTO }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$641.7 billion");
    document.body.innerHTML = "";
    const m = mountHover(spec({ chartType: "line", xAxisType: "categorical", ...AUTO }), catRows());
    hoverFirstMark(m.svgs[0]!, "nothing-matches");
    expect(cardText()).toMatch(/\$641\.7 billion|\$22\.9 million/);
  });

  it("line: a coordinated pane's pills", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", data: "d.csv", ...PANES, ...AUTO }),
      [...lineRows("P1"), ...lineRows("P2")], true);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641.7 billion");
    expect(coordTexts(m.svgs[1]!)).toContain("$641.7 billion");
  });

  it("bar: the standalone value pill", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...AUTO }), catRows());
    hoverNthBar(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641.7 billion");
  });

  it("bar: a pane's card (coordinated_cursor: false)", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", data: "d.csv", ...PANES_CARD, ...AUTO }), twoPanes(), true);
    hoverNthBar(m.svgs[0]!, 1);
    expect(cardText()).toContain("$22.9 million");
  });

  it("bar: legend-highlight pills, a value under a million as grouped digits", () => {
    const r = rows([{ time: "Up", series: "S", value: String(BIG.A) }, { time: "Up", series: "T", value: "95226" }]);
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...AUTO }), r);
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="T"]')!.dispatchEvent(new Event("pointerenter"));
    const hl = Array.from(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text")).map((t) => t.textContent);
    expect(hl).toEqual(["$95,226"]);
  });

  it("stacked: the pills and the card, its Total row included", () => {
    const r = rows([{ time: "Up", series: "S", value: String(BIG.A) }, { time: "Up", series: "T", value: String(BIG.B) }]);
    const pills = mountHover(spec({ chartType: "stacked", xAxisType: "categorical", ...AUTO }), r);
    hoverNthBar(pills.svgs[0]!, 0);
    expect(coordTexts(pills.svgs[0]!)).toEqual(expect.arrayContaining(["$641.7 billion", "$22.9 million"]));
    document.body.innerHTML = "";
    mountHover(spec({ chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" }, ...AUTO }), r);
    hoverNthBar(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$641.7 billion");
    expect(cardText()).toContain("$22.9 million");
    expect(cardText()).toContain("$641.8 billion");
  });

  it("waterfall: the delta and total pills, and a pane's card", () => {
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), ...AUTO }), wfRows());
    hoverNthBar(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641.7 billion");
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("+$22.9 million");
    hoverNthBar(m.svgs[0]!, 2);
    expect(coordTexts(m.svgs[0]!)).toContain("-$1.2 billion");
    // A blank-valued total reads the running total.
    hoverNthBar(m.svgs[0]!, 3);
    expect(coordTexts(m.svgs[0]!)).toContain("$640.6 billion");
    document.body.innerHTML = "";
    const p = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", data: "d.csv", ...WF_COLS(true), small_multiples: { columns: 2, coordinated_cursor: false }, ...AUTO }),
      [...wfRows("P1"), ...wfRows("P2")], true);
    hoverNthBar(p.svgs[0]!, 1);
    expect(cardText()).toContain("$22.9 million");
  });

  it("scatter, dot plot, dumbbell and histogram cards", () => {
    const sc = mountHover(spec({ chartType: "scatter", xAxisType: "numeric", ...AUTO }),
      rows([{ time: "1", series: "S", value: String(BIG.A) }]));
    sc.svgs[0]!.querySelector(DOT_MARK)!.dispatchEvent(new PointerEvent("pointerenter", { clientX: 1, clientY: 1 }));
    expect(cardText()).toContain("$641.7 billion");
    document.body.innerHTML = "";
    for (const chartType of ["dotplot", "dumbbell"]) {
      const m = mountHover(spec({ chartType, xAxisType: "categorical", ...AUTO }),
        rows([{ time: "Up", series: "S", value: String(BIG.A) }, { time: "Up", series: "T", value: String(BIG.B) }]));
      hoverFirstMark(m.svgs[0]!, DOT_MARK);
      expect(cardText(), chartType).toContain("$641.7 billion");
      document.body.innerHTML = "";
    }
    const h = mountHover(spec({ chartType: "histogram", xAxisType: "numeric", columns: { x: "amount", value: "w" }, histogram: { weight: "w", bins: 2 }, tooltip_units: "auto" }),
      rows([{ amount: "1", w: "3000000" }, { amount: "2", w: "4000000" }, { amount: "9", w: "1" }]));
    hoverFirstMark(h.svgs[0]!, HIST_MARK);
    expect(cardText()).toContain("7.0 million");
  });

  it("overlay tooltip rows", () => {
    const r = rows([0, 1, 2, 3].map((x) => ({ t: String(x), v: String(1e9 + x), fit: String(2e9 + x * 1e8) })));
    const m = mountHover(spec({
      chartType: "line", xAxisType: "numeric", columns: { x: "t", value: "v" }, value_prefix: "$",
      tooltip_units: "auto", overlays: [{ column: "fit", label: "Trend", tooltip: true }],
    }), r);
    hoverPlotAt(m.svgs[0]!, 0);
    const overlay = document.querySelector(".tbl-tooltip .tbl-tooltip-row--overlay .tbl-tooltip-value")!;
    expect(overlay.textContent).toBe("$2.0 billion");
  });

  it("under a million, tooltip_decimals sets the decimals, else none", () => {
    expect(barPill("95226.4", { value_prefix: "$", tooltip_units: "auto" })).toContain("$95,226");
    expect(barPill("95226.4", { value_prefix: "$", tooltip_units: "auto", tooltip_decimals: 2 })).toContain("$95,226.40");
  });

  it("a tiny value at significant digits does not throw", () => {
    expect(barPill("1e-100", { tooltip_significant_digits: 3 })).toContain(`0.${"0".repeat(99)}100`);
    expect(barPill("0.000123", { tooltip_significant_digits: 3 })).toContain("0.000123");
  });

  it("tooltip_decimals sets the decimals with a unit, on a waterfall's pills too", () => {
    mountHover(spec({ chartType: "line", xAxisType: "temporal", tooltip_decimals: 2, ...AUTO }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$641.73 billion");
    document.body.innerHTML = "";
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), tooltip_decimals: 2, ...AUTO }), wfRows());
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("+$22.90 million");
  });

  it("a waterfall's sub-million delta keeps the running-total precision, grouped", () => {
    const r = rows([["Start", "10000", "total"], ["Up", "2500.5", "delta"], ["Down", "-1.25", "delta"]]
      .map(([time, value, kind]) => ({ time: time!, value: value!, kind: kind! })));
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), ...AUTO }), r);
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("+$2,500.50");
  });
});

/** The standalone bar pill for one value, with `extra` on the spec. */
function barPill(value: string, extra: Record<string, unknown>): string[] {
  document.body.innerHTML = "";
  const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...extra }), rows([{ time: "Up", series: "S", value }]));
  hoverNthBar(m.svgs[0]!, 0);
  return coordTexts(m.svgs[0]!);
}

describe("tooltip_units: a fixed unit, and tooltip_significant_digits", () => {
  it("a fixed unit divides by it and groups the integer part", () => {
    expect(barPill(String(1_717_857e6), { value_prefix: "$", tooltip_units: "million" })).toContain("$1,717,857.0 million");
    expect(barPill(String(-1.2e12), { value_prefix: "$", tooltip_units: "billion" })).toContain("-$1,200.0 billion");
  });

  it("the affixes wrap the unit word", () => {
    expect(barPill("1000000", { value_prefix: "$", value_suffix: " total", tooltip_units: "auto" })).toContain("$1.0 million total");
    expect(barPill("-1000000", { value_prefix: "$", tooltip_units: "auto" })).toContain("-$1.0 million");
  });

  it("significant digits round after unit scaling", () => {
    expect(barPill(String(BIG.A), { value_prefix: "$", tooltip_units: "auto", tooltip_significant_digits: 3 })).toContain("$642 billion");
    expect(barPill("1500000000", { value_prefix: "$", tooltip_units: "auto", tooltip_significant_digits: 3 })).toContain("$1.50 billion");
    expect(barPill("1234.5678", { tooltip_significant_digits: 3 })).toContain("1230");
    expect(barPill("1234.5678", { tooltip_significant_digits: 3, thousands_separator: true })).toContain("1,230");
  });

  it("significant digits replace a waterfall pill's running-total precision", () => {
    const r = rows([["Start", "10", "total"], ["Up", "2.5", "delta"], ["Down", "-1.25", "delta"]]
      .map(([time, value, kind]) => ({ time: time!, value: value!, kind: kind! })));
    const pills = (extra: Record<string, unknown>): string[] => {
      document.body.innerHTML = "";
      const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), ...extra }), r);
      hoverNthBar(m.svgs[0]!, 1);
      return coordTexts(m.svgs[0]!);
    };
    expect(pills({})).toContain("+2.50");
    expect(pills({ tooltip_significant_digits: 1 })).toContain("+3");
  });

  it("the line card takes them", () => {
    mountHover(spec({ chartType: "line", xAxisType: "temporal", value_prefix: "$", tooltip_units: "billion", tooltip_significant_digits: 2 }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$640 billion");
  });
});

describe("defaults", () => {
  it.each([
    ["12.5", { value_suffix: "%" }, "12.50%"],
    ["-0.3", {}, "-0.30"],
    ["999999.7", { value_prefix: "$" }, "$999999.70"],
    ["999999.7", { value_prefix: "$", thousands_separator: true }, "$999,999.70"],
    ["641732000000", { value_prefix: "$" }, "$641732000000.00"],
  ])("without either field %s prints as before", (value, extra, shown) => {
    expect(barPill(value, extra)).toContain(shown);
  });

  it("the card is unchanged without either field", () => {
    mountHover(spec({ chartType: "line", xAxisType: "temporal", value_prefix: "$" }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardHtml()).toContain("$641732000000.00");
  });
});

describe("static output", () => {
  it("neither field changes the drawn chart or the PNG export", () => {
    for (const chartType of ["line", "bar", "waterfall"]) {
      const base = chartType === "line"
        ? { chartType, xAxisType: "temporal", value_prefix: "$" }
        : { chartType, xAxisType: "categorical", value_prefix: "$", ...(chartType === "waterfall" ? WF_COLS(false) : {}) };
      const data = chartType === "line" ? lineRows() : chartType === "waterfall" ? wfRows() : catRows();
      const on = { ...base, tooltip_units: "auto", tooltip_significant_digits: 3 };
      expect(buildExportSvg(spec(on), data).outerHTML, chartType).toBe(buildExportSvg(spec(base), data).outerHTML);
      document.body.innerHTML = "";
      const live = (s: Record<string, unknown>): string =>
        mountHover(spec(s), data).container.querySelector(".figure-canvas svg")!.outerHTML;
      expect(live(on), chartType).toBe(live(base));
    }
  });
});

describe("validation", () => {
  const bar = (extra: Record<string, unknown>) => validateSpec(spec({ chartType: "bar", xAxisType: "categorical", ...extra }));

  it("accepts every unit and 1 to 6 significant digits", () => {
    for (const u of ["auto", "thousand", "million", "billion", "trillion"]) expect(bar({ tooltip_units: u }).errors).toEqual([]);
    for (const n of [1, 6]) expect(bar({ tooltip_significant_digits: n }).errors).toEqual([]);
  });

  it("rejects a bad unit and significant digits outside 1 to 6 or not whole", () => {
    expect(bar({ tooltip_units: "millions" }).errors.join("\n")).toMatch(/tooltip_units/);
    for (const n of [0, 7, 2.5]) expect(bar({ tooltip_significant_digits: n }).valid, String(n)).toBe(false);
  });

  it("rejects tooltip_significant_digits with tooltip_decimals", () => {
    expect(bar({ tooltip_significant_digits: 3, tooltip_decimals: 1 }).errors).toEqual([
      "tooltip_significant_digits and tooltip_decimals cannot both be set: give one or the other",
    ]);
  });

  it("rejects the hover fields on a treemap and a timeline", () => {
    const fields: Record<string, unknown> = {
      tooltip_units: "auto", tooltip_significant_digits: 3, tooltip_pill_names: true, tooltip_hide_empty: true,
    };
    for (const [f, v] of Object.entries(fields)) {
      expect(validateSpec(spec({ chartType: "treemap", xAxisType: "categorical", [f]: v })).errors.join("\n"))
        .toContain(`${f} is not supported on chartType "treemap"`);
      expect(validateSpec(spec({ chartType: "timeline", xAxisType: "temporal", [f]: v })).errors.join("\n"))
        .toContain(`${f} is not supported on chartType "timeline"`);
    }
  });

  it("the removed fields are unknown properties", () => {
    expect(bar({ tooltip_value_words: true }).errors.join("\n")).toMatch(/unknown property "tooltip_value_words"/);
    expect(bar({ tooltip_text_column: "c" }).errors.join("\n")).toMatch(/unknown property "tooltip_text_column"/);
  });
});
