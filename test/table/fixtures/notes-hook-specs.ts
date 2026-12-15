// Existing-shape table specs (no v1.23 fields) for test/table-notes-hook.test.ts: their live DOM was
// captured before the render hook, marker links and captions existed
// (test/table/fixtures/notes-hook-baseline.json), so the test can show that DOM differs only by the
// links, the note ids and the captions. The baseline is that pre-1.23 engine (c103aae) with only the
// v1.23 D7 column-width change applied (a cell's footnote marker counts in its column's width:
// src/table/layout.ts, src/embed/styles.ts from 04a3a52 and be81969). D7 moves these fixtures' column
// widths and x positions and nothing else; the engine without it reproduces the earlier baseline byte
// for byte. PANES used per-pane footnote maps until they were removed; it now has one flat map, and
// its `panes` entry and `panesExport` hash are what the engine at beeec75 (before the removal) draws
// for it, live DOM and PNG alike.
import type { TableSpec } from "../../../src/spec/table-types";
import type { TidyRow } from "../../../src/data/index";

const asRows = (rs: Array<Record<string, string>>): TidyRow[] => rs as unknown as TidyRow[];

/** Single table: row groups, footnotes on cells (one cell with two markers), sort, collapsible
 *  groups, sticky first column, notes and source. */
export const SINGLE: TableSpec = {
  title: "Returns by size of income", subtitle: "Thousands of returns", data: "inline",
  stub: [{ label: "group" }, { label: "row" }], header: ["year"], value: "value",
  footnote_column: "fn", footnotes: { "1": "Revised.", "2": "Estimate.", a: "Includes \\(\\sigma\\)." },
  sort: true, collapsible: { default: "expanded" }, sticky: { firstColumn: true },
  notes: "Detail may not add to totals.", source: "IRS, Statistics of Income",
  format: { default: { type: "number", decimals: 0 } },
};
export const SINGLE_ROWS = asRows([
  { group: "Taxable", row: "Under $25k", year: "2001", value: "120", fn: "" },
  { group: "Taxable", row: "Under $25k", year: "2002", value: "130", fn: "1" },
  { group: "Taxable", row: "$25k+", year: "2001", value: "220", fn: "1,2" },
  { group: "Taxable", row: "$25k+", year: "2002", value: "210", fn: "" },
  { group: "Nontaxable", row: "Under $25k", year: "2001", value: "90", fn: "a" },
  { group: "Nontaxable", row: "Under $25k", year: "2002", value: "95", fn: "" },
]);

/** Multi-pane table: pane titles and a subtitle, and the table's one footnote list, whose "1"
 *  both panes' cells carry. */
export const PANES: TableSpec = {
  title: "Returns by filing status", data: "inline",
  stub: [{ label: "row" }], header: ["year"], value: "value", pane: "pane",
  pane_titles: { s: "Single returns" }, pane_subtitles: { j: "Joint returns, thousands" },
  footnote_column: "fn",
  footnotes: { "1": "Revised.", x: "Figure note." },
  format: { default: { type: "number", decimals: 0 } },
};
export const PANES_ROWS = asRows([
  { pane: "s", row: "All", year: "2001", value: "10", fn: "1" },
  { pane: "s", row: "All", year: "2002", value: "11", fn: "" },
  { pane: "j", row: "All", year: "2001", value: "20", fn: "1 x" },
  { pane: "j", row: "All", year: "2002", value: "21", fn: "" },
]);
