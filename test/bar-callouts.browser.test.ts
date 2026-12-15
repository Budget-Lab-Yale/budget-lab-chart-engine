// Bar-chart callouts (O31/D3) laid out in real Chromium with the embedded Figtree: the gallery's
// change-in-collections chart at 430, 500 and 770 px, live (the mounted card, title, logo and all)
// and in the PNG export's SVG. The jsdom suite (annotations-defects.test.ts) checks the layout against
// the width ESTIMATE; this measures the drawn glyphs, so the estimate is shown to keep each callout
// clear of everything around it.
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

const CHANGES: Array<[string, number]> = [
  ["FY2010", -2.1], ["FY2011", 4.3], ["FY2012", 3.8], ["FY2013", 6.0], ["FY2014", 9.2], ["FY2015", 7.7],
  ["FY2016", 1.2], ["FY2017", -1.4], ["FY2018", 3.0], ["FY2019", -0.9], ["FY2020", -3.6], ["FY2021", 19.0],
];
const ROWS = CHANGES.map(([category, value]) => ({ category, value: String(value) })) as unknown as TidyRow[];
const SPEC = {
  chartType: "bar",
  xAxisType: "categorical",
  title: "Change in gross collections, FY2010-FY2021",
  subtitle: "Percent change from prior year",
  data: "change.csv",
  columns: { x: "category", value: "value" },
  value_suffix: "%",
  source: "IRS Data Book",
  annotations: {
    points: [
      { x: "FY2021", y: 19.0, label: "FY2021: +19.0%, COVID-19 funds and more" },
      { x: "FY2020", y: -3.6, label: "FY2020: -3.6%" },
      { x: "FY2010", y: -2.1, label: "FY2010: -2.1%" },
    ],
  },
} as unknown as ChartSpec;

type R = { x0: number; x1: number; y0: number; y1: number; name: string };
interface Measured {
  /** Each callout's glyph box as Chromium lays it out: across, the text's box; down, from its first
   *  line's cap height to its last line's descender, from the baselines Chromium placed (the text's
   *  own box runs from the font's ascent to its descent, past the ink). */
  callouts: R[];
  /** Everything a callout must not touch: bars, shown category labels, title, subtitle, logo, legend. */
  others: R[];
  frame: { x0: number; x1: number; y0: number; y1: number };
}

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** A default stacked chart (net totals printed above the stacks) with a callout on every stack. */
const STACK_ROWS = ["FY2019", "FY2020", "FY2021", "FY2022"].flatMap((c, i) => [
  { category: c, series: "Individual", value: String(20 + 6 * i) },
  { category: c, series: "Corporate", value: String(8 + (i % 2) * 5) },
]) as unknown as TidyRow[];
const STACK_SPEC = {
  chartType: "stacked",
  xAxisType: "categorical",
  title: "Collections by type",
  data: "stack.csv",
  columns: { x: "category", value: "value", series: "series" },
  annotations: { points: ["FY2019", "FY2020", "FY2021", "FY2022"].map((c, i) => ({ x: c, y: 28 + 6 * i + (i % 2) * 5, label: `${c}: collections` })) },
} as unknown as ChartSpec;

async function measure(width: number, spec: ChartSpec = SPEC, rows: TidyRow[] = ROWS): Promise<{ live: Measured; png: Measured }> {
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
        // `origin`: the chart svg's top-left on the page. A nested svg's own client rect is the box of
        // what it draws, not its viewport, so the export passes its x/y offset in.
        const read = (chart: SVGSVGElement, extra: R[], origin: { x: number; y: number }): Measured => {
          const n = (k: string) => Number(chart.getAttribute(k));
          const callouts = Array.from(chart.querySelectorAll('g[aria-label="text"][font-weight="600"] text'))
            .filter((t) => /^FY20\d\d:/.test(t.textContent ?? ""))
            .map((t) => {
              const fs = Number(t.parentElement!.getAttribute("font-size"));
              const spans = Array.from(t.querySelectorAll("tspan"));
              const lines = (spans.length ? spans : [t]) as unknown as SVGTextContentElement[];
              const r = box(t, t.textContent ?? "");
              return { ...r, y0: baselineY(lines[0]!) - 0.71 * fs, y1: baselineY(lines[lines.length - 1]!) + 0.21 * fs };
            });
          const bars = Array.from(chart.querySelectorAll('g[aria-label="bar"] rect')).map((r, i) => box(r, `bar ${i}`));
          const cats = Array.from(chart.querySelectorAll("g.tbl-cat-label text"))
            .filter((t) => t.getAttribute("fill-opacity") !== "0")
            .map((t) => box(t, `category ${t.textContent}`));
          // A stack's net total (bold value text above it).
          const nets = Array.from(chart.querySelectorAll('g[aria-label="text"][font-weight="700"] text')).map((t) => box(t, `net ${t.textContent}`));
          return {
            callouts,
            others: [...bars, ...cats, ...nets, ...extra],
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
        const chrome = Array.from(host.querySelectorAll(".figure-title, .figure-subtitle, .figure-logo, .tbl-legend")).map((e) => box(e, e.className));
        const liveSvg = host.querySelector("svg.tblchart") as SVGSVGElement;
        const lr = liveSvg.getBoundingClientRect();
        const live = read(liveSvg, chrome, { x: lr.left, y: lr.top });
        const root = w.BudgetLabExport.buildExportSvg(spec, rows, { frame: { width, height: 420 } });
        document.getElementById("png")!.appendChild(root);
        const inner = root.querySelector("svg.tblchart") as SVGSVGElement;
        // The export's own chrome (title, subtitle, logo, legend, source) sits outside the chart's svg.
        const pngChrome = Array.from(root.querySelectorAll("text, image"))
          .filter((e) => !inner.contains(e) && (e.tagName === "image" || (e.textContent ?? "").trim() !== ""))
          .map((e) => box(e, `export ${e.tagName} ${e.textContent ?? ""}`));
        const rr = root.getBoundingClientRect();
        return { live, png: read(inner, pngChrome, { x: rr.left + Number(inner.getAttribute("x")), y: rr.top + Number(inner.getAttribute("y")) }) };
      },
      { spec, rows, width },
    );
  } finally {
    await page.close();
  }
}

const overlap = (a: R, b: R): boolean => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;

describe.skipIf(!HAS_BROWSER)("bar callouts clear everything around them, measured in Chromium (O31/D3)", () => {
  it("on a default stacked chart, clear of the net totals, at 500px live and in the PNG export", async () => {
    const { live, png } = await measure(500, STACK_SPEC, STACK_ROWS);
    for (const [where, m] of [["live", live], ["png", png]] as const) {
      expect(m.callouts, where).toHaveLength(4);
      expect(m.others.filter((o) => o.name.startsWith("net ")), `${where} net totals`).toHaveLength(4);
      for (const c of m.callouts) {
        for (const o of m.others) expect(overlap(c, o), `${where} "${c.name}" overlaps ${o.name}`).toBe(false);
        expect(c.y0, `${where} "${c.name}" top`).toBeGreaterThanOrEqual(m.frame.y0 - 0.5);
      }
    }
  });

  for (const width of [430, 500, 770]) {
    it(`at ${width}px, live and in the PNG export`, async () => {
      const { live, png } = await measure(width);
      for (const [where, m] of [["live", live], ["png", png]] as const) {
        expect(m.callouts, where).toHaveLength(3);
        expect(m.others.some((o) => o.name.startsWith("figure-title") || o.name.startsWith("export text Change")), `${where} title found`).toBe(true);
        for (const c of m.callouts) {
          const msg = `${where} ${width} "${c.name}"`;
          expect(c.y0, `${msg} top`).toBeGreaterThanOrEqual(m.frame.y0 - 0.5);
          expect(c.y1, `${msg} bottom`).toBeLessThanOrEqual(m.frame.y1 + 0.5);
          expect(c.x0, `${msg} left`).toBeGreaterThanOrEqual(m.frame.x0 - 0.5);
          expect(c.x1, `${msg} right`).toBeLessThanOrEqual(m.frame.x1 + 0.5);
          for (const o of m.others) expect(overlap(c, o), `${msg} overlaps ${o.name}`).toBe(false);
          for (const d of m.callouts) if (d !== c) expect(overlap(c, d), `${msg} overlaps "${d.name}"`).toBe(false);
        }
      }
    });
  }
});
