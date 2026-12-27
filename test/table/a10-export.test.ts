// @vitest-environment jsdom
//
// Finding A10 (2026-10-15 debt review): table PNG-export geometry. Each block here pins one fix with
// a check that fails on the pre-fix code. The live/PNG comparison itself is test/table/parity.test.ts;
// these are the unit-level facts behind it (layout heights, clamp lines, header columns, rule ends).
import { describe, it, expect } from "vitest";
import { buildTableModel } from "../../src/table/model";
import { layoutTable, layoutOptionsFromSpec } from "../../src/table/layout";
import { renderTableSvg } from "../../src/table/render-svg";
import { mountTable } from "../../src/table/mount";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

const BS2 = "\\\\"; // the two-character `\\` hard-break token
const rowsOf = (rs: Array<Record<string, string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]))) as unknown as TidyRow[];

/** A two-tier table: one banner `banner` over leaves 2026/2027, one stub column. */
function bannerTable(banner: string, extra: Partial<TableSpec> = {}) {
  const spec: TableSpec = {
    title: "T", data: "d.csv", stub: [{ label: "row" }], header: ["opt", "per"], value: "value",
    format: { default: { decimals: 0 } }, ...extra,
  };
  const rows = rowsOf(["Alpha", "Beta"].flatMap((row, i) =>
    ["2026", "2027"].map((per, j) => ({ row, opt: "Option", per, value: 10 + i + j }))));
  return { spec: { ...spec, header_labels: { Option: banner, ...(extra.header_labels ?? {}) } }, rows };
}

/** The flanking rules of the (only) banner, plus the banner's rect. */
function bannerRules(spec: TableSpec, rows: TidyRow[], perChar: number) {
  const measure = (s: string) => s.length * perChar;
  const model = buildTableModel(spec, rows);
  const layout = layoutTable(model, { measureText: measure, ...layoutOptionsFromSpec(spec) });
  const svg = renderTableSvg(model, layout, { document, spec, measure });
  const rect = layout.header[0]![0]!.rect;
  const lines = Array.from(svg.querySelectorAll("g.tbl-table-header > line"))
    .filter((l) => l.getAttribute("y1") === String(rect.y + rect.h / 2))
    .map((l) => ({ x1: Number(l.getAttribute("x1")), x2: Number(l.getAttribute("x2")) }));
  return { rect, lines, layout };
}

describe("A10 banner flanking rules", () => {
  it("the estimate leaves no room (a narrow font): the rules are measured and run forwards", () => {
    // At 5 px/char a 38-char label is 190 px in a 240 px banner. The old 7 px/char estimate (266 px)
    // put each rule's inner end past its outer end (x1 > x2), across the label.
    const label = "Policy option with a long banner label";
    const t = bannerTable(label);
    const { rect, lines } = bannerRules({ ...t.spec, column_width: 120 }, t.rows, 5);
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l.x2).toBeGreaterThan(l.x1);
    const cx = rect.x + rect.w / 2;
    for (const l of lines) {
      // Clear of the measured label (half-width 2.5 px/char) by the 8 px gap.
      const nearEnd = l.x2 <= cx ? l.x2 : l.x1;
      expect(Math.abs(nearEnd - cx)).toBeGreaterThanOrEqual(label.length * 2.5 + 8 - 1e-9);
    }
  });

  it("with no room beside the label at all, no rule is drawn rather than an inverted one", () => {
    const label = "Policy option with a long banner label";
    const t = bannerTable(label);
    const { lines } = bannerRules(t.spec, t.rows, 5);
    // The banner fit made the cell exactly label + gaps + padding: nothing is left for a rule.
    expect(lines).toEqual([]);
  });

  it("a wide font (the estimate is narrower than the label): the rules stop short of the text", () => {
    const label = "WIDE BANNER";
    const t = bannerTable(label);
    // Widen the columns so there is room for rules, then measure at 10 px/char (> the 7 px estimate).
    const { rect, lines } = bannerRules({ ...t.spec, column_width: 150 }, t.rows, 10);
    expect(lines).toHaveLength(2);
    const cx = rect.x + rect.w / 2;
    expect(lines[0]!.x2).toBeCloseTo(cx - (label.length * 10) / 2 - 8);
    expect(lines[1]!.x1).toBeCloseTo(cx + (label.length * 10) / 2 + 8);
  });

  it("a `\\\\` label: the rules flank its widest line, not the whole string", () => {
    const label = `Income above ${BS2} threshold`; // widest line "Income above", 12 chars: the space before the break is not drawn
    const t = bannerTable(label);
    const { rect, lines } = bannerRules({ ...t.spec, column_width: 150 }, t.rows, 7);
    expect(lines).toHaveLength(2);
    const cx = rect.x + rect.w / 2;
    expect(lines[0]!.x2).toBeCloseTo(cx - (12 * 7) / 2 - 8);
    for (const l of lines) expect(l.x2).toBeGreaterThan(l.x1);
  });

  it("where the estimate draws a sound rule it is kept exactly (byte-identical banners)", () => {
    const label = "Option";
    const t = bannerTable(label);
    // 7.2 px/char measured (the jsdom fallback) against the 7 px/char estimate: sound.
    const { rect, lines } = bannerRules({ ...t.spec, column_width: 150 }, t.rows, 7.2);
    const cx = rect.x + rect.w / 2;
    expect(lines[0]!.x2).toBe(cx - (label.length * 7) / 2 - 8);
  });
});

describe("A10 `\\\\` heights", () => {
  it("a broken banner grows its tier by one header line per extra line (income-above-top-thresholds: ~15 px)", () => {
    const plain = bannerTable("Income above threshold");
    const broken = bannerTable(`Income above ${BS2} threshold`);
    const lay = (x: { spec: TableSpec; rows: TidyRow[] }) =>
      layoutTable(buildTableModel(x.spec, x.rows), { measureText: (s) => s.length * 7 });
    const a = lay(plain), b = lay(broken);
    expect(b.tierY[1]! - a.tierY[1]!).toBe(15);
    expect(b.headerHeight - a.headerHeight).toBe(15);
  });

  it("a banner spanning two tiers (blank tier absorbed) takes only the height its tiers lack", () => {
    // Leaves a/b: tier0 blank, so "M" spans tiers 0-1. A 3-line "M" needs 26 + 2*15 = 56 > 52.
    const spec: TableSpec = {
      title: "T", data: "d.csv", stub: [{ label: "row" }], header: ["t0", "t1", "leaf"], value: "value",
      header_labels: { M: `One ${BS2} two ${BS2} three` },
    };
    const rows = rowsOf([["", "M", "a"], ["", "M", "b"], ["G", "H", "c"]].map(([t0, t1, leaf]) =>
      ({ row: "r", t0: t0!, t1: t1!, leaf: leaf!, value: 1 })));
    const layout = layoutTable(buildTableModel(spec, rows), { measureText: (s) => s.length * 7 });
    const m = layout.header.flat().find((e) => e.cell.text.startsWith("One"))!;
    expect(m.rect.h).toBe(56);
    expect(layout.tierY).toEqual([0, 30, 56]);
  });

  it("a corner `\\\\` only grows the header by what its tiers cannot already hold", () => {
    const one = (stub_header: string, header: string[]) => {
      const spec: TableSpec = { title: "T", data: "d.csv", stub: [{ label: "row" }], header, value: "value", stub_header };
      const rows = rowsOf([{ row: "r", opt: "O", per: "2026", value: 1 }, { row: "r", opt: "O", per: "2027", value: 1 }]);
      return layoutTable(buildTableModel(spec, rows), { measureText: (s) => s.length * 7 }).headerHeight;
    };
    expect(one(`A ${BS2} B`, ["per"]) - one("A B", ["per"])).toBe(15); // one tier: grows
    expect(one(`A ${BS2} B`, ["opt", "per"]) - one("A B", ["opt", "per"])).toBe(0); // two tiers: room
  });

  it("break-free headers, corners, group labels and sublabels lay out exactly as before", () => {
    const t = bannerTable("Option", { stub_header: "Row", sublabels: { "2026": "(a)" } });
    const layout = layoutTable(buildTableModel(t.spec, t.rows), { measureText: (s) => s.length * 7 });
    expect(layout.tierY).toEqual([0, 26]);
    expect(layout.headerHeight).toBe(26 + 26 + 14);
    expect("sublabelLines" in layout).toBe(false);
  });
});

describe("A10 header_max_lines clamp", () => {
  const spec = (label: string, n: number): TableSpec => ({
    title: "T", data: "d.csv", stub: [{ label: "row" }], header: ["col"], value: "value",
    header_max_lines: n, column_width: 100, column_labels: { c: label },
  });
  // Five 100 px columns: wider than the PNG frame's 480 px content width, so the export does not
  // stretch the table and the clamped column stays 100 px wide.
  const rows = rowsOf(["c", "d", "e", "f", "g"].map((col) => ({ row: "r", col, value: 1 })));
  const leafLines = (label: string, n: number) => {
    const s = spec(label, n);
    const layout = layoutTable(buildTableModel(s, rows), { measureText: (x) => x.length * 7, ...layoutOptionsFromSpec(s) });
    return layout.header[0]![0]!.lines;
  };

  it("more lines than N: the first N show, the Nth ending in an ellipsis that fits the column", () => {
    const lines = leafLines("Share of total federal tax change by income group", 2)!;
    expect(lines).toHaveLength(2);
    expect(lines[1]!.endsWith("…")).toBe(true);
    for (const l of lines) expect(l.length * 7).toBeLessThanOrEqual(100 - 16);
  });

  it("N = 1 clamps too (the live clamp wraps, then shows one line)", () => {
    const lines = leafLines("Share of total federal tax change", 1)!;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.endsWith("…")).toBe(true);
    expect(lines[0]!.length * 7).toBeLessThanOrEqual(84);
  });

  it("a label that fits in N lines wraps as it always did", () => {
    expect(leafLines("Average tax change", 2)).toEqual(["Average tax", "change"]);
    expect(leafLines("Short", 2)).toBeUndefined();
  });

  // The schema accepts any number. Below 1 means no clamp; a fraction is floored. Live and export
  // must agree (and neither may throw).
  const LONG = "Share of total federal tax change by income group";
  for (const [n, live, lines] of [[0, null, 1], [0.5, null, 1], [1.5, "1", 1], [2, "2", 2], [2.9, "2", 2]] as const) {
    it(`header_max_lines ${n}: live clamp ${live ?? "none"}, export ${lines} line(s)`, () => {
      const s = spec(LONG, n);
      const container = document.createElement("div");
      mountTable(container, { spec: s, rows });
      const clampEl = container.querySelector(".tbl-table-header-clamp") as HTMLElement | null;
      expect(clampEl?.style.getPropertyValue("--tbl-header-lines") ?? null).toBe(live);
      const root = buildTableExportSvg(s, rows);
      const leaf = Array.from(root.querySelectorAll("g.tbl-table-header > text")).find((t) => (t.textContent ?? "").startsWith("Share"))!;
      const drawn = leaf.querySelectorAll("tspan").length || 1;
      expect(drawn).toBe(lines);
      if (live == null) expect(leaf.textContent).toBe(LONG); // unclamped: the whole label, on one line
      else expect((leaf.textContent ?? "").endsWith("…")).toBe(true);
    });
  }

  // CONFIG-SPEC `header_max_lines`: below 1 is "as if the field were not set", live and in the PNG.
  it("below 1 renders exactly as the field left out", () => {
    const { header_max_lines: _n, ...unset } = spec(LONG, 0);
    for (const n of [0, 0.5, -3]) {
      const s = spec(LONG, n);
      expect(buildTableExportSvg(s, rows).outerHTML).toBe(buildTableExportSvg(unset, rows).outerHTML);
      const a = document.createElement("div");
      const b = document.createElement("div");
      mountTable(a, { spec: s, rows });
      mountTable(b, { spec: unset, rows });
      expect(a.innerHTML).toBe(b.innerHTML);
    }
  });
});

describe("A10 header cells carry their leaf column", () => {
  it("cells after a skipped (absorbed) leaf start at their own column", () => {
    const spec: TableSpec = { title: "T", data: "d.csv", stub: [{ label: "row" }], header: ["t0", "t1", "leaf"], value: "value" };
    const rows = rowsOf([["", "M", "a"], ["", "M", "b"], ["G", "H", "c"], ["G", "H", "d"]].map(([t0, t1, leaf]) =>
      ({ row: "r", t0: t0!, t1: t1!, leaf: leaf!, value: 1 })));
    const m = buildTableModel(spec, rows);
    expect(m.headerRows.map((tier) => tier.map((c) => [c.text, c.start, c.colSpan]))).toEqual([
      [["M", 0, 2], ["G", 2, 2]],
      [["H", 2, 2]],
      [["a", 0, 1], ["b", 1, 1], ["c", 2, 1], ["d", 3, 1]],
    ]);
    const layout = layoutTable(m, { measureText: (s) => s.length * 7 });
    const h = layout.header[1]![0]!;
    expect(h.rect.x).toBe(layout.colX[2]);
  });
});
