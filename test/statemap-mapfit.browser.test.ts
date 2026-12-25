// Round 3 of the state map in Chromium, with real text measurement: no callout's text touches a
// state at the gallery's card widths, and the PNG export's frame cut to what the map draws.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { US_STATES } from "../src/engine/us-states";
import { MARGIN } from "../src/embed/figure-chrome";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

// California highest and Vermont lowest, as in the gallery's FY2023 returns.
const ROWS = US_STATES.map((s, i) => ({
  state: s.name, value: String(s.abbr === "CA" ? 19_539_000 : s.abbr === "VT" ? 315_250 : 400_000 + i * 90_000),
}));
const BASE = { chartType: "statemap", title: "Individual income tax returns filed, by state, FY2023", data: "inline", thousands_separator: true, tooltip_decimals: 0 };
const OUTLINE = { ...BASE, map: { layout: "outline", labels: [{ pick: "highest" }, { pick: "lowest" }, { state: "DC", text: "{state}: {value}" }] } };
const TILES = { ...BASE, map: { labels: [{ pick: "highest", text: "Most: {state}, {value} returns" }, { pick: "lowest" }, { state: "Maine", text: "{state}, {value}" }] } };
// The svg widths of the gallery's 640px card up to its widest (760px) card.
const WIDTHS = [608, 640, 668, 700, 728];

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1100, height: 2400 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff">` +
      WIDTHS.map((w) => `<div id="m${w}" style="width:${w}px"></div>`).join("") +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows, widths }) => {
    const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
    for (const width of widths) w.BudgetLabExport.mountChart(document.getElementById(`m${width}`)!, { spec, rows, width });
  }, { spec: OUTLINE, rows: ROWS, widths: WIDTHS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

describe.skipIf(!HAS_BROWSER)("statemap round 3 in Chromium", () => {
  it("on the outline at the gallery's card widths, no callout's text touches a state's shape", async () => {
    for (const w of WIDTHS) {
      const hits = await page.evaluate((id) => {
        const host = document.getElementById(id)!;
        const boxes = [...host.querySelectorAll("g.statemap-callout text")].map((t) => t.getBoundingClientRect());
        const paths = [...host.querySelectorAll<SVGPathElement>("path.statemap-path")];
        const out: string[] = [];
        for (const p of paths) {
          const m = p.getScreenCTM()!;
          for (let i = 0; i <= 300; i++) {
            const q = p.getPointAtLength((p.getTotalLength() * i) / 300).matrixTransform(m);
            if (boxes.some((b) => q.x > b.left && q.x < b.right && q.y > b.top && q.y < b.bottom)) { out.push(p.parentElement!.getAttribute("data-state")!); break; }
          }
        }
        return { n: boxes.length, out };
      }, `m${w}`);
      expect(hits, `${w}px`).toEqual({ n: 3, out: [] });
    }
  });

  it("the PNG export of a tile map is cut to its map, callouts and legend: drawn ink spans the frame less its margins", async () => {
    const r = await page.evaluate((spec) => {
      const w = window as unknown as { BudgetLabExport: { buildExportSvg: (s: unknown, rows: unknown) => SVGSVGElement } };
      const root = w.BudgetLabExport.buildExportSvg(spec.spec, spec.rows);
      document.body.appendChild(root);
      const box = root.getBoundingClientRect();
      const map = root.querySelector("svg.tbl-statemap")!;
      const ink = [...map.querySelectorAll("rect.statemap-tile, g.statemap-callout text")].map((e) => e.getBoundingClientRect());
      const legend = root.querySelector("g.tbl-scale-legend")!.getBoundingClientRect();
      const out = {
        width: Number(root.getAttribute("width")),
        x0: Math.min(...ink.map((b) => b.left), legend.left) - box.left,
        x1: Math.max(...ink.map((b) => b.right), legend.right) - box.left,
      };
      root.remove();
      return out;
    }, { spec: TILES, rows: ROWS });
    expect(r.width).toBeLessThan(1000);
    // The callouts' halo reaches 1.5px past their text box; Figtree's real advances differ from the
    // engine's measurement by a few px.
    expect(r.x0).toBeGreaterThan(MARGIN - 6);
    expect(r.x0).toBeLessThan(MARGIN + 6);
    expect(r.x1).toBeGreaterThan(r.width - MARGIN - 6);
    expect(r.x1).toBeLessThan(r.width - MARGIN + 6);
  });
});
