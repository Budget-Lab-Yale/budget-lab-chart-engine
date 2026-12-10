// D7 live, in Chromium with Figtree loaded: a number cell's value and its footnote marker sit on one
// line inside the column the layout sized for them, as the PNG draws them. The widths themselves
// are asserted in jsdom by test/table-marker-width.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SPEC: TableSpec = {
  title: "T", data: "inline", stub: [{ label: "row" }], header: ["year"], value: "value",
  footnote_column: "note", format: { default: { decimals: 0, thousands: true } },
};
const ROWS = [
  { row: "A", year: "FY1976", value: "19892", note: "15,18,22-23" },
  { row: "B", year: "FY1976", value: "5", note: "" },
  { row: "C", year: "FY1976", value: "7", note: "1, 2" },
] as unknown as TidyRow[];

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

type CellBox = { cell: number; content: number; lines: number; gap: number | null };

/** Each row's single cell: its drawn width, the drawn width of value + marker, the most lines either
 *  the value or the marker takes (its text node's client rects), and how far the marker starts right
 *  of the value's end (null without a marker; negative when it wrapped below). The card is narrower
 *  than the table, so the columns keep the widths the layout gave them rather than stretching to
 *  fill it. */
async function cells(spec: TableSpec, rows: TidyRow[] = ROWS): Promise<Record<string, CellBox>> {
  const page: Page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
        `<body style="margin:0;padding:20px"><div id="t" style="width:40px"></div>` +
        `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    return await page.evaluate(async ({ spec, rows }) => {
      await document.fonts.load("500 13px Figtree");
      const w = window as unknown as { BudgetLabChart: { mountTable: (el: Element, opts: unknown) => void } };
      // Mounted after the font loads, so the layout's canvas measures Figtree.
      w.BudgetLabChart.mountTable(document.getElementById("t")!, { spec, rows });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const out: Record<string, { cell: number; content: number; lines: number; gap: number | null }> = {};
      const rectsOf = (n: Node) => {
        const r = document.createRange();
        r.selectNodeContents(n);
        return [...r.getClientRects()].filter((x) => x.width > 0);
      };
      for (const tr of document.querySelectorAll("#t tbody tr")) {
        const td = tr.querySelector("td")!;
        const range = document.createRange();
        range.selectNodeContents(td);
        const value = rectsOf(td.firstChild!);
        const sup = td.querySelector("sup");
        const marker = sup ? rectsOf(sup) : [];
        out[tr.querySelector("th")!.textContent!] = {
          cell: td.getBoundingClientRect().width,
          content: range.getBoundingClientRect().width, lines: Math.max(value.length, marker.length),
          gap: sup ? marker[0]!.left - value[value.length - 1]!.right : null,
        };
      }
      return out;
    }, { spec, rows });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("a number cell's footnote marker, live in Chromium (D7)", () => {
  it("the column holds the value and its marker run on one line, inside the cell", async () => {
    const a = (await cells(SPEC)).A!;
    expect(a.lines).toBe(1);
    expect(Math.abs(a.gap!)).toBeLessThan(0.5);
    // Inside the cell's box, not its content box: live draws tabular figures (td.is-num), wider than
    // the proportional ones the layout measures and the PNG draws, so the run reaches into the
    // padding (97.4 px live against 84.7 px measured here). Without the marker counted, the
    // column is 62.8 px wide and the run overflows it.
    expect(a.content).toBeLessThanOrEqual(a.cell);
  });

  it("a number cell never wraps, even where its marker run has a space and its column is capped", async () => {
    const c = (await cells({ ...SPEC, column_width: 30 })).C!;
    expect(c.lines).toBe(1);
    expect(Math.abs(c.gap!)).toBeLessThan(0.5);
  });

  it("column_wrap still wraps a number cell", async () => {
    const rows = [{ row: "D", year: "FY1976", value: "9", note: "1, 2, 3, 4, 5, 6, 7, 8" }] as unknown as TidyRow[];
    const d = (await cells({ ...SPEC, column_width: 30, column_wrap: true }, rows)).D!;
    expect(d.lines).toBeGreaterThan(1);
  });
});
