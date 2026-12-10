import { describe, it, expect } from "vitest";
import { validateTableSpec, validateTableData } from "../../src/spec/table-validate";
import type { TableSpec } from "../../src/spec/table-types";

const ok: TableSpec = { title: "T", data: "d.csv", stub: ["g", { label: "lab" }], header: ["per"], value: "val" };

describe("validateTableSpec", () => {
  it("accepts a minimal valid spec", () => { expect(validateTableSpec(ok).valid).toBe(true); });
  it("rejects unknown property", () => {
    const r = validateTableSpec({ ...ok, bogus: 1 });
    expect(r.valid).toBe(false); expect(r.errors.join()).toMatch(/bogus/);
  });
  it("requires stub/header/value", () => { expect(validateTableSpec({ title: "T", data: "d" }).valid).toBe(false); });

  it("accepts column_wrap as a boolean or a { leafKey: boolean } map", () => {
    expect(validateTableSpec({ ...ok, column_wrap: true }).valid).toBe(true);
    expect(validateTableSpec({ ...ok, column_wrap: { notes: true } }).valid).toBe(true);
    expect(validateTableSpec({ ...ok, column_wrap: 3 } as any).valid).toBe(false);
    expect(validateTableSpec({ ...ok, column_wrap: { notes: "yes" } } as any).valid).toBe(false);
  });

  it("does not reject a \\\\ line-break token in a label (it is not math)", () => {
    const r = validateTableSpec({ ...ok, row_labels: { r: "First line\\\\second line" } });
    expect(r.valid).toBe(true);
  });

  // CONFIG-SPEC "Not supported": 2-D math is rejected at validation, never silently mis-rendered.
  // Footnote definitions are rendered as rich text (live list and PNG), so they are checked too.
  it("rejects unsupported math in a footnote definition, naming the footnote", () => {
    const r = validateTableSpec({ ...ok, footnotes: { a: String.raw`See \(\frac{1}{2}\).` } });
    expect(r.valid).toBe(false);
    expect(r.errors.join()).toMatch(/footnotes\.a: unsupported math command\(s\) \\frac/);
  });
  it("accepts supported math in a footnote definition", () => {
    expect(validateTableSpec({ ...ok, footnotes: { a: String.raw`Rate \(r_{t}\), 2024.` } }).valid).toBe(true);
  });

  it("accepts group_order as a flat string[] (first tier) or string[][] (per level)", () => {
    expect(validateTableSpec({ ...ok, group_order: ["A", "B"] }).valid).toBe(true);
    expect(validateTableSpec({ ...ok, group_order: [["A"], ["B", "C"]] }).valid).toBe(true);
  });
  it("rejects group_order with a non-string/non-array-of-strings shape", () => {
    expect(validateTableSpec({ ...ok, group_order: [1, 2] }).valid).toBe(false);
    expect(validateTableSpec({ ...ok, group_order: "nope" }).valid).toBe(false);
  });

  it("accepts column_group_order as a flat string[] (first super tier) or string[][] (per level)", () => {
    expect(validateTableSpec({ ...ok, column_group_order: ["A", "B"] }).valid).toBe(true);
    expect(validateTableSpec({ ...ok, column_group_order: [["A"], ["B", "C"]] }).valid).toBe(true);
  });
  it("rejects column_group_order with a non-string/non-array-of-strings shape", () => {
    expect(validateTableSpec({ ...ok, column_group_order: [1, 2] } as any).valid).toBe(false);
    expect(validateTableSpec({ ...ok, column_group_order: "nope" } as any).valid).toBe(false);
  });

  it("accepts collapsible with default/expanded/collapsed", () => {
    const r = validateTableSpec({
      ...ok,
      collapsible: { default: "collapsed", expanded: ["China", "Total"], collapsed: ["Mexico"] },
    });
    expect(r.valid).toBe(true);
  });

  it("accepts collapsible with no subkeys at all", () => {
    expect(validateTableSpec({ ...ok, collapsible: {} }).valid).toBe(true);
  });

  it("rejects a bad collapsible.default enum value", () => {
    const r = validateTableSpec({ ...ok, collapsible: { default: "closed" } });
    expect(r.valid).toBe(false);
  });

  it("rejects an unknown collapsible subkey", () => {
    const r = validateTableSpec({ ...ok, collapsible: { defualt: "collapsed" } } as any);
    expect(r.valid).toBe(false);
  });
});

describe("validateTableData", () => {
  const rows = [
    { g: "A", lab: "r1", per: "2026", val: "1" },
    { g: "A", lab: "r1", per: "2027", val: "2" },
  ] as any;
  it("passes when role columns exist", () => { expect(validateTableData(ok, rows).valid).toBe(true); });
  it("fails on missing role column", () => {
    const r = validateTableData(ok, [{ g: "A", per: "2026", val: "1" }] as any);
    expect(r.valid).toBe(false); expect(r.errors.join()).toMatch(/lab/);
  });
  it("fails on duplicate cell", () => {
    const dup = [...rows, { g: "A", lab: "r1", per: "2026", val: "9" }] as any;
    const r = validateTableData(ok, dup);
    expect(r.valid).toBe(false); expect(r.errors.join()).toMatch(/duplicate/i);
  });

  it("fails when the pane column is missing", () => {
    const r = validateTableData({ ...ok, pane: "section" }, rows);
    expect(r.valid).toBe(false); expect(r.errors.join()).toMatch(/section/);
  });

  it("allows the same stub+header coordinate across different panes", () => {
    const paned = [
      { section: "A", g: "G", lab: "r1", per: "2026", val: "1" },
      { section: "B", g: "G", lab: "r1", per: "2026", val: "2" }, // same coord, different pane → OK
    ] as any;
    const r = validateTableData({ ...ok, pane: "section" }, paned);
    expect(r.valid).toBe(true);
  });

  it("still catches a duplicate within one pane", () => {
    const paned = [
      { section: "A", g: "G", lab: "r1", per: "2026", val: "1" },
      { section: "A", g: "G", lab: "r1", per: "2026", val: "9" }, // dup within pane A
    ] as any;
    const r = validateTableData({ ...ok, pane: "section" }, paned);
    expect(r.valid).toBe(false); expect(r.errors.join()).toMatch(/duplicate/i);
  });
});

// `decimals` reaches Number#toFixed (table/format.ts), which throws a RangeError below 0 or above
// 100 and truncates a fraction; the chart schema's 0–10 integer bound is the one used here.
describe("format decimals: an integer 0 to 10 in every scope", () => {
  const scopes: Array<[path: string, format: (d: unknown) => object]> = [
    ["/format/default/decimals", (d) => ({ default: { decimals: d } })],
    ["/format/columns/2026/decimals", (d) => ({ columns: { "2026": { decimals: d } } })],
    ["/format/groups/A/decimals", (d) => ({ groups: { A: { decimals: d } } })],
    ["/format/rows/r1/decimals", (d) => ({ rows: { r1: { decimals: d } } })],
  ];
  for (const [path, format] of scopes) {
    it(`${path}: 0 and 10 pass; -1, 11 and 1.5 are rejected`, () => {
      expect(validateTableSpec({ ...ok, format: format(0) }).valid).toBe(true);
      expect(validateTableSpec({ ...ok, format: format(10) }).valid).toBe(true);
      expect(validateTableSpec({ ...ok, format: format(-1) }).errors).toEqual([`${path}: must be >= 0`]);
      expect(validateTableSpec({ ...ok, format: format(11) }).errors).toEqual([`${path}: must be <= 10`]);
      expect(validateTableSpec({ ...ok, format: format(1.5) }).errors).toEqual([`${path}: must be integer`]);
    });
  }
});

describe("emphasis_column and footnote_column must name a data column", () => {
  const rows = [
    { g: "A", lab: "r1", per: "2026", val: "1", em: "yes", fn: "a" },
    { g: "A", lab: "r1", per: "2027", val: "2", em: "", fn: "" },
  ] as any;
  it("present columns pass", () => {
    expect(validateTableData({ ...ok, emphasis_column: "em", footnote_column: "fn", footnotes: { a: "x" } }, rows).valid).toBe(true);
  });
  it.each(["emphasis_column", "footnote_column"])("a %s the data lacks is rejected, listing the columns", (field) => {
    const r = validateTableData({ ...ok, [field]: "emph" }, rows);
    expect(r.errors).toEqual([
      `config/data mismatch: ${field} is "emph" but no such column exists (columns: ["em","fn","g","lab","per","val"])`,
    ]);
  });
});

describe("footnotes: a marker cannot be both a plain entry and in a per-pane map", () => {
  const paned: TableSpec = { ...ok, pane: "pane" };
  it("a marker in a plain entry and in a pane's map is rejected, naming both", () => {
    const r = validateTableSpec({ ...paned, footnotes: { "1": "Flat.", Shares: { "1": "Share note." } } });
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual([
      'footnotes: marker "1" is both a plain entry and in the map for pane "Shares"; a pane\'s cells would show one marker with two notes listed for it',
    ]);
  });
  it("names every pane whose map repeats a plain marker", () => {
    const r = validateTableSpec({ ...paned, footnotes: { a: "Flat.", Shares: { a: "S." }, Counts: { a: "C.", b: "ok" } } });
    expect(r.errors.map((e) => e.match(/pane "(\w+)"/)![1])).toEqual(["Shares", "Counts"]);
  });
  it("the same marker in two panes' maps, with different text, is accepted", () => {
    expect(validateTableSpec({ ...paned, footnotes: { Counts: { "1": "Count note." }, Shares: { "1": "Share note." } } }).valid).toBe(true);
  });
  it("flat-only and pane-only maps are accepted, and different markers may mix", () => {
    expect(validateTableSpec({ ...paned, footnotes: { "1": "One.", a: "Ay." } }).valid).toBe(true);
    expect(validateTableSpec({ ...paned, footnotes: { Shares: { "1": "Share note." } } }).valid).toBe(true);
    expect(validateTableSpec({ ...paned, footnotes: { a: "Flat.", Shares: { "1": "Share note." } } }).valid).toBe(true);
  });
});
