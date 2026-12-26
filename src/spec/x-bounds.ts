// The pinned `xAxisPolicy.min` / `max` of a numeric x-axis, and what lies past them. The bounds are
// hard (engine/x-adapter.ts resolves the domain without folding anything in), so everything the
// engine would draw or hover at an x past one is dropped or clamped here instead of painting into
// the margin: reference markers, point callouts, bands, the area veil, and the line crosshair's
// snap targets. Every helper is the identity (or false) when no bound is pinned, which is what keeps
// a spec without one byte-identical.
import type { ChartSpec, XAxisPolicy } from "./types";

/** `policy` as a chart with a numeric x reads it: its bounds are numbers. Only a timeline takes text
 *  there (validateSpec), and it has its own reader (spec/timeline.ts timelinePin). */
export const numericXPolicy = (policy: XAxisPolicy | undefined): NumericXPolicy | undefined => policy as NumericXPolicy | undefined;
type NumericXPolicy = Omit<XAxisPolicy, "min" | "max"> & { min?: number; max?: number };

/** The pinned x bounds, an open end as ±Infinity; null when neither is set, or the axis is not one
 *  the bounds apply to (numeric x, not a histogram, whose x is its bin edges). */
export function pinnedXBounds(spec: ChartSpec): { min: number; max: number } | null {
  if (spec.xAxisType !== "numeric" || spec.chartType === "histogram") return null;
  const { min, max } = numericXPolicy(spec.xAxisPolicy) ?? {};
  if (min == null && max == null) return null;
  return { min: min ?? -Infinity, max: max ?? Infinity };
}

/** Whether the numeric x `x` (a raw cell or marker string, or a parsed number) lies strictly past a
 *  pinned bound. A value on the bound is inside. False with no bound pinned, and for a value that
 *  does not parse. */
export function xPastPinnedBound(spec: ChartSpec, x: unknown): boolean {
  const b = pinnedXBounds(spec);
  if (!b) return false;
  const v = typeof x === "number" ? x : Number(x);
  return v < b.min || v > b.max;
}

/** An x span `[a, b]` cut to the pinned bounds: null when it lies wholly past one, else its ends
 *  clamped into them (ascending). Returns `[a, b]` untouched when no bound is pinned. */
export function clampSpanToPinnedX(spec: ChartSpec, a: number, b: number): [number, number] | null {
  const bounds = pinnedXBounds(spec);
  if (!bounds) return [a, b];
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (hi < bounds.min || lo > bounds.max) return null;
  return [Math.max(lo, bounds.min), Math.min(hi, bounds.max)];
}
