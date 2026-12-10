// `color_scale` spec rules (top level, inside `map`, and in a menu option's `patch`). Pure and
// DOM-free; must not import src/engine/* (module-graph rule). The behaviour they protect lives in
// engine/color-scale.ts.
import { tokens } from "../theme/tokens";
import type { ChartSpec, ColorScaleSpec } from "./types";

/** The hues with a tonal scale and their Style-Guide aliases: the `series_ramp` list (schema
 *  RAMP_HUE, which test/color-scale.test.ts checks this against). Built from the tokens, not read from
 *  schema.ts, which would pull the whole schema into the validate bundle. */
const RAMP_HUES: readonly string[] = [...Object.keys(tokens.scales), ...Object.keys(tokens.aliases)];

const canonicalHue = (hue: string): string => (tokens.aliases as Record<string, string>)[hue] ?? hue;

/** A stepped scale takes 3 to 7 classes (the schema's `classes` range), so 2 to 6 explicit breaks. */
const MIN_CLASSES = 3;
const MAX_CLASSES = 7;

function scaleErrors(where: string, cs: ColorScaleSpec): string[] {
  const errors: string[] = [];
  const diverging = cs.type === "diverging";
  const unknownHue = (field: string, hue: string): void => {
    if (!RAMP_HUES.includes(hue)) errors.push(`${where}.${field}: ${JSON.stringify(hue)} is not a hue with a tonal scale (one of ${RAMP_HUES.join(", ")})`);
  };

  if (cs.hue !== undefined) {
    unknownHue("hue", cs.hue);
    if (diverging) errors.push(`${where}.hue applies to type: sequential; a diverging scale takes hues`);
  }
  if (cs.hues !== undefined) {
    cs.hues.forEach((h) => unknownHue("hues", h));
    if (!diverging) errors.push(`${where}.hues applies to type: diverging; a sequential scale takes hue`);
    else {
      const [a, b] = cs.hues.map(canonicalHue);
      if (a === b) errors.push(`${where}.hues must be two different hues (got ${JSON.stringify(cs.hues)})`);
      if (a === "grey" || b === "grey") errors.push(`${where}.hues cannot be grey: the midpoint between the two hues is grey`);
    }
  }
  if (cs.midpoint !== undefined) {
    if (!diverging) errors.push(`${where}.midpoint applies to type: diverging`);
    else if (!Number.isFinite(cs.midpoint)) errors.push(`${where}.midpoint must be a finite number`);
  }

  if (cs.breaks !== undefined && cs.classes === "continuous") {
    errors.push(`${where}.breaks applies to a stepped scale; a continuous scale (classes: continuous) blends across the values' range`);
  } else if (Array.isArray(cs.breaks)) {
    const bs = cs.breaks;
    if (!bs.every(Number.isFinite)) errors.push(`${where}.breaks must be finite numbers`);
    else if (bs.some((b, i) => i > 0 && b <= bs[i - 1]!)) errors.push(`${where}.breaks must be in ascending order, each greater than the one before (got ${JSON.stringify(bs)})`);
    const made = bs.length + 1;
    if (made < MIN_CLASSES || made > MAX_CLASSES) {
      errors.push(`${where}.breaks: ${bs.length} ${bs.length === 1 ? "break makes" : "breaks make"} ${made} classes; a scale takes ${MIN_CLASSES} to ${MAX_CLASSES} (${MIN_CLASSES - 1} to ${MAX_CLASSES - 1} breaks)`);
    } else if (typeof cs.classes === "number" && cs.classes !== made) {
      errors.push(`${where}.classes is ${cs.classes}, but ${bs.length} breaks make ${made} classes`);
    }
  }
  return errors;
}

/** Cross-field rules for every `color_scale` in the spec: top level, `map.color_scale`, and each
 *  menu option's `patch.color_scale`. Run by validateSpec after the schema check. Every error, in
 *  order; none when the spec passes. */
export function validateColorScale(spec: ChartSpec): string[] {
  const errors: string[] = [];
  if (spec.color_scale) errors.push(...scaleErrors("color_scale", spec.color_scale));
  if (spec.map?.color_scale) errors.push(...scaleErrors("map.color_scale", spec.map.color_scale));
  spec.controls?.forEach((control, ci) => {
    if (control.kind !== "menu") return;
    control.options.forEach((option, oi) => {
      const cs = option.patch?.color_scale;
      if (cs) errors.push(...scaleErrors(`controls[${ci}].options[${oi}].patch.color_scale`, cs));
    });
  });
  return errors;
}
