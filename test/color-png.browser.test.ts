// What the PNG export paints with a colour only the page can work out (spec/color-off-page.ts colorLostOffPage), in real
// Chromium on a page that defines the variables and the gradient: the warning must be true of every value it names, and
// of no other.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import type { Browser, Page } from "playwright";
import { EXPORT_BUNDLE_PATH } from "./setup/global-build";
import { HAS_BROWSER, launchBrowser, closeBrowser, CLOSE_HOOK_TIMEOUT_MS } from "./helpers/browser";
import { FALLBACK_FORMS, NEEDS_PAGE, RESOLVED } from "./helpers/page-colors";
import { colorLostOffPage } from "../src/spec/color-off-page";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!HAS_BROWSER) return;
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.setContent(
    `<!doctype html><html><head><style>:root{--x:#cc3333;--y:#cc3333;--r:200}</style></head><body><svg width="0" height="0"><defs>` +
      `<linearGradient id="p"><stop offset="0" stop-color="#cc3333"/></linearGradient></defs></svg><script>${readFileSync(EXPORT_BUNDLE_PATH, "utf8")}</script></body></html>`,
  );
});
afterAll(() => closeBrowser(browser), CLOSE_HOOK_TIMEOUT_MS);

/** The colours of the middle of the first bar in the PNG and on a page of its own, drawn in `color`. */
async function painted(color: string): Promise<string> {
  const { uri, at } = await page.evaluate(async (bar_color) => {
    const E = (window as unknown as { BudgetLabExport: { buildExportSvg: (s: unknown, r: unknown) => SVGSVGElement } }).BudgetLabExport;
    const spec = { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, bar_color };
    const svg = E.buildExportSvg(spec, [{ c: "A", v: "10" }, { c: "B", v: "10" }]);
    document.body.append(svg);
    const [b, o] = [svg.querySelector('g[aria-label="bar"] rect')!.getBoundingClientRect(), svg.getBoundingClientRect()];
    svg.remove();
    // As rasterize() does: the serialised SVG, loaded as an image.
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const canvas = Object.assign(document.createElement("canvas"), { width: o.width, height: o.height });
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    return { uri: canvas.toDataURL("image/png"), at: [b.x - o.x + b.width / 2, b.y - o.y + b.height / 3].map(Math.round) };
  }, color);
  const png = PNG.sync.read(Buffer.from(uri.split(",")[1]!, "base64"));
  const i = (at[1]! * png.width + at[0]!) * 4;
  return `#${[0, 1, 2].map((k) => png.data[i + k]!.toString(16).padStart(2, "0")).join("")}`;
}

describe.skipIf(!HAS_BROWSER)("the PNG's paint for a colour the page works out", () => {
  it.each(RESOLVED)("%s is painted %s", async (color, want) => expect(await painted(color)).toBe(want));
  // Grey, as the chart's text, or nothing: the white behind it.
  it.each(NEEDS_PAGE)("%s is lost", async (color) => expect(["#4a4a4a", "#ffffff"]).toContain(await painted(color)));

  it("a fallback is taken for a colour where Chromium takes it for one", async () => {
    const paints = await page.evaluate((cs) => cs.map((c) => CSS.supports("color", c)), FALLBACK_FORMS);
    expect(paints.filter(Boolean).length).toBeGreaterThan(40);
    expect(FALLBACK_FORMS.map((c) => [c, colorLostOffPage(`var(--x, ${c})`)])).toEqual(FALLBACK_FORMS.map((c, i) => [c, paints[i] ? "fallback" : "page"]));
  });
});
