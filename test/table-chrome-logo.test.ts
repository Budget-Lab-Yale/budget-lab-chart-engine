// @vitest-environment jsdom
// A table's `chrome.logo: false` leaves the logo out of the live card, as `screenChrome.logo: false`
// does (either false hides it); the PNG export keeps it.
import { describe, it, expect } from "vitest";
import { mountTable } from "../src/table/mount";
import { buildTableExportSvg } from "../src/embed/export-table-png";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import type { ScreenChrome } from "../src/engine/source-line";

const SPEC: TableSpec = { title: "T", data: "x.csv", stub: ["row"], header: ["year"], value: "value", source: "IRS" };
const ROWS = [
  { row: "A", year: "2023", value: "1", section: "P" }, { row: "A", year: "2024", value: "2", section: "P" },
  { row: "A", year: "2023", value: "3", section: "Q" }, { row: "A", year: "2024", value: "4", section: "Q" },
] as unknown as TidyRow[];

const logo = (spec: TableSpec, screenChrome?: ScreenChrome): boolean => {
  const c = document.createElement("div");
  mountTable(c, { spec, rows: ROWS, ...(screenChrome ? { screenChrome } : {}) });
  return c.querySelector(".figure-logo") != null;
};

describe("table chrome.logo", () => {
  for (const [name, base] of [["single table", SPEC], ["multi-pane table", { ...SPEC, pane: "section" }]] as const) {
    it(`${name}: false drops the live logo; true or absent keeps it`, () => {
      expect(logo(base)).toBe(true);
      expect(logo({ ...base, chrome: { logo: true } })).toBe(true);
      expect(logo({ ...base, chrome: {} })).toBe(true);
      expect(logo({ ...base, chrome: { logo: false } })).toBe(false);
    });

    it(`${name}: either false hides it`, () => {
      expect(logo({ ...base, chrome: { logo: true } }, { logo: false })).toBe(false);
      expect(logo({ ...base, chrome: { logo: false } }, { logo: true })).toBe(false);
      expect(logo({ ...base, chrome: { logo: true } }, { logo: true })).toBe(true);
    });

    it(`${name}: the PNG export keeps the logo`, () => {
      const plain = buildTableExportSvg(base, ROWS).outerHTML;
      const hidden = buildTableExportSvg({ ...base, chrome: { logo: false } }, ROWS).outerHTML;
      expect(hidden).toBe(plain);
      expect(hidden).toContain("data:image/svg+xml;base64,");
    });
  }
});
