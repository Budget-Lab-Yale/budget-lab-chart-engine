// In Chromium, with real glyphs: no timeline label is cut at the frame, live (mounted before the web
// font has loaded, and in a page that has no Figtree at all) or in the PNG export.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const A = "A → B → C → D → E → F";
const LONG = "A → B → C → D → E → F → G → H → I → J → K → L → M → N → O → P → Q → R → S → T";
const BASE = { chartType: "timeline", xAxisType: "temporal", title: "t", data: "inline" };
const CASES = {
  ends: { spec: BASE, rows: [{ time: "2001", label: A }, { time: "2010", label: "Mid" }, { time: "2020", label: A }] },
  lanes: {
    spec: { ...BASE, columns: { series: "s" }, timeline: { lanes: true, auto_vertical: false } },
    rows: [{ time: "2001", label: A, s: "House" }, { time: "2020", label: A, s: "Senate" }],
  },
  vertical: { spec: { ...BASE, orientation: "vertical" }, rows: [{ time: "2001", label: LONG }, { time: "2020", label: "End" }] },
};
const WIDTHS = [280, 300, 340, 380, 480, 560, 728, 1000];

let browser: Browser;
beforeAll(async () => { if (HAS_BROWSER) browser = await launchBrowser(); }, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

describe.skipIf(!HAS_BROWSER)("timeline labels in Chromium", () => {
  it.each(["with Figtree", "without it"])("none crosses the frame, page %s", async (page_) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.setContent(`<!doctype html><html><head><style>${page_ === "with Figtree" ? FIGTREE_FONT_FACE : ""}</style></head><body style="margin:0"></body></html>`);
    await page.addScriptTag({ content: readFileSync(EXPORT_BUNDLE_PATH, "utf8") });
    const over = await page.evaluate(async ({ cases, widths }) => {
      const E = (window as unknown as { BudgetLabExport: { mountChart: (el: Element, o: unknown) => void; buildExportSvg: (s: unknown, r: unknown) => SVGSVGElement } }).BudgetLabExport;
      const past = (svg: Element): number => {
        const W = Number(svg.getAttribute("width"));
        const lines = [...svg.querySelectorAll<SVGTextContentElement>("text")].flatMap((t) => {
          const spans = [...t.querySelectorAll<SVGTextContentElement>("tspan")];
          return (spans.length ? spans : [t]).map((s) => ({ s, anchor: t.getAttribute("text-anchor") }));
        });
        return Math.max(...lines.map(({ s, anchor }) => {
          const w = s.getComputedTextLength();
          const x = Number(s.getAttribute("x")) - (anchor === "middle" ? w / 2 : anchor === "end" ? w : 0);
          return Math.max(-x, x + w - W);
        }));
      };
      const hosts = Object.entries(cases).flatMap(([name, c]) => widths.map((width) => {
        const host = document.createElement("div");
        host.style.width = `${width}px`;
        document.body.append(host);
        E.mountChart(host, { ...c, width });
        return { at: `${name} ${width}`, host };
      }));
      await document.fonts.ready;
      await new Promise((r) => setTimeout(r, 500));
      const out: Record<string, number> = {};
      for (const { at, host } of hosts) out[at] = past(host.querySelector("svg.tbl-timeline")!);
      // The PNG embeds Figtree, so its svg is measured where the page has it.
      if (document.fonts.size) {
        for (const [name, c] of Object.entries(cases)) {
          const svg = E.buildExportSvg(c.spec, c.rows);
          document.body.append(svg);
          out[`${name} export`] = past(svg.querySelector("svg.tbl-timeline")!);
        }
      }
      return out;
    }, { cases: CASES, widths: WIDTHS });
    await page.close();
    expect(Object.keys(over)).toHaveLength(3 * WIDTHS.length + (page_ === "with Figtree" ? 3 : 0));
    // CUT_PX: half a pixel is not a cut.
    expect(Object.entries(over).filter(([, px]) => px > 0.5)).toEqual([]);
  });
});
