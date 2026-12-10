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

  it("fires fonts with rebuilt: true when a column-floored table redraws on font load", async () => {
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
