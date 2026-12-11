// The notes key (`key`) in one real Chromium page with Figtree loaded: the live key mounted, and the
// PNG export's SVG laid out inline below it (the layout Chromium rasterises). jsdom does not resolve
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

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 760, height: 900 } });
  await page.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px"><div id="t" style="width:600px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(async ({ spec, rows }) => {
    await document.fonts.load("500 11px Figtree");
    const w = window as unknown as { BudgetLabExport: {
      mountTable: (el: Element, opts: unknown) => void;
      buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
    } };
    w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows, width: 600 });
    document.body.appendChild(w.BudgetLabExport.buildTableExportSvg(spec, rows));
    await document.fonts.ready;
  }, { spec, rows });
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

  it("the PNG sets the text the same distance right of the key column as live", async () => {
    const r = await page.evaluate(() => {
      const card = document.querySelector("#t .tbl-table-key")!.getBoundingClientRect();
      const liveX = document.querySelector("#t .tbl-table-key-text")!.getBoundingClientRect().left - card.left;
      const g = document.querySelector("body > svg g.tbl-table-key")!;
      const first = g.firstElementChild!.getBoundingClientRect().left;
      const pngX = g.querySelector("text.tbl-table-key-text")!.getBoundingClientRect().left - first;
      return { liveX, pngX };
    });
    expect(Math.abs(r.liveX - r.pngX)).toBeLessThan(1);
  });
});
