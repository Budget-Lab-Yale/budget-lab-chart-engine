// Resolve the effective annotations for a chart from the unified `annotations` block, falling back
// to the legacy axis-policy fields so existing specs keep working. The unified block wins when
// present (per field): annotations.xAxis over xAxisPolicy.markers, annotations.bands over
// xAxisPolicy.bands, annotations.yAxis over yAxisPolicy.markers.
import type { ChartSpec, XAxisMarker, XAxisBand, YAxisMarker, PointCallout, ValueFormat } from "./types";

/** An `annotations.xAxis` line as the engine may carry it internally. `_block` is set only by the
 *  horizontal panes' narrow fallback (engine/horizontal-panes.ts fallbackSpec, "blocks"): the
 *  `columns.section` value of the block whose rows the line spans, on a sectioned horizontal chart,
 *  in place of the full plot height (assemble-plot.ts, facet-chrome.ts). Never read from a spec
 *  file: it is not on ChartSpec, and the schema rejects it. */
export type InternalXMarker = XAxisMarker & { _block?: string };

/** An xAxis marker as resolved: `x` always a string. A spec may write a number (`x: 5`);
 *  resolveAnnotations turns it into `String(x)`, so every reader downstream sees one form. */
export type ResolvedXMarker = XAxisMarker & { x: string };

export interface ResolvedAnnotations {
  xAxis: ResolvedXMarker[];
  yAxis: YAxisMarker[];
  bands: XAxisBand[];
  points: PointCallout[];
}

export function resolveAnnotations(spec: ChartSpec): ResolvedAnnotations {
  const a = spec.annotations;
  const xAxis = a?.xAxis ?? spec.xAxisPolicy?.markers ?? [];
  return {
    // A list with no numeric `x` is returned as is (same array), so a spec written before numeric
    // `x` was accepted resolves exactly as it did.
    xAxis: xAxis.every((m): m is ResolvedXMarker => typeof m.x === "string")
      ? xAxis
      : xAxis.map((m) => ({ ...m, x: String(m.x) })),
    yAxis: a?.yAxis ?? spec.yAxisPolicy?.markers ?? [],
    bands: a?.bands ?? spec.xAxisPolicy?.bands ?? [],
    points: a?.points ?? [],
  };
}

/** Small multiples: scope `xAxis`/`yAxis` markers and `points` to the pane whose facet value is
 *  `facetValue`. An annotation with no `facet` key always passes through (all-panes behavior); one
 *  WITH a `facet` key is kept only when it equals `facetValue`. `bands` are unaffected (all-panes).
 *  `facetValue === undefined` (non-faceted chart, or a faceted chart's shared-mode probe called
 *  without a pane) returns `resolved` UNCHANGED (same reference) so non-faceted rendering stays
 *  byte-identical. */
export function filterAnnotationsByFacet(
  resolved: ResolvedAnnotations,
  facetValue: string | undefined,
): ResolvedAnnotations {
  if (facetValue === undefined) return resolved;
  const keep = <T extends { facet?: string }>(list: T[]): T[] =>
    list.filter((m) => m.facet == null || m.facet === facetValue);
  return {
    xAxis: keep(resolved.xAxis),
    yAxis: keep(resolved.yAxis),
    bands: resolved.bands,
    points: keep(resolved.points),
  };
}

// Decimal places used when a `value_format` is given but omits `decimals`.
const VALUE_FORMAT_DEFAULT_DECIMALS = 2;

/** Groups the integer digits of a `toFixed` string (the engine's `groupThousands`, handed in by a
 *  caller whose spec sets `thousands_separator`, because this module must not know the engine). */
export type GroupDigits = (fixed: string) => string;

/**
 * An xAxis marker's label with its `{value}` token resolved. The marker's own `x` is substituted —
 * numerically when `value_format` is given AND `x` parses as a number, else as the raw string.
 * Shared by the in-frame label (assemble-plot) and the keyed legend row (annotation-legend) so one
 * marker can never read two ways. `group` reaches both paths — the formatted number and the raw
 * string, whose digits it groups when they are a plain decimal (`"2500"` → `"2,500"`; anything else
 * stays as written). Callers pass it only where x is the value axis (a horizontal bar, stack or
 * dumbbell), so a value line never reads `2500` beside `2,500` ticks.
 */
export function xMarkerLabel(m: XAxisMarker, group?: GroupDigits, axisValue?: (x: number) => string): string {
  if (!m.label) return "";
  const xNum = Number(m.x);
  const fmt = m.value_format != null && Number.isFinite(xNum) ? m.value_format : undefined;
  // `axisValue` (engine number-words.ts annotationXValue, under `axis_units`): a numeric x in the
  // value axis's unit, in place of the raw string.
  const raw = axisValue && Number.isFinite(xNum) ? () => axisValue(xNum) : group ? () => group(String(m.x)) : () => String(m.x);
  return substituteValueToken(m.label, xNum, fmt, raw, group);
}

/**
 * A yAxis marker's label with its `{value}` token resolved from the marker's own `y` — via
 * `value_format` when given (grouped by `group`), else `fallbackFormat` (the chart's value-axis
 * tick formatter, which does its own grouping).
 */
export function yMarkerLabel(m: YAxisMarker, fallbackFormat: (v: number) => string, group?: GroupDigits): string {
  if (!m.label) return "";
  return substituteValueToken(m.label, m.y, m.value_format, fallbackFormat, group);
}

/** The values a point callout's `label` tokens read, already DISPLAY strings: the caller formats
 *  `x` through the axis's tooltip format, maps `series` through `series_labels` and formats `value`
 *  through `value_format` / the y-tick format, because this module must not know the engine.
 *  `undefined` = nothing to fill that token with. */
export interface RowTokenValues {
  point_label?: string;
  x?: string;
  series?: string;
  value?: string;
}

/** Substitute `{point_label}`, `{x}`, `{series}` and `{value}` in a point callout's `label`. The
 *  row tokens come from the row it matched (`point:`) or snapped to (`series`); `value` is its
 *  resolved y. A token whose value is `undefined` stays LITERAL: "{point_label}" in a published
 *  label is a visible misconfiguration, while a substituted "undefined" or "" is an invisible one.
 *  ONE pass with a callback, so a substituted value is never re-scanned for another token (a
 *  point_label cell reading "Forecast {value}" comes out verbatim) and no `$&`-style replacement
 *  pattern in a data cell is interpreted. A label with no token returns the same string, so every
 *  existing callout renders byte-identically. Pure. */
export function substituteRowTokens(label: string, tokens: RowTokenValues): string {
  if (!label.includes("{")) return label;
  return label.replace(/\{(point_label|x|series|value)\}/g, (token, key: keyof RowTokenValues) => tokens[key] ?? token);
}

/** `value` as an annotation label shows it: via `fmt` when given (its digits grouped by `group`),
 *  else `fallbackFormat` (the chart's value-axis tick formatter). Shared by the `{value}` token of
 *  every annotation kind so a marker and a callout never format the same number two ways. */
export function formatAnnotationValue(
  value: number,
  fmt: ValueFormat | undefined,
  fallbackFormat: (v: number) => string,
  group?: GroupDigits,
): string {
  if (!fmt) return fallbackFormat(value);
  const s = value.toFixed(fmt.decimals ?? VALUE_FORMAT_DEFAULT_DECIMALS);
  return `${fmt.prefix ?? ""}${group ? group(s) : s}${fmt.suffix ?? ""}`;
}

/** Substitute a literal `{value}` token in an annotation `label` with `value`, formatted via
 *  `fmt` when given, else via `fallbackFormat` (the chart's value-axis tick formatter, or — for
 *  an xAxis marker whose `x` doesn't parse as a number — a function that just returns the raw
 *  string). A label without the token is returned unchanged (zero-cost, zero-output-change for
 *  the vast majority of annotations that don't use it). Pure — no DOM, no chart state. */
export function substituteValueToken(
  label: string,
  value: number,
  fmt: ValueFormat | undefined,
  fallbackFormat: (v: number) => string,
  group?: GroupDigits,
): string {
  if (!label.includes("{value}")) return label;
  return label.replaceAll("{value}", formatAnnotationValue(value, fmt, fallbackFormat, group));
}
