// @vitest-environment jsdom
// D6: with `stub_width` set, a `stub_header` longer than the row-label column wraps inside it. Live,
// the corner cell takes `is-wrap` (white-space: normal; Chromium evidence in
// table-notes-b.browser.test.ts); in the PNG the layout wraps the corner to the stub width
// (layout.cornerLines) and the header grows to hold the lines. Without `stub_width` nothing changes:
// the corner widens the stub, as it always has.
import { describe, it, expect } from "vitest";
import { mountTable } from "../src/table/mount";
import { buildTableModel } from "../src/table/model";
import { layoutTable, layoutOptionsFromSpec, HEADER_LINE_HEIGHT, HEADER_MARKER_SIZE } from "../src/table/layout";
import { makeMeasureText } from "../src/table/measure";
import { buildTableExportSvg, tableExportLayout } from "../src/embed/export-table-png";
import { CHART_CSS } from "../src/embed/styles";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

// The inventory repro (triage tables.test.ts "stub_width corner").
const HEADER = "Employment status, budget activity, and selected personnel type (thousands of dollars)";
const BASE: TableSpec = {
  title: "T", data: "x.csv", stub: ["row"], header: ["year"], value: "value", stub_header: HEADER,
};
const ROWS = [
  { row: "Total", year: "FY2023", value: "1000" }, { row: "Total", year: "FY2024", value: "1100" },
  { row: "Part A", year: "FY2023", value: "400" }, { row: "Part A", year: "FY2024", value: "450" },
] as unknown as TidyRow[];

const measureText = makeMeasureText();
const headerW = (s: string) => measureText(s, 12, 700);
const layoutOf = (spec: TableSpec, rows: TidyRow[] = ROWS) =>
  layoutTable(buildTableModel(spec, rows), { measureText, ...layoutOptionsFromSpec(spec) });

/** The export's corner label: the header <text> that starts at the stub's left inset (x 8). */
function exportCorner(spec: TableSpec, rows: TidyRow[] = ROWS): { lines: string[]; marker: string | null } {
  const svg = buildTableExportSvg(spec, rows);
  const texts = [...svg.querySelectorAll(".tbl-table-header text")];
  const start = String(spec.stub_header).slice(0, 4);
  const corner = texts.find((t) => (t.textContent ?? "").startsWith(start));
  if (!corner) throw new Error("no corner text");
  const marker = corner.querySelector(".tbl-table-fn-marker")?.textContent ?? null;
  const lineSpans = [...corner.children].filter((c) => !c.classList.contains("tbl-table-fn-marker"));
  const own = [...corner.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("");
  const lines = lineSpans.length ? lineSpans.map((c) => c.textContent ?? "") : [own];
  return { lines, marker };
}

describe("D6: a long corner caption wraps in a set stub_width", () => {
  const spec: TableSpec = { ...BASE, stub_width: 230 };

  it("the layout wraps the corner to the stub width and the header grows to hold it", () => {
    const wrapped = layoutOf(spec);
    expect(wrapped.stubWidth).toBe(230);
    const lines = wrapped.cornerLines!;
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(HEADER);
    for (const ln of lines) expect(headerW(ln)).toBeLessThanOrEqual(230 - 16);
    // One header line per extra corner line, over a one-tier header.
    const plain = layoutOf({ ...BASE, stub_width: 230, stub_header: "Short" });
    expect(wrapped.headerHeight - plain.headerHeight).toBe((lines.length - 1) * HEADER_LINE_HEIGHT);
  });

  it("the PNG draws the corner on those lines, each within the stub", () => {
    const layout = tableExportLayout(buildTableModel(spec, ROWS), spec, measureText);
    const { lines } = exportCorner(spec);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines).toEqual(layout.cornerLines);
    for (const ln of lines) expect(headerW(ln)).toBeLessThanOrEqual(layout.stubWidth - 16);
  });

  it("live, the corner cell takes is-wrap, which the stylesheet sets to wrap", () => {
    const c = document.createElement("div");
    mountTable(c, { spec, rows: ROWS });
    const corner = c.querySelector("thead th.tbl-table-stub-header")!;
    expect(corner.classList.contains("is-wrap")).toBe(true);
    expect(corner.textContent).toBe(HEADER);
    expect(CHART_CSS).toMatch(/\.tbl-table thead th\.tbl-table-stub-header\.is-wrap \{\s*white-space: normal;\s*overflow-wrap: anywhere;\s*\}/);
  });

  it("a multi-pane table wraps each pane's corner, live and in the PNG", () => {
    const pspec: TableSpec = { ...spec, pane: "section" };
    const prow = ["A", "B"].flatMap((section) => (ROWS as unknown as Record<string, string>[]).map((r) => ({ ...r, section }))) as unknown as TidyRow[];
    const c = document.createElement("div");
    mountTable(c, { spec: pspec, rows: prow });
    const corners = [...c.querySelectorAll("thead th.tbl-table-stub-header")];
    expect(corners).toHaveLength(2);
    for (const th of corners) expect(th.classList.contains("is-wrap")).toBe(true);
    const svg = buildTableExportSvg(pspec, prow);
    const drawn = [...svg.querySelectorAll(".tbl-table-header text")].filter((t) => (t.textContent ?? "").startsWith("Employment"));
    expect(drawn).toHaveLength(2);
    for (const t of drawn) expect(t.children.length).toBeGreaterThan(1);
  });

  it("a corner_footnote marker stays after the last line, live and in the PNG", () => {
    const mspec: TableSpec = { ...spec, corner_footnote: "1", footnotes: { "1": "Note." } };
    const layout = layoutOf(mspec);
    expect(layout.cornerLines!.length).toBeGreaterThan(1);
    const { lines, marker } = exportCorner(mspec);
    expect(marker).toBe("1");
    expect(lines.join(" ")).toBe(HEADER);
    const c = document.createElement("div");
    mountTable(c, { spec: mspec, rows: ROWS });
    const corner = c.querySelector("thead th.tbl-table-stub-header")!;
    expect(corner.classList.contains("is-wrap")).toBe(true);
    expect(corner.lastElementChild?.tagName).toBe("SUP");
  });

  it("without stub_width nothing changes: the corner widens the stub and stays on one line", () => {
    const layout = layoutOf(BASE);
    expect(layout.cornerLines).toBeUndefined();
    expect(layout.stubWidth).toBeGreaterThan(headerW(HEADER));
    expect(exportCorner(BASE).lines).toEqual([HEADER]);
    const c = document.createElement("div");
    mountTable(c, { spec: BASE, rows: ROWS });
    expect(c.querySelector("thead th.tbl-table-stub-header")!.classList.contains("is-wrap")).toBe(false);
  });

  it("a corner with a `\\\\` break wraps each segment, with no space left at a line's ends", () => {
    const broken: TableSpec = { ...spec, stub_header: "Employment status, budget activity, and selected personnel type \\\\ (thousands of dollars)" };
    const lines = layoutOf(broken).cornerLines!;
    expect(lines.length).toBeGreaterThan(2);
    expect(lines[lines.length - 1]).toBe("(thousands of dollars)");
    for (const ln of lines) expect(ln).toBe(ln.trim());
  });

  it("the threshold: it wraps only when the label would run past the column's right edge, not into its right padding", () => {
    const label = "Employment status and budget activity";
    const w = headerW(label);
    // Drawn from the 8 px left padding: up to stub_width - 8 the label stays on one line.
    const fits: TableSpec = { ...BASE, stub_header: label, stub_width: Math.ceil(w) + 8 };
    const crosses: TableSpec = { ...BASE, stub_header: label, stub_width: Math.ceil(w) + 7 };
    expect(w).toBeGreaterThan(fits.stub_width! - 16); // it reaches into the right padding
    expect(layoutOf(fits).cornerLines).toBeUndefined();
    expect(exportCorner(fits).lines).toEqual([label]);
    expect(layoutOf(crosses).cornerLines!.length).toBe(2);
    const live = (s: TableSpec) => {
      const c = document.createElement("div");
      mountTable(c, { spec: s, rows: ROWS });
      return c.querySelector("thead th.tbl-table-stub-header")!.classList.contains("is-wrap");
    };
    expect(live(fits)).toBe(false);
    expect(live(crosses)).toBe(true);
    // In the PNG, on a table wide enough not to be stretched to the frame (so the stub is drawn at
    // stub_width), at the same threshold.
    const wide = ["2016", "2017", "2018", "2019", "2020", "2021", "2022", "2023"].map((year) => ({ row: "Total", year, value: "1234567" })) as unknown as TidyRow[];
    expect(tableExportLayout(buildTableModel(crosses, wide), crosses, measureText).stubWidth).toBe(crosses.stub_width);
    expect(exportCorner(fits, wide).lines).toEqual([label]);
    expect(exportCorner(crosses, wide).lines).toHaveLength(2);
    // The marker counts: the same label with a marker crosses at the marker's width more.
    const markW = measureText("1", HEADER_MARKER_SIZE, 700);
    const marked = { ...BASE, stub_header: label, corner_footnote: "1", footnotes: { "1": "N." } };
    expect(layoutOf({ ...marked, stub_width: Math.ceil(w + markW) + 8 }).cornerLines).toBeUndefined();
    expect(layoutOf({ ...marked, stub_width: Math.ceil(w + markW) + 7 }).cornerLines).toHaveLength(2);
  });

  it("a word wider than the column breaks inside it, in the PNG and live", () => {
    const word = "Supercalifragilisticexpialidocious";
    const narrow: TableSpec = { ...BASE, stub_header: word, stub_width: 60 };
    const lines = layoutOf(narrow).cornerLines!;
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(word);
    for (const ln of lines) expect(headerW(ln)).toBeLessThanOrEqual(60 - 16);
    const layout = tableExportLayout(buildTableModel(narrow, ROWS), narrow, measureText);
    const drawn = exportCorner(narrow).lines;
    expect(drawn).toEqual(layout.cornerLines);
    expect(drawn.join("")).toBe(word);
    for (const ln of drawn) expect(headerW(ln)).toBeLessThanOrEqual(layout.stubWidth - 16);
    // With a marker, the last piece leaves it room.
    const markW = measureText("1", HEADER_MARKER_SIZE, 700);
    const marked = layoutOf({ ...narrow, corner_footnote: "1", footnotes: { "1": "N." } }).cornerLines!;
    expect(marked.join("")).toBe(word);
    expect(headerW(marked[marked.length - 1]!) + markW).toBeLessThanOrEqual(60 - 16);
    const c = document.createElement("div");
    mountTable(c, { spec: narrow, rows: ROWS });
    expect(c.querySelector("thead th.tbl-table-stub-header")!.classList.contains("is-wrap")).toBe(true);
  });

  it("without stub_width or stub_wrap the column widens to fit the label and its marker unwrapped", () => {
    const marked: TableSpec = { ...BASE, corner_footnote: "1", footnotes: { "1": "N." } };
    const layout = layoutOf(marked);
    expect(layout.cornerLines).toBeUndefined();
    expect(layout.stubWidth).toBeGreaterThanOrEqual(headerW(HEADER) + measureText("1", HEADER_MARKER_SIZE, 700) + 16);
    expect(exportCorner(marked).lines).toEqual([HEADER]);
  });

  it("a corner that fits its stub_width is drawn as before (no cornerLines)", () => {
    const short: TableSpec = { ...BASE, stub_width: 230, stub_header: "Short label" };
    expect(layoutOf(short).cornerLines).toBeUndefined();
    // A `\\` corner whose segments fit draws on its hard breaks only, as before.
    expect(layoutOf({ ...short, stub_header: "Short \\\\ label" }).cornerLines).toBeUndefined();
  });
});
