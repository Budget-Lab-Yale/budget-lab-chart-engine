// Horizontal panes' titles and long section headers in real Chromium with the embedded Figtree: the PNG
// breaks a pane title where the live card does, blank titles take no band in either, and a section
// header stays inside the figure.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const WIDTH = 730;
const CATS = ["Alpha", "Beta", "Gamma"];
const rows = ["P", "Q"].flatMap((p, i) => CATS.map((c, j) => ({ c, p, g: j ? "G2" : "G1", v: String(1 + i + j) })));
const figure = (extra: Record<string, unknown>) => ({
  chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", data: "d.csv",
  columns: { x: "c", facet: "p", value: "v" }, ...extra,
});

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
      `<div id="chart" style="width:${WIDTH}px"></div><div id="png"></div><script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(() => Promise.all(["500 13px", "600 13px", "700 13px"].map((f) => document.fonts.load(`${f} Figtree`))));
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

interface Drawn { lines: string[]; plotTop: number; right: number; texts: Array<{ text: string; right: number; bottom: number }> }
/** The first pane as the live card and the PNG draw it at the same width: its title's lines, its plot's
 *  distance below the title block's top (live) or the last chrome above it, and its svg texts. */
const draw = (extra: Record<string, unknown>): Promise<{ live: Drawn; png: Drawn }> =>
  page.evaluate(([spec, rows, width]) => {
    const E = (window as any).BudgetLabExport;
    const texts = (svg: Element, left: number) =>
      [...svg.querySelectorAll("text")].map((t) => { const r = t.getBoundingClientRect(); return { text: t.textContent!, right: r.right - left, bottom: r.bottom - svg.getBoundingClientRect().top }; });
    const host = document.getElementById("chart")!;
    host.replaceChildren();
    const teardown = E.mountChart(host, { spec, rows });
    const grid = host.querySelector(".figure-grid")!;
    const g = grid.getBoundingClientRect();
    const title = grid.querySelector(".figure-pane-title")!;
    const node = title.firstChild;
    const lines: string[] = [];
    let y: number | null = null;
    const range = document.createRange();
    const s = node?.textContent ?? "";
    for (let i = 0; i < s.length; i++) {
      range.setStart(node!, i);
      range.setEnd(node!, i + 1);
      const r = [...range.getClientRects()].pop();
      if (y === null || (r && r.top > y + 3)) { lines.push(s[i]!); y = r ? r.top : y; } else lines[lines.length - 1] += s[i]!;
    }
    const liveSvg = grid.querySelector("svg")!;
    const live = { lines, plotTop: liveSvg.getBoundingClientRect().top - g.top, right: g.width, texts: texts(liveSvg, g.left) };
    const x = document.getElementById("png")!;
    const root = E.buildExportSvg(spec, rows, { frame: { width: width + 80, height: 400 } }) as SVGSVGElement;
    x.replaceChildren(root);
    const panes = [...root.children].filter((q) => q.tagName === "svg" && (q as SVGSVGElement).dataset.marginLeft) as SVGSVGElement[];
    const pane = panes[0]!;
    const at = Number(pane.getAttribute("x")) + Number(pane.dataset.marginLeft);
    const titles = [...root.children].filter((q) => q.tagName === "text" && Math.abs(Number(q.getAttribute("x")) - at) < 0.01 && q.getAttribute("font-size") === "13");
    const left = root.getBoundingClientRect().left + Number(pane.getAttribute("x"));
    const png = { lines: titles.map((t) => t.textContent!), plotTop: Number(pane.getAttribute("y")), right: width, texts: texts(pane, left) };
    teardown();
    return { live, png };
  }, [figure(extra), rows, WIDTH] as const);

const titled = (P: string, Q = "After") => ({ small_multiples: { pane_titles: { P, Q } } });
/** A line as it reads: collapsed white space at its ends is not drawn. */
const read = (lines: string[]): string[] => lines.map((l) => l.replace(/^[ \t\n]+|[ \t\n]+$/g, ""));

describe.skipIf(!HAS_BROWSER)("a horizontal pane's title breaks in the PNG where the live card breaks it", () => {
  const FILL = "Households with children under the age of eighteen";
  it.each([
    ["at spaces", `${FILL} and everyone else who lives with them all year`],
    ["not at a no-break space", `${FILL}\u00a0years\u00a0and\u00a0over`],
    ["not at a narrow no-break space", `${FILL}\u202fyears\u202fand\u202fover`],
    ["after an em dash", `${FILL} years\u2014including fosterers`],
    ["before an em dash with no room for it", `${FILL} yearssss\u2014including fosterers`],
    ["after an en dash", `${FILL} for 2025\u20132035 and on`],
    ["after a hyphen", `${FILL} pre-substitution`],
    ["after a hyphen between a word and a number", `Rate-${"1234567890".repeat(4)}`],
    ["not after a minus sign", `${FILL} or more -5.25`],
    ["after a hyphen that opens a word", `-Substitutionaftershiftingpurchasestowarduntariffedgoods`],
    ["after two hyphens", `${FILL} years--including fosterers`],
    ["after a question mark", `${FILL} years?Including fosterers`],
    ["after an ellipsis", `${FILL} years\u2026including fosterers`],
    ["at a zero-width space", `${FILL} years\u200bincluding fosterers`],
    ["not at a slash", `${FILL} years/grandparents`],
    ["not before a closing bracket", `${FILL} (or pre-) and others`],
    ["never inside a word", "Supercalifragilisticexpialidociousandthenlongerstillandlonger"],
  ])("%s", async (_name, title) => {
    const { live, png } = await draw(titled(title));
    expect(read(png.lines)).toEqual(read(live.lines));
  });
});

describe.skipIf(!HAS_BROWSER)("horizontal panes whose titles are all blank", () => {
  it("take no title band, live or in the PNG", async () => {
    const real = await draw(titled("Before"));
    for (const [P, Q] of [["", ""], [" ", "\t\n"]]) {
      const blank = await draw(titled(P!, Q));
      // Live keeps the title's 2px margin.
      expect(blank.live.plotTop).toBeLessThanOrEqual(2);
      expect(real.png.plotTop - blank.png.plotTop).toBe(21);
    }
    const one = await draw(titled("", "After"));
    expect(one.png.plotTop).toBe(real.png.plotTop);
  });
});

describe.skipIf(!HAS_BROWSER)("a section header wider than horizontal panes", () => {
  const LONG = "Goods whose prices move with the tariff on the country that sells them, whether they are bought for the household or by a firm that passes the cost on to its customers in the same year";
  it("wraps inside the figure and clear of the row under it, live and in the PNG", async () => {
    const got = await draw({ columns: { x: "c", facet: "p", value: "v", section: "g" }, section_labels: { G1: LONG, G2: LONG } });
    for (const side of [got.live, got.png]) {
      const headers = side.texts.filter((t) => t.text.startsWith("Goods whose")).sort((a, b) => a.bottom - b.bottom);
      expect(headers).toHaveLength(2);
      for (const h of headers) expect(h.right).toBeLessThanOrEqual(side.right + 0.5);
      const bottomOf = (c: string): number => side.texts.find((t) => t.text === c)!.bottom;
      expect(headers[0]!.bottom).toBeLessThan(bottomOf("Alpha") - 12);
      expect(headers[1]!.bottom).toBeLessThan(bottomOf("Beta") - 12);
      expect(headers[1]!.bottom - 40).toBeGreaterThan(bottomOf("Alpha") - 5);
    }
  });
});
