// The control menus' combobox, chevron and the toggle chips in real Chromium. jsdom has no layout and
// no real focus order, so here: the chevron takes the size and colour of each control's text; the
// field is as wide as its widest option; focus selects the text so typing replaces it, and a value
// committed by Tab leaves the focus on the next control; and the chips, on their own line, take the
// legend rows' computed type and height, measured from the legend drawn beside them.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const ROWS = ["Individual", "Corporate"].flatMap((series, s) =>
  ["level", "share"].flatMap((measure) =>
    Array.from({ length: 21 }, (_, i) => ({
      year: String(1990 + i),
      series,
      measure,
      value: String(measure === "level" ? 100 + 5 * i + 40 * s : 1 + i / 10 + s),
    })),
  ),
) as unknown as TidyRow[];

const SPEC = {
  chartType: "line",
  title: "Income tax receipts, {unit}",
  xAxisType: "temporal",
  data: "d.csv",
  columns: { x: "year", value: "value", series: "series" },
  controls: [
    { kind: "menu", id: "unit", label: "Unit", column: "measure", placement: "title", options: [{ id: "level", label: "dollars" }, { id: "share", label: "percent of GDP", patch: { subtitle: "Percent of GDP" } }] },
    { kind: "menu", id: "basis", label: "Basis", options: [{ id: "a", label: "Fiscal year" }, { id: "b", label: "Calendar year" }] },
    { kind: "range", id: "years", label: "Years" },
    { kind: "series", id: "lines", label: "Series", default: ["Individual", "Corporate"] },
  ],
  annotations: {
    bands: [{ start: "2001", end: "2002", label: "Recessions", toggle: "rec" }],
    xAxis: [{ x: "2003", label: "JGTRRA", toggle: "laws" }],
  },
  annotation_toggles: [
    { id: "rec", label: "Recessions" },
    { id: "laws", label: "Changes in law", default: false },
  ],
} as unknown as ChartSpec;

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function mountAt(width: number, spec: ChartSpec = SPEC, rows: TidyRow[] = ROWS): Promise<void> {
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
      `<div id="chart" style="width:${width}px"></div>` +
      `<script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows, width }) => {
    const w = window as unknown as { BudgetLabExport: { mountChart: (el: Element, opts: unknown) => void } };
    w.BudgetLabExport.mountChart(document.getElementById("chart")!, { spec, rows, width, height: 360 });
  }, { spec, rows, width });
}

/** The focused element's combobox name, else its text. */
const focusedName = () =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
const valueOf = (name: string) => page.$eval(`input[aria-label="${name}"]`, (i) => (i as HTMLInputElement).value);

describe.skipIf(!HAS_BROWSER)("control menus in Chromium", () => {
  it("every control menu's chevron is 1em of its control's text, in that text's colour", async () => {
    await mountAt(800);
    const looks = await page.$$eval(
      ".figure-controls .inline-select, .figure-title [data-control] .inline-select",
      (els) =>
        els.map((box) => {
          const chev = box.querySelector("svg.control-chevron")!;
          const r = chev.getBoundingClientRect();
          const text = box.querySelector("input, .figure-series-button-text")!;
          const ts = getComputedStyle(text);
          return {
            w: r.width,
            h: r.height,
            stroke: getComputedStyle(chev).color,
            textSize: parseFloat(ts.fontSize),
            textColor: ts.color,
          };
        }),
    );
    // Unit (title), Basis, From, To, the series button.
    expect(looks).toHaveLength(5);
    for (const l of looks) {
      expect(l.w).toBeCloseTo(l.textSize, 1);
      expect(l.h).toBeCloseTo(l.textSize, 1);
      expect(l.stroke).toBe(l.textColor);
    }
    // The row's four are one size: the row's 13px.
    expect(new Set(looks.slice(1).map((l) => l.w))).toEqual(new Set([13]));
    expect(looks[0]!.w).toBe(18);
  });

  it("a field is as wide as its widest option, and the row's boxes stay 28px high", async () => {
    await mountAt(800);
    const fields = await page.$$eval(".figure-controls input[role=combobox], .figure-title input[role=combobox]", (els) =>
      els.map((i) => {
        const input = i as HTMLInputElement;
        const widest = Math.max(...[...input.parentElement!.querySelectorAll(".combo-sizer")].map((s) => s.getBoundingClientRect().width));
        return { name: input.getAttribute("aria-label"), width: input.getBoundingClientRect().width, widest, box: input.closest(".inline-select")!.getBoundingClientRect().height, inRow: !!input.closest(".figure-controls") };
      }),
    );
    expect(fields.map((f) => f.name)).toEqual(["Unit", "Basis", "Years from", "Years to"]);
    for (const f of fields) {
      expect(f.widest).toBeGreaterThan(10);
      expect(f.width).toBeGreaterThanOrEqual(f.widest - 0.5);
      // Not wider either: the input's own default width does not leak in.
      if (f.inRow) expect(f.width).toBeLessThanOrEqual(f.widest + 0.5);
      if (f.inRow) expect(f.box).toBe(28);
    }
  });

  it("a click opens the list and selects the text; typing replaces it and filters; Enter commits", async () => {
    await mountAt(800);
    await page.click('input[aria-label="Years from"]');
    const sel = await page.$eval('input[aria-label="Years from"]', (i) => {
      const input = i as HTMLInputElement;
      return { focused: document.activeElement === input, start: input.selectionStart, end: input.selectionEnd, len: input.value.length, expanded: input.getAttribute("aria-expanded") };
    });
    expect(sel).toEqual({ focused: true, start: 0, end: 4, len: 4, expanded: "true" });
    await page.keyboard.type("200");
    const shown = await page.$$eval('[role=listbox]:not([hidden]) li[role=option]', (lis) =>
      lis.filter((li) => (li as HTMLElement).offsetParent !== null).map((li) => li.textContent));
    expect(shown).toEqual(["2000", "2001", "2002", "2003", "2004", "2005", "2006", "2007", "2008", "2009"]);
    await page.keyboard.type("4");
    await page.keyboard.press("Enter");
    expect(await valueOf("Years from")).toBe("2004");
    expect(await focusedName()).toBe("Years from");
  });

  it("a value committed by Tab leaves the focus on the next control, in the row and in the title", async () => {
    await mountAt(800);
    await page.focus('input[aria-label="Basis"]');
    await page.keyboard.type("cale");
    await page.keyboard.press("Tab");
    expect(await valueOf("Basis")).toBe("Calendar year");
    expect(await focusedName()).toBe("Years from");
    await page.keyboard.type("1995");
    await page.keyboard.press("Tab");
    expect(await valueOf("Years from")).toBe("1995");
    expect(await focusedName()).toBe("Years to");
    await page.keyboard.type("2001");
    await page.keyboard.press("Tab");
    expect(await valueOf("Years to")).toBe("2001");
    // The title's menu: Tab leaves the title, which keeps its new value, though the pick rebuilds
    // the header (its patch sets the subtitle) while the focus is leaving.
    await page.focus('input[aria-label="Unit"]');
    await page.keyboard.type("perc");
    await page.keyboard.press("Tab");
    expect(await valueOf("Unit")).toBe("percent of GDP");
    expect(await page.$eval(".figure-subtitle", (s) => s.textContent)).toBe("Percent of GDP");
    const after = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      inHeader: !!document.activeElement?.closest(".figure-header"),
    }));
    expect(after.tag).not.toBe("BODY");
    expect(after.inHeader).toBe(false);
  });

  it("the list opens under the field and scrolls the active year into view", async () => {
    await mountAt(800);
    await page.focus('input[aria-label="Years to"]');
    await page.keyboard.press("ArrowDown");
    const geo = await page.$eval('input[aria-label="Years to"]', (i) => {
      const box = i.closest(".inline-select")!.getBoundingClientRect();
      const list = document.getElementById(i.getAttribute("aria-controls")!)!;
      const lr = list.getBoundingClientRect();
      const active = document.getElementById(i.getAttribute("aria-activedescendant")!)!.getBoundingClientRect();
      return { boxBottom: box.bottom, listTop: lr.top, listBottom: lr.bottom, activeTop: active.top, activeBottom: active.bottom };
    });
    expect(geo.listTop).toBeGreaterThanOrEqual(geo.boxBottom);
    expect(geo.activeTop).toBeGreaterThanOrEqual(geo.listTop - 0.5);
    expect(geo.activeBottom).toBeLessThanOrEqual(geo.listBottom + 0.5);
  });
});

describe.skipIf(!HAS_BROWSER)("two menus in the title in Chromium", () => {
  /** Share rows only from 2000: picking "percent of GDP" moves the range, so the {years} token. */
  const TITLE_ROWS = (ROWS as unknown as Array<Record<string, string>>).filter(
    (r) => !(r.measure === "share" && Number(r.year) < 2000),
  ) as unknown as TidyRow[];
  const two = (title: string): ChartSpec =>
    ({
      ...SPEC,
      title,
      annotations: undefined,
      annotation_toggles: undefined,
      controls: [
        SPEC.controls![0],
        { kind: "menu", id: "basis", label: "Basis", placement: "title", options: [{ id: "a", label: "fiscal years" }, { id: "b", label: "calendar years" }] },
        { kind: "range", id: "years", label: "Years" },
      ],
    }) as unknown as ChartSpec;
  const focused = () =>
    page.evaluate(() => ({
      name: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
      connected: !!document.activeElement?.isConnected,
    }));

  it("type in the first, Tab: its pick rewrites the subtitle, and the second keeps the focus", async () => {
    await mountAt(800, two("Receipts, {unit}, {basis}"), TITLE_ROWS);
    const second = await page.$('input[aria-label="Basis"]');
    await page.focus('input[aria-label="Unit"]');
    await page.keyboard.type("perc");
    await page.keyboard.press("Tab");
    expect(await page.$eval(".figure-subtitle", (s) => s.textContent)).toBe("Percent of GDP");
    expect(await focused()).toEqual({ name: "Basis", connected: true });
    // The same element: the title was not rebuilt.
    expect(await second!.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it("type in the first, then press the second: the press lands and opens its list", async () => {
    await mountAt(800, two("Receipts, {unit}, {basis}"), TITLE_ROWS);
    await page.focus('input[aria-label="Unit"]');
    await page.keyboard.type("perc");
    await page.click('input[aria-label="Basis"]');
    expect(await page.$eval('input[aria-label="Unit"]', (i) => (i as HTMLInputElement).value)).toBe("percent of GDP");
    expect(await focused()).toEqual({ name: "Basis", connected: true });
    expect(await page.$eval('input[aria-label="Basis"]', (i) => i.getAttribute("aria-expanded"))).toBe("true");
  });

  it("when the pick also changes the title text (the {years} token), the rebuilt title gives the focus to the second", async () => {
    await mountAt(800, two("Receipts, {unit}, {years}, {basis}"), TITLE_ROWS);
    const titleBefore = await page.$eval(".figure-title", (h) => h.textContent);
    const header = await page.$(".figure-header");
    await page.focus('input[aria-label="Unit"]');
    await page.keyboard.type("perc");
    await page.keyboard.press("Tab");
    // Rebuilt: a new header, whose title reads the new years.
    expect(await header!.evaluate((h) => h.isConnected)).toBe(false);
    expect(await page.$eval(".figure-title", (h) => h.textContent)).not.toBe(titleBefore);
    expect(await focused()).toEqual({ name: "Basis", connected: true });
  });

  it("a field in the title is as wide as its text, not its widest option", async () => {
    await mountAt(800, two("Receipts, {unit}, {basis}"), TITLE_ROWS);
    const m = await page.$eval('input[aria-label="Unit"]', (i) => {
      const input = i as HTMLInputElement;
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:inherit;letter-spacing:inherit";
      input.parentElement!.appendChild(probe);
      const widthOf = (s: string) => { probe.textContent = s; return probe.getBoundingClientRect().width; };
      const out = { field: input.getBoundingClientRect().width, text: widthOf(input.value), widest: widthOf("percent of GDP") };
      probe.remove();
      return out;
    });
    expect(m.field).toBeCloseTo(m.text, 0);
    expect(m.field).toBeLessThan(m.widest - 10);
  });
});

describe.skipIf(!HAS_BROWSER)("toggle chips beside a multi-series legend in Chromium", () => {
  for (const width of [375, 800]) {
    it(`at ${width}px the chips take the legend rows' font, weight, colour and height, on their own line above the legend`, async () => {
      await mountAt(width);
      const m = await page.evaluate(() => {
        const style = (el: Element) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { size: s.fontSize, weight: s.fontWeight, family: s.fontFamily, lineHeight: s.lineHeight, height: r.height, top: r.top, bottom: r.bottom, left: r.left };
        };
        const legend = [...document.querySelectorAll(".figure-legend-slot .tbl-legend-item")].map((el) => ({
          ...style(el),
          color: getComputedStyle(el).color,
          label: el.textContent,
          swatchLeft: el.querySelector(".tbl-legend-swatch")!.getBoundingClientRect().left,
        }));
        const chips = [...document.querySelectorAll(".tbl-toggle")].map((el) => {
          const label = el.querySelector(".tbl-toggle-label")!;
          const cs = getComputedStyle(el);
          return {
            ...style(el),
            on: el.getAttribute("aria-checked") === "true",
            color: getComputedStyle(label).color,
            border: cs.borderTopWidth,
            borderStyle: cs.borderTopStyle,
            swatchLeft: el.querySelector(".tbl-toggle-swatch")!.getBoundingClientRect().left,
            swatch: !!el.querySelector(".tbl-toggle-swatch svg"),
          };
        });
        const selectors = [...document.querySelectorAll(".figure-controls .inline-select")].map(style);
        const muted = getComputedStyle(document.querySelector(".figure-control-label")!).color;
        return { legend, chips, selectors, muted };
      });
      // A legend of two series rows, and nothing toggled among them.
      expect(m.legend.map((l) => l.label)).toEqual(["Individual", "Corporate"]);
      const row = m.legend[0]!;
      expect(m.chips).toHaveLength(2);
      for (const c of m.chips) {
        expect(c.size).toBe(row.size);
        expect(c.weight).toBe(row.weight);
        expect(c.family).toBe(row.family);
        expect(c.lineHeight).toBe(row.lineHeight);
        expect(c.height).toBeCloseTo(row.height, 1);
        // Still a control: a light 1px border and the switch's swatch.
        expect(c.border).toBe("1px");
        expect(c.swatch).toBe(true);
        // Its swatch sits where a legend row's does, from its own left edge.
        expect(c.swatchLeft - c.left).toBeCloseTo(row.swatchLeft - row.left, 1);
      }
      const [on, off] = m.chips;
      expect(on!.on).toBe(true);
      expect(on!.color).toBe(row.color);
      expect(on!.borderStyle).toBe("solid");
      // Off: dashed and muted.
      expect(off!.on).toBe(false);
      expect(off!.borderStyle).toBe("dashed");
      expect(off!.color).toBe(m.muted);
      // Their own line: below every selector, above the legend.
      const selectorsBottom = Math.max(...m.selectors.map((s) => s.bottom));
      for (const c of m.chips) {
        expect(c.top).toBeGreaterThanOrEqual(selectorsBottom);
        expect(c.bottom).toBeLessThanOrEqual(row.top);
      }
    });
  }
});
