// The series picker in real Chromium: its button is reached with Tab and opens its panel with Enter,
// a checkbox flips with Space and redraws the chart, Escape closes the panel and gives the focus back,
// the panel lays out under its button, and the picks and their colours survive a resize (a real
// ResizeObserver redraw, Review Focus 3). jsdom has no focus order, key activation or layout, so
// test/controls-series.test.ts covers the rest.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const STATES = ["Alabama", "Alaska", "Arizona", "Arkansas", "California"];
const ROWS = STATES.flatMap((series, i) =>
  ["2000", "2001", "2002", "2003"].map((time, t) => ({ time, series, value: String(10 * (i + 1) + t) })),
) as unknown as TidyRow[];
const SPEC = {
  chartType: "line",
  title: "Returns filed",
  xAxisType: "temporal",
  data: "d.csv",
  controls: [{ kind: "series", id: "states", label: "Series", default: ["Alabama", "Alaska"] }],
} as unknown as ChartSpec;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 });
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

/** Series -> stroke of each drawn line. */
const strokes = () =>
  page.$$eval('#chart .figure-canvas g[aria-label="line"] path[data-series]', (ps) =>
    Object.fromEntries(ps.map((p) => [p.getAttribute("data-series")!, (p.getAttribute("stroke") ?? "").toLowerCase()])),
  );
const focused = () => page.evaluate(() => {
  const a = document.activeElement as HTMLInputElement | null;
  return a?.type === "checkbox" ? `box:${a.value}` : (a?.textContent ?? "");
});
const panelHidden = () => page.$eval(".figure-series-panel", (p) => (p as HTMLElement).hidden);

describe.skipIf(!HAS_BROWSER)("series picker in Chromium", () => {
  it("Tab reaches the button; Enter opens the panel on the first box; Space picks; Escape closes", async () => {
    expect(Object.keys(await strokes()).sort()).toEqual(["Alabama", "Alaska"]);
    await page.focus("#before");
    await page.keyboard.press("Tab");
    expect(await focused()).toContain("Series: 2 of 5");
    await page.keyboard.press("Enter");
    expect(await panelHidden()).toBe(false);
    expect(await focused()).toBe("box:Alabama");
    // Under its button, and painted.
    const [btn, panel] = await Promise.all([
      page.$eval(".figure-series-button", (b) => b.getBoundingClientRect().toJSON()),
      page.$eval(".figure-series-panel", (p) => p.getBoundingClientRect().toJSON()),
    ]);
    expect(panel.top).toBeGreaterThanOrEqual(btn.bottom);
    expect(panel.height).toBeGreaterThan(40);
    // Tab past the two drawn boxes to Arizona.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("box:Arizona");
    await page.keyboard.press("Space");
    expect(Object.keys(await strokes()).sort()).toEqual(["Alabama", "Alaska", "Arizona"]);
    expect(await focused()).toBe("box:Arizona");
    await page.keyboard.press("Escape");
    expect(await panelHidden()).toBe(true);
    expect(await focused()).toContain("Series: 3 of 5");
  });

  it("a click on a label or the panel keeps it open; Tab out of the picker closes it", async () => {
    await page.click(".figure-series-button");
    expect(await panelHidden()).toBe(false);
    await page.click('.figure-series-option:has(input[value="Arkansas"]) span');
    expect(await panelHidden()).toBe(false);
    expect(Object.keys(await strokes())).toContain("Arkansas");
    await page.click(".figure-series-panel", { position: { x: 4, y: 4 } });
    expect(await panelHidden()).toBe(false);
    await page.focus('.figure-series-option input[value="California"]');
    await page.keyboard.press("Tab");
    expect(await panelHidden()).toBe(true);
    // Back to the three picks the next test starts from.
    await page.click(".figure-series-button");
    await page.click('.figure-series-option:has(input[value="Arkansas"]) span');
    await page.keyboard.press("Escape");
  });

  it("a resize keeps the picks and their colours", async () => {
    const before = await strokes();
    expect(Object.keys(before).sort()).toEqual(["Alabama", "Alaska", "Arizona"]);
    const firstPath = () => page.$eval('#chart .figure-canvas g[aria-label="line"] path[data-series]', (p) => p.getAttribute("d"));
    const d = await firstPath();
    await page.$eval("#chart", (el) => { (el as HTMLElement).style.width = "560px"; });
    await page.waitForFunction((old) => {
      const p = document.querySelector('#chart .figure-canvas g[aria-label="line"] path[data-series]');
      return p != null && p.getAttribute("d") !== old;
    }, d);
    expect(await strokes()).toEqual(before);
  });

  it("Clear draws no lines and a message centred in the plot; a hover over it shows no card", async () => {
    const cards = () =>
      page.$$eval(".tbl-tooltip", (ts) =>
        ts.filter((t) => {
          const s = getComputedStyle(t);
          return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0 && t.textContent !== "";
        }).length,
      );
    // The centre of the plot frame: the plot svg's own x and y scale ranges.
    const mid = await page.$$eval("#chart .figure-canvas svg", (svgs) => {
      type Scaled = SVGSVGElement & { scale?: (n: string) => { range: number[] } | undefined };
      const s = (svgs as Scaled[]).find((v) => typeof v.scale === "function" && v.scale("y") != null)!;
      const r = s.getBoundingClientRect();
      const [x0, x1] = s.scale!("x")!.range;
      const [y0, y1] = s.scale!("y")!.range;
      return { x: r.left + (x0! + x1!) / 2, y: r.top + (y0! + y1!) / 2 };
    });
    // With picks, the same hover shows a card (so the check below would see one).
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.move(mid.x + 5, mid.y);
    await expect.poll(cards, { timeout: 10_000 }).toBeGreaterThan(0);
    await page.mouse.move(1, 1);
    await expect.poll(cards, { timeout: 10_000 }).toBe(0);
    await page.click(".figure-series-button");
    await page.click(".figure-series-clear");
    await page.keyboard.press("Escape");
    await expect.poll(strokes, { timeout: 10_000 }).toEqual({});
    const msg = await page.$eval("#chart .figure-canvas .figure-empty-message", (t) => {
      const r = t.getBoundingClientRect();
      const owner = (t as SVGTextElement).ownerSVGElement!;
      const svg = owner as unknown as { scale: (n: string) => { range: number[] } };
      const box = owner.getBoundingClientRect();
      const [x0, x1] = svg.scale("x").range;
      const [y0, y1] = svg.scale("y").range;
      return {
        text: t.textContent, w: r.width,
        dx: r.left + r.width / 2 - (box.left + (x0! + x1!) / 2),
        dy: r.top + r.height / 2 - (box.top + (y0! + y1!) / 2),
      };
    });
    expect(msg.text).toBe("Pick series to show");
    expect(msg.w).toBeGreaterThan(50);
    expect(Math.abs(msg.dx)).toBeLessThan(2);
    expect(Math.abs(msg.dy)).toBeLessThan(4);
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.move(mid.x + 5, mid.y);
    // Give a card the time it took to show with picks; none comes.
    await page.waitForTimeout(500);
    expect(await cards()).toBe(0);
    await page.mouse.move(1, 1);
  });
});

describe.skipIf(!HAS_BROWSER)("series picker cleared: no hover on a bar or a stacked chart", () => {
  const BAR = { ...SPEC, chartType: "bar", xAxisType: "categorical" };
  const STACKED = { ...SPEC, chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" } };

  /** Visible hover feedback in `#id`'s card and the page: a hover card with text, or a value pill. */
  const feedback = (id: string) =>
    page.evaluate((id) => {
      const shown = (el: Element): boolean => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
      };
      const cards = Array.from(document.querySelectorAll(".tbl-tooltip")).filter((t) => shown(t) && t.textContent !== "").length;
      const pills = Array.from(document.querySelectorAll(`#${id} .tbl-coord-pill-text`)).filter((t) => shown(t) && t.textContent !== "").length;
      return cards + pills;
    }, id);

  for (const [id, spec, kind] of [["bar", BAR, "value pills"], ["stacked", STACKED, "band card"]] as const) {
    it(`${id}: a hover shows ${kind} with picks and nothing after Clear`, async () => {
      await page.mouse.move(1, 1);
      await page.evaluate(({ id, spec, rows }) => {
        document.getElementById("chart")!.style.display = "none";
        const el = document.createElement("div");
        el.id = id;
        el.style.width = "800px";
        document.body.appendChild(el);
        const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
        w.BudgetLabExport.mountChart(el, { spec, rows, width: 800, height: 400 });
      }, { id, spec, rows: ROWS });
      const mid = await page.$$eval(`#${id} .figure-canvas svg`, (svgs) => {
        type Scaled = SVGSVGElement & { scale?: (n: string) => { range: number[] } | undefined };
        const s = (svgs as Scaled[]).find((v) => typeof v.scale === "function" && v.scale("y") != null)!;
        const r = s.getBoundingClientRect();
        const [x0, x1] = s.scale!("x")!.range;
        const [y0, y1] = s.scale!("y")!.range;
        // A third of the way across: inside a category's band, not on a gap between bands.
        return { x: r.left + x0! + (x1! - x0!) / 3, y: r.top + (y0! + y1!) / 2 };
      });
      await page.mouse.move(mid.x, mid.y);
      await page.mouse.move(mid.x + 3, mid.y);
      await expect.poll(() => feedback(id), { timeout: 10_000 }).toBeGreaterThan(0);
      await page.mouse.move(1, 1);
      await page.click(`#${id} .figure-series-button`);
      await page.click(`#${id} .figure-series-clear`);
      await page.keyboard.press("Escape");
      await expect.poll(() => page.$$eval(`#${id} .figure-canvas [data-series]`, (els) => els.length), { timeout: 10_000 }).toBe(0);
      expect(await page.$eval(`#${id} .figure-empty-message`, (m) => m.textContent)).toBe("Pick series to show");
      await page.mouse.move(mid.x, mid.y);
      await page.mouse.move(mid.x + 3, mid.y);
      await page.waitForTimeout(500);
      expect(await feedback(id)).toBe(0);
      await page.mouse.move(1, 1);
      await page.evaluate((id) => document.getElementById(id)!.remove(), id);
    });
  }
});

describe.skipIf(!HAS_BROWSER)("series picker toolbar sizes", () => {
  it("the Presets menu button is as tall as Select all and Clear; the row's own menu keeps its size", async () => {
    const rows = ROWS.flatMap((r) => ["a", "b"].map((m) => ({ ...r, measure: m }))) as unknown as TidyRow[];
    const spec = {
      ...SPEC,
      controls: [
        { kind: "menu", id: "measure", label: "Measure", column: "measure", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
        { ...SPEC.controls![0]!, presets: [{ label: "South", series: ["Alabama", "Arkansas"] }] },
      ],
    };
    await page.evaluate(({ spec, rows }) => {
      document.getElementById("chart")!.style.display = "none";
      const el = document.createElement("div");
      el.id = "toolbar";
      el.style.width = "800px";
      document.body.appendChild(el);
      const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
      w.BudgetLabExport.mountChart(el, { spec, rows, width: 800, height: 400 });
    }, { spec, rows });
    await page.click("#toolbar .figure-series-button");
    const box = (sel: string) => page.$eval(sel, (b) => {
      const s = getComputedStyle(b);
      return { h: b.getBoundingClientRect().height, radius: s.borderTopLeftRadius, border: s.borderTopWidth + " " + s.borderTopColor, lh: s.lineHeight };
    });
    const all = await box("#toolbar .figure-series-all");
    const clear = await box("#toolbar .figure-series-clear");
    const presets = await box("#toolbar .figure-series-presets > .inline-select");
    const menu = await box('#toolbar .figure-control[data-control="measure"] .inline-select');
    expect(all.h).toBeGreaterThan(15);
    expect(Math.abs(presets.h - all.h)).toBeLessThanOrEqual(1);
    expect(Math.abs(presets.h - clear.h)).toBeLessThanOrEqual(1);
    expect(presets.radius).toBe(all.radius);
    expect(presets.border).toBe(all.border);
    expect(presets.lh).toBe(all.lh);
    expect(menu.h).toBe(28);
    expect(menu.radius).toBe("6px");
    await page.keyboard.press("Escape");
    await page.evaluate(() => document.getElementById("toolbar")!.remove());
  });
});
