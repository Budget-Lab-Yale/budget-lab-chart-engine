// @vitest-environment jsdom
//
// Tree mode (`stub_depth`, `stub_role`) in the table model and its validation.
//
// A depth column turns the stub into a tree drawn in data order: no group headings, no regrouping,
// level = depth. A role column marks `heading` rows (label only, empty cells) and `memo` rows
// (never a parent). Validation names the offending row so an author can find it.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel, treeNodes, type BodyRow, type TableModel } from "../../src/table/model";
import { layoutTable, layoutOptionsFromSpec } from "../../src/table/layout";
import { renderTableHtml } from "../../src/table/render-html";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { validateTableSpec, validateTableData } from "../../src/spec/table-validate";
import { mountTable } from "../../src/table/mount";
import { CHART_CSS } from "../../src/embed/styles";
import { TBL } from "../../src/engine/theme";
import { tokens } from "../../src/theme/tokens";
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

const tree: TableSpec = {
  title: "T", data: "d", value: "value",
  stub: [{ label: "row" }],
  header: ["year"],
  stub_depth: "depth",
  stub_role: "role",
  format: { default: { type: "number", decimals: 0 } },
};

/** One line: a row's value in one year. */
const L = (row: string, year: string, value: string, depth: string, role = "", extra: Record<string, string> = {}): TidyRow =>
  ({ row, year, value, depth, role, ...extra }) as unknown as TidyRow;

const rowsOf = (m: TableModel): BodyRow[] => m.body.flatMap((b) => (b.kind === "row" ? [b.row] : []));
const kinds = (m: TableModel): string[] => m.body.map((b) => b.kind);

/** Data validation of a spec that itself validates. */
function dataErrors(spec: TableSpec, rows: TidyRow[]): string[] {
  expect(validateTableSpec(spec)).toEqual({ valid: true, errors: [] });
  const r = validateTableData(spec, rows);
  return r.valid ? [] : r.errors;
}

describe("treeNodes", () => {
  it("marks parents, headings and memos", () => {
    const nodes = treeNodes([
      { depth: 0, role: "" }, { depth: 1, role: "" }, { depth: 1, role: "" }, { depth: 2, role: "" },
      { depth: 0, role: "memo" }, { depth: 0, role: "heading" }, { depth: 1, role: "" },
    ]);
    expect(nodes.map((n) => n.parent)).toEqual([true, false, true, false, false, true, false]);
    expect(nodes.map((n) => n.memo)).toEqual([false, false, false, false, true, false, false]);
    expect(nodes.map((n) => n.heading)).toEqual([false, false, false, false, false, true, false]);
    expect(nodes.map((n) => n.depth)).toEqual([0, 1, 1, 2, 0, 0, 1]);
  });

  it("skips memos when finding a parent, and a memo is never one", () => {
    // Total's next non-memo row is deeper, so Total is a parent though a memo sits between them.
    // The memo itself is followed by a deeper row and is still not a parent.
    const nodes = treeNodes([{ depth: 0, role: "" }, { depth: 0, role: "memo" }, { depth: 1, role: "" }]);
    expect(nodes.map((n) => n.parent)).toEqual([true, false, false]);
  });

  it("a heading with no deeper row after it is still a parent", () => {
    expect(treeNodes([{ depth: 0, role: "heading" }, { depth: 0, role: "" }]).map((n) => n.parent)).toEqual([true, false]);
  });
});

describe("the tree model", () => {
  it("rows draw in data order", () => {
    const m = buildTableModel(tree, [L("C", "2021", "1", "0"), L("A", "2021", "2", "1"), L("B", "2021", "3", "1")]);
    expect(kinds(m)).toEqual(["row", "row", "row"]);
    expect(rowsOf(m).map((r) => [r.label, r.level])).toEqual([["C", 0], ["A", 1], ["B", 1]]);
    expect(rowsOf(m).map((r) => r.tree)).toEqual([
      { depth: 0, parent: true, heading: false, memo: false },
      { depth: 1, parent: false, heading: false, memo: false },
      { depth: 1, parent: false, heading: false, memo: false },
    ]);
  });

  it("a memo after the parts stays after them", () => {
    const m = buildTableModel(tree, [
      L("Total", "2021", "10", "0"), L("Wages", "2021", "6", "1"), L("Business", "2021", "4", "1"),
      L("Sole", "2021", "4", "2"), L("Memo", "2021", "1", "0", "memo"),
    ]);
    const rows = rowsOf(m);
    expect(rows.map((r) => r.label)).toEqual(["Total", "Wages", "Business", "Sole", "Memo"]);
    expect(rows.map((r) => r.level)).toEqual([0, 1, 1, 2, 0]);
    expect(rows.map((r) => r.tree!.parent)).toEqual([true, false, true, false, false]);
    expect(rows[4]!.tree).toEqual({ depth: 0, parent: false, heading: false, memo: true });
  });

  it("heading cells are empty", () => {
    const spec: TableSpec = { ...tree, footnote_column: "fn" };
    const m = buildTableModel(spec, [
      // The heading has a line for 2021 only (with a footnote marker); 2022 and 2023 are absent.
      L("Income", "2021", "", "0", "heading", { fn: "1" }),
      L("A", "2021", "1", "1", "", { fn: "" }), L("A", "2022", "2", "1", "", { fn: "" }), L("A", "2023", "3", "1", "", { fn: "" }),
    ]);
    const [heading, a] = rowsOf(m);
    expect(m.leaves.map((l) => l.key)).toEqual(["2021", "2022", "2023"]);
    expect(heading!.cells.map((c) => c.text)).toEqual(["", "", ""]);
    expect(heading!.cells).toEqual([{ value: null, text: "" }, { value: null, text: "" }, { value: null, text: "" }]);
    expect(heading!.tree).toEqual({ depth: 0, parent: true, heading: true, memo: false });
    expect(a!.cells.map((c) => c.text)).toEqual(["1", "2", "3"]);

    // Live: the heading's cells hold no text and no footnote marker.
    const layout = layoutTable(m, { measureText: (s: string) => s.length * 7, ...layoutOptionsFromSpec(spec) });
    const table = renderTableHtml(m, layout, document, spec);
    const cellsOf = (label: string) => Array.from(table.querySelector(`tr[data-row="${label}"]`)!.querySelectorAll("td"));
    expect(cellsOf("Income").map((td) => td.textContent)).toEqual(["", "", ""]);
    expect(cellsOf("A").map((td) => td.textContent)).toEqual(["1", "2", "3"]);

    // PNG export: the same.
    const svg = buildTableExportSvg(spec, [
      L("Income", "2021", "", "0", "heading", { fn: "1" }),
      L("A", "2021", "1", "1", "", { fn: "" }), L("A", "2022", "2", "1", "", { fn: "" }), L("A", "2023", "3", "1", "", { fn: "" }),
    ]);
    const svgRows = Array.from(svg.querySelectorAll("g.tbl-table-row"));
    const svgCells = (i: number) => Array.from(svgRows[i]!.querySelectorAll("g.tbl-table-cell")).map((g) => g.textContent);
    expect(svgRows.map((g) => g.querySelector("text")!.textContent)).toEqual(["Income", "A"]);
    expect(svgCells(0)).toEqual(["", "", ""]);
    expect(svgCells(1)).toEqual(["1", "2", "3"]);
  });

  it("a heading in emphasis_rows is tinted across the whole row", () => {
    const spec: TableSpec = { ...tree, emphasis_rows: ["Income"] };
    const rows = [L("Income", "2021", "", "0", "heading"), L("A", "2021", "1", "1"), L("A", "2022", "2", "1")];
    const m = buildTableModel(spec, rows);
    const heading = rowsOf(m)[0]!;
    expect(heading.emphasis).toBe(true);
    expect(heading.cells).toEqual([{ value: null, text: "", emphasis: true }, { value: null, text: "", emphasis: true }]);

    // Live: every value cell carries the tint class, as the stub does.
    const layout = layoutTable(m, { measureText: (s: string) => s.length * 7, ...layoutOptionsFromSpec(spec) });
    const table = renderTableHtml(m, layout, document, spec);
    const tds = Array.from(table.querySelector('tr[data-row="Income"]')!.querySelectorAll("td"));
    expect(tds.map((td) => td.classList.contains("is-emphasis"))).toEqual([true, true]);

    // PNG export: each value cell draws its tint rect.
    const row = buildTableExportSvg(spec, rows).querySelectorAll("g.tbl-table-row")[0]!;
    const cells = Array.from(row.querySelectorAll("g.tbl-table-cell"));
    expect(cells.map((g) => g.querySelectorAll("rect.tbl-table-cell-emph").length)).toEqual([1, 1]);
  });

  it("group columns do not regroup the rows", () => {
    // Main's grouped stub would gather All's rows together (Total, Memo, then Field's); a tree keeps
    // the memo after the Field block, where the data put it.
    const spec: TableSpec = { ...tree, stub: ["blk", { label: "row" }] };
    const B = (blk: string, row: string, value: string, depth: string, role = ""): TidyRow =>
      ({ blk, row, year: "2021", value, depth, role }) as unknown as TidyRow;
    const rows = [
      B("All", "Total", "30", "0"),
      B("Field", "Field", "", "1", "heading"),
      B("Field", "Returns", "10", "2"),
      B("All", "Memo", "5", "0", "memo"),
    ];
    expect(dataErrors(spec, rows)).toEqual([]);
    const m = buildTableModel(spec, rows);
    expect(kinds(m)).toEqual(["row", "row", "row", "row"]);
    expect(rowsOf(m).map((r) => [r.label, r.level])).toEqual([["Total", 0], ["Field", 1], ["Returns", 2], ["Memo", 0]]);
  });

  it("repeated labels under different group paths stay separate rows", () => {
    const spec: TableSpec = { ...tree, stub: ["blk", { label: "row" }] };
    const B = (blk: string, row: string, value: string, depth: string, role = ""): TidyRow =>
      ({ blk, row, year: "2021", value, depth, role }) as unknown as TidyRow;
    const rows = [
      B("All", "Total examined", "30", "0"),
      B("Field", "Field", "", "1", "heading"),
      B("Field", "Returns examined", "10", "2"),
      B("Corr", "Corr", "", "1", "heading"),
      B("Corr", "Returns examined", "20", "2"),
    ];
    expect(dataErrors(spec, rows)).toEqual([]);
    const m = buildTableModel(spec, rows);
    expect(kinds(m)).toEqual(["row", "row", "row", "row", "row"]);
    expect(rowsOf(m).map((r) => [r.label, r.level, r.cells[0]!.text])).toEqual([
      ["Total examined", 0, "30"], ["Field", 1, ""], ["Returns examined", 2, "10"],
      ["Corr", 1, ""], ["Returns examined", 2, "20"],
    ]);
    expect(rowsOf(m).map((r) => r.stubPath)).toEqual([
      ["All", "Total examined"], ["Field", "Field"], ["Field", "Returns examined"], ["Corr", "Corr"], ["Corr", "Returns examined"],
    ]);
  });

  it("group columns still scope format.groups", () => {
    const spec: TableSpec = {
      ...tree, stub: ["blk", { label: "row" }],
      format: { default: { type: "number", decimals: 0 }, groups: { Corr: { decimals: 2 } } },
    };
    const B = (blk: string, row: string, value: string, depth: string): TidyRow =>
      ({ blk, row, year: "2021", value, depth, role: "" }) as unknown as TidyRow;
    const m = buildTableModel(spec, [B("Field", "Total", "1", "0"), B("Corr", "Total", "1", "0")]);
    expect(rowsOf(m).map((r) => r.cells[0]!.text)).toEqual(["1", "1.00"]);
  });

  it("a note-only cell on a parent keeps it a parent with values", () => {
    const spec: TableSpec = { ...tree, footnote_column: "fn" };
    const m = buildTableModel(spec, [
      L("Total", "2021", "", "0", "", { fn: "1" }), L("Total", "2022", "7", "0", "", { fn: "" }),
      L("A", "2021", "3", "1", "", { fn: "" }), L("A", "2022", "4", "1", "", { fn: "" }),
    ]);
    const total = rowsOf(m)[0]!;
    expect(total.tree).toEqual({ depth: 0, parent: true, heading: false, memo: false });
    expect(total.cells[0]!.footnote).toBe("1");
    expect(total.cells[0]!.value).toBeNull();
    expect(total.cells[1]!.text).toBe("7");
  });

  it("depth and role are read from a row's first line", () => {
    const m = buildTableModel(tree, [
      L("Total", "2021", "1", "0"), L("Total", "2022", "1", "1", "memo"), L("A", "2021", "2", "1"), L("A", "2022", "2", "0", "heading"),
    ]);
    expect(rowsOf(m).map((r) => [r.level, r.tree!.parent, r.tree!.heading])).toEqual([[0, true, false], [1, false, false]]);
  });

  it("each pane is its own tree", () => {
    const spec: TableSpec = { ...tree, pane: "pane" };
    const P = (pane: string, row: string, depth: string): TidyRow =>
      ({ pane, row, year: "2021", value: "1", depth, role: "" }) as unknown as TidyRow;
    const rows = [P("X", "Total", "0"), P("X", "A", "1"), P("X", "Deep", "2"), P("Y", "Total", "0"), P("Y", "B", "1")];
    expect(dataErrors(spec, rows)).toEqual([]);
    const y = buildTableModel(spec, rows.filter((r) => (r as unknown as { pane: string }).pane === "Y"));
    expect(rowsOf(y).map((r) => [r.label, r.level, r.tree!.parent])).toEqual([["Total", 0, true], ["B", 1, false]]);
  });
});

describe("without stub_depth the model is unchanged", () => {
  it("a two-level grouped table gathers groups and draws a blank group's heading", () => {
    // main's behaviour (e313181): rows are gathered by group in first-seen order, every group level
    // emits a heading on first appearance, and a blank group value draws a heading with empty text.
    const spec: TableSpec = {
      title: "T", data: "d", value: "value",
      stub: ["sect", "grp", { label: "row" }],
      header: ["year"],
      format: { default: { type: "number", decimals: 0 } },
    };
    const S = (sect: string, grp: string, row: string): TidyRow =>
      ({ sect, grp, row, year: "2021", value: "1", depth: "5", role: "memo" }) as unknown as TidyRow;
    const m = buildTableModel(spec, [
      S("S1", "G1", "a"), S("S2", "G2", "d"), S("S1", "G1", "b"), S("S1", "", "c"),
    ]);
    expect(m.body.map((b) => (b.kind === "group" ? ["group", b.group.label, b.group.level] : ["row", b.row.label, b.row.level])))
      .toEqual([
        ["group", "S1", 0], ["group", "G1", 1], ["row", "a", 2], ["row", "b", 2],
        ["group", "", 1], ["row", "c", 2],
        ["group", "S2", 0], ["group", "G2", 1], ["row", "d", 2],
      ]);
    expect(rowsOf(m).every((r) => !("tree" in r))).toBe(true);
  });
});

describe("nested group headings", () => {
  // The cell's CSS padding (8px) is the base and the inner block adds one step per level, so the live
  // label lands at 8 + level * 14, where the PNG draws it. Chromium geometry, sticky and collapsible
  // included: test/table/group-indent-live.test.ts.
  const spec: TableSpec = {
    title: "T", data: "d", value: "value", stub: ["a", "b", { label: "row" }], header: ["year"],
    format: { default: { type: "number", decimals: 0 } },
  };
  const rows = [["A1", "B1", "r1"], ["A2", "B2", "r2"]]
    .map(([a, b, row]) => ({ a, b, row, year: "2021", value: "1" }) as unknown as TidyRow);

  it("indent one step per level on the live inner block and in the PNG; level 0 is unchanged", () => {
    for (const s of [spec, { ...spec, collapsible: {} }]) {
      const container = document.createElement("div");
      mountTable(container, { spec: s, rows });
      const live = Array.from(container.querySelectorAll("tr.tbl-table-group")).map((tr) => {
        const inner = tr.querySelector<HTMLElement>(".tbl-table-group-inner")!;
        return [tr.getAttribute("data-level"), inner.style.paddingLeft, inner.getAttribute("style")];
      });
      expect(live).toEqual([["0", "", null], ["1", "14px", "padding-left: 14px;"], ["0", "", null], ["1", "14px", "padding-left: 14px;"]]);
      // PNG: the label (or, collapsible, the caret that leads it) at PAD_X + level * 14.
      const svg = buildTableExportSvg(s, rows);
      const png = Array.from(svg.querySelectorAll("g.tbl-table-group")).map((g) => {
        const caret = g.querySelector("path.tbl-table-caret");
        return caret ? Number(/^M ([\d.]+)/.exec(caret.getAttribute("d")!)![1]) : Number(g.querySelector("text")!.getAttribute("x"));
      });
      expect(png).toEqual([8, 22, 8, 22]);
    }
  });
});

describe("tree validation", () => {
  const good = [L("Total", "2021", "3", "0"), L("A", "2021", "1", "1"), L("B", "2021", "2", "1")];

  it("accepts a well-formed tree", () => {
    expect(dataErrors(tree, good)).toEqual([]);
    const { stub_role: _r, ...depthOnly } = tree;
    const noRole = good.map((r) => { const { role: _x, ...rest } = r as unknown as Record<string, string>; return rest as unknown as TidyRow; });
    expect(dataErrors(depthOnly, noRole)).toEqual([]);
  });

  it("measures a jump from the previous non-memo row", () => {
    // B (depth 2) follows A (depth 1); the depth-0 memo between them does not count.
    const rows = [L("Total", "2021", "3", "0"), L("A", "2021", "1", "1"), L("M", "2021", "1", "0", "memo"), L("B", "2021", "1", "2")];
    expect(dataErrors(tree, rows)).toEqual([]);
  });

  const cases: Array<[string, TableSpec, TidyRow[], RegExp]> = [
    ["missing depth column", { ...tree, stub_depth: "lvl" }, good, /stub_depth.*"lvl"/],
    ["missing role column", { ...tree, stub_role: "kind" }, good, /stub_role.*"kind"/],
    ["depth 1.5", tree, [L("Total", "2021", "3", "0"), L("A", "2021", "1", "1.5")], /row "A".*"1\.5"/],
    ["negative depth", tree, [L("Total", "2021", "3", "0"), L("A", "2021", "1", "-1")], /row "A".*"-1"/],
    ["blank depth", tree, [L("Total", "2021", "3", "0"), L("A", "2021", "1", "")], /row "A".*depth/],
    ["role total", tree, [L("Total", "2021", "3", "0", "total")], /row "Total".*"total"/],
    ["first row depth 1", tree, [L("Total", "2021", "3", "1")], /row "Total".*depth 1.*0/],
    ["first non-memo row depth 1 after a memo", tree, [L("Memo", "2021", "3", "0", "memo"), L("A", "2021", "1", "1")], /row "A".*depth 1.*0/],
    ["a memo at depth 1 before any non-memo row", tree,
      [L("Memo", "2021", "3", "0", "memo"), L("Memo 2", "2021", "3", "1", "memo"), L("A", "2021", "1", "0")], /row "Memo 2".*depth 1.*0/],
    ["jump 0 to 2", tree, [L("Total", "2021", "3", "0"), L("Deep", "2021", "1", "2")], /row "Deep".*depth 2.*"Total".*depth 0/],
    ["lines disagree on depth", tree,
      [L("Total", "2021", "3", "0"), L("Total", "2022", "3", "0"), L("A", "2021", "1", "1"), L("A", "2022", "1", "2")],
      /row "A".*depth/],
    ["lines disagree on role", tree,
      [L("Total", "2021", "3", "0"), L("A", "2021", "1", "1"), L("A", "2022", "1", "1", "memo")],
      /row "A".*role/],
    ["heading with a value", tree, [L("Total", "2021", "5", "0", "heading"), L("A", "2021", "1", "1")], /row "Total".*heading.*"5"/],
  ];
  for (const [name, spec, rows, re] of cases) {
    it(`rejects: ${name}`, () => {
      const errors = dataErrors(spec, rows);
      expect(errors.length, JSON.stringify(errors)).toBeGreaterThan(0);
      expect(errors.join("\n")).toMatch(re);
    });
  }

  it("an invalid depth does not cascade into the rows after it", () => {
    const errors = dataErrors(tree, [L("Total", "2021", "3", "x"), L("A", "2021", "1", "1")]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/row "Total".*"x"/);
  });

  it("names a group path in the row when there are group columns", () => {
    const spec: TableSpec = { ...tree, stub: ["blk", { label: "row" }] };
    const rows = [{ blk: "All", row: "Total", year: "2021", value: "1", depth: "0", role: "" },
      { blk: "Corr", row: "Returns examined", year: "2021", value: "1", depth: "x", role: "" }] as unknown as TidyRow[];
    expect(dataErrors(spec, rows).join("\n")).toMatch(/row "Corr \/ Returns examined"/);
  });

  it("checks each pane's tree on its own", () => {
    const spec: TableSpec = { ...tree, pane: "pane" };
    const P = (pane: string, row: string, depth: string): TidyRow =>
      ({ pane, row, year: "2021", value: "1", depth, role: "" }) as unknown as TidyRow;
    const errors = dataErrors(spec, [P("X", "Total", "0"), P("Y", "A", "1")]);
    expect(errors.join("\n")).toMatch(/pane "Y".*row "A".*depth 1/);
    expect(errors.join("\n")).not.toMatch(/pane "X"/);
  });

  it("rejects stub_role without stub_depth", () => {
    const { stub_depth: _d, ...roleOnly } = tree;
    const r = validateTableSpec(roleOnly);
    expect(r.valid).toBe(false);
    expect(r.errors.join("\n")).toMatch(/stub_role.*stub_depth/);
  });

  for (const [field, value] of [
    ["group_order", ["G"]], ["row_order", ["A"]], ["group_notes", { G: "n" }], ["group_labels", { G: "g" }],
    ["collapsible", { default: "expanded" }],
  ] as const) {
    it(`rejects stub_depth with ${field}`, () => {
      const r = validateTableSpec({ ...tree, [field]: value });
      expect(r.valid).toBe(false);
      expect(r.errors.join("\n")).toMatch(new RegExp(`stub_depth.*${field}`));
      // The same field without stub_depth stays valid.
      const { stub_depth: _d, stub_role: _r, ...plain } = tree;
      expect(validateTableSpec({ ...plain, [field]: value })).toEqual({ valid: true, errors: [] });
    });
  }
});

describe("tree styles, live and PNG", () => {
  // Total and Other are top-level parents (Total is the first body row), Business a nested parent,
  // Wages / Sole / Part leaves, Memo a memo.
  const STRUCT: Array<[string, string, string]> = [
    ["Total", "0", ""], ["Wages", "1", ""], ["Business", "1", ""], ["Sole", "2", ""],
    ["Memo", "0", "memo"], ["Other", "0", ""], ["Part", "1", ""],
  ];
  const styled = (value = (i: number) => String(10 + i)): TidyRow[] =>
    STRUCT.flatMap(([row, depth, role], i) => [L(row, "2021", value(i), depth, role), L(row, "2022", value(i), depth, role)]);

  function liveRows(spec: TableSpec, rows: TidyRow[]): Map<string, HTMLTableRowElement> {
    const container = document.createElement("div");
    mountTable(container, { spec, rows });
    const trs = Array.from(container.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row]"));
    return new Map(trs.map((tr) => [tr.getAttribute("data-row")!, tr]));
  }

  /** Each exported body row by label: the stub <text>, the value <text>s, the rules it draws. */
  function svgRows(spec: TableSpec, rows: TidyRow[]) {
    const svg = buildTableExportSvg(spec, rows);
    const out = new Map<string, { label: Element; values: Element[]; lines: Element[] }>();
    for (const g of Array.from(svg.querySelectorAll("g.tbl-table-row"))) {
      const label = Array.from(g.children).find((c) => c.tagName === "text")!;
      const values = Array.from(g.querySelectorAll("g.tbl-table-cell > text"));
      const lines = Array.from(g.children).filter((c) => c.tagName === "line");
      out.set(label.textContent!, { label, values, lines });
    }
    const header = Array.from(svg.querySelectorAll("g.tbl-table-header > line")).at(-1)!;
    return { svg, rows: out, headerRuleY: Number(header.getAttribute("y1")) };
  }
  const style = (t: Element) => [t.getAttribute("font-weight"), t.getAttribute("fill")];
  const rules = (r: { lines: Element[] }) => r.lines.map((l) => l.getAttribute("stroke"));

  it("live rows carry their structural class", () => {
    const trs = liveRows(tree, styled());
    const classes = (label: string) => ["tbl-tree-top-parent", "tbl-tree-parent", "tbl-tree-heading"]
      .filter((c) => trs.get(label)!.classList.contains(c));
    expect(classes("Total")).toEqual(["tbl-tree-top-parent"]);
    expect(classes("Other")).toEqual(["tbl-tree-top-parent"]);
    expect(classes("Business")).toEqual(["tbl-tree-parent"]);
    for (const leaf of ["Wages", "Sole", "Memo", "Part"]) expect(classes(leaf)).toEqual([]);
  });

  it("a heading carries the heading class with its parent class", () => {
    const rows = [L("Income", "2021", "", "0", "heading"), L("Field", "2021", "", "1", "heading"), L("A", "2021", "1", "2")];
    const trs = liveRows(tree, rows);
    expect(Array.from(trs.get("Income")!.classList)).toEqual(["tbl-tree-top-parent", "tbl-tree-heading"]);
    expect(Array.from(trs.get("Field")!.classList)).toEqual(["tbl-tree-parent", "tbl-tree-heading"]);
    expect(trs.get("A")!.classList.length).toBe(0);
  });

  it("the stylesheet styles top parents as group headings, with no rule above the first row", () => {
    const css = CHART_CSS.replace(/\s+/g, " ");
    expect(css).toContain(
      ".tbl-table tbody tr.tbl-tree-top-parent th, .tbl-table tbody tr.tbl-tree-top-parent td { " +
        "font-weight: var(--tw-bold); color: var(--tbl-text-heading); border-top: 1px solid var(--tbl-border); padding-top: 14px; }",
    );
    expect(css).toContain(
      ".tbl-table tbody tr.tbl-tree-top-parent:first-child th, .tbl-table tbody tr.tbl-tree-top-parent:first-child td { " +
        "border-top: none; padding-top: 4px; }",
    );
    expect(css).toMatch(/\.tbl-table tbody tr\.tbl-tree-parent th, \.tbl-table tbody tr\.tbl-tree-parent td \{ font-weight: var\(--tw-semi\);/);
  });

  it("live and PNG indent tree rows one step per depth", () => {
    const trs = liveRows(tree, styled());
    const { rows } = svgRows(tree, styled());
    for (const [label, depth] of STRUCT) {
      expect(trs.get(label)!.querySelector("th")!.style.paddingLeft).toBe(`${8 + Number(depth) * 14}px`);
      expect(Number(rows.get(label)!.label.getAttribute("x"))).toBe(8 + Number(depth) * 14);
    }
  });

  it("the PNG draws a top parent as a group heading, a nested parent semibold, a leaf as body", () => {
    // The group label's own text options, from a grouped table.
    const grouped: TableSpec = { title: "T", data: "d", value: "value", stub: ["grp", { label: "row" }], header: ["year"] };
    const groupLabel = buildTableExportSvg(grouped, [{ grp: "G", row: "A", year: "2021", value: "1" }] as unknown as TidyRow[])
      .querySelector("g.tbl-table-group > text")!;
    expect(style(groupLabel)).toEqual(["700", TBL.color.heading]);

    const { rows } = svgRows(tree, styled());
    for (const top of ["Total", "Other"]) {
      const r = rows.get(top)!;
      expect(style(r.label)).toEqual(style(groupLabel));
      expect(r.values.map(style)).toEqual([style(groupLabel), style(groupLabel)]);
    }
    const business = rows.get("Business")!;
    expect(style(business.label)).toEqual(["600", TBL.color.text]);
    expect(business.values.map(style)).toEqual([["600", TBL.color.text], ["600", TBL.color.text]]);
    for (const leaf of ["Wages", "Sole", "Memo", "Part"]) {
      const r = rows.get(leaf)!;
      expect(style(r.label)).toEqual(["400", TBL.color.text]);
      expect(r.values.map(style)).toEqual([["400", TBL.color.text], ["400", TBL.color.text]]);
    }
  });

  it("the PNG rules off a later top parent with the group rule and gap, and not the first", () => {
    const { rows, headerRuleY } = svgRows(tree, styled());
    const other = rows.get("Other")!;
    // One group-tone rule at the top of Other; the memo above it draws no gridline (one rule there).
    expect(other.lines.filter((l) => l.getAttribute("stroke") === TBL.color.border)).toHaveLength(1);
    const rule = other.lines.find((l) => l.getAttribute("stroke") === TBL.color.border)!;
    expect(rule.getAttribute("y1")).toBe(rule.getAttribute("y2"));
    expect(rules(rows.get("Memo")!)).toEqual([]);
    // The label sits the group gap (14, less the row's 5 px pad) further down a normal 26 px row.
    expect(Number(other.label.getAttribute("y")) - Number(rule.getAttribute("y1"))).toBeCloseTo(9 + 13 + 13 / 3, 6);
    // The first body row: no rule above it, and the first group's 4 px pad (1 less than a row's).
    const total = rows.get("Total")!;
    expect(total.lines.filter((l) => l.getAttribute("stroke") === TBL.color.border)).toEqual([]);
    expect(Number(total.label.getAttribute("y")) - headerRuleY).toBeCloseTo(-1 + 13 + 13 / 3, 6);
    // Every other row keeps its gridline below and no rule above.
    for (const label of ["Wages", "Business", "Sole", "Part"]) {
      expect(rules(rows.get(label)!)).toEqual([TBL.color.gridline]);
    }
  });

  it("a heading top parent draws the same rule above its empty cells", () => {
    const rows = [L("A", "2021", "1", "0"), L("Income", "2021", "", "0", "heading"), L("B", "2021", "2", "1")];
    const { rows: drawn } = svgRows(tree, rows);
    const income = drawn.get("Income")!;
    const rule = income.lines.find((l) => l.getAttribute("stroke") === TBL.color.border)!;
    expect([rule.getAttribute("x1"), rule.getAttribute("x2")]).toEqual(["0", drawn.get("B")!.lines[0]!.getAttribute("x2")]);
    expect(style(income.label)).toEqual(["700", TBL.color.heading]);
    expect(income.values.map((t) => t.textContent)).toEqual([""]);
  });

  it("sign colour and emphasis_rows apply on parents as on any row", () => {
    const spec: TableSpec = { ...tree, sign_color: true, emphasis_rows: ["Business"] };
    const { rows } = svgRows(spec, styled((i) => (i === 0 ? "-10" : String(10 + i))));
    // Total's negative values keep the sign colour at the heading weight.
    expect(rows.get("Total")!.values.map(style)).toEqual([["700", tokens.categorical[4]!.base], ["700", tokens.categorical[4]!.base]]);
    expect(style(rows.get("Total")!.label)).toEqual(["700", TBL.color.heading]);
    // An emphasised nested parent is bold, as emphasis is on any row.
    expect(rows.get("Business")!.label.getAttribute("font-weight")).toBe("700");
    expect(rows.get("Business")!.values.map((t) => t.getAttribute("font-weight"))).toEqual(["700", "700"]);
  });

  it("layout gives top parents a top gap and measures each label at its drawn weight", () => {
    const seen: Array<[string, number]> = [];
    const measureText = (s: string, px: number, w: number) => {
      if (px === 13) seen.push([s, w]);
      return s.length * px * 0.6 * (w > 500 ? 1.5 : 1);
    };
    const m = buildTableModel(tree, styled());
    const layout = layoutTable(m, { measureText });
    const entry = (label: string) => layout.rows.find((e) => "row" in e && e.row.label === label)! as { rect: { h: number }; topGap?: number };
    expect([entry("Total").topGap, entry("Total").rect.h]).toEqual([4, 25]);
    expect([entry("Other").topGap, entry("Other").rect.h]).toEqual([14, 35]);
    for (const label of ["Wages", "Business", "Sole", "Memo", "Part"]) {
      expect([entry(label).topGap, entry(label).rect.h]).toEqual([undefined, 26]);
    }
    const weights = (label: string) => [...new Set(seen.filter(([s]) => s === label).map(([, w]) => w))];
    expect(weights("Total")).toEqual([800]);
    expect(weights("Business")).toEqual([700]);
    expect(weights("Wages")).toEqual([400]);
    expect(weights("Memo")).toEqual([400]);
  });

  it("a bold top-parent label widens an auto-sized stub", () => {
    const measureText = (s: string, px: number, w: number) => s.length * px * 0.6 * (w > 500 ? 1.5 : 1);
    const rows = [L("Total income", "2021", "1", "0"), L("Wages", "2021", "1", "1")];
    const layout = layoutTable(buildTableModel(tree, rows), { measureText });
    expect(layout.stubWidth).toBeCloseTo(measureText("Total income", 13, 800) + 16, 6);
    // Wrapping: the widest word is measured at its weight too.
    const wrapped = layoutTable(buildTableModel(tree, rows), { measureText, stubWrap: true });
    expect(wrapped.stubWidth).toBeCloseTo(measureText("income", 13, 800) + 16, 6);
  });

  it("emphasis_rows measurement is unchanged without stub_depth", () => {
    const { stub_depth: _d, stub_role: _r, ...plain } = tree;
    const spec: TableSpec = { ...plain, emphasis_rows: ["Total"] };
    const seen: number[] = [];
    const measureText = (s: string, px: number, w: number) => {
      if (s === "Total" && px === 13) seen.push(w);
      return s.length * px * 0.6;
    };
    const layout = layoutTable(buildTableModel(spec, [L("Total", "2021", "1", "0"), L("A", "2021", "1", "1")]), { measureText });
    expect([...new Set(seen)]).toEqual([400]);
    expect(layout.rows.every((e) => !("topGap" in e) || "group" in e)).toBe(true);
  });

  describe("parent values are measured at their live weight", () => {
    // Width proportional to weight, so a parent's 800 / 700 measure wider than the 16 px cell padding.
    const byWeight = (s: string, px: number, w: number) => s.length * px * 0.6 * (w / 400);
    /** Width of the one data column, and its first cell's wrapped lines, per row label. */
    function measured(rows: TidyRow[], opts: Record<string, unknown> = {}) {
      const layout = layoutTable(buildTableModel(tree, rows), { measureText: byWeight, ...opts });
      const entries = layout.rows.filter((e) => "row" in e) as Array<{ row: BodyRow; cellRects: { w: number }[]; cellLines?: (string[] | undefined)[] }>;
      return {
        width: entries[0]!.cellRects[0]!.w,
        lines: new Map(entries.map((e) => [e.row.label, e.cellLines?.[0]])),
      };
    }
    const BIG = "1234567890";

    it("a parent's value sets the column's natural width at its weight", () => {
      expect(measured([L("Total", "2021", BIG, "0"), L("A", "2021", "1", "1")]).width).toBeCloseTo(byWeight(BIG, 13, 800) + 16, 6);
      expect(measured([L("Total", "2021", "1", "0"), L("Mid", "2021", BIG, "1"), L("A", "2021", "1", "2")]).width)
        .toBeCloseTo(byWeight(BIG, 13, 700) + 16, 6);
      // A leaf's value stays at the body weight.
      expect(measured([L("Total", "2021", "1", "0"), L("A", "2021", BIG, "1")]).width).toBeCloseTo(byWeight(BIG, 13, 400) + 16, 6);
    });

    it("a parent's value floors a capped column_wrap column at its weight", () => {
      const opts = { columnWidth: 10, columnWrap: true };
      expect(measured([L("Total", "2021", BIG, "0"), L("A", "2021", "1", "1")], opts).width).toBe(Math.ceil(byWeight(BIG, 13, 800)) + 16);
      expect(measured([L("Total", "2021", "1", "0"), L("Mid", "2021", BIG, "1"), L("A", "2021", "1", "2")], opts).width)
        .toBe(Math.ceil(byWeight(BIG, 13, 700)) + 16);
      expect(measured([L("Total", "2021", "1", "0"), L("A", "2021", BIG, "1")], opts).width).toBe(Math.ceil(byWeight(BIG, 13, 500)) + 16);
    });

    it("a parent's text cell wraps at its weight", () => {
      // 100 px column, 84 px for text: "aaaa bbbb" is 70.2 px at 400, 122.85 at 700, 140.4 at 800.
      const rows = [L("Total", "2021", "aaaa bbbb", "0"), L("Mid", "2021", "aaaa bbbb", "1"), L("Leaf", "2021", "aaaa bbbb", "2")];
      const { lines } = measured(rows, { columnWidth: 100 });
      expect(lines.get("Total")).toEqual(["aaaa", "bbbb"]);
      expect(lines.get("Mid")).toEqual(["aaaa", "bbbb"]);
      expect(lines.get("Leaf")).toBeUndefined();
    });
  });
});
