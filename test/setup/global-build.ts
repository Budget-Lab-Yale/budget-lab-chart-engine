// Vitest globalSetup: build the standalone browser IIFE bundles (live and validate) once, in real Node, before
// the test pool starts. esbuild's JS API throws inside vitest's module-runner realm
// (cross-realm Uint8Array invariant), so the standalone-bundle regression test can't build
// in-process — it reads the artifact this setup writes.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const BUNDLE_PATH = fileURLToPath(new URL("../.tmp/standalone-live.js", import.meta.url));
/** esbuild's metafile for BUNDLE_PATH: which modules went into the bundle (paths relative to the repo
 *  root). test/standalone-bundle.test.ts reads it to keep Ajv's runtime compiler out of the bundle. */
export const BUNDLE_META_PATH = fileURLToPath(new URL("../.tmp/standalone-live.meta.json", import.meta.url));
/** The browser validators (src/embed/validate-entry.ts, global `BudgetLabValidate`): the same entry
 *  scripts/build.mjs ships as dist/embed/validate.js, unminified. */
export const VALIDATE_BUNDLE_PATH = fileURLToPath(new URL("../.tmp/standalone-validate.js", import.meta.url));
/** esbuild's metafile for VALIDATE_BUNDLE_PATH, read by test/standalone-bundle.test.ts like BUNDLE_META_PATH. */
export const VALIDATE_BUNDLE_META_PATH = fileURLToPath(new URL("../.tmp/standalone-validate.meta.json", import.meta.url));
/** The live mount AND the PNG export's SVG builder in one browser bundle (global `BudgetLabExport`),
 *  so a test can lay both out in the same real page, with the same fonts and text measurement. */
export const EXPORT_BUNDLE_PATH = fileURLToPath(new URL("../.tmp/live-and-export.js", import.meta.url));

export default async function setup(): Promise<void> {
  const entry = fileURLToPath(new URL("../../src/embed/standalone-entry.ts", import.meta.url));
  mkdirSync(dirname(BUNDLE_PATH), { recursive: true });
  const live = await build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    platform: "browser",
    globalName: "BudgetLabChart",
    outfile: BUNDLE_PATH,
    logLevel: "silent",
    metafile: true,
    absWorkingDir: fileURLToPath(new URL("../..", import.meta.url)),
  });
  writeFileSync(BUNDLE_META_PATH, JSON.stringify(live.metafile));
  const validate = await build({
    entryPoints: [fileURLToPath(new URL("../../src/embed/validate-entry.ts", import.meta.url))],
    bundle: true,
    format: "iife",
    platform: "browser",
    globalName: "BudgetLabValidate",
    outfile: VALIDATE_BUNDLE_PATH,
    logLevel: "silent",
    metafile: true,
    absWorkingDir: fileURLToPath(new URL("../..", import.meta.url)),
  });
  writeFileSync(VALIDATE_BUNDLE_META_PATH, JSON.stringify(validate.metafile));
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
