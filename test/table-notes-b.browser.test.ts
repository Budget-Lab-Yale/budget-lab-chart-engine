// Table notes B in Chromium, which jsdom cannot show: a long corner caption under a set stub_width
// wraps inside the row-label column live and in the PNG (D6), and the cell hover card opens on
// keyboard focus and on a tap, at the cell, in the chart hover card's look.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const HEADER = "Employment status, budget activity, and selected personnel type (thousands of dollars)";
const YEARS = ["FY2019", "FY2020", "FY2021", "FY2022", "FY2023", "FY2024"];
const CORNER_SPEC: TableSpec = {
  title: "T", data: "inline", stub: [{ label: "row" }], header: ["year"], value: "value",
  stub_header: HEADER, stub_width: 230, corner_footnote: "1", footnotes: { "1": "Note." },
};
const CORNER_ROWS = ["Total", "Part A"].flatMap((row) => YEARS.map((year, i) => ({ row, year, value: String(100 + i) }))) as unknown as TidyRow[];

const TIP_SPEC: TableSpec = {
  title: "T", data: "inline", stub: [{ label: "row" }], header: ["year"], value: "value", cell_hover_column: "hover",
};
const TIP_ROWS = [
  { row: "Total", year: "FY2022", value: "1000", hover: "" },
  { row: "Total", year: "FY2023", value: "1100", hover: "FY2009 book: 2,677,235" },
  { row: "Part A", year: "FY2022", value: "400", hover: "" },
  { row: "Part A", year: "FY2023", value: "450", hover: "" },
] as unknown as TidyRow[];

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** A touch-capable page with the live table mounted and, with `exportSvg`, the PNG's SVG below it. */
async function open(spec: TableSpec, rows: TidyRow[], exportSvg: boolean): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 760, height: 900 }, hasTouch: true });
  await page.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(async ({ spec, rows, exportSvg }) => {
    await document.fonts.load("700 12px Figtree");
    const w = window as unknown as { BudgetLabExport: {
      mountTable: (el: Element, opts: unknown) => void;
      buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
    } };
    w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (exportSvg) document.body.appendChild(w.BudgetLabExport.buildTableExportSvg(spec, rows));
    await document.fonts.ready;
  }, { spec, rows, exportSvg });
  return page;
}

describe.skipIf(!HAS_BROWSER)("table notes B in Chromium", () => {
  it("D6: the corner caption wraps inside a set stub_width, live and in the PNG", async () => {
    const page = await open(CORNER_SPEC, CORNER_ROWS, true);
    try {
      const r = await page.evaluate(() => {
        const th = document.querySelector<HTMLElement>("#t thead th.tbl-table-stub-header")!;
        const textRight = () => {
          const range = document.createRange();
          range.selectNodeContents(th);
          return range.getBoundingClientRect().right;
        };
        const cell = th.getBoundingClientRect();
        const wrapped = { textRight: textRight(), cellRight: cell.right, height: cell.height };
        // Control: the same cell without is-wrap runs over the data columns, as it did before.
        th.classList.remove("is-wrap");
        const unwrapped = { textRight: textRight(), cellRight: th.getBoundingClientRect().right };
        th.classList.add("is-wrap");
        // PNG: the corner <text> ends before the first column's header cell.
        const svg = document.querySelector("body > svg")!;
        const firstCol = Math.min(...[...svg.querySelectorAll(".tbl-table-header-bg")].map((el) => Number(el.getAttribute("x"))));
        const corner = [...svg.querySelectorAll<SVGTextElement>(".tbl-table-header text")]
          .find((t) => (t.textContent ?? "").startsWith("Employment"))!;
        const box = corner.getBBox();
        return { wrapped, unwrapped, png: { right: box.x + box.width, firstCol, lines: corner.querySelectorAll("tspan:not(.tbl-table-fn-marker)").length } };
      });
      expect(r.wrapped.textRight).toBeLessThanOrEqual(r.wrapped.cellRight);
      expect(r.wrapped.height).toBeGreaterThan(40);
      expect(r.unwrapped.textRight).toBeGreaterThan(r.unwrapped.cellRight);
      expect(r.png.lines).toBeGreaterThan(1);
      expect(r.png.right).toBeLessThanOrEqual(r.png.firstCol);
    } finally {
      await page.close();
    }
  });

  it("D6: a label that only reaches into the right padding stays on one line; an over-long word breaks inside the column", async () => {
    // The published appendix-tax-base-interactions corner (revenue-potential-top-taxes): about 86 px
    // of "An increase in…" in a 96 px column ends inside the cell, so it does not move.
    const base: TableSpec = {
      title: "T", data: "inline", stub: [{ label: "row" }], header: ["year"], value: "value",
      stub_width: 96, stub_wrap: true, column_width: 104, column_wrap: true,
    };
    const probe = async (stub_header: string) => {
      const spec = { ...base, stub_header };
      const page = await open(spec, CORNER_ROWS, true);
      try {
        return await page.evaluate((label) => {
          const th = document.querySelector<HTMLElement>("#t thead th.tbl-table-stub-header")!;
          const range = document.createRange();
          range.selectNodeContents(th);
          const lineTops = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
          const corner = [...document.querySelectorAll<SVGTextElement>("body > svg .tbl-table-header text")]
            .find((t) => (t.textContent ?? "").startsWith(label.slice(0, 4)))!;
          return {
            wrapClass: th.classList.contains("is-wrap"), lineTops,
            textRight: range.getBoundingClientRect().right, cellRight: th.getBoundingClientRect().right,
            pngLines: corner.querySelectorAll("tspan").length || 1,
          };
        }, stub_header);
      } finally {
        await page.close();
      }
    };
    const archive = await probe("An increase in\u2026");
    expect(archive).toMatchObject({ wrapClass: false, lineTops: 1, pngLines: 1 });
    const long = await probe("Supercalifragilisticexpialidocious");
    expect(long.wrapClass).toBe(true);
    expect(long.lineTops).toBeGreaterThan(1);
    expect(long.textRight).toBeLessThanOrEqual(long.cellRight);
    expect(long.pngLines).toBeGreaterThan(1);
  });

  it("the cell hover card opens on keyboard focus and on a tap, at the cell, and closes on Escape and a tap elsewhere", async () => {
    const page = await open(TIP_SPEC, TIP_ROWS, false);
    const sel = '#t tbody tr[data-row="Total"] td[data-col="FY2023"]';
    const state = () => page.evaluate((sel) => {
      const tip = document.querySelector<HTMLElement>("body > .tbl-table-cell-tip");
      const cell = document.querySelector(sel)!.getBoundingClientRect();
      if (!tip) return { visible: false };
      const cs = getComputedStyle(tip);
      const box = tip.getBoundingClientRect();
      return {
        visible: cs.display !== "none" && cs.opacity === "1", text: tip.textContent, backdrop: cs.backdropFilter,
        gap: box.top - cell.bottom, left: box.left - cell.left, width: box.width,
      };
    }, sel);
    try {
      await page.keyboard.press("Tab");
      expect(await page.evaluate((sel) => document.activeElement === document.querySelector(sel), sel)).toBe(true);
      const focused = await state();
      expect(focused).toMatchObject({ visible: true, text: "FY2009 book: 2,677,235", gap: 6, left: 0 });
      expect(focused.backdrop).toContain("blur");
      await page.keyboard.press("Escape");
      expect((await state()).visible).toBe(false);

      await page.mouse.click(5, 5);
      await page.click(sel);
      expect((await state()).visible).toBe(false);

      await page.tap(sel);
      expect(await state()).toMatchObject({ visible: true, text: "FY2009 book: 2,677,235", gap: 6 });
      await page.touchscreen.tap(5, 880);
      expect((await state()).visible).toBe(false);
    } finally {
      await page.close();
    }
  });
});
