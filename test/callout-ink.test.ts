// @vitest-environment jsdom
//
// Callouts over bars: the ink they print in, and how the laid-out ones keep clear of the ones their
// author placed. Live and in the PNG export.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { runValidate } from "../src/cli/index";
import { calloutColorWarning, calloutInk, fillsUnder, inkOver, seenLightness, ownInk } from "../src/engine/callout-ink";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { labelOnBarWarning } from "../src/engine/bar-clear";
import { computeChartHeight } from "../src/engine/live/chart-body";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, boxesMeet, chartOf, labelBox, leaders, segMeetsBox, type Box } from "./helpers/callout-geometry";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

type Spec = Record<string, unknown>;
const rowsOf = (keys: string[], ...rs: Array<Array<string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i])]))) as unknown as TidyRow[];
const both = (spec: Spec, rows: TidyRow[]): Array<[string, Element]> => {
  const s = spec as unknown as ChartSpec;
  return [
    ["live", chartOf(renderChart(s, rows, { document, width: 728, height: computeChartHeight(s, rows) }).svg)],
    ["export", chartOf(buildExportSvg(s, rows))],
  ];
};
const bar = (points: Spec[], extra: Spec = {}): Spec => ({ chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points }, ...extra });
const stack = (points: Spec[], extra: Spec = {}): Spec => bar(points, { chartType: "stacked", columns: { x: "c", value: "v", series: "s" }, valueLabels: { show: true }, barStack: { netDisplay: "none" }, ...extra });
const PINNED = { yAxisPolicy: { min: 0, max: 10 } };
const ONE = rowsOf(["c", "s", "v"], ["A", "S", 10]);
const THREE = rowsOf(["c", "s", "v"], ["A", "S", 10], ["B", "S", 6], ["C", "S", 8]);
const TWELVE = rowsOf(["c", "s", "v"], ..."ABCDEFGHIJKL".split("").map((c) => [c, "S", 10]));
/** The ink and halo a label prints with. */
const print = (chart: Element, label: string): { ink: string | null; halo: string | null } => {
  const t = [...chart.querySelectorAll("text")].filter((e) => ([...e.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") || e.textContent) === label);
  expect(t.length, label).toBe(1);
  const g = t[0]!.parentElement!;
  return { ink: g.getAttribute("fill"), halo: g.getAttribute("stroke") };
};
const [WHITE, NAVY, BLACK] = ["#FFFFFF", "#1A1A2E", "#000000"];

describe("the ink over a fill", () => {
  it("white or the heading colour, whichever differs more from it in lightness", () => {
    expect(seenLightness(BLACK!)).toBe(0);
    expect(seenLightness(WHITE!)).toBeCloseTo(100, 10);
    // 100 * sqrt(0.21586).
    expect(seenLightness("#808080")).toBeCloseTo(46.46, 2);
    // White on every mid-tone the WCAG ratio would have in black.
    for (const mid of ["#0072B2", "#227CBD", "#2A8B3A", "#D1473E", "#996E4A", "#319140", "#7F7F7F"]) expect(inkOver([mid]).ink, mid).toBe(WHITE);
    for (const light of ["#E69F00", "#58A3E7", "#D4D4D4", WHITE!]) expect(inkOver([light]).ink, light).toBe(NAVY);
    // A translucent fill as painted on the white card.
    expect(inkOver(["rgba(0, 114, 178, 0.3)"]).ink).toBe(NAVY);
    // Rose, which the WCAG ratio would have in navy.
    expect(inkOver(["#CC79A7"]).ink).toBe(WHITE);
  });

  it("on every single fill, one of the two reads, and black is never needed", () => {
    for (let i = 0; i < 4096; i++) {
      const fill = `#${[8, 4, 0].map((n) => ((i >> n) & 15).toString(16).repeat(2)).join("")}`;
      const { ink, score } = inkOver([fill]);
      expect(score, fill).toBeGreaterThanOrEqual(44.6);
      expect(ink, fill).not.toBe(BLACK);
    }
  });

  it("over several, the one whose smaller difference is larger, or black where that falls short", () => {
    expect(inkOver(["#0072B2", "#00407A"]).ink).toBe(WHITE);
    expect(inkOver([WHITE!, "#E69F00"]).ink).toBe(NAVY);
    // Black reads on both here and the heading colour does not.
    expect(calloutInk([WHITE!, "#2A8B3A"])).toMatchObject({ ink: BLACK, halo: false });
    expect(calloutInk([WHITE!, "#0072B2"])).toMatchObject({ ink: BLACK, halo: true });
    expect(inkOver([WHITE!, "#0072B2"]).score).toBeCloseTo(39.04, 1);
    // White is best but short of it on the lighter one: no white halo round white text.
    expect(calloutInk(["#00407A", "#E69F00"])).toMatchObject({ ink: WHITE, halo: false });
  });

  it("the fills under a box: in the order painted, the card where there is none, slivers left out", () => {
    const box = { x0: 0, x1: 10, y0: 0, y1: 10 };
    const at = (x0: number, x1: number, fill: string, opacity?: number) => ({ x0, x1, y0: -5, y1: 20, fills: [fill], ...(opacity ? { opacity } : {}) });
    expect(fillsUnder(box, [])).toBeNull();
    expect(fillsUnder(box, [at(10, 20, "#0072B2")])).toBeNull();
    expect(fillsUnder(box, [at(-1, 11, "#0072B2")])).toEqual(["#0072B2"]);
    expect(fillsUnder(box, [at(0.4, 9.7, "#0072B2")])).toEqual(["#0072B2"]);
    expect(new Set(fillsUnder(box, [at(-1, 5, "#0072B2")]))).toEqual(new Set(["#0072B2", WHITE]));
    expect(fillsUnder(box, [at(-1, 11, "#0072B2"), at(-1, 11, "#E69F00")])).toEqual(["#E69F00"]);
    expect(fillsUnder(box, [at(-1, 11, "#000000", 0.5)])).toEqual(["#808080"]);
  });
});

describe("a callout inside its bar", () => {
  it("prints in white on a mid-tone and in the heading colour on a light one, with no halo", () => {
    for (const [color, ink] of [["green", WHITE], ["#227CBD", WHITE], ["blue", WHITE], ["amber", NAVY]] as const) {
      for (const [where, chart] of both(bar([{ x: "A", y: 10, label: "In" }], { ...PINNED, bar_color: color }), ONE)) {
        expect(print(chart, "In"), `${color} ${where}`).toEqual({ ink, halo: null });
      }
    }
  });

  it("follows the colour its own bar is painted: category_colors, a dimmed series, a mono stack", () => {
    const at = [{ x: "A", y: 10, label: "In" }];
    for (const [name, spec, ink] of [
      ["category_colors", bar(at, { ...PINNED, category_colors: { A: "green" } }), WHITE],
      ["highlightSeries", bar(at, { ...PINNED, columns: { x: "c", value: "v", series: "s" }, highlightSeries: ["other"] }), NAVY],
      ["mono", stack(at, { ...PINNED, valueLabels: { show: false }, barStack: { netDisplay: "none", mono: { base: "amber" } } }), WHITE],
    ] as Array<[string, Spec, string]>) {
      for (const [where, chart] of both(spec, ONE)) {
        expect(chart.querySelector('[class*="tbl-callout-inside"]'), `${name} ${where}`).not.toBeNull();
        expect(print(chart, "In").ink, `${name} ${where}`).toBe(ink);
      }
    }
  });

  it("on a hatched bar, reads on both its colours, or validate says so", () => {
    const hatched = (color: string): Spec => bar([{ x: "A", y: 10, label: "In" }], { ...PINNED, bar_color: color, series_patterns: { "": "/" } });
    for (const [, chart] of both(hatched("amber"), ONE)) expect(print(chart, "In").ink).toBe(BLACK);
    expect(calloutInkWarnings(hatched("amber") as unknown as ChartSpec, ONE)).toEqual([
      'callout "In" (x "A") lies over #E69F00, #985E00: no text colour reaches a lightness difference of 42 on both (the best, #000000, reaches 38)',
    ]);
    expect(calloutInkWarnings(hatched("blue") as unknown as ChartSpec, ONE)).toEqual([]);
  });

  it("never lies over a stack's seam", () => {
    // Outermost segments from a sliver to nearly the whole bar.
    for (const q of [0.2, 0.5, 0.8, 1, 1.5, 3, 6, 9]) {
      const rows = rowsOf(["c", "s", "v"], ["A", "p", 10 - q], ["A", "q", q]);
      for (const orientation of ["vertical", "horizontal"]) {
        for (const [where, chart] of both(stack([{ x: "A", y: 10, label: "Peak" }], { ...PINNED, orientation, valueLabels: { show: false } }), rows)) {
          if (!chart.querySelector('[class*="tbl-callout-inside"]')) continue;
          const box = labelBox(chart, "Peak");
          expect(barRects(chart).filter((r) => boxesMeet(r, box)).length, `${q} ${orientation} ${where}`).toBe(1);
        }
      }
    }
  });
});

describe("a callout held at the frame's edge over its bar", () => {
  const held = stack([{ x: "A", series: "S", label: "Note" }], PINNED);

  it("wholly over the bar: the ink that reads on it, and no halo", () => {
    for (const [where, chart] of both(held, ONE)) {
      const box = labelBox(chart, "Note");
      const [r] = barRects(chart);
      expect(box.x0 > r!.x0 && box.x1 < r!.x1 && box.y0 > r!.y0 && box.y1 < r!.y1, where).toBe(true);
      expect(print(chart, "Note"), where).toEqual({ ink: WHITE, halo: null });
    }
    expect(calloutInkWarnings(held as unknown as ChartSpec, ONE)).toEqual([labelOnBarWarning("annotations.points", "Note", "A")]);
  });

  it("part over the bar and part over the card: no halo where an ink reads on both", () => {
    const wide = (color: string): Spec => stack([{ x: "B", y: 10, label: "A block wider than its bar" }], { ...PINNED, series_colors: { S: color } });
    for (const [where, chart] of both(wide("amber"), TWELVE)) expect(print(chart, "A block wider than its bar"), where).toEqual({ ink: NAVY, halo: null });
    const onBar = labelOnBarWarning("annotations.points", "A block wider than its bar", "B");
    expect(calloutInkWarnings(wide("amber") as unknown as ChartSpec, TWELVE)).toEqual([onBar]);
    // On the default blue none does: black, with the halo, and a warning.
    for (const [where, chart] of both(wide("blue"), TWELVE)) expect(print(chart, "A block wider than its bar"), where).toEqual({ ink: BLACK, halo: WHITE });
    expect(calloutInkWarnings(wide("blue") as unknown as ChartSpec, TWELVE)).toEqual([
      onBar,
      'callout "A block wider than its bar" (x "B") lies over #0072B2, #FFFFFF: no text colour reaches a lightness difference of 42 on both (the best, #000000, reaches 39)',
    ]);
  });

  it("over a histogram's bins, as they are painted at half strength", () => {
    const rows = rowsOf(["x"], [1], [1.1], [1.2], [3], [4], [4.1]);
    const spec = { chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x: "x" }, histogram: { bins: 4 }, yAxisPolicy: { min: 0, max: 3 }, annotations: { points: [{ x: 1.4, y: 3, label: "Peak" }] } };
    for (const [where, chart] of both(spec, rows)) expect(print(chart, "Peak"), where).toEqual({ ink: NAVY, halo: null });
  });

  it("one clear of every bar keeps its own colour and its halo", () => {
    for (const [where, chart] of both(bar([{ x: "A", y: 10, label: "Clear", color: "red" }]), THREE)) {
      expect(print(chart, "Clear"), where).toEqual({ ink: "#B8302C", halo: WHITE });
    }
  });
});

describe("a callout placed by hand", () => {
  const warned = (spec: Spec, rows: TidyRow[]): string[] => calloutInkWarnings(spec as unknown as ChartSpec, rows);
  const WAYS: Spec[] = [{ position: "below" }, { dy: -30 }, { dx: 5, dy: -30 }];

  it("over its bar: the ink that reads there and no halo, in the place it had", () => {
    for (const how of WAYS) for (const make of [bar, stack]) for (const [fill, ink] of [["blue", WHITE], ["amber", NAVY], ["green", WHITE]] as const) {
      const point = { x: "A", y: 10, label: "Hand", ...how };
      const spec = (p: Spec): Spec => make([p], { ...PINNED, bar_color: fill, series_colors: { S: fill } });
      const kept = both(spec({ ...point, color: "red" }), ONE);
      both(spec(point), ONE).forEach(([where, chart], n) => {
        const at = `${JSON.stringify(how)} ${fill} ${where}`;
        expect(print(chart, "Hand"), at).toEqual({ ink, halo: null });
        expect(labelBox(chart, "Hand"), at).toEqual(labelBox(kept[n]![1], "Hand"));
        // A red that does not read there gives way.
        expect(print(kept[n]![1], "Hand"), at).toEqual({ ink, halo: null });
      });
      expect(warned(spec(point), ONE)).toEqual([]);
      // Red reads on none of these, whether or not another ink would.
      expect(warned(spec({ ...point, color: "red" }), ONE)).toEqual([expect.stringMatching(/^callout "Hand" \(x "A"\) is #B8302C over #\w{6}: it reaches a lightness difference of \d+, under 42, so it is drawn in #\w{6}$/)]);
    }
  });

  it("on a horizontal bar, and over a histogram's bins at half strength", () => {
    for (const [where, chart] of both(bar([{ x: "A", y: 10, label: "Hand", position: "left" }], { ...PINNED, orientation: "horizontal", bar_color: "green" }), ONE)) {
      expect(print(chart, "Hand"), where).toEqual({ ink: WHITE, halo: null });
    }
    const rows = rowsOf(["x"], [1], [1.1], [1.2], [3], [4], [4.1]);
    const spec = { chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x: "x" }, histogram: { bins: 4 }, yAxisPolicy: { min: 0, max: 3 }, series_colors: { "": "amber" }, annotations: { points: [{ x: 1.4, y: 3, label: "Hand", position: "below" }] } };
    for (const [where, chart] of both(spec, rows)) expect(print(chart, "Hand"), where).toEqual({ ink: NAVY, halo: null });
  });

  it("across a stack's seam, reads on both segments", () => {
    const rows = rowsOf(["c", "s", "v"], ["A", "p", 5], ["A", "q", 5]);
    const spec = (p: string, q: string): Spec => stack([{ x: "A", y: 5, label: "Seam", dy: 0 }], { ...PINNED, valueLabels: { show: false }, series_order: ["p", "q"], series_colors: { p, q } });
    for (const [where, chart] of both(spec("amber", "#F4AB1A"), rows)) {
      expect(barRects(chart).filter((r) => boxesMeet(r, labelBox(chart, "Seam"))).length, where).toBe(2);
      expect(print(chart, "Seam"), where).toEqual({ ink: NAVY, halo: null });
    }
    // White reads on the blue and black on the amber: neither reads on both.
    expect(warned(spec("blue", "amber"), rows)).toEqual([expect.stringMatching(/^callout "Seam" \(x "A"\) lies over #\w{6}, #\w{6}: no text colour reaches a lightness difference of 42 on both/)]);
  });

  it("part over the bar and part over the card: black with the halo and a warning, which an explicit colour gets too", () => {
    const label = "A label wider than its bar";
    const none = `callout "${label}" (x "B") lies over #0072B2, #FFFFFF: no text colour reaches a lightness difference of 42 on both (the best, #000000, reaches 39)`;
    const own = `callout "${label}" (x "B") is #B8302C over #0072B2, #FFFFFF: it reaches a lightness difference of 3, under 42, so it is drawn in #000000, which reaches 39`;
    for (const [color, ink, warning] of [[undefined, BLACK, none], ["red", BLACK, own]] as const) {
      const spec = bar([{ x: "B", y: 10, label, position: "below", ...(color ? { color } : {}) }], PINNED);
      for (const [where, chart] of both(spec, TWELVE)) expect(print(chart, label), where).toEqual({ ink, halo: WHITE });
      const doc = globalThis.document;
      delete (globalThis as { document?: Document }).document;
      try {
        expect(warned(spec, TWELVE)).toEqual([warning]);
      } finally {
        globalThis.document = doc;
      }
    }
  });

  it("warns of its own colour only where that falls short on a colour under it", () => {
    const at = (color: string, fill: string, how: Spec = { position: "below" }): Spec => bar([{ x: "A", y: 10, label: "Note", color, ...how }], { bar_color: fill, ...("position" in how && how.position === "below" ? PINNED : {}) });
    expect(warned(at("red", "blue"), ONE)).toEqual(['callout "Note" (x "A") is #B8302C over #0072B2: it reaches a lightness difference of 3, under 42, so it is drawn in #FFFFFF']);
    // One that reads there, and pale yellow over the white card alone.
    expect(warned(at("#FFFFFF", "blue"), ONE)).toEqual([]);
    expect(warned(at("#FFF3B0", "blue", { position: "above" }), ONE)).toEqual([]);
    expect(warned(at("#FFF3B0", "blue", { dy: 20 }), ONE)).toEqual([]);
  });

  it("in a pane, its own colour's warning names the pane", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "A", 10], ["Two", "A", 10]);
    const spec = bar([{ x: "A", y: 10, label: "Note", color: "red", position: "below", facet: "Two" }], { ...PINNED, columns: { x: "c", value: "v", facet: "g" }, small_multiples: { mode: "shared" } });
    expect(warned(spec, rows)).toEqual(['callout "Note" (x "A", pane "Two") is #B8302C over #0072B2: it reaches a lightness difference of 3, under 42, so it is drawn in #FFFFFF']);
  });

  it("over several colours takes the lowest difference, a translucent colour as it paints", () => {
    const said = (fills: string[], color: string): string => calloutColorWarning("N", "A", undefined, fills, color, ownInk(color, fills));
    expect(said(["#0072B2", WHITE], "#767676")).toBe('callout "N" (x "A") is #767676 over #0072B2, #FFFFFF: it reaches a lightness difference of 3, under 42, so it is drawn in #000000, which reaches 39');
    // Mid grey reaches it on black and on white, where none of the three inks does.
    expect(ownInk("#757575", [BLACK, WHITE])).toMatchObject({ ink: "#757575", halo: false });
    expect(ownInk("#000000", [WHITE])).toMatchObject({ ink: "#000000", halo: false });
    expect(said([WHITE], "rgba(0,0,0,0.2)")).toMatch(/it reaches a lightness difference of 22, under 42, so it is drawn in #1A1A2E$/);
  });

  it("clear of every bar, keeps the colour and halo it has; its leader keeps the colour everywhere", () => {
    for (const [how, over] of [[{ dy: 20 }, false], [{ dy: -40 }, true]] as const) {
      const spec = stack([{ x: "B", series: "S", label: "Hand", connector: true, ...how }], { valueLabels: { show: false }, series_colors: { S: "blue" } });
      for (const [where, chart] of both(spec, THREE)) {
        expect(print(chart, "Hand"), where).toEqual(over ? { ink: WHITE, halo: null } : { ink: "#0072B2", halo: WHITE });
        expect(leaders(chart).length, where).toBe(1);
        expect(chart.innerHTML, where).toMatch(/aria-label="vector"[^>]*stroke="#0072B2"/);
      }
    }
  });

  it("one that had to move takes the ink of where it ends up", () => {
    // Bars to the top of the frame all the way across, so the second has only bars to stand over.
    const spec = bar(["One", "Two"].map((label) => ({ x: "F", y: 10, label, position: "below" })), { ...PINNED, bar_color: "green" });
    for (const [where, chart] of both(spec, TWELVE)) {
      const [one, two] = [labelBox(chart, "One"), labelBox(chart, "Two")];
      expect(boxesMeet(one, two), where).toBe(false);
      expect(Math.abs(two.x0 - one.x0) > 1 || Math.abs(two.y0 - one.y0) > 1, where).toBe(true);
      expect(barRects(chart).some((r) => boxesMeet(r, two)), where).toBe(true);
      // Wholly over a bar it is white; across a gap, black is the one ink that reads on the card too.
      const within = barRects(chart).some((r) => r.x0 <= two.x0 && r.x1 >= two.x1);
      expect(within, where).toBe(where === "live");
      expect(print(chart, "Two"), where).toEqual({ ink: within ? WHITE : BLACK, halo: null });
    }
  });
});

describe("tbl-chart validate", () => {
  const dir = mkdtempSync(join(tmpdir(), "callout-ink-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("warns, with no DOM to draw in, and never fails", async () => {
    writeFileSync(join(dir, "data.csv"), "c,s,v\n" + TWELVE.map((r) => Object.values(r).join(",")).join("\n") + "\n");
    writeFileSync(join(dir, "chart.yaml"), JSON.stringify({ ...stack([{ x: "B", y: 10, label: "A block wider than its bar" }], PINNED), data: "data.csv" }));
    const doc = globalThis.document;
    let r: Awaited<ReturnType<typeof runValidate>>;
    try {
      delete (globalThis as { document?: Document }).document;
      expect(typeof document).toBe("undefined");
      r = await runValidate(join(dir, "chart.yaml"));
    } finally {
      globalThis.document = doc;
    }
    expect(r.exitCode, r.message).toBe(0);
    expect(r.message).toContain('warning: callout "A block wider than its bar" (x "B") lies over #0072B2, #FFFFFF: no text colour reaches a lightness difference of 42 on both (the best, #000000, reaches 39)');
  });

  it("names the pane, in shared, per-pane and horizontal panes, once for each callout", () => {
    const rows = rowsOf(["g", "c", "v"], ...["One", "Two"].flatMap((g) => "ABCDEFGHIJKL".split("").map((c) => [g, c, 10])));
    const base = bar([{ x: "B", y: 10, label: "Unbreakablelongword", facet: "Two" }], { ...PINNED, columns: { x: "c", value: "v", facet: "g" } });
    const warning = 'callout "Unbreakablelongword" (x "B", pane "Two") lies over #0072B2, #FFFFFF: no text colour reaches a lightness difference of 42 on both (the best, #000000, reaches 39)';
    for (const mode of ["shared", "per-pane"]) {
      const spec = { ...base, small_multiples: { mode } } as unknown as ChartSpec;
      const doc = globalThis.document;
      delete (globalThis as { document?: Document }).document;
      try {
        expect(calloutInkWarnings(spec, rows), mode).toEqual([labelOnBarWarning("annotations.points", "Unbreakablelongword", "B", "Two"), warning]);
      } finally {
        globalThis.document = doc;
      }
      const pane = renderFigure(spec, rows, { document, gridWidth: 920, gridGap: 20, width: 450, height: 320 }).panes[1]!;
      expect(print(chartOf(pane.svg!), "Unbreakablelongword"), mode).toEqual({ ink: BLACK, halo: WHITE });
    }
    expect(calloutInkWarnings({ ...base, orientation: "horizontal" } as unknown as ChartSpec, rows).every((w) => w.includes('pane "Two"'))).toBe(true);
  });
});

describe("laid-out callouts and the ones placed by hand", () => {
  const apart = (chart: Element, a: string, b: string, where: string): [Box, Box] => {
    const [p, q] = [labelBox(chart, a), labelBox(chart, b)];
    expect(boxesMeet(p, q), where).toBe(false);
    return [p, q];
  };
  const alone = (spec: Spec, rows: TidyRow[], label: string): Box[] => {
    const points = (spec.annotations as { points: Spec[] }).points.filter((p) => p.label === label);
    return both({ ...spec, annotations: { points } }, rows).map(([, c]) => labelBox(c, label));
  };

  it("on one point: the placed one stays by its point, the laid-out one stands 4px past it", () => {
    const spec = bar([{ x: "A", y: 10, label: "By hand", position: "above" }, { x: "A", y: 10, label: "Laid out" }]);
    for (const [where, chart] of both(spec, THREE)) {
      const [hand, laid] = apart(chart, "By hand", "Laid out", where);
      const top = Math.min(...barRects(chart).map((r) => r.y0));
      expect(Math.abs(top - hand.y1 - 6.6), where).toBeLessThan(1);
      expect(hand.y0 - laid.y1, where).toBeCloseTo(4, 1);
    }
  });

  it("each way of placing one by hand, vertical and horizontal, on a bar and on a stack", () => {
    for (const how of [{ position: "above" }, { position: "right" }, { position: "left" }, { dx: 5, dy: 8 }, { dy: 20 }, { dx: 30 }]) {
      for (const orientation of ["vertical", "horizontal"]) for (const make of [bar, stack]) for (const axis of [{}, PINNED]) {
        const spec = make([{ x: "B", y: 6, label: "By hand", ...how }, { x: "B", y: 6, label: "Laid out" }], { orientation, ...axis });
        for (const [where, chart] of both(spec, THREE)) apart(chart, "By hand", "Laid out", JSON.stringify([how, orientation, axis, where, spec.chartType]));
      }
    }
  });

  it("inside the bar too, where a pinned axis sends both there", () => {
    const spec = bar([{ x: "A", y: 10, label: "By hand", position: "above" }, { x: "A", y: 10, label: "Laid out" }], PINNED);
    both(spec, THREE).forEach(([where, chart], n) => {
      const [hand, laid] = apart(chart, "By hand", "Laid out", where);
      expect(hand, where).toEqual(alone(spec, THREE, "By hand")[n]);
      expect(laid.y0 - hand.y1, where).toBeCloseTo(4, 1);
      expect(chart.querySelector('[class*="tbl-callout-inside"]'), where).not.toBeNull();
    });
  });

  it("on a histogram, whose leader then stands beside the placed label and not through it", () => {
    const rows = rowsOf(["x"], [1], [1.1], [1.2], [3], [4], [4.1]);
    for (const connector of [undefined, true]) {
      const spec = { chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x: "x" }, histogram: { bins: 4 }, annotations: { points: [{ x: 3, y: 1, label: "By hand", dy: 20 }, { x: 3, y: 1, label: "Laid out", ...(connector ? { connector } : {}) }] } };
      for (const [where, chart] of both(spec, rows)) {
        const [hand] = apart(chart, "By hand", "Laid out", where);
        expect(leaders(chart).length, where).toBe(connector ? 1 : 0);
        for (const l of leaders(chart)) expect(segMeetsBox(l, hand), where).toBe(false);
      }
    }
  });

  it("two `position` callouts on one point: the second stands beside the bar, not on it", () => {
    const spec = bar([{ x: "A", y: 10, label: "One", position: "above" }, { x: "A", y: 10, label: "Two", position: "above" }], PINNED);
    for (const [where, chart] of both(spec, ONE)) {
      const [, two] = apart(chart, "One", "Two", where);
      for (const r of barRects(chart)) expect(boxesMeet(two, r), where).toBe(false);
    }
  });

  it("past a placed one's leader, where that is no more than 40px further out", () => {
    const spec = (dx: number, dy: number, extra: Spec = {}): Spec => bar([{ x: "B", y: 6, label: "By hand", dx, dy, connector: true }, { x: "B", y: 6, label: "Laid out here" }], extra);
    for (const [where, chart] of both(spec(60, 40, PINNED), THREE)) {
      const laid = labelBox(chart, "Laid out here");
      expect(leaders(chart).length, where).toBe(1);
      expect(segMeetsBox(leaders(chart)[0]!, laid), where).toBe(false);
      expect(barRects(chart).find((r) => r.x0 < laid.x0 && r.x1 > laid.x1)!.y0 - laid.y1, where).toBeLessThan(46);
    }
    // A steep one would lift it 110px off its bar: it stays, over the leader.
    both(spec(6, 110, PINNED), THREE).forEach(([where, chart], n) => {
      expect(labelBox(chart, "Laid out here"), where).toEqual(alone(spec(6, 110, PINNED), THREE, "Laid out here")[n]);
      expect(segMeetsBox(leaders(chart)[0]!, labelBox(chart, "Laid out here")), where).toBe(true);
    });
  });

  it("never sends one inside its bar, or to the frame's edge, for a leader", () => {
    // On the page, room for the label past the bar, and not for the label past the leader. The export is taller.
    const rows = rowsOf(["c", "v"], ["A", 9.4], ["B", 6], ["C", 8]);
    const spec = bar([{ x: "A", y: 9.4, label: "By hand", dx: 45, dy: 9, connector: true }, { x: "A", y: 9.4, label: "Laid out here" }], PINNED);
    both(spec, rows).forEach(([where, chart], n) => {
      expect(leaders(chart).length, where).toBe(1);
      expect(chart.querySelector('[class*="tbl-callout-inside"]'), where).toBeNull();
      if (where === "live") expect(labelBox(chart, "Laid out here")).toEqual(alone(spec, rows, "Laid out here")[n]);
      expect(segMeetsBox(leaders(chart)[0]!, labelBox(chart, "Laid out here")), where).toBe(where === "live");
    });
  });
});
