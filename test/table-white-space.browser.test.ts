// White space in table text, in Chromium with Figtree loaded: the browser collapses it live and in
// the PNG's SVG, the live columns are sized without it, and a centred or right-aligned broken header
// sits in the PNG where it does without spaces beside its break.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let browser: Browser;
beforeAll(async () => { if (HAS_BROWSER) browser = await launchBrowser(); }, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** Live column widths, and each header line's left edge in the PNG, for a header label and alignment. */
async function draw(label: string, align: string): Promise<{ live: number[]; png: number[]; headFits: boolean }> {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  try {
    await page.setContent(`<!doctype html><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style><div id="t" style="width:40px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script>`, { waitUntil: "load" });
    return await page.evaluate(async ({ label, align }) => {
      for (const w of [400, 500, 700, 800]) await document.fonts.load(`${w} 12px Figtree`);
      const lib = (window as any).BudgetLabExport;
      const spec = { title: "T", data: "d", stub: ["r"], header: ["c"], value: "v", header_labels: { c: label }, column_labels: { c: label }, column_align: align };
      const rows = [{ r: "Row", c: "c", v: "1" }];
      const host = document.querySelector("#t")!;
      lib.mountTable(host, { spec, rows });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const th = host.querySelector("thead th[scope=col]") as HTMLElement;
      const live = Array.from(host.querySelectorAll("thead th"), (c) => c.getBoundingClientRect().width);
      const svg = lib.buildTableExportSvg(spec, rows) as SVGSVGElement;
      document.body.replaceChildren(svg);
      const spans = Array.from(svg.querySelectorAll(".tbl-table-header tspan")) as SVGTSpanElement[];
      return { live, png: spans.map((t) => t.getStartPositionOfChar(0).x), headFits: th.scrollWidth <= th.clientWidth + 1 };
    }, { label, align });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("table white space, live and in the PNG", () => {
  it.each(["left", "center", "right"])("a %s header with spaces beside its break is drawn as without them", async (align) => {
    const [tight, loose] = await Promise.all([
      draw("After-tax income\\\\above threshold", align),
      draw(`After-tax \t  income${" ".repeat(15)}\\\\ \n above   threshold  `, align),
    ]);
    expect(tight.png).toHaveLength(2);
    expect(loose.headFits).toBe(true);
    for (const k of ["live", "png"] as const) {
      expect(loose[k]).toHaveLength(tight[k].length);
      loose[k].forEach((v, i) => expect(v, `${k} ${i}`).toBeCloseTo(tight[k][i]!, 1));
    }
  });
});
