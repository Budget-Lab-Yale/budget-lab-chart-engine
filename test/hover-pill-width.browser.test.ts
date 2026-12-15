// Hover value pills in real Chromium with the embedded Figtree: each pill's box is its drawn text
// plus the same padding on both sides, for a left-aligned pill (a horizontal bar's, at the bar's tip)
// as for a centred one (a vertical bar's). The pill was sized at 0.62em a character, which ran
// several pixels wide of digits and left a left-aligned pill with extra space on its right.
// jsdom has no text layout, so the glyph box is read here.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { COORD_PILL_PAD_X } from "../src/engine/crosshair/coord-draw";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

interface PillBox {
  kind: "value" | "axis";
  text: string;
  anchor: string;
  rect: { left: number; right: number };
  glyphs: { left: number; right: number };
}

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** Mount `spec` 720px wide, hover `category` through the chart handle, and read every value pill's
 *  rect and its text's glyph box (both in the svg's user units). */
async function pills(spec: Record<string, unknown>, rows: Array<Record<string, string>>, category: string): Promise<PillBox[]> {
  const page: Page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
        `<div id="m" style="width:720px"></div><script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(() => Promise.all([document.fonts.load("600 10.5px Figtree"), document.fonts.load("700 10.5px Figtree")]));
    return await page.evaluate(({ spec, rows, category }) => {
      const w = window as unknown as {
        BudgetLabChart: { mountChart: (el: Element, opts: unknown) => { setHover: (t: string) => void } };
      };
      const handle = w.BudgetLabChart.mountChart(document.getElementById("m")!, { spec, rows, width: 720 });
      handle.setHover(category);
      return Array.from(document.querySelectorAll<SVGRectElement>("g.tbl-coord rect.tbl-coord-pill, g.tbl-coord rect.tbl-coord-axis-label")).map((r) => {
        const t = r.nextElementSibling as SVGTextElement;
        const box = t.getBBox();
        const x = +r.getAttribute("x")!;
        return {
          kind: r.classList.contains("tbl-coord-pill") ? "value" : "axis",
          text: t.textContent ?? "",
          anchor: t.getAttribute("text-anchor") ?? "",
          rect: { left: x, right: x + +r.getAttribute("width")! },
          glyphs: { left: box.x, right: box.x + box.width },
        };
      });
    }, { spec, rows, category });
  } finally {
    await page.close();
  }
}

// Neither Alpha's tip nor Beta's is at the plot's edge, so both pills sit outside their bars.
const ROWS = [
  { time: "Alpha", series: "S", value: "641732.5" },
  { time: "Beta", series: "S", value: "-100.25" },
  { time: "Gamma", series: "S", value: "-600000" },
  { time: "Delta", series: "S", value: "1000000" },
];
const BASE = { title: "t", data: "inline", xAxisType: "categorical", value_prefix: "$", thousands_separator: true };

/** The space between the text's glyphs and each side of its pill. */
const insets = (p: PillBox): [number, number] => [p.glyphs.left - p.rect.left, p.rect.right - p.glyphs.right];

describe.skipIf(!HAS_BROWSER)("value pill width in Chromium", () => {
  it("a left-aligned pill (a horizontal bar's) is its text plus the padding on each side", async () => {
    const got = await pills({ ...BASE, chartType: "bar", orientation: "horizontal" }, ROWS, "Alpha");
    expect(got.filter((x) => x.kind === "value").length).toBe(1);
    const p = got.filter((x) => x.kind === "value")[0]!;
    expect(p.anchor).toBe("start");
    expect(p.text).toBe("$641,732.50");
    const width = p.rect.right - p.rect.left;
    const text = p.glyphs.right - p.glyphs.left;
    expect(Math.abs(width - (text + 2 * COORD_PILL_PAD_X)), JSON.stringify(p)).toBeLessThanOrEqual(2);
    const [left, right] = insets(p);
    expect(Math.abs(right - left), JSON.stringify(p)).toBeLessThanOrEqual(2);
  });

  it("an end-aligned pill (a negative horizontal bar's) has the same space on each side", async () => {
    const got = await pills({ ...BASE, chartType: "bar", orientation: "horizontal" }, ROWS, "Beta");
    const p = got.filter((x) => x.kind === "value")[0]!;
    expect(p.anchor).toBe("end");
    const width = p.rect.right - p.rect.left;
    expect(Math.abs(width - (p.glyphs.right - p.glyphs.left + 2 * COORD_PILL_PAD_X)), JSON.stringify(p)).toBeLessThanOrEqual(2);
    const [left, right] = insets(p);
    expect(Math.abs(right - left), JSON.stringify(p)).toBeLessThanOrEqual(2);
  });

  it("a centred pill (a vertical bar's) is its text plus the padding on each side", async () => {
    const got = await pills({ ...BASE, chartType: "bar" }, ROWS, "Alpha");
    const p = got.filter((x) => x.kind === "value")[0]!;
    expect(p.anchor).toBe("middle");
    const width = p.rect.right - p.rect.left;
    expect(Math.abs(width - (p.glyphs.right - p.glyphs.left + 2 * COORD_PILL_PAD_X)), JSON.stringify(p)).toBeLessThanOrEqual(2);
    const [left, right] = insets(p);
    expect(Math.abs(right - left), JSON.stringify(p)).toBeLessThanOrEqual(2);
  });

  it("the category echo pill on the axis (a vertical bar's) is its text plus the padding on each side", async () => {
    const got = await pills({ ...BASE, chartType: "bar" }, ROWS, "Alpha");
    const p = got.find((x) => x.text === "Alpha")!;
    expect(p).toBeDefined();
    const width = p.rect.right - p.rect.left;
    expect(Math.abs(width - (p.glyphs.right - p.glyphs.left + 2 * COORD_PILL_PAD_X)), JSON.stringify(p)).toBeLessThanOrEqual(2);
    const [left, right] = insets(p);
    expect(Math.abs(right - left), JSON.stringify(p)).toBeLessThanOrEqual(2);
  });

  it("a named pill (tooltip_pill_names) with letters and punctuation fits the same way", async () => {
    const got = await pills({ ...BASE, chartType: "bar", orientation: "horizontal", tooltip_pill_names: true }, ROWS, "Alpha");
    const p = got.filter((x) => x.kind === "value")[0]!;
    expect(p.text).toBe("Alpha: $641,732.50");
    const width = p.rect.right - p.rect.left;
    expect(Math.abs(width - (p.glyphs.right - p.glyphs.left + 2 * COORD_PILL_PAD_X)), JSON.stringify(p)).toBeLessThanOrEqual(2);
  });
});
