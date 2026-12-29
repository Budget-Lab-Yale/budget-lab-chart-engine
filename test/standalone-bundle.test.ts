// End-to-end regression guard for the standalone HTML path. The mountChart unit tests
// import from source, so they cannot catch a packaging bug where the IIFE's `globalName`
// wrapper fails to expose the global (the exact bug that shipped once). This builds the
// full standalone HTML (buildStandaloneHtml + the real IIFE bundle + CHART_CSS) and loads
// it in jsdom with `runScripts: "dangerously"` — executing the <script> tags exactly as a
// browser would — then asserts a chart actually mounted.
//
// The IIFE bundle is produced by the globalSetup (test/setup/global-build.ts); esbuild's
// API throws inside vitest's module-runner realm, so it can't be built in-test.
import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Metafile } from "esbuild";
import { JSDOM } from "jsdom";
import { BUNDLE_PATH, BUNDLE_META_PATH, VALIDATE_BUNDLE_PATH, VALIDATE_BUNDLE_META_PATH } from "./setup/global-build";
import { dynamicCodeSites } from "./helpers/dynamic-code";
import { buildStandaloneHtml } from "../src/embed/bundle-standalone";
import {
  buildSharedStylesheet,
  runtimeAssetName,
  stylesAssetName,
} from "../src/embed/shared-assets";
import { CHART_CSS } from "../src/embed/styles";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SPEC: ChartSpec = {
  chartType: "line",
  title: "Bundle smoke",
  xAxisType: "temporal",
  series_order: ["a", "b"],
  data: "inline",
};
const ROWS: TidyRow[] = [
  { time: "2021-01-01", series: "a", value: "1" },
  { time: "2021-02-01", series: "a", value: "2" },
  { time: "2021-01-01", series: "b", value: "3" },
  { time: "2021-02-01", series: "b", value: "4" },
];

describe("standalone HTML", () => {
  it("mounts an interactive chart when its <script> tags execute (browser-equivalent)", () => {
    const liveBundleJs = readFileSync(BUNDLE_PATH, "utf8");
    const html = buildStandaloneHtml({ spec: SPEC, rows: ROWS, liveBundleJs, css: CHART_CSS, eyebrow: "Figure 1" });

    // runScripts:"dangerously" executes the inline <script> tags synchronously during parse,
    // as a browser would. External resources (the Google Fonts <link>) are not fetched.
    const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true });
    const doc = dom.window.document;

    const chart = doc.querySelector("#chart");
    expect(chart?.querySelector("svg")).toBeTruthy();
    expect(chart?.querySelectorAll(".tbl-legend .tbl-legend-item").length).toBe(2);
    // Visible line paths live inside g[aria-label="line"]; the transparent fat hit-paths
    // (.tbl-line-hitpath) are siblings appended to the svg, so scope the count to the
    // line group to exclude them.
    expect(chart?.querySelectorAll('svg g[aria-label="line"] path[data-series]').length).toBe(2);
    expect(doc.querySelector(".figure-title")?.textContent).toBe("Bundle smoke");
    // The eyebrow is supplied at embed time (baked into the bootstrap) and shown by default.
    expect(chart?.querySelector(".figure-supertitle")?.textContent).toBe("Figure 1");
  }, 60_000); // a limit for a loaded machine: nothing here checks speed

  it("hides the baked-in eyebrow when the page URL carries ?eyebrow=off", () => {
    const liveBundleJs = readFileSync(BUNDLE_PATH, "utf8");
    const html = buildStandaloneHtml({ spec: SPEC, rows: ROWS, liveBundleJs, css: CHART_CSS, eyebrow: "Figure 1" });

    const dom = new JSDOM(html, {
      url: "https://example.com/chart/?eyebrow=off",
      runScripts: "dangerously",
      pretendToBeVisual: true,
    });
    const doc = dom.window.document;
    expect(doc.querySelector("#chart svg")).toBeTruthy(); // chart still mounts
    expect(doc.querySelector(".figure-supertitle")).toBeNull();
  }, 60_000); // a limit for a loaded machine: nothing here checks speed

  it("renders no eyebrow (and emits no eyebrow bootstrap) when none is supplied", () => {
    const liveBundleJs = readFileSync(BUNDLE_PATH, "utf8");
    const html = buildStandaloneHtml({ spec: SPEC, rows: ROWS, liveBundleJs, css: CHART_CSS });
    expect(html).not.toContain("eyebrow:");

    const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true });
    expect(dom.window.document.querySelector(".figure-supertitle")).toBeNull();
  }, 60_000); // a limit for a loaded machine: nothing here checks speed

  it("neutralizes a literal </script> inside the inlined bundle", () => {
    const html = buildStandaloneHtml({
      spec: SPEC,
      rows: ROWS,
      liveBundleJs: 'var x="</script><b>pwn</b>";',
      css: "",
    });
    // The bundle's `</script` is escaped to `<\/script` (harmless in a JS string literal),
    // so it cannot prematurely close the inline <script> tag.
    expect(html).toContain('var x="<\\/script>');
    expect(html).not.toContain('var x="</script>');
  });
});

// ---------------------------------------------------------------------------
// Shared-asset mode
// ---------------------------------------------------------------------------

// The regression this guards: a page that links its runtime instead of inlining it must still
// mount, and must resolve the link RELATIVE to its own location — that is what keeps output
// working from file:// and under a /pr-preview/pr-N/ prefix. So this writes a real asset dir and
// a page two levels below it, loads the page over file://, and lets jsdom fetch the script.
describe("shared-asset HTML", () => {
  const VERSION = "9.9.9-test";

  /** Lay out <root>/embed/v1/<assets> + <root>/col/chart/index.html, return the page path. */
  function layoutSite(): { root: string; pagePath: string } {
    const root = mkdtempSync(join(tmpdir(), "tbl-shared-"));
    const assetDir = join(root, "embed", "v1");
    mkdirSync(assetDir, { recursive: true });
    writeFileSync(join(assetDir, runtimeAssetName(VERSION)), readFileSync(BUNDLE_PATH, "utf8"));
    writeFileSync(join(assetDir, stylesAssetName(VERSION)), buildSharedStylesheet(CHART_CSS));

    const pageDir = join(root, "col", "chart");
    mkdirSync(pageDir, { recursive: true });
    const html = buildStandaloneHtml({
      spec: SPEC,
      rows: ROWS,
      css: CHART_CSS,
      assets: { base: "../../embed/v1", version: VERSION },
      eyebrow: "Figure 1",
    });
    const pagePath = join(pageDir, "index.html");
    writeFileSync(pagePath, html);
    return { root, pagePath };
  }

  it("links the versioned assets and inlines neither the runtime nor the font", () => {
    const html = buildStandaloneHtml({
      spec: SPEC,
      rows: ROWS,
      css: CHART_CSS,
      assets: { base: "../../embed/v1", version: VERSION },
    });
    expect(html).toContain(`<script src="../../embed/v1/engine-${VERSION}.js"></script>`);
    expect(html).toContain(`<link rel="stylesheet" href="../../embed/v1/chart-${VERSION}.css">`);
    // The payloads that made pages 1.65 MB each: the bundle and the base64 font.
    expect(html).not.toContain("base64");
    expect(html).not.toContain(".figure-card {");
    // No separate font request — the shared stylesheet carries it (CORS blocks font files
    // on file:// pages, which is how the thumbnail screenshotter loads them).
    expect(html).not.toContain("rel=\"preload\"");
    // Still carries the only per-page content: spec + data.
    expect(html).toContain('"chartType":"line"');
    expect(html.length).toBeLessThan(20_000);
  });

  it("mounts a chart when loaded over file:// with the runtime fetched relatively", async () => {
    const { pagePath } = layoutSite();
    const dom = await JSDOM.fromFile(pagePath, {
      runScripts: "dangerously",
      resources: "usable",
      pretendToBeVisual: true,
    });
    await new Promise<void>((res) => {
      if (dom.window.document.readyState === "complete") res();
      else dom.window.addEventListener("load", () => res());
    });

    const chart = dom.window.document.querySelector("#chart");
    expect(chart?.querySelector("svg")).toBeTruthy();
    expect(chart?.querySelectorAll('svg g[aria-label="line"] path[data-series]').length).toBe(2);
    expect(dom.window.document.querySelector(".figure-title")?.textContent).toBe("Bundle smoke");
    expect(chart?.querySelector(".figure-supertitle")?.textContent).toBe("Figure 1");
  }, 20_000);

  it("refuses to build without a runtime when assets are not linked", () => {
    expect(() => buildStandaloneHtml({ spec: SPEC, rows: ROWS, css: CHART_CSS })).toThrow(
      /liveBundleJs is required/,
    );
  });
});

// A shared runtime is a separate request, so it can fail where an inlined bundle could not. The
// page must then name the figure instead of leaving a blank rectangle mid-article — and must do so
// without the stylesheet, which is a separate request and may be equally absent.
describe("shared-asset fallback when the runtime does not arrive", () => {
  const VERSION = "9.9.9-test";

  function pageWithNoAssets(): string {
    const root = mkdtempSync(join(tmpdir(), "tbl-missing-"));
    const pageDir = join(root, "col", "chart");
    mkdirSync(pageDir, { recursive: true });
    const pagePath = join(pageDir, "index.html");
    writeFileSync(
      pagePath,
      buildStandaloneHtml({
        spec: SPEC,
        rows: ROWS,
        css: CHART_CSS,
        assets: { base: "../../embed/v1", version: VERSION },
        eyebrow: "Figure 1",
      }),
    );
    return pagePath;
  }

  it("names the figure, asks for a reload, and gives a contact address", async () => {
    const dom = await JSDOM.fromFile(pageWithNoAssets(), {
      runScripts: "dangerously",
      resources: "usable",
      pretendToBeVisual: true,
    });
    await new Promise<void>((res) => {
      if (dom.window.document.readyState === "complete") res();
      else dom.window.addEventListener("load", () => res());
    });

    const chart = dom.window.document.querySelector("#chart");
    expect(chart?.textContent).toContain("Bundle smoke");
    expect(chart?.textContent).toContain("Figure 1");
    expect(chart?.textContent).toContain("An error occurred, please try reloading this page.");

    // Reloading the HOST article is the useful action for an embedded figure, so the only link is
    // the contact address — an "open this figure alone" link makes no sense mid-article.
    const link = chart?.querySelector("a");
    expect(link?.getAttribute("href")).toBe("mailto:budgetlab@yale.edu");
    expect(chart?.querySelectorAll("a").length).toBe(1);

    // Styled inline, because the stylesheet may be missing too.
    expect(chart?.querySelector("[role=note]")?.getAttribute("style")).toContain("font:");
  }, 20_000);

  it("is emitted only in shared mode — an inlined page cannot lose its runtime", () => {
    const inline = buildStandaloneHtml({
      spec: SPEC,
      rows: ROWS,
      liveBundleJs: "var BudgetLabChart={mountChart:function(){}};",
      css: CHART_CSS,
    });
    expect(inline).not.toContain("An error occurred");
    expect(inline).not.toContain("renderUnavailable");

    const shared = buildStandaloneHtml({
      spec: SPEC,
      rows: ROWS,
      css: CHART_CSS,
      assets: { base: "../../embed/v1", version: VERSION },
    });
    expect(shared).toContain("renderUnavailable");
  });
});

// ---------------------------------------------------------------------------
// Bundle contents
// ---------------------------------------------------------------------------

// The validators (`tbl-chart validate`'s, for a page that edits specs in the browser) ship in their
// own bundle, dist/embed/validate.js (global `BudgetLabValidate`), and NOT in live.js, which every
// tool and published page loads. Neither bundle may carry Ajv's runtime COMPILER: `ajv.compile`
// builds each validator with `new Function`, which the strict CSP of published pages forbids
// (AGENTS.md: no eval in shipped code). The schema checks are precompiled instead
// (scripts/gen-validators.mjs -> src/spec/generated/), and the only Ajv code validate.js may hold is
// the small `ajv/dist/runtime/*` helpers that generated code calls; live.js holds no Ajv at all.
// The leak this guards is silent: one import of `ajv` itself (or of a module that compiles at
// runtime) anywhere in either entry's graph drags the compiler in, and nothing breaks in jsdom —
// only a CSP-enforcing browser refuses the page.
//
// Size: exposing the validators on live.js (this release, before the split) grew it from 1,118,773
// to 1,406,556 bytes minified; the precompiled chart validator was 184 KB of that, the table
// validator 47 KB, validate.ts 35 KB. They now ship in validate.js instead (sizes in CHANGELOG.md).
//
// BUNDLE_PATH and VALIDATE_BUNDLE_PATH are the SAME entries scripts/build.mjs ships as
// dist/embed/live.js and dist/embed/validate.js, differing only in that the test build skips
// minification — which is why esbuild's per-module path comments are readable here. The Ajv-core
// source strings would survive a minified build too, and the metafiles name every module that went in.
describe("browser bundle contents", () => {
  it("exposes buildExportSvg on the BudgetLabChart global", () => {
    const js = readFileSync(BUNDLE_PATH, "utf8");
    const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "dangerously", pretendToBeVisual: true });
    // Execute the bundle as a <script> element, as a browser would (no eval in the repo).
    const script = dom.window.document.createElement("script");
    script.textContent = js;
    dom.window.document.body.appendChild(script);
    const api = (dom.window as unknown as { BudgetLabChart: Record<string, unknown> }).BudgetLabChart;
    expect(typeof api.mountChart).toBe("function");
    expect(typeof api.buildExportSvg).toBe("function");
  });

  const FORBIDDEN: Array<[string, string]> = [
    ["ajv/dist/compile/", "Ajv's code generator, which compiles validators with new Function"],
    ["ajv/dist/core", "Ajv's core class, which owns compile()"],
    ["strictTypes", "an Ajv core option name — present even if the path comments are stripped"],
    ["schema is invalid", "an Ajv core runtime message — likewise"],
  ];

  // [name, bundle, metafile, size floor]. The floor guards the guard: a build that silently produced
  // nothing would pass every assertion on the bundle's text. Unminified, live.js is about 1.9 MB and
  // validate.js about 0.6 MB.
  const BUNDLES: Array<[string, string, string, number]> = [
    ["live.js", BUNDLE_PATH, BUNDLE_META_PATH, 500_000],
    ["validate.js", VALIDATE_BUNDLE_PATH, VALIDATE_BUNDLE_META_PATH, 200_000],
  ];

  const metaInputs = (metaPath: string): string[] => {
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Metafile;
    return Object.keys(meta.inputs).map((p) => p.split("\\").join("/"));
  };

  it.each(BUNDLES)("%s carries no Ajv compiler", (_name, path, _metaPath, minLength) => {
    const js = readFileSync(path, "utf8");
    expect(js.length).toBeGreaterThan(minLength);
    for (const [needle, why] of FORBIDDEN) {
      expect(js.includes(needle), `bundle contains ${JSON.stringify(needle)} — ${why}`).toBe(false);
    }
  });

  it("validate.js bundles the generated validators and only Ajv's runtime helpers (esbuild metafile)", () => {
    const inputs = metaInputs(VALIDATE_BUNDLE_META_PATH);
    expect(inputs).toContain("src/spec/generated/chart-spec-validator.js");
    expect(inputs).toContain("src/spec/generated/table-spec-validator.js");
    // Where node_modules is a link to another checkout's (a git worktree), esbuild names the real file, so
    // the path climbs out first: ../../../node_modules/ajv/... Only that climb is dropped; a second Ajv
    // nested in another package's node_modules still fails below.
    const ajv = inputs.filter((p) => p.includes("node_modules/ajv/")).map((p) => p.replace(/^(?:\.\.\/)+(?=node_modules\/)/, ""));
    expect(ajv.length).toBeGreaterThan(0);
    expect(ajv.filter((p) => !p.startsWith("node_modules/ajv/dist/runtime/")), "Ajv modules outside dist/runtime").toEqual([]);
    expect(inputs.filter((p) => p.includes("ajv/dist/compile"))).toEqual([]);
  });

  it("live.js carries no validator module and no Ajv at all (esbuild metafile)", () => {
    const inputs = metaInputs(BUNDLE_META_PATH);
    // Guard the guard: the metafile is the live bundle's, with the engine in it.
    expect(inputs).toContain("src/engine/render-live.ts");
    expect(inputs.filter((p) => p.startsWith("src/spec/generated/")), "precompiled validators").toEqual([]);
    expect(inputs.filter((p) => p.includes("node_modules/ajv/")), "Ajv modules").toEqual([]);
  });

  it.each(BUNDLES)("%s: the bundle's own code has no new Function or eval( (metafile inputs, src/engine/vendor/ excluded)", (_name, _path, metaPath) => {
    const inputs = metaInputs(metaPath).filter((p) => !p.startsWith("src/engine/vendor/"));
    expect(inputs.length).toBeGreaterThan(10);
    const offenders = inputs.flatMap((p) => {
      const sf = ts.createSourceFile(p, readFileSync(join(ROOT, p), "utf8"), ts.ScriptTarget.Latest, true);
      return dynamicCodeSites(sf).map((h) => `${p}: ${h}`);
    });
    expect(offenders).toEqual([]);
  });
});
