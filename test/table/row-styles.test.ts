// @vitest-environment jsdom
//
// `row_styles`: a whole row (label and values) bold, italic, or both, live and in the PNG export,
// with no tint. Keyed by the raw CSV row label, as `emphasis_rows` is. The live cascade is checked
// in Chromium by test/table/row-styles-live.test.ts; this file covers the classes, the stylesheet,
// the export SVG, the layout's measurement and validation.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel } from "../../src/table/model";
import { layoutTable } from "../../src/table/layout";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { validateTableSpec } from "../../src/spec/table-validate";
import { mountTable } from "../../src/table/mount";
import { CHART_CSS } from "../../src/embed/styles";
import { TBL } from "../../src/engine/theme";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

// Text measurement falls back to `s.length * fontPx * 0.6` (src/table/measure.ts).
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const base: TableSpec = {
  title: "T", data: "d", value: "value",
  stub: [{ label: "row" }],
  header: ["year"],
  format: { default: { type: "number", decimals: 0 } },
};
const styledSpec: TableSpec = { ...base, row_styles: { Memo: "italic", Total: "bold", Both: "bold-italic" } };

const L = (row: string, year: string, value: string, extra: Record<string, string> = {}): TidyRow =>
  ({ row, year, value, ...extra }) as unknown as TidyRow;
const ROWS: TidyRow[] = ["Total", "Plain", "Memo", "Both"].flatMap((row, i) => [
  L(row, "2021", String(10 + i)), L(row, "2022", String(20 + i)),
]);

function liveRows(spec: TableSpec, rows: TidyRow[]): Map<string, HTMLTableRowElement> {
  const container = document.createElement("div");
  mountTable(container, { spec, rows });
  const trs = Array.from(container.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row]"));
  return new Map(trs.map((tr) => [tr.getAttribute("data-row")!, tr]));
}
function liveHtml(spec: TableSpec, rows: TidyRow[]): string {
  const container = document.createElement("div");
  mountTable(container, { spec, rows });
  return container.querySelector("table")!.outerHTML;
}
/** The row-style and emphasis classes on every cell of a live row, label first. */
const cellClasses = (tr: HTMLTableRowElement) => Array.from(tr.querySelectorAll("th, td")).map((c) =>
  Array.from(c.classList).filter((k) => k.startsWith("is-style-") || k === "is-emphasis"));

/** Each exported body row by its label's text: the stub <text>(s), the value <text>s, emphasis rects. */
function svgRows(spec: TableSpec, rows: TidyRow[]) {
  const svg = buildTableExportSvg(spec, rows);
  const out = new Map<string, { labels: Element[]; values: Element[]; tints: Element[] }>();
  for (const g of Array.from(svg.querySelectorAll("g.tbl-table-row"))) {
    const labels = Array.from(g.children).filter((c) => c.tagName === "text");
    const values = Array.from(g.querySelectorAll("g.tbl-table-cell > text"));
    const tints = Array.from(g.querySelectorAll("rect.tbl-table-cell-emph"));
    out.set(labels.map((t) => t.textContent).join(" "), { labels, values, tints });
  }
  return out;
}
/** A drawn text's weight, style (null when upright) and fill. */
const look = (t: Element) => [t.getAttribute("font-weight"), t.getAttribute("font-style"), t.getAttribute("fill")];

describe("row_styles: live", () => {
  it("puts the style classes on the label and every value cell of the row, with no tint", () => {
    const trs = liveRows(styledSpec, ROWS);
    expect(cellClasses(trs.get("Memo")!)).toEqual([["is-style-italic"], ["is-style-italic"], ["is-style-italic"]]);
    expect(cellClasses(trs.get("Total")!)).toEqual([["is-style-bold"], ["is-style-bold"], ["is-style-bold"]]);
    const both = ["is-style-bold", "is-style-italic"];
    expect(cellClasses(trs.get("Both")!)).toEqual([both, both, both]);
    expect(cellClasses(trs.get("Plain")!)).toEqual([[], [], []]);
  });

  it("the stylesheet sets the weight and style of a styled row's cells", () => {
    const css = CHART_CSS.replace(/\s+/g, " ");
    expect(css).toContain(
      ".tbl-table tbody tr th.is-style-bold, .tbl-table tbody tr td.is-style-bold { font-weight: var(--tw-bold); }",
    );
    expect(css).toContain(
      ".tbl-table tbody tr th.is-style-italic, .tbl-table tbody tr td.is-style-italic { font-style: italic; }",
    );
  });
});

describe("row_styles: PNG", () => {
  it("draws an italic row's label and values italic and a bold row's bold, with no tint", () => {
    const rows = svgRows(styledSpec, ROWS);
    const body = TBL.color.text;
    const memo = rows.get("Memo")!;
    expect(memo.labels.map(look)).toEqual([["400", "italic", body]]);
    expect(memo.values.map(look)).toEqual([["400", "italic", body], ["400", "italic", body]]);
    const total = rows.get("Total")!;
    expect(total.labels.map(look)).toEqual([["700", null, body]]);
    expect(total.values.map(look)).toEqual([["700", null, body], ["700", null, body]]);
    const both = rows.get("Both")!;
    expect([...both.labels, ...both.values].map(look)).toEqual(Array(3).fill(["700", "italic", body]));
    const plain = rows.get("Plain")!;
    expect([...plain.labels, ...plain.values].map(look)).toEqual(Array(3).fill(["400", null, body]));
    for (const r of rows.values()) expect(r.tints).toEqual([]);
  });

  it("styles a wrapped label, a wrapped text cell and a label with math", () => {
    // Long enough to wrap after the export stretches the table to its content width.
    const LONG = "Memo line that runs long enough to wrap in the stretched export";
    const spec: TableSpec = {
      ...base, stub_wrap: true, stub_width: 60, column_width: 60,
      row_labels: { Rich: "Rich $x_1$" }, row_styles: { [LONG]: "italic", Rich: "bold-italic" },
    };
    const rows = svgRows(spec, [
      L(LONG, "2021", LONG), L("Rich", "2021", "1"),
    ]);
    const memo = [...rows.entries()].find(([k]) => k.startsWith("Memo"))![1];
    // The label and the text cell each wrap onto several lines (one <text> of <tspan>s).
    expect(memo.labels).toHaveLength(1);
    expect(memo.labels[0]!.querySelectorAll("tspan").length).toBeGreaterThan(1);
    expect(memo.values[0]!.querySelectorAll("tspan").length).toBeGreaterThan(1);
    expect([...memo.labels, ...memo.values].map((t) => t.getAttribute("font-style"))).toEqual(["italic", "italic"]);
    const rich = [...rows.entries()].find(([k]) => k.startsWith("Rich"))![1];
    expect(rich.labels.map((t) => [t.getAttribute("font-weight"), t.getAttribute("font-style")])).toEqual([["700", "italic"]]);
  });

  it("a footnote marker in a styled cell is part of its italic text", () => {
    const spec: TableSpec = { ...base, footnote_column: "fn", footnotes: { a: "note" }, row_styles: { Memo: "italic" } };
    const rows = svgRows(spec, [L("Memo", "2021", "1", { fn: "a" })]);
    const value = rows.get("Memo")!.values[0]!;
    expect(value.getAttribute("font-style")).toBe("italic");
    expect(value.querySelector("tspan.tbl-table-fn-marker")?.textContent).toBe("a");
  });
});

describe("row_styles: composition", () => {
  const tree: TableSpec = { ...base, stub_depth: "depth" };
  const T = (row: string, depth: string, value = "1") => L(row, "2021", value, { depth });
  // Total a top-level parent, Business a nested parent, Sole a leaf.
  const TREE_ROWS = [T("Total", "0"), T("Business", "1"), T("Sole", "2"), T("Other", "1")];

  it("bold raises a nested parent to the bold weight; italic adds italic to a top parent", () => {
    const spec: TableSpec = { ...tree, row_styles: { Total: "italic", Business: "bold", Sole: "bold" } };
    const rows = svgRows(spec, TREE_ROWS);
    expect(look(rows.get("Total")!.labels[0]!)).toEqual(["700", "italic", TBL.color.heading]);
    expect(look(rows.get("Total")!.values[0]!)).toEqual(["700", "italic", TBL.color.heading]);
    expect(look(rows.get("Business")!.labels[0]!)).toEqual(["700", null, TBL.color.text]);
    expect(look(rows.get("Business")!.values[0]!)).toEqual(["700", null, TBL.color.text]);
    expect(look(rows.get("Sole")!.labels[0]!)).toEqual(["700", null, TBL.color.text]);
    // Without row_styles the nested parent stays semibold; italic keeps it semibold.
    expect(look(svgRows(tree, TREE_ROWS).get("Business")!.labels[0]!)).toEqual(["600", null, TBL.color.text]);
    const italicNested = svgRows({ ...tree, row_styles: { Business: "italic" } }, TREE_ROWS).get("Business")!;
    expect([...italicNested.labels, ...italicNested.values].map(look)).toEqual(Array(2).fill(["600", "italic", TBL.color.text]));
    // Live, the structural class and the style class sit together.
    const trs = liveRows(spec, TREE_ROWS);
    expect(trs.get("Total")!.classList.contains("tbl-tree-top-parent")).toBe(true);
    expect(cellClasses(trs.get("Total")!)).toEqual([["is-style-italic"], ["is-style-italic"]]);
    expect(cellClasses(trs.get("Business")!)).toEqual([["is-style-bold"], ["is-style-bold"]]);
  });

  it("emphasis_rows keeps its tint and sign colour keeps its colour on a styled row", () => {
    const spec: TableSpec = { ...base, sign_color: true, emphasis_rows: ["Memo"], row_styles: { Memo: "italic", Total: "bold" } };
    const rows = svgRows(spec, [L("Memo", "2021", "5"), L("Total", "2021", "-5")]);
    const memo = rows.get("Memo")!;
    expect(memo.tints.length).toBe(2);
    expect(look(memo.labels[0]!)).toEqual(["700", "italic", TBL.color.text]);
    const unstyled = svgRows({ ...spec, row_styles: undefined }, [L("Memo", "2021", "5"), L("Total", "2021", "-5")]);
    expect(rows.get("Total")!.values[0]!.getAttribute("fill")).toBe(unstyled.get("Total")!.values[0]!.getAttribute("fill"));
    expect(rows.get("Total")!.values[0]!.getAttribute("fill")).not.toBe(TBL.color.text);
    expect(cellClasses(liveRows(spec, [L("Memo", "2021", "5")]).get("Memo")!))
      .toEqual([["is-emphasis", "is-style-italic"], ["is-emphasis", "is-style-italic"]]);
  });

  it("applies to every row with that label in a multi-group table", () => {
    const spec: TableSpec = { ...base, stub: ["grp", { label: "row" }], row_styles: { Total: "bold" } };
    const data = [["G1", "A"], ["G1", "Total"], ["G2", "B"], ["G2", "Total"]]
      .map(([grp, row]) => ({ grp, row, year: "2021", value: "1" }) as unknown as TidyRow);
    const container = document.createElement("div");
    mountTable(container, { spec, rows: data });
    const trs = Array.from(container.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row]"));
    expect(trs.map((tr) => [tr.getAttribute("data-row"), cellClasses(tr)[0]])).toEqual([
      ["A", []], ["Total", ["is-style-bold"]], ["B", []], ["Total", ["is-style-bold"]],
    ]);
    const svg = buildTableExportSvg(spec, data);
    const weights = Array.from(svg.querySelectorAll("g.tbl-table-row")).map((g) =>
      [Array.from(g.children).find((c) => c.tagName === "text")!.textContent, Array.from(g.children).find((c) => c.tagName === "text")!.getAttribute("font-weight")]);
    expect(weights).toEqual([["A", "400"], ["Total", "700"], ["B", "400"], ["Total", "700"]]);
  });
});

describe("row_styles: no-ops and validation", () => {
  it("is keyed by the raw CSV label, not a row_labels display label", () => {
    const relabel = { Total: "Grand total" };
    const byRaw = liveRows({ ...base, row_labels: relabel, row_styles: { Total: "bold" } }, ROWS);
    expect(cellClasses(byRaw.get("Grand total")!)[0]).toEqual(["is-style-bold"]);
    const byDisplay = liveRows({ ...base, row_labels: relabel, row_styles: { "Grand total": "bold" } }, ROWS);
    expect(cellClasses(byDisplay.get("Grand total")!)[0]).toEqual([]);
  });

  it("a key not in the data changes nothing, live or in the PNG", () => {
    const spec: TableSpec = { ...base, row_styles: { Nowhere: "bold" } };
    expect(liveHtml(spec, ROWS)).toBe(liveHtml(base, ROWS));
    expect(buildTableExportSvg(spec, ROWS).outerHTML).toBe(buildTableExportSvg(base, ROWS).outerHTML);
  });

  it("accepts the three styles and rejects any other value", () => {
    expect(validateTableSpec(styledSpec)).toEqual({ valid: true, errors: [] });
    const bad = validateTableSpec({ ...base, row_styles: { Memo: "underline" } });
    expect(bad.valid).toBe(false);
    expect(bad.errors.join("\n")).toMatch(/row_styles\/Memo/);
    expect(validateTableSpec({ ...base, row_styles: ["Memo"] }).valid).toBe(false);
  });
});

describe("row_styles: layout", () => {
  const weighted = (s: string, px: number, w: number) => s.length * px * 0.6 * (w > 500 ? 1.5 : 1);

  it("measures a bold row's label at the bold weight and every other row's as before", () => {
    const seen: Array<[string, number]> = [];
    const measureText = (s: string, px: number, w: number) => {
      if (px === 13) seen.push([s, w]);
      return weighted(s, px, w);
    };
    layoutTable(buildTableModel(styledSpec, ROWS), { measureText });
    const weights = (label: string) => [...new Set(seen.filter(([s]) => s === label).map(([, w]) => w))];
    expect(weights("Total")).toEqual([800]);
    expect(weights("Both")).toEqual([800]);
    expect(weights("Memo")).toEqual([400]);
    expect(weights("Plain")).toEqual([400]);
  });

  it("a bold label widens an auto-sized stub, and its widest word floors a wrapping stub", () => {
    const spec: TableSpec = { ...base, row_styles: { "Total income": "bold" } };
    const rows = [L("Total income", "2021", "1"), L("A", "2021", "1")];
    const layout = layoutTable(buildTableModel(spec, rows), { measureText: weighted });
    expect(layout.stubWidth).toBeCloseTo(weighted("Total income", 13, 800) + 16, 6);
    const wrapped = layoutTable(buildTableModel(spec, rows), { measureText: weighted, stubWrap: true });
    expect(wrapped.stubWidth).toBeCloseTo(weighted("income", 13, 800) + 16, 6);
    // Unstyled, the same label measures at the body weight.
    expect(layoutTable(buildTableModel(base, rows), { measureText: weighted }).stubWidth)
      .toBeCloseTo(weighted("Total income", 13, 400) + 16, 6);
  });

  it("a bold row's wrapping values floor a capped column at the bold weight", () => {
    const rows = [L("A", "2021", "Superlongword")];
    const capped = (styles?: TableSpec["row_styles"]) =>
      layoutTable(buildTableModel({ ...base, column_width: 10, ...(styles ? { row_styles: styles } : {}) }, rows), {
        measureText: weighted, columnWidth: 10,
      }).rows.find((e) => "row" in e)!.cellRects[0]!.w;
    expect(capped({ A: "bold" })).toBe(Math.ceil(weighted("Superlongword", 13, 800)) + 16);
    expect(capped({ A: "italic" })).toBe(Math.ceil(weighted("Superlongword", 13, 500)) + 16);
    expect(capped()).toBe(Math.ceil(weighted("Superlongword", 13, 500)) + 16);
    // A column_wrap number column floors the same way.
    const num = [L("A", "2021", "1234567890")];
    const wrapCol = (spec: TableSpec) => layoutTable(buildTableModel(spec, num), {
      measureText: byWeight, columnWidth: 10, columnWrap: true,
    }).rows.find((e) => "row" in e)!.cellRects[0]!.w;
    expect(wrapCol({ ...base, row_styles: { A: "bold-italic" } })).toBe(Math.ceil(byWeight("1234567890", 13, 800)) + 16);
    expect(wrapCol(base)).toBe(Math.ceil(byWeight("1234567890", 13, 500)) + 16);
  });

  // Width proportional to weight, so 800 measures twice 400: wider than the 16 px cell padding.
  const byWeight = (s: string, px: number, w: number) => s.length * px * 0.6 * (w / 400);
  const colWidth = (spec: TableSpec, rows: TidyRow[], opts: Record<string, unknown> = {}) =>
    layoutTable(buildTableModel(spec, rows), { measureText: byWeight, ...opts }).rows.find((e) => "row" in e)!.cellRects[0]!.w;

  it("a bold row's value sets its column's natural width at the bold weight", () => {
    const rows = [L("A", "2021", "1234567890"), L("B", "2021", "1")];
    expect(colWidth({ ...base, row_styles: { A: "bold" } }, rows)).toBeCloseTo(byWeight("1234567890", 13, 800) + 16, 6);
    expect(colWidth({ ...base, row_styles: { A: "italic" } }, rows)).toBeCloseTo(byWeight("1234567890", 13, 400) + 16, 6);
    // Unchanged without row_styles, emphasis_rows included.
    expect(colWidth(base, rows)).toBeCloseTo(byWeight("1234567890", 13, 400) + 16, 6);
    expect(colWidth({ ...base, emphasis_rows: ["A"] }, rows)).toBeCloseTo(byWeight("1234567890", 13, 400) + 16, 6);
  });

  it("a bold row's text cell wraps at the bold width", () => {
    // 100 px column, 84 px for text: "aaaa bbbb" fits at 400 (70.2 px), not at 800 (140.4 px).
    const rows = [L("A", "2021", "aaaa bbbb")];
    const lines = (spec: TableSpec) => {
      const entry = layoutTable(buildTableModel(spec, rows), { measureText: byWeight, columnWidth: 100 })
        .rows.find((e) => "row" in e)! as { cellLines?: (string[] | undefined)[] };
      return entry.cellLines?.[0];
    };
    expect(lines({ ...base, row_styles: { A: "bold" } })).toEqual(["aaaa", "bbbb"]);
    expect(lines({ ...base, row_styles: { A: "italic" } })).toBeUndefined();
    expect(lines(base)).toBeUndefined();
  });
});
