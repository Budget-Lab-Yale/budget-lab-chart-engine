// @vitest-environment jsdom
//
// The root `print` block (CONFIG-SPEC "Print"): the print port's own options. The engine checks the
// block and otherwise ignores it. Its cross-field rules are print's, in print's words, so both sides
// accept the same blocks: a changed message here has to change in the print port too.
import { describe, it, expect } from "vitest";
import { validateChart, validateSpec } from "../src/spec/validate";
import { validateTableSpec, validateTableData } from "../src/spec/table-validate";
import { printWarnings } from "../src/spec/print-block";
import { buildStandaloneHtml } from "../src/embed/bundle-standalone";
import { buildExportSvg } from "../src/embed/export-png";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import { mountChart } from "../src/engine/render-live";
import { mountTable } from "../src/table/mount";
import type { ChartSpec } from "../src/spec/types";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

type Obj = Record<string, unknown>;
const rowsOf = (r: Array<Record<string, string>>): TidyRow[] => r as unknown as TidyRow[];

const LINE: Obj = { chartType: "line", title: "T", xAxisType: "numeric", data: "d.csv" };
const REGIONS = ["north", "south", "R&D $5 #1_a%", "west"];
const REGION = {
  column: "region",
  options: [{ id: "north", label: "North" }, { id: "south", label: "South" }, { id: "R&D $5 #1_a%" }, { id: "west", label: "West" }],
};
const SEL: Obj = { ...LINE, title: "Employment by region: {region}", title_selectors: { region: REGION } };
const { column: _column, ...NO_COLUMN } = REGION;
const SEL_NO_COLUMN: Obj = { ...SEL, title_selectors: { region: NO_COLUMN } };
const TWO: Obj = {
  ...LINE,
  title: "{measure} - employment by region: {region}",
  title_selectors: {
    measure: { column: "m", options: [{ id: "level", label: "Level" }, { id: "change", label: "Change" }] },
    region: { column: "region", options: [{ id: "north" }, { id: "south" }, { id: "west" }] },
  },
};
const MAP: Obj = {
  chartType: "statemap", title: "Rates in {year}", data: "d.csv",
  title_selectors: { year: { column: "year", options: [{ id: "2020" }, { id: "2024" }] } },
};
const CAT: Obj = { title: "T", xAxisType: "categorical", data: "d.csv" };
const TYPES: Record<string, Obj> = {
  line: LINE,
  area: { ...LINE, chartType: "area" },
  scatter: { ...LINE, chartType: "scatter" },
  dotplot: { ...CAT, chartType: "dotplot" },
  bar: { ...CAT, chartType: "bar" },
  "bar, horizontal": { ...CAT, chartType: "bar", orientation: "horizontal" },
  stacked: { ...CAT, chartType: "stacked" },
  "stacked, horizontal": { ...CAT, chartType: "stacked", orientation: "horizontal" },
  waterfall: { ...CAT, chartType: "waterfall" },
  histogram: { ...LINE, chartType: "histogram" },
  dumbbell: { ...CAT, chartType: "dumbbell" },
  "dumbbell, vertical": { ...CAT, chartType: "dumbbell", orientation: "vertical" },
  timeline: { chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv", columns: { x: "date", label: "event" } },
  treemap: { ...CAT, chartType: "treemap" },
  statemap: { chartType: "statemap", title: "T", data: "d.csv" },
};
const errs = (base: Obj, print: unknown): string[] => validateSpec({ ...base, print }).errors;

const NO_SEL_TITLE = "print.title: the chart has no title_selectors (print.title titles a figure of their options)";
const NO_SEL = "print.selectors: the chart has no title_selectors (print.selectors picks which of their options print)";
const REGION_OPTIONS = `the options of "region": "north", "south", "R&D $5 #1_a%", "west"`;

describe("print on a chart: every chart type takes the block", () => {
  for (const [name, base] of Object.entries(TYPES)) {
    it(`${name}: valid without a block, with an empty one, and with the default values`, () => {
      expect(validateSpec(base).errors).toEqual([]);
      expect(errs(base, {})).toEqual([]);
      expect(errs(base, { size: "width", value_labels: "none" })).toEqual([]);
    });
  }
});

describe("print on a chart: the shape is strict", () => {
  it.each([
    [null, "/print: must be object"],
    [true, "/print: must be object"],
    [["size"], "/print: must be object"],
    [{ colour: "grey" }, '/print: unknown property "colour" (check for a typo)'],
    [{ width: "natural" }, '/print: unknown property "width" (check for a typo)'],
    [{ size: "huge" }, "/print/size: must be equal to one of the allowed values (allowed: width, page)"],
    [{ value_labels: "start" }, "/print/value_labels: must be equal to one of the allowed values (allowed: end, none)"],
    [{ selectors: ["north"] }, "/print/selectors: must be object"],
    [{ selectors: { region: "north" } }, "/print/selectors/region: must be array"],
    [{ selectors: { region: [] } }, "/print/selectors/region: must NOT have fewer than 1 items"],
    [{ selectors: { region: ["north", "north"] } }, '/print/selectors/region: "north" appears more than once'],
    [{ selectors: { region: [true] } }, "/print/selectors/region/0: must be string"],
    [{ title: 5 }, "/print/title: must be string"],
    [{ title: "" }, "/print/title: must NOT have fewer than 1 characters"],
  ])("%j is refused", (print, message) => {
    expect(errs(SEL, print)).toEqual([message]);
  });

  it.each(["size", "value_labels", "selectors", "title"])("print.%s takes no null", (key) => {
    expect(validateSpec({ ...SEL, print: { [key]: null } }).valid).toBe(false);
  });

  it("an option id written as a number says to quote it", () => {
    expect(errs(SEL, { selectors: { region: [2024] } })).toEqual([
      `print.selectors.region lists 2024, a number: option ids are text, so write it in quotes ("2024") (${REGION_OPTIONS})`,
    ]);
    // A selector the chart lacks has no options to list.
    expect(errs(LINE, { selectors: { "a/b": [2024] } })).toEqual([
      `print.selectors.a/b lists 2024, a number: option ids are text, so write it in quotes ("2024")`,
    ]);
  });
});

describe("print on a chart: title and selectors", () => {
  it.each<[string, Obj, unknown, string[]]>([
    ["a title without title_selectors", LINE, { title: "Named" }, [NO_SEL_TITLE]],
    ["selectors without title_selectors", LINE, { selectors: { region: ["a"] } }, [NO_SEL]],
    ["empty selectors without title_selectors", LINE, { selectors: {} }, [NO_SEL]],
    ["both without title_selectors", LINE, { title: "Named", selectors: {} }, [NO_SEL_TITLE, NO_SEL]],
    ["a timeline, which takes no title_selectors", TYPES.timeline!, { selectors: { a: ["b"] } }, [NO_SEL]],
    ["an empty title_selectors counts as having them", { ...LINE, title_selectors: {} }, { title: "Named", selectors: {} }, []],
    ["an unknown selector", SEL, { selectors: { regionx: ["north"] } }, [`print.selectors: unknown title selector "regionx" (the chart's title selectors: "region")`]],
    ["an inherited property name is not a selector", SEL, { selectors: { constructor: ["north"] } }, [`print.selectors: unknown title selector "constructor" (the chart's title selectors: "region")`]],
    ["an unknown option", SEL, { selectors: { region: ["north", "east"] } }, [`print.selectors.region: unknown option id "east" (${REGION_OPTIONS})`]],
    ["an option's label is not its id", SEL, { selectors: { region: ["North"] } }, [`print.selectors.region: unknown option id "North" (${REGION_OPTIONS})`]],
    ["empty selectors", SEL, { selectors: {} }, []],
    ["two options", SEL, { selectors: { region: ["west", "north"] } }, []],
    ["all of them", SEL, { selectors: { region: REGIONS } }, []],
    ["a title", SEL, { title: "Four regions" }, []],
    ["a title of one space", SEL, { title: " " }, []],
    ["a token that names no selector", SEL, { title: "Jobs {other}" }, []],
  ])("%s", (_name, base, print, expected) => {
    expect(errs(base, print)).toEqual(expected);
  });

  const token = (title: string, key: string) =>
    `print.title "${title}": the token {${key}} names the selector whose options print as panes, so a title for all of them cannot carry it; leave it out`;
  it.each<[string, Obj, unknown, string[]]>([
    ["the token of the selector that prints as panes", SEL, { title: "Jobs in {region}" }, [token("Jobs in {region}", "region")]],
    ["the same with two options listed", SEL, { title: "Jobs in {region}", selectors: { region: ["west", "north"] } }, [token("Jobs in {region}", "region")]],
    ["pinned to one option", SEL, { title: "Jobs in {region}", selectors: { region: ["west"] } }, []],
    ["no column: pinned to its default", SEL_NO_COLUMN, { title: "Jobs in {region}" }, []],
    ["no column, two options listed", SEL_NO_COLUMN, { title: "Jobs in {region}", selectors: { region: ["north", "south"] } }, [token("Jobs in {region}", "region")]],
    ["the pinned one's token, the other varies", TWO, { selectors: { measure: ["change"] }, title: "{measure}, three regions" }, []],
    ["the varying one's token beside the pinned one's", TWO, { selectors: { measure: ["change"] }, title: "{measure} by {region}" }, [token("{measure} by {region}", "region")]],
    ["two vary: print's rule to report", TWO, { title: "{measure} by {region}" }, []],
    ["a state map prints one option", MAP, { selectors: { year: ["2020"] }, title: "Rates {year}" }, []],
  ])("a print.title with %s", (_name, base, print, expected) => {
    expect(errs(base, print)).toEqual(expected);
  });

  it("a state map lists one option of a selector", () => {
    expect(errs(MAP, { selectors: { year: ["2020"] } })).toEqual([]);
    expect(errs(MAP, { selectors: { year: ["2020", "2024"] } })).toEqual([
      `print.selectors.year lists 2 options, and a state map prints one: name it with print.selectors (print: { selectors: { year: [<id>] } }); the options of "year": "2020", "2024"`,
    ]);
    // The unpinned selector is print's to refuse: that rule fires without a block too.
    expect(errs(MAP, { title: "Rates" })).toEqual([]);
  });
});

describe("print on a chart: size and value_labels by chart type", () => {
  const off = (what: string, noun: string, tail = ""): string =>
    `print.value_labels: end on ${what} is not available in documents. It labels line ends, and ${noun} has none; remove print.value_labels${tail}`;
  const BARS = "print.value_labels: end on a bar or stacked chart (the engine draws no per-bar value labels) is not supported in documents yet";
  const END: Record<string, string[]> = {
    line: [],
    area: [off("an area chart", "an area chart")],
    scatter: [off("a scatter", "a scatter")],
    dotplot: [off("a dot plot", "a dot plot")],
    bar: [BARS],
    "bar, horizontal": [BARS],
    stacked: [BARS],
    "stacked, horizontal": [BARS],
    waterfall: [off("a waterfall", "a waterfall", " (valueLabels.show labels its levels)")],
    histogram: [off("a histogram", "a histogram")],
    dumbbell: [off("a dumbbell", "a dumbbell", " (gap_annotation labels the gaps)")],
    "dumbbell, vertical": [off("a dumbbell", "a dumbbell", " (gap_annotation labels the gaps)")],
    timeline: [off("a timeline", "a timeline")],
    treemap: [off("a treemap", "a treemap")],
    statemap: [off("a state map", "a map", " (map.labels names states)")],
  };
  const ROWS_BAR = "print.size: page on a horizontal bar or stacked chart (its rows decide its height) is not supported in documents yet";
  const PAGE: Record<string, string[]> = {
    line: [], area: [], scatter: [], dotplot: [], bar: [], stacked: [], waterfall: [], histogram: [], "dumbbell, vertical": [],
    "bar, horizontal": [ROWS_BAR],
    "stacked, horizontal": [ROWS_BAR],
    dumbbell: ["print.size: page on a horizontal dumbbell (its rows decide its height) is not supported in documents yet"],
    timeline: ["print.size: page on a timeline is not available in documents. A timeline's height is its content's (its label rows, or its vertical column), so it has no page size; remove print.size"],
    treemap: ["print.size: page on a treemap is not available in documents. A treemap's height follows its width, so it has no page size; remove print.size"],
    statemap: ["print.size: page on a state map is not available in documents. A map's height follows its width, so it has no page size; remove print.size"],
  };
  for (const [name, base] of Object.entries(TYPES)) {
    it(`${name}`, () => {
      expect(errs(base, { value_labels: "end" })).toEqual(END[name]);
      expect(errs(base, { size: "page" })).toEqual(PAGE[name]);
      expect(errs(base, { value_labels: "end", size: "page" })).toEqual([...PAGE[name]!, ...END[name]!]);
    });
  }

  it("the engine's own rules report before the block's", () => {
    const r = errs({ ...LINE, chartType: "scatter", xAxisType: "temporal" }, { value_labels: "end" });
    expect(r).toEqual(['chartType "scatter" requires xAxisType "numeric" (got "temporal")', END.scatter![0]]);
  });
});

describe("printWarnings", () => {
  const IGNORED = "print.title is ignored: one option of title_selectors prints, a single chart whose title has its token filled in";
  const SEVERAL = { measure: ["change", "level"], region: ["west", "north"] };
  const TWO_WARNING =
    "print.selectors names several options of 2 title selectors, and print draws no panels in two directions: it shows one chart " +
    'of the first option named for each, measure "change" (Change), region "west", and leaves out the other options named for ' +
    'title_selectors.measure: "level" (Level); the other options named for title_selectors.region: "north". To print panels, name ' +
    "several options of one selector and one of each other (print: { selectors: { measure: [<id>, ...], region: [<id>] } }).";
  it.each<[string, Obj, unknown, string[]]>([
    ["no block", SEL, undefined, []],
    ["a title over several options", SEL, { title: "Four regions" }, []],
    ["one option", SEL, { title: "Named", selectors: { region: ["west"] } }, [IGNORED]],
    ["one option, no title", SEL, { selectors: { region: ["west"] } }, []],
    ["no column", SEL_NO_COLUMN, { title: "Named" }, [IGNORED]],
    ["empty title_selectors", { ...LINE, title_selectors: {} }, { title: "Named" }, [IGNORED]],
    ["a state map with its option named", MAP, { title: "Rates", selectors: { year: ["2020"] } }, [IGNORED]],
    ["two selectors left out", TWO, { title: "Named" }, [IGNORED]],
    ["one of two named", TWO, { title: "Named", selectors: { measure: ["level"] } }, []],
    ["several options of one of two", TWO, { title: "Named", selectors: { region: ["north", "west"] } }, []],
    ["one left out, with controls", { ...SEL, controls: [{}] }, { title: "Named" }, [IGNORED]],
    ["several of two selectors", TWO, { selectors: SEVERAL }, [TWO_WARNING]],
    ["several of two selectors, with a title", TWO, { title: "Named", selectors: SEVERAL }, [TWO_WARNING, IGNORED]],
    ["several of two selectors, a categorical x", { ...TWO, xAxisType: "categorical" }, { selectors: SEVERAL }, [
      TWO_WARNING.replace(/To print panels.*/, "Name one option of each (print: { selectors: { measure: [<id>], region: [<id>] } })."),
    ]],
    ["several of two selectors, a third left out", { ...TWO, title_selectors: { ...(TWO.title_selectors as Obj), age: { options: [{ id: "all" }, { id: "young" }] } } }, { selectors: SEVERAL }, [
      TWO_WARNING.replace('"north".', '"north"; the other options of title_selectors.age: "young".'),
    ]],
  ])("%s", (_name, base, print, expected) => {
    expect(printWarnings({ ...base, ...(print === undefined ? {} : { print }) } as unknown as ChartSpec)).toEqual(expected);
  });
});

const TABLE: Obj = { title: "T", data: "d.csv", stub: ["row"], header: ["col"], value: "v" };
const TABLE_ROWS = rowsOf([{ row: "x", col: "y", v: "1.0" }, { row: "x", col: "z", v: "2.0" }]);
const tableErrs = (print: unknown): string[] => validateTableSpec({ ...TABLE, print }).errors;

describe("print on a table", () => {
  it.each([
    {}, { width: "natural" }, { width: "full" }, { stub_width: 0.3 }, { stub_width: 1 }, { stub_width: "150pt" },
    { stub_width: "60.5 pt" }, { stub_width: " 150pt " }, { stub_width: ".5pt" }, { column_widths: {} },
    { column_widths: { y: "60pt", z: 0.2 } }, { width: "natural", stub_width: 0.3, column_widths: { y: "60pt" } },
  ])("%j is accepted", (print) => {
    expect(tableErrs(print)).toEqual([]);
    expect(validateTableData({ ...TABLE, print } as unknown as TableSpec, TABLE_ROWS).errors).toEqual([]);
  });

  const WIDTH = "must be a width in points (120pt) or a fraction of the text width (0.3)";
  const NULL = "is empty (null); no table field takes null: give it a value or remove it";
  const unknownKey = (k: string): string => `print: unknown key '${k}' (print takes width, stub_width and column_widths)`;
  const MAPPING = "print must be a mapping, e.g. { width: natural, stub_width: 0.3 }";
  const WIDTHS_MAPPING = "print.column_widths must be a mapping of column keys to widths, e.g. { c1: 60pt }";
  it.each<[unknown, string]>([
    [null, `print ${NULL}`],
    ["natural", MAPPING],
    [["natural"], MAPPING],
    [{ width: "wide" }, "print.width must be natural or full"],
    [{ width: 0.5 }, "print.width must be natural or full"],
    [{ width: null }, `print.width ${NULL}`],
    [{ stub_width: null }, `print.stub_width ${NULL}`],
    [{ title_width: "table" }, unknownKey("title_width")],
    [{ size: "page" }, unknownKey("size")],
    [{ column_widths: 0.2 }, WIDTHS_MAPPING],
    [{ column_widths: ["60pt"] }, WIDTHS_MAPPING],
    [{ column_widths: null }, `print.column_widths ${NULL}`],
    [{ column_widths: { y: null } }, `print.column_widths.y ${NULL}`],
    ...[".5e1pt", "60.pt", "0pt", "120", "3cm", "150PT", "+150pt", "1e2pt", 0, -0.2, true].map(
      (w): [unknown, string] => [{ stub_width: w }, `print.stub_width ${WIDTH}`]),
    [{ stub_width: 120 }, `print.stub_width ${WIDTH}; for points write 120pt`],
    [{ column_widths: { y: "wide" } }, `print.column_widths.y ${WIDTH}`],
    [{ column_widths: { "a/b": 90 } }, `print.column_widths.a/b ${WIDTH}; for points write 90pt`],
  ])("%j is refused", (print, message) => {
    expect(tableErrs(print)).toEqual([message]);
  });

  it("every fault in the block is reported once", () => {
    expect(tableErrs({ size: "page", width: "wide", stub_width: null, column_widths: { y: 90, z: "60pt", w: [null] } })).toEqual([
      `print.stub_width ${NULL}`,
      `print.column_widths.w entry 1 ${NULL}`,
      unknownKey("size"),
      "print.width must be natural or full",
      `print.column_widths.y ${WIDTH}; for points write 90pt`,
      `print.column_widths.w ${WIDTH}`,
    ]);
  });

  it("the block's faults stand where print meets them among the spec's other errors", () => {
    const { value: _value, ...noValue } = TABLE;
    // Unknown fields, nulls in the file's order, the web's layout fields, the block, then the rest.
    expect(validateTableSpec({
      ...noValue, title: 5, source: null, print: { width: "wide", stub_width: null }, subtitle: null, sort: "yes", colour: "grey",
    }).errors).toEqual([
      '(root): unknown property "colour"',
      "/source: must be string",
      `print.stub_width ${NULL}`,
      "/subtitle: must be string",
      "/sort: must be boolean",
      "print.width must be natural or full",
      "(root): must have required property 'value'",
      "/title: must be string",
    ]);
    expect(validateTableSpec({ ...TABLE, footnotes: { x: { a: "b" } }, print: { width: "wide" } }).errors).toEqual([
      expect.stringMatching(/^footnotes\.x: per-pane/), "print.width must be natural or full",
    ]);
  });

  it("with no fault in the block, the other errors keep the schema's order", () => {
    const { value: _value, ...noValue } = TABLE;
    expect(validateTableSpec({ ...noValue, title: 5, sort: "yes", source: null, colour: "grey", print: { width: "full" } }).errors).toEqual([
      "(root): must have required property 'value'",
      '(root): unknown property "colour"',
      "/title: must be string",
      "/sort: must be boolean",
      "/source: must be string",
    ]);
  });

  it("a block that contains itself (a YAML alias) is refused, not followed for ever", () => {
    const block: Obj = { width: null };
    block.bad = block;
    block.list = [block];
    expect(tableErrs(block)).toEqual([`print.width ${NULL}`, unknownKey("bad"), unknownKey("list")]);
    const widths: Obj = {};
    widths.y = widths;
    expect(tableErrs({ column_widths: widths })).toEqual([`print.column_widths.y ${WIDTH}`]);
  });

  it("a column width names a column of the table, in table order", () => {
    const data = (spec: Obj, rows = TABLE_ROWS): string[] => validateTableData({ ...TABLE, ...spec } as unknown as TableSpec, rows).errors;
    expect(data({ print: { column_widths: { q: "60pt" } } })).toEqual([
      "print.column_widths: there is no column 'q' (the columns are y, z)",
    ]);
    expect(data({ column_order: ["z", "y"], print: { column_widths: { q: "60pt" } } })).toEqual([
      "print.column_widths: there is no column 'q' (the columns are z, y)",
    ]);
    // A value under two banners is one key; the banner is not a column.
    const banner = rowsOf(["A", "B"].flatMap((b) => ["y", "z"].map((col) => ({ row: "x", b, col, v: "1" }))));
    expect(data({ header: ["b", "col"], print: { column_widths: { y: 0.1 } } }, banner)).toEqual([]);
    expect(data({ header: ["b", "col"], print: { column_widths: { A: 0.1 } } }, banner)).toEqual([
      "print.column_widths: there is no column 'A' (the columns are y, z)",
    ]);
  });
});

describe("print changes nothing on the web", () => {
  const page = (spec: Obj, rows: TidyRow[], mountFn: "mountChart" | "mountTable" = "mountChart"): string =>
    buildStandaloneHtml({ spec, rows, css: "", liveBundleJs: "/* bundle */", mountFn });
  const live = (mount: (el: HTMLElement) => unknown): string => {
    const el = document.createElement("div");
    document.body.replaceChildren(el);
    mount(el);
    expect(el.querySelector(".figure-error")).toBeNull();
    return el.innerHTML.replace(/uid-?\d+|plot-[0-9a-f]+/g, "id");
  };

  it("a chart: the page is byte-identical, and so are the live card and the PNG export", () => {
    const rows = rowsOf(REGIONS.flatMap((region, i) => ["1", "2", "3"].map((time) => ({ time, region, value: String(i + Number(time)) }))));
    const withPrint = { ...SEL, print: { size: "page", value_labels: "end", title: "Regions", selectors: { region: ["west", "north"] } } };
    expect(validateChart(withPrint, rows).errors).toEqual([]);
    expect(page(withPrint, rows)).toBe(page(SEL, rows));
    const mounted = (s: Obj): string => live((el) => mountChart(el, { spec: s as unknown as ChartSpec, rows }));
    expect(mounted(withPrint)).toBe(mounted(SEL));
    const png = (s: Obj): string => buildExportSvg(s as unknown as ChartSpec, rows).outerHTML;
    expect(png(withPrint)).toBe(png(SEL));
  });

  it("a table: the page is byte-identical, and so are the live table and the PNG export", () => {
    const withPrint = { ...TABLE, print: { width: "natural", stub_width: "150pt", column_widths: { y: 0.4 } } };
    expect(page(withPrint, TABLE_ROWS, "mountTable")).toBe(page(TABLE, TABLE_ROWS, "mountTable"));
    const mounted = (s: Obj): string => live((el) => mountTable(el, { spec: s as unknown as TableSpec, rows: TABLE_ROWS }));
    expect(mounted(withPrint)).toBe(mounted(TABLE));
    const png = (s: Obj): string => buildTableExportSvg(s as unknown as TableSpec, TABLE_ROWS).outerHTML;
    expect(png(withPrint)).toBe(png(TABLE));
  });
});
