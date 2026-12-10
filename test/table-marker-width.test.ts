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
