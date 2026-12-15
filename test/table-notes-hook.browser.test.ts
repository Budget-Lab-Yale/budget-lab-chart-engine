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

async function open(s: TableSpec = spec, rs: TidyRow[] = rows, width = 700): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 760, height: 900 } });
  await page.setContent(
    `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px"><div id="t" style="width:${width}px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(async ({ spec, rows, width }) => {
    await document.fonts.load("700 12px Figtree");
    const w = window as unknown as { BudgetLabExport: {
      mountTable: (el: Element, opts: unknown) => void;
      buildTableExportSvg: (spec: unknown, rows: unknown) => SVGSVGElement;
    } };
    w.BudgetLabExport.mountTable(document.getElementById("t")!, { spec, rows, width });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    document.body.appendChild(w.BudgetLabExport.buildTableExportSvg(spec, rows));
    await document.fonts.ready;
  }, { spec: s, rows: rs, width });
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

  it("a long title in a narrow card neither widens the table nor moves a cell, single or multi-pane", async () => {
    const title = "Revenue effects of the policy options under the November 2026 baseline, fiscal years 2027 to 2036";
    const paneRows = [...rows.map((r) => ({ ...(r as object), pane: "A" })), ...rows.map((r) => ({ ...(r as object), pane: "B" }))] as unknown as TidyRow[];
    for (const [s, rs] of [
      [{ ...spec, title }, rows],
      [{ ...spec, title, pane: "pane" }, paneRows],
    ] as Array<[TableSpec, TidyRow[]]>) {
      const page = await open(s, rs, 320);
      try {
        const r = await page.evaluate(() => {
          const card = document.querySelector(".figure-card")!;
          const boxes = () => Array.from(card.querySelectorAll("table, tr, th, td, .figure-canvas-scroll")).map((e) => {
            const b = e.getBoundingClientRect();
            return [b.left, b.top, b.width, b.height, (e as HTMLElement).scrollWidth].join(",");
          }).join(" ");
          const caps = Array.from(card.querySelectorAll("table > caption"));
          const before = boxes();
          for (const c of caps) c.remove();
          return { caps: caps.length, same: before === boxes(), texts: caps.map((c) => c.textContent) };
        });
        expect(r.caps).toBe(s.pane ? 2 : 1);
        expect(r.texts[0]!.startsWith(title)).toBe(true);
        expect(r.same).toBe(true);
      } finally {
        await page.close();
      }
    }
  });
});

describe.skipIf(!HAS_BROWSER)("a marked header under header_max_lines", () => {
  const label = "Adjusted gross income bracket total amount reported";
  const clamped: TableSpec = { ...spec, header_max_lines: 2, header_labels: { "2001": label } };

  it("live: clamped from 3 lines into 2, the marker shows after the ellipsis, inside its cell", async () => {
    const page = await open(clamped, rows, 300);
    try {
      const r = await page.evaluate((label) => {
        const th = document.querySelector('.figure-card thead th[data-col="2001"]') as HTMLElement;
        const inner = th.querySelector(".tbl-table-header-clamp") as HTMLElement;
        const sup = inner.querySelector(":scope > sup") as HTMLElement;
        // The label alone, unfitted, takes more than two lines at this width.
        const probe = document.createElement("span");
        probe.className = "tbl-table-header-clamp";
        probe.style.cssText = "display:block;-webkit-line-clamp:none;white-space:normal";
        probe.textContent = label;
        th.appendChild(probe);
        const natural = Math.round(probe.getBoundingClientRect().height / parseFloat(getComputedStyle(probe).lineHeight || "14"));
        probe.remove();
        const s = sup.getBoundingClientRect();
        const box = inner.getBoundingClientRect();
        const cell = th.getBoundingClientRect();
        return {
          fitted: inner.classList.contains("is-fitted"),
          brs: inner.querySelectorAll("br").length,
          text: inner.textContent!.slice(0, -sup.textContent!.length),
          natural,
          shown: s.width > 0 && s.bottom <= box.bottom + 0.5 && s.top >= box.top - 0.5 && s.right <= cell.right + 0.5,
          overflow: inner.scrollHeight - inner.clientHeight,
        };
      }, label);
      expect(r.natural).toBeGreaterThanOrEqual(3);
      expect(r.fitted).toBe(true);
      expect(r.brs).toBe(1);
      expect(r.text.endsWith("\u2026")).toBe(true);
      expect(r.shown).toBe(true);
      expect(r.overflow).toBeLessThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  it("PNG: the same header ends in an ellipsis, then the marker, inside its column", async () => {
    const page = await open(clamped, rows, 300);
    try {
      const r = await page.evaluate(() => {
        const svg = document.body.querySelector(":scope > svg")!;
        const marker = svg.querySelector(".tbl-table-header tspan.tbl-table-fn-marker") as SVGTextContentElement;
        const text = marker.parentElement as unknown as SVGTextContentElement;
        const lines = Array.from(text.children).filter((c) => c !== marker).map((c) => c.textContent!);
        const end = marker.getEndPositionOfChar(marker.textContent!.length - 1).x;
        // The leaf column: the header bg rect under the text.
        const rects = Array.from(svg.querySelectorAll(".tbl-table-header rect.tbl-table-header-bg"));
        const x = text.getStartPositionOfChar(0).x;
        const col = rects.map((rc) => ({ x: Number(rc.getAttribute("x")), w: Number(rc.getAttribute("width")) }))
          .find((c) => x >= c.x && x <= c.x + c.w)!;
        return { lines, end, right: col.x + col.w };
      });
      expect(r.lines).toHaveLength(2);
      expect(r.lines[1]!.endsWith("\u2026")).toBe(true);
      expect(r.end).toBeLessThanOrEqual(r.right);
    } finally {
      await page.close();
    }
  });

  it("stub_wrap: a row label's marker stays on the line of its last word", async () => {
    const s: TableSpec = { ...spec, stub_wrap: true, stub_width: 70, row_labels: { "Under $25k": "Returns under $25,000 filed" } };
    const page = await open(s, rows, 320);
    try {
      const r = await page.evaluate(() => {
        const th = Array.from(document.querySelectorAll(".figure-card tbody th.tbl-table-stub")).find((e) => e.querySelector("sup"))!;
        const sup = th.querySelector("sup")!;
        const range = document.createRange();
        const textNode = Array.from(th.childNodes).find((n) => n.nodeType === Node.TEXT_NODE)!;
        range.setStart(textNode, textNode.textContent!.length - "filed".length);
        range.setEnd(textNode, textNode.textContent!.length);
        const word = range.getBoundingClientRect();
        const m = sup.getBoundingClientRect();
        const lines = new Set(Array.from((() => { const rr = document.createRange(); rr.selectNodeContents(textNode); return rr.getClientRects(); })()).map((b) => Math.round(b.top))).size;
        return { sameLine: m.top < word.bottom && m.bottom > word.top, lines };
      });
      expect(r.lines).toBeGreaterThan(1);
      expect(r.sameLine).toBe(true);
    } finally {
      await page.close();
    }
  });
});

describe.skipIf(!HAS_BROWSER)("onRender phases in Chromium", () => {
  it("fires resize after the mount (first observation) and after a collapse (the card's height)", async () => {
    const page = await browser.newPage({ viewport: { width: 760, height: 900 } });
    try {
      await page.setContent(
        `<!doctype html><html><head><style>${FIGTREE_FONT_FACE}\n${CHART_CSS}</style></head>` +
          `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div>` +
          `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
        { waitUntil: "load" },
      );
      const grouped: TableSpec = { ...spec, stub: [{ label: "grp" }, { label: "row" }], collapsible: { default: "expanded" } };
      const grows = rows.map((r) => ({ ...(r as object), grp: "Group" })) as unknown as TidyRow[];
      const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
      await page.evaluate(async ({ spec, rows }) => {
        // The webfont loaded first, so no draw re-lays the table for it (that would be a rebuild).
        await Promise.all(["500 13px Figtree", "700 13px Figtree", "800 12px Figtree", "800 13px Figtree"].map((f) => document.fonts.load(f)));
        const w = window as unknown as { calls: string[]; BudgetLabExport: { mountTable: (el: Element, opts: unknown) => void } };
        w.calls = [];
        w.BudgetLabExport.mountTable(document.getElementById("t")!, {
          spec, rows, onRender: (c: { phase: string; rebuilt: boolean }) => w.calls.push(`${c.phase}:${c.rebuilt}`),
        });
      }, { spec: grouped, rows: grows });
      await frames();
      const calls = () => page.evaluate(() => (window as unknown as { calls: string[] }).calls);
      expect(await calls()).toEqual(["mount:true", "resize:false"]);
      await page.click("button.tbl-table-group-toggle");
      await frames();
      expect(await calls()).toEqual(["mount:true", "resize:false", "collapse:false", "resize:false"]);
    } finally {
      await page.close();
    }
  });
});
