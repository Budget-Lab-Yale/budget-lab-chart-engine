// Types for scripts/browser-bundles.mjs (tsconfig has allowJs off), so TS tests can import it.
export interface BrowserBundle {
  /** Entry module, relative to the repo root. */
  entry: string;
  /** The IIFE's global name. */
  globalName: string;
  /** Where scripts/build.mjs writes it, relative to the repo root. */
  outfile: string;
}
export declare const BROWSER_BUNDLES: readonly BrowserBundle[];
