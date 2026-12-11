// @vitest-environment jsdom
//
// The notes key (`key`): which entries a table draws, the live list (above the footnotes, in their
// block) and the PNG export's, per pane on a multi-pane table. Chromium's rendering of the live key
// is checked by test/table-key.browser.test.ts.
//
// Text measurement: getContext is stubbed to null, so every measurer uses its fallback.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { mountTable } from "../src/table/mount";
import { buildTableExportSvg, tableExportLayout } from "../src/embed/export-table-png";
import { makeMeasureText } from "../src/table/measure";
import { serializeExportSvg } from "./helpers/export-golden";
import { buildTableModel, applyCollapse } from "../src/table/model";
import { keyEntriesDrawn, modelCells } from "../src/table/notes-key";
import { CELL_FILLS } from "../src/table/cell-styles";
import { TBL } from "../src/engine/theme";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
afterEach(() => document.body.replaceChildren());

// Sylva's example: a mark the IRS printed for a missing cell, a figure the Budget Lab calculated
// (italic), and one the IRS printed wrong (a fill).
const KEY: NonNullable<TableSpec["key"]> = [
  { mark: "—", text: "The IRS did not print this cell." },
  { style: "italic", text: "The Budget Lab calculated this figure." },
  { style: "fill-3", text: "The IRS printed this figure wrong." },
];
const BASE: TableSpec = {
  title: "Returns", data: "inline", value: "value", stub: [{ label: "row" }], header: ["year"],
  cell_style_column: "style", footnote_column: "fn", footnotes: { a: "Revised." },
  format: { default: { type: "number", decimals: 0, thousands: true } },
};
const SPEC: TableSpec = { ...BASE, key: KEY };
const L = (row: string, year: string, value: string, style = "", fn = "", pane = "s"): TidyRow =>
  ({ pane, row, year, value, style, fn }) as unknown as TidyRow;
const ROWS: TidyRow[] = [
  L("All returns", "FY2022", "1000"), L("All returns", "FY2023", "—"),
  L("Taxable", "FY2022", "400", "italic", "a"), L("Taxable", "FY2023", "450", "fill-3"),
];

function live(spec: TableSpec, rows: TidyRow[]): HTMLElement {
  const c = document.createElement("div");
  document.body.appendChild(c);
  mountTable(c, { spec, rows });
  return c;
}
const liveKeyTexts = (block: Element): string[] =>
  Array.from(block.querySelectorAll(".tbl-table-key-text")).map((e) => e.textContent!);
const pngKeyTexts = (g: Element): string[] =>
  Array.from(g.querySelectorAll("text.tbl-table-key-text")).map((e) => e.textContent!);

describe("keyEntriesDrawn", () => {
  it("keeps the entries whose mark a cell displays or whose style a cell carries, in spec order", () => {
    const cells = modelCells(buildTableModel(SPEC, ROWS));
    expect(keyEntriesDrawn(SPEC, cells)).toEqual(KEY);
  });
  it("drops an entry no cell carries", () => {
    const rows = ROWS.map((r) => ({ ...r, style: r.style === "italic" ? "" : r.style }) as TidyRow);
    expect(keyEntriesDrawn(SPEC, modelCells(buildTableModel(SPEC, rows))).map((e) => e.text)).toEqual([
      "The IRS did not print this cell.", "The IRS printed this figure wrong.",
    ]);
  });
  it("matches a mark only as a cell's whole text, not its footnote marker or part of its text", () => {
    const spec: TableSpec = { ...BASE, key: [{ mark: "a", text: "x" }, { mark: "4", text: "y" }] };
    expect(keyEntriesDrawn(spec, modelCells(buildTableModel(spec, ROWS)))).toEqual([]);
  });
  it("matches a mark cell that also carries a footnote marker", () => {
    const rows = ROWS.map((r) => ((r as unknown as { value: string }).value === "\u2014" ? { ...r, fn: "a" } : r) as TidyRow);
    expect(keyEntriesDrawn(SPEC, modelCells(buildTableModel(SPEC, rows)))[0]).toEqual(KEY[0]);
  });
  it("is empty without key", () => {
    expect(keyEntriesDrawn(BASE, modelCells(buildTableModel(BASE, ROWS)))).toEqual([]);
  });
});

describe("live key", () => {
  it("lists each entry in the footnote block, above the footnotes: the sample then the text", () => {
    const c = live(SPEC, ROWS);
    const block = c.querySelector(".tbl-table-footnotes")!;
    const key = block.firstElementChild!;
    expect(key.className).toBe("tbl-table-key");
    expect(liveKeyTexts(key)).toEqual(KEY.map((e) => e.text));
    // The footnote follows the key in the same block.
    expect(key.nextElementSibling!.textContent).toBe("a Revised.");
    const samples = Array.from(key.querySelectorAll(".tbl-table-key-sample"));
    expect(samples.map((s) => s.nextElementSibling!.className)).toEqual(Array(3).fill("tbl-table-key-text"));
    expect(samples[0]!.classList.contains("is-mark")).toBe(true);
    expect(samples[0]!.textContent).toBe("—");
    expect(samples[1]!.classList.contains("is-cell-italic")).toBe(true);
    expect(samples[1]!.textContent).toBe("123");
    expect(samples[1]!.getAttribute("aria-label")).toBe("Italic");
    expect(samples[2]!.classList.contains("is-cell-fill-3")).toBe(true);
    expect(samples[2]!.querySelector(".tbl-table-key-swatch")).not.toBeNull();
    expect(samples[2]!.getAttribute("aria-label")).toBe("Light red fill");
  });

  it("an underline entry's sample is the figure in an underline span", () => {
    const spec: TableSpec = { ...SPEC, key: [{ style: "underline", text: "From a note." }] };
    const rows = [...ROWS, L("Nontaxable", "FY2022", "5", "underline")];
    const s = live(spec, rows).querySelector(".tbl-table-key-sample")!;
    expect(s.classList.contains("is-cell-underline")).toBe(true);
    expect(s.querySelector(".tbl-table-cell-underline")!.textContent).toBe("123");
  });

  it("a table with a key and no footnotes still gets the block", () => {
    const spec: TableSpec = { ...SPEC, footnote_column: undefined, footnotes: undefined };
    const blocks = live(spec, ROWS).querySelectorAll(".tbl-table-footnotes");
    expect(blocks.length).toBe(1);
    expect(liveKeyTexts(blocks[0]!)).toEqual(KEY.map((e) => e.text));
    expect(blocks[0]!.children.length).toBe(1);
  });
});

describe("PNG key", () => {
  it("draws the same three lines above the footnotes, samples styled", () => {
    const svg = buildTableExportSvg(SPEC, ROWS);
    const g = svg.querySelector("g.tbl-table-key")!;
    expect(pngKeyTexts(g)).toEqual(KEY.map((e) => e.text));
    const mark = g.querySelector("text.tbl-table-key-mark")!;
    expect(mark.textContent).toBe("—");
    expect(mark.getAttribute("fill")).toBe(TBL.color.text);
    const italic = g.querySelector("text.tbl-table-key-style")!;
    expect([italic.textContent, italic.getAttribute("font-style")]).toEqual(["123", "italic"]);
    const swatch = g.querySelector("rect.tbl-table-key-swatch")!;
    expect(swatch.getAttribute("fill")).toBe(CELL_FILLS["fill-3"].fill);
    expect([swatch.getAttribute("width"), swatch.getAttribute("height")]).toEqual(["12", "12"]);
    for (const t of Array.from(g.querySelectorAll("text.tbl-table-key-text"))) {
      expect(t.getAttribute("fill")).toBe(TBL.color.muted);
      expect(t.getAttribute("font-size")).toBe("11");
    }
    // One x for every entry's text; the key sits above the footnote list, which follows it.
    const xs = new Set(Array.from(g.querySelectorAll("text.tbl-table-key-text")).map((t) => t.getAttribute("x")));
    expect(xs.size).toBe(1);
    const keyYs = Array.from(g.querySelectorAll("text.tbl-table-key-text")).map((t) => Number(t.getAttribute("y")));
    const fnY = Number(svg.querySelector("g.tbl-table-footnotes text")!.getAttribute("y"));
    expect(Math.max(...keyYs)).toBeLessThan(fnY);
    // The frame grows by the key's height: a gap and three lines.
    const plain = buildTableExportSvg(BASE, ROWS);
    expect(Number(svg.getAttribute("height")) - Number(plain.getAttribute("height"))).toBe(8 + 3 * 16);
  });

  it("an underline entry's sample has its line", () => {
    const spec: TableSpec = { ...SPEC, key: [{ style: "underline", text: "From a note." }] };
    const svg = buildTableExportSvg(spec, [...ROWS, L("Nontaxable", "FY2022", "5", "underline")]);
    expect(svg.querySelector("g.tbl-table-key line.tbl-table-key-underline")).not.toBeNull();
  });

  it("wraps a long entry to the table's width, its lines under the text", () => {
    const long = "The IRS did not print this cell, because the number of returns was too small to show. ".repeat(3).trim();
    const spec: TableSpec = { ...SPEC, key: [{ mark: "—", text: long }] };
    const g = buildTableExportSvg(spec, ROWS).querySelector("g.tbl-table-key")!;
    const texts = Array.from(g.querySelectorAll("text.tbl-table-key-text"));
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.map((t) => t.textContent).join(" ")).toBe(long);
    expect(new Set(texts.map((t) => t.getAttribute("x"))).size).toBe(1);
  });
});

describe("multi-pane key", () => {
  const PSPEC: TableSpec = { ...SPEC, pane: "pane", footnotes: { s: { a: "Revised." } } };
  // Pane j has no italic cell, so it omits the italic line.
  const PROWS: TidyRow[] = [
    ...ROWS,
    L("All returns", "FY2022", "2000", "", "", "j"), L("All returns", "FY2023", "—", "", "", "j"),
    L("Taxable", "FY2022", "800", "fill-3", "", "j"), L("Taxable", "FY2023", "900", "", "", "j"),
  ];
  const WITHOUT_ITALIC = [KEY[0]!.text, KEY[2]!.text];

  it("live: each pane lists the entries its own cells carry, above its own footnotes", () => {
    const panes = Array.from(live(PSPEC, PROWS).querySelectorAll(".tbl-pane"));
    expect(panes.length).toBe(2);
    const blocks = panes.map((p) => p.querySelector(".tbl-pane-footnotes")!);
    expect(liveKeyTexts(blocks[0]!)).toEqual(KEY.map((e) => e.text));
    expect(blocks[0]!.lastElementChild!.textContent).toBe("a Revised.");
    expect(liveKeyTexts(blocks[1]!)).toEqual(WITHOUT_ITALIC);
    expect(blocks[1]!.children.length).toBe(1);
  });

  it("PNG: each pane draws its own key, above its own footnotes", () => {
    const svg = buildTableExportSvg(PSPEC, PROWS);
    const keys = Array.from(svg.querySelectorAll("g.tbl-table-key"));
    expect(keys.map(pngKeyTexts)).toEqual([KEY.map((e) => e.text), WITHOUT_ITALIC]);
    const fn = svg.querySelector("g.tbl-pane-footnotes text")!;
    const firstKeyYs = Array.from(keys[0]!.querySelectorAll("text")).map((t) => Number(t.getAttribute("y")));
    expect(Math.max(...firstKeyYs)).toBeLessThan(Number(fn.getAttribute("y")));
    // The key lines up with the footnotes under it.
    expect(keys[0]!.querySelector("text")!.getAttribute("x")).toBe(fn.getAttribute("x"));
  });
});

describe("collapsed groups", () => {
  // The mark shows only in Nontaxable's rows, collapsed by default.
  const spec: TableSpec = {
    ...SPEC, stub: [{ label: "group" }, { label: "row" }], collapsible: { default: "expanded", collapsed: ["Nontaxable"] },
  };
  const G = (group: string, r: TidyRow): TidyRow => ({ ...r, group }) as TidyRow;
  const rows: TidyRow[] = [
    G("Taxable", L("Under $25k", "FY2022", "400", "italic")), G("Taxable", L("Under $25k", "FY2023", "450", "fill-3")),
    G("Nontaxable", L("Under $25k", "FY2022", "\u2014")), G("Nontaxable", L("Under $25k", "FY2023", "90")),
  ];
  it("live: the key is drawn with the table and does not change when a group collapses", () => {
    const c = live(spec, rows);
    const before = liveKeyTexts(c.querySelector(".tbl-table-key")!);
    expect(before).toEqual(KEY.map((e) => e.text));
    c.querySelector<HTMLButtonElement>('tr[data-group-key] .tbl-table-group-toggle')!.click();
    expect(liveKeyTexts(c.querySelector(".tbl-table-key")!)).toEqual(before);
  });
  it("PNG: an entry shown only in a collapsed group's rows is still listed, as live", () => {
    const keyOf = (opts: { collapsed?: string[] }) =>
      pngKeyTexts(buildTableExportSvg(spec, rows, opts).querySelector("g.tbl-table-key")!);
    expect(keyOf({})).toEqual(KEY.map((e) => e.text));
    expect(keyOf({ collapsed: ["Taxable", "Nontaxable"] })).toEqual(KEY.map((e) => e.text));
    expect(keyOf({ collapsed: [] })).toEqual(KEY.map((e) => e.text));
  });
  it("tableExportLayout reserves the export's key height when given the uncollapsed cells", () => {
    const full = buildTableModel(spec, rows);
    // Nontaxable, collapsed by default.
    const collapsed = applyCollapse(full, new Set(full.body.flatMap((b) => (b.kind === "group" && b.group.collapsed ? [b.group.key] : []))));
    expect(collapsed.body.length).toBeLessThan(full.body.length);
    const layout = tableExportLayout(collapsed, spec, makeMeasureText(), modelCells(full));
    expect(layout.key!.lines.map((l) => l.text)).toEqual(KEY.map((e) => e.text));
    const g = buildTableExportSvg(spec, rows).querySelector("g.tbl-table-key")!;
    expect(g.querySelectorAll("text.tbl-table-key-text").length).toBe(layout.key!.lines.length);
  });
  it("PNG, multi-pane: a pane lists what its rows show, collapsed or not", () => {
    const pspec: TableSpec = { ...spec, pane: "pane" };
    const prows = rows.map((r) => ({ ...r, pane: "s" }) as TidyRow);
    const keyOf = (opts: { collapsed?: string[] }) =>
      pngKeyTexts(buildTableExportSvg(pspec, prows, opts).querySelector("g.tbl-table-key")!);
    expect(keyOf({})).toEqual(KEY.map((e) => e.text));
    expect(keyOf({ collapsed: [] })).toEqual(KEY.map((e) => e.text));
  });
});

describe("no drawn key changes nothing", () => {
  const PSPEC: TableSpec = { ...BASE, pane: "pane" };
  const noneDrawn: NonNullable<TableSpec["key"]> = [{ mark: "(D)", text: "Withheld." }, { style: "underline", text: "x" }];
  for (const [name, spec, rows] of [["single", BASE, ROWS], ["multi-pane", PSPEC, ROWS]] as const) {
    it(`${name}: a key no cell carries draws as no key, live and in the PNG`, () => {
      // Each mount numbers its note ids afresh.
      const html = (s: TableSpec) => live(s, rows).innerHTML.replace(/tbl-\d+-/g, "tbl-N-");
      expect(html({ ...spec, key: noneDrawn })).toBe(html(spec));
      expect(serializeExportSvg(buildTableExportSvg({ ...spec, key: noneDrawn }, rows)))
        .toBe(serializeExportSvg(buildTableExportSvg(spec, rows)));
    });
  }
});
