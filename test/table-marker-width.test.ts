// @vitest-environment jsdom
//
// D7: a column's auto width counts each cell's footnote marker run, drawn as a superscript after the
// value (live `.tbl-table sup`, 0.7em of the 13 px body; the PNG's CELL_MARKER, render-svg.ts). Both
// the live <col> widths and the PNG layout come from layoutTable, so both widen by the marker.
// Chromium checks the live cell keeps value and marker on one line inside its column:
// test/table-marker-width.browser.test.ts.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel } from "../src/table/model";
import { layoutTable, CELL_MARKER_SIZE } from "../src/table/layout";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import { mountTable } from "../src/table/mount";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

// Text measurement falls back to `s.length * fontPx * 0.6` (src/table/measure.ts).
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
const fallback = (s: string, px: number) => s.length * px * 0.6;

// The inventory repro: `19,892` with the marker run `15,18,22-23` (a Data Book year column).
const SPEC: TableSpec = {
  title: "T", data: "d", stub: [{ label: "row" }], header: ["year"], value: "value",
  footnote_column: "note", format: { default: { decimals: 0, thousands: true } },
};
const rowsWith = (note: string): TidyRow[] => [
  { row: "A", year: "FY1976", value: "19892", note },
  { row: "B", year: "FY1976", value: "5", note: "" },
] as unknown as TidyRow[];

const MARKER = "15,18,22-23";
const PLAIN_W = fallback("19,892", 13) + 16; // 62.8: the column without the marker
const MARKER_W = fallback(MARKER, CELL_MARKER_SIZE);

function liveCols(spec: TableSpec, rows: TidyRow[]): number[] {
  const c = document.createElement("div");
  document.body.append(c);
  mountTable(c, { spec, rows } as never);
  const cols = [...c.querySelectorAll("col")].map((x) => parseFloat((x as HTMLElement).style.width));
  c.remove();
  return cols;
}

describe("table auto column width counts footnote markers (D7)", () => {
  it("the marker size is the live cell <sup>'s: 0.7em of the 13 px body", () => {
    expect(CELL_MARKER_SIZE).toBeCloseTo(9.1, 6);
  });

  it("the live column widens past 62.8 px by the marker's width", () => {
    const plain = liveCols(SPEC, rowsWith(""));
    const marked = liveCols(SPEC, rowsWith(MARKER));
    expect(plain[1]).toBeCloseTo(PLAIN_W, 1);
    expect(marked[1]).toBeCloseTo(PLAIN_W + MARKER_W, 1);
  });

  it("the PNG layout widens by the same amount", () => {
    // A stub wide enough that the export is not stretched to the frame, so its width is natural.
    const spec: TableSpec = { ...SPEC, stub_width: 600 };
    const w = (note: string) => Number(buildTableExportSvg(spec, rowsWith(note)).getAttribute("width"));
    expect(w(MARKER) - w("")).toBeCloseTo(MARKER_W, 1);
  });

  it("measures the marker after the cell's last line, and at the row's weight", () => {
    const measure = (s: string, px: number, weight: number) => fallback(s, px) * (weight / 400);
    const layoutOf = (rows: TidyRow[], spec: TableSpec = SPEC) =>
      layoutTable(buildTableModel(spec, rows), { measureText: measure });
    // A `\\` break: the marker follows the short last line, which with it is still narrower than
    // the first line, so the column does not widen.
    const broken = (note: string) => [
      { row: "A", year: "FY1976", value: "Long first line\\\\n.a.", note },
    ] as unknown as TidyRow[];
    expect(layoutOf(broken("1")).colW[0]).toBeCloseTo(layoutOf(broken("")).colW[0]!, 6);
    // A bold row measures its marker at the bold weight, as its value.
    const bold: TableSpec = { ...SPEC, row_styles: { A: "bold" } } as TableSpec;
    const boldPlain = layoutOf(rowsWith(""), bold).colW[0]!;
    const boldMarked = layoutOf(rowsWith(MARKER), bold).colW[0]!;
    expect(boldMarked - boldPlain).toBeCloseTo(fallback(MARKER, CELL_MARKER_SIZE) * (800 / 400), 6);
  });

  it("a cell without a marker sizes as before", () => {
    const rows = rowsWith("");
    const a = layoutTable(buildTableModel(SPEC, rows), { measureText: fallback });
    expect(a.colW[0]).toBeCloseTo(PLAIN_W, 6);
  });
});

describe("a column_width cap is floored at its widest number cell, marker included", () => {
  // `19,892` with `15, 18`: the run a capped column must hold on one line (number cells never wrap).
  const SPACED = "15, 18";
  const RUN = fallback("19,892", 13) + fallback(SPACED, CELL_MARKER_SIZE); // 46.8 + 32.76
  const FLOOR = Math.ceil(RUN) + 16; // 96

  it("a cap narrower than the run is raised to fit it, in the live <col> and the PNG", () => {
    const spec: TableSpec = { ...SPEC, column_width: 40 };
    expect(liveCols(spec, rowsWith(SPACED))[1]).toBe(FLOOR);
    // Unstretched PNG: frame = 40 margin + 600 stub + the column + 40 margin.
    const png = Number(buildTableExportSvg({ ...spec, stub_width: 600 }, rowsWith(SPACED)).getAttribute("width"));
    expect(png).toBe(40 + 600 + FLOOR + 40);
  });

  it("measures the run at the live weight, as the word floor does", () => {
    const measure = (s: string, px: number, weight: number) => fallback(s, px) * (weight / 400);
    const l = layoutTable(buildTableModel({ ...SPEC, column_width: 40 }, rowsWith(SPACED)), { measureText: measure, columnWidth: 40 });
    expect(l.colW[0]).toBe(Math.ceil(RUN * (500 / 400)) + 16);
  });

  it("a cap wider than the run holds, and the floor counts a number cell with no marker too", () => {
    expect(liveCols({ ...SPEC, column_width: 120 }, rowsWith(SPACED))[1]).toBe(120);
    expect(liveCols({ ...SPEC, column_width: 30 }, rowsWith(""))[1]).toBe(Math.ceil(fallback("19,892", 13)) + 16);
  });

  it("holds on a multi-pane table with pane_column_width, and in a multi-pane PNG", () => {
    const rows = ["P", "Q"].flatMap((section) => rowsWith(SPACED).map((r) => ({ ...r, section, row: `${section}${r.row}` }))) as unknown as TidyRow[];
    const spec: TableSpec = { ...SPEC, pane: "section", column_width: 40 };
    const c = document.createElement("div");
    document.body.append(c);
    mountTable(c, { spec: { ...spec, pane_column_width: true }, rows } as never);
    const tables = [...c.querySelectorAll("table")];
    expect(tables).toHaveLength(2);
    for (const t of tables) expect(parseFloat(t.querySelectorAll("col")[1]!.style.width)).toBe(FLOOR);
    c.remove();
    const png = Number(buildTableExportSvg({ ...spec, stub_width: 600 }, rows).getAttribute("width"));
    expect(png).toBe(40 + 600 + FLOOR + 40);
  });

  it("under column_wrap the number cell wraps, so the floor is its widest word, the marker glued to the last", () => {
    const spec: TableSpec = { ...SPEC, column_width: 40, column_wrap: true };
    expect(liveCols(spec, rowsWith(SPACED))[1]).toBe(FLOOR);
    const words: TidyRow[] = [{ row: "A", year: "FY1976", value: "19892", note: "" }] as unknown as TidyRow[];
    expect(liveCols(spec, words)[1]).toBe(Math.ceil(fallback("19,892", 13)) + 16);
  });
});
