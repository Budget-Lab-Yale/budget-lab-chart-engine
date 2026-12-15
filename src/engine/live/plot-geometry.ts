// The plot geometry the live `onRender` context carries (MountOptions.onRender): the plot area in the
// svg's coordinates and a value→px converter per axis, for a host placing its own overlay on a chart.
//
// Read from the rendered svg itself — the margins the render stamps (readFrame) and Plot's own
// scales (`svg.scale(name)`, as plot-scale.ts reads them) — so it lands on the geometry the marks
// were drawn against. Everything is read once, when the context is built: the converters close over
// plain numbers and Plot's scale functions, never the DOM, so they keep describing the svg they were
// reported with after a redraw replaces it or the mount is torn down.
import type { ChartType } from "../../spec/types.js";
import { categoryText } from "../../spec/section-key.js";
import { readFrame } from "../crosshair/dom-geometry.js";
import { targetX } from "../crosshair/attach.js";
import { sectionShiftAt } from "../facet-chrome.js";

export interface PlotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A data value → svg px on one axis, or null for a value the axis does not draw. */
export type ToPx = (v: number | string) => number | null;

export interface PlotGeometry {
  plot: PlotRect | null;
  xToPx: ToPx | null;
  yToPx: ToPx | null;
}

/** What `svg.scale(name)` returns in Plot 0.6.16 (the fields read here). */
interface ScaleDescriptor {
  type?: string;
  domain?: unknown[];
  range?: number[];
  bandwidth?: number;
  apply?: (v: unknown) => number | undefined;
}

const NONE: PlotGeometry = { plot: null, xToPx: null, yToPx: null };

function scaleOf(svg: SVGSVGElement, name: string): ScaleDescriptor | undefined {
  const fn = (svg as unknown as { scale?: (n: string) => unknown }).scale;
  if (typeof fn !== "function") return undefined;
  try {
    return (fn.call(svg, name) as ScaleDescriptor | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

const isOrdinal = (s: ScaleDescriptor | undefined): boolean => s?.type === "band" || s?.type === "point";

/** A category axis: the centre of the band (the point, on a point scale) each domain value is drawn
 *  at, plus the move `spreadSections` gave its row when the scale is a sectioned `fy`. A value is
 *  matched as the raw domain value or as the text a section key stands for (`categoryText`), first
 *  match in domain order: a category repeated across sections reads the first section's row, as
 *  `ChartHandle.setHover` does. */
function categoryToPx(svg: SVGSVGElement, s: ScaleDescriptor, sectioned: boolean): ToPx | null {
  const apply = s.apply;
  if (!s.domain || typeof apply !== "function") return null;
  const half = (s.bandwidth ?? 0) / 2;
  const centres = new Map<string, number>();
  for (const d of s.domain) {
    const origin = apply(d);
    if (origin == null || !Number.isFinite(origin)) continue;
    const at = origin + half + (sectioned ? sectionShiftAt(svg, origin) : 0);
    const raw = String(d);
    if (!centres.has(raw)) centres.set(raw, at);
    const text = categoryText(raw);
    if (!centres.has(text)) centres.set(text, at);
  }
  return (v) => centres.get(String(v)) ?? null;
}

/** A continuous axis (linear, or a date axis in epoch ms): the domain mapped linearly onto the range,
 *  as the crosshair maps it (readLinearScale), with null outside the domain. A number is taken as
 *  given, a string through `parse` (the x-axis' own parser; a plain number otherwise). One-value
 *  domains draw that value at the middle of the range, as d3 does. */
function continuousToPx(s: ScaleDescriptor, parse: (v: string) => number): ToPx | null {
  if (s.type !== "linear" && s.type !== "utc" && s.type !== "time") return null;
  const d = s.domain;
  const r = s.range;
  if (!d || !r || d.length < 2 || r.length < 2) return null;
  const d0 = Number(d[0]);
  const d1 = Number(d[1]);
  const r0 = r[0]!;
  const r1 = r[1]!;
  if (![d0, d1, r0, r1].every(Number.isFinite)) return null;
  const lo = Math.min(d0, d1);
  const hi = Math.max(d0, d1);
  return (v) => {
    const x = targetX(v, parse);
    if (x == null || x < lo || x > hi) return null;
    return d0 === d1 ? (r0 + r1) / 2 : r0 + ((x - d0) / (d1 - d0)) * (r1 - r0);
  };
}

function axisToPx(svg: SVGSVGElement, axis: "x" | "y", parse: (v: string) => number): ToPx | null {
  // Grouped bars facet their categories onto fx / fy (a sectioned axis always onto fy), with the
  // series on the inner x / y band: the facet scale is the category axis.
  const facet = scaleOf(svg, axis === "x" ? "fx" : "fy");
  if (isOrdinal(facet)) return categoryToPx(svg, facet!, axis === "y");
  const s = scaleOf(svg, axis);
  if (!s) return null;
  return isOrdinal(s) ? categoryToPx(svg, s, false) : continuousToPx(s, parse);
}

/** The `plot` / `xToPx` / `yToPx` of the onRender context for `svg`. A timeline, treemap or state
 *  map is not drawn on Plot scales and has none. `xParse` reads a string x on a temporal, quarterly or numeric
 *  x-axis (the render's `tooltipXParse`); absent, a string x is read as a number. */
export function readPlotGeometry(
  svg: SVGSVGElement,
  chartType: ChartType,
  xParse?: (v: string) => number,
): PlotGeometry {
  if (chartType === "timeline" || chartType === "treemap" || chartType === "statemap") return NONE;
  const { W, H, ml, mr, mt, mb } = readFrame(svg);
  const toNumber = (v: string): number => Number(v);
  return {
    plot: { x: ml, y: mt, width: W - ml - mr, height: H - mt - mb },
    xToPx: axisToPx(svg, "x", xParse ?? toNumber),
    yToPx: axisToPx(svg, "y", toNumber),
  };
}
