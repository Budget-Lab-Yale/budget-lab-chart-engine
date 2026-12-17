// `showPlus` on a table FormatRule: "+" before a value that rounds above zero only.
import { describe, it, expect } from "vitest";
import { formatCell } from "../src/table/format";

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
