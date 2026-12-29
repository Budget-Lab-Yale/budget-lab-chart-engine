// @vitest-environment jsdom
//
// The ink of a stack's segment labels and net totals and of a waterfall's levels where they run onto other
// colours, and the warning where no ink reads: live, in the PNG export, in validate and in the console.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runValidate } from "../src/cli/index";
import { buildExportSvg } from "../src/embed/export-png";
import { READS_AT, inkOver, scoreOver } from "../src/engine/callout-ink";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { renderChart, renderFigure } from "../src/engine/index";
import { inkValueLabels, valueLabelWarnings, type ValueBar, type ValueLabel, type ValueLabelNote } from "../src/engine/label-ink";
import { labelColor } from "../src/engine/palette";
import { d3 } from "../src/engine/vendor";
import { tokens } from "../src/theme/tokens";
import { createWarnOnce } from "../src/engine/live/warn-once";
import { mountChart } from "../src/engine/render-live";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { barRects, boxesMeet, chartOf, textBox, type Box } from "./helpers/callout-geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown>): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const [WHITE, NAVY, BLACK] = ["#FFFFFF", "#1A1A2E", "#000000"];

/** Net totals wider than their bars, low and high by turns: a low one runs onto the bars beside it. */
const NET = (high: string, extra: Record<string, unknown> = {}): ChartSpec =>
  spec("stacked", { series_colors: { A: high }, value_suffix: " billion dollars", barStack: { netDisplay: "text" }, ...extra });
const NET_ROWS = rowsOf("c,v,s", Array.from({ length: 12 }, (_, i) => `${2015 + i},${i % 2 ? 43 : 23},A`));
/** A segment label of three lines, taller than its segment. */
const SEGMENTS = (extra: Record<string, unknown> = {}): ChartSpec =>
  spec("stacked", {
    series_order: ["Low", "High"], series_colors: { Low: "navy", High: "blue" }, yAxisPolicy: { min: 0, max: 40 },
    barStack: { netDisplay: "none" }, valueLabels: { show: true }, value_suffix: "\nbn\nUSD\na year", ...extra,
  });
const SEGMENT_ROWS = rowsOf("c,v,s", ["Thin,3.4,Low", "Tall,18,Low", "Tall,16,High"]);
/** Levels wider than their steps: "Low" runs onto the taller step beside it. None touches another level. */
const LEVELS = (extra: Record<string, unknown> = {}): ChartSpec =>
  spec("waterfall", {
    columns: { x: "c", value: "v", kind: "k" }, waterfall: { colors: { total: "navy", increase: "blue", decrease: "blue" } },
    valueLabels: { show: true }, value_suffix: " percentage points", ...extra,
  });
const LEVEL_ROWS = rowsOf("c,v,k", ["Start,5,total", "Up,30,", "End,5,total", "Again,20,", "Then,5,total", "Last,24,total", "Low,4,total"]);

type Label = { text: string; ink: string; box: Box };
/** The segment labels, net totals and levels of a chart, with the ink each is painted. */
const labelsOf = (chart: Element): Label[] =>
  [...chart.querySelectorAll('g[aria-label="text"] text')]
    .filter((t) => { const g = t.parentElement!; return g.classList.contains("tbl-segment-label") || (g.getAttribute("font-weight") === "700" && g.getAttribute("font-size") !== "13"); })
    .map((t) => {
      const spans = [...t.querySelectorAll("tspan")];
      return { text: spans.length ? spans.map((s) => s.textContent).join("\n") : t.textContent!, ink: t.getAttribute("fill") ?? t.parentElement!.getAttribute("fill")!, box: textBox(t) };
    });
const drawn = (s: ChartSpec, r: TidyRow[]): Array<[string, Element]> => {
  const height = s.orientation === "horizontal" ? horizontalBarChartHeight(s, r) : 400;
  return [728, 430].map((width): [string, Element] => [`live ${width}`, chartOf(renderChart(s, r, { document, width, height }).svg)]).concat([["png", chartOf(buildExportSvg(s, r))]]);
};
/** The colours under a label's box grown (or, below 0, shrunk) by `by` px, read off the drawn bars. */
const under = (chart: Element, { box }: Label, by: number): string[] => {
  const b = { x0: box.x0 - by, x1: box.x1 + by, y0: box.y0 - by, y1: box.y1 + by };
  const rects = [...chart.querySelectorAll('g[aria-label="bar"] rect')];
  const boxes = barRects(chart);
  expect(boxes).toHaveLength(rects.length);
  const on = boxes.flatMap((r, i) => (boxesMeet(r, b) ? [{ r, fill: rects[i]!.getAttribute("fill") ?? rects[i]!.parentElement!.getAttribute("fill")! }] : []));
  const area = on.reduce((a, { r }) => a + (Math.min(r.x1, b.x1) - Math.max(r.x0, b.x0)) * (Math.min(r.y1, b.y1) - Math.max(r.y0, b.y0)), 0);
  return [...new Set(on.map((o) => o.fill)), ...(area < (b.x1 - b.x0) * (b.y1 - b.y0) - 1 ? [WHITE!] : [])];
};
/** Holds every label to the rule against the bars as drawn, and returns how many took another ink than their first. */
const heldToTheRule = (where: string, chart: Element, firsts: string[]): number => {
  let changed = 0;
  for (const l of labelsOf(chart)) {
    const name = `${where}: ${JSON.stringify(l.text)} in ${l.ink}`;
    if (firsts.includes(l.ink)) {
      expect(scoreOver(l.ink, under(chart, l, -2)), name).toBeGreaterThanOrEqual(READS_AT);
    } else {
      changed++;
      const wide = under(chart, l, 2);
      expect(l.ink, name).toBe(inkOver(wide).ink);
      for (const f of firsts) expect(scoreOver(f, wide)!, `${name}, not ${f}`).toBeLessThan(READS_AT);
    }
  }
  return changed;
};

afterEach(() => vi.restoreAllMocks());

describe("a value label over other colours", () => {
  it("net totals: the heading colour where it reads, black where a bar beside them takes it", () => {
    for (const [where, chart] of drawn(NET("blue"), NET_ROWS)) {
      const inks = labelsOf(chart).map((l) => l.ink);
      expect(inks, where).toEqual(Array.from({ length: 12 }, (_, i) => (i % 2 ? NAVY : BLACK)));
      expect(heldToTheRule(where, chart, [NAVY!]), where).toBe(6);
    }
  });
  it("net totals over a light colour, or over the card alone, keep the ink they had, on the group", () => {
    for (const s of [NET("amber"), NET("blue", { value_suffix: "" })]) {
      for (const [where, chart] of drawn(s, NET_ROWS)) {
        expect(labelsOf(chart).map((l) => l.ink), where).toEqual(Array(12).fill(NAVY));
        expect([...chart.querySelectorAll('g[font-weight="700"] text[fill]')], where).toEqual([]);
      }
    }
  });
  it("horizontal net totals of several lines have rows of their own height, and keep the ink they had", () => {
    const s = NET("blue", { orientation: "horizontal", value_suffix: "\n1\n2\n3\n4\n5\n6" });
    for (const [where, chart] of drawn(s, NET_ROWS)) expect(heldToTheRule(where, chart, [NAVY!]), where).toBe(0);
  });
  it("a segment label that does not fit its segment is left out, and the chart says one was", () => {
    // Four lines, 37px, in a segment 27px high. The image's plot is taller, and holds them.
    expect(labelsOf(drawn(SEGMENTS(), SEGMENT_ROWS)[2]![1]).map((l) => l.text.split("\n")[0])).toEqual(["3.4", "18.0", "16.0"]);
    for (const [where, chart] of drawn(SEGMENTS(), SEGMENT_ROWS).slice(0, 2)) {
      expect(labelsOf(chart).map((l) => [l.text.split("\n")[0], l.ink]), where).toEqual([["18.0", WHITE], ["16.0", WHITE]]);
    }
    const bare = renderChart(SEGMENTS(), SEGMENT_ROWS, { document, width: 728, height: 400 });
    expect([bare.labelWarnings, bare.segmentLabelsDropped]).toEqual([[], true]);
    // One line fits it.
    const short = renderChart(SEGMENTS({ value_suffix: "" }), SEGMENT_ROWS, { document, width: 728, height: 400 });
    expect([labelsOf(chartOf(short.svg)).length, short.segmentLabelsDropped]).toEqual([3, false]);
  });
  it("across the bar too: a label wider than a vertical bar is left out", () => {
    const s = SEGMENTS({ value_suffix: " billion dollars", series_order: ["Low"], valueLabels: { show: true } });
    const many = rowsOf("c,v,s", Array.from({ length: 12 }, (_, i) => `${2015 + i},30,Low`));
    const [[, wide], , [, png]] = drawn(s, many) as [[string, Element], [string, Element], [string, Element]];
    expect([labelsOf(wide).length, labelsOf(png).length]).toEqual([0, 0]);
    expect(labelsOf(drawn(s, many.slice(0, 3))[0]![1])).toHaveLength(3);
  });
  it("horizontal segment labels that stay lie in their segments, with a gap, on a pinned axis and on a hatched segment", () => {
    const rows = rowsOf("c,v,s", ["2030,86,A", "2030,9,B", "2055,70,A", "2055,51,B"]);
    for (const extra of [{}, { barStack: { netDisplay: "none", segmentGap: 6 } }, { yAxisPolicy: { min: 4, max: 93 } }, { series_patterns: { A: "diagonal" } }]) {
      const s = SEGMENTS({ orientation: "horizontal", series_order: ["A", "B"], series_colors: { A: "blue", B: "blue-light" }, yAxisPolicy: undefined, value_suffix: "%", valueLabels: { show: true, decimals: 3 }, ...extra });
      const charts = drawn(s, rows);
      // 37px of label: the small segment is 35px or so on a phone.
      const has = charts.map(([, c]) => labelsOf(c).some((l) => l.text === "9.000%"));
      expect(has[1], JSON.stringify(extra)).toBe(false);
      for (const [where, chart] of charts) {
        const segments = barRects(chart);
        for (const { box, text } of labelsOf(chart)) {
          expect(segments.some((b) => box.x0 >= b.x0 - 1.5 && box.x1 <= b.x1 + 1.5), `${JSON.stringify(extra)} ${where} ${text}`).toBe(true);
        }
      }
    }
  });
  it("levels: their bar's colour where it reads, black over a taller step beside them", () => {
    // The image is wider: a longer label runs as far there.
    const [wide, narrow] = drawn(LEVELS(), LEVEL_ROWS);
    for (const [where, chart] of [wide!, narrow!, drawn(LEVELS({ value_suffix: " percentage points in all" }), LEVEL_ROWS)[2]!]) {
      const found = labelsOf(chart);
      expect(found.at(-1), where).toMatchObject({ text: where === "png" ? "4 percentage points in all" : where === "live 430" ? "4\npercentage\npoints" : "4 percentage points", ink: BLACK });
      // Over the card alone, and over a blue step beside it.
      if (where !== "live 430") expect(found.map((l) => l.ink), where).toContain("#101F5B");
      expect(found[0]!.ink, where).toBe(BLACK);
      expect(heldToTheRule(where, chart, ["#101F5B", "#0072B2"]), where).toBeGreaterThan(0);
    }
  });
  it("a chart given no width or height takes the inks of the size it is drawn at", () => {
    for (const [name, s, r] of [["net", NET("blue", { value_suffix: " billion US" }), NET_ROWS], ["level", LEVELS(), LEVEL_ROWS]] as const) {
      const bare = renderChart(s, r, { document });
      const [width, height] = ["width", "height"].map((a) => Number(bare.svg.getAttribute(a)));
      expect(width, name).toBe(640);
      const inks = labelsOf(chartOf(bare.svg)).map((l) => l.ink);
      expect(inks, name).toContain(BLACK);
      expect(bare.labelWarnings, name).toHaveLength(1);
      for (const opts of [{ width, height }, { width }, { height }]) {
        const sized = renderChart(s, r, { document, ...opts, ...("height" in opts ? { heightFromModel: true } : {}) });
        expect(labelsOf(chartOf(sized.svg)).map((l) => l.ink), `${name} ${JSON.stringify(opts)}`).toEqual(inks);
        expect(sized.labelWarnings, name).toEqual(bare.labelWarnings);
      }
    }
  });
  it("a level in a colour the card itself does not take is in a darker shade of it", () => {
    for (const [where, chart] of drawn(LEVELS({ value_suffix: "", waterfall: { colors: { total: "navy", increase: "amber" } } }), LEVEL_ROWS)) {
      expect(labelsOf(chart).map((l) => l.ink), where).toEqual(["#101F5B", "#985E00", "#101F5B", "#985E00", "#101F5B", "#101F5B", "#101F5B"]);
    }
  });
});

describe("the darker shade of a level's colour", () => {
  it("is print's label_color: these are its own test's values", () => {
    for (const [from, to] of [
      ["#0072B2", "#0072B2"], ["#B8302C", "#B8302C"], ["#101F5B", "#101F5B"], ["#BBBBBB", "#666666"], ["#FFFFFF", "#666666"],
      ["#2A8B3A", "#127B2C"], ["#E69F00", "#985E00"], ["#CC79A7", "#9F507D"], [tokens.brand.sky, "#0070AF"],
    ] as const) expect(labelColor(from), from).toBe(to);
  });
  it("off the palette, the same hue just dark enough", () => {
    const contrast = (hex: string): number => {
      const { r, g, b } = d3.rgb(hex);
      const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 1.05 / (0.2126 * x + 0.7152 * y + 0.0722 * z + 0.05);
    };
    for (const from of ["#FFFF00", "#00FFFF", "#FF00FF", "#87CEEB", "#ABCDEF", "#FF8800", "#C0FFEE"]) {
      const to = labelColor(from);
      const [a, b] = [d3.lch(from), d3.lch(to)];
      const turn = Math.abs(a.h - b.h);
      expect(contrast(to), `${from} ${to}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(to), `${from} ${to}`).toBeLessThan(4.75);
      expect(b.l, from).toBeLessThan(a.l);
      expect(Math.min(turn, 360 - turn), from).toBeLessThan(2);
    }
  });
  it("gives way, as the step's colour does, to an ink that reads better on every colour under the label", () => {
    // An amber step's level, on the card and then half over a second amber step.
    const inkOf = (bars: ValueBar[]): string => {
      let ink = "#E69F00";
      const label: ValueLabel = { kind: "level", cat: "a", value: 0, dx: 0, baseline: 4, text: "100", size: 10, bold: 1, anchor: "middle", ink, shade: labelColor(ink), setInk: (i) => { ink = i; } };
      inkValueLabels({ labels: [label], bars }, { horizontal: true, across: () => [0, 20], along: (v) => v });
      return ink;
    };
    expect(inkOf([])).toBe("#985E00");
    expect(inkOf([{ cat: "a", lo: 0, hi: 50, fills: ["#E69F00"] }])).toBe(NAVY);
    expect(inkOf([{ cat: "a", lo: -50, hi: 50, fills: ["#101F5B"] }])).toBe("#E69F00");
  });
});

describe("the colours under a label are those of the bars as drawn", () => {
  const label = (over: Partial<ValueLabel>): ValueLabel =>
    ({ kind: "net", cat: "a", value: 0, dx: 0, baseline: 4, text: "10", size: 10, bold: 1, anchor: "middle", ink: NAVY!, setInk: () => {}, ...over });
  const geo = { horizontal: true, across: (): [number, number] => [0, 20], along: (v: number) => v };
  const fillsOf = (l: ValueLabel, bars: Array<[number, number, string]>, more: { clip?: [number, number]; gap?: { px: number; floor: number } } = {}) =>
    inkValueLabels({ labels: [l], bars: bars.map(([lo, hi, fill]) => ({ cat: "a", lo, hi, fills: [fill] })), ...(more.clip ? { clip: more.clip } : {}) },
      { ...geo, ...(more.gap ? { gap: more.gap } : {}) }).notes.map((n) => n.fills);
  it("a bar cut at the axis' end is not under a label past it", () => {
    const past = label({ value: 104, anchor: "start" });
    expect(fillsOf(past, [[0, 110, "#0072B2"]])).toEqual([["#0072B2", WHITE]]);
    expect(fillsOf(past, [[0, 110, "#0072B2"]], { clip: [0, 100] })).toEqual([]);
  });
  it("a segment gap shows the card, and moves a segment's label with its segment", () => {
    const bars: Array<[number, number, string]> = [[0, 40, "#101F5B"], [40, 80, "#58A3E7"]];
    const gap = { px: 12, floor: 0.5 };
    // On the seam: both colours, or the card in the gap and the second segment.
    const seam = label({ value: 40 });
    expect(fillsOf(seam, bars)).toEqual([["#101F5B", "#58A3E7"]]);
    const inks: string[] = [];
    fillsOf(label({ value: 40, setInk: (i) => inks.push(i) }), bars);
    fillsOf(label({ value: 40, setInk: (i) => inks.push(i) }), bars, { gap });
    expect(inks).toEqual([WHITE]);
    // In the middle of a segment 16px wide, 9 of them left: the label moves back with it.
    const small = (g?: typeof gap): string[][] => fillsOf(label({ kind: "segment", value: 8, text: "1", ink: WHITE! }), [[0, 16, "#101F5B"], [16, 80, "#58A3E7"]], g ? { gap: g } : {});
    expect(small()).toEqual([]);
    expect(small({ px: 7, floor: 0.5 })).toEqual([]);
  });
});

const NONE = "on which no text colour reads (a lightness difference of 42 on every one)";
const net = (year: number): string => `"23 billion dollars" of category "${year}" (over #0072B2, #FFFFFF; drawn in #000000, which reaches 39)`;
const NET_WARNING =
  `6 net totals lie over colours ${NONE}: ${[2015, 2017, 2019, 2021, 2023, 2025].map(net).join(", ")}. To fix it, ` +
  "show fewer decimals (valueLabels.decimals), shorten the value prefix or suffix, draw fewer categories, or set barStack.netDisplay to none";

describe("the warning where no ink reads", () => {
  it("net totals: each named, in one sentence, from validate with no DOM", async () => {
    const dir = mkdtempSync(join(tmpdir(), "label-ink-"));
    const doc = globalThis.document;
    try {
      writeFileSync(join(dir, "data.csv"), "c,v,s\n" + NET_ROWS.map((r) => Object.values(r).join(",")).join("\n") + "\n");
      writeFileSync(join(dir, "chart.yaml"), JSON.stringify({ ...NET("blue"), data: "data.csv" }));
      delete (globalThis as { document?: Document }).document;
      const r = await runValidate(join(dir, "chart.yaml"));
      expect(r.exitCode, r.message).toBe(0);
      expect(r.message).toContain(`warning: ${NET_WARNING}`);
    } finally {
      globalThis.document = doc;
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("none where an ink reads", () => {
    expect(calloutInkWarnings(NET("amber"), NET_ROWS)).toEqual([]);
    expect(calloutInkWarnings(NET("blue", { value_suffix: "" }), NET_ROWS)).toEqual([]);
    expect(calloutInkWarnings(LEVELS({ value_suffix: "" }), LEVEL_ROWS)).toEqual([]);
    expect(calloutInkWarnings(LEVELS({ valueLabels: { show: false } }), LEVEL_ROWS)).toEqual([]);
  });
  it("a segment label left out for not fitting is not named", () => {
    for (const s of [SEGMENTS(), SEGMENTS({ value_suffix: " percent of everything" })]) expect(calloutInkWarnings(s, SEGMENT_ROWS)).toEqual([]);
    // "Odd" is drawn High first, and its Low label stands on the seam between the two, inside neither.
    const r = rowsOf("c,v,s", ["Tall,20,Low", "Tall,10,High", "Odd,10,High", "Odd,20,Low"]);
    const s = SEGMENTS({ series_colors: { Low: "blue", High: "blue-light" }, yAxisPolicy: undefined, value_suffix: "" });
    expect(calloutInkWarnings(s, r)).toEqual([]);
    expect(labelsOf(drawn(s, r)[2]![1]).map((l) => l.text)).not.toEqual(["20", "10", "10", "20"]);
  });
  it("segment labels are named as print names them: their lines, their order, and no fewer categories on rows", () => {
    const note: ValueLabelNote = { kind: "segment", text: "3.4", category: "Thin", fills: ["#101F5B", "#E69F00"], ink: "#FFFFFF", score: 35.4, outOfOrder: false };
    const lie = (n: string, fix: string): string => `1 segment label lies over colours ${NONE}: ${n} To fix it, ${fix}`;
    const over = "over #101F5B, #E69F00; drawn in #FFFFFF, which reaches 35";
    expect(valueLabelWarnings([{ ...note, text: "3.4\nbn" }], false)).toEqual([
      lie(`"3.4\\nbn" of category "Thin" (its 2 lines ${over}).`, "take the line breaks out of the value prefix and suffix, shorten the value prefix or suffix, or turn valueLabels.show off"),
    ]);
    expect(valueLabelWarnings([note], true)).toEqual([
      lie(`"3.4" of category "Thin" (${over}).`, "show fewer decimals (valueLabels.decimals), shorten the value prefix or suffix, or turn valueLabels.show off"),
    ]);
    expect(valueLabelWarnings([{ ...note, outOfOrder: true }], false)).toEqual([
      lie(`"3.4" of category "Thin" (${over}; the category's rows are out of series order).`, "order the category's rows by series (or set barStack.stackOrder to the rows' order), or turn valueLabels.show off"),
    ]);
  });
  it("names the pane, in shared and per-pane panes, live and in validate", () => {
    const r = ["One", "Two", "Three"].flatMap((g) => LEVEL_ROWS.map((x) => ({ ...x, g }))) as unknown as TidyRow[];
    for (const mode of ["shared", "per-pane"]) {
      const s = LEVELS({ value_suffix: " thousand", columns: { x: "c", value: "v", kind: "k", facet: "g" }, small_multiples: { mode, columns: 3 } });
      const [warning, ...more] = calloutInkWarnings(s, r);
      expect(more, mode).toEqual([]);
      expect(warning, mode).toContain('"4 thousand" of category "Low", pane "One" (over #101F5B, #FFFFFF; drawn in #000000, which reaches 13)');
      expect(warning, mode).toContain('of category "Low", pane "Two" (');
      for (const pane of renderFigure(s, r, { document, gridWidth: 920, gridGap: 20, width: 293, height: 320 }).panes) {
        expect(labelsOf(chartOf(pane.svg!)).at(-1), mode).toMatchObject({ ink: BLACK });
      }
    }
  });
  it("the live chart prints it in the console once for each mount", () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 1; i <= 2; i++) {
      mountChart(document.createElement("div"), { spec: NET("blue"), rows: NET_ROWS });
      expect(said.mock.calls.filter(([w]) => w === NET_WARNING)).toHaveLength(i);
    }
    said.mockClear();
    const grid = LEVELS({ value_suffix: " thousand", columns: { x: "c", value: "v", kind: "k", facet: "g" }, small_multiples: { mode: "shared", columns: 3 } });
    mountChart(document.createElement("div"), { spec: grid, rows: ["One", "Two", "Three"].flatMap((g) => LEVEL_ROWS.map((x) => ({ ...x, g }))) as unknown as TidyRow[] });
    expect(said.mock.calls.filter(([w]) => /level labels lie over .*pane "Two"/.test(String(w)))).toHaveLength(1);
    said.mockClear();
    const once = createWarnOnce();
    for (const w of [["a"], ["a", "b"], [], ["a"]]) once(w);
    expect(said.mock.calls).toEqual([["a"], ["b"]]);
  });
});
