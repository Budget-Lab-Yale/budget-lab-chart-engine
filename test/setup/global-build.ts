// Vitest globalSetup: build the standalone browser IIFE bundles (live and validate) once, in real Node, before
// the test pool starts. esbuild's JS API throws inside vitest's module-runner realm
// (cross-realm Uint8Array invariant), so the standalone-bundle regression test can't build
// in-process — it reads the artifact this setup writes.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BROWSER_BUNDLES } from "../../scripts/browser-bundles.mjs";

export const BUNDLE_PATH = fileURLToPath(new URL("../.tmp/standalone-live.js", import.meta.url));
/** esbuild's metafile for BUNDLE_PATH: which modules went into the bundle (paths relative to the repo
 *  root). test/standalone-bundle.test.ts reads it to keep Ajv's runtime compiler out of the bundle. */
export const BUNDLE_META_PATH = fileURLToPath(new URL("../.tmp/standalone-live.meta.json", import.meta.url));
/** The browser validators (global `BudgetLabValidate`): the same entry scripts/build.mjs ships as
 *  dist/embed/validate.js, unminified. */
export const VALIDATE_BUNDLE_PATH = fileURLToPath(new URL("../.tmp/standalone-validate.js", import.meta.url));
/** esbuild's metafile for VALIDATE_BUNDLE_PATH, read by test/standalone-bundle.test.ts like BUNDLE_META_PATH. */
export const VALIDATE_BUNDLE_META_PATH = fileURLToPath(new URL("../.tmp/standalone-validate.meta.json", import.meta.url));
/** The live mount AND the PNG export's SVG builder in one browser bundle (global `BudgetLabExport`),
 *  so a test can lay both out in the same real page, with the same fonts and text measurement. */
export const EXPORT_BUNDLE_PATH = fileURLToPath(new URL("../.tmp/live-and-export.js", import.meta.url));

/** The shipped bundle scripts/build.mjs writes to `outfile` (scripts/browser-bundles.mjs), so the test
 *  copy is built from the same entry and global as the shipped one. */
function shipped(outfile: string): { entry: string; globalName: string } {
  const bundle = BROWSER_BUNDLES.find((b) => b.outfile === outfile);
  if (!bundle) throw new Error(`scripts/browser-bundles.mjs defines no bundle for ${outfile}`);
  return { entry: fileURLToPath(new URL(`../../${bundle.entry}`, import.meta.url)), globalName: bundle.globalName };
}

/** Builds the unminified test copy of a shipped browser bundle, with its esbuild metafile. */
async function buildTestCopy(shippedOutfile: string, outfile: string, metaPath: string): Promise<void> {
  const { entry, globalName } = shipped(shippedOutfile);
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    platform: "browser",
    globalName,
    outfile,
    logLevel: "silent",
    metafile: true,
    absWorkingDir: fileURLToPath(new URL("../..", import.meta.url)),
  });
  writeFileSync(metaPath, JSON.stringify(result.metafile));
}

export default async function setup(): Promise<void> {
  mkdirSync(dirname(BUNDLE_PATH), { recursive: true });
  await buildTestCopy("dist/embed/live.js", BUNDLE_PATH, BUNDLE_META_PATH);
  await buildTestCopy("dist/embed/validate.js", VALIDATE_BUNDLE_PATH, VALIDATE_BUNDLE_META_PATH);
  await build({
    entryPoints: [fileURLToPath(new URL("./live-and-export-entry.ts", import.meta.url))],
    bundle: true,
    format: "iife",
    platform: "browser",
    globalName: "BudgetLabExport",
    outfile: EXPORT_BUNDLE_PATH,
    logLevel: "silent",
  });
}
