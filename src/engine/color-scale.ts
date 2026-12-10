// The shared value-to-colour scale behind spec `color_scale` (CONFIG-SPEC "Colour scale"). PURE: no
// DOM, so a live mount, the PNG export and a legend all read the same fills. Shades come from the
// house tonal tiers through `rampScale` (the `series_ramp` machinery): a stepped scale of up to seven
// classes per hue draws tonal-tier tokens only; a continuous scale blends between the tiers in
// CIELAB, which gives engine-computed shades that are not tokens.
//
// The spec is assumed valid (spec/color-scale-spec.ts): a known hue, ascending explicit breaks.
import { tokens } from "../theme/tokens";
import { rampScale } from "./palette";
import { d3 } from "./vendor";
import type { ColorScaleSpec } from "../spec/types";

export interface ColorScale {
  /** The fill and its ink for a value; null for NaN and the infinities. */
  color(v: number): { fill: string; ink: string } | null;
  /** Stepped: the inner breaks, strictly ascending (one fewer than the classes). Continuous: []. */
  breaks: number[];
  /** Stepped: one per class, lowest first; a class runs from its lower break (inclusive) to the next
   *  (exclusive). Continuous: the anchor stops (`from` = `to` = the stop's value), two, or three
   *  for a diverging scale. Stepped only: `min` / `max`, the smallest and largest value that falls in
   *  the class, absent for a class no value falls in. */
  steps: { fill: string; ink: string; from: number; to: number; min?: number; max?: number }[];
  /** True when the breaks are the spec's own list rather than computed (`quantile` / `equal`). */
  explicitBreaks: boolean;
  continuous: boolean;
  /** The values' extent; a diverging scale's is symmetric about the midpoint. */
  domain: [number, number];
  /** Diverging only. */
  midpoint?: number;
  /** A shape with no value: a pale fill drawn with a dashed outline. */
  noData: { fill: string; stroke: string; ink: string };
}

const BLACK = tokens.structural.mark_black;
const WHITE = tokens.structural.background;
/** The diverging midpoint's neutral. Lighter than every hue's tier 100, so it reads as the centre. */
const NEUTRAL = tokens.scales.grey["50"];
/** The no-data outline: 3:1 on white (WCAG non-text contrast). Not a token; engine chrome. */
const NO_DATA_STROKE = "#767676";
const NO_DATA = { fill: tokens.structural.bg_subtle, stroke: NO_DATA_STROKE, ink: tokens.structural.text_muted };

const DEFAULT_CLASSES = 5;

function luminance(hex: string): number {
  const c = d3.rgb(hex);
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** Black or white, whichever contrasts more with `fill`. Pure black or white always reaches 4.58:1
 *  on an opaque fill, so the ink clears WCAG AA's 4.5:1 on every shade. */
function inkOn(fill: string): string {
  const l = luminance(fill);
  return (1.05) / (l + 0.05) >= (l + 0.05) / 0.05 ? WHITE : BLACK;
}

const paint = (fill: string): { fill: string; ink: string } => ({ fill, ink: inkOn(fill) });

/** The colour at position `p` (0..stops.length-1) along `stops`, CIELAB-interpolated between the two
 *  stops either side, as rampScale does past seven shades. */
function along(stops: string[], p: number): string {
  const last = stops.length - 1;
  const q = Math.min(last, Math.max(0, p));
  const lo = Math.floor(q);
  if (lo === q) return stops[lo]!;
  return d3.color(d3.interpolateLab(stops[lo]!, stops[lo + 1]!)(q - lo))!.formatHex().toUpperCase();
}

/** `sorted[floor(q * n)]`: with distinct values, each of k classes split at q = j/k holds
 *  floor or ceil of n/k values. */
const quantileOf = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;

/** Strictly ascending, duplicates dropped. */
const unique = (xs: number[]): number[] => [...new Set([...xs].sort((a, b) => a - b))];

export function buildColorScale(cfg: ColorScaleSpec, values: number[]): ColorScale {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  const diverging = cfg.type === "diverging";
  const continuous = cfg.classes === "continuous";
  const n = typeof cfg.classes === "number" ? cfg.classes : DEFAULT_CLASSES;
  const explicit = Array.isArray(cfg.breaks) ? cfg.breaks : null;
  const mode = typeof cfg.breaks === "string" ? cfg.breaks : "quantile";
  const mid = cfg.midpoint ?? 0;
  const [h0, h1] = cfg.hues ?? ["amber", "blue"];
  const hue = cfg.hue ?? "blue";

  // Domain: the values' extent, symmetric about the midpoint when diverging (so one distance from the
  // midpoint is one depth of shade on either side). No values: [mid, mid] when diverging; otherwise
  // the explicit breaks' extent, else [0, 0].
  let domain: [number, number];
  const reach = finite.length ? Math.max(Math.abs(finite[0]! - mid), Math.abs(finite[finite.length - 1]! - mid)) : 0;
  if (diverging) domain = [mid - reach, mid + reach];
  else if (finite.length) domain = [finite[0]!, finite[finite.length - 1]!];
  else if (explicit) domain = [explicit[0]!, explicit[explicit.length - 1]!];
  else domain = [0, 0];

  const base = { continuous, domain, explicitBreaks: explicit != null, noData: { ...NO_DATA }, ...(diverging ? { midpoint: mid } : {}) };

  if (continuous) {
    if (diverging) {
      // Fifteen stops: hues[0] 700..100, the neutral, hues[1] 100..700; the midpoint at stop 7.
      const stops = [...rampScale(h0, 7).reverse(), NEUTRAL, ...rampScale(h1, 7)];
      const at = (v: number): string => along(stops, 7 + (reach === 0 ? 0 : ((v - mid) / reach) * 7));
      return {
        ...base,
        breaks: [],
        steps: [domain[0], mid, domain[1]].map((v) => ({ ...paint(at(v)), from: v, to: v })),
        color: (v) => (Number.isFinite(v) ? paint(at(v)) : null),
      };
    }
    const stops = rampScale(hue, 7); // tiers 100..700
    const [lo, hi] = domain;
    // All values equal: the middle of the ramp, as a one-class stepped scale draws tier 400.
    const at = (v: number): string => along(stops, (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * 6);
    return {
      ...base,
      breaks: [],
      steps: [lo, hi].map((v) => ({ ...paint(at(v)), from: v, to: v })),
      color: (v) => (Number.isFinite(v) ? paint(at(v)) : null),
    };
  }

  let breaks: number[];
  if (explicit) {
    breaks = [...explicit];
  } else if (diverging) {
    // Distances from the midpoint, split the same way on both sides and mirrored. An odd count
    // takes a neutral centre class and k classes a side; an even count k a side with the midpoint
    // as a break. Every value at the midpoint (reach 0): one neutral class.
    const dist = finite.map((v) => Math.abs(v - mid)).sort((a, b) => a - b);
    const at = (q: number): number => (mode === "equal" ? reach * q : quantileOf(dist, q));
    const k = Math.floor(n / 2);
    let out: number[];
    if (reach === 0) out = [];
    else if (n % 2 === 1) {
      // The centre class must hold every value AT the midpoint: when its quantile collapses to 0
      // (many values there), it reaches half way to the nearest value off the midpoint instead.
      const centre = at(1 / n) || dist.find((d) => d > 0)! / 2;
      out = [centre, ...Array.from({ length: k - 1 }, (_, j) => at((3 + 2 * j) / n)).filter((d) => d > centre)];
    } else {
      out = [0, ...Array.from({ length: k - 1 }, (_, j) => at((j + 1) / k))];
    }
    breaks = unique(out.flatMap((d) => [mid - d, mid + d]));
  } else {
    const [lo, hi] = domain;
    const distinct = unique(finite);
    if (mode === "quantile" && distinct.length <= n) {
      // No more distinct values than classes: each its own class.
      breaks = distinct.slice(1);
    } else {
      const raw = Array.from({ length: n - 1 }, (_, j) =>
        mode === "equal" ? lo + ((j + 1) * (hi - lo)) / n : quantileOf(finite, (j + 1) / n));
      // A break at or below the lowest value would leave the first class empty.
      breaks = unique(raw).filter((b) => b > lo);
    }
  }

  const classes = breaks.length + 1;
  let fills: string[];
  if (!diverging) {
    fills = rampScale(hue, classes);
  } else {
    // A class wholly below the midpoint takes hues[0], wholly above hues[1], darkest farthest out;
    // a class with the midpoint strictly inside takes the neutral grey.
    const side = Array.from({ length: classes }, (_, i): -1 | 0 | 1 => {
      const lower = i === 0 ? -Infinity : breaks[i - 1]!;
      const upper = i === classes - 1 ? Infinity : breaks[i]!;
      return upper <= mid ? -1 : lower >= mid ? 1 : 0;
    });
    const below = side.filter((s) => s === -1).length;
    const above = side.filter((s) => s === 1).length;
    const belowFills = below ? rampScale(h0, below).reverse() : [];
    const aboveFills = above ? rampScale(h1, above) : [];
    let bi = 0;
    let ai = 0;
    fills = side.map((s) => (s === -1 ? belowFills[bi++]! : s === 1 ? aboveFills[ai++]! : NEUTRAL));
  }

  const classOf = (v: number): number => {
    let i = 0;
    while (i < breaks.length && v >= breaks[i]!) i++;
    return i;
  };
  // `finite` is ascending, so a class's first value is its min and its last its max.
  const extent: Array<{ min?: number; max?: number }> = fills.map(() => ({}));
  for (const v of finite) {
    const e = extent[classOf(v)]!;
    e.min ??= v;
    e.max = v;
  }
  const steps = fills.map((fill, i) => ({
    ...paint(fill),
    from: i === 0 ? Math.min(domain[0], breaks[0] ?? domain[0]) : breaks[i - 1]!,
    to: i === classes - 1 ? Math.max(domain[1], breaks[classes - 2] ?? domain[1]) : breaks[i]!,
    ...extent[i],
  }));
  return {
    ...base,
    breaks,
    steps,
    color: (v) => {
      if (!Number.isFinite(v)) return null;
      const { fill, ink } = steps[classOf(v)]!;
      return { fill, ink };
    },
  };
}
