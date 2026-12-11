// The outline state map in Chromium: what a real pointer hits. jsdom has no hit testing, so this is
// the live evidence that DC's visible circle, not Maryland or Virginia under it, takes the pointer at
// every scale, that an offshore label points at its state, and that a callout never takes the pointer.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { BUNDLE_PATH } from "./setup/global-build";
import { CHART_CSS } from "../src/embed/styles";
import { US_STATES } from "../src/engine/us-states";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const ROWS = US_STATES.map((s, i) => ({ state: s.name, value: String(100 + i * 10) }));
const SPEC = {
  chartType: "statemap", title: "Returns filed by state", data: "inline", tooltip_decimals: 0,
  map: { layout: "outline", labels: [{ pick: "highest" }, { pick: "lowest" }, { state: "DC", text: "{state}: {value}" }] },
};
const WIDTHS = [1000, 720, 520, 360];

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1100, height: 3200 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><style>${CHART_CSS}</style></head>` +
      `<body style="margin:0;padding:20px;background:#fff">` +
      WIDTHS.map((w) => `<div id="m${w}" style="width:${w}px"></div>`).join("") +
      `<script>${readFileSync(BUNDLE_PATH, "utf8")}</script></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate(({ spec, rows, widths }) => {
    const w = window as unknown as { BudgetLabChart: { mountChart: (el: Element, opts: unknown) => void } };
    for (const width of widths) w.BudgetLabChart.mountChart(document.getElementById(`m${width}`)!, { spec, rows, width });
  }, { spec: SPEC, rows: ROWS, widths: WIDTHS });
}, 60_000);
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** The state whose element the pointer hits at the centre of `sel` (null: none). */
const hitAtCentre = (sel: string) => page.$eval(sel, (el) => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { state: hit?.closest("[data-state]")?.getAttribute("data-state") ?? null, callout: hit?.closest(".statemap-callout") != null };
});
const card = () => page.$eval(".tbl-tooltip", (el) => ({ shown: (el as HTMLElement).style.opacity === "1", text: el.textContent }));

describe.skipIf(!HAS_BROWSER)("outline state map hit testing in Chromium", () => {
  it("the pointer at DC's circle hits DC at every width, and shows DC's card", async () => {
    for (const w of WIDTHS) {
      const dot = `#m${w} circle.statemap-dot`;
      expect(await hitAtCentre(dot), `${w}px`).toEqual({ state: "DC", callout: false });
      // And a pixel off centre in each direction, still on the circle.
      const around = await page.$eval(dot, (el) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        return [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]].map(([dx, dy]) =>
          document.elementFromPoint(cx + dx!, cy + dy!)?.closest("[data-state]")?.getAttribute("data-state") ?? null);
      });
      expect(around, `${w}px`).toEqual(["DC", "DC", "DC", "DC"]);
    }
    const box = (await (await page.$("#m720 circle.statemap-dot"))!.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    expect(await card()).toEqual({ shown: true, text: expect.stringContaining("District of Columbia") });
    await page.mouse.move(5, 5);
    expect((await card()).shown).toBe(false);
  });

  it("an offshore label points at its state", async () => {
    for (const a of ["DC", "RI", "DE", "VT"]) {
      expect(await hitAtCentre(`#m720 rect.statemap-proxy[data-state="${a}"]`)).toEqual({ state: a, callout: false });
    }
  });

  it("a callout never takes the pointer: its text and its dot hit what is beneath", async () => {
    for (const w of WIDTHS) {
      const n = await page.$$eval(`#m${w} g.statemap-callout`, (gs) => gs.length);
      expect(n).toBe(3);
      const hits = await page.$$eval(`#m${w} g.statemap-callout`, (gs) => gs.flatMap((g) => ["text", "circle"].flatMap((tag) => {
        const el = g.querySelector(tag);
        if (!el) return [];
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return [{ tag, callout: hit?.closest(".statemap-callout") != null }];
      })));
      expect(hits.length).toBeGreaterThanOrEqual(5);
      for (const h of hits) expect(h, `${w}px ${h.tag}`).toEqual({ tag: h.tag, callout: false });
    }
  });
});
