// KEEP THIS FILE IMPORT-FREE. It holds one constant, split out of `validate.ts` for a bundling
// reason that 1.22.0 retired. `validate.ts` used to compile Ajv at module scope, so importing ANY name
// from it put Ajv's schema compiler into `dist/embed/live.js` (+128 KB minified, +13 %, when
// `render-live.ts` took this set from `validate.ts`). The schema check is now precompiled
// (`src/spec/generated/`), and the validators ship in their own browser bundle,
// `dist/embed/validate.js` (`BudgetLabValidate.validateChart`), not in live.js. The split stays
// because the engine's renderer (`assemble-plot.ts`) needs only this set: importing `validate.ts`
// from the engine would pull the ~230 KB of precompiled validators back into live.js.
// `test/standalone-bundle.test.ts` ("browser bundle contents") keeps every validator module and all
// of Ajv out of live.js, and Ajv's runtime compiler, which needs `new Function`, out of validate.js.

/** Chart types whose marks are filled AREAS, and so can carry a `series_patterns` texture. A line's
 *  2px stroke and a dot's 8px disc are smaller than the 7px hatch period, so a texture there is
 *  noise rather than a channel — reject instead of rendering something illegible. */
export const FILLED_CHART_TYPES = new Set(["bar", "stacked", "area", "histogram", "waterfall"]);
