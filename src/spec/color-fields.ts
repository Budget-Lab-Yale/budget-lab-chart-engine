// Every field of a chart spec that takes a colour. Kept apart from ./validate, which brings Ajv with it: the live
// chart reads the list too, for its console warnings.
import { needsPageColorWarning } from "./color-ref";
import type { ChartSpec } from "./types";

/** Each colour a spec sets, or may set, named as its author wrote the field. `barStack.mono.base` is a hue's name, not
 *  a colour, and is not here. */
export function colorFields(spec: ChartSpec): Array<[where: string, value: unknown]> {
  const out: Array<[string, unknown]> = [];
  const add = (where: string, value: unknown): void => void out.push([where, value]);
  const addColors = (where: string, list: ReadonlyArray<{ color?: string }> | undefined): void => {
    (list ?? []).forEach((e, i) => add(`${where}[${i}].color`, e.color));
  };

  for (const [k, v] of Object.entries(spec.series_colors ?? {})) add(`series_colors[${JSON.stringify(k)}]`, v);
  for (const [k, v] of Object.entries(spec.category_colors ?? {})) add(`category_colors[${JSON.stringify(k)}]`, v);
  add("bar_color", spec.bar_color);
  addColors("series_groups", spec.series_groups);

  // Only the LIVE annotation source is listed. The unified `annotations` block wins PER FIELD over
  // the legacy axis policy (resolveAnnotations), and whichever loses is never painted — rejecting a
  // color there would fail a spec that renders correctly today.
  const ann = spec.annotations;
  addColors(ann?.xAxis ? "annotations.xAxis" : "xAxisPolicy.markers", ann?.xAxis ?? spec.xAxisPolicy?.markers);
  addColors(ann?.bands ? "annotations.bands" : "xAxisPolicy.bands", ann?.bands ?? spec.xAxisPolicy?.bands);
  addColors(ann?.yAxis ? "annotations.yAxis" : "yAxisPolicy.markers", ann?.yAxis ?? spec.yAxisPolicy?.markers);
  addColors("annotations.points", ann?.points);
  addColors("shading", spec.shading);
  addColors("rug.tracks", spec.rug?.tracks);
  addColors("overlays", spec.overlays);

  for (const [key, selector] of Object.entries(spec.title_selectors ?? {})) {
    addColors(`title_selectors.${key}.options`, selector.options);
  }

  add("waterfall.colors.increase", spec.waterfall?.colors?.increase);
  add("waterfall.colors.decrease", spec.waterfall?.colors?.decrease);
  add("waterfall.colors.total", spec.waterfall?.colors?.total);
  add("waterfall.connectorColor", spec.waterfall?.connectorColor);
  add("connector.color", spec.connector?.color);
  return out;
}

/** A warning for each colour that only the page can work out, which the PNG export and print lose. */
export const colorWarnings = (spec: ChartSpec): string[] =>
  colorFields(spec).flatMap(([where, value]) => needsPageColorWarning(where, value) ?? []);
