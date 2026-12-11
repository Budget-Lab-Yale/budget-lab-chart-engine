// @vitest-environment jsdom
// `cell_hover_column` on tap and keyboard focus: a card holding the hover text opens at the cell
// (mount.ts attachCellTips), one at a time, and closes on a tap elsewhere, Escape, or blur. A mouse
// press does not open it (the mouse has the native title). Live only: the PNG draws no hover text.
// Chromium evidence (look and position) is in table-notes-b.browser.test.ts.
import { describe, it, expect, afterEach, vi } from "vitest";
import { mountTable } from "../src/table/mount";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

const SPEC: TableSpec = {
  title: "T", data: "x.csv", stub: [{ label: "row" }], header: ["year"], value: "value", cell_hover_column: "hover",
};
const L = (row: string, year: string, value: string, hover = "", section = "P"): TidyRow =>
  ({ row, year, value, hover, section }) as unknown as TidyRow;
const ROWS: TidyRow[] = [
  L("Total", "FY2022", "1000"), L("Total", "FY2023", "1100", "FY2009 book: 2,677,235"),
  L("Part A", "FY2022", "400", "Revised in 2011"), L("Part A", "FY2023", "450"),
];

const teardowns: Array<() => void> = [];
afterEach(() => { while (teardowns.length) teardowns.pop()!(); });

function mount(spec: TableSpec = SPEC, rows: TidyRow[] = ROWS): HTMLElement {
  const c = document.createElement("div");
  document.body.appendChild(c);
  teardowns.push(mountTable(c, { spec, rows }), () => c.remove());
  return c;
}
const cell = (c: HTMLElement, row: string, year: string) =>
  c.querySelector<HTMLElement>(`tbody tr[data-row="${row}"] td[data-col="${year}"]`)!;
const tips = () => [...document.body.querySelectorAll<HTMLElement>(":scope > .tbl-table-cell-tip")];
const shown = () => tips().filter((t) => !t.hidden);
function press(target: Element, pointerType: string): void {
  const e = new MouseEvent("pointerdown", { bubbles: true, composed: true });
  Object.defineProperty(e, "pointerType", { value: pointerType });
  target.dispatchEvent(e);
}
const tap = (target: HTMLElement) => { press(target, "touch"); target.click(); };
const key = (k: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

describe("cell hover card on tap and keyboard focus", () => {
  it("keyboard focus opens a card with the hover text, in the chart hover card's class", () => {
    const c = mount();
    expect(tips()).toHaveLength(0);
    key("Tab");
    cell(c, "Total", "FY2023").focus();
    expect(shown()).toHaveLength(1);
    const tip = shown()[0]!;
    expect(tip.textContent).toBe("FY2009 book: 2,677,235");
    expect(tip.classList.contains("tbl-tooltip")).toBe(true);
    expect(tip.getAttribute("aria-hidden")).toBe("true");
  });

  it("Escape closes it", () => {
    const c = mount();
    cell(c, "Total", "FY2023").focus();
    expect(shown()).toHaveLength(1);
    key("Escape");
    expect(shown()).toHaveLength(0);
  });

  it("focus leaving the cell closes it; focus on the next hover cell moves it there", () => {
    const c = mount();
    cell(c, "Total", "FY2023").focus();
    cell(c, "Part A", "FY2022").focus();
    expect(shown()).toHaveLength(1);
    expect(shown()[0]!.textContent).toBe("Revised in 2011");
    cell(c, "Part A", "FY2022").blur();
    expect(shown()).toHaveLength(0);
  });

  it("a tap opens it, a tap on another cell moves it, and a tap elsewhere closes it", () => {
    const c = mount();
    tap(cell(c, "Total", "FY2023"));
    expect(shown().map((t) => t.textContent)).toEqual(["FY2009 book: 2,677,235"]);
    tap(cell(c, "Part A", "FY2022"));
    expect(shown().map((t) => t.textContent)).toEqual(["Revised in 2011"]);
    expect(tips()).toHaveLength(1);
    press(document.body, "touch");
    expect(shown()).toHaveLength(0);
  });

  it("a tap on a cell without hover text opens nothing", () => {
    const c = mount();
    tap(cell(c, "Part A", "FY2023"));
    expect(shown()).toHaveLength(0);
  });

  it("a mouse press does not open it (the mouse has the title)", () => {
    const c = mount();
    const td = cell(c, "Total", "FY2023");
    press(td, "mouse");
    td.focus();
    td.click();
    expect(shown()).toHaveLength(0);
  });

  it("one at a time across tables: a tap in another table closes the first card", () => {
    const a = mount();
    const b = mount();
    tap(cell(a, "Total", "FY2023"));
    tap(cell(b, "Part A", "FY2022"));
    expect(shown().map((t) => t.textContent)).toEqual(["Revised in 2011"]);
  });

  it("works on every pane of a multi-pane table", () => {
    const rows = [...ROWS, ...ROWS.map((r) => ({ ...r, section: "Q", hover: r.hover ? `${r.hover} (Q)` : "" }))] as TidyRow[];
    const c = mount({ ...SPEC, pane: "section" }, rows);
    const panes = c.querySelectorAll("table");
    expect(panes).toHaveLength(2);
    tap(panes[1]!.querySelector<HTMLElement>('tbody tr[data-row="Total"] td[data-col="FY2023"]')!);
    expect(shown().map((t) => t.textContent)).toEqual(["FY2009 book: 2,677,235 (Q)"]);
  });

  it("the teardown removes the card", () => {
    const c = mount();
    tap(cell(c, "Total", "FY2023"));
    expect(tips()).toHaveLength(1);
    teardowns.shift()!();
    expect(tips()).toHaveLength(0);
  });

  it("a table without cell_hover_column adds no listeners", () => {
    const spy = vi.spyOn(document, "addEventListener");
    try {
      const { cell_hover_column: _omit, ...plain } = SPEC;
      mount(plain);
      expect(spy.mock.calls.filter(([type]) => type === "pointerdown" || type === "keydown")).toHaveLength(0);
      spy.mockClear();
      mount();
      expect(spy.mock.calls.filter(([type]) => type === "pointerdown" || type === "keydown")).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("the PNG export draws no hover text", () => {
    const svg = buildTableExportSvg(SPEC, ROWS).outerHTML;
    expect(svg).not.toContain("FY2009 book");
    expect(svg).not.toContain("tbl-table-cell-tip");
  });
});
