// The state map in Chromium: tile size as laid out, the keyboard (Tab focus, arrow keys moving between
// neighbours, no browser outline around the group), and the hover card a real pointer shows. jsdom
// has no layout or real focus handling, so this is the live evidence for test/statemap.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { US_STATES } from "../src/engine/us-states";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const ROWS = US_STATES.map((s, i) => ({
  state: s.name,
  value: s.abbr === "DC" ? "" : String(100 + i * 10),
  note: s.abbr === "DC" ? "Combined with Maryland." : "",
}));
const SPEC = {
  chartType: "statemap", title: "Returns filed by state", data: "inline",
  map: { columns: { note: "note" } }, value_suffix: " returns", tooltip_decimals: 0,
};

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 900, height: 800 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff"><div id="m" style="width:720px"></div>` +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows }) => {
    const w = window as unknown as { BudgetLabChart: { mountChart: (el: Element, opts: unknown) => void } };
    w.BudgetLabChart.mountChart(document.getElementById("m")!, { spec, rows, width: 720 });
  }, { spec: SPEC, rows: ROWS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

const state = (abbr: string) => `#m g.statemap-state[data-state="${abbr}"]`;
const active = () => page.evaluate(() => document.activeElement?.getAttribute("data-state") ?? null);
const card = () => page.$eval(".tbl-tooltip", (el) => ({ shown: (el as HTMLElement).style.opacity === "1", text: el.textContent }));

describe.skipIf(!HAS_BROWSER)("live state map in Chromium", () => {
  it("lays each tile out 40px square, 42px apart", async () => {
    const wa = (await (await page.$(`${state("WA")} rect`))!.boundingBox())!;
    const id = (await (await page.$(`${state("ID")} rect`))!.boundingBox())!;
    expect([wa.width, wa.height]).toEqual([40, 40]);
    expect(id.x - wa.x).toBe(42);
  });

  it("Tab reaches a state, the arrow keys move between neighbours, and focus shows the card", async () => {
    await page.focus(state("WA"));
    expect(await active()).toBe("WA");
    expect(await page.$eval(state("WA"), (el) => getComputedStyle(el).outlineStyle)).toBe("none");
    await page.keyboard.press("ArrowRight");
    expect(await active()).toBe("ID");
    expect(await card()).toEqual({ shown: true, text: expect.stringContaining("Idaho") });
    await page.keyboard.press("ArrowDown");
    expect(await active()).toBe("NV");
    await page.keyboard.press("Tab");
    expect(await active()).not.toBe("NV");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    expect((await card()).shown).toBe(false);
  });

  it("a click does not hold the card after the pointer leaves; keyboard focus shows again when it does", async () => {
    await page.click(state("CA"));
    expect(await active()).toBe("CA");
    await page.mouse.move(5, 5);
    expect((await card()).shown).toBe(false);
    await page.focus(state("WA"));
    await page.hover(state("OR"));
    expect((await card()).text).toContain("Oregon");
    await page.mouse.move(5, 5);
    expect(await card()).toEqual({ shown: true, text: expect.stringContaining("Washington") });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    expect((await card()).shown).toBe(false);
  });

  it("a pointer on a no-data state shows No data and its note; leaving hides the card", async () => {
    await page.hover(state("DC"));
    const c = await card();
    expect(c.shown).toBe(true);
    expect(c.text).toContain("District of Columbia");
    expect(c.text).toContain("No data");
    expect(c.text).toContain("Combined with Maryland.");
    expect(await page.$$eval("#m rect.statemap-ring", (r) => r.length)).toBe(1);
    await page.mouse.move(5, 5);
    expect((await card()).shown).toBe(false);
  });
});
