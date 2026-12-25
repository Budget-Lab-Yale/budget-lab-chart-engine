// Dumbbell gap labels measured in real Chromium with the embedded Figtree, live and in the PNG
// export's SVG: no label's glyphs touch a dot or leave the plot (or, with three or more series, enter
// it or leave the svg), and each sits on its own row. The
// width the placement works from is an estimate (axes.ts measuredLabelWidth), so this is what shows
// the estimate holds.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

type Case = { name: string; widths?: number[]; spec: Record<string, unknown>; rows: Record<string, string>[]; n: number };
const rows = (o: Record<string, Record<string, number>>) =>
  Object.entries(o).flatMap(([group, s]) => Object.entries(s).map(([k, v]) => ({ group, s: k, v: String(v) })));
const BASE = { chartType: "dumbbell", title: "Gap labels", xAxisType: "categorical", columns: { x: "group", series: "s", value: "v" }, data: "d.csv", gap_annotation: true };
const THREE = rows({ North: { A: 12, B: 30, C: 20 }, South: { A: 18, B: 22, C: 25 }, East: { A: 5, B: 41, C: 30 }, West: { A: 27, B: 35, C: 31 } });
const VERTICAL = { ...BASE, orientation: "vertical", value_format: { decimals: 1, suffix: "pp" } };
const columns = (n: number) =>
  rows(Object.fromEntries(Array.from({ length: n }, (_, i) => [`G${i + 1}`, { A: 10 + (i % 3), B: 14 + (i % 4) }])));
const CASES: Case[] = [
  { name: "three ends, hollow and ink", n: 4, rows: THREE, spec: { ...BASE, series_marker: { A: "hollow", B: "ink" }, value_format: { decimals: 0, suffix: "pp" } } },
  { name: "large dots, one pair overlapping", n: 5, spec: { ...BASE, dot_radius: 9, series_marker: { B: "hollow" } },
    rows: rows({ North: { A: 12, B: 30 }, South: { A: 18, B: 22 }, East: { A: 5, B: 41 }, West: { A: 27, B: 35 }, Central: { A: 14, B: 16 } }) },
  { name: "long labels", n: 3, spec: { ...BASE, thousands_separator: true, value_format: { decimals: 2, prefix: "$", suffix: "k" } },
    rows: rows({ North: { A: 1200, B: 3650.5 }, East: { A: 150, B: 2900 }, West: { A: 2400, B: 2550 } }) },
  { name: "three ends, reordered", n: 4, rows: THREE, spec: { ...BASE, series_order: ["C", "A", "B"] } },
  { name: "vertical, three ends", n: 4, spec: VERTICAL, rows: THREE },
  { name: "vertical, twelve columns of three", n: 12, widths: [390, 560], spec: { ...VERTICAL, value_format: { decimals: 0, suffix: "pp" } },
    rows: rows(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`G${i + 1}`, { A: 10 + (i % 3), B: 24, C: 17 }]))) },
  { name: "vertical, twelve crowded columns", n: 12, widths: [560, 760], spec: VERTICAL, rows: columns(12) },
  { name: "vertical, six columns", n: 6, widths: [360], spec: VERTICAL, rows: columns(6) },
];

interface R { x0: number; x1: number; y0: number; y1: number; name: string }
let browser: Browser;

async function measure(c: Case, width: number): Promise<Array<{ where: string; labels: R[]; dots: R[]; frame: R; svg: R; header: R[] }>> {
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head><body style="margin:0"><div id="live" style="width:${width}px"></div><div id="png"></div><script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(() => Promise.all([document.fonts.load("600 11px Figtree"), document.fonts.load("500 10.5px Figtree")]));
    return await page.evaluate(({ spec, rows, width }) => {
      const lib = (window as unknown as { BudgetLabExport: {
        mountChart: (el: Element, o: unknown) => void;
        buildExportSvg: (s: unknown, r: unknown, o: unknown) => SVGSVGElement;
      } }).BudgetLabExport;
      lib.mountChart(document.getElementById("live")!, { spec, rows, width });
      document.getElementById("png")!.appendChild(lib.buildExportSvg(spec, rows, { frame: { width, height: 420 } }));
      return ["live", "png"].map((where) => {
        const svg = document.getElementById(where)!.querySelector("svg.tblchart") as SVGSVGElement;
        const m = svg.getScreenCTM()!;
        const pt = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(m);
        const n = (k: string) => Number(svg.getAttribute(k));
        const a = pt(n("data-margin-left"), n("data-margin-top"));
        const b = pt(n("width") - n("data-margin-right"), n("height") - n("data-margin-bottom"));
        // Digits and capitals, 0.71em above the baseline: the drawn glyphs, not the taller line box.
        const labels = [...svg.querySelectorAll("g.tbl-dumbbell-gap text")].map((t) => {
          const r = t.getBoundingClientRect();
          const s = (t as SVGTextContentElement).getStartPositionOfChar(0);
          const base = new DOMPoint(s.x, s.y).matrixTransform((t as SVGTextContentElement).getScreenCTM()!).y;
          return { x0: r.left, x1: r.right, y0: base - 0.71 * 10.5, y1: base, name: t.textContent ?? "" };
        });
        const dots = [...svg.querySelectorAll('g[aria-label="dot"] circle')].map((d) => {
          const r = d.getBoundingClientRect();
          return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom, name: `${d.getAttribute("data-category")}/${d.getAttribute("data-series")}` };
        });
        const s = svg.getBoundingClientRect();
        const header = [...svg.querySelectorAll("g.tbl-dumbbell-gap-header text")].map((h) => {
          const r = h.getBoundingClientRect();
          return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom, name: "header" };
        });
        return { where, labels, dots, header, svg: { x0: s.left, x1: s.right, y0: s.top, y1: s.bottom, name: "svg" }, frame: { x0: a.x, x1: b.x, y0: a.y, y1: b.y, name: "frame" } };
      });
    }, { spec: c.spec, rows: c.rows, width });
  } finally {
    await page.close();
  }
}

const meets = (a: R, b: R): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

describe.skipIf(!HAS_BROWSER)("dumbbell gap labels, measured in Chromium", () => {
  beforeAll(async () => void (browser = await launchBrowser()));
  afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

  it.each(CASES.flatMap((c) => (c.widths ?? [360, 560, 760]).map((w) => [c.name, w, c] as const)))("%s, %ipx: clear of every dot and label, inside the plot, on its own row", async (_, width, c) => {
    for (const m of await measure(c, width)) {
      expect(m.labels, m.where).toHaveLength(c.n);
      m.labels.forEach((l, i) => {
        for (const d of m.dots) expect(meets(l, d), `${m.where}: "${l.name}" meets dot ${d.name}`).toBe(false);
        for (const o of m.labels.slice(i + 1)) expect(meets(l, o), `${m.where}: "${l.name}" meets "${o.name}"`).toBe(false);
        const three = c.rows.some((r) => r.s === "C");
        expect(m.header).toHaveLength(three ? 1 : 0);
        if (three) {
          expect(meets(l, m.frame), `${m.where} "${l.name}" is in the plot`).toBe(false);
          expect(meets(l, m.header[0]!), `${m.where} "${l.name}" meets the header`).toBe(false);
          for (const b of [l, m.header[0]!]) {
            expect(b.x0, `${m.where} "${b.name}" left`).toBeGreaterThanOrEqual(m.svg.x0 - 0.5);
            expect(b.x1, `${m.where} "${b.name}" right`).toBeLessThanOrEqual(m.svg.x1 + 0.5);
          }
        } else {
          expect(l.x0, `${m.where} "${l.name}" left`).toBeGreaterThanOrEqual(m.frame.x0 - 0.5);
          expect(l.x1, `${m.where} "${l.name}" right`).toBeLessThanOrEqual(m.frame.x1 + 0.5);
        }
        if (c.spec.orientation === "vertical") return;
        const rows = [...new Set(m.dots.map((d) => (d.y0 + d.y1) / 2))];
        expect(Math.min(...rows.map((y) => Math.abs(y - (l.y0 + l.y1) / 2))), `${m.where} "${l.name}" off its row`).toBeLessThan(1);
      });
    }
  });
});
