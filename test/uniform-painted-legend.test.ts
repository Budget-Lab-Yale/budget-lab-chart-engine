// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { resolveHatch } from "../src/engine/hatch";

// Historical shape read from 5adca5d:icon.ts (rect branch, attrsOf and SVG emitters)
// and hatch.ts (ascending glyph). Do not generate expectations with today's icon emitter:
// that would accept the regression's opacity group and square corners on both sides.
function historicalKey(color: string, textured = false): string {
  const ground = `<rect x="0" y="0" width="14" height="14" rx="1" style="fill:${color}"></rect>`;
  if (!textured) return ground;
  // Only colour resolution is shared; all geometry and markup are pinned independently.
  const stroke = resolveHatch("/", color).stroke;
  return ground + `<polygon points="0,9.757359312880714 9.757359312880714,0 14,0 14,4.242640687119286 4.242640687119286,14 0,14" style="fill:${stroke}"></polygon>`;
}

function expectHistoricalKeys(spec: ChartSpec, rows: TidyRow[], expected: string[]): void {
  const host = document.createElement("div");
  const unmount = mountChart(host, { spec, rows, width: 900 });
  try {
    expect([...host.querySelectorAll(".tbl-legend-swatch svg")].map(e => e.innerHTML)).toEqual(expected);
    expect([...buildExportSvg(spec, rows).querySelectorAll(".tbl-icon")].map(e => e.innerHTML)).toEqual(expected);
  } finally {
    unmount();
  }
}

describe("uniform keys retain 5adca5d markup", () => {
  it("two histogram panes with One textured and Two plain keep opaque rounded keys", () => {
    const spec: ChartSpec = {
      chartType: "histogram", title: "Uniform histogram", data: "d.csv", xAxisType: "numeric",
      columns: { x: "time", value: "value", series: "series", facet: "f" },
      histogram: { binWidth: 10, domain: [0, 20] }, small_multiples: { columns: 2 },
      series_patterns: { One: "/" },
    };
    const rows = ["L", "R"].flatMap(f => ["One", "Two"].map(series =>
      ({ time: "5", value: "4", series, f }))) as unknown as TidyRow[];
    expectHistoricalKeys(spec, rows, [historicalKey("#0072B2", true), historicalKey("#E69F00")]);
  });

  for (const chartType of ["bar", "histogram"] as const) {
    for (const textured of [false, true]) {
      for (const panes of [1, 2]) {
        it(`ordinary series: ${chartType}, texture=${textured}, panes=${panes}`, () => {
          const spec: ChartSpec = {
            chartType, title: "Uniform series keys", data: "d.csv",
            xAxisType: chartType === "histogram" ? "numeric" : "categorical",
            columns: { x: "time", value: "value", series: "series", ...(panes === 2 ? { facet: "f" } : {}) },
            ...(chartType === "histogram" ? { histogram: { binWidth: 10, domain: [0, 20] } } : {}),
            ...(panes === 2 ? { small_multiples: { columns: 2 } } : {}),
            ...(textured ? { series_patterns: { One: "/" } } : {}),
          };
          // Two series produce ordinary rows: forcing a lone row through series_groups
          // would change its palette colour and discard its hatch in collapseGroups.
          const rows = Array.from({ length: panes }, (_, i) => ["One", "Two"].map(series => ({
            time: chartType === "histogram" ? "5" : "A", value: "4", series, f: String(i),
          }))).flat() as unknown as TidyRow[];
          expectHistoricalKeys(spec, rows, [historicalKey("#0072B2", textured), historicalKey("#E69F00")]);
        });

        for (const barColor of [undefined, "#663399", "rgba(0,0,255,0.3)", "none", "currentColor"]) {
          it(`group row: ${chartType}, texture=${textured}, panes=${panes}, fill=${barColor ?? "default"}`, () => {
            const spec: ChartSpec = {
              chartType, title: "Uniform key", data: "d.csv",
              xAxisType: chartType === "histogram" ? "numeric" : "categorical",
              columns: { x: "time", value: "value", series: "series", ...(panes === 2 ? { facet: "f" } : {}) },
              ...(chartType === "histogram" ? { histogram: { binWidth: 10, domain: [0, 20] } } : {}),
              ...(panes === 2 ? { small_multiples: { columns: 2 } } : {}),
              ...(textured ? { series_patterns: { One: "/" } } : {}),
              ...(barColor ? { bar_color: barColor } : {}),
              series_groups: [{ label: "One", series: ["One"] }],
            };
            const rows = Array.from({ length: panes }, (_, i) => ({
              time: chartType === "histogram" ? "5" : "A", value: "4", series: "One", f: String(i),
            })) as unknown as TidyRow[];
            // 5adca5d:color-map.ts defaults group members to annotationDim (#BBBBBB).
            // assemble-plot.ts / series-key.ts: unfilled marks supply no paint;
            // currentColor takes page ink, but textures take the group ground.
            // legend-items.ts:collapseGroups takes first.color and omits its hatch.
            const color = !barColor || barColor === "none" || (textured && barColor === "currentColor")
              ? "#BBBBBB" : barColor === "currentColor" ? "#4A4A4A" : barColor;
            expectHistoricalKeys(spec, rows, [historicalKey(color)]);
          });
        }
      }
    }
  }
});
