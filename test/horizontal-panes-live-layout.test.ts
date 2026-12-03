// Horizontal panes in the live mount, laid out in real Chromium: each pane title's text starts at its
// pane's plot-left edge, in 13px / 700 type, and the panes sit in one row, 20px apart, at a wide and a
// narrow width. jsdom has no layout, so test/horizontal-panes-live.test.ts checks only the arithmetic
// (the title's padding against the svg's left margin); this measures the boxes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { HPANE_GAP } from "../src/engine/horizontal-panes";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const SPEC = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices",
  xAxisType: "categorical",
  data: "d.csv",
  columns: { x: "category", facet: "pane", series: "pane", value: "value" },
  small_multiples: { pane_titles: { a: "Pre-substitution", b: "Post-substitution", c: "Long run" } },
} as unknown as ChartSpec;
const ROWS = ["a", "b", "c"].flatMap((pane, p) =>
  ["Food and beverages", "Energy", "Housing", "Apparel"].map((category, i) => ({ category, pane, value: String(1 + i + p) })),
) as unknown as TidyRow[];

interface Measured {
  titles: Array<{ textLeft: number; plotLeft: number; fontSize: string; fontWeight: string; height: number }>;
  /** Each pane's row centres (absolute), from its bar rects' screen boxes, top to bottom. */
  rowCentres: number[][];
  svgTops: number[];
  gaps: number[];
}

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function measure(width: number, spec: ChartSpec = SPEC): Promise<Measured> {
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
        `<div id="chart" style="width:${width}px"></div>` +
        `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    return await page.evaluate(({ spec, rows, width }) => {
      const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
      w.BudgetLabExport.mountChart(document.getElementById("chart")!, { spec, rows, width });
      const cells = [...document.querySelectorAll<HTMLElement>(".figure-pane")];
      const svgs = cells.map((c) => c.querySelector("svg")!);
      const titles = cells.map((cell, i) => {
        const title = cell.querySelector<HTMLElement>(".figure-pane-title")!;
        const range = document.createRange();
        range.selectNodeContents(title.firstChild!);
        const svg = svgs[i]!;
        const box = svg.getBoundingClientRect();
        const scale = box.width / svg.viewBox.baseVal.width;
        const style = getComputedStyle(title);
        return {
          textLeft: range.getBoundingClientRect().left,
          plotLeft: box.left + Number(svg.dataset.marginLeft) * scale,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          height: title.getBoundingClientRect().height,
        };
      });
      const boxes = cells.map((c) => c.getBoundingClientRect());
      return {
        titles,
        svgTops: svgs.map((s) => s.getBoundingClientRect().top),
        rowCentres: svgs.map((s) =>
          [...s.querySelectorAll('g[aria-label="bar"] rect')]
            .map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; })
            .sort((a, b) => a - b),
        ),
        gaps: boxes.slice(1).map((b, i) => b.left - boxes[i]!.right),
      };
    }, { spec, rows: ROWS, width });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("CONFIG-SPEC Horizontal panes: live layout in Chromium", () => {
  for (const width of [1000, 520]) {
    it(`at ${width}px: one row, 20px apart, each title at its plot's left edge in 13px / 700`, async () => {
      const m = await measure(width);
      expect(m.svgTops).toHaveLength(3);
      for (const top of m.svgTops) expect(Math.abs(top - m.svgTops[0]!)).toBeLessThanOrEqual(0.5);
      for (const gap of m.gaps) expect(Math.abs(gap - HPANE_GAP)).toBeLessThanOrEqual(0.5);
      for (const t of m.titles) {
        expect(Math.abs(t.textLeft - t.plotLeft)).toBeLessThanOrEqual(1);
        expect(t.fontSize).toBe("13px");
        expect(t.fontWeight).toBe("700");
      }
      // The leftmost pane's plot starts past its label column.
      expect(m.titles[0]!.plotLeft).toBeGreaterThan(40);
    });
  }

  it("a title that wraps to more lines than its neighbours leaves every plot, and every row, level", async () => {
    const spec = {
      ...SPEC,
      small_multiples: {
        pane_titles: { a: "Prices before consumers substitute away from goods that tariffs make dearer", b: "After", c: "Long run" },
      },
    } as unknown as ChartSpec;
    const m = await measure(520, spec);
    // The measurement holds only if the titles really differ in height.
    expect(m.titles[0]!.height).toBeGreaterThan(m.titles[1]!.height + 10);
    for (const top of m.svgTops) expect(Math.abs(top - m.svgTops[0]!)).toBeLessThanOrEqual(0.5);
    for (const rows of m.rowCentres) {
      expect(rows).toHaveLength(4);
      rows.forEach((y, k) => expect(Math.abs(y - m.rowCentres[0]![k]!)).toBeLessThanOrEqual(0.5));
    }
  });
});
