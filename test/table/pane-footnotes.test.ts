// @vitest-environment jsdom
//
// Per-pane footnotes (spec `footnotes: { <paneValue>: { <key>: text } }` on a multi-pane table):
// each pane's notes list directly under that pane, live and in the PNG export, and plain
// `"text"` entries list once below the last pane. Two panes that number their notes from 1 must
// each show their own "1", not one shared list where the first text per marker wins.
//
// Text measurement: getContext is stubbed to null, so every measurer uses the
// `s.length * fontPx * 0.6` fallback (src/table/measure.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mountTable } from "../../src/table/mount";
import { buildTableModel } from "../../src/table/model";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { paneFootnoteLists } from "../../src/table/pane-footnotes";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const spec: TableSpec = {
  title: "T", data: "d", value: "value",
  stub: [{ label: "row" }], header: ["per"],
  format: { default: { type: "number", decimals: 0 } },
  pane: "pane", pane_order: ["Shares", "Counts"], footnote_column: "fn",
  footnotes: { Counts: { "1": "Count note." }, Shares: { "1": "Share note." }, a: "Flat." },
};
const rows = [
  { pane: "Counts", row: "A", per: "2026", value: "1234", fn: "1" },
  { pane: "Shares", row: "A", per: "2026", value: "12", fn: "1" },
  { pane: "Shares", row: "B", per: "2026", value: "13", fn: "a" },
] as unknown as TidyRow[];

function mount(s: TableSpec, rs: TidyRow[]): HTMLElement {
  const container = document.createElement("div");
  mountTable(container, { spec: s, rows: rs });
  return container;
}

const lines = (block: Element | null | undefined): string[] =>
  block ? Array.from(block.children).map((c) => c.textContent ?? "") : [];

/** The live lists: each pane's (by its title), then the figure-level list outside every pane. */
function liveLists(container: HTMLElement): { panes: Array<[string, string[]]>; figure: string[] } {
  const panes = Array.from(container.querySelectorAll(".tbl-pane")).map((p): [string, string[]] => [
    p.querySelector(".tbl-pane-title")?.textContent ?? "",
    lines(p.querySelector(".tbl-pane-footnotes")),
  ]);
  const figure = Array.from(container.querySelectorAll(".tbl-table-footnotes")).filter((b) => b.closest(".tbl-pane") == null);
  expect(figure.length).toBeLessThanOrEqual(1);
  return { panes, figure: lines(figure[0]) };
}

describe("paneFootnoteLists", () => {
  it("splits per-pane maps from the flat entries, for the drawn panes only", () => {
    const { perPane, figure } = paneFootnoteLists(spec, ["Shares", "Counts"]);
    expect([...perPane]).toEqual([
      ["Shares", [{ marker: "1", text: "Share note." }]],
      ["Counts", [{ marker: "1", text: "Count note." }]],
    ]);
    expect(figure).toEqual([{ marker: "a", text: "Flat." }]);
    expect([...paneFootnoteLists(spec, ["Shares"]).perPane.keys()]).toEqual(["Shares"]);
  });

  it("a flat-only map is all figure-level, in spec order", () => {
    const flat: TableSpec = { ...spec, footnotes: { b: "Bee.", a: "Ay." } };
    const { perPane, figure } = paneFootnoteLists(flat, ["Shares", "Counts"]);
    expect(perPane.size).toBe(0);
    expect(figure).toEqual([{ marker: "b", text: "Bee." }, { marker: "a", text: "Ay." }]);
  });
});

describe("a pane's markers resolve to its own map first, then the flat entries", () => {
  it("the pane model's notes are its own, then the flat ones", () => {
    const shares = rows.filter((r) => r.pane === "Shares");
    expect(buildTableModel(spec, shares).footnotes).toEqual([
      { marker: "1", text: "Share note." }, { marker: "a", text: "Flat." },
    ]);
    const clash: TableSpec = { ...spec, footnotes: { "1": "Flat one.", Shares: { "1": "Share note." } } };
    expect(buildTableModel(clash, shares).footnotes).toEqual([{ marker: "1", text: "Share note." }]);
  });
});

describe("live: each pane lists its own notes under it", () => {
  it("Shares lists its note, Counts its own, the flat note once after the panes", () => {
    const c = mount(spec, rows);
    expect(liveLists(c)).toEqual({
      panes: [["Shares", ["1 Share note."]], ["Counts", ["1 Count note."]]],
      figure: ["a Flat."],
    });
    // The figure-level list follows the last pane.
    const lastPane = Array.from(c.querySelectorAll(".tbl-pane")).at(-1)!;
    const fig = Array.from(c.querySelectorAll(".tbl-table-footnotes")).find((b) => b.closest(".tbl-pane") == null)!;
    expect(lastPane.compareDocumentPosition(fig) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The pane list sits outside the pane's horizontal scroll, as the figure list sits outside it.
    expect(c.querySelector(".figure-canvas-scroll .tbl-pane-footnotes")).toBeNull();
  });

  it("a pane absent from pane_order contributes nothing", () => {
    const s: TableSpec = { ...spec, footnotes: { ...spec.footnotes, Other: { "2": "Other note." } } };
    const rs = [...rows, { pane: "Other", row: "A", per: "2026", value: "5", fn: "2" }] as unknown as TidyRow[];
    const c = mount(s, rs);
    expect(c.textContent).not.toContain("Other note.");
    expect(liveLists(c).panes.map(([t]) => t)).toEqual(["Shares", "Counts"]);
  });

  it("a pane with no map of its own draws no list of its own", () => {
    const s: TableSpec = { ...spec, footnotes: { Counts: { "1": "Count note." } } };
    const c = mount(s, rows);
    expect(liveLists(c)).toEqual({ panes: [["Shares", []], ["Counts", ["1 Count note."]]], figure: [] });
    expect(c.querySelectorAll(".tbl-pane-footnotes").length).toBe(1);
  });

  it("flat-only footnotes stay one figure-level list, no pane lists", () => {
    const c = mount({ ...spec, footnotes: { "1": "One.", a: "Flat." } }, rows);
    expect(liveLists(c)).toEqual({ panes: [["Shares", []], ["Counts", []]], figure: ["1 One.", "a Flat."] });
  });
});

describe("PNG: each pane lists its own notes under it", () => {
  const textY = (t: Element): number => Number(t.getAttribute("y"));
  const svgTexts = (g: Element | null | undefined): string[] =>
    g ? Array.from(g.children).filter((c) => c.localName === "text").map((t) => t.textContent ?? "") : [];

  it("the three lists in the same places as live, by y order", () => {
    const root = buildTableExportSvg(spec, rows);
    const paneGroups = Array.from(root.querySelectorAll("g.tbl-pane-footnotes"));
    expect(paneGroups.map(svgTexts)).toEqual([["1 Share note."], ["1 Count note."]]);
    expect(svgTexts(root.querySelector("g.tbl-figure-footnotes"))).toEqual(["a Flat."]);
    const title = (s: string) => Array.from(root.children).find((c) => c.localName === "text" && c.textContent === s)!;
    const first = (g: Element) => textY(g.querySelector("text")!);
    const ys = [
      textY(title("Shares")), first(paneGroups[0]!),
      textY(title("Counts")), first(paneGroups[1]!),
      first(root.querySelector("g.tbl-figure-footnotes")!),
    ];
    expect(ys).toEqual([...ys].sort((p, q) => p - q));
    expect(new Set(ys).size).toBe(ys.length);
    // Each pane list sits below its pane's table body.
    const bodies = Array.from(root.children).filter((c) => c.localName === "svg");
    bodies.forEach((b, i) => {
      const bottom = Number(b.getAttribute("y")) + Number(b.getAttribute("height"));
      expect(first(paneGroups[i]!)).toBeGreaterThan(bottom);
    });
  });

  it("a pane absent from pane_order contributes nothing", () => {
    const s: TableSpec = { ...spec, footnotes: { ...spec.footnotes, Other: { "2": "Other note." } } };
    const rs = [...rows, { pane: "Other", row: "A", per: "2026", value: "5", fn: "2" }] as unknown as TidyRow[];
    const root = buildTableExportSvg(s, rs);
    expect(root.textContent).not.toContain("Other note.");
    expect(root.querySelectorAll("g.tbl-pane-footnotes").length).toBe(2);
  });

  it("flat-only footnotes stay one figure-level list, no pane lists", () => {
    const root = buildTableExportSvg({ ...spec, footnotes: { "1": "One.", a: "Flat." } }, rows);
    expect(root.querySelectorAll("g.tbl-pane-footnotes").length).toBe(0);
    expect(svgTexts(root.querySelector("g.tbl-figure-footnotes"))).toEqual(["1 One.", "a Flat."]);
  });
});

describe("a table without pane ignores per-pane maps", () => {
  it("lists only the plain entries, live and in the PNG", () => {
    const { pane: _p, pane_order: _o, ...single } = spec;
    const rs = rows.filter((r) => r.pane === "Shares");
    expect(lines(mount(single, rs).querySelector(".tbl-table-footnotes"))).toEqual(["a Flat."]);
    const g = buildTableExportSvg(single, rs).querySelector("g.tbl-table-footnotes")!;
    expect(Array.from(g.children).filter((c) => c.localName === "text").map((t) => t.textContent)).toEqual(["a Flat."]);
  });
});
