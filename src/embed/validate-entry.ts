// Browser IIFE entry for dist/embed/validate.js. esbuild builds it with `format: "iife"` +
// `globalName: "BudgetLabValidate"`, so these exports become the global `BudgetLabValidate`.
//
// The validators `tbl-chart validate` runs, for a page that builds or edits specs in the browser.
// They are a bundle of their own, not part of live.js: every tool and published page loads live.js,
// and only a spec-editing page needs them. Their own global, not `BudgetLabChart`: live.js's IIFE
// assigns `var BudgetLabChart = ...` whole, so anything another script hung on it would be wiped if
// live.js loaded second. The schema checks are precompiled (src/spec/generated/), so this bundle
// carries no Ajv compiler, `eval` or `new Function` (test/standalone-bundle.test.ts).
export { validateChart } from "../spec/validate";
export { validateTableSpec, validateTableData } from "../spec/table-validate";
