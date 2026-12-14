// A `points` callout held inside the plot frame, measured in real Chromium with the embedded Figtree:
// a callout pinned onto the year row (the Data Book's 6-3 placement, `y` on the axis floor and
// `dy: -14`) at 430, 500 and 770 px, live (the mounted card) and in the PNG export's SVG. The jsdom
// suite (annotations-defects.test.ts) checks the shift against the width estimate; this measures the
// drawn glyphs: the callout sits inside the frame and touches no tick label, and every tick label is
// shown. Also the four `position` sides (point-callout-position.test.ts), measured the same way:
// each label on its side of its marker, clear of it.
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

// The gallery's task-14 `position` case: four sides on one line chart with its markers drawn.
const POSITION_SPEC = {
  ...SPEC,
  points: true,
  annotations: {
    points: [
      { x: "2011", y: 93020, label: "above", position: "above" },
      { x: "2014", y: 90680, label: "below", position: "below" },
      { x: "2017", y: 80130, label: "right", position: "right" },
      { x: "2021", y: 78400, label: "left", position: "left" },
    ],
  },
} as unknown as ChartSpec;

type R = { x0: number; x1: number; y0: number; y1: number; name: string };
interface Measured {
  /** Each callout's glyph box (named by its label): across, the text's box; down, from cap height
   *  to descender at the baseline Chromium placed. */
  callouts: R[];
  /** Every other text in the chart's svg (the x and y tick labels), and whether each is shown. */
  labels: Array<R & { shown: boolean }>;
  /** Every point marker's centre and radius. */
  markers: Array<{ x: number; y: number; r: number }>;
  frame: { x0: number; x1: number; y0: number; y1: number };
}

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function measure(width: number, spec: ChartSpec, callouts: RegExp): Promise<{ live: Measured; png: Measured }> {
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
      ({ spec, rows, width, source }) => {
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
          const re = new RegExp(source);
          const texts = Array.from(chart.querySelectorAll("text"));
          const mine = texts.filter((e) => re.test(e.textContent ?? ""));
          const callouts = mine.map((t) => {
            const fs = Number(t.parentElement!.getAttribute("font-size"));
            const by = baselineY(t as unknown as SVGTextContentElement);
            return { ...box(t, t.textContent ?? ""), y0: by - 0.71 * fs, y1: by + 0.21 * fs };
          });
          const labels = texts
            .filter((e) => !mine.includes(e) && (e.textContent ?? "").trim() !== "")
            .map((e) => ({ ...box(e, e.textContent ?? ""), shown: getComputedStyle(e).fillOpacity !== "0" && e.getAttribute("fill-opacity") !== "0" }));
          const markers = Array.from(chart.querySelectorAll('g[aria-label="dot"] circle, g[aria-label="dot"] path')).map((c) => {
            const r = c.getBoundingClientRect();
            return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, r: r.width / 2 };
          });
          return {
            callouts,
            labels,
            markers,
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
      { spec, rows: ROWS, width, source: callouts.source },
    );
  } finally {
    await page.close();
  }
}

const overlap = (a: R, b: R): boolean => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;

describe.skipIf(!HAS_BROWSER)("a points callout stays inside the plot frame, measured in Chromium", () => {
  for (const width of [430, 500, 770]) {
    it(`the callout pinned onto the year row sits above it at ${width}px, live and in the PNG export`, async () => {
      const { live, png } = await measure(width, SPEC, /^FY2018/);
      for (const [where, m] of [["live", live], ["png", png]] as const) {
        const c = m.callouts[0]!;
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

describe.skipIf(!HAS_BROWSER)("each `position` callout sits on its side of its marker, measured in Chromium", () => {
  for (const width of [430, 770]) {
    it(`above, below, right and left at ${width}px, live and in the PNG export`, async () => {
      const { live, png } = await measure(width, POSITION_SPEC, /^(above|below|right|left)$/);
      for (const [where, m] of [["live", live], ["png", png]] as const) {
        expect(m.callouts.map((c) => c.name).sort(), where).toEqual(["above", "below", "left", "right"]);
        for (const c of m.callouts) {
          const msg = `${where} ${width} ${c.name}`;
          // Its own marker: the one nearest the label's facing edge.
          const own = m.markers.reduce((best, d) => {
            const dist = (e: typeof d) => Math.hypot(Math.min(Math.max(e.x, c.x0), c.x1) - e.x, Math.min(Math.max(e.y, c.y0), c.y1) - e.y);
            return dist(d) < dist(best) ? d : best;
          });
          const cx = (c.x0 + c.x1) / 2;
          if (c.name === "above") {
            expect(own.y - c.y1, msg).toBeGreaterThan(own.r + 1.5);
            expect(Math.abs(cx - own.x), `${msg} centred`).toBeLessThan(1.5);
          } else if (c.name === "below") {
            expect(c.y0 - own.y, msg).toBeGreaterThan(own.r + 1.5);
            expect(Math.abs(cx - own.x), `${msg} centred`).toBeLessThan(1.5);
          } else if (c.name === "right") {
            expect(c.x0 - own.x, msg).toBeGreaterThan(own.r + 1.5);
            expect(c.y0 < own.y && own.y < c.y1, `${msg} on the point's line`).toBe(true);
          } else {
            expect(own.x - c.x1, msg).toBeGreaterThan(own.r + 1.5);
            expect(c.y0 < own.y && own.y < c.y1, `${msg} on the point's line`).toBe(true);
          }
          // No marker under any label, halo included.
          for (const d of m.markers) {
            const nx = Math.min(Math.max(d.x, c.x0 - 1.5), c.x1 + 1.5);
            const ny = Math.min(Math.max(d.y, c.y0 - 1.5), c.y1 + 1.5);
            expect(Math.hypot(nx - d.x, ny - d.y), `${msg} over a marker`).toBeGreaterThanOrEqual(d.r);
          }
        }
      }
    });
  }
});
