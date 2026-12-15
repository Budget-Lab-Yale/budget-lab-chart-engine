// `axis_units`, `axis_decimals` and `data_units` in Chromium, on the live mount: the value-axis
// ticks, a statemap's legend labels (each inside the card) and a waterfall pill a real pointer
// shows. Live evidence for test/value-units.test.ts, which runs in jsdom.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { US_STATES } from "../src/engine/us-states";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const COLLECTIONS = [
  ["2019-01-01", "Individual income tax", "1717857000000"],
  ["2020-01-01", "Individual income tax", "1608000000000"],
  ["2021-01-01", "Individual income tax", "2155000000000"],
  ["2019-01-01", "Corporate income tax", "263000000000"],
  ["2020-01-01", "Corporate income tax", "264000000000"],
  ["2021-01-01", "Corporate income tax", "371000000000"],
].map(([time, series, value]) => ({ time, series, value }));
const LINE = {
  chartType: "line", xAxisType: "temporal", title: "Gross collections", subtitle: "Billions of dollars", data: "inline",
  value_prefix: "$", axis_units: "billion", tooltip_units: "auto",
};

const BRIDGE = [
  ["FY2023 collections", "4.70", "total"],
  ["Individual income tax", "0.21", "delta"],
  ["Employment taxes", "0.11", "delta"],
  ["Business income taxes", "-0.04", "delta"],
  ["FY2024 collections", "", "total"],
].map(([time, value, kind]) => ({ time, value, kind }));
const WATERFALL = {
  chartType: "waterfall", xAxisType: "categorical", title: "Gross collections", data: "inline",
  columns: { x: "time", value: "value", kind: "kind" }, value_prefix: "$", data_units: "trillion",
};

const TAX = US_STATES.map((s, i) => ({ state: s.name, tax: String(5_212_200_000 + i * 7_301_234_567) }));
const MAP = {
  chartType: "statemap", title: "Individual income tax", data: "inline", value_prefix: "$",
  axis_units: "billion", axis_decimals: 1, map: { columns: { state: "state", value: "tax" } },
};

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1000, height: 1600 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff">` +
      `<div id="line" style="width:640px"></div><div id="wf" style="width:640px"></div><div id="map" style="width:480px"></div>` +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate((charts) => {
    const w = window as unknown as { BudgetLabChart: { mountChart: (el: Element, opts: unknown) => void } };
    for (const [id, spec, rows, width] of charts) w.BudgetLabChart.mountChart(document.getElementById(id as string)!, { spec, rows, width });
  }, [["line", LINE, COLLECTIONS, 640], ["wf", WATERFALL, BRIDGE, 640], ["map", MAP, TAX, 480]] as const);
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

const texts = (sel: string): Promise<string[]> => page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? "").trim()));

describe.skipIf(!HAS_BROWSER)("value units, live in Chromium", () => {
  it("the line's value-axis ticks read in billions, grouped, with no unit word", async () => {
    const t = await texts("#line .figure-canvas svg text");
    expect(t).toEqual(expect.arrayContaining(["$1,500", "$2,000"]));
    expect(t.some((s) => s.includes("1500000000000"))).toBe(false);
  });

  it("the waterfall's pill reads +$0.21 trillion under a real pointer", async () => {
    const bar = (await page.$$("#wf .figure-canvas svg g[aria-label='bar'] rect"))[1]!;
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => texts("#wf .figure-canvas svg .tbl-coord text")).toContain("+$0.21 trillion");
    await page.mouse.move(5, 5);
  });

  it("the statemap's legend labels read in billions at one decimal, each inside the card", async () => {
    const labels = await page.$$eval("#map .figure-legend-slot [data-scale-label]", (els) =>
      els.map((e) => ({ text: (e.textContent ?? "").trim(), r: e.getBoundingClientRect() })));
    const card = await page.$eval("#map", (e) => e.getBoundingClientRect());
    expect(labels.length).toBeGreaterThanOrEqual(2);
    for (const l of labels) {
      expect(l.text).toMatch(/^\$\d{1,3}(,\d{3})*\.\d$/);
      expect(l.r.left).toBeGreaterThanOrEqual(card.left - 0.5);
      expect(l.r.right).toBeLessThanOrEqual(card.right + 0.5);
    }
  });
});
