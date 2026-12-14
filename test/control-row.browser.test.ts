// The control row in real Chromium (live/control-row.ts): menus, the range's From/To and the series
// picker's button share one box (28px high, 6px radius, Figtree 13px), the selectors come first and
// the chips after them, on a line of their own (their type is the legend's:
// controls-combobox.browser.test.ts), and at phone widths (320-430px) the row wraps inside the card
// instead of running past it. A menu placed in the title takes the title's type, as a
// title selector does. jsdom has no layout, so the rest is in test/annotation-toggle-chips.test.ts and
// test/controls-menu-title.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const ROWS = ["Receipts", "Refunds", "Credits"].flatMap((series, i) =>
  ["level", "share"].flatMap((measure) =>
    ["2000", "2002", "2004", "2006", "2008", "2010"].map((year, t) => ({
      year, series, measure, value: String(measure === "level" ? 1000 + 100 * i + 20 * t : 1 + i + t / 10),
    })),
  ),
) as unknown as TidyRow[];

const SPEC = {
  chartType: "line",
  title: "Individual income tax, {unit}",
  xAxisType: "temporal",
  data: "d.csv",
  columns: { x: "year", value: "value", series: "series" },
  controls: [
    { kind: "menu", id: "unit", label: "Unit", column: "measure", placement: "title", options: [{ id: "level", label: "dollars" }, { id: "share", label: "percent of GDP" }] },
    { kind: "menu", id: "basis", label: "Basis", options: [{ id: "a", label: "Fiscal year" }, { id: "b", label: "Calendar year" }] },
    { kind: "range", id: "years", label: "Years" },
    { kind: "series", id: "lines", label: "Series", default: ["Receipts", "Refunds"] },
  ],
  annotations: {
    xAxis: [{ x: "2001", label: "EGTRRA", toggle: "laws" }],
    bands: [{ start: "2007", end: "2009", label: "Great Recession", toggle: "rec" }],
    points: [{ x: "2004", y: 1100, label: "Peak", toggle: "peak" }],
  },
  annotation_toggles: [
    { id: "laws", label: "Changes in law" },
    { id: "rec", label: "Recessions", default: false },
    { id: "peak", label: "Peak refunds" },
  ],
} as unknown as ChartSpec;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function mountAt(width: number): Promise<void> {
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
      `<div id="chart" style="width:${width}px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows, width }) => {
    const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
    w.BudgetLabExport.mountChart(document.getElementById("chart")!, { spec, rows, width, height: 360 });
  }, { spec: SPEC, rows: ROWS, width });
}

/** Every control box in the row, in DOM order: its kind, its box and its type. */
const boxes = () =>
  page.$$eval(".figure-controls .inline-select, .figure-controls .tbl-toggle", (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        kind: el.classList.contains("tbl-toggle") ? "chip" : "selector",
        left: r.left, right: r.right, top: r.top, height: r.height,
        radius: s.borderTopLeftRadius, family: s.fontFamily, size: s.fontSize,
      };
    }),
  );
const cardRight = () => page.$eval("#chart .figure-card", (c) => c.getBoundingClientRect().right);

describe.skipIf(!HAS_BROWSER)("the control row in Chromium", () => {
  for (const width of [320, 375, 430, 800]) {
    it(`at ${width}px every selector is one box, chips on a line after them, and the row stays inside the card`, async () => {
      await mountAt(width);
      const bs = await boxes();
      // Basis menu, From, To, the series button, then three chips.
      expect(bs.map((b) => b.kind)).toEqual(["selector", "selector", "selector", "selector", "chip", "chip", "chip"]);
      for (const b of bs) {
        expect(b.family.startsWith("Figtree")).toBe(true);
        if (b.kind === "chip") continue;
        expect(b.height).toBe(28);
        expect(b.radius).toBe("6px");
        expect(b.size).toBe("13px");
      }
      const right = await cardRight();
      for (const b of bs) expect(b.right).toBeLessThanOrEqual(right + 0.5);
      // The chips start below every selector.
      const selectorsBottom = Math.max(...bs.filter((b) => b.kind === "selector").map((b) => b.top + b.height));
      expect(bs.filter((b) => b.kind === "chip")[0]!.top).toBeGreaterThanOrEqual(selectorsBottom);
    });
  }

  it("a menu placed in the title takes the title's type, as a title selector does", async () => {
    await mountAt(800);
    const look = await page.$eval('.figure-title [data-control="unit"] .inline-select', (b) => {
      const s = getComputedStyle(b);
      const t = getComputedStyle(b.closest(".figure-title")!);
      return { size: s.fontSize, weight: s.fontWeight, color: s.color, titleSize: t.fontSize, titleWeight: t.fontWeight, titleColor: t.color };
    });
    expect(look.size).toBe(look.titleSize);
    expect(look.weight).toBe(look.titleWeight);
    expect(look.color).toBe(look.titleColor);
  });
});
