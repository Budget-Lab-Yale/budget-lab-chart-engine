// Horizontal panes (1.22.0): `columns.facet` on a horizontal bar or stacked chart makes one row of at
// most 3 side-by-side panes that share their categories. This file covers the spec layer: validation
// and normalisation (spec/facet-groups.ts). State of Tariffs' consumer-prices chart is the driving
// consumer; its archived vintage specs carry `small_multiples {mode: shared, columns: 2}` and stay valid.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateChart, validateSpec } from "../src/spec/validate";
import {
  HORIZONTAL_DUMBBELL_FACET_ERROR,
  HORIZONTAL_PANES_MAX,
  horizontalPaneCount,
  horizontalPanes,
  isFigureSpec,
  withDefaultPanes,
} from "../src/spec/facet-groups";
import { normalizeSpec } from "../src/engine/util";
import { parseCsv } from "../src/data/load";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

type Row = Record<string, string>;
const rowsOf = (rows: Row[]): TidyRow[] => rows as unknown as TidyRow[];
const errs = (spec: object, rows: Row[]): string[] => validateChart(spec, rowsOf(rows)).errors;

/** The State of Tariffs live spec's shape: panes = substitution, coloured by it. */
const SOT = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "substitution", series: "substitution", value: "value" },
  small_multiples: {
    mode: "shared",
    columns: 2,
    pane_order: ["presub", "postsub"],
    pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" },
  },
} as const;
const SOT_ROWS: Row[] = ["Total", "Food", "Housing"].flatMap((category, i) => [
  { category, substitution: "presub", value: String(1 + i) },
  { category, substitution: "postsub", value: String(0.5 + i) },
]);
const withoutSmallMultiples = <T extends object>(spec: T): Omit<T, "small_multiples"> => {
  const { small_multiples: _sm, ...rest } = spec as T & { small_multiples?: unknown };
  return rest;
};

/** Facet != series: panes = substitution, colour = scenario (grouped bars in each pane). */
const GROUPED = {
  ...withoutSmallMultiples(SOT),
  columns: { x: "category", facet: "substitution", series: "scenario", value: "value" },
};
const GROUPED_ROWS: Row[] = ["presub", "postsub"].flatMap((substitution) =>
  ["Total", "Food"].flatMap((category) =>
    ["baseline", "proposed"].map((scenario) => ({ category, substitution, scenario, value: "1" })),
  ),
);

/** Facet + section. "Other" repeats in two sections; pane 2's rows reach the sections in reverse. */
const SECTIONED = {
  ...withoutSmallMultiples(SOT),
  columns: { x: "category", facet: "substitution", series: "substitution", value: "value", section: "group" },
};
const SECTIONED_ROWS: Row[] = [
  { substitution: "presub", group: "Goods", category: "Food", value: "1" },
  { substitution: "presub", group: "Goods", category: "Other", value: "2" },
  { substitution: "presub", group: "Services", category: "Other", value: "3" },
  { substitution: "presub", group: "Services", category: "Housing", value: "4" },
  { substitution: "postsub", group: "Services", category: "Housing", value: "4" },
  { substitution: "postsub", group: "Services", category: "Other", value: "3" },
  { substitution: "postsub", group: "Goods", category: "Other", value: "2" },
  { substitution: "postsub", group: "Goods", category: "Food", value: "1" },
];

describe("CONFIG-SPEC Horizontal panes: valid specs", () => {
  it("the SoT live spec (facet = series, small_multiples {mode: shared, columns: 2, pane_order, pane_titles})", () => {
    expect(validateChart(SOT, rowsOf(SOT_ROWS))).toEqual({ valid: true, errors: [] });
  });

  it("the same with small_multiples omitted", () => {
    expect(validateChart(withoutSmallMultiples(SOT), rowsOf(SOT_ROWS))).toEqual({ valid: true, errors: [] });
  });

  it("on a horizontal stacked chart", () => {
    expect(errs({ ...SOT, chartType: "stacked" }, SOT_ROWS)).toEqual([]);
  });

  it("facet != series", () => {
    expect(errs(GROUPED, GROUPED_ROWS)).toEqual([]);
  });

  it("facet + section, a label repeated in two sections, pane 2 reaching the sections in reverse order", () => {
    expect(errs(SECTIONED, SECTIONED_ROWS)).toEqual([]);
  });

  it("3 panes, the most a figure takes", () => {
    const rows = ["a", "b", "c"].flatMap((substitution) => [{ category: "Total", substitution, value: "1" }]);
    expect(HORIZONTAL_PANES_MAX).toBe(3);
    expect(errs(withoutSmallMultiples(SOT), rows)).toEqual([]);
  });

  it("a blank value cell holds its category's place", () => {
    const rows = SOT_ROWS.map((r) => (r.substitution === "postsub" && r.category === "Food" ? { ...r, value: "" } : r));
    expect(errs(SOT, rows)).toEqual([]);
  });

  it("pane_order leaves a pane out: its rows are not compared", () => {
    const rows = [...SOT_ROWS, { category: "Only here", substitution: "excluded", value: "1" }];
    expect(errs(SOT, rows)).toEqual([]);
  });
});

describe("CONFIG-SPEC Horizontal panes: Sections, a row's identity carries its pane", () => {
  const spec = {
    ...SECTIONED,
    columns: { x: "category", facet: "substitution", series: "scenario", value: "value", section: "group" },
  };
  const row = (substitution: string): Row => ({ substitution, group: "Goods", category: "Food", scenario: "baseline", value: "1" });

  it("facet + section + a series shared across panes is not a duplicate row", () => {
    expect(errs(spec, [row("presub"), row("postsub")])).toEqual([]);
  });

  it("the same section + category + series twice in ONE pane still is", () => {
    const e = errs(spec, [row("presub"), row("presub"), row("postsub")]);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatch(/category "Food" in section "Goods" in pane "presub" has more than one "baseline" value/);
  });

  it("a sectioned chart without panes keeps its message", () => {
    const flat = { ...spec, columns: { ...spec.columns, facet: undefined } };
    expect(errs(flat, [row("presub"), row("presub")])).toEqual([
      `category "Food" in section "Goods" has more than one "baseline" value — rows are identified by section + category, so each section's row carries one value per series`,
    ]);
  });
});

describe("CONFIG-SPEC Horizontal panes: errors", () => {
  it("4 facet values", () => {
    const rows = ["a", "b", "c", "d"].map((substitution) => ({ category: "Total", substitution, value: "1" }));
    expect(errs(withoutSmallMultiples(SOT), rows)).toEqual([
      `columns.facet "substitution" makes 4 panes ("a", "b", "c", "d"): horizontal panes sit side by side in one row, at most 3 panes — choose the panes with small_multiples.pane_order`,
    ]);
  });

  it("pane_order choosing 3 of 4 facet values is valid", () => {
    const rows = ["a", "b", "c", "d"].map((substitution) => ({ category: "Total", substitution, value: "1" }));
    expect(errs({ ...SOT, small_multiples: { pane_order: ["a", "b", "c"] } }, rows)).toEqual([]);
  });

  it("small_multiples.columns other than the pane count", () => {
    for (const columns of [1, 3]) {
      expect(errs({ ...SOT, small_multiples: { ...SOT.small_multiples, columns } }, SOT_ROWS)).toEqual([
        `small_multiples.columns is ${columns} but the figure draws 2 pane(s): horizontal panes are one row, so columns must equal the pane count — set it to 2 or remove it`,
      ]);
    }
  });

  it("mode: per-pane, pane_widths and coordinated_cursor: one error each, naming the field", () => {
    const cases: Array<[string, object, RegExp]> = [
      ["mode", { mode: "per-pane" }, /^small_multiples\.mode "per-pane" is not supported on horizontal panes/],
      ["pane_widths", { pane_widths: "equal" }, /^small_multiples\.pane_widths is not supported on horizontal panes/],
      ["coordinated_cursor", { coordinated_cursor: true }, /^small_multiples\.coordinated_cursor is not supported on horizontal panes/],
    ];
    for (const [field, extra, msg] of cases) {
      const e = validateSpec({ ...SOT, small_multiples: { ...SOT.small_multiples, ...extra } }).errors;
      expect(e, field).toHaveLength(1);
      expect(e[0], field).toMatch(msg);
    }
    expect(validateSpec({ ...SOT, small_multiples: { mode: "per-pane", pane_widths: [1, 1], coordinated_cursor: false } }).errors)
      .toHaveLength(3);
  });

  it("a pane missing a category", () => {
    const rows = SOT_ROWS.filter((r) => !(r.substitution === "postsub" && r.category === "Food"));
    const e = errs(SOT, rows);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatch(/^pane "postsub" has no row for category "Food" — horizontal panes share their categories/);
  });

  it("a pane missing a (section, category) pair, though it has the label in another section", () => {
    const rows = SECTIONED_ROWS.filter((r) => !(r.substitution === "postsub" && r.group === "Goods" && r.category === "Other"));
    const e = errs(SECTIONED, rows);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatch(/^pane "postsub" has no row for category "Other" in section "Goods"/);
  });

  it("a category in different sections in different panes is missing from each", () => {
    const rows = SECTIONED_ROWS.map((r) =>
      r.substitution === "postsub" && r.category === "Food" ? { ...r, group: "Services" } : r);
    const e = errs(SECTIONED, rows);
    expect(e).toEqual([
      expect.stringMatching(/^pane "presub" has no row for category "Food" in section "Services"/),
      expect.stringMatching(/^pane "postsub" has no row for category "Food" in section "Goods"/),
    ]);
  });

  it("facet != series, a pane missing a series", () => {
    const rows = GROUPED_ROWS.filter((r) => !(r.substitution === "postsub" && r.scenario === "proposed"));
    expect(errs(GROUPED, rows)).toEqual([
      `pane "postsub" has no "proposed" rows — when columns.series is not the facet, every horizontal pane must carry the same series, so each pane groups its bars alike`,
    ]);
  });

  it("series_order leaving that series out: nothing to compare", () => {
    const rows = GROUPED_ROWS.filter((r) => !(r.substitution === "postsub" && r.scenario === "proposed"));
    expect(errs({ ...GROUPED, series_order: ["baseline"] }, rows)).toEqual([]);
  });

  // A blank series cell is the series "" to the pane pipeline (prepareRows, scopeToSeries), so it is
  // compared like any other: a pane that has it draws one more bar per row than a pane that does not.
  describe("CONFIG-SPEC Horizontal panes: Shared series, a blank series cell is a series", () => {
    const spec = {
      chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", data: "d.csv",
      columns: { x: "c", facet: "f", series: "s", value: "v" },
    };
    it("in one pane only: an error for the other pane", () => {
      const rows = [
        { f: "A", c: "Total", s: "named", v: "1" },
        { f: "A", c: "Total", s: "", v: "2" },
        { f: "B", c: "Total", s: "named", v: "3" },
      ];
      expect(errs(spec, rows)).toEqual([
        `pane "B" has no "" rows — when columns.series is not the facet, every horizontal pane must carry the same series, so each pane groups its bars alike`,
      ]);
    });
    it("in both panes: valid", () => {
      const rows = ["A", "B"].flatMap((f) => [{ f, c: "Total", s: "named", v: "1" }, { f, c: "Total", s: "", v: "2" }]);
      expect(errs(spec, rows)).toEqual([]);
    });
    it("series_order not listing it: nothing to compare, as scopeToSeries drops it", () => {
      const rows = [
        { f: "A", c: "Total", s: "named", v: "1" },
        { f: "A", c: "Total", s: "", v: "2" },
        { f: "B", c: "Total", s: "named", v: "3" },
      ];
      expect(errs({ ...spec, series_order: ["named"] }, rows)).toEqual([]);
    });
  });

  it("a dumbbell with columns.facet keeps its own message", () => {
    for (const orientation of [undefined, "horizontal"]) {
      const spec = { ...withoutSmallMultiples(SOT), chartType: "dumbbell", orientation };
      expect(validateSpec(spec).errors).toEqual([HORIZONTAL_DUMBBELL_FACET_ERROR]);
    }
    expect(HORIZONTAL_DUMBBELL_FACET_ERROR).toMatch(/^columns\.facet is not supported on a horizontal dumbbell: set columns\.section instead/);
  });

  it("annotations.yAxis on horizontal panes: the Ruling 78 error", () => {
    expect(validateSpec({ ...SOT, annotations: { yAxis: [{ y: 1, facet: "presub" }] } }).errors).toEqual([
      `annotations.yAxis draws nothing on a horizontal "bar" chart: its value axis runs along x, so a value-axis reference line goes in annotations.xAxis (with x set to the value)`,
    ]);
  });

  it("the facet column must exist, with small_multiples omitted too", () => {
    const rows = SOT_ROWS.map(({ substitution: _s, ...r }) => ({ ...r, series: "a" }));
    expect(errs({ ...withoutSmallMultiples(SOT), columns: { x: "category", facet: "substitution", value: "value" } }, rows)[0])
      .toMatch(/^config\/data mismatch: columns\.facet is "substitution" but no such column exists/);
  });
});

describe("CONFIG-SPEC Annotations facet: horizontal panes are faceted without small_multiples", () => {
  const scoped = (facet: string) => ({ ...withoutSmallMultiples(SOT), annotations: { xAxis: [{ x: "1", label: "Total", facet }] } });

  it("a facet-scoped annotations.xAxis line naming a drawn pane validates, small_multiples omitted", () => {
    expect(errs(scoped("presub"), SOT_ROWS)).toEqual([]);
  });

  it("one naming a pane the figure does not draw is an error", () => {
    expect(errs(scoped("nope"), SOT_ROWS)).toEqual([
      `annotations.xAxis[0].facet names pane "nope" not found in facet column "substitution" (data values: ["postsub","presub"])`,
    ]);
  });
});

describe("CONFIG-SPEC Horizontal panes: the rules read the rows the panes draw", () => {
  it("a section section_order leaves out is not compared", () => {
    const rows = [...SECTIONED_ROWS, { substitution: "presub", group: "Hidden", category: "Only here", value: "1" }];
    expect(errs(SECTIONED, rows)).toEqual([expect.stringMatching(/^pane "postsub" has no row for category "Only here" in section "Hidden"/)]);
    expect(errs({ ...SECTIONED, section_order: ["Goods", "Services"] }, rows)).toEqual([]);
  });

  it("with the series as the facet, each pane carries only its own series: no series rule", () => {
    // SOT_ROWS: pane "presub" holds only series "presub", "postsub" only "postsub".
    expect(errs(SOT, SOT_ROWS)).toEqual([]);
  });
});

describe("CONFIG-SPEC Horizontal panes: a repeated pane_order entry is an error", () => {
  it("names each repeated value once", () => {
    expect(validateSpec({ ...SOT, small_multiples: { columns: 2, pane_order: ["presub", "presub"] } }).errors).toEqual([
      `small_multiples.pane_order lists "presub" more than once: horizontal panes draw one pane per facet value — remove the repeat`,
    ]);
    expect(validateSpec({ ...SOT, small_multiples: { pane_order: ["a", "b", "a", "b", "a"] } }).errors).toEqual([
      `small_multiples.pane_order lists "a" more than once: horizontal panes draw one pane per facet value — remove the repeat`,
      `small_multiples.pane_order lists "b" more than once: horizontal panes draw one pane per facet value — remove the repeat`,
    ]);
  });

  it("a vertical figure keeps accepting it", () => {
    const vertical = { ...SOT, orientation: "vertical", small_multiples: { columns: 2, pane_order: ["presub", "presub"] } };
    expect(validateChart(vertical, rowsOf(SOT_ROWS))).toEqual({ valid: true, errors: [] });
  });
});

describe("CONFIG-SPEC Horizontal panes: faceted with or without small_multiples", () => {
  it("a pane_order or pane_titles key the data lacks is an error", () => {
    const e = errs({ ...SOT, small_multiples: { pane_order: ["presub", "postsub", "zz"], pane_titles: { yy: "Y" } } }, SOT_ROWS);
    expect(e).toEqual([
      expect.stringMatching(/^small_multiples\.pane_order names panes \["zz"\] not found/),
      expect.stringMatching(/^small_multiples\.pane_titles names panes \["yy"\] not found/),
    ]);
  });

  it("yAxisPolicy.markers stays an error", () => {
    expect(validateSpec({ ...SOT, yAxisPolicy: { markers: [{ y: 1 }] } }).errors).toEqual([
      expect.stringMatching(/^yAxisPolicy\.markers draws nothing on a horizontal "bar" chart/),
    ]);
  });

  it("an annotations.xAxis entry takes facet", () => {
    expect(errs({ ...SOT, annotations: { xAxis: [{ x: "1", facet: "postsub" }] } }, SOT_ROWS)).toEqual([]);
  });
});

describe("withDefaultPanes", () => {
  it("fills an omitted small_multiples to mode: shared", () => {
    const spec = withoutSmallMultiples(SOT) as ChartSpec;
    const out = withDefaultPanes(spec);
    expect(out).not.toBe(spec);
    expect(out.small_multiples).toEqual({ mode: "shared" });
    expect(spec).not.toHaveProperty("small_multiples");
  });

  it("keeps the existing settings, filling only mode", () => {
    const spec = { ...SOT, small_multiples: { columns: 2, pane_order: ["presub", "postsub"] } } as unknown as ChartSpec;
    expect(withDefaultPanes(spec).small_multiples).toEqual({ mode: "shared", columns: 2, pane_order: ["presub", "postsub"] });
  });

  it("returns a spec whose mode is set as the same object (idempotent)", () => {
    const spec = SOT as unknown as ChartSpec;
    expect(withDefaultPanes(spec)).toBe(spec);
    const filled = withDefaultPanes(withoutSmallMultiples(SOT) as ChartSpec);
    expect(withDefaultPanes(filled)).toBe(filled);
  });

  it("returns a vertical spec, a horizontal chart without a facet and a dumbbell as the same object", () => {
    for (const spec of [
      { ...withoutSmallMultiples(SOT), orientation: "vertical" },
      { ...withoutSmallMultiples(SOT), orientation: undefined },
      { ...withoutSmallMultiples(SOT), columns: { x: "category", value: "value" } },
      { ...withoutSmallMultiples(SOT), chartType: "dumbbell" },
      { ...withoutSmallMultiples(SOT), chartType: "line" },
    ] as unknown as ChartSpec[]) {
      expect(withDefaultPanes(spec)).toBe(spec);
    }
  });

  it("normalizeSpec runs it (and, for now, still returns other specs as the same object)", () => {
    expect(normalizeSpec(withoutSmallMultiples(SOT) as ChartSpec).small_multiples).toEqual({ mode: "shared" });
    const vertical = { ...SOT, orientation: "vertical" } as unknown as ChartSpec;
    expect(normalizeSpec(vertical)).toBe(vertical);
  });
});

describe("horizontalPanes / isFigureSpec", () => {
  it("is a horizontal bar or stacked chart with columns.facet", () => {
    const base = withoutSmallMultiples(SOT) as ChartSpec;
    expect(horizontalPanes(base)).toBe(true);
    expect(horizontalPanes({ ...base, chartType: "stacked" })).toBe(true);
    expect(horizontalPanes({ ...base, chartType: "dumbbell" })).toBe(false);
    expect(horizontalPanes({ ...base, orientation: "vertical" })).toBe(false);
    expect(horizontalPanes({ ...base, columns: { x: "category" } })).toBe(false);
  });

  it("isFigureSpec: small_multiples set, or horizontal panes before normalisation", () => {
    const base = withoutSmallMultiples(SOT) as ChartSpec;
    expect(isFigureSpec(base)).toBe(true);
    expect(isFigureSpec({ ...base, orientation: "vertical" })).toBe(false);
    expect(isFigureSpec({ ...base, orientation: "vertical", small_multiples: {} })).toBe(true);
  });
});

describe("horizontalPaneCount", () => {
  const rows = rowsOf(["a", "b", "c"].map((substitution) => ({ category: "Total", substitution, value: "1" })));
  it("counts the facet values with no pane_order", () => {
    expect(horizontalPaneCount(withoutSmallMultiples(SOT) as ChartSpec, rows)).toBe(3);
  });
  it("counts only pane_order entries the data has", () => {
    expect(horizontalPaneCount({ ...SOT, small_multiples: { pane_order: ["a", "b", "zz"] } } as unknown as ChartSpec, rows)).toBe(2);
  });
  it("a blank facet cell is not a pane", () => {
    const blank = rowsOf([...rows, { category: "Total", substitution: "", value: "1" }] as unknown as Row[]);
    expect(horizontalPaneCount(withoutSmallMultiples(SOT) as ChartSpec, blank)).toBe(3);
  });
});

describe("SoT archive compatibility", () => {
  // Copied verbatim from budget-lab-interactives, tools/state-of-tariffs/data/previous-vintages/
  // 2026072409 (vintage.json's consumer-prices spec, and its data.csv).
  const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "sot-consumer-prices-2026072409");
  const spec = JSON.parse(readFileSync(join(dir, "spec.json"), "utf8")) as ChartSpec;
  const rows = parseCsv(readFileSync(join(dir, "data.csv"), "utf8"));

  it("the archived spec carries mode: shared, columns: 2", () => {
    expect(spec.small_multiples).toMatchObject({ mode: "shared", columns: 2 });
  });

  it("is valid", () => {
    expect(validateChart(spec, rows)).toEqual({ valid: true, errors: [] });
  });
});

describe("CONFIG-SPEC Small multiples: horizontal panes validation", () => {
  it("columns.facet on a horizontal bar or stacked chart validates with or without small_multiples", () => {
    for (const chartType of ["bar", "stacked"]) {
      expect(errs({ ...SOT, chartType }, SOT_ROWS)).toEqual([]);
      expect(errs({ ...withoutSmallMultiples(SOT), chartType }, SOT_ROWS)).toEqual([]);
    }
  });

  it("columns.section combines with columns.facet", () => {
    expect(errs(SECTIONED, SECTIONED_ROWS)).toEqual([]);
  });

  it("small_multiples.mode: shared and columns equal to the pane count are accepted; per-pane is an error", () => {
    expect(errs({ ...SOT, small_multiples: { mode: "shared", columns: 2 } }, SOT_ROWS)).toEqual([]);
    expect(validateSpec({ ...SOT, small_multiples: { mode: "per-pane" } }).valid).toBe(false);
  });

  it("pane_widths and coordinated_cursor are errors, whatever their value", () => {
    for (const extra of [{ pane_widths: "equal" }, { pane_widths: [1, 1] }, { coordinated_cursor: true }, { coordinated_cursor: false }]) {
      expect(validateSpec({ ...SOT, small_multiples: extra }).valid, JSON.stringify(extra)).toBe(false);
    }
  });

  it("vertical panes keep pane_widths, coordinated_cursor, per-pane and any columns", () => {
    const vertical = {
      ...SOT,
      orientation: "vertical",
      small_multiples: { mode: "per-pane", columns: 1, pane_widths: "equal", coordinated_cursor: false },
    };
    expect(errs(vertical, SOT_ROWS)).toEqual([]);
  });
});
