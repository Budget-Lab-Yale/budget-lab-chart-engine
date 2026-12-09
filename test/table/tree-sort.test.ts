// @vitest-environment jsdom
// Live column sort on a row tree (`stub_depth`): each parent's children and the top-level rows sort
// by the clicked column, every row moving with its whole subtree, so a group never splits or mixes
// with another. A sibling set sorts only when every member has a value; a memo travels with the
// row it sits beside. The :first-child rule that drops a top parent's rule is checked in Chromium
// by test/table/tree-styles-live.test.ts; here, the DOM order it keys on.
import { describe, it, expect } from "vitest";
import { mountTable } from "../../src/table/mount";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

const SPEC: TableSpec = {
  title: "Tree", data: "inline", value: "value", stub: [{ label: "row" }], header: ["year"],
  stub_depth: "depth", stub_role: "role", sort: true,
  format: { default: { type: "number", decimals: 0 } },
};

/** [label, depth, role, 2023 value]. A 2024 column carries the negated value, so a test that sorts
 *  by 2023 also proves the sort reads the clicked column. */
type Line = [string, number, string, string];
function rows(lines: Line[]): TidyRow[] {
  return lines.flatMap(([row, depth, role, v]) => [
    { row, depth: String(depth), role, year: "2023", value: v },
    { row, depth: String(depth), role, year: "2024", value: v === "" ? "" : String(-Number(v)) },
  ] as unknown as TidyRow[]);
}

function mount(lines: Line[], spec: TableSpec = SPEC): HTMLTableElement {
  const container = document.createElement("div");
  mountTable(container, { spec, rows: rows(lines) });
  return container.querySelector("table.tbl-table") as HTMLTableElement;
}

const order = (table: HTMLTableElement): string[] =>
  Array.from(table.querySelector("tbody")!.children).map((tr) => tr.getAttribute("data-row") ?? "");

function header(table: HTMLTableElement, text: string): HTMLTableCellElement {
  return Array.from(table.querySelectorAll("thead th[data-col]"))
    .find((th) => th.textContent?.trim() === text) as HTMLTableCellElement;
}

const TOTALS: Line[] = [
  ["Total", 0, "", "10"], ["A", 1, "", "4"], ["B", 1, "", "6"], ["A2", 2, "", "1"],
  ["Memo", 0, "memo", "3"], ["Other", 0, "", "2"],
];

describe("tree sort — subtrees stay whole", () => {
  it("ascending sorts the top-level rows and each parent's children, subtrees moving whole", () => {
    const table = mount(TOTALS);
    header(table, "2023").click();
    expect(order(table)).toEqual(["Other", "Total", "A", "B", "A2", "Memo"]);
  });

  it("descending keeps the memo directly after its total's subtree", () => {
    const table = mount(TOTALS);
    const th = header(table, "2023");
    th.click();
    th.click();
    expect(order(table)).toEqual(["Total", "B", "A2", "A", "Memo", "Other"]);
  });

  it("sorts by the clicked column", () => {
    const table = mount(TOTALS);
    header(table, "2024").click(); // 2024 = -2023, so ascending 2024 is descending 2023
    expect(order(table)).toEqual(["Total", "B", "A2", "A", "Memo", "Other"]);
  });

  it("the third click restores data order", () => {
    const table = mount(TOTALS);
    const original = order(table);
    expect(original).toEqual(["Total", "A", "B", "A2", "Memo", "Other"]);
    const th = header(table, "2023");
    th.click();
    th.click();
    th.click();
    expect(order(table)).toEqual(original);
    expect(th.getAttribute("aria-sort")).toBeNull();
  });

  it("a set of heading siblings (no values) keeps its order; the rows under it still sort", () => {
    const table = mount([
      ["Exam", 0, "heading", ""], ["Field", 1, "heading", ""], ["r1", 2, "", "5"], ["r2", 2, "", "3"],
      ["Corr", 1, "heading", ""], ["r3", 2, "", "9"],
    ]);
    header(table, "2023").click();
    expect(order(table)).toEqual(["Exam", "Field", "r2", "r1", "Corr", "r3"]);
    header(table, "2023").click();
    expect(order(table)).toEqual(["Exam", "Field", "r1", "r2", "Corr", "r3"]);
  });

  it("a set that includes a heading or a blank value keeps data order; the rows under it still sort", () => {
    const table = mount([
      ["H", 0, "heading", ""], ["a", 1, "", "5"], ["b", 1, "", "2"],
      ["T", 0, "", "1"], ["c", 1, "", "4"], ["d", 1, "", ""], ["e", 1, "", "3"], ["c1", 2, "", "8"], ["c2", 2, "", "7"],
    ]);
    header(table, "2023").click();
    // Top level {H, T}: H has no value. T's children {c, d, e}: d is blank. Both keep data order.
    expect(order(table)).toEqual(["H", "b", "a", "T", "c", "d", "e", "c2", "c1"]);
  });

  it("a text or figure_marks cell keeps its sibling set in data order", () => {
    const lines: Line[] = [["T", 0, "", "1"], ["a", 1, "", "5"], ["b", 1, "", "n.a."], ["c", 1, "", "2"], ["U", 0, "", "0"]];
    const text = mount(lines);
    header(text, "2023").click();
    expect(order(text)).toEqual(["U", "T", "a", "b", "c"]);
    const marks = mount(lines, { ...SPEC, figure_marks: ["n.a."] });
    header(marks, "2023").click();
    expect(order(marks)).toEqual(["U", "T", "a", "b", "c"]);
  });

  it("a memo closes nothing: a deeper memo after a shallower one still travels with its own row", () => {
    // M (depth 0) belongs to A and N (depth 1) to B; M between them does not cut N off from B.
    const table = mount([
      ["A", 0, "", "5"], ["C", 1, "", "2"], ["B", 1, "", "4"], ["M", 0, "memo", "0"], ["N", 1, "memo", "0"], ["Z", 0, "", "1"],
    ]);
    const th = header(table, "2023");
    th.click();
    expect(order(table)).toEqual(["Z", "A", "C", "B", "N", "M"]);
    th.click();
    expect(order(table)).toEqual(["A", "B", "N", "C", "M", "Z"]);
  });

  it("a memo moves only with a row at its depth that no shallower row separates it from", () => {
    // M sits after Y at depth 1; the depth-1 row A above it belongs to X, so M has no such row and
    // stays under Y, where it is. It must not travel with A into X's group.
    const table = mount([
      ["X", 0, "", "5"], ["A", 1, "", "1"], ["Y", 0, "", "3"], ["M", 1, "memo", "0"],
    ]);
    header(table, "2023").click();
    expect(order(table)).toEqual(["Y", "M", "X", "A"]);
  });

  it("a memo above the first top-level row keeps its place", () => {
    const table = mount([["M", 0, "memo", "9"], ["A", 0, "", "5"], ["B", 0, "", "3"]]);
    const th = header(table, "2023");
    th.click();
    expect(order(table)).toEqual(["M", "B", "A"]);
    th.click();
    expect(order(table)).toEqual(["M", "A", "B"]);
  });

  it("a memo deeper than the row above it stays under that row and moves with it", () => {
    const table = mount([["A", 0, "", "5"], ["a1", 1, "", "2"], ["M", 2, "memo", "0"], ["a2", 1, "", "1"], ["B", 0, "", "3"]]);
    header(table, "2023").click();
    expect(order(table)).toEqual(["B", "A", "a2", "a1", "M"]);
  });

  it("the top parent drawn first follows DOM order after a sort", () => {
    const table = mount([["Total", 0, "", "10"], ["A", 1, "", "4"], ["Other", 0, "", "2"], ["B", 1, "", "1"]]);
    const firstTopParent = (): string | null =>
      table.querySelector("tbody tr.tbl-tree-top-parent:first-child")?.getAttribute("data-row") ?? null;
    expect(firstTopParent()).toBe("Total");
    header(table, "2023").click();
    expect(order(table)).toEqual(["Other", "B", "Total", "A"]);
    expect(firstTopParent()).toBe("Other");
  });

  it("each pane of a multi-pane table sorts its own tree", () => {
    const spec: TableSpec = { ...SPEC, pane: "pane" };
    const lines = (pane: string, a: string, b: string): TidyRow[] =>
      rows([["P", 0, "", a], ["c", 1, "", "1"], ["Q", 0, "", b], ["d", 1, "", "2"]])
        .map((r) => ({ ...r, pane }) as unknown as TidyRow);
    const container = document.createElement("div");
    mountTable(container, { spec, rows: [...lines("One", "5", "1"), ...lines("Two", "1", "5")] });
    const [t1, t2] = Array.from(container.querySelectorAll("table.tbl-table")) as HTMLTableElement[];
    header(t1!, "2023").click();
    header(t2!, "2023").click();
    expect(order(t1!)).toEqual(["Q", "d", "P", "c"]);
    expect(order(t2!)).toEqual(["P", "c", "Q", "d"]);
  });
});
