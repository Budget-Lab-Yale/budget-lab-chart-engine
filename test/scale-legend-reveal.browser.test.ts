// A state map's stepped-bar legend as Chromium lays it out (jsdom has no layout): its labels on one
// row with both ends kept, and the bounds a hovered segment (or state) reveals, each clear of every
// label still showing. The model and export side is in scale-legend.test.ts and
// statemap-legend-hover.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { US_STATES } from "../src/engine/us-states";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const ROWS = US_STATES.map((s, i) => ({ state: s.name, tax: String((5 + ((i * 7919) % 51) * 7) * 1_000_000_000) }));
const SPEC = {
  chartType: "statemap", title: "Individual income tax, by state", data: "inline",
  value_prefix: "$", thousands_separator: true,
  color_scale: { hue: "violet", classes: 6 },
  map: { columns: { state: "state", value: "tax" } },
};
const WIDTH = 400;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff"><div id="m" style="width:${WIDTH}px"></div>` +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows, width }) => {
    const w = window as unknown as { BudgetLabChart: { mountChart: (el: Element, opts: unknown) => void } };
    w.BudgetLabChart.mountChart(document.getElementById("m")!, { spec, rows, width });
  }, { spec: SPEC, rows: ROWS, width: WIDTH });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

type Box = { text: string; l: number; r: number; t: number; b: number };
/** The visible labels and pills, each with its laid-out box, and the legend block's. */
const read = (): Promise<{ labels: Box[]; pills: Box[]; bar: Box; seg: Box }> =>
  page.evaluate(() => {
    const box = (el: Element) => { const r = el.getBoundingClientRect(); return { text: el.textContent ?? "", l: r.left, r: r.right, t: r.top, b: r.bottom }; };
    const visible = (el: Element) => getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
    return {
      labels: [...document.querySelectorAll("#m [data-scale-label]")].filter(visible).map(box),
      pills: [...document.querySelectorAll("#m [data-scale-reveal]")].filter(visible).map(box),
      bar: box(document.querySelector("#m .tbl-scale-legend-bar")!),
      seg: box(document.querySelector("#m [data-scale-swatch]")!),
    };
  });
const overlaps = (a: Box, b: Box): boolean => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0;

describe.skipIf(!HAS_BROWSER)("stepped-bar legend labels and revealed bounds in Chromium", () => {
  it("at rest: one row, both ends, labels 8px apart, inside the card; no bound revealed", async () => {
    const got = await read();
    const bounds = await page.evaluate(() => [...document.querySelectorAll("#m [data-scale-reveal]")].length);
    expect(bounds).toBeGreaterThan(0);
    expect(got.pills).toEqual([]);
    const labels = got.labels.sort((a, b) => a.l - b.l);
    // Some break labels dropped at this width, the ends kept: lowest first, highest last.
    expect(labels.length).toBeGreaterThanOrEqual(2);
    expect(labels.length).toBeLessThan(7);
    expect(new Set(labels.map((q) => Math.round(q.t))).size).toBe(1);
    labels.forEach((q, i) => { if (i > 0) expect(q.l - labels[i - 1]!.r).toBeGreaterThanOrEqual(8); });
    expect(labels[0]!.l).toBeCloseTo(got.bar.l, 0);
    expect(labels[0]!.t).toBeGreaterThanOrEqual(got.seg.b);
    for (const q of labels) {
      expect(q.l).toBeGreaterThanOrEqual(got.bar.l - 0.5);
      expect(q.r).toBeLessThanOrEqual(got.bar.r + 0.5);
      expect(q.b).toBeLessThanOrEqual(got.bar.b + 0.5);
    }
    expect(got.bar.r - 20).toBeLessThanOrEqual(WIDTH);
  });

  it("pointing at each segment reveals its two bounds, clear of each other and of every label still showing", async () => {
    const n = await page.$$eval("#m [data-scale-swatch]", (els) => els.length);
    const labelTop = (await read()).labels[0]!.t;
    for (let k = 0; k < n; k++) {
      await page.hover(`#m [data-scale-swatch][data-class="${k}"]`);
      const got = await read();
      expect(got.pills, `${k}`).toHaveLength(2);
      const [a, b] = got.pills.sort((p, q) => p.l - q.l);
      expect(a!.r).toBeLessThanOrEqual(b!.l);
      for (const p of got.pills) {
        expect(p.l).toBeGreaterThanOrEqual(got.bar.l - 0.5);
        expect(p.r).toBeLessThanOrEqual(got.bar.r + 0.5);
        // Below the bar (and the marked segment's 2px ring), inside the legend block.
        expect(p.t).toBeGreaterThanOrEqual(got.seg.b + 2 - 0.5);
        expect(p.b).toBeLessThanOrEqual(got.bar.b + 0.5);
        // On the resting labels' row: the same top, so a bound reads as that label in bold.
        expect(p.t).toBeCloseTo(labelTop, 0);
        for (const q of got.labels) expect(overlaps(p, q), `${k}: ${p.text} over ${q.text}`).toBe(false);
      }
      const look = await page.$eval(`#m [data-scale-reveal="${k}"]`, (el) => {
        const cs = getComputedStyle(el);
        return { weight: cs.fontWeight, color: cs.color, background: cs.backgroundColor, border: cs.borderTopWidth };
      });
      expect(look).toEqual({ weight: "700", color: "rgb(26, 26, 46)", background: "rgba(0, 0, 0, 0)", border: "0px" });
    }
    await page.mouse.move(0, 0);
    const rest = await read();
    expect(rest.pills).toEqual([]);
  });

  it("pointing at a state reveals its segment's bounds; leaving restores the resting labels", async () => {
    const before = (await read()).labels.map((q) => q.text);
    await page.hover('#m g.statemap-state[data-state="CA"]');
    const got = await read();
    expect(got.pills).toHaveLength(2);
    const k = await page.$eval("#m .is-marked", (el) => (el as HTMLElement).dataset.class);
    const want = await page.$$eval(`#m [data-scale-reveal="${k}"]`, (els) => els.map((e) => e.textContent));
    expect(got.pills.map((p) => p.text)).toEqual(want);
    await page.mouse.move(0, 0);
    expect((await read()).labels.map((q) => q.text)).toEqual(before);
  });
});
