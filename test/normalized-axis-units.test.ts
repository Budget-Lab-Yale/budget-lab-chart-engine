// A 100% stack's axis is in percent: `axis_units` would divide it (20% printed as 0.02), so the two are an error.
import { describe, expect, it } from "vitest";
import { validateSpec } from "../src/spec/validate";

const errors = (extra: Record<string, unknown>): string[] =>
  validateSpec({ chartType: "stacked", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }).errors;
const panes = (pane_formats: object): object => ({ columns: { x: "c", value: "v", series: "s", facet: "m" }, small_multiples: { mode: "per-pane", pane_formats } });

describe("barStack.normalize with axis_units", () => {
  it("is an error, for the figure and for one pane", () => {
    expect(errors({ barStack: { normalize: true }, axis_units: "thousand" })).toEqual([expect.stringMatching(/^axis_units cannot be combined with barStack\.normalize/)]);
    expect(errors({ barStack: { normalize: true }, ...panes({ A: { axis_units: "thousand" }, B: { value_suffix: "%" } }) }))
      .toEqual([expect.stringMatching(/^small_multiples\.pane_formats\["A"\]\.axis_units cannot/)]);
  });
  it("each alone is valid, as is a chart that does not stack", () => {
    expect(errors({ barStack: { normalize: true } })).toEqual([]);
    expect(errors({ barStack: { normalize: false }, axis_units: "thousand" })).toEqual([]);
    expect(errors({ axis_units: "thousand" })).toEqual([]);
    expect(errors({ barStack: { normalize: true }, axis_decimals: 1 })).toEqual([]);
    expect(errors({ chartType: "bar", barStack: { normalize: true }, axis_units: "thousand" })).toEqual([]);
  });
});
