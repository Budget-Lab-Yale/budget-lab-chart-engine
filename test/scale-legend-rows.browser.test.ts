// A state map's two-row legend labels as Chromium lays them out (jsdom has no layout): each row's
// labels clear of each other, the second row below the first, the legend inside the card, and the
// map below the legend. The model and export side is in scale-legend-rows.test.ts.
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
  color_scale: { hue: "violet", classes: 5 },
  map: { columns: { state: "state", value: "tax" } },
};

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff"><div id="m" style="width:600px"></div>` +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows }) => {
    const w = window as unknown as { BudgetLabChart: { mountChart: (el: Element, opts: unknown) => void } };
    w.BudgetLabChart.mountChart(document.getElementById("m")!, { spec, rows, width: 600 });
  }, { spec: SPEC, rows: ROWS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

type Box = { text: string; l: number; r: number; t: number; b: number };

describe.skipIf(!HAS_BROWSER)("two-row legend labels in Chromium", () => {
  it("lays the labels on two rows, each row's labels apart, inside the card, the map below", async () => {
    const got = await page.evaluate(() => {
      const box = (el: Element) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      return {
        labels: [...document.querySelectorAll("#m [data-scale-label]")].map((el) => ({ text: el.textContent ?? "", ...box(el) })),
        bar: box(document.querySelector("#m .tbl-scale-legend-bar")!),
        seg: box(document.querySelector("#m [data-scale-swatch]")!),
        card: box(document.querySelector("#m")!),
        map: box(document.querySelector("#m svg.tbl-statemap")!),
      };
    });
    const labels: Box[] = got.labels;
    expect(labels).toHaveLength(6);
    const tops = [...new Set(labels.map((q) => Math.round(q.t)))].sort((a, b) => a - b);
    expect(tops).toHaveLength(2);
    expect(tops[1]! - tops[0]!).toBe(16);
    const [row1, row2] = tops.map((t) => labels.filter((q) => Math.round(q.t) === t).sort((a, b) => a.l - b.l));
    // Alternate boundaries: the first, third and fifth label on the first row.
    expect(row1!.map((q) => q.text)).toEqual([labels[0]!.text, labels[2]!.text, labels[4]!.text]);
    for (const row of [row1!, row2!]) row.forEach((q, i) => { if (i > 0) expect(q.l - row[i - 1]!.r).toBeGreaterThanOrEqual(8); });
    // The second row clears the first, and the first clears the bar.
    expect(Math.min(...row2!.map((q) => q.t))).toBeGreaterThanOrEqual(Math.max(...row1!.map((q) => q.b)));
    expect(Math.min(...row1!.map((q) => q.t))).toBeGreaterThanOrEqual(got.seg.b);
    // Everything inside the legend block, the block inside the card, the map below the block.
    for (const q of labels) {
      expect(q.l).toBeGreaterThanOrEqual(got.bar.l - 0.5);
      expect(q.r).toBeLessThanOrEqual(got.bar.r + 0.5);
      expect(q.b).toBeLessThanOrEqual(got.bar.b + 0.5);
    }
    expect(got.bar.r).toBeLessThanOrEqual(got.card.r);
    expect(got.bar.b - got.bar.t).toBe(48);
    expect(got.map.t).toBeGreaterThanOrEqual(got.bar.b);
  });

  it("pointing at a segment lights its states", async () => {
    await page.hover('#m [data-scale-swatch][data-class="2"]');
    expect(await page.$$eval("#m g.statemap-state.statemap-class-hit", (els) => els.length)).toBeGreaterThan(0);
    await page.mouse.move(0, 0);
  });
});
