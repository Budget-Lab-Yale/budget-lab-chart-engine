// The notes key (`key`) in one real Chromium page with Figtree loaded: the live key mounted, and the
// PNG export's SVG laid out inline below it (the layout Chromium rasterises), for a single table
// (#t, svg#t-png) and a two-pane one (#m, svg#m-png). jsdom does not resolve
// the cascade, so this is the live evidence for the samples' look that test/table-key.test.ts
// asserts of the classes and the export.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { CELL_FILLS } from "../src/table/cell-styles";
import { TBL } from "../src/engine/theme";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const spec: TableSpec = {
  title: "Returns", data: "inline", value: "value", stub: [{ label: "row" }], header: ["year"],
  cell_style_column: "style", footnote_column: "fn", footnotes: { a: "Revised." },
  format: { default: { type: "number", decimals: 0, thousands: true } },
  key: [
    { mark: "—", text: "The IRS did not print this cell." },
    { style: "italic", text: "The Budget Lab calculated this figure." },
    { style: "underline", text: "The figure comes from a note." },
    // Long enough to wrap in the 600 px card.
    { style: "fill-3", text: "The IRS printed this figure wrong in the year's book, and the Budget Lab took the corrected figure from the next year's book, which revised it." },
  ],
};
const L = (row: string, year: string, value: string, style = "", fn = ""): TidyRow =>
  ({ row, year, value, style, fn }) as unknown as TidyRow;
const rows: TidyRow[] = [
  L("All returns", "FY2022", "1000"), L("All returns", "FY2023", "—"),
  L("Taxable", "FY2022", "400", "italic", "a"), L("Taxable", "FY2023", "450", "fill-3"),
  L("Nontaxable", "FY2022", "600", "underline"), L("Nontaxable", "FY2023", "550"),
];

// Two panes: s shows the mark, italic and the fill; j the underline. The table's one key lists all four.
const mspec: TableSpec = { ...spec, pane: "pane", footnotes: { s: { a: "Revised." } } };
const mrows: TidyRow[] = rows.map((r) => ({ ...r, pane: (r as unknown as { row: string }).row === "Nontaxable" ? "j" : "s" }) as TidyRow);

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 760, height: 900 } });
  await page.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px"><div id="t" style="width:600px"></div><div id="m" style="width:600px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(async ({ spec, rows, mspec, mrows }) => {
    await document.fonts.load("500 11px Figtree");
    const w = window as unknown as { BudgetLabExport: {
      mountTable: (el: Element, opts: unknown) => void;
      buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
    } };
    w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows, width: 600 });
    w.BudgetLabExport.mountTable(document.getElementById("m")!, { spec: mspec, rows: mrows, width: 600 });
    for (const [id, s, r] of [["t-png", spec, rows], ["m-png", mspec, mrows]] as const) {
      const svg = w.BudgetLabExport.buildTableExportSvg(s, r);
      svg.id = id;
      document.body.appendChild(svg);
    }
    await document.fonts.ready;
  }, { spec, rows, mspec, mrows });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

describe.skipIf(!HAS_BROWSER)("live notes key in Chromium", () => {
  it("each sample is drawn in its style, in body ink, at the footnote list's size", async () => {
    const s = await page.$$eval("#t .tbl-table-key-sample", (els) => els.map((el) => {
      const cs = getComputedStyle(el);
      const u = el.querySelector(".tbl-table-cell-underline");
      const sw = el.querySelector(".tbl-table-key-swatch");
      return {
        color: cs.color, size: cs.fontSize, style: cs.fontStyle,
        underline: u ? getComputedStyle(u).textDecorationLine : null,
        swatch: sw ? { bg: getComputedStyle(sw).backgroundColor, w: sw.getBoundingClientRect().width, h: sw.getBoundingClientRect().height } : null,
      };
    }));
    expect(s.length).toBe(4);
    for (const x of s) {
      expect(x.color).toBe(rgb(TBL.color.text));
      expect(x.size).toBe("11px");
    }
    expect(s.map((x) => x.style)).toEqual(["normal", "italic", "normal", "normal"]);
    expect(s[2]!.underline).toBe("underline");
    expect(s[3]!.swatch).toEqual({ bg: rgb(CELL_FILLS["fill-3"].fill), w: 12, h: 12 });
  });

  it("every entry's text starts at one x, in the footnote list's ink, above the footnote", async () => {
    const r = await page.evaluate(() => {
      const texts = Array.from(document.querySelectorAll<HTMLElement>("#t .tbl-table-key-text"));
      const note = document.querySelector<HTMLElement>("#t .tbl-table-footnotes > div:last-child")!;
      // A grid item is one block box: its lines' boxes come from a range over its text.
      const range = document.createRange();
      range.selectNodeContents(texts[texts.length - 1]!);
      const rects = Array.from(range.getClientRects());
      return {
        xs: texts.map((t) => Math.round(t.getBoundingClientRect().left)),
        wrapXs: rects.map((r) => Math.round(r.left)),
        colors: texts.map((t) => getComputedStyle(t).color),
        sizes: texts.map((t) => getComputedStyle(t).fontSize),
        lastBottom: texts[texts.length - 1]!.getBoundingClientRect().bottom,
        noteTop: note.getBoundingClientRect().top,
      };
    });
    expect(new Set(r.xs).size).toBe(1);
    // The long entry wraps, each line starting at its text's edge.
    expect(r.wrapXs.length).toBeGreaterThan(1);
    expect(new Set(r.wrapXs)).toEqual(new Set([r.xs[0]]));
    expect(new Set(r.colors)).toEqual(new Set([rgb(TBL.color.muted)]));
    expect(new Set(r.sizes)).toEqual(new Set(["11px"]));
    expect(r.lastBottom).toBeLessThanOrEqual(r.noteTop);
  });

  /** Per key in `root` (live `.tbl-table-key` or PNG `g.tbl-table-key`): each sample's centre x,
   *  each text's left x, and each sample's and its text's vertical centre. */
  const geometry = (root: string) => page.evaluate((root) => {
    const key = document.querySelector(root.endsWith("-png") ? `${root} g.tbl-table-key` : `${root} .tbl-table-key`)!;
    const isSvg = key instanceof SVGElement;
    const anchorX = (e: SVGTextElement) => new DOMPoint(Number(e.getAttribute("x")), 0).matrixTransform(e.getScreenCTM()!).x;
    const samples = Array.from(key.querySelectorAll(isSvg
      ? ".tbl-table-key-mark, .tbl-table-key-style, rect.tbl-table-key-swatch" : ".tbl-table-key-sample"));
    // A live sample's box is its content's (a swatch sample: the swatch).
    const box = (e: Element) => (e.querySelector(".tbl-table-key-swatch") ?? e).getBoundingClientRect();
    const texts = Array.from(key.querySelectorAll(isSvg ? "text.tbl-table-key-text" : ".tbl-table-key-text"));
    return {
      count: document.querySelectorAll(`${root} .tbl-table-key`).length,
      // A PNG text's position is its anchor point (x), in page px: its box is the glyphs' ink, which
      // takes in an italic's overhang or a letter's side bearing, where a live box is the advance.
      centres: samples.map((e) => {
        if (e instanceof SVGTextElement) return anchorX(e);
        const r = box(e);
        return r.left + r.width / 2;
      }),
      textXs: texts.map((e) => (e instanceof SVGTextElement ? anchorX(e) : e.getBoundingClientRect().left)),
      sampleMids: samples.map((e) => { const r = box(e); return r.top + r.height / 2; }),
      textTops: texts.map((e) => e.getBoundingClientRect().top),
      textBottoms: texts.map((e) => e.getBoundingClientRect().bottom),
    };
  }, root);

  for (const root of ["#t", "#m", "#t-png", "#m-png"]) {
    it(`${root}: one key; every sample on one centre line, every text at one left edge`, async () => {
      const g = await geometry(root);
      expect(g.count).toBe(1);
      expect(g.centres.length).toBe(4);
      for (const c of g.centres) expect(Math.abs(c - g.centres[0]!)).toBeLessThanOrEqual(0.5);
      for (const x of g.textXs) expect(Math.abs(x - g.textXs[0]!)).toBeLessThanOrEqual(0.5);
      // A visible gap between the key column and the texts: KEY_GAP past the column's half-width.
      expect(g.textXs[0]! - g.centres[0]!).toBeGreaterThanOrEqual(12 + 10 - 0.5);
    });
  }

  it("live, the two-pane key lists every entry in key order, under the last pane", async () => {
    const r = await page.evaluate(() => {
      const key = document.querySelector("#m .tbl-table-key")!;
      const panes = document.querySelectorAll("#m .tbl-pane");
      return {
        texts: Array.from(key.querySelectorAll(".tbl-table-key-text")).map((e) => e.textContent),
        below: key.getBoundingClientRect().top >= panes[panes.length - 1]!.getBoundingClientRect().bottom,
      };
    });
    expect(r.texts).toEqual(spec.key!.map((e) => e.text));
    expect(r.below).toBe(true);
  });

  it("the PNG sets the text the same distance right of the samples' centre line as live", async () => {
    for (const id of ["t", "m"]) {
      const live = await geometry(`#${id}`);
      const png = await geometry(`#${id}-png`);
      expect(Math.abs((live.textXs[0]! - live.centres[0]!) - (png.textXs[0]! - png.centres[0]!))).toBeLessThan(1);
    }
  });

  it("rows are evenly spaced, live and in the PNG, the same pitch", async () => {
    const pitch = async (root: string) => {
      const g = await geometry(root);
      // The first three entries are one line each; the fourth wraps.
      return [g.textTops[1]! - g.textTops[0]!, g.textTops[2]! - g.textTops[1]!];
    };
    const live = await pitch("#t");
    const png = await pitch("#t-png");
    expect(Math.abs(live[0]! - live[1]!)).toBeLessThan(0.5);
    expect(Math.abs(png[0]! - png[1]!)).toBeLessThan(0.5);
    expect(Math.abs(live[0]! - png[0]!)).toBeLessThan(0.5);
  });

  it("each sample sits on its entry's lines as live, a wrapped entry's on their middle", async () => {
    for (const id of ["t", "m"]) {
      const live = await geometry(`#${id}`);
      const png = await geometry(`#${id}-png`);
      // Live, one text box per entry; in the PNG one <text> per line, the fourth entry's wrapping.
      expect(live.textTops.length).toBe(4);
      expect(png.textTops.length).toBeGreaterThan(4);
      const liveMid = (i: number) => (live.textTops[i]! + live.textBottoms[i]!) / 2;
      const pngMid = (i: number) => (i < 3
        ? (png.textTops[i]! + png.textBottoms[i]!) / 2
        : (png.textTops[3]! + png.textBottoms[png.textBottoms.length - 1]!) / 2);
      for (let i = 0; i < 4; i++) {
        expect(Math.abs((live.sampleMids[i]! - liveMid(i)) - (png.sampleMids[i]! - pngMid(i)))).toBeLessThan(1);
      }
    }
  });
});
