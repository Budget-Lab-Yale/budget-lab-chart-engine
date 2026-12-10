// @vitest-environment jsdom
//
// mountTable's render hook (`onRender` and the bubbling `tbl-render` event), footnote markers on
// column headers, row labels and the corner cell (live and in the PNG export), marker links to
// their notes, the hidden <caption> on every table, and `headingLevel`.
//
// Text measurement: getContext is stubbed to null, so every measurer uses its fallback.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mountTable, type TableRenderCtx, type MountTableOptions } from "../src/table/mount";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import { serializeExportSvg } from "./helpers/export-golden";
import { withoutTableLiveAdditions } from "./helpers/table-live-additions";
import { makeMeasureText } from "../src/table/measure";
import { richWidth } from "../src/table/richtext";
import { wrapWithMarker, HEADER_MARKER_SIZE, BODY_MARKER_SIZE, layoutTable, layoutOptionsFromSpec } from "../src/table/layout";
import { buildTableModel } from "../src/table/model";
import { tableExportLayout } from "../src/embed/export-table-png";
import { SINGLE, SINGLE_ROWS, PANES, PANES_ROWS } from "./table/fixtures/notes-hook-specs";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

const BASELINE = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "table", "fixtures", "notes-hook-baseline.json"), "utf8"),
) as Record<string, string>;

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const flush = () => new Promise<void>((r) => queueMicrotask(r));

function mount(opts: Omit<MountTableOptions, "spec" | "rows"> & { spec?: TableSpec; rows?: TidyRow[] } = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const teardown = mountTable(container, { spec: SINGLE, rows: SINGLE_ROWS, ...opts });
  return { container, teardown, card: container.querySelector(".figure-card") as HTMLElement };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** A ResizeObserver stand-in whose callback the test fires by hand. */
function fakeResizeObserver(): { fire: () => void } {
  const callbacks: Array<() => void> = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(cb: () => void) { callbacks.push(cb); }
    observe() {}
    disconnect() {}
  });
  return { fire: () => { for (const cb of callbacks) cb(); } };
}

describe("onRender and tbl-render", () => {
  it("fires once on mount, a microtask after mountTable returns, with rebuilt: true", async () => {
    const calls: TableRenderCtx[] = [];
    const { card } = mount({ onRender: (ctx) => calls.push(ctx) });
    expect(calls).toHaveLength(0);
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.phase).toBe("mount");
    expect(calls[0]!.rebuilt).toBe(true);
    expect(calls[0]!.table).toEqual([card.querySelector("table")]);
  });

  it("reports an unchanged resize with rebuilt: false, and a changed one with rebuilt: true", async () => {
    const ro = fakeResizeObserver();
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(700);
    try {
      const calls: TableRenderCtx[] = [];
      const spec: TableSpec = { ...SINGLE, column_width: 80 };
      const { card } = mount({ spec, onRender: (ctx) => calls.push(ctx) });
      await flush();
      const before = card.querySelector("table");
      ro.fire();
      expect(calls.map((c) => [c.phase, c.rebuilt])).toEqual([["mount", true], ["resize", false]]);
      expect(card.querySelector("table")).toBe(before);
      expect(calls[1]!.table).toEqual([before]);
      // A layout that changed (here through the spec object the mount holds) rebuilds.
      spec.column_width = 90;
      ro.fire();
      expect(calls.map((c) => [c.phase, c.rebuilt])).toEqual([["mount", true], ["resize", false], ["resize", true]]);
      expect(calls[2]!.table).toEqual([card.querySelector("table")]);
      expect(calls[2]!.table[0]).not.toBe(before);
    } finally {
      width.mockRestore();
    }
  });

  it("fires no resize when the card has no width (nothing is drawn)", async () => {
    const ro = fakeResizeObserver();
    const calls: TableRenderCtx[] = [];
    mount({ onRender: (ctx) => calls.push(ctx) });
    await flush();
    ro.fire();
    expect(calls.map((c) => c.phase)).toEqual(["mount"]);
  });

  it("fires sort and collapse on the user's clicks, with rebuilt: false", async () => {
    const calls: TableRenderCtx[] = [];
    const { card } = mount({ onRender: (ctx) => calls.push(ctx) });
    await flush();
    (card.querySelector('thead th[data-col="2001"]') as HTMLElement).click();
    expect(calls.map((c) => [c.phase, c.rebuilt])).toEqual([["mount", true], ["sort", false]]);
    (card.querySelector("button.tbl-table-group-toggle") as HTMLElement).click();
    expect(calls.map((c) => c.phase)).toEqual(["mount", "sort", "collapse"]);
    (card.querySelector("button.tbl-table-collapse-all") as HTMLElement).click();
    expect(calls.map((c) => c.phase)).toEqual(["mount", "sort", "collapse", "collapse"]);
    expect(calls.every((c) => c.table[0] === card.querySelector("table"))).toBe(true);
  });

  it("fires fonts with rebuilt: false when the font-load redraw finds the layout unchanged", async () => {
    let loaded!: () => void;
    const ready = new Promise<void>((r) => { loaded = r; });
    Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready } });
    try {
      const spec: TableSpec = { ...SINGLE, column_width: 60, column_wrap: true };
      const calls: TableRenderCtx[] = [];
      mount({ spec, onRender: (ctx) => calls.push(ctx) });
      await flush();
      loaded();
      await ready;
      await flush();
      // The layout under the fallback measurer is unchanged, so the redraw returns early.
      expect(calls.map((c) => [c.phase, c.rebuilt])).toEqual([["mount", true], ["fonts", false]]);
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });

  it("fires fonts with rebuilt: true when the font-load redraw lays out anew", async () => {
    let loaded!: () => void;
    const ready = new Promise<void>((r) => { loaded = r; });
    Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready } });
    try {
      const spec: TableSpec = { ...SINGLE, column_width: 60, column_wrap: true };
      const calls: TableRenderCtx[] = [];
      const { card } = mount({ spec, onRender: (ctx) => calls.push(ctx) });
      await flush();
      const before = card.querySelector("table");
      // A layout that differs at font load (here through the spec object the mount holds, as a
      // webfont's wider glyphs would) rebuilds.
      spec.column_width = 70;
      loaded();
      await ready;
      await flush();
      expect(calls.map((c) => [c.phase, c.rebuilt])).toEqual([["mount", true], ["fonts", true]]);
      expect(calls[1]!.table[0]).toBe(card.querySelector("table"));
      expect(calls[1]!.table[0]).not.toBe(before);
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });

  it("fires fonts for a column_width table with text cells too, and not for one without either", async () => {
    const phases = async (spec: TableSpec, rows: TidyRow[]): Promise<string[]> => {
      let loaded!: () => void;
      const ready = new Promise<void>((r) => { loaded = r; });
      Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready } });
      try {
        const calls: TableRenderCtx[] = [];
        mount({ spec, rows, onRender: (ctx) => calls.push(ctx) });
        await flush();
        loaded();
        await ready;
        await flush();
        return calls.map((c) => c.phase);
      } finally {
        delete (document as unknown as { fonts?: unknown }).fonts;
      }
    };
    const textRows = SINGLE_ROWS.map((r, i) => (i === 0 ? { ...r, value: "Yes" } : r)) as TidyRow[];
    expect(await phases({ ...SINGLE, column_width: 60 }, textRows)).toEqual(["mount", "fonts"]);
    expect(await phases({ ...SINGLE, column_width: 60 }, SINGLE_ROWS)).toEqual(["mount"]);
  });

  it("dispatches a bubbling tbl-render with the same detail", async () => {
    const calls: TableRenderCtx[] = [];
    const events: TableRenderCtx[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    document.body.addEventListener("tbl-render", (e) => events.push((e as CustomEvent<TableRenderCtx>).detail));
    mountTable(container, { spec: SINGLE, rows: SINGLE_ROWS, onRender: (ctx) => calls.push(ctx) });
    await flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toBe(calls[0]);
  });

  it("reports every pane's table on a multi-pane figure", async () => {
    const calls: TableRenderCtx[] = [];
    const { card } = mount({ spec: PANES, rows: PANES_ROWS, onRender: (ctx) => calls.push(ctx) });
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.table).toEqual(Array.from(card.querySelectorAll("table")));
    expect(calls[0]!.table).toHaveLength(2);
  });

  it("fires nothing after teardown, the deferred mount call included", async () => {
    const calls: TableRenderCtx[] = [];
    const events: unknown[] = [];
    document.body.addEventListener("tbl-render", (e) => events.push(e));
    const { teardown } = mount({ onRender: (ctx) => calls.push(ctx) });
    teardown();
    await flush();
    expect(calls).toHaveLength(0);
    expect(events).toHaveLength(0);
  });
});

describe("heading, row-label and corner markers", () => {
  const spec: TableSpec = {
    ...SINGLE, sort: false, collapsible: undefined,
    footnotes: { "1": "One.", "2": "Two.", "3": "Three.", a: "Letter." },
    header_footnotes: { "2001": "1,3" }, row_footnotes: { "$25k+": "2" }, corner_footnote: "a",
    stub_header: "Size of income",
  };

  it("draws each marker live, after the label", () => {
    const { card } = mount({ spec });
    const th = card.querySelector('thead th[data-col="2001"]')!;
    expect(th.textContent).toBe("20011,3");
    expect(th.querySelector("sup")!.textContent).toBe("1,3");
    expect(card.querySelector('thead th[data-col="2002"] sup')).toBeNull();
    const stub = Array.from(card.querySelectorAll("tbody th.tbl-table-stub")).find((el) => el.textContent!.startsWith("$25k+"))!;
    expect(stub.querySelector("sup")!.textContent).toBe("2");
    expect(Array.from(card.querySelectorAll("tbody th.tbl-table-stub sup"))).toHaveLength(1);
    const corner = card.querySelector("thead th.tbl-table-stub-header")!;
    expect(corner.textContent).toBe("Size of incomea");
    expect(corner.querySelector("sup")!.textContent).toBe("a");
  });

  it("keys row_footnotes by the raw label, marking every row with it", () => {
    const s: TableSpec = { ...SINGLE, row_labels: { "Under $25k": "Under $25,000" }, row_footnotes: { "Under $25k": "1" } };
    const { card } = mount({ spec: s });
    const marked = Array.from(card.querySelectorAll("tbody th.tbl-table-stub"))
      .filter((th) => th.querySelector("sup") != null).map((th) => th.textContent);
    expect(marked).toEqual(["Under $25,0001", "Under $25,0001"]);
    const svg = buildTableExportSvg(s, SINGLE_ROWS);
    const png = Array.from(svg.querySelectorAll(".tbl-table-row > text")).filter((x) => x.querySelector("tspan.tbl-table-fn-marker"));
    expect(png.map((x) => x.textContent)).toEqual(["Under $25,0001", "Under $25,0001"]);
  });

  it("does nothing for a header_footnotes key no column has", () => {
    const s: TableSpec = { ...SINGLE, header_footnotes: { "1999": "1" } };
    const { card } = mount({ spec: s });
    expect(card.querySelector("thead sup")).toBeNull();
    expect(buildTableExportSvg(s, SINGLE_ROWS).querySelector(".tbl-table-header tspan.tbl-table-fn-marker")).toBeNull();
  });

  it("draws corner_footnote alone in a corner without stub_header, in every pane", () => {
    const s: TableSpec = { ...PANES, corner_footnote: "x" };
    const { card } = mount({ spec: s, rows: PANES_ROWS });
    expect(Array.from(card.querySelectorAll("th.tbl-table-stub-header")).map((th) => th.textContent)).toEqual(["x", "x"]);
    const svg = buildTableExportSvg(s, PANES_ROWS);
    const corners = Array.from(svg.querySelectorAll(".tbl-table-header > text"))
      .filter((x) => x.getAttribute("text-anchor") === "start" && x.textContent === "x");
    expect(corners).toHaveLength(2);
  });

  it("draws each marker in the PNG export", () => {
    const svg = buildTableExportSvg(spec, SINGLE_ROWS);
    const markers = Array.from(svg.querySelectorAll(".tbl-table-header tspan.tbl-table-fn-marker")).map((t) => t.textContent);
    expect(markers.sort()).toEqual(["1,3", "a"]);
    const rowMarkers = Array.from(svg.querySelectorAll(".tbl-table-row tspan.tbl-table-fn-marker"));
    const rowLabelMarker = rowMarkers.find((t) => t.parentElement!.textContent!.startsWith("$25k+"));
    expect(rowLabelMarker?.textContent).toBe("2");
    // The header marker follows the "2001" label in its <text>.
    const header = Array.from(svg.querySelectorAll(".tbl-table-header text")).find((t) => t.textContent === "20011,3");
    expect(header).toBeDefined();
  });

  it("draws header markers on every pane of a multi-pane table, live and in the PNG", () => {
    const paneSpec: TableSpec = { ...PANES, header_footnotes: { "2002": "x" } };
    const { card } = mount({ spec: paneSpec, rows: PANES_ROWS });
    expect(Array.from(card.querySelectorAll('thead th[data-col="2002"] sup')).map((s) => s.textContent)).toEqual(["x", "x"]);
    const svg = buildTableExportSvg(paneSpec, PANES_ROWS);
    expect(Array.from(svg.querySelectorAll(".tbl-table-header tspan.tbl-table-fn-marker")).map((t) => t.textContent)).toEqual(["x", "x"]);
  });

  it("leaves the PNG of a spec without them byte-identical", () => {
    const hash = (s: TableSpec, r: TidyRow[]) => createHash("sha256").update(serializeExportSvg(buildTableExportSvg(s, r))).digest("hex");
    expect(hash(SINGLE, SINGLE_ROWS)).toBe(BASELINE.singleExport);
    expect(hash(PANES, PANES_ROWS)).toBe(BASELINE.panesExport);
  });
});

describe("marker width: wrapping, clamping and alignment", () => {
  const measure = makeMeasureText(); // the fallback, s.length * fontPx * 0.6, with getContext stubbed
  const header = (s: string) => richWidth(s, 12, 700, measure);

  it("each marker counts in its column's width", () => {
    const base: TableSpec = { ...SINGLE, sort: false, collapsible: undefined, stub_header: "A very long corner label here" };
    const lay = (s: TableSpec) => layoutTable(buildTableModel(s, SINGLE_ROWS), { measureText: measure, ...layoutOptionsFromSpec(s) });
    const plain = lay(base);
    const corner = lay({ ...base, corner_footnote: "a,b" });
    expect(corner.stubWidth).toBeCloseTo(plain.stubWidth + measure("a,b", HEADER_MARKER_SIZE, 700), 5);
    const noCorner: TableSpec = { ...base, stub_header: undefined, row_labels: { "$25k+": "A much longer row label" } };
    const row = lay({ ...noCorner, row_footnotes: { "$25k+": "1,2" } });
    expect(row.stubWidth).toBeCloseTo(lay(noCorner).stubWidth + measure("1,2", BODY_MARKER_SIZE, 400), 5);
    const wide: TableSpec = { ...base, header_labels: { "2001": "A long column heading" } };
    const head = lay({ ...wide, header_footnotes: { "2001": "1,3" } });
    expect(head.colW[0]).toBeCloseTo(lay(wide).colW[0]! + measure("1,3", HEADER_MARKER_SIZE, 700), 5);
  });

  it("wrapWithMarker glues the marker to the last word, which then wraps with it", () => {
    const markW = measure("12", HEADER_MARKER_SIZE, 700);
    // A width "Total returns" fits alone but not with the marker after it.
    const avail = header("Total returns") + markW / 2;
    expect(wrapWithMarker("Total returns", 0, avail, 9, header)).toEqual(["Total returns"]);
    expect(wrapWithMarker("Total returns", markW, avail, 9, header)).toEqual(["Total", "returns"]);
  });

  it("wrapWithMarker clamps with an ellipsis that leaves the marker room", () => {
    const markW = measure("1,3", HEADER_MARKER_SIZE, 700);
    const label = "Adjusted gross income bracket total amount";
    const avail = 90;
    const lines = wrapWithMarker(label, markW, avail, 2, header);
    expect(lines).toHaveLength(2);
    expect(lines[1]!.endsWith("\u2026")).toBe(true);
    for (const ln of lines.slice(0, 1)) expect(header(ln)).toBeLessThanOrEqual(avail);
    expect(header(lines[1]!) + markW).toBeLessThanOrEqual(avail);
  });

  const long: TableSpec = {
    ...SINGLE, sort: false, collapsible: undefined, header_max_lines: 2, column_width: 90,
    header_labels: { "2001": "Adjusted gross income bracket total amount" },
    header_footnotes: { "2001": "1,3" },
  };

  it("PNG: a header clamped from 3 lines into 2 ends in an ellipsis, then the marker", () => {
    const svg = buildTableExportSvg(long, SINGLE_ROWS);
    const marker = Array.from(svg.querySelectorAll(".tbl-table-header tspan.tbl-table-fn-marker"))[0]!;
    expect(marker.textContent).toBe("1,3");
    const text = marker.parentElement!;
    const lines = Array.from(text.children).filter((c) => c !== marker).map((c) => c.textContent);
    expect(lines).toHaveLength(2);
    expect(lines[1]!.endsWith("\u2026")).toBe(true);
    // The layout reserved the marker's width on that line, inside the column.
    const layout = tableExportLayout(buildTableModel(long, SINGLE_ROWS), long, measure);
    const entry = layout.header[layout.header.length - 1]!.find((e) => e.cell.leafKey === "2001")!;
    expect(entry.lines).toEqual(lines);
    expect(header(lines[1]!) + measure("1,3", HEADER_MARKER_SIZE, 700)).toBeLessThanOrEqual(entry.rect.w - 16);
  });

  it("live: a marked, clamped header is laid out at its cell's width, its marker after the ellipsis", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "TH" ? 90 : 700; // jsdom has no stylesheet: no padding, 12 px, weight 700
    });
    try {
      const { card } = mount({ spec: long });
      const inner = card.querySelector('thead th[data-col="2001"] .tbl-table-header-clamp')!;
      expect(inner.classList.contains("is-fitted")).toBe(true);
      expect(inner.querySelectorAll("br")).toHaveLength(1);
      const last = inner.lastElementChild!;
      expect(last.tagName).toBe("SUP");
      expect(last.textContent).toBe("1,3");
      const textLines = inner.textContent!.slice(0, -"1,3".length);
      const expected = wrapWithMarker(
        "Adjusted gross income bracket total amount", measure("1,3", 12 * 0.7, 700), 90, 2, header,
      );
      expect(textLines).toBe(expected.join(""));
      expect(textLines.endsWith("\u2026")).toBe(true);
    } finally {
      width.mockRestore();
    }
  });

  it("live: without a width (detached) the header keeps its label and marker as rendered", () => {
    const { card } = mount({ spec: long });
    const inner = card.querySelector('thead th[data-col="2001"] .tbl-table-header-clamp')!;
    expect(inner.classList.contains("is-fitted")).toBe(false);
    expect(inner.textContent).toBe("Adjusted gross income bracket total amount1,3");
  });

  it("stub_wrap: the row-label marker wraps with the last word, and the PNG draws it there", () => {
    // Wide enough (100 + 2 x 200 px) that the PNG keeps the natural layout rather than stretching it.
    const s: TableSpec = { ...SINGLE, stub_wrap: true, stub_width: 100, column_width: 200, row_footnotes: { "$25k+": "1,2,3" },
      row_labels: { "$25k+": "Returns of $25,000 or more" } };
    const svg = buildTableExportSvg(s, SINGLE_ROWS);
    const marked = Array.from(svg.querySelectorAll(".tbl-table-row > text"))
      .find((x) => x.querySelector("tspan.tbl-table-fn-marker"))!;
    const lines = Array.from(marked.children).filter((c) => !c.classList.contains("tbl-table-fn-marker")).map((c) => c.textContent);
    // The layout wraps with the marker glued to "more" (wrapWithMarker), at the PNG's stub width.
    const model = buildTableModel(s, SINGLE_ROWS);
    const layout = tableExportLayout(model, s, measure);
    const row = layout.rows.find((r) => "row" in r && r.row.label.startsWith("Returns"))!;
    expect("row" in row && row.stubLines).toEqual(lines);
    const avail = layout.stubWidth - 16 - ("row" in row ? row.row.level : 0) * 14; // padding, indent
    const rowMeasure = (x: string) => richWidth(x, 13, 400, measure);
    const glued = wrapWithMarker("Returns of $25,000 or more", measure("1,2,3", BODY_MARKER_SIZE, 400), avail, 99, rowMeasure);
    expect("row" in row && row.stubLines).toEqual(glued);
    // "or more" fits a line alone but not with the marker after it, so "more" goes down with it.
    expect(glued.slice(-2)).toEqual(["or", "more"]);
    expect(wrapWithMarker("Returns of $25,000 or more", 0, avail, 99, rowMeasure).slice(-1)).toEqual(["or more"]);
  });

  it("PNG: a rich header's marker aligns with its label as one run, centred or right-aligned", () => {
    const label = "Rate \\(\\sigma\\)";
    for (const align of ["center", "right"] as const) {
      const s: TableSpec = {
        ...SINGLE, sort: false, collapsible: undefined, column_width: 120, header_labels: { "2001": label },
        header_footnotes: { "2001": "1" }, column_align: align,
      };
      const svg = buildTableExportSvg(s, SINGLE_ROWS);
      const marker = svg.querySelector(".tbl-table-header tspan.tbl-table-fn-marker")!;
      const text = marker.parentElement!;
      const w = header(label);
      const markW = measure("1", HEADER_MARKER_SIZE, 700);
      const model = buildTableModel(s, SINGLE_ROWS);
      const layout = tableExportLayout(model, s, measure);
      const rect = layout.header[layout.header.length - 1]!.find((e) => e.cell.leafKey === "2001")!.rect;
      const start = Number(text.firstElementChild!.getAttribute("x"));
      const end = Number(marker.getAttribute("x")) + markW;
      expect(end - start).toBeCloseTo(w + markW, 5);
      if (align === "center") expect((start + end) / 2).toBeCloseTo(rect.x + rect.w / 2, 5);
      else expect(end).toBeCloseTo(rect.x + rect.w - 8, 5);
    }
  });
});

describe("marker links", () => {
  /** Every marker link in `card`, with the element its href names. */
  function links(card: HTMLElement): Array<{ a: HTMLAnchorElement; target: Element | null }> {
    return Array.from(card.querySelectorAll<HTMLAnchorElement>("sup > a")).map((a) => ({
      a, target: card.querySelector(`[id="${CSS_ESCAPE(decodeURIComponent(a.getAttribute("href")!.slice(1)))}"]`),
    }));
  }
  const CSS_ESCAPE = (s: string) => s.replace(/["\\]/g, "\\$&");

  it("links each cell marker to its note in the same card", () => {
    const { card } = mount();
    const found = links(card);
    expect(found.map((l) => l.a.textContent)).toEqual(["1", "1", "2", "a"]);
    for (const { a, target } of found) {
      expect(target).not.toBeNull();
      expect(target!.closest(".tbl-table-footnotes")).not.toBeNull();
      expect(target!.querySelector("sup")!.textContent).toBe(a.textContent);
      expect(a.getAttribute("aria-label")).toBe(`Note ${a.textContent}`);
    }
    // A two-marker cell keeps its text, each marker its own link.
    const two = Array.from(card.querySelectorAll("tbody td sup")).find((s) => s.textContent === "1,2")!;
    expect(two.querySelectorAll("a")).toHaveLength(2);
  });

  it("uses the #<prefix>-note-<marker> form", () => {
    const { card } = mount();
    const href = card.querySelector("sup > a")!.getAttribute("href")!;
    expect(href).toMatch(/^#[^#\s]+-note-1$/);
  });

  it("percent-encodes the id in the href", () => {
    const rows = SINGLE_ROWS.map((r, i) => (i === 0 ? { ...r, fn: "†" } : r)) as TidyRow[];
    const { card } = mount({ spec: { ...SINGLE, footnotes: { ...SINGLE.footnotes, "†": "Dagger." } }, rows });
    const a = Array.from(card.querySelectorAll<HTMLAnchorElement>("sup > a")).find((x) => x.textContent === "†")!;
    expect(a.getAttribute("href")).toMatch(/-note-%E2%80%A0$/);
    const target = links(card).find((l) => l.a === a)!.target!;
    expect(target.id).toMatch(/-note-†$/);
    expect(target.textContent).toContain("Dagger.");
  });

  it("links a marker with no listed note to nothing", () => {
    const rows = SINGLE_ROWS.map((r, i) => (i === 0 ? { ...r, fn: "9" } : r)) as TidyRow[];
    const { card } = mount({ rows });
    const nine = Array.from(card.querySelectorAll("tbody td sup")).find((s) => s.textContent === "9")!;
    expect(nine.querySelector("a")).toBeNull();
  });

  it("links each pane's marker to that pane's own note, and a flat marker to the figure note", () => {
    const { card } = mount({ spec: PANES, rows: PANES_ROWS });
    const found = links(card);
    expect(found.map((l) => l.a.textContent)).toEqual(["1", "1", "x"]);
    const panes = Array.from(card.querySelectorAll(".tbl-pane"));
    expect(found[0]!.target!.closest(".tbl-pane")).toBe(panes[0]);
    expect(found[0]!.target!.textContent).toContain("Single note.");
    expect(found[1]!.target!.closest(".tbl-pane")).toBe(panes[1]);
    expect(found[1]!.target!.textContent).toContain("Joint note.");
    expect(found[2]!.target!.closest(".tbl-pane")).toBeNull();
    expect(found[2]!.target!.textContent).toContain("Figure note.");
    expect(found[0]!.target!.id).toMatch(/^(.+)-p0-note-1$/);
    const prefix = /^(.+)-p0-note-1$/.exec(found[0]!.target!.id)![1];
    expect(found[1]!.target!.id).toBe(`${prefix}-p1-note-1`);
    expect(found[2]!.target!.id).toBe(`${prefix}-note-x`);
  });

  it("links heading, row-label and corner markers", () => {
    const spec: TableSpec = {
      ...SINGLE, sort: false, collapsible: undefined,
      header_footnotes: { "2001": "1" }, row_footnotes: { "$25k+": "2" }, corner_footnote: "a",
    };
    const { card } = mount({ spec });
    for (const sel of ['thead th[data-col="2001"] sup > a', "tbody th.tbl-table-stub sup > a", "th.tbl-table-stub-header sup > a"]) {
      const a = card.querySelector(sel);
      expect(a, sel).not.toBeNull();
    }
    for (const { target } of links(card)) expect(target).not.toBeNull();
  });

  it("does not put a link inside a sortable header's button", () => {
    const spec: TableSpec = { ...SINGLE, header_footnotes: { "2001": "1" } };
    const { card } = mount({ spec });
    const th = card.querySelector('thead th[data-col="2001"]')!;
    expect(th.querySelector("sup")!.textContent).toBe("1");
    expect(th.querySelector("a")).toBeNull();
  });

  it("gives two tables on one page distinct ids", () => {
    const a = mount();
    const b = mount();
    const ids = (card: HTMLElement) => Array.from(card.querySelectorAll("[id]")).map((e) => e.id).filter((id) => id.includes("-note-"));
    const idsA = ids(a.card);
    const idsB = ids(b.card);
    expect(idsA.length).toBe(3);
    expect(idsA.filter((id) => idsB.includes(id))).toEqual([]);
    // Each link resolves within its own card.
    for (const { target } of links(b.card)) expect(target).not.toBeNull();
    expect(document.querySelectorAll(`[id="${idsB[0]}"]`)).toHaveLength(1);
  });

  it("keeps the ids and links across a rebuild", () => {
    const ro = fakeResizeObserver();
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(700);
    try {
      const spec: TableSpec = { ...SINGLE, column_width: 80 };
      const { card } = mount({ spec });
      const before = Array.from(card.querySelectorAll(".tbl-table-footnotes > div")).map((d) => d.id);
      expect(before.every((id) => id.includes("-note-"))).toBe(true);
      const table = card.querySelector("table");
      // Force a rebuild: a different layout.
      spec.column_width = 90;
      ro.fire();
      expect(card.querySelector("table")).not.toBe(table);
      const after = Array.from(card.querySelectorAll(".tbl-table-footnotes > div")).map((d) => d.id);
      expect(after).toEqual(before);
      for (const { target } of links(card)) expect(target).not.toBeNull();
    } finally {
      width.mockRestore();
    }
  });
});

describe("caption", () => {
  it("names the table with the figure title", () => {
    const { card } = mount();
    const cap = card.querySelector("table > caption")!;
    expect(cap.textContent).toBe(SINGLE.title);
    expect(cap.className).toBe("tbl-visually-hidden");
    expect(card.querySelector("table")!.firstElementChild).toBe(cap);
  });

  it("names each pane's table with the figure title and the pane title", () => {
    const { card } = mount({ spec: PANES, rows: PANES_ROWS });
    expect(Array.from(card.querySelectorAll("table > caption")).map((c) => c.textContent)).toEqual([
      "Returns by filing status — Single returns",
      "Returns by filing status — j",
    ]);
  });

  it("uses the figure title alone for a pane whose title is empty", () => {
    const { card } = mount({ spec: { ...PANES, pane_titles: { s: "" } }, rows: PANES_ROWS });
    expect(Array.from(card.querySelectorAll("table > caption")).map((c) => c.textContent)).toEqual([
      "Returns by filing status",
      "Returns by filing status — j",
    ]);
  });

  it("is absent from the PNG export, which draws markers as text", () => {
    const svg = buildTableExportSvg({ ...SINGLE, corner_footnote: "a" }, SINGLE_ROWS);
    expect(svg.querySelector("caption, a")).toBeNull();
    expect(serializeExportSvg(svg)).not.toContain("Returns by size of income —");
  });

  it("is in the styles as visually hidden, not display:none", async () => {
    const { CHART_CSS } = await import("../src/embed/styles");
    const rule = /\.tbl-visually-hidden\s*\{([^}]*)\}/.exec(CHART_CSS)?.[1] ?? "";
    expect(rule).toMatch(/height:\s*1px/);
    expect(rule).toMatch(/margin:\s*0 0 -1px/);
    expect(rule).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(rule).not.toMatch(/display:\s*none/);
    // A linked marker keeps the marker's look, and underlines on hover.
    expect(CHART_CSS).toMatch(/\.tbl-table sup > a \{\s*color: inherit;\s*text-decoration: none;\s*\}/);
    expect(CHART_CSS).toMatch(/\.tbl-table sup > a:hover \{ text-decoration: underline; \}/);
  });
});

describe("headingLevel", () => {
  it("defaults to h3 and a div pane title", () => {
    const { card } = mount({ spec: PANES, rows: PANES_ROWS });
    expect(card.querySelector(".figure-title")!.tagName).toBe("H3");
    expect(card.querySelector(".tbl-pane-title")!.tagName).toBe("DIV");
  });

  it("sets the title element, and the pane titles one level below", () => {
    const { card } = mount({ spec: PANES, rows: PANES_ROWS, headingLevel: 2 });
    const title = card.querySelector(".figure-title")!;
    expect(title.tagName).toBe("H2");
    expect(title.textContent).toBe(PANES.title);
    expect(Array.from(card.querySelectorAll(".tbl-pane-title")).map((e) => e.tagName)).toEqual(["H3", "H3"]);
  });

  it("caps the pane titles at h6", () => {
    const { card } = mount({ spec: PANES, rows: PANES_ROWS, headingLevel: 6 });
    expect(card.querySelector(".figure-title")!.tagName).toBe("H6");
    expect(card.querySelector(".tbl-pane-title")!.tagName).toBe("H6");
  });

  it("throws on any other level", () => {
    for (const bad of [1, 7, 2.5]) {
      expect(() => mount({ headingLevel: bad as 2 })).toThrow(/headingLevel must be 2, 3, 4, 5 or 6/);
    }
  });

  it("works on a single table", () => {
    const { card } = mount({ headingLevel: 4 });
    expect(card.querySelector(".figure-title")!.tagName).toBe("H4");
    expect(card.querySelector("h3")).toBeNull();
  });
});

describe("existing specs", () => {
  it.each([["single", SINGLE, SINGLE_ROWS], ["panes", PANES, PANES_ROWS]] as const)(
    "%s: the live DOM differs from before only by the links, note ids and captions",
    (key, spec, rows) => {
      const { container } = mount({ spec, rows });
      expect(container.innerHTML).not.toBe(BASELINE[key]);
      const base = document.createElement("div");
      base.innerHTML = BASELINE[key]!;
      base.normalize();
      expect(withoutTableLiveAdditions(container)).toBe(base.innerHTML);
    },
  );
});
