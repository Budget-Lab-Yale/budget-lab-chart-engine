// The browser bundles have ONE definition, scripts/browser-bundles.mjs: scripts/build.mjs ships each
// (minified) and test/setup/global-build.ts builds the copies the bundle tests read from the same
// entry and global. This pins the list itself, so dropping a bundle or pointing it at the wrong entry
// or global fails here rather than passing every bundle test against a build that no longer ships.
import { describe, expect, it } from "vitest";
import { BROWSER_BUNDLES } from "../scripts/browser-bundles.mjs";

describe("BROWSER_BUNDLES", () => {
  it("holds exactly live.js and validate.js, with their entries and globals", () => {
    expect(BROWSER_BUNDLES).toEqual([
      { entry: "src/embed/standalone-entry.ts", globalName: "BudgetLabChart", outfile: "dist/embed/live.js" },
      { entry: "src/embed/validate-entry.ts", globalName: "BudgetLabValidate", outfile: "dist/embed/validate.js" },
    ]);
  });
});
