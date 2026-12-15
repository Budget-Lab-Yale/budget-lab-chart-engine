// @vitest-environment jsdom
// Final fix wave (engine 1.23.0), table wrapping:
//  F. A wrapping cell's footnote marker is glued to its last word, as wrapWithMarker glues a
//     header's: a capped column's floor counts the last word with the marker (a text cell, or a
//     number cell under column_wrap), and the PNG's cell lines move the last word and the marker to a
//     new line together. CONFIG-SPEC `column_width`.
//  G. A corner label holding inline math still wraps inside a `stub_width` column, and its over-long
//     plain words still break; a math run is never split. CONFIG-SPEC `stub_header`.
//  H. A number cell under column_wrap draws the lines the layout wrapped it to in the PNG, as it
//     wraps live.
// Chromium checks of F and H, live and in the PNG: test/table-wrap-final.browser.test.ts.
import { describe, it, expect } from "vitest";
import { buildTableModel } from "../../src/table/model";
import { layoutTable, layoutOptionsFromSpec } from "../../src/table/layout";
import { renderTableSvg } from "../../src/table/render-svg";
import { mountTable } from "../../src/table/mount";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { richWidth, splitRichAtoms } from "../../src/table/richtext";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

/** 7 px a character, at any size and weight. */
const measureText = (s: string) => (s ?? "").length * 7;
const SPEC: TableSpec = { title: "T", data: "d", value: "value", stub: [{ label: "row" }], header: ["col"], footnote_column: "note" };
const rows = (cells: Array<[string, string, string]>): TidyRow[] =>
  cells.map(([row, value, note]) => ({ row, col: "c", value, note })) as unknown as TidyRow[];

function lay(spec: TableSpec, data: TidyRow[]) {
  const model = buildTableModel(spec, data);
  const layout = layoutTable(model, { measureText, ...layoutOptionsFromSpec(spec) });
  return { model, layout };
}
const rowEntry = (layout: ReturnType<typeof layoutTable>, label: string) =>
  layout.rows.find((r) => "row" in r && r.row.label === label) as Extract<(typeof layout.rows)[number], { row: unknown }>;

describe("F: a wrapping cell's footnote marker is glued to its last word", () => {
  it("a capped text column floors at its last word with the marker", () => {
    // "receipts" + "a": 63 px, wider than "receipts" alone (56).
    const { layout } = lay({ ...SPEC, column_width: 40 }, rows([["r", "Net receipts", "a"]]));
    expect(layout.colW[0]).toBe(63 + 16);
  });

  it("a capped number column under column_wrap floors at its figure with the marker", () => {
    // "19892" + "ab": 49 px, wider than "19892" alone (35).
    const spec: TableSpec = { ...SPEC, column_width: 30, column_wrap: true, format: { default: { decimals: 0 } } };
    const { layout } = lay(spec, rows([["r", "19892", "ab"]]));
    expect(layout.colW[0]).toBe(49 + 16);
  });

  it("a word that is not last is floored alone", () => {
    const { layout } = lay({ ...SPEC, column_width: 40 }, rows([["r", "Underreporting is", "a"]]));
    expect(layout.colW[0]).toBe(7 * "Underreporting".length + 16);
  });

  it("the cell's lines move the last word and its marker to a new line together, and the PNG draws them", () => {
    // Content width 49: "aaa bbb" fits on one line (49), but not with its marker "cc" (63).
    const spec = { ...SPEC, column_width: 49 + 16 };
    const data = rows([["r", "aaa bbb", "cc"]]);
    const { model, layout } = lay(spec, data);
    expect(rowEntry(layout, "r").cellLines?.[0]).toEqual(["aaa", "bbb"]);
    const svg = renderTableSvg(model, layout, { document, spec, measure: measureText });
    const text = svg.querySelector(".tbl-table-cell text")!;
    // One tspan a line, then the marker, which continues the last line.
    expect([...text.querySelectorAll("tspan")].map((s) => [s.textContent, s.getAttribute("class")])).toEqual([
      ["aaa", null], ["bbb", null], ["cc", "tbl-table-fn-marker"],
    ]);
  });

  it("a cell without a marker wraps as before", () => {
    const { layout } = lay({ ...SPEC, column_width: 49 + 16 }, rows([["r", "aaa bbb", ""]]));
    expect(rowEntry(layout, "r").cellLines).toBeUndefined();
  });
});

describe("G: a corner label with inline math still wraps in a stub_width column", () => {
  const MATH = String.raw`\(^{2}\)`;
  const LABEL = `Supercalifragilistic${MATH}`;
  const spec: TableSpec = { title: "T", data: "d", value: "value", stub: [{ label: "row" }], header: ["col"], stub_header: LABEL, stub_width: 80,
    // A data column wide enough that the PNG is not stretched to its frame, so its stub is 80 px too.
    column_width: 400 };
  const data = [{ row: "r", col: "c", value: "1" }] as unknown as TidyRow[];
  const headerW = (s: string) => richWidth(s, 12, 700, measureText);

  it("the layout breaks the plain characters to the column and keeps the math run whole", () => {
    const lines = lay(spec, data).layout.cornerLines!;
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(LABEL);
    for (const ln of lines) expect(headerW(ln)).toBeLessThanOrEqual(80 - 16);
    expect(lines.filter((ln) => ln.includes(MATH))).toHaveLength(1);
    expect(lines.filter((ln) => ln.includes("\\(") || ln.includes("\\)"))).toHaveLength(1);
  });

  it("with a corner_footnote the marker's room is kept on the last line, the math run still whole", () => {
    const lines = lay({ ...spec, corner_footnote: "abc" }, data).layout.cornerLines!;
    expect(lines.join("")).toBe(LABEL);
    expect(lines.filter((ln) => ln.includes(MATH))).toHaveLength(1);
    expect(headerW(lines[lines.length - 1]!) + 3 * 7).toBeLessThanOrEqual(80 - 16);
  });

  it("splitRichAtoms keeps math regions, escapes and breaks whole and gives back the string", () => {
    const s = String.raw`a\$b\(x_1\)c\\d$$y$$\[z`;
    expect(splitRichAtoms(s)).toEqual(["a", "\\$", "b", String.raw`\(x_1\)`, "c", "\\\\", "d", "$$y$$", String.raw`\[z`]);
    expect(splitRichAtoms(s).join("")).toBe(s);
  });

  it("the PNG draws the corner on those lines, and live the corner takes is-wrap", () => {
    const { model, layout } = lay(spec, data);
    const svg = renderTableSvg(model, layout, { document, spec, measure: measureText });
    // The corner's <text>s start at the stub's left inset (x 8): one a line (a line with math draws
    // as its own <text>).
    const cornerTexts = (root: Element) =>
      [...root.querySelectorAll(".tbl-table-header text")].filter((t) => t.getAttribute("x") === "8");
    expect(cornerTexts(svg)).toHaveLength(layout.cornerLines!.length);
    // The export path (buildTableExportSvg, its own measure) wraps it too.
    expect(cornerTexts(buildTableExportSvg(spec, data)).length).toBeGreaterThan(1);
    const c = document.createElement("div");
    mountTable(c, { spec, rows: data });
    expect(c.querySelector("thead th.tbl-table-stub-header")!.classList.contains("is-wrap")).toBe(true);
  });
});

describe("H: a number cell under column_wrap draws its wrapped lines in the PNG", () => {
  const spec: TableSpec = { ...SPEC, column_width: 40, column_wrap: true, format: { default: { decimals: 0, prefix: "$ " } } };

  it("draws one line a wrapped line, centred, the marker after the last", () => {
    const data = rows([["r", "12345", "a"]]);
    const { model, layout } = lay(spec, data);
    // "$ 12345" + "a" (56) is wider than the 42 px the floor leaves ("12345" + "a").
    expect(rowEntry(layout, "r").cellLines?.[0]).toEqual(["$", "12345"]);
    const svg = renderTableSvg(model, layout, { document, spec, measure: measureText });
    const text = svg.querySelector(".tbl-table-cell text")!;
    expect(text.getAttribute("text-anchor")).toBe("middle");
    expect([...text.querySelectorAll("tspan")].map((s) => [s.textContent, s.getAttribute("class")])).toEqual([
      ["$", null], ["12345", null], ["a", "tbl-table-fn-marker"],
    ]);
  });

  it("a number cell on one line draws as before", () => {
    const { model, layout } = lay({ ...spec, column_width: 200 }, rows([["r", "12345", ""]]));
    const svg = renderTableSvg(model, layout, { document, spec, measure: measureText });
    const text = svg.querySelector(".tbl-table-cell text")!;
    expect(text.textContent).toBe("$ 12345");
    expect(text.querySelectorAll("tspan")).toHaveLength(0);
  });
});
