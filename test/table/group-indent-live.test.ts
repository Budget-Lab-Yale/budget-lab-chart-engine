// Nested group headings (a stub with two or more group columns) indent one step per level on the
// live table, at the x the PNG draws them (render-svg.ts: PAD_X + level * INDENT_STEP = 8, 22; the
// export side is asserted at the same numbers in tree-mode.test.ts "nested group headings"). Measured in
// Chromium because the indent is the cell's CSS padding plus the inner block's inline padding, which
// jsdom does not lay out. Covered plain, with `sticky.firstColumn` (the inner block is sticky-left)
// and with `collapsible` (the caret sits inside the inner block, so it moves with the label).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { BUNDLE_PATH } from "../setup/global-build";
import { CHART_CSS } from "../../src/embed/styles";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "../helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const NESTED: TableSpec = {
  title: "N", data: "inline", value: "value", stub: ["a", "b", { label: "row" }], header: ["year"],
  format: { default: { type: "number", decimals: 0 } },
};
const ROWS = [["A1", "B1", "r1"], ["A1", "B2", "r2"], ["A2", "B3", "r3"]]
  .map(([a, b, row]) => ({ a, b, row, year: "2021", value: "1" }) as unknown as TidyRow);

/** Per group heading: its level and the x, from the table's left edge, where its block's content
 *  starts (the toggle when collapsible, else the label text). Also the first row's stub text x. */
interface Probed { groups: Array<{ level: number; x: number }>; rowX: number }

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function probe(spec: TableSpec, scrollBy = 0): Promise<Probed> {
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
        `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div>` +
        `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(({ spec, rows }) => {
      const w = window as unknown as { BudgetLabChart: { mountTable: (el: Element, opts: unknown) => void } };
      w.BudgetLabChart.mountTable(document.getElementById("t")!, { spec, rows, width: 700 });
    }, { spec, rows: ROWS });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return await page.evaluate((scrollBy) => {
      const table = document.querySelector<HTMLElement>("#t table")!;
      let edge = table.getBoundingClientRect().left;
      if (scrollBy) {
        // Force a horizontal overflow and scroll it; sticky content pins to the scroll box's edge.
        table.style.minWidth = "2000px";
        let box: HTMLElement | null = table.parentElement;
        while (box && !["auto", "scroll"].includes(getComputedStyle(box).overflowX)) box = box.parentElement;
        box!.scrollLeft = scrollBy;
        if (box!.scrollLeft !== scrollBy) throw new Error(`scroll box did not scroll: ${box!.scrollLeft}`);
        edge = box!.getBoundingClientRect().left;
      }
      const textLeft = (el: Element): number => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent!.trim() ? 1 : 3) });
        const range = document.createRange();
        range.selectNodeContents(walker.nextNode()!);
        return range.getBoundingClientRect().left;
      };
      const groups = Array.from(document.querySelectorAll("#t tr.tbl-table-group")).map((tr) => {
        // The toggle button's box, not the caret's: the expanded caret is rotated, so its box is offset.
        const toggle = tr.querySelector(".tbl-table-group-toggle");
        const left = toggle ? toggle.getBoundingClientRect().left : textLeft(tr.querySelector(".tbl-table-group-inner")!);
        return { level: Number(tr.getAttribute("data-level")), x: Math.round(left - edge) };
      });
      const rowX = Math.round(textLeft(document.querySelector("#t tbody tr[data-row] th")!) - edge);
      return { groups, rowX };
    }, scrollBy);
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("nested group headings indent live as in the PNG", () => {
  it("plain: level 0 at 8px, level 1 at 22px, the leaf row at 36px", async () => {
    const live = await probe(NESTED);
    expect(live.groups).toEqual([
      { level: 0, x: 8 }, { level: 1, x: 22 }, { level: 1, x: 22 }, { level: 0, x: 8 }, { level: 1, x: 22 },
    ]);
    expect(live.rowX).toBe(36);
  });

  it("collapsible: the caret moves with the label, one step per level", async () => {
    const spec: TableSpec = { ...NESTED, collapsible: {} };
    const live = await probe(spec);
    expect(live.groups.map((g) => g.x)).toEqual([8, 22, 22, 8, 22]);
  });

  it("sticky first column: the indent holds at rest and while scrolled", async () => {
    const spec = { ...NESTED, sticky: { firstColumn: true } };
    expect((await probe(spec)).groups.map((g) => g.x)).toEqual([8, 22, 22, 8, 22]);
    const scrolled = await probe(spec, 300);
    expect(scrolled.groups.map((g) => g.x)).toEqual([8, 22, 22, 8, 22]);
    expect(scrolled.rowX).toBe(36);
  });
});
