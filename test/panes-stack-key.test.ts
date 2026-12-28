// @vitest-environment jsdom
//
// A stacked figure's legend holds for all its panes. Two choices each pane made over its own rows left
// the legend, built from the first pane, wrong for another: the "Total" row was missing when only a
// later pane drew net dots, and a `barStack.mono` stack shaded one series two ways.
import { describe, it, expect, afterEach, vi } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { renderFigure } from "../src/engine/index";
import { validateChart } from "../src/spec/validate";
import { TOTAL_SERIES_KEY } from "../src/engine/series-keys";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
afterEach(() => document.body.replaceChildren());

const CATS = ["Alpha", "Beta", "Gamma"];
type Values = Record<string, Record<string, number>>;
const rowsOf = (panes: Values): TidyRow[] =>
  Object.entries(panes).flatMap(([p, series]) =>
    CATS.flatMap((c) => Object.entries(series).map(([s, v]) => ({ c, p, s, v: String(v) }))),
  ) as unknown as TidyRow[];
const specOf = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "stacked", title: "T", xAxisType: "categorical", data: "d.csv",
    columns: { x: "c", facet: "p", series: "s", value: "v" }, small_multiples: { columns: 2 }, ...extra,
  }) as unknown as ChartSpec;
const FORMS = [
  ["vertical", { small_multiples: { columns: 2 } }],
  ["vertical, each pane its own axis", { small_multiples: { columns: 2, mode: "per-pane" } }],
  ["horizontal", { orientation: "horizontal", small_multiples: {} }],
] as const;

const fills = (root: Element): Array<Record<string, string>> =>
  [...root.querySelectorAll('svg[class*="tblchart"]')].map((svg) => {
    const out: Record<string, string> = {};
    for (const r of svg.querySelectorAll('g[aria-label="bar"] rect[data-series]')) {
      const s = r.getAttribute("data-series")!;
      const f = (r.getAttribute("fill") ?? r.closest("g[fill]")!.getAttribute("fill"))!;
      expect(out[s] ?? f).toBe(f);
      out[s] = f;
    }
    return out;
  });
const mounted = (spec: ChartSpec, rows: TidyRow[]): HTMLElement => mountedAt(spec, rows, 900);
const mountedAt = (spec: ChartSpec, rows: TidyRow[], width: number): HTMLElement => {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { spec, rows, width });
  return host;
};
const legendOf = (host: Element): string[] => [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((e) => e.dataset.series ?? "");
/** The export's legend labels: the root's texts that are not a pane's or a title. */
const exportTexts = (svg: SVGSVGElement): string[] => [...svg.querySelectorAll("text")].filter((t) => t.closest("svg") === svg).map((t) => t.textContent ?? "");

describe("the legend has the Total row when any drawn pane draws net dots", () => {
  const PLUS = { A: 3, B: 2 };
  const MIXED = { A: 3, B: -2 };
  for (const [name, form] of FORMS) {
    it.each([
      ["the first pane", { P: MIXED, Q: PLUS }, true],
      ["a later pane", { P: PLUS, Q: MIXED }, true],
      ["no pane", { P: PLUS, Q: PLUS }, false],
    ] as const)(`${name}: %s`, (_where, values, keyed) => {
      const spec = specOf(form);
      const rows = rowsOf(values);
      expect(validateChart(spec, rows).errors).toEqual([]);
      const host = mounted(spec, rows);
      expect(host.querySelectorAll("g.tbl-net-marker circle").length > 0).toBe(keyed);
      expect(legendOf(host).filter((s) => s === TOTAL_SERIES_KEY)).toHaveLength(keyed ? 1 : 0);
      expect(exportTexts(buildExportSvg(spec, rows)).filter((t) => t === "Total")).toHaveLength(keyed ? 1 : 0);
    });
  }

  it("a pane pane_order leaves out brings no Total row", () => {
    const spec = specOf({ small_multiples: { columns: 2, pane_order: ["P", "R"] } });
    const fig = renderFigure(spec, rowsOf({ P: PLUS, Q: MIXED, R: PLUS }));
    expect((fig.legendItems ?? []).map((l) => l.series)).toEqual(["A", "B"]);
  });
});

describe("barStack.mono: a series has one shade in every pane, and in the legend", () => {
  const mono = (extra: Record<string, unknown>): ChartSpec => specOf({ barStack: { mono: { base: "blue" } }, ...extra });
  /** The panes' fills merged, each series in one shade; the legend's and the export's the same. */
  const oneShade = (spec: ChartSpec, rows: TidyRow[]): Record<string, string> => {
    expect(validateChart(spec, rows).errors).toEqual([]);
    const fig = renderFigure(spec, rows);
    const all: Record<string, string> = {};
    for (const f of fills(mounted(spec, rows))) {
      for (const [s, c] of Object.entries(f)) expect(all[s] ?? c).toBe(c);
      Object.assign(all, f);
    }
    expect(Object.fromEntries((fig.legendItems ?? []).filter((l) => !l.isExtra).map((l) => [l.series, l.color]))).toEqual(all);
    for (const f of fills(buildExportSvg(spec, rows))) for (const [s, c] of Object.entries(f)) expect(c).toBe(all[s]);
    return all;
  };

  for (const [name, form] of FORMS) {
    it(`${name}: a series negative in one pane only takes its shade from the sum over the panes`, () => {
      const plus = oneShade(mono(form), rowsOf({ P: { A: 3, B: 2 }, Q: { A: 3, B: 2 } }));
      expect(plus.A).not.toBe(plus.B);
      // B sums to +1 a row over the two panes: ranked with the positives, as if both panes were.
      expect(oneShade(mono(form), rowsOf({ P: { A: 3, B: 2 }, Q: { A: 3, B: -1 } }))).toEqual(plus);
      // To -1: at the bottom of the stack, so the darkest.
      expect(oneShade(mono(form), rowsOf({ P: { A: 3, B: 2 }, Q: { A: 3, B: -3 } }))).toEqual({ A: plus.B, B: plus.A });
    });

    // Validation gives every horizontal pane the same series.
    it.skipIf(name === "horizontal")(`${name}: a series one pane lacks still takes its place in the ranking`, () => {
      const full = oneShade(mono(form), rowsOf({ P: { A: 1, B: 1, C: 1 }, Q: { A: 1, B: 1, C: 1 } }));
      expect(new Set(Object.values(full)).size).toBe(3);
      // Read pane by pane, the series are A, C, B.
      expect(oneShade(mono(form), rowsOf({ P: { A: 1, C: 1 }, Q: { A: 1, B: 1, C: 1 } }))).toEqual({ A: full.A, C: full.B, B: full.C });
    });
  }

  it("panes coloured by their facet: each pane's one series keeps its own shade", () => {
    const rows = CATS.flatMap((c) => ["P", "Q", "R"].map((p) => ({ c, p, v: "2" }))) as unknown as TidyRow[];
    const all = oneShade(mono({ orientation: "horizontal", small_multiples: {}, columns: { x: "c", facet: "p", series: "p", value: "v" } }), rows);
    expect(new Set(Object.values(all)).size).toBe(3);
  });

  it("a pane pane_order leaves out does not count", () => {
    const small = { small_multiples: { columns: 2, pane_order: ["P", "Q"] } };
    const without = oneShade(mono(small), rowsOf({ P: { A: 3, B: 2 }, Q: { A: 3, B: 2 } }));
    expect(oneShade(mono(small), rowsOf({ P: { A: 3, B: 2 }, Q: { A: 3, B: 2 }, R: { A: 3, B: -9 } }))).toEqual(without);
  });

  it("horizontal panes count the sections section_order leaves out, as a single chart does", () => {
    // Over both sections B sums below zero, so it is the darkest; over G1 alone, A is. C is only in G2.
    const rows = ["P", "Q"].flatMap((p) =>
      [["x", "G1", "A", 2], ["x", "G1", "B", 1], ["y", "G2", "A", 2], ["y", "G2", "B", -4], ["y", "G2", "C", 1]].map(
        ([c, g, s, v]) => ({ c, g, s, p, v: String(v) }),
      ),
    ) as unknown as TidyRow[];
    const form = { orientation: "horizontal", small_multiples: {}, columns: { x: "c", facet: "p", series: "s", section: "g", value: "v" } };
    const full = oneShade(mono(form), rows);
    const kept = mono({ ...form, section_order: ["G1"] });
    expect(oneShade(kept, rows)).toEqual({ A: full.A, B: full.B });
    const single = mountedAt(kept, rows, 300);
    expect(single.querySelectorAll(".figure-pane")).toHaveLength(0);
    for (const f of fills(single)) expect(f).toEqual({ A: full.A, B: full.B });
    const alone = { ...kept, columns: { x: "c", series: "s", section: "g", value: "v" }, small_multiples: undefined } as unknown as ChartSpec;
    expect(fills(mountedAt(alone, rows.filter((r) => r.p === "P"), 900))[0]).toEqual({ A: full.A, B: full.B });
  });

  it("horizontal panes under a filtering selector: the shades hold under every option", () => {
    const spec = mono({
      orientation: "horizontal", small_multiples: {}, title: "{g}",
      title_selectors: { g: { column: "g", options: [{ id: "all", all: true }, { id: "b" }] } },
    });
    const rows = CATS.flatMap((c) => ["P", "Q"].flatMap((p) => [["A", "a"], ["B", "b"], ["C", ""]].map(([s, g]) => ({ c, p, s, g, v: "2" })))) as unknown as TidyRow[];
    const shades = (g: string): Record<string, string>[] => renderFigure(spec, rows, { selections: { g } }).panes.map((p) => fills({ querySelectorAll: () => [p.svg!] } as unknown as Element)[0]!);
    const all = shades("all")[0]!;
    for (const f of shades("b")) expect(f).toEqual({ B: all.B, C: all.C });

    // The narrow card's one chart, the panes and the PNG agree under the option that drops A.
    const at = (width: number): Record<string, string>[] => {
      const host = document.createElement("div");
      document.body.append(host);
      mountChart(host, { spec, rows, width, selections: { g: "b" } });
      expect(host.querySelectorAll(".figure-pane").length).toBe(width === 900 ? 2 : 0);
      const legend = [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].map((e) => e.dataset.series);
      expect(legend).toEqual(["B", "C"]);
      return fills(host);
    };
    for (const f of [...at(900), ...at(300), ...fills(buildExportSvg(spec, rows, { selections: { g: "b" } }))]) expect(f).toEqual({ B: all.B, C: all.C });
  });
});
