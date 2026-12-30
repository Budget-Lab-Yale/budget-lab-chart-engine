// Hovering a bar whose value is printed as a callout, with a real pointer in Chromium: no value pill, and the printed
// value emphasized until the pointer leaves. test/bar-callout-rules.test.ts drives the cursor itself and covers the rest.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ hookTimeout: 60_000 });

const ROWS = [["G1", "a", "4"], ["G1", "b", "6"], ["G2", "a", "5"], ["G2", "b", "3"]].map(([c, s, v]) => ({ c, s, v }));
const SPEC = {
  chartType: "bar",
  title: "T",
  xAxisType: "categorical",
  data: "d.csv",
  columns: { x: "c", series: "s", value: "v" },
  annotations: { points: [{ x: "G1", series: "a", label: "4.0" }, { x: "G1", series: "b", label: "Peak" }, { x: "G2", series: "b", label: "3.0" }] },
};

const STACK = [["G1", "a", "6"], ["G1", "b", "-2"], ["G2", "a", "5"], ["G2", "b", "-3"]].map(([c, s, v]) => ({ c, s, v }));

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 800, height: 700 }, hasTouch: true })).newPage();
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head><body style="margin:0"><div id="chart" style="width:700px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
}, 60_000);
const mount = async (spec: Record<string, unknown>, rows: unknown): Promise<void> => {
  await page.mouse.move(790, 690);
  await page.evaluate(({ spec, rows }) => {
    const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
    const el = document.createElement("div");
    el.id = "chart";
    el.style.width = "700px";
    document.getElementById("chart")!.replaceWith(el);
    w.BudgetLabExport.mountChart(el, { spec, rows, width: 700 });
  }, { spec, rows });
};
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** The value pills shown, and each callout's computed weight and opacity. */
const seen = () => looks(["4.0", "3.0", "Peak"]);
const looks = (labels: string[]) =>
  page.$eval("#chart .figure-canvas svg", (svg, labels) => {
    const look = (label: string): string => {
      const t = [...svg.querySelectorAll("text")].find((x) => x.textContent === label && !x.classList.contains("tbl-coord-pill-text"))!;
      return `${getComputedStyle(t).fontWeight} ${getComputedStyle(t.parentElement!).opacity}`;
    };
    return { pills: [...svg.querySelectorAll(".tbl-coord-pill-text")].map((x) => x.textContent), ...Object.fromEntries(labels.map((l) => [l, look(l)])) };
  }, labels);
const AT_REST = { pills: [], "4.0": "600 1", "3.0": "600 1", Peak: "600 1" };
const ON_G1 = { pills: ["6.00"], "4.0": "700 1", "3.0": "600 0.45", Peak: "600 1" };
const barAt = async (i: number): Promise<[number, number]> => {
  const box = (await (await page.$$("#chart .figure-canvas svg g[aria-label='bar'] rect"))[i]!.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};

describe.skipIf(!HAS_BROWSER)("hovering a printed value in Chromium", () => {
  it("the mouse over its bar emphasizes it in place of the pill, and leaving puts it back", async () => {
    await mount(SPEC, ROWS);
    expect(await seen()).toEqual(AT_REST);
    await page.mouse.move(...(await barAt(0)));
    await expect.poll(seen).toEqual(ON_G1);
    await page.mouse.move(790, 690);
    await expect.poll(seen).toEqual(AT_REST);
  });

  it("a tap on its bar picks the series, as a click does: its printed value is emphasized, its other bar gets a pill", async () => {
    await mount(SPEC, ROWS);
    await page.touchscreen.tap(...(await barAt(0)));
    await expect.poll(seen).toEqual({ pills: ["5.00"], "4.0": "700 1", "3.0": "600 0.15", Peak: "600 1" });
  });

  it("a pill over an amber bar is written in amber's darker shade, on hover and for a picked series", async () => {
    const pills = () => page.$$eval("#chart .tbl-coord-pill-text", (ts) => ts.map((t) => `${t.textContent} ${getComputedStyle(t).fill}`));
    await mount({ ...SPEC, annotations: {} }, ROWS);
    await page.mouse.move(...(await barAt(0)));
    await expect.poll(pills).toEqual(["4.00 rgb(0, 114, 178)", "6.00 rgb(152, 94, 0)"]);
    await page.mouse.click(...(await barAt(1)));
    await page.mouse.move(790, 690);
    await expect.poll(pills).toEqual(["6.00 rgb(152, 94, 0)", "3.00 rgb(152, 94, 0)"]);
  });

  it("with valuePills false, the hover and a series picked by a click still emphasize it, and draw no pill", async () => {
    await mount({ ...SPEC, chrome: { valuePills: false } }, ROWS);
    await page.mouse.move(...(await barAt(0)));
    await expect.poll(seen).toEqual({ ...ON_G1, pills: [] });
    await page.mouse.move(790, 690);
    await expect.poll(seen).toEqual(AT_REST);
    await page.mouse.click(...(await barAt(0)));
    await page.mouse.move(790, 690);
    await expect.poll(seen).toEqual({ pills: [], "4.0": "700 1", "3.0": "600 0.15", Peak: "600 1" });
  });

  it("on a stack with net dots, which hovers with a card, the segment's value and the total are emphasized", async () => {
    await mount({ ...SPEC, chartType: "stacked", annotations: { points: [{ x: "G1", series: "a", y: 6, label: "6.0" }, { x: "G1", y: 4, label: "4.0", dy: 40 }, { x: "G2", series: "a", y: 5, label: "5.0" }] } }, STACK);
    const at = () => looks(["6.0", "4.0", "5.0"]);
    await page.mouse.move(...(await barAt(0)));
    await expect.poll(at).toEqual({ pills: [], "6.0": "700 1", "4.0": "700 1", "5.0": "600 0.45" });
    // The card fades in.
    await expect.poll(() => page.$$eval(".tbl-tooltip", (ts) => ts.map((t) => getComputedStyle(t).opacity))).toContain("1");
    await page.mouse.move(790, 690);
    await expect.poll(at).toEqual({ pills: [], "6.0": "600 1", "4.0": "600 1", "5.0": "600 1" });
  });
});
