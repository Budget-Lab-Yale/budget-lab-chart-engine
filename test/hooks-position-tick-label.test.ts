// @vitest-environment jsdom
//
// hooks.positionTickLabel (F9): rewrites a NUMERIC x-axis tick's text, separately from `tickLabel`
// so an existing `tickLabel` hook is never handed position-axis ticks. Like `tickLabel` it must
// appear identically in the PNG export, which re-renders from the spec (buildExportSvg) rather than
// serialising the live DOM. Temporal, quarterly and categorical x are out of its reach.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import type { RenderHooks, PositionTickLabelHookCtx } from "../src/spec/hooks";

const LINE = {
  chartType: "line",
  title: "t",
  xAxisType: "numeric",
  data: "d.csv",
  columns: { x: "x", value: "y", series: "s" },
} as unknown as ChartSpec;

const XS = [0, 2, 4, 6, 8, 10];
const rowsAt = (xs: number[], facets = ["P"]): TidyRow[] =>
  facets.flatMap((f) => xs.map((x, i) => ({ f, x: String(x), s: "A", y: String(i + 1) }))) as unknown as TidyRow[];
const ROWS = rowsAt(XS);

const OPTS = { width: 720, height: 400, document };

/** The text of every x-axis tick label (Plot's x-axis tick-label group). */
const xTickTexts = (svg: Element): string[] =>
  Array.from(svg.querySelectorAll('[aria-label="x-axis tick label"] text')).map((t) => (t.textContent ?? "").trim());
const yTickTexts = (svg: Element): string[] =>
  Array.from(svg.querySelectorAll("text.tbl-y-tick-label")).map((t) => (t.textContent ?? "").trim());

const month: RenderHooks = { positionTickLabel: (v) => `Month ${v}` };

describe("CONFIG-SPEC Hooks: positionTickLabel", () => {
  it("rewrites the numeric x-axis tick text on the live render", () => {
    const { svg } = renderChart(LINE, ROWS, { ...OPTS, hooks: month });
    const texts = xTickTexts(svg);
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.every((t) => /^Month -?\d/.test(t))).toBe(true);
  });

  it("the export draws the hook's text, identically to the live render (tickCount and x_ticks)", () => {
    for (const spec of [
      { ...LINE, xAxisPolicy: { tickCount: 4 } },
      { ...LINE, x_ticks: [2, 6, 10] },
    ] as unknown as ChartSpec[]) {
      const live = xTickTexts(renderChart(spec, ROWS, { ...OPTS, hooks: month }).svg);
      const exported = xTickTexts(buildExportSvg(spec, ROWS, { hooks: month }));
      expect(live.length).toBeGreaterThan(1);
      expect(live.every((t) => t.startsWith("Month "))).toBe(true);
      expect(exported).toEqual(live);
    }
  });

  it("ctx: axis 'x', the drawn ticks, the x affixes and the default (affixed) text", () => {
    const calls: Array<[number, PositionTickLabelHookCtx]> = [];
    const spec = { ...LINE, x_value_prefix: "$", x_value_suffix: "k", xAxisPolicy: { tickCount: 4 } } as unknown as ChartSpec;
    renderChart(spec, rowsAt([0, 1000, 2000]), {
      ...OPTS,
      hooks: { positionTickLabel: (v, ctx) => { calls.push([v, ctx]); return null; } },
    });
    // tickCount is a target Plot rounds to its own nice ticks: the ctx carries the ticks drawn.
    const drawn = calls.map(([v]) => v);
    expect(drawn).toEqual([0, 500, 1000, 1500, 2000]);
    for (const [v, ctx] of calls) {
      expect(ctx.axis).toBe("x");
      expect(ctx.ticks).toEqual(drawn);
      expect(ctx.affixes).toEqual({ prefix: "$", suffix: "k" });
      expect(ctx.rendered).toBe(`$${v.toLocaleString("en-US")}k`);
    }
  });

  it("ctx.ticks are the drawn ticks where the axis picks them itself (no tickCount, no x_ticks)", () => {
    const seen: number[][] = [];
    const { svg } = renderChart(LINE, ROWS, {
      ...OPTS,
      hooks: { positionTickLabel: (v, ctx) => { seen.push(ctx.ticks); return `<${v}>`; } },
    });
    const drawn = xTickTexts(svg).map((t) => Number(t.slice(1, -1)));
    expect(drawn.length).toBeGreaterThan(1);
    expect(seen.length).toBe(drawn.length);
    for (const t of seen) expect(t).toEqual(drawn);
  });

  it("null keeps the default text, tick by tick", () => {
    const plain = xTickTexts(renderChart(LINE, ROWS, OPTS).svg);
    const hooked = xTickTexts(
      renderChart(LINE, ROWS, { ...OPTS, hooks: { positionTickLabel: (v) => (v === 4 ? "four" : null) } }).svg,
    );
    expect(plain).toContain("4");
    expect(hooked).toEqual(plain.map((t) => (t === "4" ? "four" : t)));
  });

  it("hooks: {} and an always-null hook render byte-identically to no hooks, live and export", () => {
    const base = renderChart(LINE, ROWS, OPTS).svg.outerHTML;
    expect(renderChart(LINE, ROWS, { ...OPTS, hooks: {} }).svg.outerHTML).toBe(base);
    expect(renderChart(LINE, ROWS, { ...OPTS, hooks: { positionTickLabel: () => null } }).svg.outerHTML).toBe(base);
    const exp = buildExportSvg(LINE, ROWS).outerHTML;
    expect(buildExportSvg(LINE, ROWS, { hooks: {} }).outerHTML).toBe(exp);
    expect(buildExportSvg(LINE, ROWS, { hooks: { positionTickLabel: () => null } }).outerHTML).toBe(exp);
  });

  it("is not called on a temporal, quarterly or categorical x-axis", () => {
    const cases: Array<[ChartSpec, TidyRow[]]> = [
      [{ ...LINE, xAxisType: "temporal" } as ChartSpec, rowsAt([2001, 2002, 2003, 2004] as unknown as number[])],
      [
        { ...LINE, xAxisType: "quarterly" } as ChartSpec,
        ["2001Q1", "2001Q2", "2001Q3"].map((x, i) => ({ x, s: "A", y: String(i) })) as unknown as TidyRow[],
      ],
      [
        { ...LINE, xAxisType: "categorical" } as ChartSpec,
        ["a", "b", "c"].map((x, i) => ({ x, s: "A", y: String(i) })) as unknown as TidyRow[],
      ],
    ];
    for (const [spec, rows] of cases) {
      let calls = 0;
      const hooks: RenderHooks = { positionTickLabel: () => { calls++; return "X"; } };
      renderChart(spec, rows, { ...OPTS, hooks });
      buildExportSvg(spec, rows, { hooks });
      expect(calls, spec.xAxisType).toBe(0);
    }
  });

  it("an existing tickLabel hook is not called for numeric x ticks", () => {
    const axes: string[] = [];
    const { svg } = renderChart(LINE, ROWS, {
      ...OPTS,
      hooks: { tickLabel: (v, ctx) => { axes.push(ctx.axis); return `Y${v}`; } },
    });
    expect(axes.length).toBeGreaterThan(0);
    expect(new Set(axes)).toEqual(new Set(["y"]));
    expect(xTickTexts(svg)).toEqual(xTickTexts(renderChart(LINE, ROWS, OPTS).svg));
    // Control: the tickLabel hook did fire, on the value axis.
    expect(yTickTexts(svg).every((t) => t.startsWith("Y"))).toBe(true);
  });

  it("with both hooks, the x ticks take positionTickLabel and the y ticks take tickLabel", () => {
    const { svg } = renderChart(LINE, ROWS, {
      ...OPTS,
      hooks: { tickLabel: (v) => `Y${v}`, positionTickLabel: (v) => `X${v}` },
    });
    expect(xTickTexts(svg).every((t) => t.startsWith("X"))).toBe(true);
    expect(yTickTexts(svg).every((t) => t.startsWith("Y"))).toBe(true);
  });
});

describe("CONFIG-SPEC Hooks: positionTickLabel reach and x_ticks thinning", () => {
  it("reaches a numeric histogram's x ticks, live and export", () => {
    const spec = {
      chartType: "histogram", title: "h", xAxisType: "numeric", data: "d", columns: { x: "v" },
      histogram: { bins: 5, domain: [0, 10] },
    } as unknown as ChartSpec;
    const rows = [1, 3, 5, 7, 9].map((v) => ({ v: String(v) })) as unknown as TidyRow[];
    const live = xTickTexts(renderChart(spec, rows, { ...OPTS, hooks: month }).svg);
    expect(live.length).toBeGreaterThan(1);
    expect(live.every((t) => t.startsWith("Month "))).toBe(true);
    expect(xTickTexts(buildExportSvg(spec, rows, { hooks: month }))).toEqual(live);
  });

  it("reaches every pane of a small-multiples figure, live and export", () => {
    const fig = { ...LINE, columns: { x: "x", value: "y", series: "s", facet: "f" }, small_multiples: { mode: "shared", columns: 2 } } as unknown as ChartSpec;
    const rows = rowsAt(XS, ["P", "Q"]);
    const live = renderFigure(fig, rows, { gridWidth: 720, gridGap: 16, height: 300, document, hooks: month });
    expect(live.panes).toHaveLength(2);
    for (const pane of live.panes) {
      const t = xTickTexts(pane.svg!);
      expect(t.length).toBeGreaterThan(1);
      expect(t.every((s) => s.startsWith("Month "))).toBe(true);
    }
    const panes = Array.from(buildExportSvg(fig, rows, { hooks: month }).querySelectorAll("svg"));
    expect(panes).toHaveLength(2);
    for (const pane of panes) {
      const t = xTickTexts(pane);
      expect(t.length).toBeGreaterThan(1);
      expect(t.every((s) => s.startsWith("Month "))).toBe(true);
    }
  });

  it("x_ticks thins against the default label width, not the hook's: the same ticks are drawn", () => {
    const spec = { ...LINE, x_ticks: "data" } as unknown as ChartSpec;
    const rows = rowsAt(Array.from({ length: 21 }, (_, i) => i));
    const opts = { ...OPTS, width: 360 };
    const plain = xTickTexts(renderChart(spec, rows, opts).svg);
    const seen: number[] = [];
    const wide = renderChart(spec, rows, {
      ...opts,
      hooks: { positionTickLabel: (v) => { seen.push(v); return `A very long label for ${v}`; } },
    });
    // The default labels clear at this width without thinning to a single tick, and the hook's do not.
    expect(plain.length).toBeGreaterThan(3);
    expect(seen.map(String)).toEqual(plain);
    expect(xTickTexts(wide.svg)).toHaveLength(plain.length);
  });
});
