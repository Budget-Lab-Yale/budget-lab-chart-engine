// Row-tree (`stub_depth`) structural styles as Chromium resolves them on the live table: a top-level
// parent takes the group heading's weight, colour, rule and gap (none as the first body row), a
// nested parent is semibold, leaves keep the body style, and sign colour and emphasis still apply.
// jsdom does not resolve the cascade, so this is the evidence the CSS does what the PNG side
// (test/table/tree-mode.test.ts "tree styles") asserts for the export.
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
  stub_depth: "depth", stub_role: "role", sign_color: true, emphasis_rows: ["Sole"],
  format: { default: { type: "number", decimals: 0 } },
};
// Total and Other are top-level parents (Total first), Business a nested parent, Sole a nested
// parent in emphasis_rows, Wages / Part / Leaf leaves, Memo a memo. Total and Wages are negative.
const STRUCT: Array<[string, string, string, string]> = [
  ["Total", "0", "", "-10"], ["Wages", "1", "", "-6"], ["Business", "1", "", "4"], ["Sole", "2", "", "4"],
  ["Leaf", "3", "", "4"], ["Memo", "0", "memo", "1"], ["Other", "0", "", "3"], ["Part", "1", "", "3"],
];
const TREE_ROWS = STRUCT.map(([row, depth, role, value]) => ({ row, depth, role, value, year: "2021" }) as unknown as TidyRow);

const GROUPED: TableSpec = {
  title: "G", data: "inline", value: "value", stub: ["grp", { label: "row" }], header: ["year"],
  format: { default: { type: "number", decimals: 0 } },
};
const GROUPED_ROWS = [["G1", "A"], ["G2", "B"]].map(([grp, row]) => ({ grp, row, year: "2021", value: "1" }) as unknown as TidyRow);

interface CellStyle { weight: string; color: string; borderTop: string; borderTopColor: string; padTop: string; padLeft: string }
interface Probed { rows: Record<string, { th: CellStyle; td: CellStyle; height: number }>; groups: CellStyle[] }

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
        `<body style="margin:0;padding:20px"><div id="t" style="width:700px"></div><div id="g" style="width:700px"></div>` +
        `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(({ tree, treeRows, grouped, groupedRows }) => {
      const w = window as unknown as { BudgetLabChart: { mountTable: (el: Element, opts: unknown) => void } };
      w.BudgetLabChart.mountTable(document.getElementById("t")!, { spec: tree, rows: treeRows, width: 700 });
      w.BudgetLabChart.mountTable(document.getElementById("g")!, { spec: grouped, rows: groupedRows, width: 700 });
    }, { tree: TREE, treeRows: TREE_ROWS, grouped: GROUPED, groupedRows: GROUPED_ROWS });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return await page.evaluate(() => {
      const styleOf = (el: Element): CellStyle => {
        const cs = getComputedStyle(el);
        return {
          weight: cs.fontWeight, color: cs.color, borderTop: `${cs.borderTopStyle} ${cs.borderTopWidth}`,
          borderTopColor: cs.borderTopColor, padTop: cs.paddingTop, padLeft: cs.paddingLeft,
        };
      };
      const rows: Probed["rows"] = {};
      for (const tr of Array.from(document.querySelectorAll("#t tbody tr[data-row]"))) {
        rows[tr.getAttribute("data-row")!] = {
          th: styleOf(tr.querySelector("th")!), td: styleOf(tr.querySelector("td")!), height: tr.getBoundingClientRect().height,
        };
      }
      const groups = Array.from(document.querySelectorAll("#g tr.tbl-table-group > th")).map(styleOf);
      return { rows, groups };
    });
  } finally {
    await page.close();
  }
}

describe.skipIf(!HAS_BROWSER)("live row-tree styles in Chromium", () => {
  let p: Probed;
  beforeAll(async () => {
    if (HAS_BROWSER) p = await probe();
  }, 60_000);

  it("a top-level parent takes the group heading's weight, colour, rule and gap; the first takes the first group's", () => {
    const [firstGroup, laterGroup] = p.groups;
    expect(laterGroup!.borderTop).toBe("solid 1px");
    expect(firstGroup!.borderTop).not.toBe("solid 1px");
    // Values as well as the label.
    for (const cell of [p.rows.Other!.th, p.rows.Other!.td]) {
      expect([cell.weight, cell.borderTop, cell.borderTopColor, cell.padTop])
        .toEqual([laterGroup!.weight, laterGroup!.borderTop, laterGroup!.borderTopColor, laterGroup!.padTop]);
    }
    expect(p.rows.Other!.th.color).toBe(laterGroup!.color);
    for (const cell of [p.rows.Total!.th, p.rows.Total!.td]) {
      expect([cell.weight, cell.borderTop, cell.padTop]).toEqual([firstGroup!.weight, firstGroup!.borderTop, firstGroup!.padTop]);
    }
    expect(p.rows.Total!.th.color).toBe(firstGroup!.color);
    expect(laterGroup!.weight).toBe("800");
  });

  it("a nested parent is semibold in body colour; leaves and memos keep the body style", () => {
    const body = p.rows.Part!.th;
    expect(body.weight).toBe("500");
    expect([p.rows.Business!.th.weight, p.rows.Business!.td.weight]).toEqual(["700", "700"]);
    expect(p.rows.Business!.th.color).toBe(body.color);
    expect(p.rows.Business!.td.color).toBe(p.rows.Part!.td.color);
    for (const leaf of ["Leaf", "Memo", "Part"]) {
      expect([p.rows[leaf]!.th.weight, p.rows[leaf]!.th.color, p.rows[leaf]!.th.padTop]).toEqual(["500", body.color, "5px"]);
    }
    for (const label of ["Wages", "Business", "Memo"]) expect(p.rows[label]!.th.borderTop).not.toBe("solid 1px");
  });

  it("sign colour and emphasis_rows apply on parents as on any row", () => {
    // Total's negative value takes the same red as the leaf Wages' negative value.
    expect(p.rows.Total!.td.color).toBe(p.rows.Wages!.td.color);
    expect(p.rows.Total!.td.color).not.toBe(p.rows.Total!.th.color);
    // Sole is a nested parent in emphasis_rows: bold, as emphasis is on any row.
    expect([p.rows.Sole!.th.weight, p.rows.Sole!.td.weight]).toEqual(["800", "800"]);
  });

  it("every row indents one step per depth", () => {
    for (const [label, depth] of STRUCT) expect(p.rows[label]!.th.padLeft).toBe(`${8 + Number(depth) * 14}px`);
  });

  it("a top-level parent's row grows by the gap the PNG layout gives it", () => {
    const leaf = p.rows.Part!.height;
    // layout.ts: a later top parent is 14 - 5 = 9 px taller than a row, the first one 4 - 5 = -1.
    expect(p.rows.Other!.height - leaf).toBeCloseTo(9, 0);
    expect(p.rows.Total!.height - leaf).toBeCloseTo(-1, 0);
  });
});

describe.skipIf(!HAS_BROWSER)("live row-tree styles after a sort", () => {
  // Total is drawn first, Other later; ascending on the column puts Other first.
  const SORTED: TableSpec = { ...TREE, sort: true, emphasis_rows: [] };
  const SORT_ROWS = [["Total", "0", "10"], ["A", "1", "4"], ["Other", "0", "2"], ["B", "1", "1"]]
    .map(([row, depth, value]) => ({ row, depth, role: "", value, year: "2021" }) as unknown as TidyRow);

  it("the rule follows DOM order: the new first top parent drops it, the old one takes it", async () => {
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
      }, { spec: SORTED, rows: SORT_ROWS });
      const rules = (): Promise<Array<[string, string, string]>> => page.evaluate(() =>
        Array.from(document.querySelectorAll("#t tbody tr[data-row]")).map((tr) => {
          const cs = getComputedStyle(tr.querySelector("th")!);
          return [tr.getAttribute("data-row")!, `${cs.borderTopStyle} ${cs.borderTopWidth}`, cs.paddingTop] as [string, string, string];
        }));
      const before = await rules();
      expect(before.map((r) => r[0])).toEqual(["Total", "A", "Other", "B"]);
      expect(before[0]![1]).not.toBe("solid 1px");
      expect(before[2]!.slice(1)).toEqual(["solid 1px", "14px"]);
      await page.click("#t thead th.tbl-table-sortable");
      const after = await rules();
      expect(after.map((r) => r[0])).toEqual(["Other", "B", "Total", "A"]);
      expect(after[0]!.slice(1)).toEqual([before[0]![1], before[0]![2]]);
      expect(after[2]!.slice(1)).toEqual(["solid 1px", "14px"]);
    } finally {
      await page.close();
    }
  }, 30_000);
});
