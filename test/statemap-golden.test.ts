// @vitest-environment jsdom
// State map goldens: the tile map at a card's width, and its PNG export frame. Data Book-shaped rows
// (returns filed by state in one year), with DC filed with Maryland, so a no-data tile and the
// legend's no-data swatch are covered.
import { describe, it, expect } from "vitest";
import { renderStatemap } from "../src/engine/marks/statemap";
import { buildExportSvg } from "../src/embed/export-png";
import { US_STATES } from "../src/engine/us-states";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ROWS = US_STATES.map((s, i) => ({
  state: s.name,
  value: s.abbr === "DC" ? "" : String(260_000 + ((i * 7919) % 51) * 211_009),
  note: s.abbr === "DC" ? "Combined with Maryland." : "",
})) as unknown as TidyRow[];
const SPEC = {
  chartType: "statemap",
  title: "Returns filed by state, 2023",
  subtitle: "Number of individual income tax returns",
  note: "Returns filed during the fiscal year.",
  source: "IRS Statistics of Income, Data Book Table 5",
  data: "returns.csv",
  map: { columns: { note: "note" } },
  thousands_separator: true,
} as unknown as ChartSpec;

describe("statemap goldens", () => {
  it("tiles at 720", async () => {
    await expect(renderStatemap(SPEC, ROWS, { width: 720, medium: "html" }).outerHTML).toMatchFileSnapshot("./fixtures/statemap-tiles.golden.svg");
  });
  it("export frame", async () => {
    await expect(buildExportSvg(SPEC, ROWS).outerHTML).toMatchFileSnapshot("./fixtures/export/statemap-tiles.golden.svg");
  });
});
