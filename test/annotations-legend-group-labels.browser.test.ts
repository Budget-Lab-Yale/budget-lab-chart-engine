// xAxis marker and band labels laid out in real Chromium with the embedded Figtree (O16, D4): the
// inventory's two repros, "CARES Act and related relief" at x 433.8 of a 507 px svg and "Pandemic
// payments" at x 452.97 of a 543 px svg, each ran past the svg's right edge. The jsdom suite
// (annotations-legend-group-labels.test.ts) checks the placement against the width ESTIMATE; this
// measures the drawn glyphs, live and in the PNG export's SVG, so the estimate is shown to be
// conservative enough.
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

const years = (from: number, n: number): TidyRow[] =>
  Array.from({ length: n }, (_, i) => ({ time: String(from + i), value: String(10 + i) })) as unknown as TidyRow[];

const LINE = { chartType: "line", title: "t", xAxisType: "temporal", data: "d.csv", columns: { x: "time", value: "value" } };

const LAWS = {
  ...LINE,
  annotations: {
    xAxis: [
      { x: "2020", label: "CARES Act and related relief", style: "solid", color: "#007C7A" },
      { x: "2021", label: "American Rescue Plan Act", style: "solid", color: "#007C7A" },
      { x: "2022", label: "Inflation Reduction Act", style: "solid", color: "#007C7A" },
    ],
  },
} as unknown as ChartSpec;

const PANDEMIC = {
  ...LINE,
  annotations: { bands: [{ start: "2020", end: "2022", label: "Pandemic payments" }] },
} as unknown as ChartSpec;

interface Overrun {
  label: string;
  /** px the glyphs run past the svg's right edge (negative: inside). */
  right: number;
  /** px the glyphs run past the svg's left edge (negative: inside). */
  left: number;
}

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** Each matching label's overrun of its own chart svg, live (mounted `width` wide) and in the export
 *  (a `frameWidth` frame), measured from the glyph boxes. */
async function measure(spec: ChartSpec, rows: TidyRow[], width: number, frameWidth: number, pattern: string): Promise<{ live: Overrun[]; png: Overrun[] }> {
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
        `<div id="chart" style="width:${width}px"></div><div id="png"></div>` +
        `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(() => document.fonts.load("600 11px Figtree"));
    return await page.evaluate(
      ({ spec, rows, width, frameWidth, pattern }) => {
        const w = window as unknown as {
          BudgetLabExport: {
            mountChart: (el: Element, opts: unknown) => void;
            buildExportSvg: (spec: unknown, rows: unknown, opts: unknown) => SVGSVGElement;
          };
        };
        const re = new RegExp(pattern);
        const overruns = (scope: Element): Array<{ label: string; right: number; left: number }> =>
          Array.from(scope.querySelectorAll('g[aria-label="text"] text'))
            .filter((t) => re.test(t.textContent ?? ""))
            .map((t) => {
              const svg = (t.parentElement as Element).closest("svg") as SVGSVGElement;
              const box = svg.getBoundingClientRect();
              const r = t.getBoundingClientRect();
              return { label: t.textContent ?? "", right: r.right - box.right, left: box.left - r.left };
            });
        w.BudgetLabExport.mountChart(document.getElementById("chart")!, { spec, rows, width });
        const live = overruns(document.getElementById("chart")!);
        const root = w.BudgetLabExport.buildExportSvg(spec, rows, { frame: { width: frameWidth, height: 420 } });
        document.getElementById("png")!.appendChild(root);
        const png = overruns(root);
        return { live, png };
      },
      { spec, rows, width, frameWidth, pattern },
    );
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("annotation labels end inside the svg, measured in Chromium (D4)", () => {
  it("the C7 law labels, at 507 px live and in a 560 px export frame", async () => {
    const { live, png } = await measure(LAWS, years(1995, 30), 507, 560, "Act|CARES");
    expect(live).toHaveLength(3);
    expect(png).toHaveLength(3);
    for (const o of [...live, ...png]) {
      expect(o.right, `${o.label} right`).toBeLessThanOrEqual(0);
      expect(o.left, `${o.label} left`).toBeLessThanOrEqual(0);
    }
  });

  it("the C8 band label, at 543 px live and in a 560 px export frame", async () => {
    const { live, png } = await measure(PANDEMIC, years(1995, 31), 543, 560, "Pandemic");
    expect(live).toHaveLength(1);
    expect(png).toHaveLength(1);
    for (const o of [...live, ...png]) {
      expect(o.right, `${o.label} right`).toBeLessThanOrEqual(0);
      expect(o.left, `${o.label} left`).toBeLessThanOrEqual(0);
    }
  });
});
