// @vitest-environment jsdom
//
// A table measures and exports its text as the browser draws it, with white space collapsed: a table
// whose text holds stray spaces, tabs and line feeds lays out and exports exactly as its clean twin.
// test/table-white-space.browser.test.ts checks the same live, and that Chromium does collapse them.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { buildTableModel } from "../../src/table/model";
import { footnoteListLines, keyListLines, layoutTable, layoutOptionsFromSpec, wrapRichLines } from "../../src/table/layout";
import { collapseSpace, lineEnd, richWidth, splitRichWords } from "../../src/table/richtext";
import { renderTableSvg } from "../../src/table/render-svg";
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

describe("Unicode spaces where a line wraps", () => {
  const len = (s: string): number => collapseSpace(s).length;
  const BREAKING = [..."\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2008\u2009\u200a\u2028\u2029\u205f"];
  it("a breaking space ends its line, as written", () => {
    for (const c of BREAKING) {
      expect(wrapRichLines(`aaa${c}bbb${c}ccc`, 8, len), c.charCodeAt(0).toString(16)).toEqual([`aaa${c}bbb${c}`, "ccc"]);
      // It counts in its line's width.
      expect(wrapRichLines(`aaa bbb${c}ccc`, 7, len)).toEqual(["aaa", `bbb${c}ccc`]);
      expect(wrapRichLines(`aaa${c} bbb`, 5, len)).toEqual([`aaa${c}`, "bbb"]);
    }
    expect(wrapRichLines("aaa \t\n bbb", 5, len)).toEqual(["aaa", "bbb"]);
  });
  it("U+3000 hangs: at a wrapped line's end it takes no room and is not drawn", () => {
    expect(wrapRichLines("aaa\u3000bbb\u3000ccc", 7, len)).toEqual(["aaa\u3000bbb", "ccc"]);
  });
  it("U+3000 hangs at the end of an italic run, a script or both too", () => {
    const w = (s: string): number => richWidth(s, 10, 400, (t) => t.length);
    const I = "\u3000";
    expect(wrapRichLines(`\\(\\textit{aaa${I}bbb${I}ccc}\\)`, 7, w)).toEqual([`\\(\\textit{aaa${I}}\\)\\(\\textit{bbb}\\)`, "\\(\\textit{ccc}\\)"]);
    expect(lineEnd(`a\\(\\textit{b${I}}\\)${I} `)).toBe("a\\(\\textit{b}\\)");
    expect(lineEnd(`a${I}\\(\\textit{${I}}\\)`)).toBe("a");
    expect(lineEnd(`a\\(^{\\text{b${I}}}\\) `)).toBe("a\\(^{\\text{b}}\\)");
    expect(lineEnd("a\\(b\\ \\)")).toBe("a\\(b\\ \\)");
  });
  it("a right-aligned italic cell is exported without the hanging space", () => {
    const spec = { title: "T", data: "d", stub: ["r"], header: ["c"], value: "v", column_wrap: true, column_align: "right", column_width: 86 } as unknown as TableSpec;
    const model = buildTableModel(spec, [{ r: "r", c: "c", v: "\\(\\textit{aaa\u3000bbb\u3000ccc}\\)" }] as unknown as TidyRow[]);
    const ten = (s: string): number => s.length * 10;
    const svg = renderTableSvg(model, layoutTable(model, { measureText: ten, ...layoutOptionsFromSpec(spec) }), { document, spec, measure: ten });
    const lines = Array.from(svg.querySelectorAll("text")).filter((t) => /aaa|bbb|ccc/.test(t.textContent!));
    expect(lines.map((t) => t.textContent)).toEqual(["aaa\u3000bbb", "ccc"]);
    expect(Number(lines[1]!.getAttribute("x")) - Number(lines[0]!.getAttribute("x"))).toBe(40);
  });
  it("no line breaks at a no-break space or a word joiner", () => {
    for (const c of ["\u00a0", "\u2007", "\u202f", "\u2060", "\ufeff"]) {
      expect(wrapRichLines(`aaa${c}bbb ccc`, 4, len), c.charCodeAt(0).toString(16)).toEqual([`aaa${c}bbb`, "ccc"]);
    }
    for (const c of ["\u2060", "\ufeff"]) expect(wrapRichLines(`aaa\u2009${c}bbb`, 4, len)).toEqual([`aaa\u2009${c}bbb`]);
  });
  it("text with math that holds spaces", () => {
    expect(splitRichWords("a\u2009b \\(\\text{c d\\u2003e\\u202ff}\\) g".replace("\\u2003", "\u2003").replace("\\u202f", "\u202f")))
      .toEqual(["a\u2009", "b ", "c ", "d\u2003", "e\u202ff ", "g"]);
  });
  it("a no-break or thin space beside a break stays in the footnotes, notes key and pane subtitles", () => {
    const text = " \u00a0one \u2009\\\\ \u00a0two\u00a0 ";
    const wrap = { maxWidth: 99, measure: len, space: 1, markerWidth: () => 1 };
    for (const w of [undefined, wrap]) {
      expect(footnoteListLines([{ marker: "a", text }], w).map((l) => l.text)).toEqual([" \u00a0one \u2009", "\u00a0two\u00a0"]);
    }
    expect(keyListLines([{ mark: "*", text }], len, 99).lines.map((l) => l.text)).toEqual(["\u00a0one \u2009", "\u00a0two\u00a0"]);
    expect(wrapRichLines(text, 99, len)).toEqual(["\u00a0one \u2009", "\u00a0two\u00a0"]);
  });
  it("and in a wrapped corner", () => {
    const spec = { title: "T", data: "d", stub: ["r"], header: ["c"], value: "v", stub_header: "Corner label\\\\\u00a0two", stub_width: 60 } as unknown as TableSpec;
    const l = layoutTable(buildTableModel(spec, [{ r: "r", c: "c", v: "1" }] as unknown as TidyRow[]), { measureText: measure, ...layoutOptionsFromSpec(spec) });
    expect(l.cornerLines?.slice(-1)).toEqual(["\u00a0two"]);
  });
  it("a wrapping stub is as wide as its widest unbreakable run", () => {
    const width = (label: string): number => {
      const spec = { title: "T", data: "d", stub: ["r"], header: ["c"], value: "v", stub_wrap: true, row_labels: { r: label } } as unknown as TableSpec;
      return layoutTable(buildTableModel(spec, [{ r: "r", c: "c", v: "1" }] as unknown as TidyRow[]), { measureText: measure, ...layoutOptionsFromSpec(spec) }).stubWidth;
    };
    expect(width("aaaa\u202fbbbb cc")).toBe(width("aaaaxbbbb cc"));
    expect(width("aaaa bbbb cc")).toBeLessThan(width("aaaaxbbbb cc"));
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
