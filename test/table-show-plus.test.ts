// @vitest-environment jsdom
// `showPlus` on a table FormatRule: "+" before a value that rounds above zero only.
import { describe, it, expect } from "vitest";
import { formatCell } from "../src/table/format";
import { mountTable } from "../src/table/mount";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import { validateTableSpec } from "../src/spec/table-validate";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";

describe("table format showPlus", () => {
  it("prints + on positive values, nothing on zero or rounded-to-zero, - on negatives", () => {
    const rule = { type: "number" as const, decimals: 1, showPlus: true };
    expect(formatCell(5.9, rule)).toBe("+5.9");
    expect(formatCell(0, rule)).toBe("0.0");
    expect(formatCell(0.04, rule)).toBe("0.0");
    expect(formatCell(-0.7, rule)).toBe("-0.7");
    expect(formatCell(5.9, { ...rule, prefix: "$" })).toBe("+$5.9");
  });
  it("leaves values unsigned without it", () => {
    expect(formatCell(5.9, { type: "number", decimals: 1 })).toBe("5.9");
  });
});

describe("the plus in a drawn table", () => {
  const spec = {
    title: "T", data: "d.csv", stub: ["item"], header: ["column"], value: "value",
    format: { default: { type: "number", decimals: 1, showPlus: true, thousands: true }, columns: { b: { showPlus: false }, c: { type: "percent" } } },
  } as unknown as TableSpec;
  const rows = [["w", "a", "5.9"], ["w", "b", "5.9"], ["w", "c", "0.059"], ["n", "a", "-1234.5"], ["n", "b", "0"], ["n", "c", "0.0004"]].map(([item, column, value]) => ({ item, column, value })) as unknown as TidyRow[];
  it("reads the same in the page and in the PNG export, by scope", () => {
    const page = document.createElement("div");
    mountTable(page, { spec, rows });
    const live = [...page.querySelectorAll("tbody td")].map((c) => c.textContent);
    expect(live).toEqual(["+5.9", "5.9", "+5.9%", "-1,234.5", "0.0", "0.0%"]);
    const drawn = [...buildTableExportSvg(spec, rows, {}).querySelectorAll("text")].map((t) => t.textContent);
    for (const text of live) expect(drawn).toContain(text);
  });
  it("validation takes true or false only", () => {
    const valid = (showPlus: unknown): boolean => validateTableSpec({ ...spec, format: { default: { showPlus } } }).valid;
    expect([valid(true), valid(false), valid("yes")]).toEqual([true, true, false]);
  });
});
