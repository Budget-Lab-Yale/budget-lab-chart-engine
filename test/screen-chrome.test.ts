// @vitest-environment jsdom
//
// MountOptions.screenChrome (mountChart and mountTable): hides the logo, the source line, the note
// or the download buttons on the live card. Each part is shown unless its flag is `false`. The PNG
// export is not affected: the Image button hands the export what it would without the option.
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});
vi.mock("../src/embed/export-table-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-table-png")>();
  return { ...mod, exportTablePng: vi.fn(async () => {}) };
});

import { mountTable } from "../src/table/mount";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { buildTableExportSvg, exportTablePng } from "../src/embed/export-table-png";
import { CARD_FIXTURES, LINE_SPEC, LINE_ROWS, TABLE_SPEC, TABLE_ROWS } from "./helpers/card-chrome-fixtures";
import { withoutTableLiveAdditions as pre123 } from "./helpers/table-live-additions";
import type { TableSpec } from "../src/spec/table-types";

const FIXTURE_DIR = join(__dirname, "fixtures", "card-chrome");
const baseline = (name: string): string => readFileSync(join(FIXTURE_DIR, `${name}.html`), "utf8");

afterEach(() => {
  document.body.innerHTML = "";
  vi.mocked(exportChartPng).mockClear();
  vi.mocked(exportTablePng).mockClear();
});

// Runs first in this file, so each mount sees the same module state as when the baseline was taken.
// A table card is compared less what 1.23 adds to every live table (pre123: the hidden caption,
// marker links and note ids, CONFIG-SPEC "Marker links and the caption").
describe("screenChrome absent: the card is byte-identical to the 1.21 card", () => {
  for (const f of CARD_FIXTURES) {
    it(`${f.name}: no option`, () => {
      expect(pre123(f.mount()) + "\n").toBe(baseline(f.name));
    });
    it(`${f.name}: every flag true, or an empty object`, () => {
      expect(pre123(f.mount({ screenChrome: {} })) + "\n").toBe(baseline(f.name));
      expect(
        pre123(f.mount({ screenChrome: { logo: true, source: true, note: true, downloads: true } })) + "\n",
      ).toBe(baseline(f.name));
    });
  }
});

describe("CONFIG-SPEC Customisation: screenChrome", () => {
  for (const f of CARD_FIXTURES) {
    describe(f.name, () => {
      it("logo:false, note:false hides the logo and the note, and keeps the source and downloads", () => {
        const c = f.mount({ screenChrome: { logo: false, note: false } });
        expect(c.querySelector(".figure-logo")).toBeNull();
        expect(c.querySelector(".figure-note")).toBeNull();
        expect(c.querySelector(".figure-source")).not.toBeNull();
        expect(c.querySelectorAll(".figure-downloads .figure-download-btn").length).toBe(2);
        expect(c.querySelector(".figure-title")).not.toBeNull();
      });

      it("source:false hides the source and keeps the note", () => {
        const c = f.mount({ screenChrome: { source: false } });
        expect(c.querySelector(".figure-source")).toBeNull();
        expect(c.querySelector(".figure-note")).not.toBeNull();
        expect(c.querySelector(".figure-logo")).not.toBeNull();
      });

      it("downloads:false hides the Data and Image buttons and keeps the note and source", () => {
        const c = f.mount({ screenChrome: { downloads: false } });
        expect(c.querySelector(".figure-downloads")).toBeNull();
        expect(c.querySelector(".figure-download-btn")).toBeNull();
        expect(c.querySelector(".figure-note")).not.toBeNull();
        expect(c.querySelector(".figure-source")).not.toBeNull();
      });

      it("note, source and downloads all false: no source line at all", () => {
        const c = f.mount({ screenChrome: { note: false, source: false, downloads: false } });
        expect(c.querySelector(".figure-meta")).toBeNull();
      });
    });
  }

  for (const f of CARD_FIXTURES) {
    it(`${f.name}: the Image button exports the same arguments with logo, note and source hidden`, async () => {
      const sink = vi.mocked(f.kind === "chart" ? exportChartPng : exportTablePng);
      const click = async (c: HTMLElement): Promise<unknown[]> => {
        c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
        await Promise.resolve();
        return sink.mock.calls[sink.mock.calls.length - 1]!;
      };
      const plain = await click(f.mount());
      const hidden = await click(f.mount({ screenChrome: { logo: false, note: false, source: false } }));
      expect(sink).toHaveBeenCalledTimes(2);
      expect(hidden).toEqual(plain);
    });
  }

  it("a chart's PNG export is unaffected: the Image button hands it the same arguments", async () => {
    const click = async (c: HTMLElement): Promise<unknown[]> => {
      c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
      await Promise.resolve();
      const calls = vi.mocked(exportChartPng).mock.calls;
      return calls[calls.length - 1]!;
    };
    const chart = CARD_FIXTURES.find((f) => f.name === "line")!;
    const plain = await click(chart.mount());
    const hidden = await click(chart.mount({ screenChrome: { logo: false, note: false, source: false } }));
    expect(hidden).toEqual(plain);
    // ...and what those arguments export still carries the logo, the note and the source.
    const [spec, rows, opts] = hidden as Parameters<typeof exportChartPng>;
    const svg = buildExportSvg(spec, rows, opts).outerHTML;
    expect(svg).toBe(buildExportSvg(LINE_SPEC, LINE_ROWS).outerHTML);
    expect(svg).toContain("data:image/svg+xml;base64,");
    expect(svg).toContain("Test note.");
    expect(svg).toContain("Test Source");
  });

  it("a table's PNG export is unaffected: the Image button hands it the same arguments", async () => {
    const click = async (c: HTMLElement): Promise<unknown[]> => {
      c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
      await Promise.resolve();
      const calls = vi.mocked(exportTablePng).mock.calls;
      return calls[calls.length - 1]!;
    };
    const table = CARD_FIXTURES.find((f) => f.name === "table")!;
    const plain = await click(table.mount());
    const hidden = await click(table.mount({ screenChrome: { logo: false, note: false, source: false } }));
    expect(hidden).toEqual(plain);
    const [spec, rows] = hidden as [TableSpec, typeof TABLE_ROWS];
    const svg = buildTableExportSvg(spec, rows).outerHTML;
    expect(svg).toBe(buildTableExportSvg(TABLE_SPEC, TABLE_ROWS).outerHTML);
    expect(svg).toContain("Preliminary figures.");
    expect(svg).toContain("CBO");
  });

  it("a table's footer collapse control stays when downloads:false", () => {
    const spec: TableSpec = {
      title: "t", data: "inline", stub: ["g", { label: "r" }], header: ["m"], value: "v",
      collapsible: { default: "expanded", control: "footer" },
    };
    const rows = [{ g: "G1", r: "a", m: "x", v: "1" }, { g: "G2", r: "b", m: "x", v: "2" }];
    for (const s of [spec, { ...spec, pane: "g" }]) {
      const c = document.createElement("div");
      mountTable(c, { spec: s, rows, screenChrome: { downloads: false } });
      expect(c.querySelector(".tbl-table-collapse-all")).not.toBeNull();
      expect(c.querySelector('.figure-download-btn[aria-label^="Download"]')).toBeNull();
    }
  });
});
