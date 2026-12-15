// `tooltip_units` and `tooltip_significant_digits`: how hover values round (engine/number-words.ts).
// Their cross-field rule; pure, and must not import src/engine/*.
import type { ChartSpec } from "./types";

/** Significant digits and decimal places are two answers to one question, so a spec gives one. */
export function hoverRoundingErrors(spec: ChartSpec): string[] {
  if (spec.tooltip_significant_digits == null || spec.tooltip_decimals == null) return [];
  return ["tooltip_significant_digits and tooltip_decimals cannot both be set: give one or the other"];
}
