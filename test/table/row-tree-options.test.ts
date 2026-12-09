// @vitest-environment jsdom
//
// Opt-in table options: skip_blank_groups, banner_rows, memo_rows, heading_rows, figure_marks,
// stub_em_indent, format.panes, per-pane footnotes and pane_column_width. Each test checks the
// option against the same spec without it, so a test fails if the option does nothing, and the
// spec without it must keep its existing shape.
//
// Text measurement: getContext is stubbed to null, so every measurer uses the
// `s.length * fontPx * 0.6` fallback (src/table/measure.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel, type TableModel } from "../../src/table/model";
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

/** Body as [kind, label, level] triples. */
const shape = (m: TableModel): Array<[string, string, number]> =>
  m.body.map((b) => (b.kind === "group" ? ["group", b.group.label, b.group.level] : ["row", b.row.label, b.row.level]));

describe("skip_blank_groups", () => {
  const rows = [R("", "Total", "10"), R("Parts", "A", "4"), R("Parts", "B", "6")];

  it("off (default): a blank group value draws a blank heading over its rows", () => {
    expect(shape(buildTableModel(base, rows))).toEqual([
      ["group", "", 0], ["row", "Total", 1], ["group", "Parts", 0], ["row", "A", 1], ["row", "B", 1],
    ]);
  });

  it("on: a blank group value is no group, and its rows sit at the top level", () => {
    expect(shape(buildTableModel({ ...base, skip_blank_groups: true }, rows))).toEqual([
      ["row", "Total", 0], ["group", "Parts", 0], ["row", "A", 1], ["row", "B", 1],
    ]);
  });
});

describe("banner_rows and memo_rows", () => {
  const rows = [R("Income", "Income", "10"), R("Income", "Wages", "7"), R("Income", "Other", "3"), R("Income", "Memo", "2")];

  it("without banner_rows the total is one more row under the heading", () => {
    expect(shape(buildTableModel(base, rows))).toEqual([
      ["group", "Income", 0], ["row", "Income", 1], ["row", "Wages", 1], ["row", "Other", 1], ["row", "Memo", 1],
    ]);
  });

  it("banner_rows draws the named row in the heading's place, the rest one level under it", () => {
    const m = buildTableModel({ ...base, banner_rows: { Income: "Income" } }, rows);
    expect(shape(m)).toEqual([["row", "Income", 0], ["row", "Wages", 1], ["row", "Other", 1], ["row", "Memo", 1]]);
    const total = m.body[0]!;
    expect(total.kind === "row" && total.row.cells[0]!.text).toBe("10");
  });

  it("memo_rows keeps a memo line at the banner row's level", () => {
    const m = buildTableModel({ ...base, banner_rows: { Income: "Income" }, memo_rows: ["Memo"] }, rows);
    expect(shape(m)).toEqual([["row", "Income", 0], ["row", "Wages", 1], ["row", "Other", 1], ["row", "Memo", 0]]);
  });

  it("memo_rows alone changes nothing: the group is not folded", () => {
    expect(shape(buildTableModel({ ...base, memo_rows: ["Memo"] }, rows))).toEqual(shape(buildTableModel(base, rows)));
  });

  it("a group with a group_note keeps its heading", () => {
    const m = buildTableModel({ ...base, banner_rows: { Income: "Income" }, group_notes: { Income: "n" } }, rows);
    expect(shape(m)[0]).toEqual(["group", "Income", 0]);
  });

  it("the live table and the PNG draw the banner row as a row", () => {
    const spec: TableSpec = { ...base, banner_rows: { Income: "Income" } };
    const container = document.createElement("div");
    mountTable(container, { spec, rows });
    expect(container.querySelectorAll("tr.tbl-table-group")).toHaveLength(0);
    expect(container.querySelector("tbody th")!.textContent).toBe("Income");
    const svg = buildTableExportSvg(spec, rows);
    expect(svg.querySelectorAll("g.tbl-table-row")).toHaveLength(4);
  });
});

describe("heading_rows", () => {
  const rows = [R("Parts", "A", "4"), R("Parts", "B", "6")];

  it("draws the heading as a bold stub row with empty cells, its rows one level under it", () => {
    const m = buildTableModel({ ...base, heading_rows: ["Parts"] }, rows);
    expect(shape(m)).toEqual([["row", "Parts", 0], ["row", "A", 1], ["row", "B", 1]]);
    const head = m.body[0]!;
    expect(head.kind === "row" && head.row.emphasis).toBe(true);
    expect(head.kind === "row" && head.row.cells.map((c) => c.text)).toEqual([""]);
  });

  it("banner_rows wins where both name a group", () => {
    const withTotal = [R("Parts", "Parts", "10"), ...rows];
    const m = buildTableModel({ ...base, heading_rows: ["Parts"], banner_rows: { Parts: "Parts" } }, withTotal);
    const head = m.body[0]!;
    expect(head.kind === "row" && head.row.cells[0]!.text).toBe("10");
  });
});

describe("figure_marks", () => {
  const rows = [R("G", "A", "n.a."), R("G", "B", "5")];

  it("without it a non-numeric cell is a left-aligned text cell", () => {
    const m = buildTableModel(base, rows);
    const a = m.body[1]!;
    expect(a.kind === "row" && a.row.cells[0]!.isText).toBe(true);
  });

  it("a listed text is kept verbatim and aligned as a figure", () => {
    const m = buildTableModel({ ...base, figure_marks: ["n.a."] }, rows);
    const a = m.body[1]!;
    expect(a.kind === "row" && a.row.cells[0]).toEqual({ value: null, text: "n.a." });
    // The column stays a numeric column (not a text column) and centres the mark.
    expect(m.leaves[0]!.isText).toBeFalsy();
  });
});

describe("stub_em_indent", () => {
  const rows = [R("G", "Total", "10"), R("G", "\u2003\u2003Part", "4")];

  it("without it the em spaces stay in the label text", () => {
    const m = buildTableModel(base, rows);
    expect(shape(m)[2]).toEqual(["row", "\u2003\u2003Part", 1]);
  });

  it("a leading em space run becomes indent levels, on screen and in the PNG", () => {
    const spec: TableSpec = { ...base, stub_em_indent: true };
    const m = buildTableModel(spec, rows);
    expect(shape(m)[2]).toEqual(["row", "Part", 3]);
    // Row-label keying (emphasis_rows, format.rows) still uses the raw label.
    const em = buildTableModel({ ...spec, emphasis_rows: ["\u2003\u2003Part"] }, rows).body[2]!;
    expect(em.kind === "row" && em.row.emphasis).toBe(true);
    const container = document.createElement("div");
    mountTable(container, { spec, rows });
    const th = Array.from(container.querySelectorAll("tbody th")).find((t) => t.textContent === "Part") as HTMLElement;
    expect(th.style.paddingLeft).toBe(`${8 + 3 * 14}px`);
    const texts = Array.from(buildTableExportSvg(spec, rows).querySelectorAll("g.tbl-table-row > text"));
    const part = texts.find((t) => t.textContent === "Part")!;
    const total = texts.find((t) => t.textContent === "Total")!;
    expect(Number(part.getAttribute("x")) - Number(total.getAttribute("x"))).toBe(2 * 14);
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

  it("the PNG lists the union of the panes' notes, first text per marker", () => {
    const spec: TableSpec = { ...paned, footnotes: { Counts: { "1": "Count note." }, Shares: { "2": "Share note." } } };
    const texts = Array.from(buildTableExportSvg(spec, rows).querySelectorAll("g.tbl-figure-footnotes > text"));
    expect(texts.map((t) => t.textContent)).toEqual(["1 Count note.", "2 Share note."]);
  });

  it("validation accepts both shapes and checks the text inside a per-pane map", () => {
    expect(validateTableSpec({ ...paned, footnotes: { Counts: { "1": "ok" } }, format: { panes: { Counts: { decimals: 1 } } } }).valid).toBe(true);
    expect(validateTableSpec({ ...paned, footnotes: { Counts: { "1": 5 } } } as unknown).valid).toBe(false);
  });
});

describe("validation of the row-tree options", () => {
  it("accepts each option and rejects a wrong type", () => {
    const ok: TableSpec = {
      ...base, banner_rows: { G: "T" }, memo_rows: ["M"], heading_rows: ["H"], skip_blank_groups: true,
      figure_marks: ["n.a."], stub_em_indent: true, pane_column_width: true,
    };
    expect(validateTableSpec(ok).valid).toBe(true);
    for (const bad of [{ banner_rows: ["T"] }, { memo_rows: "M" }, { heading_rows: [1] }, { skip_blank_groups: "yes" },
      { figure_marks: "n.a." }, { stub_em_indent: 1 }, { pane_column_width: "yes" }]) {
      expect(validateTableSpec({ ...base, ...bad }).valid).toBe(false);
    }
  });
});

describe("pane_column_width", () => {
  const spec: TableSpec = { ...base, stub: [{ label: "row" }], column_width: 90 };
  const rows = [R("", "A", "1")];
  const colWidths = (s: TableSpec): string[] => {
    const model = buildTableModel(s, rows);
    const layout = layoutTable(model, { measureText: (t: string) => t.length * 7, ...layoutOptionsFromSpec(s) });
    const table = renderTableHtml(model, layout, document, s, { flexDataCols: true });
    return Array.from(table.querySelectorAll("col")).slice(1).map((c) => (c as HTMLElement).style.width);
  };

  it("off (default): a multi-pane table's data columns flex", () => {
    expect(colWidths(spec)).toEqual([""]);
  });

  it("on: a data column with a column_width keeps it", () => {
    expect(colWidths({ ...spec, pane_column_width: true })).toEqual(["90px"]);
    // A map keeps only the named columns.
    expect(colWidths({ ...spec, column_width: { other: 90 }, pane_column_width: true })).toEqual([""]);
  });
});
