// @vitest-environment jsdom
//
// A multi-pane table has one footnote block: `footnotes` is a flat `{ <key>: "text" }` map, listed
// once below the last pane, live and in the PNG export, and every pane's markers link to that one
// list. A per-pane map (`{ <paneValue>: { <key>: "text" } }`) is a validation error.
//
// Text measurement: getContext is stubbed to null, so every measurer uses the
// `s.length * fontPx * 0.6` fallback (src/table/measure.ts).
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { mountTable } from "../../src/table/mount";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { validateTableSpec } from "../../src/spec/table-validate";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
afterEach(() => {
  document.body.replaceChildren();
});

const spec: TableSpec = {
  title: "T", data: "d", value: "value",
  stub: [{ label: "row" }], header: ["per"],
  format: { default: { type: "number", decimals: 0 } },
  pane: "pane", pane_order: ["Shares", "Counts"], footnote_column: "fn",
  footnotes: { "1": "One.", a: "Flat." },
};
const rows = [
  { pane: "Counts", row: "A", per: "2026", value: "1234", fn: "1" },
  { pane: "Shares", row: "A", per: "2026", value: "12", fn: "1" },
  { pane: "Shares", row: "B", per: "2026", value: "13", fn: "a" },
] as unknown as TidyRow[];

function mount(s: TableSpec = spec, rs: TidyRow[] = rows): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  mountTable(container, { spec: s, rows: rs });
  return container;
}

const lines = (block: Element): string[] => Array.from(block.children).map((c) => c.textContent ?? "");

describe("validation: per-pane footnote maps were removed", () => {
  it("a per-pane map is an error saying so, one per map, with no other error for it", () => {
    const r = validateTableSpec({ ...spec, footnotes: { a: "Flat.", Counts: { "1": "Count note." }, Shares: { "1": "Share note." } } } as unknown);
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual([
      'footnotes.Counts: per-pane footnote maps were removed; a table lists one block of footnotes, so give each note once, as "<key>": "text"',
      'footnotes.Shares: per-pane footnote maps were removed; a table lists one block of footnotes, so give each note once, as "<key>": "text"',
    ]);
  });

  it("is an error on a table without pane too", () => {
    const { pane: _p, pane_order: _o, ...single } = spec;
    const r = validateTableSpec({ ...single, footnotes: { Shares: { "1": "Share note." } } } as unknown);
    expect(r.errors).toEqual([expect.stringMatching(/^footnotes\.Shares: per-pane footnote maps were removed/)]);
  });

  it("keeps the other structural errors beside it", () => {
    const r = validateTableSpec({ ...spec, bogus: 1, footnotes: { Shares: { "1": "S." } } } as unknown);
    expect(r.errors).toHaveLength(2);
    expect(r.errors.some((e) => /unknown property "bogus"/.test(e))).toBe(true);
    expect(r.errors.some((e) => /^footnotes\.Shares: per-pane footnote maps were removed/.test(e))).toBe(true);
  });

  it("a flat map is accepted; a non-string note is still an ordinary type error", () => {
    expect(validateTableSpec(spec).errors).toEqual([]);
    const r = validateTableSpec({ ...spec, footnotes: { a: 5 } } as unknown);
    expect(r.valid).toBe(false);
    expect(r.errors.join()).not.toMatch(/per-pane/);
  });
});

describe("live: one footnote block, below the last pane", () => {
  it("lists every note once, after the last pane and outside every pane", () => {
    const c = mount();
    const blocks = Array.from(c.querySelectorAll(".tbl-table-footnotes"));
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    expect(block.closest(".tbl-pane")).toBeNull();
    expect(lines(block)).toEqual(["1 One.", "a Flat."]);
    const lastPane = Array.from(c.querySelectorAll(".tbl-pane")).at(-1)!;
    expect(lastPane.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(c.querySelector(".tbl-pane-footnotes")).toBeNull();
  });

  it("every pane's markers link to the one list", () => {
    const c = mount();
    const anchors = Array.from(c.querySelectorAll<HTMLAnchorElement>(".tbl-pane sup > a"));
    // Shares: 1 and a; Counts: 1.
    expect(anchors.map((a) => a.textContent)).toEqual(["1", "a", "1"]);
    const block = c.querySelector(".tbl-table-footnotes")!;
    for (const a of anchors) {
      const target = c.querySelector(`[id="${decodeURIComponent(a.getAttribute("href")!.slice(1))}"]`);
      expect(target).not.toBeNull();
      expect(target!.parentElement).toBe(block);
    }
    expect(anchors[0]!.getAttribute("href")).toBe(anchors[2]!.getAttribute("href"));
  });

  it("ids stay unique per mount", () => {
    const a = mount();
    const b = mount();
    const ids = (c: HTMLElement) => Array.from(c.querySelectorAll(".tbl-table-footnotes > div"), (d) => d.id);
    expect(ids(a)).toHaveLength(2);
    expect(new Set([...ids(a), ...ids(b)]).size).toBe(4);
  });
});

describe("PNG: one footnote block, below the last pane", () => {
  const svgTexts = (g: Element): string[] =>
    Array.from(g.children).filter((c) => c.localName === "text").map((t) => t.textContent ?? "");

  it("lists the same notes as live, once, under the last pane's body", () => {
    const root = buildTableExportSvg(spec, rows);
    expect(root.querySelector("g.tbl-pane-footnotes")).toBeNull();
    const groups = root.querySelectorAll("g.tbl-figure-footnotes");
    expect(groups).toHaveLength(1);
    expect(svgTexts(groups[0]!)).toEqual(lines(mount().querySelector(".tbl-table-footnotes")!));
    const bodies = Array.from(root.children).filter((c) => c.localName === "svg");
    expect(bodies).toHaveLength(2);
    const last = bodies[1]!;
    const firstY = Number(groups[0]!.querySelector("text")!.getAttribute("y"));
    expect(firstY).toBeGreaterThan(Number(last.getAttribute("y")) + Number(last.getAttribute("height")));
  });
});
