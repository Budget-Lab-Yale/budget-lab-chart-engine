// `cell_style_column` as Chromium resolves the cascade on the live table: italic keeps the column's
// alignment, a fill holds over emphasis and the row and column hover tints, and the underline sits
// where the PNG draws it (CELL_UNDERLINE). jsdom does not resolve the cascade, so this is the live
// evidence for what test/table-cell-styles.test.ts asserts of the classes and the export.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { PNG } from "pngjs";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { CELL_FILLS, CELL_UNDERLINE } from "../src/table/cell-styles";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SPEC: TableSpec = {
  title: "T", data: "inline", value: "value", stub: [{ label: "row" }], header: ["year"],
  cell_style_column: "style", cell_hover_column: "hover", emphasis_column: "em",
  format: { default: { type: "number", decimals: 0, thousands: true } },
};
const L = (row: string, year: string, value: string, style = "", em = "", hover = ""): TidyRow =>
  ({ row, year, value, style, em, hover }) as unknown as TidyRow;
const ROWS: TidyRow[] = [
  L("Total", "FY2022", "1000"), L("Total", "FY2023", "1100"),
  L("Part A", "FY2022", "400", "italic"), L("Part A", "FY2023", "450", "underline"),
  L("Part B", "FY2022", "n.a.", "italic"), L("Part B", "FY2023", "500", "fill-2", "yes", "FY2009 book: 2,677,235"),
];

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff"><div id="t" style="width:600px"></div>` +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows }) => {
    const w = window as unknown as { BudgetLabChart: { mountTable: (el: Element, opts: unknown) => void } };
    w.BudgetLabChart.mountTable(document.getElementById("t")!, { spec, rows, width: 600 });
  }, { spec: SPEC, rows: ROWS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

const cell = (row: string, col: string) => `#t tbody tr[data-row="${row}"] td[data-col="${col}"]`;
const style = (sel: string) => page.$eval(sel, (el) => {
  const cs = getComputedStyle(el);
  return { fontStyle: cs.fontStyle, textAlign: cs.textAlign, background: cs.backgroundColor, tabular: cs.fontVariantNumeric };
});

describe.skipIf(!HAS_BROWSER)("live cell styles in Chromium", () => {
  it("italic sets the figure italic at its column's alignment, with tabular figures", async () => {
    const [styled, plain] = [await style(cell("Part A", "FY2022")), await style(cell("Total", "FY2022"))];
    expect(styled.fontStyle).toBe("italic");
    expect(plain.fontStyle).toBe("normal");
    expect(styled.textAlign).toBe(plain.textAlign);
    expect(styled.tabular).toBe("tabular-nums");
  });

  it("an italic mark keeps the figure alignment", async () => {
    const [mark, plain] = [await style(cell("Part B", "FY2022")), await style(cell("Total", "FY2022"))];
    expect([mark.fontStyle, mark.textAlign]).toEqual(["italic", plain.textAlign]);
  });

  it("a fill holds over emphasis, the row hover and the column hover", async () => {
    const sel = cell("Part B", "FY2023");
    expect((await style(sel)).background).toBe(rgb(CELL_FILLS["fill-2"].fill));
    expect(await page.$eval(sel, (el) => el.classList.contains("is-emphasis"))).toBe(true);
    await page.hover(sel);
    expect(await page.$eval(sel, (el) => el.classList.contains("is-col-hover"))).toBe(true);
    expect((await style(sel)).background).toBe(rgb(CELL_FILLS["fill-2"].fill));
    expect((await style(cell("Part B", "FY2022"))).background).not.toBe("rgba(0, 0, 0, 0)"); // the row hover tint is on
    await page.mouse.move(0, 0);
  });

  it("a cell with hover text takes keyboard focus", async () => {
    await page.focus(cell("Part B", "FY2023"));
    expect(await page.evaluate(() => document.activeElement?.getAttribute("title"))).toBe("FY2009 book: 2,677,235");
  });

  it("draws the underline CELL_UNDERLINE.offset px below the baseline, as the PNG does", async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // a focus ring nearby is ink too
    const png = PNG.sync.read(await (await page.$(cell("Part A", "FY2023")))!.screenshot());
    // Rows holding ink, top to bottom. The digits end on the baseline; the underline is the next run.
    const inked: number[] = [];
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const i = (y * png.width + x) * 4;
        if (png.data[i]! < 160 && png.data[i + 1]! < 160 && png.data[i + 2]! < 160) { inked.push(y); break; }
      }
    }
    const runs: Array<[number, number]> = [];
    for (const y of inked) {
      const last = runs[runs.length - 1];
      if (last && y === last[1] + 1) last[1] = y; else runs.push([y, y]);
    }
    expect(runs.length).toBe(2); // the figure, then its underline
    const digitsBottom = runs[0]![1]; // the last pixel row above the baseline
    const lineTop = runs[1]![0];
    expect(Math.abs(lineTop - (digitsBottom + 1) - CELL_UNDERLINE.offset)).toBeLessThanOrEqual(1);
    expect(runs[1]![1] - runs[1]![0] + 1).toBe(CELL_UNDERLINE.thickness);
  });
});
