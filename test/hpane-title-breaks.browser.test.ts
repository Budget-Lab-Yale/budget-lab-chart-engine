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
  // Two halves that each fit the title's room and together do not: the title is on two lines only if the
  // browser breaks between them.
  const A = "Householdswithchildrenunder";
  const B = "eighteenandeveryoneelse";
  const FILL = "Households with children under the age of eighteen";
  it.each([
    ["at a space", `${A} ${B}`, 2],
    ["not at a no-break space", `${A}\u00a0${B}`, 1],
    ["not at a narrow no-break space", `${A}\u202f${B}`, 1],
    ["after a hyphen", `${A}-${B}`, 2],
    ["after an en dash", `${A}\u2013${B}`, 2],
    ["after an em dash", `${A}\u2014${B}`, 2],
    ["after a question mark", `${A}?${B}`, 2],
    ["after an ellipsis", `${A}\u2026${B}`, 2],
    ["at a zero-width space", `${A}\u200b${B}`, 2],
    ["after two hyphens", `${A}--${B}`, 2],
    ["not at a slash", `${A}/${B}`, 1],
    ["not before a closing bracket", `${A}${B}-)`, 1],
    ["not after a minus sign", `(-${"1234567890".repeat(5)})`, 1],
    ["after a hyphen between a word and a number", `Rate-${"1234567890".repeat(4)}`, 2],
    ["after a hyphen that opens a word", `-${A}${B}`, 2],
    ["not after a hyphen between an accented letter and a number", `Caf\u00e9-${"1234567890".repeat(4)}`, 1],
    ["after a hyphen before a straight double quote", `${A}-"${B}"`, 2],
    ["after a hyphen before a straight single quote", `${A}-'${B}'`, 2],
    ["not after a hyphen before a curly quote", `${A}-\u201d${B}`, 1],
    ["after a slash before an accented letter", `${A}/\u00e9${B}`, 2],
    ["not after a slash before a Hebrew letter", `${A}/\u05d0${B}`, 1],
    ["not at an exclamation mark", `${A}!${B}`, 1],
    ["after an exclamation mark before an accented letter", `${A}!\u00e9${B}`, 2],
    ["after an exclamation mark before a bracket", `${A}!(${B})`, 2],
    ["after a percent sign before a bracket", `${A}%(${B})`, 2],
    ["not before a word joiner", `${A}-\u2060${B}`, 1],
    ["between a percent and a euro sign", `${A}%\u20ac${B}`, 2],
    ["after a euro sign before an opening mark", `${A}\u20ac\u201e${B}`, 2],
    ["after a slash before a symbol", `${A}/\u00a7${B}`, 2],
    ["after a hyphen with U+200C after it", `${A}-\u200c${B}`, 2],
    ["never inside a word", `${A}${B}`, 1],
  ])("%s", async (_name, title, n) => {
    const { live, png } = await draw(titled(title));
    expect(live.lines).toHaveLength(n);
    expect(png.lines).toEqual(read(live.lines));
  });

  it("except between Chinese characters, which only the live card breaks", async () => {
    const { live, png } = await draw(titled(`${A}\u4e2d\u4e2d${B}`));
    expect(live.lines).toHaveLength(2);
    expect(png.lines).toHaveLength(1);
  });

  it("at a soft hyphen, with a hyphen drawn that must fit", async () => {
    let earlier = 0;
    for (let k = 0; k < 40; k++) {
      const { live, png } = await draw(titled(`House\u00adholds${A}${"i".repeat(k + 20)}\u00ad${B}`));
      expect(png.lines.length).toBeGreaterThan(1);
      expect(png.lines).toEqual(read(live.lines).map((l) => l.replace(/\u00ad$/, "\u00ad-")));
      if (live.lines[0] === "House\u00ad") earlier++;
    }
    expect(earlier).toBeGreaterThan(0);
    expect(earlier).toBeLessThan(40);
  });

  it("before an em dash its line has no room for", async () => {
    let before = 0;
    for (let k = 0; k < 40; k++) {
      const { live, png } = await draw(titled(`${A}${"i".repeat(k + 26)}\u2014${B}`));
      expect(png.lines).toEqual(read(live.lines));
      if (live.lines[1]!.startsWith("\u2014")) before++;
    }
    expect(before).toBeGreaterThan(0);
  });

  it("between two hyphens when only the first fits", async () => {
    let second = 0;
    for (let k = 0; k < 40; k++) {
      const { live, png } = await draw(titled(`${A}${"i".repeat(k + 26)}--${B}`));
      expect(png.lines).toEqual(read(live.lines));
      if (live.lines[1]!.startsWith("-")) second++;
    }
    expect(second).toBeGreaterThan(0);
  });

  it.each([
    ["words", `${FILL} and everyone else who lives with them all year`],
    ["mixed breaks", `${FILL}\u00a0years \u2014 pre-substitution, 2025\u20132035 (or later?) and\u00a0after`],
  ])("%s", async (_name, title) => {
    const { live, png } = await draw(titled(title));
    expect(read(png.lines)).toEqual(read(live.lines));
  });
});

describe.skipIf(!HAS_BROWSER)("every wrapped text of the PNG breaks where the live card can break it", () => {
  const PAIR = "Quxal\u00a0alpha";
  const TEXT = Array(10).fill(PAIR).join("-");
  const LINE = { chartType: "line", title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x", series: "s", value: "v" } };
  it.each<[string, string, Record<string, unknown>]>([
    ["title", ".figure-title", { title: TEXT }],
    ["subtitle", ".figure-subtitle", { subtitle: TEXT }],
    ["note", ".figure-note", { note: TEXT }],
    ["source", ".figure-source", { source: TEXT }],
    ["linked source", ".figure-source", { source: `[${TEXT}](https://x.org)` }],
    ["x-axis title", ".figure-x-axis-title", { x_axis_title: TEXT }],
    ["y-axis title", ".figure-y-axis-title", { y_axis_title: TEXT }],
    ["legend label", ".tbl-legend-item", { series_labels: { A: TEXT } }],
    ["legend label in the right column", ".tbl-legend-item", { series_labels: { A: TEXT }, legendPosition: "right" }],
    ["vertical pane title", ".figure-pane-title", { columns: { x: "x", facet: "s", value: "v" }, small_multiples: { columns: 2, pane_titles: { A: TEXT } } }],
  ])("%s", async (_name, sel, extra) => {
    const got = await page.evaluate(([spec, sel, width]) => {
      const E = (window as any).BudgetLabExport;
      const rows = ["A", "B"].flatMap((s) => [1, 2, 3].map((x) => ({ x: String(x), s, v: String(x) })));
      const host = document.getElementById("chart")!;
      host.style.width = "560px";
      host.replaceChildren();
      const un = E.mountChart(host, { spec: structuredClone(spec), rows });
      // The live lines, from each character's top.
      const live: string[] = [];
      const walk = document.createTreeWalker(host.querySelector(sel)!, NodeFilter.SHOW_TEXT);
      const r = document.createRange();
      let top: number | null = null;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const s = n.textContent!;
        if (!s.includes("Quxal")) continue;
        for (let i = 0; i < s.length; i++) {
          r.setStart(n, i); r.setEnd(n, i + 1);
          const y = r.getBoundingClientRect().top;
          if (top === null || y > top + 3) { live.push(""); top = y; }
          live[live.length - 1] += s[i]!;
        }
      }
      un();
      host.style.width = `${width}px`;
      const svg = E.buildExportSvg(spec, rows, { frame: { width: 640, height: 700 } }) as SVGElement;
      const png = [...svg.querySelectorAll("text")].map((t) => t.textContent!).filter((t) => /Quxal|alpha/.test(t));
      return { live, png };
    }, [{ ...LINE, ...extra }, sel, WIDTH] as const);
    for (const lines of [got.live, got.png]) {
      expect(lines.length).toBeGreaterThan(1);
      // Whole pairs on every line: broken after a hyphen, never at the no-break space.
      expect(lines.join("").replace(/^Source: /, "")).toBe(TEXT);
      for (const l of lines) expect(l.replace(/^Source: /, "")).toMatch(/^(Quxal\u00a0alpha-?)+$/);
    }
  });
});

describe.skipIf(!HAS_BROWSER)("a soft hyphen in a legend label or x-axis title too long for its room", () => {
  it.each<[string, number, Record<string, unknown>, (s: string) => Record<string, unknown>]>([
    ["legend label in the right column", 8, { legendPosition: "right" }, (s) => ({ series_labels: { A: s } })],
    ["legend label on top", 80, {}, (s) => ({ series_labels: { A: s } })],
    ["x-axis title", 90, {}, (s) => ({ x_axis_title: s })],
  ])("%s: no hyphen stands alone, and the room is that of the lines drawn", async (_name, from, extra, put) => {
    const base = { chartType: "line", title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x", series: "s", value: "v" }, ...extra };
    // Steps of a narrow letter, across the width of the room.
    const word = (k: number): string => `Q${"a".repeat(from + Math.floor(k / 3))}${"i".repeat(k % 3)}`;
    const cases = Array.from({ length: 120 }, (_, k) => {
      const at = (hyphen: string) => ({ ...base, ...put(`${word(k)}${hyphen}aaaaa`) });
      return [at("\u00ad"), at("\u200b")];
    });
    const got = await page.evaluate((cases) => {
      const rows = ["A", "B"].flatMap((s) => [1, 2, 3].map((x) => ({ x: String(x), s, v: String(x) })));
      return cases.map((pair) => pair.map((spec) => {
        const svg = (window as any).BudgetLabExport.buildExportSvg(spec, rows, { frame: { width: 760, height: 700 } }) as SVGSVGElement;
        const own = [...svg.children].filter((q) => q.tagName === "text");
        const lines = own.map((t) => t.textContent!).filter((t) => /^[Qai\u00ad\u200b-]+$/.test(t));
        const plot = [...svg.children].find((q) => q.tagName === "svg")!;
        return { lines, plot: ["y", "height"].map((a) => plot.getAttribute(a)), b: own.find((t) => t.textContent === "B")?.getAttribute("y") };
      }));
    }, cases);
    let hyphens = 0;
    let dropped = 0;
    got.forEach(([soft, zero], k) => {
      expect(soft!.lines.join("").replace(/[\u00ad-]/g, "")).toBe(`${word(k)}aaaaa`);
      for (const l of soft!.lines) expect(l).toMatch(/[ai]/);
      // The same text with a zero-width space, which breaks there and draws nothing: as many lines, in as much
      // room, unless the hyphen had to wrap with letters before it.
      if (soft!.lines.length === zero!.lines.length) {
        expect(soft!.plot).toEqual(zero!.plot);
        expect(soft!.b).toBe(zero!.b);
      }
      if (soft!.lines.some((l) => l.endsWith("-"))) hyphens++;
      else if (soft!.lines.some((l) => l.endsWith("\u00ad"))) dropped++;
    });
    expect(hyphens).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  });
});

describe.skipIf(!HAS_BROWSER)("a line separator in a title", () => {
  it("does not end a line that fits, and may end one that does not, live and in the PNG", async () => {
    const long = "Householdswithchildrenunder";
    for (const c of ["\u2028", "\u2029"]) {
      const fits = await draw(titled(`Two${c}words`));
      expect(fits.live.lines).toHaveLength(1);
      expect(fits.png.lines).toHaveLength(1);
      const wraps = await draw(titled(`${long}${c}eighteenandeveryoneelse`));
      expect(wraps.live.lines).toEqual([`${long}${c}`, "eighteenandeveryoneelse"]);
      expect(wraps.png.lines).toEqual(wraps.live.lines);
    }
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
  it("shows a hyphen where a line ends at a soft hyphen, live and in the PNG", async () => {
    const label = `Q${"a".repeat(70)}\u00ad${"b".repeat(70)}`;
    const got = await draw({ columns: { x: "c", facet: "p", value: "v", section: "g" }, section_labels: { G1: label } });
    for (const side of [got.live, got.png]) {
      const all = side.texts.map((t) => t.text).join("\n");
      expect(all).toContain(`Q${"a".repeat(70)}\u00ad-`);
      expect(all).not.toContain(`\u00ad${"b".repeat(70)}`);
      expect(all).toContain("b".repeat(70));
    }
  });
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
