// Final fix wave (engine 1.23.0), in Chromium with Figtree loaded, live and in the PNG's SVG:
//  F. a capped column's footnote marker stays beside its cell's last word, inside the column: a text
//     cell, and a number cell under column_wrap;
//  H. a number cell under column_wrap that wraps live draws the same lines in the PNG.
// The layout's widths and lines are asserted in jsdom by test/table/wrap-final.test.ts.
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
  footnote_column: "note", format: { default: { decimals: 0 } },
  // A stub wide enough that the PNG is not stretched to its frame, so its columns are the live ones.
  stub_width: 500,
};

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** A row's data cell live: its box's edges, the lines its text takes (by distinct line tops of its
 *  characters), the line the marker sits on (1-based), and the right edge of the text and marker. */
type LiveCell = { left: number; right: number; lines: number; markerLine: number | null; markerLines: number; runRight: number };
/** The same cell in the PNG's SVG: its column's edges, the lines drawn, and the drawn run's right edge. */
type PngCell = { colLeft: number; colRight: number; lines: number; runRight: number };

async function open(spec: TableSpec, rows: TidyRow[]): Promise<{ live: Record<string, LiveCell>; png: Record<string, PngCell> }> {
  const page: Page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
        `<body style="margin:0;padding:20px"><div id="t" style="width:40px"></div>` +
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
      w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const lineTops = (n: Node): number[] => {
        const tops: number[] = [];
        const nodes: Node[] = [];
        if (n.nodeType === Node.TEXT_NODE) nodes.push(n);
        const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) nodes.push(t);
        for (const t of nodes) {
          for (let i = 0; i < t.textContent!.length; i++) {
            const r = document.createRange();
            r.setStart(t, i);
            r.setEnd(t, i + 1);
            const rect = r.getBoundingClientRect();
            if (rect.width > 0 && /\S/.test(t.textContent![i]!)) tops.push(rect.top);
          }
        }
        return tops;
      };
      const live: Record<string, LiveCell> = {};
      const colW: number[] = [];
      for (const col of document.querySelectorAll("#t col")) colW.push(parseFloat((col as HTMLElement).style.width));
      for (const tr of document.querySelectorAll("#t tbody tr")) {
        const td = tr.querySelector("td")!;
        const box = td.getBoundingClientRect();
        // Lines by the tops of the text's characters; the raised marker is placed by its bottom.
        const own = [...td.childNodes].filter((c) => c.nodeName !== "SUP");
        const tops: number[] = [];
        for (const c of own) tops.push(...lineTops(c));
        const lines = [...new Set(tops.map((t) => Math.round(t)))].sort((a, b) => a - b);
        const sup = td.querySelector("sup");
        let markerLine: number | null = null;
        const markerLines = sup ? new Set(lineTops(sup).map((t) => Math.round(t))).size : 0;
        if (sup) {
          const s = sup.getBoundingClientRect();
          // The line whose top is nearest above the marker's bottom.
          markerLine = lines.filter((t) => t < s.bottom).length;
        }
        const range = document.createRange();
        range.selectNodeContents(td);
        live[tr.querySelector("th")!.textContent!] = {
          left: box.left, right: box.right, lines: lines.length, markerLine, markerLines, runRight: range.getBoundingClientRect().right,
        };
      }
      const svg = w.BudgetLabExport.buildTableExportSvg(spec, rows);
      document.body.appendChild(svg);
      await document.fonts.ready;
      const png: Record<string, PngCell> = {};
      const texts = [...svg.querySelectorAll("text")];
      for (const label of Object.keys(live)) {
        const stub = texts.find((t) => t.textContent === label)!;
        const stubLeft = Number(stub.getAttribute("x")) - 8;
        const colLeft = stubLeft + colW[0]!;
        const cell = [...svg.querySelectorAll(".tbl-table-cell")].find((g) => {
          const t = g.querySelector("text");
          return t != null && Math.abs(t.getBBox().y - stub.getBBox().y) < 40;
        })!;
        const drawn = [...cell.querySelectorAll("text")];
        const lineCount = drawn.reduce((n, t) => n + Math.max(1, t.querySelectorAll("tspan:not(.tbl-table-fn-marker)").length), 0);
        const runRight = Math.max(...drawn.map((t) => t.getBBox().x + t.getBBox().width));
        png[label] = { colLeft, colRight: colLeft + colW[1]!, lines: lineCount, runRight };
      }
      return { live, png };
    }, { spec, rows });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("final fix wave: table wrapping live and in the PNG", () => {
  it("F: a capped text column keeps the marker beside the last word, inside the column", async () => {
    const rows = [{ row: "X", year: "FY1976", value: "Net receipts", note: "15" }] as unknown as TidyRow[];
    const { live, png } = await open({ ...SPEC, column_width: 30 }, rows);
    const x = live.X!;
    // "Net" and "receipts" on their own lines, the marker on the second, the word not split.
    expect(x.lines).toBe(2);
    expect(x.markerLine).toBe(2);
    expect(x.runRight).toBeLessThanOrEqual(x.right);
    const p = png.X!;
    expect(p.lines).toBe(2);
    expect(p.runRight).toBeLessThanOrEqual(p.colRight - 8 + 0.5);
  });

  it("F: a spaced marker moves to a new line whole with the last word, live and in the PNG", async () => {
    // Without the marker held whole, "a total1," would fit on the first line and "2345678" wrap below.
    const rows = [{ row: "W", year: "FY1976", value: "a total", note: "1, 2345678" }] as unknown as TidyRow[];
    const { live, png } = await open({ ...SPEC, column_width: 30 }, rows);
    const w = live.W!;
    expect(w.markerLines).toBe(1);
    expect(w.lines).toBe(2);
    expect(w.markerLine).toBe(2);
    expect(w.runRight).toBeLessThanOrEqual(w.right);
    expect(png.W!.lines).toBe(2);
    expect(png.W!.runRight).toBeLessThanOrEqual(png.W!.colRight - 8 + 0.5);
  });

  it("F: a capped number column under column_wrap keeps the figure and its marker on one line, inside the column", async () => {
    const rows = [{ row: "Y", year: "FY1976", value: "19892", note: "22-23" }] as unknown as TidyRow[];
    const { live, png } = await open({ ...SPEC, column_width: 30, column_wrap: true }, rows);
    const y = live.Y!;
    expect(y.lines).toBe(1);
    expect(y.markerLine).toBe(1);
    expect(y.runRight).toBeLessThanOrEqual(y.right);
    const p = png.Y!;
    expect(p.lines).toBe(1);
    expect(p.runRight).toBeLessThanOrEqual(p.colRight - 8 + 0.5);
  });

  it("H: a number cell that column_wrap wraps live is drawn on the same lines in the PNG", async () => {
    const rows = [{ row: "Z", year: "FY1976", value: "12345", note: "" }] as unknown as TidyRow[];
    const spec: TableSpec = { ...SPEC, column_width: 30, column_wrap: true, format: { default: { decimals: 0, prefix: "$ " } } };
    const { live, png } = await open(spec, rows);
    expect(live.Z!.lines).toBe(2);
    expect(png.Z!.lines).toBe(2);
    expect(png.Z!.runRight).toBeLessThanOrEqual(png.Z!.colRight - 8 + 0.5);
  });
});
