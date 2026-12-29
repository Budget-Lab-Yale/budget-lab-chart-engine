// Legend rows for things that are not series: shaded bands, reference lines, and `shading` fills.
//
// The engine's legend was series-only, so a chart whose subject is annotations (recession bands, a
// rule threshold, false-positive fills) had to name each of them INSIDE the plot frame — which on a
// busy chart reads as clutter — or mint dummy CSV series purely to get legend rows. Opting an entry
// in with `legend: true` moves its existing `label` out of the frame and into the legend instead.
//
// PURE — spec + resolved series colors in, LegendItem rows out. No DOM, no data: everything keyed
// here is declared in the spec, so renderChart and renderFigure both get the same rows.
import { TBL } from "./theme";
import { resolveColor, resolveColorOr, parseCssColor } from "./palette";
import { hasPaneFormats } from "../spec/pane-formats";
import { formatAnnotationValue, resolveAnnotations, xMarkerLabel, yMarkerLabel } from "../spec/annotations";
import { clampSpanToPinnedX, xPastPinnedBound } from "../spec/x-bounds";
import { resolveRugTracks } from "../spec/rug";
import { valueAxisIsX } from "../spec/dumbbell-orientation";
import { annotationValueGrouping } from "./scales";
import { annotationXValue } from "./number-words";
import { overlayDashed, overlayKind, overlayPerSeries } from "../spec/overlays";
import { overlayLineColor } from "./overlays";
import { BAND_FILL_OPACITY, SHADE_FILL_OPACITY, rugBlockColor } from "./annotation-paint";
import type { LegendItem } from "./index";
import type { ChartSpec, ColorRef, Overlay, ShadeRegion, XAxisBand, XAxisMarker, YAxisMarker } from "../spec/types";

/**
 * The selection key shared by a legend row and every chart element it names — the annotation
 * analogue of a series key. Keyed on the LABEL, not on the entry's index, precisely because one row
 * stands for many elements: the three recession bands, their three rug blocks, and a fill that
 * shares the label all resolve to this one key, so hovering the row lights up all of them at once.
 *
 * The `__annotation:` prefix keeps the namespace disjoint from series keys (a CSV series could
 * legitimately be called "US recessions") and carries it into the DOM as `data-annotation`.
 */
export function annotationKey(label: string): string {
  return `__annotation:${label}`;
}


/** Does this entry want a legend row? `rug: true` implies one (a solid block with no key is
 *  unreadable); `legend: false` always suppresses; a row needs something to say. */
function wantsRow(entry: { label?: string; legend?: boolean; rug?: boolean }): boolean {
  if (!entry.label) return false;
  if (entry.legend === false) return false;
  return entry.legend === true || entry.rug === true;
}

/** True when this band / marker's label has moved to the legend, so assemble-plot must NOT also
 *  draw it inside the frame (nor reserve an auto-stagger row for it). An xAxis marker in a
 *  `legend_group` never moves its label: the group's row keys it and the label stays in the frame. */
export function labelMovedToLegend(
  spec: ChartSpec,
  entry: { label?: string; legend?: boolean; rug?: boolean; legend_group?: string },
): boolean {
  return spec.legend !== false && entry.legend_group == null && wantsRow(entry);
}

/** Does this xAxis marker count toward its `legend_group` row? `legend: false` leaves the group, and
 *  with the legend off there is no row to count toward. */
function inLegendGroup(spec: ChartSpec, m: XAxisMarker): m is XAxisMarker & { legend_group: string } {
  return spec.legend !== false && m.legend_group != null && m.legend !== false;
}

/** The annotation key an xAxis marker's RULE carries — the key of the legend row that names it — or
 *  undefined when no row names it. A keyed marker's own label; a grouped marker's group. assemble-plot
 *  tags the rule with it so hovering the row lights up every line it names. */
export function xMarkerRowKey(spec: ChartSpec, m: XAxisMarker): string | undefined {
  if (inLegendGroup(spec, m)) return annotationKey(m.legend_group);
  return labelMovedToLegend(spec, m) ? annotationKey(m.label as string) : undefined;
}

/** The key a keyed yAxis marker `m` (as the spec has it) is drawn with, its label printing as `printed`: its row's
 *  key. Under `pane_formats` a line on every pane prints differently in each, and no pane knows its row's label, so
 *  there the key holds the marker, and the figure puts the row's in its place (`paneRowKeys`). */
export function yMarkerRowKey(spec: ChartSpec, m: YAxisMarker, printed: string): string {
  return annotationKey(hasPaneFormats(spec) && m.facet == null ? JSON.stringify([m.label, m.y, m.value_format ?? null]) : printed);
}

/** How each pane that draws a marker prints a value, in pane order, one entry per distinct format: the pane the
 *  marker is scoped to, or every pane. */
export type PaneValue = (facet: string | undefined) => Array<{ spec: ChartSpec; format: (v: number) => string }>;

/** A keyed yAxis marker's row label under `pane_formats`. Panes that print the value differently each have it in the
 *  one row, "Target: $2 / 2.0%"; the marker's own `value_format` prints it once, as the first pane does. Undefined
 *  where no pane drawn has the marker. */
function paneRowLabel(m: YAxisMarker, paneValue: PaneValue): string | undefined {
  const all = paneValue(m.facet);
  if (!all.length) return undefined;
  const at = m.value_format ? all.slice(0, 1) : all;
  const each = (): string =>
    [...new Set(at.map((p) => formatAnnotationValue(m.y, m.value_format, p.format, annotationValueGrouping(p.spec, "y"))))].join(" / ");
  return yMarkerLabel({ ...m, value_format: undefined }, each);
}

/** Under `pane_formats`: the key each keyed line on every pane is drawn with, to its row's. */
export function paneRowKeys(spec: ChartSpec, paneValue: PaneValue): Map<string, string> {
  const keyed = resolveAnnotations(spec).yAxis.filter((m) => m.facet == null && labelMovedToLegend(spec, m));
  return new Map(keyed.flatMap((m) => {
    const label = paneRowLabel(m, paneValue);
    return label == null ? [] : [[yMarkerRowKey(spec, m, ""), annotationKey(label)] as const];
  }));
}

/** Flatten `color` at `opacity` over white, so a swatch shows the tint the reader will actually
 *  see on the chart rather than the fill's full-strength hue. Any colour `parseCssColor` reads is
 *  flattened (the forms CONFIG-SPEC's swatch row lists: hex of every length, named colours, and
 *  rgb()/hsl() with plain channels in either syntax), and its own alpha multiplies `opacity`, as it
 *  does where the fill is painted. Anything else (`var()`, `oklch()`, `120deg` …) passes through at
 *  full strength. */
export function flattenOverWhite(color: string, opacity: number): string {
  // A fully opaque fill IS its own color — return it untouched rather than a recomputed (and
  // case-normalized) rebuild of the same value, so a swatch and its mark compare equal as strings.
  if (opacity >= 1) return color;
  const c = parseCssColor(color);
  if (!c) return color;
  const alpha = Number.isFinite(c.opacity) ? Math.min(1, Math.max(0, c.opacity)) : 1;
  const t = Math.max(opacity, 0) * alpha;
  // Nothing painted: the white card itself (`transparent` parses with NaN channels at alpha 0).
  if (t === 0) return "#ffffff";
  const channel = (v: number): number => Math.round(255 + (Math.min(255, Math.max(0, v)) - 255) * t);
  const out = [c.r, c.g, c.b].map((v) => channel(v).toString(16).padStart(2, "0")).join("");
  return `#${out}`;
}

/**
 * The swatch tints for a `shading` region, in series order: one per series the region COVERS, which
 * is not always one per fill it paints.
 *
 * A region with an explicit `color` paints that one color. Otherwise it takes its SERIES' color, and
 * a region naming no series covers every in-scope series, each in that series' color — so on a
 * three-series chart this returns three tints, and the row is keyed by all three rather than by
 * whichever happened to be first. The tints come from the chart's series, not from which fills are
 * painted: a series whose line never reaches the region's side gets no fill (marks/line.ts skips it)
 * but still has its tint here.
 *
 * `solid` (a rug-flagged region) keys by the block's full-strength hue; everything else keys by the
 * tint the fill paints — its hue composited over white at `fillOpacity`.
 */
function shadeSwatchColors(
  region: ShadeRegion,
  seriesNames: string[],
  colors: Map<string, string>,
): string[] {
  const explicit = resolveColor(region.color);
  // A rug-flagged region is keyed by its BLOCK, and the strip can only draw ONE color — so the chip
  // is a single solid swatch resolved exactly as `drawRug` resolves the block (annotation-paint.ts
  // `rugBlockColor`). Without this the chip showed the series tints while the block drew the
  // neutral: a key pointing at a color that is nowhere on the strip.
  if (region.rug === true) return [rugBlockColor(region, colors)];
  const opacity = region.fillOpacity ?? SHADE_FILL_OPACITY;
  const tint = (c: string): string => flattenOverWhite(c, opacity);
  if (explicit) return [tint(explicit)];
  const targets = region.series != null ? [region.series] : seriesNames;
  const out = targets
    .map((s) => colors.get(s))
    .filter((c): c is string => !!c)
    .map(tint);
  return out.length ? out : [tint(TBL.color.blue)];
}

/** A line-swatch annotation row. `override` lets a caller supply a colour/dash it resolved elsewhere
 *  — `overlays` does, because its style default depends on the entry's KIND (see spec/overlays.ts's
 *  overlayDashed) rather than on `style || "dashed"`. */
function ruleRow(
  m: { color?: ColorRef; style?: "dashed" | "solid" },
  label: string,
  override?: { color?: string; dashed?: boolean },
  /** The row keys an `xAxis` marker, a vertical rule: its swatch stands upright. */
  vertical?: boolean,
): LegendItem {
  return {
    series: annotationKey(label),
    label,
    color: override?.color ?? resolveColorOr(m.color, TBL.color.annotationDim),
    dashed: override?.dashed ?? (m.style || "dashed") === "dashed",
    markerShape: "line",
    ...(vertical ? { vertical: true } : {}),
    annotation: true,
    isExtra: true,
  };
}

/** `swatchColors` are already resolved by the caller — one per fill this row names (see
 *  `shadeSwatchColors`). `color` stays the first, for consumers that draw a single chip. */
function fillRow(label: string, swatchColors: string[]): LegendItem {
  return {
    series: annotationKey(label),
    label,
    color: swatchColors[0],
    ...(swatchColors.length > 1 ? { colors: swatchColors } : {}),
    dashed: false,
    markerShape: "rect",
    outlined: true,
    annotation: true,
    isExtra: true,
  };
}

/**
 * The annotation-derived legend rows, in order: bands → shading → xAxis rules → yAxis rules →
 * explicit `rug.tracks` (overlays sit between shading and xAxis). Rows merge by (label, swatch shape,
 * dashed) — NOT by color — so the three recession bands of a michez-rule chart collapse to one
 * "US recessions" row. Merged FILL rows keep every distinct tint (a banded chip); a merged LINE row
 * keeps the first entry's color and the later one's is dropped. A fill and a line, or a dashed and a
 * solid line, under one label stay separate rows. See the merge loop at the end, and CONFIG-SPEC
 * "one row per label" (gated by test/config-spec-claims.test.ts).
 *
 * Rows are interactive in their OWN selection dimension (`annotation: true`, matched through
 * `data-annotation` rather than `data-series`): hovering or pinning one lights up every chart
 * element carrying its key — bands, fills, reference lines, rug blocks — and dims the rest. The
 * separate dimension is what lets a `shading` fill dim with its line AND light up with its
 * annotation row, since an element can only carry one `data-series`.
 */
export function buildAnnotationLegendItems(
  spec: ChartSpec,
  seriesNames: string[],
  colors: Map<string, string>,
  {
    formatValue,
    paneValue,
  }: {
    /** How to render a `{value}` token in a keyed reference-line label when the marker declares no
     *  `value_format` — the chart's value-axis tick formatter, so the legend row reads exactly as
     *  the in-frame label would have. Omitted ⇒ a bare number. */
    formatValue?: (v: number) => string;
    /** Set under `pane_formats`. */
    paneValue?: PaneValue;
  } = {},
): LegendItem[] {
  if (spec.legend === false) return [];
  const ann = resolveAnnotations(spec);
  const rows: LegendItem[] = [];

  ann.bands.forEach((b: XAxisBand) => {
    if (!wantsRow(b)) return;
    // Wholly past a pinned xAxisPolicy bound, the band is not drawn (assemble-plot), so keys nothing.
    if (clampSpanToPinnedX(spec, +b.start, +b.end) == null) return;
    const color = resolveColorOr(b.color, TBL.color.annotationDim);
    const solid = b.rug === true;
    rows.push(fillRow(b.label as string, [solid ? color : flattenOverWhite(color, BAND_FILL_OPACITY)]));
  });

  (spec.shading ?? []).forEach((s: ShadeRegion) => {
    if (!wantsRow(s)) return;
    rows.push(fillRow(s.label as string, shadeSwatchColors(s, seriesNames, colors)));
  });

  // Overlay lines. Derivable from the spec alone, so both render paths agree — and the style and
  // colour come from the SAME helpers the mark uses (spec/overlays.ts, engine/overlays.ts) rather
  // than being re-derived here. Re-deriving is how `.is-dot` silently became a square.
  (spec.overlays ?? []).forEach((o: Overlay) => {
    if (!o.label || o.legend !== true) return;
    const kind = overlayKind(o);
    // A malformed two-kind (or zero-kind) entry is refused by the resolver at paint time, so it
    // must not get a legend row for a line that is never drawn.
    //
    // This is the ONLY undrawable case decidable here, and deliberately so: the resolver also drops
    // an entry whose DATA cannot feed it (a `method` fit under its degree, a `column` with fewer
    // than two finite cells), and this function receives no rows, so it cannot see that. Do not try
    // to add it — a half-rule here could filter on `pane_order` but could never tell
    // `facet: "Norteast"` from `"Northeast"`, and would read as complete while missing the case
    // that matters. `validateChartData` has the rows and owns that gate (search validate.ts for
    // "must be able to draw SOMETHING").
    if (kind == null) return;
    // The colours this entry's lines ACTUALLY resolve to, asked of the mark's own resolver once per
    // line it draws. A row keys what one line swatch can carry: one colour, so the swatch takes it.
    // The neutral is for the case where that is genuinely impossible — a per-series fit resolving to
    // several colours, already keyed by the series legend, where this row keys the CONCEPT. Testing
    // `overlayPerSeries` INSTEAD of counting them is what made an explicit `color: green` key grey.
    const drawn = overlayPerSeries(o)
      ? seriesNames.map((s) => overlayLineColor(o, colors, s))
      : [overlayLineColor(o, colors)];
    const distinct = [...new Set(drawn)];
    rows.push(
      ruleRow(o, o.label, {
        dashed: overlayDashed(o),
        color: distinct.length === 1 ? (distinct[0] as string) : TBL.color.annotationDim,
      }),
    );
  });

  // A `{value}` token resolves through the SAME helpers assemble-plot uses for the in-frame text, so
  // moving a label to the legend can neither print the raw brace token nor format it differently.
  const fallbackFormat = formatValue ?? ((v: number) => String(v));
  // A marker past a pinned xAxisPolicy bound is not drawn, so it keys nothing. Markers sharing a
  // `legend_group` give ONE row, at the first drawn member's place, in its colour and dash: the
  // group's text is the row's label, and each member keeps its own label in the frame. The merge
  // below joins rows by dash, so the group dedupes here, or a dashed and a solid member would give
  // two rows of one name.
  const groupsSeen = new Set<string>();
  ann.xAxis.forEach((m) => {
    if (xPastPinnedBound(spec, m.x)) return;
    if (m.legend_group != null) {
      if (!inLegendGroup(spec, m) || groupsSeen.has(m.legend_group)) return;
      groupsSeen.add(m.legend_group);
      rows.push(ruleRow(m, m.legend_group, undefined, true));
      return;
    }
    if (wantsRow(m)) rows.push(ruleRow(m, xMarkerLabel(m, annotationValueGrouping(spec, "x"), annotationXValue(spec)), undefined, true));
  });
  // On a horizontal bar / stack / dumbbell a yAxis marker sits on the categorical y scale and draws
  // nothing (Ruling 78: validation rejects it, renderPane does not fold it), so it keys no row either
  // — only unvalidated renderChart callers can get here with one.
  if (!valueAxisIsX(spec)) {
    ann.yAxis.forEach((m) => {
      if (!wantsRow(m)) return;
      rows.push(ruleRow(m, (paneValue && paneRowLabel(m, paneValue)) ?? yMarkerLabel(m, fallbackFormat, annotationValueGrouping(spec, "y"))));
    });
  }

  // Explicit rug tracks have no band or fill of their own, so nothing above has keyed them.
  resolveRugTracks(spec).forEach((t) => {
    if (t.origin !== "tracks" || !t.legend) return;
    // An explicit track has no fill of its own — its block IS the thing, so it keys solid.
    rows.push(fillRow(t.label, [rugBlockColor(t, colors)]));
  });

  // Merge by (label, swatch shape, dashed) — NOT by color, so several same-label entries with
  // different tints (one per series, the other way to write a per-series fill) collapse to ONE row
  // whose chip shows every tint, instead of three identically-worded rows or one that keys two of
  // the three fills wrongly. A rect and a rule sharing a label stay separate rows: one swatch
  // cannot be both. Rules of both orientations merge; the row is the first one's, upright or flat.
  const byKey = new Map<string, LegendItem>();
  for (const r of rows) {
    const key = `${r.label} ${r.markerShape} ${r.dashed}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, r);
      continue;
    }
    if (r.markerShape !== "rect") continue; // a multi-tint RULE swatch has no meaning
    const merged = [...(existing.colors ?? [existing.color as string]), ...(r.colors ?? [r.color as string])];
    const distinct = merged.filter((c, i) => c != null && merged.indexOf(c) === i);
    if (distinct.length > 1) existing.colors = distinct;
  }
  return [...byKey.values()];
}
