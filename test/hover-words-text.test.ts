// @vitest-environment jsdom
//
// `tooltip_value_words` (hover values as readable amounts) and `tooltip_text_column` (a row's own
// hover text in place of its value), on every chart type that hovers: the floating card, the
// coordinated cursor's value pills (standalone bar/stack/waterfall and every small-multiples pane),
// and the legend-highlight pills. Both fields are opt-in: without them a hover is unchanged.
import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { valueWords } from "../src/engine/number-words";
import {
  mountHover, cardShown, cardText, cardHtml, coordTexts, hoverFirstMark, hoverPlotAt,
  BAR_MARK, HIST_MARK, DOT_MARK,
} from "./helpers/hover-harness";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { validateSpec, validateChartData } from "../src/spec/validate";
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

describe("valueWords", () => {
  it.each([
    [641732e6, DOLLARS, undefined, "$641.7 billion"],
    [22.9e6, NONE, undefined, "22.9 million"],
    [95226, NONE, undefined, "95,226"],
    [-1.2e12, DOLLARS, undefined, "-$1.2 trillion"],
    [0, NONE, undefined, "0"],
    [999_999, NONE, undefined, "999,999"],
    // Rounding up across a scale word moves to the next word, never "1,000.0 million".
    [999_999_999, NONE, undefined, "1.0 billion"],
    [999_999.7, NONE, undefined, "1.0 million"],
    [5.31e15, NONE, undefined, "5,310.0 trillion"],
    // `decimals` applies to both ranges.
    [641732e6, DOLLARS, 2, "$641.73 billion"],
    [1234.5678, NONE, 2, "1,234.57"],
    // A value that rounds to zero carries no minus sign.
    [-0.3, NONE, undefined, "0"],
    [12, { prefix: "", suffix: "%" }, undefined, "12%"],
    [Number.NaN, NONE, undefined, "—"],
  ])("%s → %s", (v, affixes, decimals, out) => {
    expect(valueWords(v as number, affixes, decimals as number | undefined)).toBe(out);
  });
});

// ---------------------------------------------------------------------------
// Fixtures: Data Book-shaped dollar amounts, with a `cell` text column (blank on one row).
// ---------------------------------------------------------------------------

const BIG = { A: 641732e6, B: 22.9e6 };
const catRows = (pane?: string): TidyRow[] =>
  rows([
    { time: "Up", series: "S", value: String(BIG.A), cell: "$641,732 million" },
    { time: "Down", series: "S", value: String(BIG.B), cell: "" },
  ].map((r) => ({ ...(pane ? { pane } : {}), ...r })));
const twoPanes = (): TidyRow[] => [...catRows("P1"), ...catRows("P2")];
const PANES = { columns: { x: "time", value: "value", series: "series", facet: "pane" }, small_multiples: { columns: 2 } };
const PANES_CARD = { ...PANES, small_multiples: { columns: 2, coordinated_cursor: false } };

const lineRows = (pane?: string): TidyRow[] =>
  rows(["2020-01-01", "2021-01-01", "2022-01-01"].map((t, i) => ({
    ...(pane ? { pane } : {}),
    time: t, series: "S", value: String(BIG.A * (i + 1)), cell: i === 0 ? "$641,732 million" : "",
  })));

const wfRows = (pane?: string): TidyRow[] =>
  rows([["Start", String(BIG.A), "total", ""], ["Up", String(BIG.B), "delta", "+$22,900 thousand"], ["Down", "-1200000000", "delta", ""]]
    .map(([t, v, k, c]) => ({ ...(pane ? { pane } : {}), time: t!, value: v!, kind: k!, cell: c! })));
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

const WORDS = { tooltip_value_words: true, value_prefix: "$" };
const TEXT = { tooltip_text_column: "cell", value_prefix: "$" };

describe("tooltip_value_words", () => {
  it("line: the card reads words", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", ...WORDS }), lineRows());
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$641.7 billion");
  });

  it("area and categorical-x line: the card reads words", () => {
    mountHover(spec({ chartType: "area", xAxisType: "temporal", ...WORDS }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("$641.7 billion");
    document.body.innerHTML = "";
    const m = mountHover(spec({ chartType: "line", xAxisType: "categorical", ...WORDS }), catRows());
    hoverFirstMark(m.svgs[0]!, "nothing-matches");
    expect(cardText()).toMatch(/\$641\.7 billion|\$22\.9 million/);
  });

  it("line: a coordinated pane's pills read words", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", data: "d.csv", ...PANES, ...WORDS }),
      [...lineRows("P1"), ...lineRows("P2")], true);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641.7 billion");
    expect(coordTexts(m.svgs[1]!)).toContain("$641.7 billion");
  });

  it("bar: the standalone value pill reads words", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...WORDS }), catRows());
    hoverNthBar(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641.7 billion");
  });

  it("bar: a pane's card (coordinated_cursor: false) reads words", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", data: "d.csv", ...PANES_CARD, ...WORDS }), twoPanes(), true);
    hoverNthBar(m.svgs[0]!, 1);
    expect(cardText()).toContain("$22.9 million");
  });

  it("bar: legend-highlight pills read words", () => {
    const r = rows([
      { time: "Up", series: "S", value: String(BIG.A) }, { time: "Up", series: "T", value: "95226" },
    ]);
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...WORDS }), r);
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="T"]')!.dispatchEvent(new Event("pointerenter"));
    const hl = Array.from(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text")).map((t) => t.textContent);
    // Under a million: exactly as without the field.
    expect(hl).toEqual(["$95226.00"]);
  });

  it("stacked: pills and card read words", () => {
    const r = rows([
      { time: "Up", series: "S", value: String(BIG.A) }, { time: "Up", series: "T", value: String(BIG.B) },
    ]);
    const pills = mountHover(spec({ chartType: "stacked", xAxisType: "categorical", ...WORDS }), r);
    hoverNthBar(pills.svgs[0]!, 0);
    expect(coordTexts(pills.svgs[0]!)).toEqual(expect.arrayContaining(["S: $641.7 billion", "T: $22.9 million"]));
    document.body.innerHTML = "";
    const card = mountHover(spec({ chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" }, ...WORDS }), r);
    hoverNthBar(card.svgs[0]!, 0);
    // The Total sums the values and reads in words too.
    expect(cardText()).toContain("$641.7 billion");
    expect(cardText()).toContain("$22.9 million");
    expect(cardText()).toContain("$641.8 billion");
  });

  it("waterfall: the delta pill and a pane's card read words", () => {
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), ...WORDS }), wfRows());
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("+$22.9 million");
    hoverNthBar(m.svgs[0]!, 2);
    expect(coordTexts(m.svgs[0]!)).toContain("-$1.2 billion");
    document.body.innerHTML = "";
    const p = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", data: "d.csv", ...WF_COLS(true), small_multiples: { columns: 2, coordinated_cursor: false }, ...WORDS }),
      [...wfRows("P1"), ...wfRows("P2")], true);
    hoverNthBar(p.svgs[0]!, 1);
    expect(cardText()).toContain("$22.9 million");
  });

  it("scatter, dot plot, dumbbell and histogram cards read words", () => {
    const sc = mountHover(spec({ chartType: "scatter", xAxisType: "numeric", ...WORDS }),
      rows([{ time: "1", series: "S", value: String(BIG.A) }]));
    sc.svgs[0]!.querySelector(DOT_MARK)!.dispatchEvent(new PointerEvent("pointerenter", { clientX: 1, clientY: 1 }));
    expect(cardText()).toContain("$641.7 billion");
    document.body.innerHTML = "";
    for (const chartType of ["dotplot", "dumbbell"]) {
      const m = mountHover(spec({ chartType, xAxisType: "categorical", ...WORDS }),
        rows([{ time: "Up", series: "S", value: String(BIG.A) }, { time: "Up", series: "T", value: String(BIG.B) }]));
      hoverFirstMark(m.svgs[0]!, DOT_MARK);
      expect(cardText(), chartType).toContain("$641.7 billion");
      document.body.innerHTML = "";
    }
    const h = mountHover(spec({ chartType: "histogram", xAxisType: "numeric", columns: { x: "amount", value: "w" }, histogram: { weight: "w", bins: 2 }, tooltip_value_words: true }),
      rows([{ amount: "1", w: "3000000" }, { amount: "2", w: "4000000" }, { amount: "9", w: "1" }]));
    hoverFirstMark(h.svgs[0]!, HIST_MARK);
    expect(cardText()).toContain("7.0 million");
  });

  it("with thousands_separator, words are grouped once and a smaller value is grouped as without words", () => {
    const r = rows([{ time: "Up", series: "S", value: "95226" }, { time: "Down", series: "S", value: String(5.31e15) }]);
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", thousands_separator: true, ...WORDS }), r);
    hoverNthBar(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$95,226.00");
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("$5,310.0 trillion");
  });

  /** The standalone bar pill for one value, with `extra` on the spec. */
  function barPill(value: string, extra: Record<string, unknown>): string[] {
    document.body.innerHTML = "";
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...extra }), rows([{ time: "Up", series: "S", value }]));
    hoverNthBar(m.svgs[0]!, 0);
    return coordTexts(m.svgs[0]!);
  }

  it.each([
    ["12.5", { value_suffix: "%" }, "12.50%"],
    ["-0.3", {}, "-0.30"],
    ["999999.7", { value_prefix: "$" }, "$999999.70"],
    ["999999.7", { value_prefix: "$", thousands_separator: true }, "$999,999.70"],
    ["-95226", { value_prefix: "$", tooltip_decimals: 0 }, "-$95226"],
  ])("under a million, %s prints exactly as without the field", (value, extra, shown) => {
    const off = barPill(value, extra);
    expect(off).toContain(shown);
    expect(barPill(value, { ...extra, tooltip_value_words: true })).toEqual(off);
  });

  it("a million reads in words, with its affixes", () => {
    expect(barPill("1000000", { value_prefix: "$", value_suffix: " total", tooltip_value_words: true })).toContain("$1.0 million total");
    expect(barPill("-1000000", { value_prefix: "$", tooltip_value_words: true })).toContain("-$1.0 million");
  });

  it("a waterfall's sub-million delta keeps the running-total precision", () => {
    const r = rows([["Start", "10", "total"], ["Up", "2.5", "delta"], ["Down", "-1.25", "delta"]]
      .map(([time, value, kind]) => ({ time: time!, value: value!, kind: kind! })));
    const pills = (extra: Record<string, unknown>): string[] => {
      document.body.innerHTML = "";
      const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), value_prefix: "$", ...extra }), r);
      hoverNthBar(m.svgs[0]!, 1);
      return coordTexts(m.svgs[0]!);
    };
    const off = pills({});
    expect(off).toContain("+$2.50");
    expect(pills({ tooltip_value_words: true })).toEqual(off);
  });

  it("overlay tooltip rows read in words from a million up", () => {
    const r = rows([0, 1, 2, 3].map((x) => ({ t: String(x), v: String(1e9 + x), fit: String(2e9 + x * 1e8) })));
    const m = mountHover(spec({
      chartType: "line", xAxisType: "numeric", columns: { x: "t", value: "v" }, value_prefix: "$",
      tooltip_value_words: true, overlays: [{ column: "fit", label: "Trend", tooltip: true }],
    }), r);
    hoverPlotAt(m.svgs[0]!, 0);
    const overlay = document.querySelector(".tbl-tooltip .tbl-tooltip-row--overlay .tbl-tooltip-value")!;
    expect(overlay.textContent).toBe("$2.0 billion");
  });

  it("tooltip_decimals sets the words' decimals", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", tooltip_decimals: 2, ...WORDS }), lineRows());
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$641.73 billion");
  });

  it("tooltip_decimals sets a waterfall pill's words too", () => {
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), tooltip_decimals: 2, ...WORDS }), wfRows());
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("+$22.90 million");
  });

  it("false is the default: the card is unchanged", () => {
    mountHover(spec({ chartType: "line", xAxisType: "temporal", value_prefix: "$" }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    const off = cardHtml();
    document.body.innerHTML = "";
    mountHover(spec({ chartType: "line", xAxisType: "temporal", value_prefix: "$", tooltip_value_words: false }), lineRows());
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardHtml()).toBe(off);
    expect(off).toContain("$641732000000.00");
  });
});

describe("tooltip_text_column", () => {
  it("line: the card shows the row's text, and a blank cell falls back to the value", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", ...TEXT }), lineRows());
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$641,732 million");
    expect(cardText()).not.toContain("641732000000");
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(cardText()).toContain("$1283464000000.00");
  });

  it("line: a coordinated pane's pill shows the text", () => {
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", data: "d.csv", ...PANES, ...TEXT }),
      [...lineRows("P1"), ...lineRows("P2")], true);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641,732 million");
    expect(coordTexts(m.svgs[1]!)).toContain("$641,732 million");
  });

  it("bar: the pill and a pane's card show the text; blank falls back", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...TEXT }), catRows());
    hoverNthBar(m.svgs[0]!, 0);
    expect(coordTexts(m.svgs[0]!)).toContain("$641,732 million");
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("$22900000.00");
    document.body.innerHTML = "";
    const p = mountHover(spec({ chartType: "bar", xAxisType: "categorical", data: "d.csv", ...PANES_CARD, ...TEXT }), twoPanes(), true);
    hoverNthBar(p.svgs[0]!, 0);
    expect(cardText()).toContain("$641,732 million");
  });

  it("bar: legend-highlight pills show the text", () => {
    const r = rows([
      { time: "Up", series: "S", value: "1", cell: "" }, { time: "Up", series: "T", value: "2", cell: "two units" },
    ]);
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...TEXT }), r);
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="T"]')!.dispatchEvent(new Event("pointerenter"));
    const hl = Array.from(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text")).map((t) => t.textContent);
    expect(hl).toEqual(["two units"]);
  });

  it("stacked: pills and card show the text; the Total stays the sum", () => {
    const r = rows([
      { time: "Up", series: "S", value: "10", cell: "ten" }, { time: "Up", series: "T", value: "5", cell: "" },
    ]);
    const pills = mountHover(spec({ chartType: "stacked", xAxisType: "categorical", ...TEXT }), r);
    hoverNthBar(pills.svgs[0]!, 0);
    expect(coordTexts(pills.svgs[0]!)).toEqual(expect.arrayContaining(["S: ten", "T: $5.00"]));
    document.body.innerHTML = "";
    mountHover(spec({ chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" }, ...TEXT }), r);
    hoverNthBar(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardText()).toContain("ten");
    expect(cardText()).toContain("$5.00");
    expect(cardText()).toContain("$15.00");
  });

  it("waterfall: the delta pill shows the text verbatim (no sign added) and a pane's card shows it", () => {
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", ...WF_COLS(false), ...TEXT }), wfRows());
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("+$22,900 thousand");
    hoverNthBar(m.svgs[0]!, 2);
    expect(coordTexts(m.svgs[0]!)).toContain("-$1200000000");
    document.body.innerHTML = "";
    const p = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", data: "d.csv", ...WF_COLS(true), small_multiples: { columns: 2, coordinated_cursor: false }, ...TEXT }),
      [...wfRows("P1"), ...wfRows("P2")], true);
    hoverNthBar(p.svgs[0]!, 1);
    expect(cardText()).toContain("+$22,900 thousand");
  });

  it("scatter, dot plot and dumbbell cards show the text", () => {
    const sc = mountHover(spec({ chartType: "scatter", xAxisType: "numeric", ...TEXT }),
      rows([{ time: "1", series: "S", value: "3", cell: "three dollars" }]));
    sc.svgs[0]!.querySelector(DOT_MARK)!.dispatchEvent(new PointerEvent("pointerenter", { clientX: 1, clientY: 1 }));
    expect(cardText()).toContain("three dollars");
    document.body.innerHTML = "";
    for (const chartType of ["dotplot", "dumbbell"]) {
      const m = mountHover(spec({ chartType, xAxisType: "categorical", ...TEXT }),
        rows([{ time: "Up", series: "S", value: "1", cell: "one" }, { time: "Up", series: "T", value: "2", cell: "" }]));
      hoverFirstMark(m.svgs[0]!, DOT_MARK);
      expect(cardText(), chartType).toContain("one");
      expect(cardText(), chartType).toContain("$2.00");
      document.body.innerHTML = "";
    }
  });

  it("bar and dot plot panes: the coordinated pills show the text", () => {
    const b = mountHover(spec({ chartType: "bar", xAxisType: "categorical", data: "d.csv", ...PANES, ...TEXT }), twoPanes(), true);
    hoverNthBar(b.svgs[0]!, 0);
    expect(coordTexts(b.svgs[1]!)).toContain("$641,732 million");
    document.body.innerHTML = "";
    const d = mountHover(spec({ chartType: "dotplot", xAxisType: "categorical", data: "d.csv", ...PANES, ...TEXT, tooltip_value_words: true }), twoPanes(), true);
    hoverFirstMark(d.svgs[0]!, DOT_MARK);
    expect(coordTexts(d.svgs[1]!)).toContain("$641,732 million");
    hoverFirstMark(d.svgs[0]!, `${DOT_MARK}:last-of-type`);
    expect(coordTexts(d.svgs[1]!)).toContain("$22.9 million");
  });

  it("area: the card shows the text", () => {
    const m = mountHover(spec({ chartType: "area", xAxisType: "temporal", ...TEXT }), lineRows());
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$641,732 million");
  });

  it("onHover still reports numbers", () => {
    const seen: unknown[] = [];
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", ...TEXT }), lineRows(), false, {
      onHover: (ctx) => { if (ctx && ctx.kind === "crosshair") seen.push(ctx.values); },
    });
    hoverPlotAt(m.svgs[0]!, 0);
    expect(seen.at(-1)).toEqual({ S: BIG.A });
  });

  it("a row with no value shows no text", () => {
    const r = rows([
      { time: "2020-01-01", series: "S", value: "1", cell: "" },
      { time: "2020-01-01", series: "T", value: "", cell: "never shown" },
      { time: "2021-01-01", series: "S", value: "2", cell: "" },
    ]);
    const m = mountHover(spec({ chartType: "line", xAxisType: "temporal", ...TEXT }), r);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("$1.00");
    expect(cardText()).not.toContain("never shown");
  });

  it("with tooltip_value_words, a blank cell falls back to the words", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...TEXT, ...WORDS }), catRows());
    hoverNthBar(m.svgs[0]!, 1);
    expect(coordTexts(m.svgs[0]!)).toContain("$22.9 million");
  });

  it("the text is escaped in the card", () => {
    mountHover(spec({ chartType: "line", xAxisType: "temporal", tooltip_text_column: "cell" }),
      rows([{ time: "2020-01-01", series: "S", value: "1", cell: "<b>x</b>" }, { time: "2021-01-01", series: "S", value: "2", cell: "" }]));
    hoverPlotAt(document.querySelector<SVGSVGElement>(".figure-canvas svg")!, 0);
    expect(cardHtml()).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(cardShown()).toBe(true);
  });
});

describe("static output", () => {
  it("neither field changes the drawn chart or the PNG export", () => {
    for (const chartType of ["line", "bar", "waterfall"]) {
      const base = chartType === "line"
        ? { chartType, xAxisType: "temporal", value_prefix: "$" }
        : { chartType, xAxisType: "categorical", value_prefix: "$", ...(chartType === "waterfall" ? WF_COLS(false) : {}) };
      const data = chartType === "line" ? lineRows() : chartType === "waterfall" ? wfRows() : catRows();
      const on = { ...base, tooltip_value_words: true, tooltip_text_column: "cell" };
      expect(buildExportSvg(spec(on), data).outerHTML, chartType).toBe(buildExportSvg(spec(base), data).outerHTML);
      document.body.innerHTML = "";
      const live = (s: Record<string, unknown>): string =>
        mountHover(spec(s), data).container.querySelector(".figure-canvas svg")!.outerHTML;
      expect(live(on), chartType).toBe(live(base));
    }
  });
});

describe("tooltip_text_column validation", () => {
  it("names a column the data must have", () => {
    const s = spec({ chartType: "bar", xAxisType: "categorical", tooltip_text_column: "nope" });
    expect(validateSpec(s).valid).toBe(true);
    const res = validateChartData(s, catRows());
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toContain('tooltip_text_column is "nope" but no such column exists');
    expect(validateChartData(spec({ chartType: "bar", xAxisType: "categorical", tooltip_text_column: "cell" }), catRows()).valid).toBe(true);
  });

  it("is rejected on a histogram, whose bars aggregate rows", () => {
    const res = validateSpec(spec({ chartType: "histogram", xAxisType: "numeric", tooltip_text_column: "cell" }));
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toContain('tooltip_text_column is not supported on chartType "histogram"');
  });

  it("is rejected on a treemap and a timeline, as tooltip_value_words is", () => {
    for (const f of ["tooltip_text_column", "tooltip_value_words"]) {
      const v = f === "tooltip_text_column" ? "cell" : true;
      expect(validateSpec(spec({ chartType: "treemap", xAxisType: "categorical", [f]: v })).errors.join("\n"))
        .toContain(`${f} is not supported on chartType "treemap"`);
      expect(validateSpec(spec({ chartType: "timeline", xAxisType: "temporal", [f]: v })).errors.join("\n"))
        .toContain(`${f} is not supported on chartType "timeline"`);
    }
  });
});
