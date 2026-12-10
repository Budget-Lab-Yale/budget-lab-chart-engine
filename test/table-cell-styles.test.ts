// @vitest-environment jsdom
//
// Per-cell styles, hover text and decimals (`cell_style_column`, `cell_hover_column`,
// `cell_decimals_column`): the model, the live classes and attributes, the PNG export, and the data
// rules. The live cascade (italic, underline, fill) is checked in Chromium by
// test/table-cell-styles.browser.test.ts.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildTableModel } from "../src/table/model";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import { validateTableData } from "../src/spec/table-validate";
import { mountTable } from "../src/table/mount";
import { CHART_CSS } from "../src/embed/styles";
import { TBL } from "../src/engine/theme";
import { tokens } from "../src/theme/tokens";
import { CELL_FILLS } from "../src/table/cell-styles";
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

const BASE: TableSpec = {
  title: "T", data: "d", value: "value", stub: [{ label: "row" }], header: ["year"],
  format: { default: { type: "number", decimals: 0, thousands: true } },
};
const SPEC: TableSpec = { ...BASE, cell_style_column: "style", cell_hover_column: "hover", cell_decimals_column: "dec" };

const L = (row: string, year: string, value: string, style = "", hover = "", dec = ""): TidyRow =>
  ({ row, year, value, style, hover, dec }) as unknown as TidyRow;
// Data Book-shaped: a total, a figure the Budget Lab calculated (italic), one from a note's text
// (underline), a revised cell (fill + hover + its printed precision) and a mark set italic.
const ROWS: TidyRow[] = [
  L("Total", "FY2022", "1000"), L("Total", "FY2023", "1.5"),
  L("Part A", "FY2022", "400", "italic"), L("Part A", "FY2023", "450", "underline"),
  L("Part B", "FY2022", "n.a.", "italic"), L("Part B", "FY2023", "1.5", "fill-2", "FY2009 book: 2,677,235", "2"),
  L("Part C", "FY2022", "7", "fill-1 italic"), L("Part C", "FY2023", "8", "fill-3"),
];

function live(spec: TableSpec, rows: TidyRow[]): HTMLElement {
  const c = document.createElement("div");
  mountTable(c, { spec, rows });
  return c;
}
const td = (c: HTMLElement, row: string, col: string): HTMLTableCellElement =>
  c.querySelector<HTMLTableCellElement>(`tbody tr[data-row="${row}"] td[data-col="${col}"]`)!;

/** Each exported value cell, by "row|year": its <g> and its <text>. */
function svgCells(spec: TableSpec, rows: TidyRow[]): Map<string, { g: Element; text: Element }> {
  const svg = buildTableExportSvg(spec, rows);
  const years = [...new Set(rows.map((r) => (r as unknown as { year: string }).year))];
  const out = new Map<string, { g: Element; text: Element }>();
  for (const rg of Array.from(svg.querySelectorAll("g.tbl-table-row"))) {
    const label = Array.from(rg.children).find((c) => c.tagName === "text")!.textContent!;
    Array.from(rg.querySelectorAll("g.tbl-table-cell")).forEach((g, i) => {
      out.set(`${label}|${years[i]}`, { g, text: g.querySelector("text")! });
    });
  }
  return out;
}

describe("cell_style_column: live", () => {
  it("italic on a number is a numeric cell with its column's alignment", () => {
    const c = live(SPEC, ROWS);
    const cell = td(c, "Part A", "FY2022");
    expect(cell.classList.contains("is-num")).toBe(true);
    expect(cell.classList.contains("is-cell-italic")).toBe(true);
    // Same alignment classes as the unstyled number above it.
    const plain = td(c, "Total", "FY2022");
    const align = (el: Element) => Array.from(el.classList).filter((k) => !k.startsWith("is-cell-"));
    expect(align(cell)).toEqual(align(plain));
    // With column_align: right it right-aligns like the rest of the column.
    const right = td(live({ ...SPEC, column_align: "right" }, ROWS), "Part A", "FY2022");
    expect(Array.from(right.classList)).toEqual(["is-num", "is-align-right", "is-cell-italic"]);
  });

  it("italic on a mark or a blank keeps the figure alignment", () => {
    const c = live(SPEC, [...ROWS, L("Part D", "FY2022", "", "italic")]);
    const cell = td(c, "Part B", "FY2022");
    expect(cell.textContent).toBe("n.a.");
    expect(Array.from(cell.classList)).toEqual(["is-num", "is-cell-italic"]);
    expect(Array.from(td(c, "Part D", "FY2022").classList)).toEqual(["is-num", "is-cell-italic"]);
  });

  it("puts every named style on the cell, in a fixed order", () => {
    const c = live(SPEC, ROWS);
    expect(Array.from(td(c, "Part C", "FY2022").classList)).toEqual(["is-num", "is-cell-italic", "is-cell-fill-1"]);
    expect(Array.from(td(c, "Part C", "FY2023").classList)).toEqual(["is-num", "is-cell-fill-3"]);
    expect(Array.from(td(c, "Part B", "FY2023").classList)).toEqual(["is-num", "is-cell-fill-2"]);
  });

  it("underline wraps the figure, not its footnote marker", () => {
    const rows = ROWS.map((r) => ({ ...r, note: (r as unknown as { row: string }).row === "Part A" ? "a" : "" }) as unknown as TidyRow);
    const c = live({ ...SPEC, footnote_column: "note", footnotes: { a: "From a note." } }, rows);
    const cell = td(c, "Part A", "FY2023");
    expect(cell.classList.contains("is-cell-underline")).toBe(true);
    expect(cell.innerHTML).toBe('<span class="tbl-table-cell-underline">450</span><sup>a</sup>');
  });

  it("the stylesheet draws each style, and a fill outranks emphasis and the hover tints", () => {
    const css = CHART_CSS.replace(/\s+/g, " ");
    expect(css).toContain(".tbl-table tbody tr td.is-cell-italic { font-style: italic; }");
    expect(css).toContain(".tbl-table tbody tr td.is-cell-underline > .tbl-table-cell-underline {");
    for (const k of ["fill-1", "fill-2", "fill-3"] as const) {
      expect(css).toContain(`.tbl-table tbody tr td.is-cell-${k} { background: ${CELL_FILLS[k].fill} !important; }`);
    }
  });

  it("cell_hover_column puts the text in title and aria-label and makes the cell focusable", () => {
    const c = live(SPEC, ROWS);
    const cell = td(c, "Part B", "FY2023");
    expect(cell.getAttribute("title")).toBe("FY2009 book: 2,677,235");
    expect(cell.getAttribute("aria-label")).toBe("1.50 (FY2009 book: 2,677,235)");
    expect(cell.getAttribute("tabindex")).toBe("0");
    const quiet = td(c, "Part A", "FY2022");
    for (const a of ["title", "aria-label", "tabindex"]) expect(quiet.hasAttribute(a)).toBe(false);
  });

  it("cell_decimals_column sets one cell's decimals over the column's rule", () => {
    const c = live(SPEC, ROWS);
    expect(td(c, "Part B", "FY2023").textContent).toBe("1.50");
    expect(td(c, "Total", "FY2023").textContent).toBe("2");
    const model = buildTableModel(SPEC, ROWS);
    const partB = model.body.find((b) => b.kind === "row" && b.row.label === "Part B");
    expect(partB?.kind === "row" && partB.row.cells[1]).toMatchObject({ text: "1.50", decimals: 2, styles: ["fill-2"], hover: "FY2009 book: 2,677,235" });
  });

  it("keeps the rest of the rule, and leaves text and marks alone", () => {
    const rows = [L("A", "FY2022", "1234.5", "", "", "2"), L("B", "FY2022", "n.a.", "", "", "2"), L("C", "FY2022", "see note", "", "", "2")];
    const c = live({ ...SPEC, format: { default: { decimals: 0, thousands: true, prefix: "$" } } }, rows);
    expect(["A", "B", "C"].map((r) => td(c, r, "FY2022").textContent)).toEqual(["$1,234.50", "n.a.", "see note"]);
  });

  it("the cell decimals also decide the sign colour (a cell printing 0.04 is coloured)", () => {
    const rows = [L("A", "FY2022", "0.04", "", "", "2"), L("B", "FY2022", "0.04")];
    const c = live({ ...SPEC, sign_color: true }, rows);
    expect(td(c, "A", "FY2022").classList.contains("is-pos")).toBe(true);
    expect(td(c, "B", "FY2022").classList.contains("is-pos")).toBe(false);
  });
});

describe("cell_style_column: PNG export", () => {
  it("draws italic as font-style on the cell's text, at its column's alignment", () => {
    const cells = svgCells(SPEC, ROWS);
    const t = cells.get("Part A|FY2022")!.text;
    expect(t.textContent).toBe("400");
    expect(t.getAttribute("font-style")).toBe("italic");
    expect(t.getAttribute("text-anchor")).toBe(cells.get("Total|FY2022")!.text.getAttribute("text-anchor"));
    expect(cells.get("Total|FY2022")!.text.hasAttribute("font-style")).toBe(false);
    const right = svgCells({ ...SPEC, column_align: "right" }, ROWS).get("Part A|FY2022")!.text;
    expect(right.getAttribute("text-anchor")).toBe("end");
  });

  it("an italic mark keeps the figure anchor", () => {
    const t = svgCells(SPEC, ROWS).get("Part B|FY2022")!.text;
    expect([t.textContent, t.getAttribute("text-anchor"), t.getAttribute("font-style")]).toEqual(["n.a.", "middle", "italic"]);
  });

  it("draws a fill as a rect under the cell text, covering the cell", () => {
    const { g } = svgCells(SPEC, ROWS).get("Part B|FY2023")!;
    const kids = Array.from(g.children);
    const rect = g.querySelector("rect.tbl-table-cell-fill")!;
    expect(rect.getAttribute("fill")).toBe(CELL_FILLS["fill-2"].fill);
    expect(kids.indexOf(rect)).toBeLessThan(kids.indexOf(g.querySelector("text")!));
    expect(Number(rect.getAttribute("width"))).toBeGreaterThan(0);
    expect(Number(rect.getAttribute("height"))).toBeGreaterThan(0);
    expect(g.querySelector("text")!.textContent).toBe("1.50");
    expect(svgCells(SPEC, ROWS).get("Total|FY2023")!.g.querySelector("rect")).toBeNull();
  });

  it("a fill paints over an emphasis tint", () => {
    const rows = ROWS.map((r) => ({ ...r, em: "yes" }) as unknown as TidyRow);
    const { g } = svgCells({ ...SPEC, emphasis_column: "em" }, rows).get("Part C|FY2023")!;
    const rects = Array.from(g.querySelectorAll("rect")).map((r) => r.getAttribute("class"));
    expect(rects).toEqual(["tbl-table-cell-emph", "tbl-table-cell-fill"]);
  });

  it("draws underline as a line under the figure's width, not its footnote marker's", () => {
    const rows = ROWS.map((r) => ({ ...r, note: (r as unknown as { row: string }).row === "Part A" ? "a" : "" }) as unknown as TidyRow);
    const { g, text } = svgCells({ ...SPEC, footnote_column: "note", footnotes: { a: "From a note." } }, rows).get("Part A|FY2023")!;
    expect(text.querySelector("tspan.tbl-table-fn-marker")?.textContent).toBe("a");
    const line = g.querySelector("line.tbl-table-cell-underline")!;
    expect(line).not.toBeNull();
    const x = Number(text.getAttribute("x"));
    const y = Number(text.getAttribute("y"));
    const w = "450".length * 13 * 0.6; // the measure fallback
    expect(Number(line.getAttribute("x1"))).toBeCloseTo(x - w / 2);
    expect(Number(line.getAttribute("x2"))).toBeCloseTo(x + w / 2);
    expect(Number(line.getAttribute("y1"))).toBeGreaterThan(y);
    expect(line.getAttribute("y1")).toBe(line.getAttribute("y2"));
    expect(line.getAttribute("stroke")).toBe(text.getAttribute("fill"));
    expect(svgCells(SPEC, ROWS).get("Part A|FY2022")!.g.querySelector("line")).toBeNull();
  });

  it("draws no hover text", () => {
    const { cell_hover_column: _h, ...noHover } = SPEC;
    expect(buildTableExportSvg(SPEC, ROWS).outerHTML).toBe(buildTableExportSvg(noHover, ROWS).outerHTML);
  });

  it("prints a cell's own decimals", () => {
    const cells = svgCells(SPEC, ROWS);
    expect(cells.get("Part B|FY2023")!.text.textContent).toBe("1.50");
    expect(cells.get("Total|FY2023")!.text.textContent).toBe("2");
  });
});

describe("cell columns left blank draw exactly as without them", () => {
  const blank = ROWS.map((r) => ({ ...r, style: "", hover: "", dec: "" }) as unknown as TidyRow);
  it("live", () => {
    expect(live(SPEC, blank).innerHTML).toBe(live(BASE, blank).innerHTML);
  });
  it("export", () => {
    expect(buildTableExportSvg(SPEC, blank).outerHTML).toBe(buildTableExportSvg(BASE, blank).outerHTML);
  });
});

describe("CELL_FILLS", () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  it("is a light green, blue and red, each at least 4.5:1 with body ink", () => {
    expect(Object.keys(CELL_FILLS)).toEqual(["fill-1", "fill-2", "fill-3"]);
    for (const { fill, label } of Object.values(CELL_FILLS)) {
      expect(fill).toMatch(/^#[0-9A-F]{6}$/);
      expect(contrast(fill, TBL.color.text)).toBeGreaterThanOrEqual(4.5);
      expect(lum(fill)).toBeGreaterThan(0.6);
      expect(label).not.toBe("");
    }
    const hue = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const [g1, b1, r1] = [hue(CELL_FILLS["fill-1"].fill), hue(CELL_FILLS["fill-2"].fill), hue(CELL_FILLS["fill-3"].fill)];
    expect(g1[1]).toBeGreaterThan(Math.max(g1[0]!, g1[2]!)); // green channel leads
    expect(b1[2]).toBeGreaterThan(Math.max(b1[0]!, b1[1]!)); // blue
    expect(r1[0]).toBeGreaterThan(Math.max(r1[1]!, r1[2]!)); // red
  });
  it("is a tint of the house palette's light tier, not a palette token itself", () => {
    const tokensUsed = JSON.stringify(tokens).toUpperCase();
    for (const { fill } of Object.values(CELL_FILLS)) expect(tokensUsed.includes(fill)).toBe(false);
  });
});

describe("validateCellStyles", () => {
  const errs = (spec: TableSpec, rows: TidyRow[]) => validateTableData(spec, rows).errors;
  it("passes the fixture", () => {
    expect(errs(SPEC, ROWS)).toEqual([]);
  });
  it("names a column the data lacks", () => {
    const rows = ROWS.map(({ row, year, value }: any) => ({ row, year, value }) as unknown as TidyRow);
    expect(errs(SPEC, rows)).toEqual([
      'config/data mismatch: cell_style_column is "style" but no such column exists (columns: ["row","value","year"])',
      'config/data mismatch: cell_hover_column is "hover" but no such column exists (columns: ["row","value","year"])',
      'config/data mismatch: cell_decimals_column is "dec" but no such column exists (columns: ["row","value","year"])',
    ]);
  });
  it("rejects a value outside the five styles, once per value", () => {
    const rows = [...ROWS, L("Part D", "FY2022", "1", "bold"), L("Part D", "FY2023", "1", "italic bold")];
    expect(errs(SPEC, rows)).toEqual([
      'cell_style_column "style": "bold" (Part D / FY2022) is not a cell style; use italic, underline, fill-1, fill-2 or fill-3, space-separated',
    ]);
  });
  it("rejects two fills on one cell", () => {
    const rows = [...ROWS, L("Part D", "FY2022", "1", "fill-1 fill-3")];
    expect(errs(SPEC, rows)).toEqual([
      'cell_style_column "style": "fill-1 fill-3" (Part D / FY2022) names more than one fill; a cell takes one',
    ]);
  });
  it("rejects decimals outside 0 to 6", () => {
    const rows = [...ROWS, L("Part D", "FY2022", "1", "", "", "7"), L("Part D", "FY2023", "1", "", "", "1.5"), L("Part E", "FY2022", "1", "", "", "-1")];
    expect(errs(SPEC, rows)).toEqual([
      'cell_decimals_column "dec": "7" (Part D / FY2022) is not a whole number from 0 to 6',
      'cell_decimals_column "dec": "1.5" (Part D / FY2023) is not a whole number from 0 to 6',
      'cell_decimals_column "dec": "-1" (Part E / FY2022) is not a whole number from 0 to 6',
    ]);
  });
  it("accepts blanks and 0 to 6", () => {
    const rows = ["0", "6", " 3 ", ""].map((d, i) => L(`R${i}`, "FY2022", "1", "", "", d));
    expect(errs(SPEC, rows)).toEqual([]);
  });
});
