// @vitest-environment jsdom
//
// A table measures and exports its text as the browser draws it, with white space collapsed: a table
// whose text holds stray spaces, tabs and line feeds lays out and exports exactly as its clean twin.
// test/table-white-space.browser.test.ts checks the same live, and that Chromium does collapse them.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { buildTableModel } from "../../src/table/model";
import { layoutTable, layoutOptionsFromSpec } from "../../src/table/layout";
import { collapseSpace, richWidth } from "../../src/table/richtext";
import { validateTableData, validateTableSpec } from "../../src/spec/table-validate";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => { HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"]; });
afterAll(() => { HTMLCanvasElement.prototype.getContext = realGetContext; });

const measure = (s: string, px: number): number => s.length * px * 0.6;
type Mess = (s: string) => string;
const clean: Mess = (s) => s;
/** Stray white space at every space and break, and at both ends. */
const messy: Mess = (s) => `  ${s.replace(/ /g, " \t\n\r  ").replace(/\\\\/g, "   \\\\ \t ")}   `;
/** The same with none at the end, for text a marker follows (a space there is drawn). */
const messyStart: Mess = (s) => messy(s).trimEnd();

function table(m: Mess, end: Mess, options: Partial<TableSpec> = {}): { spec: TableSpec; rows: TidyRow[] } {
  const rows = ["g1", "g2"].flatMap((g) => ["r1", "r2"].flatMap((r) => ["c1", "c2", "c3"].map((c) => ({
    p: "P", g, r, top: c === "c3" ? "t2" : "t1", c, fn: r === "r2" ? "a" : "", st: r === "r1" ? "underline" : "",
    v: c !== "c3" ? "1234" : (r === "r2" ? end : m)("some words in a cell \\\\ and more of them"),
  }))));
  const spec = {
    title: "T", data: "d.csv", stub: ["g", { label: "r" }], header: ["top", "c"], value: "v",
    stub_header: end("Corner label \\\\ in two"), corner_footnote: "a",
    group_labels: { g1: m("Group one \\\\ second line"), g2: m("Group \\(x_1\\) two") }, group_notes: { g1: m("A note of some length") },
    row_labels: { r1: m("A row label \\\\ broken"), r2: end("Second row label") }, row_footnotes: { r2: "b" },
    column_labels: { t1: m("A banner over two \\\\ columns"), c1: end("First column \\\\ label"), c2: m("Second \\(x^2\\) column") },
    header_labels: { t1: m("A banner over two \\\\ columns"), c1: end("First column \\\\ label"), c2: m("Second \\(x^2\\) column") },
    header_footnotes: { c1: "c" }, footnote_column: "fn", cell_style_column: "st",
    footnotes: { a: m("The first note \\\\ on two lines"), b: m("With \\(y_2\\) math") },
    key: [{ style: "underline", text: m("Underlined for a reason") }],
    ...options,
  } as unknown as TableSpec;
  return { spec, rows: rows as unknown as TidyRow[] };
}

const OPTIONS: Record<string, Partial<TableSpec>> = {
  plain: {},
  "wrapping stub": { stub_wrap: true, stub_min_width: 60 },
  "fixed stub, corner wrapped": { stub_width: 70 },
  "clamped headers": { header_max_lines: 2, column_width: 70 },
  "wrapping cells": { column_wrap: true, column_width: 90 },
  collapsible: { collapsible: { default: "expanded" } },
  panes: { pane: "p", pane_subtitles: { P: "x" } } as Partial<TableSpec>,
};

describe("a table with stray white space is its clean twin", () => {
  it.each(Object.entries(OPTIONS))("%s", (_name, options) => {
    const a = table(clean, clean, options);
    const b = table(messy, messyStart, options);
    for (const t of [a, b]) {
      expect(validateTableSpec(t.spec).errors).toEqual([]);
      expect(validateTableData(t.spec, t.rows).errors).toEqual([]);
    }
    const lay = (t: typeof a): object => {
      const l = layoutTable(buildTableModel(t.spec, t.rows), { measureText: measure, ...layoutOptionsFromSpec(t.spec) });
      return { colW: l.colW, stub: l.stubWidth, header: l.headerHeight, heights: l.rows.map((r) => r.rect.h), total: l.totalHeight };
    };
    expect(lay(b)).toEqual(lay(a));
    expect(new XMLSerializer().serializeToString(buildTableExportSvg(b.spec, b.rows)))
      .toBe(new XMLSerializer().serializeToString(buildTableExportSvg(a.spec, a.rows)));
  });
});

describe("a broken label's own characters", () => {
  // U+E000 also stands for a marker inside the layout while a label wraps.
  it.each([false, true])("a private-use character is exported from a header, row label and cell (markers: %s)", (marked) => {
    const spec = {
      title: "T", data: "d.csv", stub: ["r"], header: ["c"], value: "v", footnote_column: "fn",
      column_labels: { c: "A\uE000\\\\B  " }, header_labels: { c: "A\uE000\\\\B  " }, row_labels: { r: "C\uE000\\\\D  " },
      format: { default: { decimals: 0, suffix: "\uE000\\\\E  " } },
      ...(marked ? { header_footnotes: { c: "1" }, row_footnotes: { r: "2" } } : {}),
    } as unknown as TableSpec;
    const svg = buildTableExportSvg(spec, [{ r: "r", c: "c", v: "5", fn: marked ? "3" : "" }] as unknown as TidyRow[]);
    const lines = Array.from(svg.querySelectorAll("tspan:not(.tbl-table-fn-marker)"), (t) => t.textContent);
    // The space before a marker is drawn; the one at a line's end is not.
    const end = marked ? " " : "";
    expect(lines).toEqual(["A\uE000", `B${end}`, "C\uE000", `D${end}`, "5\uE000", `E${end}`]);
  });
});

describe("collapseSpace and richWidth", () => {
  const w = (s: string, followed?: boolean): number => richWidth(s, 10, 400, (t) => t.length, followed);
  it("collapse space, tab, line feed and carriage return, and leave every other space", () => {
    expect(collapseSpace(" a \t\r\n b ")).toBe("a b");
    for (const s of ["a b", "\u00a0\u00a0a", "a\u2009\u2009b\u2003", "a\u200bb", ""]) expect(collapseSpace(s)).toBe(s);
    expect(w("a \\\\  b c ")).toBe(3);
  });
  it("a space beside a marker is drawn, once", () => {
    expect(collapseSpace("  a  ", { lead: true, trail: true })).toBe(" a ");
    expect([w("ab  "), w("ab  ", true), w("ab  \\\\ c  ", true)]).toEqual([2, 3, 2]);
  });
  it("math: a space collapses across runs, and `\\,\\,` is one space", () => {
    expect(w("a \\(\\text{ b}\\)")).toBe(3);
    expect(w("a\\(\\,\\,\\)b")).toBe(3);
    expect(w("a\\(\\,\\)")).toBe(1);
  });
});
