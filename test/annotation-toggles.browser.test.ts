// `annotation_toggles` checkboxes in real Chromium: reachable with Tab, flipped by Space and Enter,
// drawn as a box that fills navy when checked, and still in force after the card is resized (a real
// ResizeObserver redraw). jsdom has no focus order, key activation or layout, so
// test/annotation-toggles.test.ts covers the rest.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const ROWS = ["2000", "2002", "2004", "2006", "2008", "2010"].map((year, i) => ({ year, value: String(1000 + 50 * i) })) as unknown as TidyRow[];
const SPEC = {
  chartType: "line",
  title: "Individual income tax receipts",
  xAxisType: "numeric",
  data: "d.csv",
  columns: { x: "year", value: "value" },
  annotations: {
    xAxis: [{ x: "2003", label: "JGTRRA", toggle: "laws" }],
    bands: [{ start: "2007", end: "2009", label: "Great Recession", toggle: "rec" }],
  },
  annotation_toggles: [
    { id: "laws", label: "Changes in law" },
    { id: "rec", label: "Recessions", default: false },
  ],
} as unknown as ChartSpec;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
      `<input id="before"><div id="chart" style="width:800px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows }) => {
    const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
    w.BudgetLabExport.mountChart(document.getElementById("chart")!, { spec, rows, width: 800, height: 400 });
  }, { spec: SPEC, rows: ROWS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

const plot = () => page.$eval("#chart .figure-canvas svg", (s) => s.textContent ?? "");
const checked = (label: string) =>
  page.$$eval(".tbl-toggle", (bs, l) => bs.find((b) => b.textContent === l)!.getAttribute("aria-checked"), label);
const focusedLabel = () => page.evaluate(() => document.activeElement?.textContent ?? "");

describe.skipIf(!HAS_BROWSER)("annotation_toggles in Chromium", () => {
  it("Tab reaches each checkbox in group order; Space and Enter flip it and redraw", async () => {
    expect(await plot()).toContain("JGTRRA");
    expect(await plot()).not.toContain("Great Recession");
    await page.focus("#before");
    await page.keyboard.press("Tab");
    expect(await focusedLabel()).toBe("Changes in law");
    await page.keyboard.press("Space");
    expect(await checked("Changes in law")).toBe("false");
    expect(await plot()).not.toContain("JGTRRA");

    await page.keyboard.press("Tab");
    expect(await focusedLabel()).toBe("Recessions");
    await page.keyboard.press("Enter");
    expect(await checked("Recessions")).toBe("true");
    expect(await plot()).toContain("Great Recession");
    // Focus stays on the checkbox through the redraw.
    expect(await focusedLabel()).toBe("Recessions");
  });

  it("the box fills navy when checked and is white when not", async () => {
    const fill = (label: string) =>
      page.$$eval(".tbl-toggle", (bs, l) => {
        const box = bs.find((b) => b.textContent === l)!.querySelector(".tbl-toggle-box")!;
        return getComputedStyle(box).backgroundColor;
      }, label);
    expect(await fill("Recessions")).toBe("rgb(16, 31, 91)");
    expect(await fill("Changes in law")).toBe("rgb(255, 255, 255)");
  });

  it("a resize redraws with the unchecked group still hidden", async () => {
    await page.$eval("#chart", (el) => { (el as HTMLElement).style.width = "560px"; });
    await page.waitForFunction(() => document.querySelector("#chart .figure-canvas svg")?.getAttribute("width") === "560");
    expect(await plot()).not.toContain("JGTRRA");
    expect(await plot()).toContain("Great Recession");
    expect(await checked("Changes in law")).toBe("false");
  });
});
