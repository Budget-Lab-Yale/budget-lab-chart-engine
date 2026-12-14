// A `points` callout held inside the plot frame, measured in real Chromium with the embedded Figtree:
// the gallery's tick-under-callout case (the Data Book's 6-3 placement, `y` on the axis floor and
// `dy: -14`, which puts the callout on the year row) at 430, 500 and 770 px, live (the mounted card)
// and in the PNG export's SVG. The jsdom suite (annotations-defects.test.ts) checks the shift against
// the width estimate; this measures the drawn glyphs: the callout sits inside the frame and touches
// no tick label, and every tick label is shown.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const EMPLOYMENT = [92110, 93020, 92855, 91540, 90680, 89870, 86240, 80130, 73519, 74210, 75860, 78400];
const ROWS = EMPLOYMENT.map((value, i) => ({ time: String(2010 + i), value: String(value) })) as unknown as TidyRow[];
const SPEC = {
  chartType: "line",
  xAxisType: "temporal",
  title: "IRS employment, FY2010-FY2021",
  subtitle: "Full-time equivalent positions",
  data: "employment.csv",
  thousands_separator: true,
  source: "IRS Data Book",
  yAxisPolicy: { min: 70000 },
  annotations: { points: [{ x: "2018", y: 70000, label: "FY2018: 73,519 (-21,192)", dy: -14 }] },
} as unknown as ChartSpec;

type R = { x0: number; x1: number; y0: number; y1: number; name: string };
interface Measured {
  /** The callout's glyph box: across, the text's box; down, from cap height to descender at the
   *  baseline Chromium placed. */
  callout: R;
  /** Every other text in the chart's svg (the x and y tick labels), and whether each is shown. */
  labels: Array<R & { shown: boolean }>;
  frame: { x0: number; x1: number; y0: number; y1: number };
}

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function measure(width: number): Promise<{ live: Measured; png: Measured }> {
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
        `<div id="chart" style="width:${width}px"></div><div id="png"></div>` +
        `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(() => Promise.all([document.fonts.load("600 11px Figtree"), document.fonts.load("500 10.5px Figtree")]));
    return await page.evaluate(
      ({ spec, rows, width }) => {
        const w = window as unknown as {
          BudgetLabExport: {
            mountChart: (el: Element, opts: unknown) => void;
            buildExportSvg: (spec: unknown, rows: unknown, opts: unknown) => SVGSVGElement;
          };
        };
        const box = (el: Element, name: string): R => {
          const r = el.getBoundingClientRect();
          return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom, name };
        };
        const baselineY = (el: SVGTextContentElement): number => {
          const p = el.getStartPositionOfChar(0);
          return new DOMPoint(p.x, p.y).matrixTransform(el.getScreenCTM()!).y;
        };
        const read = (chart: SVGSVGElement, origin: { x: number; y: number }): Measured => {
          const n = (k: string) => Number(chart.getAttribute(k));
          const t = Array.from(chart.querySelectorAll("text")).find((e) => (e.textContent ?? "").startsWith("FY2018"))!;
          const fs = Number(t.parentElement!.getAttribute("font-size"));
          const by = baselineY(t as unknown as SVGTextContentElement);
          const callout = { ...box(t, t.textContent ?? ""), y0: by - 0.71 * fs, y1: by + 0.21 * fs };
          const labels = Array.from(chart.querySelectorAll("text"))
            .filter((e) => e !== t && (e.textContent ?? "").trim() !== "")
            .map((e) => ({ ...box(e, e.textContent ?? ""), shown: getComputedStyle(e).fillOpacity !== "0" && e.getAttribute("fill-opacity") !== "0" }));
          return {
            callout,
            labels,
            frame: {
              x0: origin.x + n("data-margin-left"),
              x1: origin.x + n("width") - n("data-margin-right"),
              y0: origin.y + n("data-margin-top"),
              y1: origin.y + n("height") - n("data-margin-bottom"),
            },
          };
        };
        const host = document.getElementById("chart")!;
        w.BudgetLabExport.mountChart(host, { spec, rows, width });
        const liveSvg = host.querySelector("svg.tblchart") as SVGSVGElement;
        const lr = liveSvg.getBoundingClientRect();
        const live = read(liveSvg, { x: lr.left, y: lr.top });
        const root = w.BudgetLabExport.buildExportSvg(spec, rows, {});
        document.getElementById("png")!.appendChild(root);
        const inner = root.querySelector("svg.tblchart") as SVGSVGElement;
        const rr = root.getBoundingClientRect();
        return { live, png: read(inner, { x: rr.left + Number(inner.getAttribute("x")), y: rr.top + Number(inner.getAttribute("y")) }) };
      },
      { spec: SPEC, rows: ROWS, width },
    );
  } finally {
    await page.close();
  }
}

const overlap = (a: R, b: R): boolean => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;

describe.skipIf(!HAS_BROWSER)("a points callout stays inside the plot frame, measured in Chromium", () => {
  for (const width of [430, 500, 770]) {
    it(`the callout pinned onto the year row sits above it at ${width}px, live and in the PNG export`, async () => {
      const { live, png } = await measure(width);
      for (const [where, m] of [["live", live], ["png", png]] as const) {
        const c = m.callout;
        const msg = `${where} ${width}`;
        expect(c.y0, `${msg} top`).toBeGreaterThanOrEqual(m.frame.y0 - 0.5);
        expect(c.y1, `${msg} bottom`).toBeLessThanOrEqual(m.frame.y1 + 0.5);
        expect(c.x0, `${msg} left`).toBeGreaterThanOrEqual(m.frame.x0 - 0.5);
        expect(c.x1, `${msg} right`).toBeLessThanOrEqual(m.frame.x1 + 0.5);
        const years = m.labels.filter((l) => /^20\d\d$/.test(l.name));
        expect(years.length, `${msg} year labels`).toBeGreaterThan(3);
        for (const l of m.labels) {
          expect(l.shown, `${msg} "${l.name}" shown`).toBe(true);
          expect(overlap(c, l), `${msg} callout overlaps "${l.name}"`).toBe(false);
        }
        // Above the year row, not merely inside the frame.
        for (const y of years) expect(c.y1, `${msg} above "${y.name}"`).toBeLessThanOrEqual(y.y0);
      }
    });
  }
});
