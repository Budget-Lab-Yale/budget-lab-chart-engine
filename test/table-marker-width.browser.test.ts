// D7 live and in the PNG, in Chromium with Figtree loaded: a number cell's value and its footnote
// marker sit on one line inside the column the layout sized for them. The widths themselves are
// asserted in jsdom by test/table-marker-width.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import type { TableSpec } from "../src/spec/table-types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SPEC: TableSpec = {
  title: "T", data: "inline", stub: [{ label: "row" }], header: ["year"], value: "value",
  footnote_column: "note", format: { default: { decimals: 0, thousands: true } },
};
const ROWS = [
  { row: "A", year: "FY1976", value: "19892", note: "15,18,22-23" },
  { row: "B", year: "FY1976", value: "5", note: "" },
  { row: "C", year: "FY1976", value: "7", note: "1, 2" },
] as unknown as TidyRow[];

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** A row's first number cell live: its box's left and right edges, the drawn value + marker run's
 *  left and right edges, the most lines either the value or the marker takes (its text node's client
 *  rects), and how far the marker starts right of the value's end (null without a marker; negative
 *  when it wrapped below). */
type LiveCell = { left: number; right: number; runLeft: number; runRight: number; lines: number; gap: number | null };
/** The same cell in the PNG's SVG, in its user units: the run's left and right edges (the <text>
 *  with its marker tspan), how many <text> lines it has, and its column's left and right edges. */
type PngCell = { runLeft: number; runRight: number; texts: number; colLeft: number; colRight: number };

/** Mount the live table in a card narrower than the table, so the columns keep the widths the layout
 *  gave them rather than stretching to fill it, and lay the export SVG out inline below it. The PNG
 *  is read only when its table is not stretched to the frame (a stub wide enough), so its column
 *  widths are the live ones. */
async function open(spec: TableSpec, rows: TidyRow[], cardWidth = 40): Promise<{ live: Record<string, LiveCell>; png: Record<string, PngCell> }> {
  const page: Page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
        `<body style="margin:0;padding:20px"><div id="t" style="width:${cardWidth}px"></div>` +
        `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    return await page.evaluate(async ({ spec, rows }) => {
      await document.fonts.load("500 13px Figtree");
      await document.fonts.load("400 13px Figtree");
      const w = window as unknown as { BudgetLabExport: {
        mountTable: (el: Element, opts: unknown) => void;
        buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
      } };
      // Mounted after the font loads, so the layout's canvas measures Figtree.
      w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const rectsOf = (n: Node) => {
        const r = document.createRange();
        r.selectNodeContents(n);
        return [...r.getClientRects()].filter((x) => x.width > 0);
      };
      const live: Record<string, LiveCell> = {};
      const colW: number[] = [];
      for (const col of document.querySelectorAll("#t col")) colW.push(parseFloat((col as HTMLElement).style.width));
      for (const tr of document.querySelectorAll("#t tbody tr")) {
        const td = tr.querySelector("td")!;
        const range = document.createRange();
        range.selectNodeContents(td);
        const value = rectsOf(td.firstChild!);
        const sup = td.querySelector("sup");
        const marker = sup ? rectsOf(sup) : [];
        const box = td.getBoundingClientRect();
        const run = range.getBoundingClientRect();
        live[tr.querySelector("th")!.textContent!] = {
          left: box.left, right: box.right, runLeft: run.left, runRight: run.right,
          lines: Math.max(value.length, marker.length),
          gap: sup ? marker[0]!.left - value[value.length - 1]!.right : null,
        };
      }
      const svg = w.BudgetLabExport.buildTableExportSvg(spec, rows);
      document.body.appendChild(svg);
      await document.fonts.ready;
      const png: Record<string, PngCell> = {};
      // Multi-pane data columns carry no live width (they share the card); the PNG is not read then.
      if (!colW.every(Number.isFinite)) return { live, png };
      const texts = [...svg.querySelectorAll("text")];
      for (const label of Object.keys(live)) {
        // The row label's <text> starts at the stub's left padding; the stub's left edge is 8 px before it.
        const stub = texts.find((t) => t.textContent === label)!;
        const stubLeft = Number(stub.getAttribute("x")) - 8;
        const colLeft = stubLeft + colW[0]!;
        const y = Number(stub.getAttribute("y"));
        const own = texts.filter((t) => t !== stub && Math.abs(Number(t.getAttribute("y")) - y) < 0.5
          && t.getBBox().x >= stubLeft + colW[0]! - colW[1]!);
        const first = own.sort((a, b) => a.getBBox().x - b.getBBox().x)[0]!;
        const bb = first.getBBox();
        png[label] = { runLeft: bb.x, runRight: bb.x + bb.width, texts: own.length, colLeft, colRight: colLeft + colW[1]! };
      }
      return { live, png };
    }, { spec, rows });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("a number cell's footnote marker, live and in the PNG (D7)", () => {
  it("the column holds the value and its marker run on one line, inside the cell", async () => {
    const a = (await open(SPEC, ROWS)).live.A!;
    expect(a.lines).toBe(1);
    expect(Math.abs(a.gap!)).toBeLessThan(0.5);
    // Inside the cell's box, not its content box: live draws tabular figures (td.is-num), wider than
    // the proportional ones the layout measures and the PNG draws, so the run reaches into the
    // padding (97.4 px live against 84.7 px measured here). Without the marker counted, the
    // column is 62.8 px wide and the run overflows it.
    expect(a.runRight - a.runLeft).toBeLessThanOrEqual(a.right - a.left);
  });

  it("a column_width cap narrower than a number cell's run is raised to hold it, live and in the PNG", async () => {
    // `15, 18` has a space, so before td.is-num was nowrap the marker wrapped under the figure; now
    // the run stays on one line and the floor keeps it out of the next column.
    const rows = [{ row: "X", year: "FY1976", value: "19892", note: "15, 18" }] as unknown as TidyRow[];
    const { live, png } = await open({ ...SPEC, column_width: 30, stub_width: 500 }, rows);
    const x = live.X!;
    expect(x.lines).toBe(1);
    expect(Math.abs(x.gap!)).toBeLessThan(0.5);
    expect(x.runLeft).toBeGreaterThanOrEqual(x.left);
    expect(x.runRight).toBeLessThanOrEqual(x.right);
    const p = png.X!;
    expect(p.texts).toBe(1);
    // The PNG draws proportional figures, the width the floor measured, so the run clears the padding.
    expect(p.runLeft).toBeGreaterThanOrEqual(p.colLeft + 8 - 0.5);
    expect(p.runRight).toBeLessThanOrEqual(p.colRight - 8 + 0.5);
  });

  it("a multi-pane table's equal shares have no floor: a number cell wider than its share stays on one line past it", async () => {
    const rows = ["P", "Q"].flatMap((section) => ["FY1975", "FY1976", "FY1977"].map((year) => ({
      section, row: `${section}1`, year, value: "19892", note: year === "FY1975" ? "15, 18" : "",
    }))) as unknown as TidyRow[];
    const { live } = await open({ ...SPEC, pane: "section" }, rows, 200);
    const p = live.P1!;
    expect(p.lines).toBe(1);
    expect(Math.abs(p.gap!)).toBeLessThan(0.5);
    expect(p.runRight).toBeGreaterThan(p.right);
  });

  it("under column_wrap a spaced marker stays whole beside its figure, inside the column", async () => {
    // Before 1.23.0 the floor left the marker out and the marker broke at its spaces; it is now glued
    // to the cell's last word (layout.ts columnFloor) and does not break inside itself (styles.ts).
    // The wrapping of a figure with a space is checked in table-wrap-final.browser.test.ts.
    const rows = [{ row: "D", year: "FY1976", value: "9", note: "1, 2, 3, 4, 5, 6, 7, 8" }] as unknown as TidyRow[];
    const { live, png } = await open({ ...SPEC, column_width: 30, column_wrap: true, stub_width: 500 }, rows);
    const d = live.D!;
    expect(d.lines).toBe(1);
    expect(d.runRight).toBeLessThanOrEqual(d.right);
    expect(png.D!.texts).toBe(1);
    expect(png.D!.runRight).toBeLessThanOrEqual(png.D!.colRight - 8 + 0.5);
  });
});
