// `tooltip_value_words`: a hover value as a readable amount ("$641.7 billion", "22.9 million",
// "95,226"). Hover text is DOM, never rasterised, but it is pinned to one grouping anyway
// (groupThousands, not the host locale) so a card reads the same on every machine.
import type { ValueAffixes } from "../spec/types";
import { groupThousands } from "./scales";

/** Largest first. No "thousand": a value under a million prints its grouped digits. */
const SCALE_WORDS: ReadonlyArray<{ size: number; word: string }> = [
  { size: 1e12, word: "trillion" },
  { size: 1e9, word: "billion" },
  { size: 1e6, word: "million" },
];

/** `|v|` at a readable scale: at least a million, the scaled amount and its word at `decimals`
 *  (default 1); under a million, the grouped digits at `decimals` (default 0). An amount that
 *  ROUNDS up to the next scale reads at that scale ("1.0 billion", never "1,000.0 million"). */
function magnitudeWords(a: number, decimals: number | undefined): string {
  let i = SCALE_WORDS.findIndex((s) => a >= s.size);
  if (i < 0) {
    const whole = a.toFixed(decimals ?? 0);
    if (Number(whole) < 1e6) return groupThousands(whole);
    i = SCALE_WORDS.length - 1;
  }
  const at = (k: number): string => (a / SCALE_WORDS[k]!.size).toFixed(decimals ?? 1);
  let s = at(i);
  if (Number(s) >= 1000 && i > 0) s = at(--i);
  return `${groupThousands(s)} ${SCALE_WORDS[i]!.word}`;
}

/** A hover value in words: `"$641.7 billion"`, `"22.9 million"`, `"95,226"`, `"-$1.2 trillion"`.
 *  The minus sign sits before the prefix (as `applyValueAffixes` places it), and an amount that
 *  rounds to zero carries none. `decimals` applies at every scale; absent, 1 from a million up and
 *  0 below. Not finite: "—", as `formatValue`.
 *
 *  The hover path (live/hover-options.ts hoverValueFormat) calls this only for a value of a million
 *  or more; a smaller one prints as it would without `tooltip_value_words`. The sub-million branch
 *  here is the function's own contract, not what a hover shows. */
export function valueWords(v: number, affixes: ValueAffixes, decimals?: number): string {
  if (!Number.isFinite(v)) return "—";
  const body = magnitudeWords(Math.abs(v), decimals);
  const sign = v < 0 && /[1-9]/.test(body) ? "-" : "";
  return `${sign}${affixes.prefix}${body}${affixes.suffix}`;
}
