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

/** A wrapping cell's lines, live and in the PNG, for each text (one table each). */
async function cellLines(texts: string[]): Promise<Array<{ live: string[]; png: string[] }>> {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  try {
    await page.setContent(`<!doctype html><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style><div id="t" style="width:700px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script>`, { waitUntil: "load" });
    return await page.evaluate(async (texts) => {
      for (const w of [400, 500, 700, 800]) await document.fonts.load(`${w} 13px Figtree`);
      const lib = (window as any).BudgetLabExport;
      const host = document.querySelector("#t")!;
      return texts.map((cell) => {
        const spec = { title: "T", data: "d", stub: ["r"], header: ["c"], value: "v", column_width: { a: 125, b: 520 }, column_wrap: { a: true }, column_align: { a: "right" } };
        const rows = [{ r: "Row", c: "a", v: cell }, { r: "Row", c: "b", v: "1" }];
        host.replaceChildren();
        lib.mountTable(host, { spec, rows });
        const td = host.querySelector("tbody td")!;
        const node = document.createTreeWalker(td, NodeFilter.SHOW_TEXT).nextNode() as Text;
        const text = node.data;
        const lines: Array<{ y: number; s: string }> = [];
        const range = document.createRange();
        for (let i = 0; i < text.length; i++) {
          range.setStart(node, i); range.setEnd(node, i + 1);
          const y = Array.from(range.getClientRects()).at(-1)?.top ?? -1;
          if (y < 0) continue;
          if (lines.length && Math.abs(lines.at(-1)!.y - y) < 4) lines.at(-1)!.s += text[i]; else lines.push({ y, s: text[i]! });
        }
        const svg = lib.buildTableExportSvg(spec, rows) as SVGSVGElement;
        // Plain lines are the tspans of one <text>; a line with math is a <text> of its own.
        const els = Array.from(svg.querySelectorAll("text")).filter((t) => t.textContent!.startsWith("Mmmm"));
        const spans = els.length > 1 ? els.map((t) => t.textContent!) : Array.from(els[0]!.querySelectorAll("tspan"), (t) => t.textContent!);
        // An ordinary space at a line's end or start is not drawn; the range gives it to either line.
        return { live: lines.map((l) => l.s.replace(/^ | $/g, "")), png: spans.length ? spans : [els[0]!.textContent!] };
      });
    }, texts);
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("table white space, live and in the PNG", () => {
  it("an italic cell too: every space ends its line, U+3000 hangs", async () => {
    const spaces = [" ", "\u2003", "\u2009", "\u3000"];
    const got = await cellLines(spaces.map((c) => `\\(\\textit{${["Mmmm", "Mmmm", "Mmmm", "Mmmm"].join(c)}}\\)`));
    got.forEach(({ live, png }) => {
      expect(png.length).toBeGreaterThan(1);
      expect(png).toEqual(live.map((l) => l.replace(/\u3000$/, "")));
    });
  });

  it("a cell breaks at the same places live and in the PNG, and keeps each space", async () => {
    const breaking = [..." \u1680\u2000\u2002\u2003\u2004\u2005\u2006\u2008\u2009\u200a\u205f\u2028\u3000"];
    const noBreak = ["\u00a0", "\u2007", "\u202f", "\u2060", "\ufeff"];
    const words = (c: string): string => ["Mmmm", "Mmmm", "Mmmm", "Mmmm"].join(c);
    const mixed = [" \u2009", "\u2009 ", "\u2009\u2009", " \u00a0", "\u00a0 ", "\u2009\u00a0", "\u2009\u2060", " \u202f"];
    const cases = [...breaking, ...noBreak, ...mixed];
    const got = await cellLines(cases.map(words));
    const name = (s: string): string => [...s].map((c) => c.charCodeAt(0).toString(16)).join("+");
    got.forEach(({ live, png }, i) => {
      const c = cases[i]!;
      // U+3000 hangs past a wrapped line's end live; the PNG leaves it out.
      expect(png, name(c)).toEqual(c === "\u3000" ? live.map((l) => l.replace(/\u3000$/, "")) : live);
      if (breaking.includes(c)) expect(png.length, name(c)).toBeGreaterThan(1);
      if (noBreak.includes(c)) expect(png, name(c)).toEqual([words(c)]);
    });
  });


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
