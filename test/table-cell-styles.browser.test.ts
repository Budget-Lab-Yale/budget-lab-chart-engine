// `cell_style_column` as Chromium resolves the cascade on the live table: italic keeps the column's
// alignment, a fill holds over emphasis and the row and column hover tints, and the underline sits
// where the PNG draws it (CELL_UNDERLINE). jsdom does not resolve the cascade, so this is the live
// evidence for what test/table-cell-styles.test.ts asserts of the classes and the export.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { PNG } from "pngjs";
import { BUNDLE_PATH, EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { CELL_FILLS, CELL_SIGN_ON_FILL, CELL_UNDERLINE } from "../src/table/cell-styles";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SPEC: TableSpec = {
  title: "T", data: "inline", value: "value", stub: [{ label: "row" }], header: ["year"],
  cell_style_column: "style", cell_hover_column: "hover", emphasis_column: "em",
  format: { default: { type: "number", decimals: 0, thousands: true } },
};
const L = (row: string, year: string, value: string, style = "", em = "", hover = ""): TidyRow =>
  ({ row, year, value, style, em, hover }) as unknown as TidyRow;
const ROWS: TidyRow[] = [
  L("Total", "FY2022", "1000"), L("Total", "FY2023", "1100"),
  L("Part A", "FY2022", "400", "italic"), L("Part A", "FY2023", "450", "underline"),
  L("Part B", "FY2022", "n.a.", "italic"), L("Part B", "FY2023", "500", "fill-2", "yes", "FY2009 book: 2,677,235"),
];

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff"><div id="t" style="width:600px"></div>` +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows }) => {
    const w = window as unknown as { BudgetLabChart: { mountTable: (el: Element, opts: unknown) => void } };
    w.BudgetLabChart.mountTable(document.getElementById("t")!, { spec, rows, width: 600 });
  }, { spec: SPEC, rows: ROWS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

const cell = (row: string, col: string) => `#t tbody tr[data-row="${row}"] td[data-col="${col}"]`;
const style = (sel: string) => page.$eval(sel, (el) => {
  const cs = getComputedStyle(el);
  return { fontStyle: cs.fontStyle, textAlign: cs.textAlign, background: cs.backgroundColor, tabular: cs.fontVariantNumeric };
});

describe.skipIf(!HAS_BROWSER)("live cell styles in Chromium", () => {
  it("italic sets the figure italic at its column's alignment, with tabular figures", async () => {
    const [styled, plain] = [await style(cell("Part A", "FY2022")), await style(cell("Total", "FY2022"))];
    expect(styled.fontStyle).toBe("italic");
    expect(plain.fontStyle).toBe("normal");
    expect(styled.textAlign).toBe(plain.textAlign);
    expect(styled.tabular).toBe("tabular-nums");
  });

  it("an italic mark keeps the figure alignment", async () => {
    const [mark, plain] = [await style(cell("Part B", "FY2022")), await style(cell("Total", "FY2022"))];
    expect([mark.fontStyle, mark.textAlign]).toEqual(["italic", plain.textAlign]);
  });

  it("a fill holds over emphasis, the row hover and the column hover", async () => {
    const sel = cell("Part B", "FY2023");
    expect((await style(sel)).background).toBe(rgb(CELL_FILLS["fill-2"].fill));
    expect(await page.$eval(sel, (el) => el.classList.contains("is-emphasis"))).toBe(true);
    await page.hover(sel);
    expect(await page.$eval(sel, (el) => el.classList.contains("is-col-hover"))).toBe(true);
    expect((await style(sel)).background).toBe(rgb(CELL_FILLS["fill-2"].fill));
    expect((await style(cell("Part B", "FY2022"))).background).not.toBe("rgba(0, 0, 0, 0)"); // the row hover tint is on
    await page.mouse.move(0, 0);
  });

  it("a cell with hover text takes keyboard focus", async () => {
    await page.focus(cell("Part B", "FY2023"));
    expect(await page.evaluate(() => document.activeElement?.getAttribute("title"))).toBe("FY2009 book: 2,677,235");
  });

  it("draws the underline CELL_UNDERLINE.offset px below the baseline, as the PNG does", async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // a focus ring nearby is ink too
    const png = PNG.sync.read(await (await page.$(cell("Part A", "FY2023")))!.screenshot());
    // Rows holding ink, top to bottom. The digits end on the baseline; the underline is the next run.
    const inked: number[] = [];
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const i = (y * png.width + x) * 4;
        if (png.data[i]! < 160 && png.data[i + 1]! < 160 && png.data[i + 2]! < 160) { inked.push(y); break; }
      }
    }
    const runs: Array<[number, number]> = [];
    for (const y of inked) {
      const last = runs[runs.length - 1];
      if (last && y === last[1] + 1) last[1] = y; else runs.push([y, y]);
    }
    expect(runs.length).toBe(2); // the figure, then its underline
    const digitsBottom = runs[0]![1]; // the last pixel row above the baseline
    const lineTop = runs[1]![0];
    expect(Math.abs(lineTop - (digitsBottom + 1) - CELL_UNDERLINE.offset)).toBeLessThanOrEqual(1);
    expect(runs[1]![1] - runs[1]![0] + 1).toBe(CELL_UNDERLINE.thickness);
  });
});

// The PNG's underline against the figure it underlines, and sign colour on a fill, in one page with
// Figtree loaded: the live table mounted and the export SVG laid out inline below it.
const NOTED: TableSpec = {
  ...SPEC, stub_depth: "depth", sign_color: true, footnote_column: "note", footnotes: { a: "From a note.", "12": "Twelve." },
};
const NOTED_ROWS = [
  { row: "Total", depth: "0", year: "FY2022", value: "1000", style: "fill-1", note: "" },
  { row: "Total", depth: "0", year: "FY2023", value: "-20", style: "fill-3", note: "" },
  { row: "Part A", depth: "1", year: "FY2022", value: "450", style: "underline", note: "a" },
  { row: "Part A", depth: "1", year: "FY2023", value: "4,038,061", style: "underline", note: "12" },
].map((r) => ({ em: "", hover: "", ...r }) as unknown as TidyRow);

async function openWithExport(spec: TableSpec): Promise<Page> {
  const p = await browser.newPage({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 1 });
  await p.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await p.evaluate(async ({ spec, rows }) => {
    await document.fonts.load("500 13px Figtree");
    const w = window as unknown as { BudgetLabExport: {
      mountTable: (el: Element, opts: unknown) => void;
      buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
    } };
    w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows, width: 700 });
    document.body.appendChild(w.BudgetLabExport.buildTableExportSvg(spec, rows));
    await document.fonts.ready;
  }, { spec, rows: NOTED_ROWS });
  return p;
}

/** Each PNG underline beside the span its figure (the text before the marker) occupies. */
async function underlineVsFigure(spec: TableSpec) {
  const p = await openWithExport(spec);
  try {
    return await p.evaluate(() => Array.from(document.querySelectorAll("svg g.tbl-table-cell")).flatMap((g) => {
      const line = g.querySelector("line.tbl-table-cell-underline");
      if (!line) return [];
      const text = g.querySelector("text") as SVGTextContentElement;
      const marker = text.querySelector("tspan.tbl-table-fn-marker")!;
      const n = text.getNumberOfChars() - marker.textContent!.length; // the figure's characters
      return [{
        figure: [text.getStartPositionOfChar(0).x, text.getEndPositionOfChar(n - 1).x],
        line: [Number(line.getAttribute("x1")), Number(line.getAttribute("x2"))],
      }];
    }));
  } finally {
    await p.close();
  }
}

describe.skipIf(!HAS_BROWSER)("PNG underline and sign colour on a fill, in Chromium", () => {
  for (const align of [undefined, "right"] as const) {
    it(`the PNG underline spans the figure, not its marker (${align ?? "centred"})`, async () => {
      const got = await underlineVsFigure(align ? { ...NOTED, column_align: align } : NOTED);
      expect(got.length).toBe(2);
      for (const { figure, line } of got) {
        expect(Math.abs(line[0]! - figure[0]!)).toBeLessThanOrEqual(1);
        expect(Math.abs(line[1]! - figure[1]!)).toBeLessThanOrEqual(1);
      }
    });
  }

  it("a signed figure on a fill takes the fill's sign colour live, over a row-tree parent's", async () => {
    const p = await openWithExport(NOTED);
    try {
      const colour = (col: string) => p.$eval(`#t tbody tr[data-row="Total"] td[data-col="${col}"]`, (el) => getComputedStyle(el).color);
      expect(await colour("FY2022")).toBe(rgb(CELL_SIGN_ON_FILL["fill-1"].pos));
      expect(await colour("FY2023")).toBe(rgb(CELL_SIGN_ON_FILL["fill-3"].neg));
    } finally {
      await p.close();
    }
  });
});
