// @vitest-environment jsdom
//
// Table options: figure_marks (on by default), and the opt-in format.panes, per-pane footnotes and pane_column_width.
// Each test checks the option against the same spec without it, so a test fails if the option
// does nothing, and the spec without it must keep its existing shape.
//
// Text measurement: getContext is stubbed to null, so every measurer uses the
// `s.length * fontPx * 0.6` fallback (src/table/measure.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel, STANDARD_FIGURE_MARKS } from "../../src/table/model";
import { layoutTable, layoutOptionsFromSpec } from "../../src/table/layout";
import { renderTableHtml } from "../../src/table/render-html";
import { mountTable } from "../../src/table/mount";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { validateTableSpec } from "../../src/spec/table-validate";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const base: TableSpec = {
  title: "T", data: "d", value: "value",
  stub: ["grp", { label: "row" }],
  header: ["per"],
  format: { default: { type: "number", decimals: 0 } },
};
const R = (grp: string, row: string, value: string, extra: Record<string, string> = {}): TidyRow =>
  ({ grp, row, per: "2026", value, ...extra }) as unknown as TidyRow;

describe("figure_marks", () => {
  const rows = [R("G", "A", "n.a."), R("G", "B", "5")];
  const cellsOf = (m: ReturnType<typeof buildTableModel>) =>
    m.body.flatMap((b) => (b.kind === "row" ? [b.row.cells[0]!] : []));

  it("by default a standard mark in a column of numbers is kept verbatim and aligned as a figure", () => {
    const m = buildTableModel(base, rows);
    expect(cellsOf(m)[0]).toEqual({ value: null, text: "n.a." });
    // The column stays a numeric column (not a text column) and centres the mark.
    expect(m.leaves[0]!.isText).toBeFalsy();
    expect(buildTableModel({ ...base, figure_marks: true }, rows)).toEqual(m);
  });

  it("figure_marks: false makes every non-numeric cell a text cell", () => {
    const m = buildTableModel({ ...base, figure_marks: false }, rows);
    expect(cellsOf(m)[0]).toEqual({ value: null, text: "n.a.", isText: true });
  });

  it("an array adds marks to the standard set", () => {
    const m = buildTableModel({ ...base, figure_marks: ["\u2021"] }, [...rows, R("G", "C", "\u2021")]);
    expect(cellsOf(m)).toEqual([{ value: null, text: "n.a." }, { value: 5, text: "5" }, { value: null, text: "\u2021" }]);
    // Without the array the added text is a text cell.
    expect(cellsOf(buildTableModel(base, [...rows, R("G", "C", "\u2021")]))[2]!.isText).toBe(true);
  });

  it("a mark matches the trimmed text exactly, case included", () => {
    const m = buildTableModel(base, [R("G", "A", "  n.a. "), R("G", "B", "N.A."), R("G", "C", "5")]);
    expect(cellsOf(m).slice(0, 2)).toEqual([{ value: null, text: "n.a." }, { value: null, text: "N.A.", isText: true }]);
  });

  it("every standard mark aligns as a figure in a column of numbers", () => {
    expect(STANDARD_FIGURE_MARKS).toEqual(["*", "**", "-", "--", "\u2014", "\u2013", "~", "n.a.", "N/A", "NA", "n/a",
      "(D)", "(X)", "(Z)", "\u00a7", "\u2020", "\u00b6"]);
    for (const mark of STANDARD_FIGURE_MARKS) {
      const m = buildTableModel(base, [R("G", "A", mark), R("G", "B", "5")]);
      expect(cellsOf(m)[0], mark).toEqual({ value: null, text: mark });
    }
  });

  it("a negative number still parses as a number, not as the mark -", () => {
    const m = buildTableModel(base, [R("G", "A", "-5"), R("G", "B", "-")]);
    expect(cellsOf(m)).toEqual([{ value: -5, text: "-5" }, { value: null, text: "-" }]);
  });

  it("in a column whose other cells are all text a mark stays a text cell, as with marks off", () => {
    // The revenue-potential appendix shape: prose cells with glued marker glyphs, and a dash.
    const text = [R("G", "A", "\u25B2 Base grows"), R("G", "B", "\u2014"), R("G", "C", "estates \u2020")];
    const m = buildTableModel(base, text);
    expect(cellsOf(m)).toEqual([
      { value: null, text: "\u25B2\u00a0Base grows", isText: true },
      { value: null, text: "\u2014", isText: true },
      { value: null, text: "estates\u00a0\u2020", isText: true },
    ]);
    expect(m.leaves[0]!.isText).toBe(true);
    expect(m).toEqual(buildTableModel({ ...base, figure_marks: false }, text));
    // An added mark with a space gets its marker glyph glued there too.
    const added = buildTableModel({ ...base, figure_marks: ["see †"] }, [...text, R("G", "D", "see †")]);
    expect(cellsOf(added)[3]).toEqual({ value: null, text: "see †", isText: true });
  });

  it("a column of marks and blanks only holds no numbers, so its marks stay text cells", () => {
    const marks = [R("G", "A", "n.a."), R("G", "B", ""), R("G", "C", "--")];
    const m = buildTableModel(base, marks);
    expect(cellsOf(m)[0]).toEqual({ value: null, text: "n.a.", isText: true });
    expect(m.leaves[0]!.isText).toBe(true);
    expect(m).toEqual(buildTableModel({ ...base, figure_marks: false }, marks));
  });

  it("the rule is per column: a mark beside a text column still aligns as a figure", () => {
    const two: TableSpec = { ...base, header: ["col"] };
    const r = (row: string, col: string, value: string) => ({ grp: "G", row, col, value }) as unknown as TidyRow;
    const m = buildTableModel(two, [r("A", "num", "n.a."), r("B", "num", "5"), r("A", "txt", "n.a."), r("B", "txt", "words")]);
    const a = m.body[1]!;
    expect(a.kind === "row" && a.row.cells).toEqual([{ value: null, text: "n.a." }, { value: null, text: "n.a.", isText: true }]);
  });

  it("the live table and the PNG export both centre the mark as a figure", () => {
    // The budget-outlook shape: one n.a. among numbers, centre-aligned column.
    const spec: TableSpec = { ...base, column_align: "center" };
    const live = (s: TableSpec) => {
      const model = buildTableModel(s, rows);
      const layout = layoutTable(model, { measureText: (t: string) => t.length * 7, ...layoutOptionsFromSpec(s) });
      return renderTableHtml(model, layout, document, s).querySelector("tbody td")!.className;
    };
    expect(live(spec)).toBe("is-num is-align-center");
    expect(live({ ...spec, figure_marks: false })).toBe("is-text is-align-center");
    const exported = (s: TableSpec) =>
      Array.from(buildTableExportSvg(s, rows).querySelectorAll("text")).find((t) => t.textContent === "n.a.")!;
    expect(exported(base).getAttribute("text-anchor")).toBe("middle");
    expect(exported({ ...base, figure_marks: false }).getAttribute("text-anchor")).toBe("start");
  });

  it("on a multi-pane table a column's numbers are judged per pane, live and in the PNG", () => {
    // The same leaf column: Counts holds a number beside its mark, Shares only a mark and a blank.
    const paned: TableSpec = { ...base, stub: [{ label: "row" }], pane: "pane" };
    const rs = [
      { pane: "Counts", row: "A", per: "2026", value: "n.a." }, { pane: "Counts", row: "B", per: "2026", value: "5" },
      { pane: "Shares", row: "A", per: "2026", value: "n.a." }, { pane: "Shares", row: "B", per: "2026", value: "" },
    ] as unknown as TidyRow[];
    const c = document.createElement("div");
    mountTable(c, { spec: paned, rows: rs, width: 700 });
    const liveMarks = Array.from(c.querySelectorAll("table.tbl-table"), (t) =>
      Array.from(t.querySelectorAll("td")).find((td) => td.textContent === "n.a.")!.classList.contains("is-text"));
    expect(liveMarks).toEqual([false, true]);
    const anchors = Array.from(buildTableExportSvg(paned, rs).querySelectorAll("text"))
      .filter((t) => t.textContent === "n.a.")
      .map((t) => t.getAttribute("text-anchor"));
    expect(anchors).toEqual(["middle", "start"]);
  });
});

describe("format.panes and per-pane footnotes", () => {
  const paned: TableSpec = { ...base, stub: [{ label: "row" }], pane: "pane", footnote_column: "fn" };
  const rows = [
    { pane: "Counts", row: "A", per: "2026", value: "1234.5", fn: "1" },
    { pane: "Shares", row: "A", per: "2026", value: "12.345", fn: "1" },
  ] as unknown as TidyRow[];
  const countsOnly = rows.slice(0, 1);
  const sharesOnly = rows.slice(1);

  it("format.panes merges over format.default for that pane's cells only", () => {
    const spec: TableSpec = { ...paned, format: { default: { type: "number", decimals: 0 }, panes: { Shares: { decimals: 2 } } } };
    const cell = (rs: TidyRow[]) => (buildTableModel(spec, rs).body[0] as { row: { cells: Array<{ text: string }> } }).row.cells[0]!.text;
    expect(cell(countsOnly)).toBe("1235");
    expect(cell(sharesOnly)).toBe("12.35");
  });

  it("a per-pane footnotes map lists each pane's own notes", () => {
    const spec: TableSpec = { ...paned, footnotes: { Counts: { "1": "Count note." }, Shares: { "1": "Share note." } } };
    expect(buildTableModel(spec, countsOnly).footnotes).toEqual([{ marker: "1", text: "Count note." }]);
    expect(buildTableModel(spec, sharesOnly).footnotes).toEqual([{ marker: "1", text: "Share note." }]);
    // Rows of several panes: the per-pane maps are dropped, never printed as objects.
    expect(buildTableModel(spec, rows).footnotes).toEqual([]);
  });

  it("a flat footnotes map is unchanged", () => {
    const spec: TableSpec = { ...paned, footnotes: { "1": "One note." } };
    expect(buildTableModel(spec, countsOnly).footnotes).toEqual([{ marker: "1", text: "One note." }]);
  });

  it("the PNG lists each pane's notes under that pane, with no figure-level union", () => {
    const spec: TableSpec = { ...paned, footnotes: { Counts: { "1": "Count note." }, Shares: { "2": "Share note." } } };
    const root = buildTableExportSvg(spec, rows);
    const lists = Array.from(root.querySelectorAll("g.tbl-pane-footnotes"), (g) => Array.from(g.querySelectorAll("text"), (t) => t.textContent));
    expect(lists).toEqual([["1 Count note."], ["2 Share note."]]);
    expect(root.querySelector("g.tbl-figure-footnotes")).toBeNull();
  });

  it("validation accepts both shapes and checks the text inside a per-pane map", () => {
    expect(validateTableSpec({ ...paned, footnotes: { Counts: { "1": "ok" } }, format: { panes: { Counts: { decimals: 1 } } } }).valid).toBe(true);
    expect(validateTableSpec({ ...paned, footnotes: { Counts: { "1": 5 } } } as unknown).valid).toBe(false);
  });
});

describe("validation of the table options", () => {
  it("accepts each option and rejects a wrong type", () => {
    const ok: TableSpec = { ...base, figure_marks: ["n.a."], pane_column_width: true };
    expect(validateTableSpec(ok).valid).toBe(true);
    for (const fm of [true, false]) expect(validateTableSpec({ ...base, figure_marks: fm }).valid).toBe(true);
    for (const bad of [{ figure_marks: "n.a." }, { figure_marks: [1] }, { pane_column_width: "yes" }]) {
      expect(validateTableSpec({ ...base, ...bad }).valid).toBe(false);
    }
  });

  it("removed row-structure options are rejected by the schema", () => {
    for (const opt of [{ banner_rows: { G: "T" } }, { memo_rows: ["M"] }, { heading_rows: ["H"] },
      { skip_blank_groups: true }, { stub_em_indent: true }]) {
      expect(validateTableSpec({ ...base, ...opt } as unknown).valid, JSON.stringify(opt)).toBe(false);
    }
  });
});

describe("pane_column_width", () => {
  const spec: TableSpec = { ...base, stub: [{ label: "row" }], column_width: 90 };
  const rows = [R("", "A", "1")];
  const layoutOf = (s: TableSpec) => {
    const model = buildTableModel(s, rows);
    return { model, layout: layoutTable(model, { measureText: (t: string) => t.length * 7, ...layoutOptionsFromSpec(s) }) };
  };
  const colWidths = (s: TableSpec): string[] => {
    const { model, layout } = layoutOf(s);
    const table = renderTableHtml(model, layout, document, s, { flexDataCols: true });
    return Array.from(table.querySelectorAll("col")).slice(1).map((c) => (c as HTMLElement).style.width);
  };

  it("off (default): a multi-pane table's data columns flex", () => {
    expect(colWidths(spec)).toEqual([""]);
  });

  it("on: every data column gets a width, its column_width or else its natural width", () => {
    expect(colWidths({ ...spec, pane_column_width: true })).toEqual(["90px"]);
    // A column a column_width map does not name, or a table with no column_width, still gets one:
    // a width-less <col> beside px ones collapses to 0 under table-layout:fixed.
    for (const s of [{ ...spec, column_width: { other: 90 } }, { ...base, stub: [{ label: "row" }] }] as TableSpec[]) {
      const natural = layoutOf(s).layout.colW[0]!;
      expect(natural).toBeGreaterThan(0);
      expect(colWidths({ ...s, pane_column_width: true })).toEqual([`${natural}px`]);
    }
  });
});
