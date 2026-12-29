// A blank pane title beside a real one, and a category label its author broke, in real Chromium with the
// embedded Figtree: the panes of a row start level, live and in the PNG export, and the hover echo of a
// broken label lies on it line for line.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { FIGTREE_FONT_FACE } from "../src/embed/assets";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const LONG = "A long pane title that has to wrap onto a second line when the pane is as narrow as it is here";
const rows = (panes: string[], cats = ["One", "Two", "Three"]) => panes.flatMap((p) => cats.map((g, i) => ({ g, p, v: String(12 + 3 * i) })));
const figure = (titles: Record<string, string>, extra: Record<string, unknown> = {}, sm: Record<string, unknown> = { columns: 2 }) => ({
  chartType: "bar", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "g", facet: "p", value: "v" },
  small_multiples: { ...sm, pane_titles: titles }, ...extra,
});

let browser: Browser;
beforeAll(async () => {
  if (HAS_BROWSER) browser = await launchBrowser();
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

async function mounted<T>(spec: unknown, data: unknown, width: number, use: (page: Page) => Promise<T>): Promise<T> {
  const page = await browser.newPage({ viewport: { width: width + 40, height: 900 } });
  try {
    await page.setContent(
      `<!doctype html><html><head><style>${FIGTREE_FONT_FACE} ${CHART_CSS}</style></head><body style="margin:0;background:#fff">` +
        `<div id="chart" style="width:${width}px"></div><script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
      { waitUntil: "load" },
    );
    await page.evaluate(() => Promise.all([document.fonts.load("600 13px Figtree"), document.fonts.load("500 10.5px Figtree")]));
    await page.evaluate(([spec, rows]) => (window as any).BudgetLabExport.mountChart(document.getElementById("chart"), { spec, rows }), [spec, data] as const);
    return await use(page);
  } finally {
    await page.close();
  }
}

/** Each pane's plot top: live below the grid's top, in the export down the image. */
const tops = (spec: unknown, data: unknown, width = 728): Promise<{ live: number[]; png: number[] }> =>
  mounted(spec, data, width, (page) =>
    page.evaluate(([spec, rows]) => {
      const grid = document.querySelector(".figure-grid")!;
      const t0 = grid.getBoundingClientRect().top;
      const live = [...grid.querySelectorAll(".figure-pane")].map((p) => p.querySelector("svg")!.getBoundingClientRect().top - t0);
      const svg = (window as any).BudgetLabExport.buildExportSvg(spec, rows) as SVGSVGElement;
      const png = [...svg.children].filter((s) => s.tagName === "svg" && (s as SVGSVGElement).dataset.marginLeft).map((s) => Number(s.getAttribute("y")));
      return { live, png };
    }, [spec, data] as const),
  );

describe.skipIf(!HAS_BROWSER)("a blank pane title", () => {
  const level = (ys: number[]): void => ys.forEach((y) => expect(y).toBeCloseTo(ys[0]!, 1));

  for (const [name, blank] of [["empty", ""], ["white space only", " \t\n "]] as const) {
    it(`${name}: takes the height of the real title beside it`, async () => {
      for (const sm of [{ columns: 2 }, { columns: 2, mode: "per-pane" }]) {
        const both = await tops(figure({ P: "Before", Q: "After" }, {}, sm), rows(["P", "Q"]));
        for (const titles of [{ P: "Before", Q: blank }, { P: blank, Q: "After" }]) {
          const one = await tops(figure(titles, {}, sm), rows(["P", "Q"]));
          expect(one.live).toHaveLength(2);
          level([...one.live, both.live[0]!]);
          level(one.png);
        }
      }
    });
  }

  it("takes the height of a wrapped title", async () => {
    const wrapped = await tops(figure({ P: LONG, Q: "" }), rows(["P", "Q"]));
    const short = await tops(figure({ P: "Before", Q: "" }), rows(["P", "Q"]));
    expect(wrapped.live[0]!).toBeGreaterThan(short.live[0]! + 10);
    level(wrapped.live);
    // Three lines are 49.5px: a height read in whole pixels leaves the blank pane half a pixel low.
    const three = await tops(figure({ P: `${LONG}, and longer still, so that it runs on over a third line of the narrow pane`, Q: "" }), rows(["P", "Q"]));
    expect(three.live[0]!).toBeGreaterThan(wrapped.live[0]! + 10);
    expect(Math.abs(three.live[1]! - three.live[0]!)).toBeLessThan(0.1);
    level(wrapped.png);
  });

  it("takes no room on screen when every title of its row is blank, whatever the other rows have", async () => {
    const all = await tops(figure({ P: "", Q: " " }), rows(["P", "Q"]));
    const real = await tops(figure({ P: "Before", Q: "After" }), rows(["P", "Q"]));
    expect(all.live[0]!).toBeLessThan(real.live[0]! - 12);
    level(all.live);
    const mixed = await tops(figure({ P: "Real", Q: "", R: "", S: "" }), rows(["P", "Q", "R", "S"]));
    const titled = await tops(figure({ P: "Real", Q: "x", R: "y", S: "z" }), rows(["P", "Q", "R", "S"]));
    level(mixed.live.slice(0, 2));
    level(mixed.live.slice(2));
    expect(mixed.live[0]!).toBeCloseTo(titled.live[0]!, 1);
    expect(mixed.live[2]!).toBeLessThan(titled.live[2]! - 12);
  });

  it("takes no room in the PNG either when every title of its row is blank", async () => {
    for (const sm of [{ columns: 2 }, { columns: 2, mode: "per-pane" }]) {
      const all = await tops(figure({ P: "", Q: " \t" }, {}, sm), rows(["P", "Q"]));
      const real = await tops(figure({ P: "Before", Q: "After" }, {}, sm), rows(["P", "Q"]));
      expect(real.png[0]! - all.png[0]!).toBe(18);
      level(all.png);
    }
    const mixed = await tops(figure({ P: "Real", Q: "", R: "", S: "" }), rows(["P", "Q", "R", "S"]));
    const titled = await tops(figure({ P: "Real", Q: "x", R: "y", S: "z" }), rows(["P", "Q", "R", "S"]));
    expect(mixed.png.slice(0, 2)).toEqual(titled.png.slice(0, 2));
    expect(titled.png[2]! - mixed.png[2]!).toBe(18);
  }, 60_000); // a limit for a loaded machine: nothing here checks speed

  it("horizontal panes are level too", async () => {
    const { live, png } = await tops(figure({ P: "Real", Q: "" }, { orientation: "horizontal" }, {}), rows(["P", "Q"]));
    level(live);
    level(png);
  });
});

describe.skipIf(!HAS_BROWSER)("the hover echo of a category label with a line break", () => {
  const cats = ["Households\nwith children", "Single\nadults\nonly", "Retired"];
  const echo = (width: number) =>
    mounted(figure({}), rows(["P", "Q"], cats), width, async (page) => {
      const out: Array<{ axis: string[]; echo: string[]; off: number[] }> = [];
      for (let i = 0; i < cats.length; i++) {
        const bar = (await page.$$('.figure-pane:first-child g[aria-label="bar"] rect'))[i]!;
        const b = (await bar.boundingBox())!;
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.waitForSelector(".figure-pane:first-child .tbl-coord-axis-label-text");
        out.push(
          await page.evaluate((i) => {
            const pane = document.querySelector(".figure-pane")!;
            const label = [...pane.querySelectorAll("svg text")].filter((t) => t.closest(".tbl-cat-label"))[i]!;
            const spans = label.querySelector("tspan") ? [...label.querySelectorAll("tspan")] : [label];
            const lines = [...pane.querySelectorAll(".tbl-coord-axis-label-text")];
            const mid = (e: Element): [number, number] => { const r = e.getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; };
            // The middle of the whole label against the middle of the echo's lines, across and down.
            const all = (k: 0 | 1): number => (Math.min(...lines.map((e) => mid(e)[k])) + Math.max(...lines.map((e) => mid(e)[k]))) / 2;
            return {
              axis: spans.map((e) => e.textContent!), echo: lines.map((e) => e.textContent!),
              off: [all(0) - mid(label)[0], all(1) - mid(label)[1]],
            };
          }, i),
        );
      }
      return out;
    });

  it("reads as the label does and lies on it", async () => {
    const got = await echo(900);
    expect(got.map((g) => g.echo)).toEqual(cats.map((c) => c.split("\n")));
    for (const g of got) {
      expect(g.echo).toEqual(g.axis);
      g.off.forEach((d) => expect(Math.abs(d)).toBeLessThan(1.5));
    }
  });

  it("reads and lies as a tilted label does", async () => {
    const got = await echo(530);
    expect(got.map((g) => g.axis)).toEqual(got.map((g) => g.echo));
    expect(got[0]!.echo).toEqual(["Households", "with children"]);
    for (const g of got) g.off.forEach((d) => expect(Math.abs(d)).toBeLessThan(1.5));
  });
});
