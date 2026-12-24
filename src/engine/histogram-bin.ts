// Pure, deterministic histogram binning: thresholds + aggregation + normalization. No DOM, no Plot,
// no Date.now/random. Operates on already-parsed numeric x (temporal callers pass epoch-ms and
// usually explicit `thresholds` from calendarEdges/temporal helpers).
import { minMax } from "./util";
import { atLocalMidnight } from "../spec/parse-time";
import type { HistogramConfig } from "../spec/types";

export interface BinnedRow { series: string; _x0: number; _x1: number; _y: number; _facet?: string }
export interface BinInput { series: string; x: number; weight?: number; _facet?: string }
export interface BinSpec {
  bins?: number;
  binWidth?: number;
  domain?: [number, number];
  normalize?: "none" | "proportion" | "density";
  thresholds?: number[];
}

/** The rounding error of the product `p = a * b` (Dekker's exact product, no fused multiply-add):
 *  a * b === p + productError(a, b, p) exactly, at the magnitudes used below. */
function productError(a: number, b: number, p: number): number {
  const SPLIT = 134217729; // 2^27 + 1: halves a double into two 26-bit parts
  const ca = SPLIT * a, ah = ca - (ca - a), al = a - ah;
  const cb = SPLIT * b, bh = cb - (cb - b), bl = b - bh;
  return ((ah * bh - p) + ah * bl + al * bh) + al * bl;
}

/** ln n for an integer n >= 1, to about 1e-7: n halved into [1, 2), then the atanh series. Only a
 *  2^-54 correction in `binWidthFactor` reads it, so that is far more precision than it needs. */
function approxLn(n: number): number {
  let m = n, halvings = 0;
  while (m >= 2) { m /= 2; halvings++; }
  const t = (m - 1) / (m + 1), s = t * t;
  return halvings * 0.6931471805599453
    + 2 * t * (1 + s * (1 / 3 + s * (1 / 5 + s * (1 / 7 + s * (1 / 9 + s / 11)))));
}

/** n^e for an integer n >= 1, where e is the double nearest -1/3: Freedman–Diaconis' n^(-1/3),
 *  the same double in every JavaScript engine. `Math.pow` and `Math.cbrt` are not: the standard
 *  leaves their last bit to the implementation, and one bit moves the count wherever the quotient
 *  sits on a whole number. So this uses only + - * /, which IEEE 754 rounds one way everywhere. **Do
 *  not swap in a Math function.**
 *
 *  Newton's iteration lands within a few ulps of the cube root's reciprocal; the last step adds the
 *  residual measured in twice the working precision, which leaves the exactly rounded value (checked
 *  against 45-digit arithmetic for every n to 100,000). e is 2^-54 / 3 above -1/3, which is what the
 *  `approxLn` term is for. Keeping e, not a true -1/3, keeps the counts `Math.pow(n, -1 / 3)` gave;
 *  it also errs on the wide side, so a quotient that is mathematically whole is not pushed over. */
export function binWidthFactor(n: number): number {
  let y = 1;
  while (n * y * y * y > 2) y /= 2;
  for (let i = 0; i < 8; i++) y += (y * (1 - n * y * y * y)) / 3;
  const y2 = y * y, y2e = productError(y, y, y2);
  const y3 = y2 * y, y3e = productError(y2, y, y3) + y2e * y;
  const c = n * y3, ce = productError(n, y3, c) + n * y3e;
  const residual = (1 - c) - ce;
  return y + (y * (residual + approxLn(n) / 18014398509481984)) / 3; // 2^54
}

/** Sturges' ceil(log2 n) + 1 for an integer n >= 1, by doubling: exact, where `Math.log2` may miss a
 *  power of two by a bit. */
function sturgesBinCount(n: number): number {
  let count = 1;
  for (let reach = 1; reach < n; reach *= 2) count++;
  return count;
}

/** Freedman–Diaconis bin count; falls back to Sturges when the IQR is 0. */
function autoBinCount(values: number[]): number {
  const n = values.length;
  if (n < 2) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
  };
  const iqr = q(0.75) - q(0.25);
  const min = sorted[0]!, max = sorted[sorted.length - 1]!;
  if (iqr <= 0) return sturgesBinCount(n);
  const width = 2 * iqr * binWidthFactor(n);
  return Math.max(1, Math.ceil((max - min) / width));
}

export function computeThresholds(values: number[], spec: BinSpec): number[] {
  if (spec.thresholds && spec.thresholds.length >= 2) return spec.thresholds;
  let [min, max] = spec.domain ?? minMax(values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
  if (max <= min) return [min, min + 1]; // zero-range → single unit bin
  const width = spec.binWidth != null && spec.binWidth > 0
    ? spec.binWidth
    : (max - min) / (spec.bins && spec.bins > 0 ? spec.bins : autoBinCount(values));
  // Accumulated `e` can land a few ulps short of max. At magnitudes of 1e7 and up (epoch ms, dollar
  // microdata) a fixed 1e-9 tolerance counted that as one more edge, a sliver bin that swallowed the
  // max. The tolerance bounds the rounding error the loop can accumulate: each add, and the width's
  // own rounding, is off by at most half an ulp of the magnitude, so `steps` adds stay within
  // about 1.5 ulps per step, and 4 leaves margin. A real short final bin longer than that is kept.
  // Capped at half a bin, so it can never remove more than the one edge nearest max, even where
  // the bins are only a few ulps wide. Never tighter than the old 1e-9, so the edges are always the
  // old loop's minus its slivers. `min` is pushed unconditionally: a domain no wider than the
  // tolerance would otherwise leave `[max]` alone, which is not a set of thresholds.
  const steps = Math.ceil((max - min) / width);
  const roundingBound = steps * 4 * Number.EPSILON * Math.max(Math.abs(min), Math.abs(max));
  const tol = Math.max(1e-9, Math.min(roundingBound, width / 2));
  const stop = max - tol;
  const edges: number[] = [min];
  for (let e = min + width; e < stop; e += width) edges.push(e);
  edges.push(max); // always close on max (final bin may be short)
  return edges;
}

/** Index of the bin for x: half-open [t[i], t[i+1]); the last bin is closed on max. */
function binIndex(x: number, t: number[]): number {
  if (x < t[0]! || x > t[t.length - 1]!) return -1;
  if (x === t[t.length - 1]!) return t.length - 2; // closed last bin
  let lo = 0, hi = t.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (x < t[mid]!) hi = mid; else lo = mid; }
  return lo;
}

const DAY_MS = 86400000;

/** Calendar-boundary edges spanning [startMs, endMs], inclusive of a trailing edge past endMs, in
 *  LOCAL time: the basis `parseDate` reads the data in (local midnight) and the temporal axis ticks
 *  in. UTC floors put a boundary-day observation east of UTC in the previous period (Tokyo binned
 *  2020-01-01 as 2019). Day and week steps are calendar steps, not fixed ms, so edges stay on
 *  local midnight across a DST change. Under UTC both bases agree, so UTC output is unchanged. */
export function calendarEdges(
  startMs: number, endMs: number,
  interval: "day" | "week" | "month" | "quarter" | "year",
): number[] {
  const at = (y: number, m: number, d: number): number => atLocalMidnight(y, m, d).getTime();
  const floor = (ms: number): number => {
    const d = new Date(ms);
    const y = d.getFullYear(), m = d.getMonth();
    if (interval === "day") return at(y, m, d.getDate());
    if (interval === "week") return at(y, m, d.getDate() - d.getDay());
    if (interval === "month") return at(y, m, 1);
    if (interval === "quarter") return at(y, Math.floor(m / 3) * 3, 1);
    return at(y, 0, 1); // year
  };
  const next = (ms: number): number => {
    const d = new Date(ms);
    const y = d.getFullYear(), m = d.getMonth();
    if (interval === "day") return at(y, m, d.getDate() + 1);
    if (interval === "week") return at(y, m, d.getDate() + 7);
    if (interval === "month") return at(y, m + 1, 1);
    if (interval === "quarter") return at(y, m + 3, 1);
    return at(y + 1, 0, 1);
  };
  const edges: number[] = [];
  let e = floor(startMs);
  edges.push(e);
  while (e <= endMs) { e = next(e); edges.push(e); }
  return edges;
}

/** Thresholds for a temporal axis. `binWidth` may be a calendar interval name, a day count, or
 *  undefined (then `bins`, then auto by day-count). */
export function temporalThresholds(
  valuesMs: number[], binWidth: number | string | undefined, bins: number | undefined,
  domain: [number, number] | undefined,
): number[] {
  const [min, max] = domain ?? minMax(valuesMs);
  if (typeof binWidth === "string") {
    if (["day", "week", "month", "quarter", "year"].includes(binWidth)) {
      return calendarEdges(min, max, binWidth as "day");
    }
    const days = Number(binWidth);
    if (Number.isFinite(days) && days > 0) return computeThresholds(valuesMs, { binWidth: days * DAY_MS, domain: [min, max] });
  }
  if (typeof binWidth === "number" && binWidth > 0) return computeThresholds(valuesMs, { binWidth: binWidth * DAY_MS, domain: [min, max] });
  return computeThresholds(valuesMs, { bins, domain: [min, max] });
}

/** The bin thresholds of raw histogram x values under `histogram`'s bins/binWidth/domain: the one
 *  rule a figure's shared thresholds (figure.ts) and a pane's own (pane.ts) are both computed by, so
 *  shared and per-pane histograms cannot bin differently. `values` are epoch ms on a temporal axis. */
export function histogramThresholds(
  values: number[],
  histogram: HistogramConfig | undefined,
  isTemporal: boolean,
): number[] {
  const bw = histogram?.binWidth;
  return isTemporal
    ? temporalThresholds(values, bw, histogram?.bins, histogram?.domain)
    : computeThresholds(values, {
        bins: histogram?.bins,
        binWidth: typeof bw === "number" ? bw : undefined,
        domain: histogram?.domain,
      });
}

/** Normalize pre-computed bin heights (`_y`) per series. "proportion": each series' bins sum to 1;
 *  "density": each series' area (Σ _y·width) sums to 1. "none"/undefined → returned unchanged.
 *  Shared by `binValues` (raw counts) and the pipeline's pre-binned path so both normalize
 *  identically. */
export function normalizeBinned(rows: BinnedRow[], mode: BinSpec["normalize"]): BinnedRow[] {
  if (!mode || mode === "none") return rows;
  const totalBySeries = new Map<string, number>();
  for (const r of rows) totalBySeries.set(r.series, (totalBySeries.get(r.series) ?? 0) + r._y);
  return rows.map((r) => {
    const total = totalBySeries.get(r.series) || 1;
    let y = r._y;
    if (mode === "proportion") y = y / total;
    else if (mode === "density") y = y / (total * (r._x1 - r._x0));
    return { ...r, _y: y };
  });
}

export function binValues(rows: BinInput[], spec: BinSpec): BinnedRow[] {
  const values = rows.map((r) => r.x).filter(Number.isFinite);
  const t = computeThresholds(values, spec);
  const nBins = t.length - 1;
  // Series in first-seen order; empty bins are preserved as _y=0 for a continuous axis.
  const seriesOrder: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) if (!seen.has(r.series)) { seen.add(r.series); seriesOrder.push(r.series); }
  if (!seriesOrder.length) seriesOrder.push("");
  const facetOf = new Map<string, string | undefined>();
  const acc = new Map<string, number[]>();
  for (const s of seriesOrder) acc.set(s, new Array(nBins).fill(0));
  for (const r of rows) {
    if (!Number.isFinite(r.x)) continue; // non-finite x: excluded from counts and totals
    const i = binIndex(r.x, t);
    if (i < 0) continue;
    acc.get(r.series)![i]! += r.weight ?? 1;
    if (!facetOf.has(r.series)) facetOf.set(r.series, r._facet);
  }
  const out: BinnedRow[] = [];
  for (const s of seriesOrder) {
    const counts = acc.get(s)!;
    for (let i = 0; i < nBins; i++) {
      const row: BinnedRow = { series: s, _x0: t[i]!, _x1: t[i + 1]!, _y: counts[i]! };
      const f = facetOf.get(s); if (f !== undefined) row._facet = f;
      out.push(row);
    }
  }
  // Normalize per series (over raw counts) — one implementation, shared with the pre-binned path.
  return normalizeBinned(out, spec.normalize);
}
