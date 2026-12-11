// `tooltip_units` and `tooltip_significant_digits`: a hover value rounded to a unit word or to a
// number of significant digits ("$641.7 billion", "$1,717,857.0 million", "$642 billion"). Grouped
// by groupThousands, not the host locale, so a statemap's `{value}` callout, which this also prints,
// reads the same in the PNG export as on screen.
import type { TooltipUnit, ValueAffixes } from "../spec/types";
import { groupThousands } from "./scales";

/** The unit words, smallest first. `auto` picks among million, billion and trillion only. */
const UNIT_SIZE: Readonly<Record<Exclude<TooltipUnit, "auto">, number>> = {
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
  trillion: 1e12,
};
const AUTO_UNITS: ReadonlyArray<Exclude<TooltipUnit, "auto">> = ["million", "billion", "trillion"];

/** `a` (not negative) at `sig` significant digits, with no exponent and no decimal zeros past the
 *  last significant digit: 641.7 → "642" at 3, 1.5 → "1.50", 0.012345 → "0.0123", 999.7 → "1000".
 *  Integer digits past the significant ones are zeros (1717857 → "1720000"). 0 → "0". Built from
 *  `toExponential`'s digits rather than `toFixed`, which throws past 100 decimals (1e-100) and
 *  switches to an exponent from 1e21. */
export function significantFixed(a: number, sig: number): string {
  if (a === 0) return "0";
  const [mantissa, e] = a.toExponential(sig - 1).split("e") as [string, string];
  const digits = mantissa.replace(".", "");
  const exp = Number(e);
  if (exp >= digits.length - 1) return digits + "0".repeat(exp - digits.length + 1);
  if (exp >= 0) return `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`;
  return `0.${"0".repeat(-exp - 1)}${digits}`;
}

export interface HoverRounding {
  /** `tooltip_units`; absent: no unit word (the value as a number). */
  units?: TooltipUnit;
  /** Decimals of a value printed with a unit word: `tooltip_decimals`, else 1. */
  unitDecimals: number;
  /** Decimals of a value printed without one (`auto` below a million): `tooltip_decimals`, else 0,
   *  or a waterfall pill's running-total precision. */
  plainDecimals: number;
  /** `tooltip_significant_digits`: replaces both decimals when set. */
  significant?: number;
  /** `thousands_separator`: groups a value printed with no unit and no `tooltip_units` set. Under
   *  `tooltip_units` the digits are always grouped. */
  group: boolean;
}

/** A hover value under the rounding options. `units: "auto"`: from a million up, in the largest of
 *  million, billion and trillion it reaches, an amount that ROUNDS up to the next word reading in
 *  it ("1.0 billion", never "1,000.0 million"); below a million, its grouped digits. A fixed unit
 *  divides by it at any size and appends the word, grouping the integer part. No `units`: the
 *  number at `significant` digits, grouped under `group`. The minus sign sits before the prefix (as
 *  `applyValueAffixes` places it), and a value that rounds to zero carries none. Not finite: "—", as
 *  `formatValue`. */
export function formatHoverAmount(v: number, affixes: ValueAffixes, o: HoverRounding): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const round = (x: number, decimals: number): string =>
    o.significant != null ? significantFixed(x, o.significant) : x.toFixed(decimals);
  const withUnit = (unit: Exclude<TooltipUnit, "auto">): string =>
    `${groupThousands(round(a / UNIT_SIZE[unit], o.unitDecimals))} ${unit}`;
  let body: string;
  if (o.units == null) {
    const s = round(a, o.plainDecimals);
    body = o.group ? groupThousands(s) : s;
  } else if (o.units !== "auto") {
    body = withUnit(o.units);
  } else {
    let i = AUTO_UNITS.length - 1;
    while (i >= 0 && a < UNIT_SIZE[AUTO_UNITS[i]!]) i--;
    const digits = i < 0 ? round(a, o.plainDecimals) : null;
    if (digits != null && Number(digits) < 1e6) {
      body = groupThousands(digits);
    } else {
      i = Math.max(i, 0);
      if (i < AUTO_UNITS.length - 1 && Number(round(a / UNIT_SIZE[AUTO_UNITS[i]!], o.unitDecimals)) >= 1000) i++;
      body = withUnit(AUTO_UNITS[i]!);
    }
  }
  const sign = v < 0 && /[1-9]/.test(body) ? "-" : "";
  return `${sign}${affixes.prefix}${body}${affixes.suffix}`;
}
