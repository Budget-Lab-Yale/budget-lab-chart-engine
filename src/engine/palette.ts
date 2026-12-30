// Categorical palette + color-name resolution, driven by the generated tokens.
//
// Slots 1-7 are the categorical base hues (in `position` order). Slots 8-14 reuse the
// derived light tier of the same hue (two tonal steps lighter), so a 9th series is a
// lighter blue, a 10th a lighter amber, etc. The light tier is computed in
// sync-theme.mjs from each hue's tonal scale — see theme/tokens.ts.
import { tokens } from "../theme/tokens";
import { TBL_COLORS, cssLower, cssTrim, hasForeignSpace, isPaletteName, withoutComments } from "../spec/color-ref";
import { resolveActiveOptionColor } from "../spec/title";
import type { ChartSpec } from "../spec/types";
import { readCssFunction } from "../spec/css-color";
import { d3 } from "./vendor";

export { TBL_COLORS };

/** CSS4 space/slash syntax (`rgb(0 0 0 / 10%)`, `hsl(0 0% 0%)`) to the comma form d3.color reads
 *  (`rgba(0, 0, 0, 0.1)`); anything else is returned as-is. */
function commaColor(color: string): string {
  const m = /^\s*(rgb|hsl)a?\(\s*([^,()]*?)\s*\)\s*$/i.exec(color);
  if (!m) return color;
  const [body, alpha] = m[2]!.split("/").map((s) => s.trim());
  const parts = body!.split(/\s+/);
  if (parts.length !== 3) return color;
  if (alpha === undefined) return `${m[1]}(${parts.join(", ")})`;
  const a = alpha.endsWith("%") ? Number(alpha.slice(0, -1)) / 100 : Number(alpha);
  return `${m[1]}a(${parts.join(", ")}, ${a})`;
}

/** A CSS colour's sRGB channels (0–255) and alpha. As d3.color reads it, the CSS4 space/slash rgb()/hsl()
 *  forms included: hex of 3, 4, 6 or 8 digits, rgb()/rgba(), hsl()/hsla() and the named colours; and
 *  every other rgb() and hsl() a browser paints, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` and `color()` (spec/css-color.ts). Null for the rest
 *  (`currentColor`, `var()`, `url()`, `color-mix()`, a relative colour or a `calc()` in any of them, a
 *  palette name). Every channel is a finite number: `transparent`, and a hex at alpha 0, are 0, 0, 0. */
export function parseCssColor(color: string): { r: number; g: number; b: number; opacity: number } | null {
  const css = cssTrim(cssLower(withoutComments(color)));
  const d = d3.color(commaColor(css))?.rgb();
  if (!css.includes("(")) {
    // d3 would also take one beside white space that CSS does not know, or with a Kelvin sign for a k.
    if (!d || /[^\x20-\x7e]/.test(css)) return null;
    return d.opacity > 0 ? { r: d.r, g: d.g, b: d.b, opacity: d.opacity } : { r: 0, g: 0, b: 0, opacity: 0 };
  }
  const own = readCssFunction(color);
  // d3's own channels where it reads the same colour, so that a drawing keeps its last digit. It does not cut a
  // channel, nor read an infinite hue.
  const same = own && d && (["r", "g", "b"] as const).every((k) => Math.abs(d[k] - own[k]) < 1e-4);
  return same ? { r: d.r, g: d.g, b: d.b, opacity: own.opacity } : own;
}

/** `body` cut at each `sep` that stands outside parentheses. */
function splitTop(body: string, sep: string): string[] {
  const out = [""];
  let depth = 0;
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) out.push("");
    else out[out.length - 1] += ch;
  }
  return out.map((s) => s.trim());
}

/** Whether a mark given this colour as its stroke or fill paints anything: not for `none`, `transparent` or an alpha of
 *  0, in every syntax the validator takes (spec/color-ref.ts isColorRef), which is more than `parseCssColor` reads.
 *  What only the page can work out (`var()`, `calc()`, `url()`) counts as painting. */
export function paints(color: string | undefined): boolean {
  if (color == null) return true;
  const v = cssTrim(cssLower(withoutComments(color)));
  // A browser drops it, as it does any other value that is not a colour.
  if (hasForeignSpace(v)) return true;
  if (v === "none" || v === "transparent") return false;
  if (/^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/.test(v)) return false;
  const [, name, body] = /^([a-z-]+)\(([^]*)\)$/.exec(v) ?? [];
  if (name == null || body == null) return true;
  const parts = splitTop(body, ",");
  if (name === "color-mix") {
    // `in <space>`, then two colours, each with a share or the rest of the other's. A share of 0 leaves a colour out.
    const mixed = parts.slice(1).map((p) => {
      const m = /^([+-]?[\d.]+)%\s+|\s+([+-]?[\d.]+)%$/.exec(p);
      return { share: m?.[1] ?? m?.[2], color: m ? p.replace(m[0], "") : p };
    });
    const left = (i: number): boolean => {
      const [own, other] = [mixed[i]!.share, mixed[1 - i]?.share];
      return own != null ? Number(own) > 0 : other == null || Number(other) < 100;
    };
    return mixed.length !== 2 || mixed.some((m, i) => left(i) && paints(m.color));
  }
  if (!/^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)$/.test(name)) return true;
  // The alpha is the fourth of a comma list, or stands after a slash.
  const alpha = parts.length > 1 ? parts[3] : splitTop(body, "/")[1];
  if (alpha == null) return true;
  return alpha !== "none" && !(Number(alpha.replace(/%$/, "")) <= 0);
}

const BASE = tokens.categorical.map((c) => c.base);
const LIGHT = tokens.categorical.map((c) => c.light);

/** N palette colors: base hues first, then the light tier of the same hues. Past slot 14 the light
 *  tier repeats, unless `extended` (spec `palette: extended`), which takes `extendedHue(0..)` there
 *  instead. Slots 1-14 are the same either way. */
export function tblColorScale(n: number, opts?: { extended?: boolean }): string[] {
  const out: string[] = [];
  const house = BASE.length + LIGHT.length;
  for (let i = 0; i < n; i++) {
    if (i < BASE.length) {
      out.push(BASE[i] as string);
    } else if (opts?.extended && i >= house) {
      out.push(extendedHue(i - house));
    } else {
      out.push(LIGHT[(i - BASE.length) % LIGHT.length] as string);
    }
  }
  return out;
}

// Extended palette (slots 15+). Engine-computed, so not palette tokens.
//
// Candidate k (0-based) is the CIE LCh colour at the house lightness and chroma (the mean L* and
// chroma of the 7 base hues) whose hue is blue's hue plus (k + 1) golden angles, formatted to hex
// (d3 clamps an out-of-gamut channel). Slot 15 + j is the j-th ACCEPTED candidate, scanning k
// upward from just past the previous accepted one:
// - SKIP RULE: a candidate within ΔE76 < 10 of any earlier slot (the 14 house colours and every
//   computed slot before it) is skipped and k advances. At these L*/chroma that admits 19 hues
//   (slots 15-33).
// - EXHAUSTION: once none of the next EXTENDED_SCAN candidates passes (first at slot 34), the skip
//   rule is dropped for good: each later slot takes the first of the next EXTENDED_SCAN candidates
//   whose hex no earlier slot uses, else candidate k itself. Hexes stay distinct, no longer 10 apart,
//   through slot 919 (the hue circle holds about 920 hexes); every scan is bounded.
// The sequence depends on nothing but the tokens, so it is built once and cached.
const GOLDEN_ANGLE = 137.508;
const EXTENDED_MIN_DE = 10;
const EXTENDED_SCAN = 360;
const EXTENDED: string[] = [];
let extendedGen: ((j: number) => void) | null = null;

function extendedGenerator(): (j: number) => void {
  const lch = BASE.map((c) => d3.lch(c));
  const L = lch.reduce((s, c) => s + c.l, 0) / lch.length;
  const C = lch.reduce((s, c) => s + c.c, 0) / lch.length;
  const h0 = lch[0]!.h;
  const labOf = (hex: string): [number, number, number] => {
    const c = d3.lab(hex);
    return [c.l, c.a, c.b];
  };
  const candidate = (k: number): string => d3.lch(L, C, (h0 + (k + 1) * GOLDEN_ANGLE) % 360).formatHex();
  const labs = [...BASE, ...LIGHT].map(labOf);
  const used = new Set([...BASE, ...LIGHT].map((c) => c.toLowerCase()));
  const farEnough = (lab: [number, number, number]): boolean =>
    labs.every((o) => Math.hypot(lab[0] - o[0], lab[1] - o[1], lab[2] - o[2]) >= EXTENDED_MIN_DE);
  let k = 0;
  let exhausted = false;
  const accept = (hex: string, at: number): void => {
    EXTENDED.push(hex);
    labs.push(labOf(hex));
    used.add(hex);
    k = at + 1;
  };
  return (j: number): void => {
    while (EXTENDED.length <= j) {
      let found = -1;
      for (let t = k; !exhausted && t < k + EXTENDED_SCAN; t++) {
        if (farEnough(labOf(candidate(t)))) { found = t; break; }
      }
      if (found < 0) {
        exhausted = true;
        found = k;
        for (let t = k; t < k + EXTENDED_SCAN; t++) {
          if (!used.has(candidate(t))) { found = t; break; }
        }
      }
      accept(candidate(found), found);
    }
  };
}

/** The colour of extended-palette slot 15 + `j` (`j` 0-based). See the rule above. */
export function extendedHue(j: number): string {
  if (!Number.isInteger(j) || j < 0) throw new RangeError(`extendedHue: j must be a non-negative integer, got ${j}`);
  extendedGen ??= extendedGenerator();
  extendedGen(j);
  return EXTENDED[j] as string;
}

// The name → hex table itself lives in spec/color-ref.ts, which the VALIDATOR also reads to reject an
// unpaintable color at load. It cannot live here: this module imports the vendored d3, and pulling
// that into the Node-only spec entry would grow it from 46 KB to ~700 KB. Re-exported so the name
// resolution below and its table still read as one module to every consumer.

/** A known color name → its hex; anything else (a raw "#hex" or unknown) is returned
 * unchanged. Undefined/empty passes through so callers can `?? fallback`. */
export function resolveColor(value: string | undefined): string | undefined {
  if (!value) return value;
  return isPaletteName(value) ? TBL_COLORS[value] : value;
}

/** The title-selector accent (`RenderOptions.accentColor`) for `selections`: the active option's
 *  colour (spec/title.ts `resolveActiveOptionColor`), palette-resolved, or `undefined` when no
 *  selector resolves one. `selections` must be fully resolved (`resolveSelections`). The one
 *  resolution behind the live chart, the live figure and the PNG export; each caller decides
 *  WHEN to call it, which is when it reads the selections. */
export function resolveAccentColor(
  spec: Pick<ChartSpec, "title_selectors" | "series_colors">,
  selections: Record<string, string>,
): string | undefined {
  if (!spec.title_selectors) return undefined;
  const raw = resolveActiveOptionColor(spec.title_selectors, selections, spec.series_colors);
  return raw ? resolveColor(raw) : undefined;
}

/** `resolveColor` with a default: the shape almost every caller wants, since a color ref is
 *  optional nearly everywhere in the spec. Relies on resolveColor's contract — a raw "#hex" or an
 *  unknown name comes back unchanged, undefined/empty comes back falsy — so this is the whole rule. */
export function resolveColorOr(value: string | undefined, fallback: string): string {
  return resolveColor(value) || fallback;
}

// Every tonal tier, LIGHTEST-first, so a positive step along the array is a step darker.
const TONAL_TIERS = ["50", "100", "200", "300", "400", "500", "600", "700"] as const;

/** Reverse lookup from a tonal-scale hex back onto its ramp: which hue family it belongs to, that
 *  family's tiers lightest-first, and this hex's index within them. Lets a caller that has only a
 *  resolved colour (the engine resolves everything to hex before it reaches the marks) step along
 *  the same hue instead of guessing in colour space — see hatch.ts `defaultHatchStroke`.
 *  Keyed upper-case; the generated tokens are upper-case hex. */
const TONAL_BY_HEX: ReadonlyMap<string, { family: string; tiers: string[]; index: number }> =
  (() => {
    const m = new Map<string, { family: string; tiers: string[]; index: number }>();
    for (const [family, scale] of Object.entries(
      tokens.scales as Record<string, Record<string, string>>,
    )) {
      const tiers = TONAL_TIERS.map((t) => scale[t]).filter((hex): hex is string => !!hex);
      tiers.forEach((hex, index) => {
        // First writer wins: a hex shared between two ramps keeps its first family, which is
        // arbitrary but deterministic.
        if (!m.has(hex.toUpperCase())) m.set(hex.toUpperCase(), { family, tiers, index });
      });
    }
    return m;
  })();

/** Which hue ramp a non-tier colour belongs to. The canonical categorical hues and their `-light`
 *  variants are NEAR-MISSES for their own tiers (`blue` is #0072B2; `blue-400` is #0070AF), so an
 *  exact-hex lookup finds nothing for exactly the colours authors name most often. `navy` and `sky`
 *  are brand blues with no ramp of their own, so they borrow blue's. Plain `grey` (#6D6D6D) is
 *  deliberately NOT mapped to the grey ramp: it predates that ramp, and mapping it would move the
 *  hatch and treemap output of every published figure that uses `grey` (test/grey-scale.test.ts). */
const FAMILY_BY_HEX: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const c of tokens.categorical) {
    m.set(c.base.toUpperCase(), c.key);
    m.set(c.light.toUpperCase(), c.key);
  }
  m.set(tokens.brand.navy.toUpperCase(), "blue");
  m.set(tokens.brand.sky.toUpperCase(), "blue");
  return m;
})();

/** A colour's position on a tonal ramp: the hue family, that family's tiers lightest-first, and the
 *  index of the tier this colour sits AT or nearest to in L*.
 *
 *  Locating by lightness rather than by exact hex is the point: it covers the tiers, the canonical
 *  hues, their `-light` variants, and the brand blues with one rule. Returns null for a colour on no
 *  ramp (a neutral, or a raw `#hex`), which callers handle perceptually instead. */
export function locateOnRamp(
  hex: string,
): { family: string; tiers: string[]; index: number } | null {
  const key = hex.toUpperCase();
  const exact = TONAL_BY_HEX.get(key);
  if (exact) return exact;
  const family = FAMILY_BY_HEX.get(key);
  if (!family) return null;
  const scale = (tokens.scales as Record<string, Record<string, string>>)[family];
  if (!scale) return null;
  // NOT guaranteed eight long: the filter drops any tier this family doesn't ship, so a returned
  // index is only meaningful against `tiers.length`, never against TONAL_TIERS. A type predicate
  // rather than the old `map(… as string).filter(Boolean)`, whose cast let that shortness reach
  // hatch.ts as an undefined colour.
  const tiers = TONAL_TIERS.map((t) => scale[t]).filter((hex): hex is string => !!hex);
  const target = lightness(hex);
  if (target == null) return null;
  let index = 0;
  for (let i = 1; i < tiers.length; i++) {
    const best = lightness(tiers[index] as string) ?? 0;
    const here = lightness(tiers[i] as string) ?? 0;
    if (Math.abs(here - target) < Math.abs(best - target)) index = i;
  }
  return { family, tiers, index };
}

/** CIE L* of a colour, or null if it doesn't parse. */
export function lightness(hex: string): number | null {
  const c = d3.color(hex);
  return c ? d3.lab(c).l : null;
}

/** Shift a colour's L* by `delta`, keeping its hue and chroma. For colours off every ramp, where
 *  there is no palette step to take. */
export function shiftLightness(hex: string, delta: number): string {
  const c = d3.color(hex);
  if (!c) return hex;
  const lab = d3.lab(c);
  const shifted = d3.lab(Math.max(0, Math.min(100, lab.l + delta)), lab.a, lab.b);
  return d3.rgb(shifted).formatHex();
}

/** The least WCAG contrast of text in a mark's colour, on white. */
const LABEL_CONTRAST = 4.5;

/** WCAG 2 contrast of an opaque #RRGGBB on white. */
function contrastOnWhite(hex: string): number {
  const { r, g, b } = d3.rgb(hex);
  const lin = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05);
}

/** The colour of text in the colour of a mark painted `color`, dark enough for a white card: the print port's
 *  `label_color` (latex-templates lua/tblchart_color.lua), step for step, so the two agree. Change both.
 *  Itself at 4.5:1 or more; a grey, the tick labels' grey; a palette colour of a hue with a ramp (the categorical
 *  hues, their light tiers, the ramp tiers, the brand navy and sky), the lightest tier of that ramp at 4.5:1; any
 *  other, the same hue with its CIELAB L lowered by 0.1 until it is, at the most of its chroma sRGB shows there.
 *  A colour that is not opaque is judged as it looks over white, and where it falls short takes the shade of that
 *  colour. One that paints nothing, or that `parseCssColor` does not read, comes back as it is. */
export function labelColor(color: string): string {
  const c = parseCssColor(color);
  if (!c || !(c.opacity > 0)) return color;
  const a = Math.min(1, c.opacity);
  const [cr, cg, cb] = [c.r, c.g, c.b].map((v) => (a === 1 ? v : Math.round(a * v + (1 - a) * 255))) as [number, number, number];
  const hex = d3.rgb(cr, cg, cb).formatHex().toUpperCase();
  if (contrastOnWhite(hex) >= LABEL_CONTRAST) return color;
  const { r, g, b } = d3.rgb(hex);
  if (r === g && g === b) return tokens.structural.text_axis;
  const ramp = locateOnRamp(hex);
  const tier = ramp?.tiers.find((t) => contrastOnWhite(t) >= LABEL_CONTRAST);
  if (tier) return tier.toUpperCase();
  const from = d3.lch(hex);
  const chroma = from.c || 0;
  const shows = (l: number, ch: number): boolean => {
    const at = d3.lch(l, ch, from.h).rgb();
    return [at.r, at.g, at.b].every((v) => v >= 0 && v <= 255);
  };
  for (let k = 1; k <= Math.floor(from.l * 10) + 1; k++) {
    const l = Math.max(0, from.l - k * 0.1);
    let ch = chroma;
    if (!shows(l, ch)) {
      let [lo, hi] = [0, chroma];
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (shows(l, mid)) lo = mid;
        else hi = mid;
      }
      ch = lo;
    }
    const out = d3.lch(l, ch, from.h).formatHex().toUpperCase();
    if (contrastOnWhite(out) >= LABEL_CONTRAST) return out;
  }
  return "#000000";
}

// The 7 usable tiers, darkest-first (skip tier 50 per spec).
const MONO_TIERS = ["700", "600", "500", "400", "300", "200", "100"] as const;

/**
 * Returns `n` hex strings from a hue's tonal scale, darkest-first (bottom-of-stack →
 * top-of-stack). Intended for monochromatic stacked bars.
 *
 * - `base` may be a canonical hue key (`blue`, `amber`, `violet`, `green`, `red`,
 *   `rose`, `russet`) or a Style-Guide alias (`purple`→violet, `pink`→rose,
 *   `yellow`→amber, `brown`→russet).
 * - Tiers 100–700 are used (tier 50 is skipped — too pale). That yields 7 usable tiers;
 *   `n` is clamped to 7 (>7 mono segments is out of spec).
 * - For `n < 7`, the darkest tiers are kept and the lightest are dropped
 *   (e.g. n=4 → tiers 700,600,500,400).
 * - Throws if `base` does not resolve to a hue with a tonal scale (the 7 categorical hues or grey).
 */
export function monoScale(base: string, n: number): string[] {
  if (!Number.isFinite(n) || n < 1) throw new RangeError(`monoScale: n must be a positive integer, got ${n}`);
  // Resolve aliases (purple → violet, etc.) the same way NAMED is built above.
  const canonical = (tokens.aliases as Record<string, string>)[base] ?? base;
  const scale = (tokens.scales as Record<string, Record<string, string>>)[canonical];
  if (!scale) {
    throw new Error(
      `monoScale: "${base}" is not a known hue. ` +
      `Expected one of: ${Object.keys(tokens.scales).join(", ")} (or a Style-Guide alias).`
    );
  }
  const count = Math.min(n, MONO_TIERS.length);
  return MONO_TIERS.slice(0, count).map((tier) => scale[tier] as string);
}

/**
 * `n` evenly spaced shades of one hue for spec `series_ramp`, LIGHTEST first: shade i sits at
 * position p = i * 6 / (n - 1) along tiers 100..700 (one series: tier 400).
 *
 * - n <= 7: the tier at round(p), so every shade is a palette token.
 * - n > 7: an integer p is that tier exactly; otherwise the CIELAB interpolation between the two
 *   tiers either side of p, as 8-bit hex — engine-computed, not a token (the same interpolation
 *   treemap-labels.ts `treemapShades` uses for its half-steps).
 * - `hue` is one of the 7 categorical hues, grey, or a Style-Guide alias; throws otherwise, as monoScale.
 */
export function rampScale(hue: string, n: number): string[] {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`rampScale: n must be a positive integer, got ${n}`);
  const canonical = (tokens.aliases as Record<string, string>)[hue] ?? hue;
  const scale = (tokens.scales as Record<string, Record<string, string>>)[canonical];
  if (!scale) throw new Error(`rampScale: "${hue}" is not a known hue`);
  const tiers = MONO_TIERS.slice().reverse().map((t) => scale[t] as string); // 100..700
  const last = tiers.length - 1;
  if (n === 1) return [tiers[3] as string];
  return Array.from({ length: n }, (_, i) => {
    const p = (i * last) / (n - 1);
    if (n <= tiers.length) return tiers[Math.round(p)] as string;
    const lo = Math.floor(p);
    if (lo === p) return tiers[lo] as string;
    return d3.color(d3.interpolateLab(tiers[lo] as string, tiers[lo + 1] as string)(p - lo))!.formatHex().toUpperCase();
  });
}
