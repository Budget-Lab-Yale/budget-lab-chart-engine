// @vitest-environment jsdom
//
// Opt-in table options: figure_marks, format.panes, per-pane footnotes and pane_column_width.
// Each test checks the option against the same spec without it, so a test fails if the option
// does nothing, and the spec without it must keep its existing shape.
//
// Text measurement: getContext is stubbed to null, so every measurer uses the
// `s.length * fontPx * 0.6` fallback (src/table/measure.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel } from "../../src/table/model";
import { layoutTable, layoutOptionsFromSpec } from "../../src/table/layout";
import { renderTableHtml } from "../../src/table/render-html";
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

describe("validation of the table options", () => {
  it("accepts each option and rejects a wrong type", () => {
    const ok: TableSpec = { ...base, figure_marks: ["n.a."], pane_column_width: true };
    expect(validateTableSpec(ok).valid).toBe(true);
    for (const bad of [{ figure_marks: "n.a." }, { pane_column_width: "yes" }]) {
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
