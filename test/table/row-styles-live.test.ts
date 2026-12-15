// `row_styles` as Chromium resolves the cascade on the live table: the style classes must win over
// the stub and row-tree weight rules, keep sign colour and emphasis, and add no tint. jsdom does not
// resolve the cascade, so this is the live evidence for what test/table/row-styles.test.ts asserts
// for the PNG.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { BUNDLE_PATH } from "../setup/global-build";
import { CHART_CSS } from "../../src/embed/styles";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "../helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TREE: TableSpec = {
  title: "T", data: "inline", value: "value", stub: [{ label: "row" }], header: ["year"],
  stub_depth: "depth", sign_color: true, emphasis_rows: ["Sole"],
  row_styles: { Total: "italic", Wages: "bold", Business: "bold", Sole: "italic", Memo: "bold-italic" },
  format: { default: { type: "number", decimals: 0 } },
};
// Total and Other are top-level parents, Business a nested parent, the rest leaves. Wages and Part
// are negative leaves; Part, Leaf, Other and Under carry no row style.
const STRUCT: Array<[string, string, string]> = [
  ["Total", "0", "10"], ["Wages", "1", "-6"], ["Part", "1", "-2"], ["Business", "1", "4"], ["Sole", "2", "4"],
  ["Leaf", "2", "1"], ["Memo", "0", "1"], ["Other", "0", "3"], ["Under", "1", "3"],
];
const ROWS = STRUCT.map(([row, depth, value]) => ({ row, depth, value, year: "2021" }) as unknown as TidyRow);

interface CellStyle { weight: string; style: string; color: string; background: string }
type Probed = Record<string, { th: CellStyle; td: CellStyle }>;

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function probe(): Promise<Probed> {
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
        `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div>` +
        `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(({ spec, rows }) => {
      const w = window as unknown as { BudgetLabChart: { mountTable: (el: Element, opts: unknown) => void } };
      w.BudgetLabChart.mountTable(document.getElementById("t")!, { spec, rows, width: 700 });
    }, { spec: TREE, rows: ROWS });
    return await page.evaluate(() => {
      const styleOf = (el: Element): CellStyle => {
        const cs = getComputedStyle(el);
        return { weight: cs.fontWeight, style: cs.fontStyle, color: cs.color, background: cs.backgroundColor };
      };
      const out: Probed = {};
      for (const tr of Array.from(document.querySelectorAll("#t tbody tr[data-row]"))) {
        out[tr.getAttribute("data-row")!] = { th: styleOf(tr.querySelector("th")!), td: styleOf(tr.querySelector("td")!) };
      }
      return out;
    });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("live row_styles in Chromium", () => {
  let p: Probed;
  beforeAll(async () => {
    if (HAS_BROWSER) p = await probe();
  }, 60_000);

  it("bold sets a leaf's label and values to the bold weight, in their sign colour, with no tint", () => {
    expect([p.Wages!.th.weight, p.Wages!.td.weight]).toEqual(["800", "800"]);
    expect([p.Wages!.th.style, p.Wages!.td.style]).toEqual(["normal", "normal"]);
    expect(p.Wages!.td.color).toBe(p.Part!.td.color);
    expect(p.Wages!.th.color).toBe(p.Leaf!.th.color);
    expect([p.Wages!.th.background, p.Wages!.td.background]).toEqual([p.Part!.th.background, p.Part!.td.background]);
    expect([p.Part!.th.weight, p.Part!.th.style]).toEqual(["500", "normal"]);
  });

  it("bold raises a nested parent from semibold to bold", () => {
    expect([p.Business!.th.weight, p.Business!.td.weight]).toEqual(["800", "800"]);
  });

  it("italic keeps a top-level parent's heading weight and colour", () => {
    expect([p.Total!.th.style, p.Total!.td.style]).toEqual(["italic", "italic"]);
    expect([p.Total!.th.weight, p.Total!.th.color]).toEqual([p.Other!.th.weight, p.Other!.th.color]);
    expect(p.Total!.td.color).toBe(p.Other!.td.color);
  });

  it("italic keeps emphasis_rows' weight and tint", () => {
    expect([p.Sole!.th.style, p.Sole!.td.style]).toEqual(["italic", "italic"]);
    expect([p.Sole!.th.weight, p.Sole!.td.weight]).toEqual(["800", "800"]);
    expect(p.Sole!.td.background).not.toBe(p.Leaf!.td.background);
  });

  it("bold-italic sets both", () => {
    for (const cell of [p.Memo!.th, p.Memo!.td]) expect([cell.weight, cell.style]).toEqual(["800", "italic"]);
  });
});
