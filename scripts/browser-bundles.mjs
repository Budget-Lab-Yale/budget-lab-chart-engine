// The self-contained browser IIFE bundles, defined once. scripts/build.mjs ships each one (minified)
// and test/setup/global-build.ts builds the copies the bundle tests read from the same entry and
// global (unminified), so the tests cannot drift from what ships. Paths are relative to the repo root.
// test/browser-bundles.test.ts pins this list.
export const BROWSER_BUNDLES = [
  // The engine + all vendored Plot/D3, so a standalone page needs no network request for JS.
  // The entry sets globalThis.BudgetLabChart = { mountChart, buildExportSvg, ... }.
  { entry: "src/embed/standalone-entry.ts", globalName: "BudgetLabChart", outfile: "dist/embed/live.js" },
  // validateChart / validateTableSpec / validateTableData under their own global, so they load in
  // either order with live.js (whose IIFE reassigns `BudgetLabChart` whole) and stay out of the
  // bundle every tool and published page loads.
  { entry: "src/embed/validate-entry.ts", globalName: "BudgetLabValidate", outfile: "dist/embed/validate.js" },
];
