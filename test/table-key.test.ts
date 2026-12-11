// @vitest-environment jsdom
//
// The notes key (`key`): which entries a table draws, the live list (above the footnotes, in their
// block) and the PNG export's, one key for a whole multi-pane table, and the key's grid geometry in
// the PNG. Chromium's rendering of the live key is checked by test/table-key.browser.test.ts.
//
// Text measurement: getContext is stubbed to null, so every measurer uses its fallback.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { mountTable } from "../src/table/mount";
import { buildTableExportSvg, tableExportLayout } from "../src/embed/export-table-png";
import { makeMeasureText } from "../src/table/measure";
import { serializeExportSvg } from "./helpers/export-golden";
import { buildTableModel, applyCollapse } from "../src/table/model";
import { keyEntriesDrawn, modelCells, KEY_COLUMN_MIN, KEY_GAP } from "../src/table/notes-key";
import { keyListLines } from "../src/table/layout";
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
const num = (e: Element, a: string): number => Number(e.getAttribute(a));
/** Each sample's centre x in a PNG key: a mark's or style's text is anchored at its middle, a swatch
 *  is a rect. */
const pngSampleCentres = (g: Element): number[] =>
  Array.from(g.querySelectorAll(".tbl-table-key-mark, .tbl-table-key-style, rect.tbl-table-key-swatch")).map((e) => {
    if (e.tagName === "rect") return num(e, "x") + num(e, "width") / 2;
    expect(e.getAttribute("text-anchor")).toBe("middle");
    return num(e, "x");
  });
const pngTextXs = (g: Element): number[] => Array.from(g.querySelectorAll("text.tbl-table-key-text")).map((e) => num(e, "x"));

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
    // The frame grows by the key's height: a gap, three 16 px lines and two 4 px gaps between entries.
    const plain = buildTableExportSvg(BASE, ROWS);
    expect(Number(svg.getAttribute("height")) - Number(plain.getAttribute("height"))).toBe(8 + 3 * 16 + 2 * 4);
  });

  it("is a two-column grid: samples centred in the key column, texts at one edge KEY_GAP right of it, rows evenly spaced", () => {
    const g = buildTableExportSvg(SPEC, ROWS).querySelector("g.tbl-table-key")!;
    const centres = pngSampleCentres(g);
    expect(centres.length).toBe(3);
    for (const c of centres) expect(Math.abs(c - centres[0]!)).toBeLessThanOrEqual(0.5);
    const xs = pngTextXs(g);
    expect(new Set(xs).size).toBe(1);
    // The key column runs from the list's left edge (the table's inset) to KEY_GAP before the texts.
    const left = num(g.querySelector("text.tbl-table-key-mark")!, "x") * 2 - xs[0]! + KEY_GAP;
    expect(left).toBeCloseTo(8, 6);
    expect(xs[0]! - KEY_GAP - centres[0]!).toBeGreaterThanOrEqual(KEY_COLUMN_MIN / 2);
    // Each sample on its text's line: a figure on the baseline, the swatch centred 4 px above it.
    const ys = Array.from(g.querySelectorAll("text.tbl-table-key-text")).map((e) => num(e, "y"));
    expect(ys[1]! - ys[0]!).toBe(20);
    expect(ys[2]! - ys[1]!).toBe(20);
    expect(num(g.querySelector(".tbl-table-key-mark")!, "y")).toBe(ys[0]);
    expect(num(g.querySelector(".tbl-table-key-style")!, "y")).toBe(ys[1]);
    const sw = g.querySelector("rect.tbl-table-key-swatch")!;
    expect(num(sw, "y") + num(sw, "height") / 2).toBe(ys[2]! - 4);
  });

  it("the key column is the widest sample, never narrower than KEY_COLUMN_MIN", () => {
    const mark = [{ mark: "\u2014", text: "x" }];
    expect(keyListLines(mark, () => 5).columnWidth).toBe(KEY_COLUMN_MIN);
    expect(keyListLines(mark, () => 40).columnWidth).toBe(40);
    // A swatch alone is 12 px: the floor holds.
    expect(keyListLines([{ style: "fill-1", text: "x" }], () => 0).columnWidth).toBe(KEY_COLUMN_MIN);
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
    // The mark is centred on the entry's lines.
    const ys = texts.map((t) => num(t, "y"));
    expect(num(g.querySelector(".tbl-table-key-mark")!, "y")).toBe((ys[0]! + ys[ys.length - 1]!) / 2);
  });
});

describe("multi-pane key", () => {
  // Four entries: pane s shows the mark, italic and the fill; pane j the mark, the fill and the
  // underline. Neither pane shows all four; the table's one key lists them all, in key order.
  const KEY4: NonNullable<TableSpec["key"]> = [KEY[0]!, KEY[1]!, { style: "underline", text: "From a note." }, KEY[2]!];
  const PSPEC: TableSpec = { ...SPEC, key: KEY4, pane: "pane", footnotes: { s: { a: "Revised." }, b: "Flat." } };
  const PROWS: TidyRow[] = [
    ...ROWS,
    L("All returns", "FY2022", "2000", "", "b", "j"), L("All returns", "FY2023", "\u2014", "", "", "j"),
    L("Taxable", "FY2022", "800", "fill-3", "", "j"), L("Taxable", "FY2023", "900", "underline", "", "j"),
  ];
  const ALL = KEY4.map((e) => e.text);

  it("keyEntriesDrawn over every pane's cells is the union, in key order; no one pane has it", () => {
    const panes = ["s", "j"].map((v) => keyEntriesDrawn(PSPEC, modelCells(buildTableModel(PSPEC, PROWS.filter((r) => r.pane === v)))));
    expect(panes.map((p) => p.length)).toEqual([3, 3]);
  });

  it("live: exactly one key, under the last pane, listing the union, above the figure's footnotes", () => {
    const c = live(PSPEC, PROWS);
    const keys = c.querySelectorAll(".tbl-table-key");
    expect(keys.length).toBe(1);
    const key = keys[0]!;
    expect(liveKeyTexts(key)).toEqual(ALL);
    // Not in any pane: in the figure-level block, after the last pane, first in that block.
    expect(key.closest(".tbl-pane")).toBeNull();
    const block = key.parentElement!;
    expect(block.className).toBe("tbl-table-footnotes");
    const panes = c.querySelectorAll(".tbl-pane");
    expect(panes.length).toBe(2);
    expect(panes[1]!.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.firstElementChild).toBe(key);
    expect(block.lastElementChild!.textContent).toBe("b Flat.");
    // The pane's own footnotes stay in the pane, without a key.
    const own = c.querySelectorAll(".tbl-pane-footnotes");
    expect(own.length).toBe(1);
    expect(own[0]!.textContent).toBe("a Revised.");
  });

  it("live: a key with no figure-level footnotes still gets its block, after the panes", () => {
    const c = live({ ...PSPEC, footnotes: { s: { a: "Revised." } } }, PROWS);
    const key = c.querySelectorAll(".tbl-table-key");
    expect(key.length).toBe(1);
    expect(key[0]!.parentElement!.children.length).toBe(1);
    expect(key[0]!.parentElement!.classList.contains("tbl-pane-footnotes")).toBe(false);
  });

  it("PNG: exactly one key, listing the union, under the last pane's footnotes and above the figure's", () => {
    const svg = buildTableExportSvg(PSPEC, PROWS);
    const keys = svg.querySelectorAll("g.tbl-table-key");
    expect(keys.length).toBe(1);
    const g = keys[0]!;
    expect(pngKeyTexts(g)).toEqual(ALL);
    const ys = Array.from(g.querySelectorAll("text")).map((t) => num(t, "y"));
    const paneFn = svg.querySelector("g.tbl-pane-footnotes text")!;
    const figFn = svg.querySelector("g.tbl-figure-footnotes text")!;
    expect(Math.min(...ys)).toBeGreaterThan(num(paneFn, "y"));
    expect(Math.max(...ys)).toBeLessThan(num(figFn, "y"));
    // Every body drawn above it.
    const bodies = Array.from(svg.querySelectorAll(":scope > svg"));
    expect(bodies.length).toBe(2);
    const last = bodies[1]!;
    expect(Math.min(...ys)).toBeGreaterThan(num(last, "y") + num(last, "height"));
    // The grid: samples on one centre line, texts at one left edge, lined up with the footnotes.
    const centres = pngSampleCentres(g);
    expect(centres.length).toBe(4);
    for (const c of centres) expect(Math.abs(c - centres[0]!)).toBeLessThanOrEqual(0.5);
    expect(new Set(pngTextXs(g)).size).toBe(1);
    expect(Number(figFn.getAttribute("x"))).toBe(centres[0]! * 2 - pngTextXs(g)[0]! + KEY_GAP);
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
  it("PNG, multi-pane: the key lists what the rows show, collapsed or not", () => {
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
