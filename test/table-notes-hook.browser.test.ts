// Heading, row-label and corner footnote markers, marker links and the hidden caption, in one real
// Chromium page with Figtree loaded: the live table mounted, and the PNG export's SVG laid out
// inline below it (the layout Chromium rasterises).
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

const spec: TableSpec = {
  title: "Returns", data: "inline", stub: [{ label: "row" }], header: ["year"], value: "value",
  stub_header: "Size of income", format: { default: { decimals: 0 } },
  footnote_column: "fn", footnotes: { "1": "One.", "2": "Two.", "3": "Three.", a: "Letter." },
  header_footnotes: { "2001": "1,3" }, row_footnotes: { "Under $25k": "2" }, corner_footnote: "a",
};
const rows = [
  { row: "Under $25k", year: "2001", value: "120", fn: "1" },
  { row: "Under $25k", year: "2002", value: "130", fn: "" },
  { row: "$25k+", year: "2001", value: "220", fn: "" },
  { row: "$25k+", year: "2002", value: "210", fn: "" },
] as unknown as TidyRow[];

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function open(s: TableSpec = spec, rs: TidyRow[] = rows): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 760, height: 900 } });
  await page.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(async ({ spec, rows }) => {
    await document.fonts.load("700 12px Figtree");
    const w = window as unknown as { BudgetLabExport: {
      mountTable: (el: Element, opts: unknown) => void;
      buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
    } };
    w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows, width: 700 });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    document.body.appendChild(w.BudgetLabExport.buildTableExportSvg(spec, rows));
    await document.fonts.ready;
  }, { spec: s, rows: rs });
  return page;
}

type Geometry = { size: number; rise: number; advance: number };

/** The marker ending the live element `liveSel` and the PNG <text> under `pngSel` whose text
 *  (marker included) is `text`. */
async function marker(page: Page, liveSel: string, pngSel: string, text: string): Promise<{ live: Geometry; png: Geometry }> {
  return page.evaluate(({ liveSel, pngSel, text }) => {
    const host = Array.from(document.querySelectorAll(liveSel)).find((e) => e.textContent === text)!;
    const sup = host.querySelector("sup:not(.tbl-math)") as HTMLElement;
    const probe = () => Object.assign(document.createElement("span"), { style: "display:inline-block;width:0;height:0" });
    const inSup = sup.appendChild(probe());
    const before = sup.parentElement!.insertBefore(probe(), sup);
    const live = {
      size: parseFloat(getComputedStyle(sup).fontSize),
      rise: before.getBoundingClientRect().bottom - inSup.getBoundingClientRect().bottom,
      advance: sup.getBoundingClientRect().width,
    };
    inSup.remove();
    before.remove();
    const t = Array.from(document.querySelectorAll(pngSel)).find((e) => e.textContent === text) as SVGTextContentElement;
    const n = t.getNumberOfChars();
    const k = sup.textContent!.length;
    const m0 = t.getStartPositionOfChar(n - k);
    const m1 = t.getEndPositionOfChar(n - 1);
    const png = {
      size: parseFloat(getComputedStyle(t.lastElementChild!).fontSize),
      rise: Number(t.getAttribute("y")) - m0.y,
      advance: m1.x - m0.x,
    };
    return { live, png };
  }, { liveSel, pngSel, text });
}

function expectSame(live: Geometry, png: Geometry, advanceTolerance: number): void {
  expect(live.rise).toBeGreaterThan(3);
  expect(png.size).toBeCloseTo(live.size, 2);
  expect(png.rise).toBeCloseTo(live.rise, 1);
  expect(Math.abs(png.advance - live.advance)).toBeLessThan(advanceTolerance);
}

describe.skipIf(!HAS_BROWSER)("heading markers: the PNG draws each as the live <sup>", () => {
  for (const [name, liveSel, pngSel, text, tolerance] of [
    // A three-glyph run ("1,3") shapes about 0.2 px wider in SVG text than in the HTML box.
    ["column header", "thead th[data-col]", "svg g.tbl-table-header > text", "20011,3", 0.3],
    ["corner", "thead th.tbl-table-stub-header", "svg g.tbl-table-header > text", "Size of incomea", 0.1],
    ["row label", "tbody th.tbl-table-stub", "svg g.tbl-table-row > text", "Under $25k2", 0.1],
  ] as const) {
    it(`${name}: same size, rise and advance`, async () => {
      const page = await open();
      try {
        const { live, png } = await marker(page, liveSel, pngSel, text);
        expectSame(live, png, tolerance);
      } finally {
        await page.close();
      }
    });
  }
});

describe.skipIf(!HAS_BROWSER)("marker links and caption", () => {
  it("a linked marker looks as the plain marker, and its href names a note in the card", async () => {
    const page = await open();
    try {
      const r = await page.evaluate(() => {
        const out: Array<{ text: string; sameColor: boolean; decoration: string; target: string | null }> = [];
        for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>(".figure-card sup > a"))) {
          const sup = a.parentElement!;
          const id = decodeURIComponent(a.getAttribute("href")!.slice(1));
          const target = document.getElementById(id);
          out.push({
            text: a.textContent!,
            sameColor: getComputedStyle(a).color === getComputedStyle(sup).color,
            decoration: getComputedStyle(a).textDecorationLine,
            target: target && target.closest(".figure-card") === a.closest(".figure-card") ? target.textContent : null,
          });
        }
        return out;
      });
      expect(r.map((x) => x.text).sort()).toEqual(["1", "1", "2", "3", "a"]);
      for (const x of r) {
        expect(x.sameColor).toBe(true);
        expect(x.decoration).toBe("none");
        expect(x.target).not.toBeNull();
      }
    } finally {
      await page.close();
    }
  });

  it("the caption and the links take no room: every cell is where it is without them", async () => {
    // A row tree and a sticky first column: an out-of-flow caption moved the first body row of such
    // a table by half a pixel.
    for (const s of [
      spec,
      { ...spec, sticky: { firstColumn: true } },
      { ...spec, stub_depth: "depth", footnote_column: undefined },
    ] as TableSpec[]) {
      const page = await open(s, s.stub_depth ? rows.map((r, i) => ({ ...r, depth: i < 2 ? "0" : "1" })) as unknown as TidyRow[] : rows);
      try {
        const r = await page.evaluate(() => {
          const card = document.querySelector(".figure-card")!;
          const table = card.querySelector("table.tbl-table")!;
          const cap = table.querySelector("caption")!;
          const boxes = () => Array.from(card.querySelectorAll("table, tr, th, td, .figure-meta")).map((e) => {
            const b = e.getBoundingClientRect();
            return [b.left, b.top, b.width, b.height].join(",");
          }).join(" ");
          const box = cap.getBoundingClientRect();
          const visible = getComputedStyle(cap).clipPath;
          const withCap = boxes();
          cap.remove();
          const withLinks = boxes();
          const links = Array.from(card.querySelectorAll("sup > a"));
          for (const a of links) a.replaceWith(...Array.from(a.childNodes));
          return {
            text: cap.textContent, h: box.height, visible, links: links.length,
            same: withCap === withLinks, sameLinks: withLinks === boxes(),
          };
        });
        expect(r.text).toBe("Returns");
        expect(r.h).toBeLessThanOrEqual(1);
        expect(r.visible).toBe("inset(50%)");
        expect(r.same).toBe(true);
        expect(r.links).toBeGreaterThan(0);
        expect(r.sameLinks).toBe(true);
      } finally {
        await page.close();
      }
    }
  });

});
