// `small_multiples.pane_formats`: how one pane prints its numbers, where that differs from the figure.
// A pane is drawn, probed and hovered with `paneSpec`, the figure's spec with that pane's formats in it, so
// everything that reads a format off the spec reads the pane's. The print port has the same rule.
// Pure; must not import src/engine/*.
import { horizontalPanes } from "./facet-groups";
import { ownValue } from "./own-key";
import type { ChartSpec } from "./types";

/** `spec` as the pane of facet value `pane` prints its numbers. The same object where the pane sets nothing. */
export function paneSpec(spec: ChartSpec, pane: string): ChartSpec {
  const sm = spec.small_multiples;
  const own = sm?.mode === "per-pane" && !horizontalPanes(spec) ? ownValue(sm.pane_formats, pane) : undefined;
  if (!own) return spec;
  const { valueLabels, ...formats } = own;
  const gap = spec.gap_annotation;
  return {
    ...spec,
    ...formats,
    ...(valueLabels ? { valueLabels: { ...spec.valueLabels, ...valueLabels } } : {}),
    // A gap label reads `gap_annotation.format` before `value_format`; the pane's own comes before both.
    ...(own.value_format && gap && typeof gap === "object" ? { gap_annotation: { ...gap, format: own.value_format } } : {}),
  };
}

/** Whether any pane of the figure prints its numbers its own way. */
export const hasPaneFormats = (spec: ChartSpec): boolean =>
  spec.small_multiples?.mode === "per-pane" && !horizontalPanes(spec) && Object.keys(spec.small_multiples.pane_formats ?? {}).length > 0;

/** `pane_formats` needs a value axis for each pane, and a pane gives decimals or significant digits, not both.
 *  Horizontal panes have their own error (facet-groups.ts). */
export function paneFormatsErrors(spec: ChartSpec): string[] {
  const sm = spec.small_multiples;
  if (sm?.pane_formats === undefined || horizontalPanes(spec)) return [];
  if (sm.mode !== "per-pane") {
    return [
      "small_multiples.pane_formats needs small_multiples.mode: per-pane. With mode: shared the panes share one value axis, " +
      "so they print its numbers one way. Set mode: per-pane, or remove pane_formats",
    ];
  }
  if (spec.tooltip_significant_digits == null) return [];
  return Object.entries(sm.pane_formats)
    .filter(([, f]) => f.tooltip_decimals != null)
    .map(([pane]) =>
      `tooltip_significant_digits and small_multiples.pane_formats[${JSON.stringify(pane)}].tooltip_decimals cannot both be set: give one or the other`);
}
