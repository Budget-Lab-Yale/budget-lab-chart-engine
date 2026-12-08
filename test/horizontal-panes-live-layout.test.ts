// Horizontal panes in the live mount, laid out in real Chromium: each pane title's text starts at its
// pane's plot-left edge, in 13px / 700 type, and the panes sit in one row, 20px apart, at a wide width
// and at the narrowest that draws them (horizontal-panes.ts panesRequiredWidth); narrower, the card
// draws one chart, and `cardHeight` holds the card to its target across the swap. jsdom has no layout, so test/horizontal-panes-live.test.ts checks only the arithmetic
// (the title's padding against the svg's left margin); this measures the boxes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { HPANE_GAP, HPANE_HYSTERESIS_PX, panesRequiredWidth } from "../src/engine/horizontal-panes";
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

/** The narrowest card that draws ROWS' three panes. */
const NARROWEST = panesRequiredWidth(SPEC, ROWS);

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
  it("the narrowest width that draws the panes is a narrow card", () => {
    expect(NARROWEST).toBeGreaterThan(500);
    expect(NARROWEST).toBeLessThan(1000);
  });

  for (const width of [1000, NARROWEST]) {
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
    const m = await measure(NARROWEST, spec);
    // The measurement holds only if the titles really differ in height.
    expect(m.titles[0]!.height).toBeGreaterThan(m.titles[1]!.height + 10);
    for (const top of m.svgTops) expect(Math.abs(top - m.svgTops[0]!)).toBeLessThanOrEqual(0.5);
    for (const rows of m.rowCentres) {
      expect(rows).toHaveLength(4);
      rows.forEach((y, k) => expect(Math.abs(y - m.rowCentres[0]![k]!)).toBeLessThanOrEqual(0.5));
    }
  });

  it("cardHeight: the card comes to its target with uneven pane titles, narrow with one chart, and wide again", async () => {
    const spec = {
      ...SPEC,
      small_multiples: {
        pane_titles: { a: "Prices before consumers substitute away from goods that tariffs make dearer", b: "After", c: "Long run" },
      },
    } as unknown as ChartSpec;
    const wide = NARROWEST + HPANE_HYSTERESIS_PX + 40;
    const page = await browser.newPage();
    try {
      await page.setContent(
        `<!doctype html><html><head><style>${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
          `<div id="chart" style="width:${wide}px"></div>` +
          `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
        { waitUntil: "load" },
      );
      const out = await page.evaluate(async ({ spec, rows, wide, narrow }) => {
        const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
        const el = document.getElementById("chart")!;
        const frames = (n: number): Promise<void> =>
          new Promise((done) => { const step = (k: number): void => { if (k) requestAnimationFrame(() => step(k - 1)); else done(); }; step(n); });
        w.BudgetLabExport.mountChart(el, { spec, rows, width: wide, cardHeight: 600 });
        const state = () => {
          const card = el.querySelector<HTMLElement>(".figure-card")!;
          const titles = [...el.querySelectorAll<HTMLElement>(".figure-pane-title")].map((t) => t.getBoundingClientRect().height);
          return {
            card: card.getBoundingClientRect().height,
            panes: el.querySelectorAll(".figure-pane > svg").length,
            chart: el.querySelectorAll(".figure-canvas > svg").length,
            titleSpread: titles.length ? Math.max(...titles) - Math.min(...titles) : 0,
          };
        };
        await frames(8);
        const first = state();
        el.style.width = `${narrow}px`;
        await frames(8);
        const narrowState = state();
        el.style.width = `${wide}px`;
        await frames(8);
        return { first, narrowState, back: state() };
      }, { spec, rows: ROWS, wide, narrow: NARROWEST - 60 });
      expect(out.first.panes).toBe(3);
      // The titles really wrap unevenly, so the panes' cells are bottom-aligned under a taller row.
      expect(out.first.titleSpread).toBeGreaterThan(10);
      expect(Math.abs(out.first.card - 600)).toBeLessThanOrEqual(1);
      expect(out.narrowState.panes).toBe(0);
      expect(out.narrowState.chart).toBe(1);
      expect(Math.abs(out.narrowState.card - 600)).toBeLessThanOrEqual(1);
      expect(out.back.panes).toBe(3);
      expect(Math.abs(out.back.card - 600)).toBeLessThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  it("the PNG export breaks a hyphenated pane title into the lines the live title wraps to", async () => {
    // Both in one page, in Figtree (the export's title widths are Figtree's advance table): the live
    // title's lines are read off its characters' boxes, the export's from buildExportSvg's <text>s.
    const titles = {
      a: "Pre-substitution",
      b: "Post-substitution-after-importers-shift-purchases",
      c: "Long-run price-level effect after substitution",
    };
    const spec = { ...SPEC, small_multiples: { pane_titles: titles } } as unknown as ChartSpec;
    const page = await browser.newPage();
    try {
      await page.setContent(
        `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head>` +
          `<body style="margin:0;background:#fff"><div id="chart" style="width:920px"></div>` +
          `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
        { waitUntil: "load" },
      );
      const out = await page.evaluate(async ({ spec, rows, titles }) => {
        await document.fonts.load("700 13px Figtree");
        await document.fonts.ready;
        const w = window as unknown as {
          BudgetLabExport: {
            mountChart: (el: Element, opts: unknown) => void;
            buildExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
          };
        };
        w.BudgetLabExport.mountChart(document.getElementById("chart")!, { spec, rows, width: 920 });
        const live = [...document.querySelectorAll<HTMLElement>(".figure-pane-title")].map((el) => {
          const text = el.firstChild as Text;
          const lines: Array<{ top: number; s: string }> = [];
          for (let i = 0; i < text.length; i++) {
            const r = document.createRange();
            r.setStart(text, i);
            r.setEnd(text, i + 1);
            const top = Math.round(r.getClientRects()[0]?.top ?? -1);
            const last = lines[lines.length - 1];
            if (last && last.top === top) last.s += text.data[i];
            else lines.push({ top, s: text.data[i]! });
          }
          return lines.map((l) => l.s.trim()).filter(Boolean);
        });
        const root = w.BudgetLabExport.buildExportSvg(spec, rows);
        const words = Object.values(titles).join(" ");
        const exported = [...root.querySelectorAll("text")]
          .filter((t) => t.closest("svg") === root && t.getAttribute("font-size") === "13")
          .map((t) => ({ x: Number(t.getAttribute("x")), s: t.textContent ?? "" }))
          // The legend keys the panes' facet values ("a", "b", "c") in the same type: not title lines.
          .filter((t) => t.s.length > 1 && words.includes(t.s));
        const xs = [...new Set(exported.map((t) => t.x))].sort((a, b) => a - b);
        return { live, exported: xs.map((x) => exported.filter((t) => t.x === x).map((t) => t.s)) };
      }, { spec, rows: ROWS, titles });
      // Precondition: the live title wraps after a hyphen.
      expect(out.live[1]!.length).toBeGreaterThan(1);
      expect(out.live[1]![0]!.endsWith("-")).toBe(true);
      expect(out.exported).toEqual(out.live);
    } finally {
      await page.close();
    }
  });
});
