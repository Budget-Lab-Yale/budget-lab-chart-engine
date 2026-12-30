// Line chart mark builder. Produces the chart-type-specific marks (confidence-band
// areas + the line(s)); the generic chrome (gridlines, axes, zero baseline, reference
// markers) is added by assemblePlot. Split out of the tracker's monolithic
// buildLineChart so other chart types can register their own builder (marks/index.ts).
import { Plot } from "../vendor";
import { TBL, markerSymbolForSeries, MARK_LINE_POINT_R, MARK_LINE_POINT_PANE_R } from "../theme";
import { resolveColorOr } from "../palette";
import { buildShadeRuns } from "../shade";
import { SHADE_FILL_OPACITY } from "../annotation-paint";
import { labelMovedToLegend, annotationKey } from "../annotation-legend";
import type { ShadeXField } from "../shade";
import { domainBounds } from "../scales";
import type { ChartSpec } from "../../spec/types";
import { dotsAt, type DrawnDot } from "./drawn-dots";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";
import { splitProjectedRuns } from "./projected";
import { groupEmissionOrder } from "./emission-order";
import { resolveSeriesGroups } from "../../spec/series-groups";
import { seriesBeneath } from "../../spec/controls";
import { ownValue } from "../../spec/own-key";
import { edgeLabelWidth, FRAME_LABEL_EDGE_PAD, annotationDrawnBox } from "../annotation-paint";
import { LABEL_HALO } from "../assemble-plot";
import { pinnedXBounds } from "../../spec/x-bounds";
import { drawsEndLabels } from "../../spec/end-labels";

/** Stamped on every `shading` fill group so tagging (and any future styling) can address the fills
 *  without catching confidence bands, which render as `g[aria-label="area"]` too. Plot puts `class`
 *  on the INNER <g> when a mark is clipped, so selectors built on this must stay descendant
 *  selectors. */
export const SHADE_CLASS = "tbl-shade";

/** Stamped on the dots that mark a lone line point (`lonePoints`). */
export const LONE_POINT_CLASS = "tbl-lone-point";

/** The points of `rows` with no defined neighbour in their series, in row order (the order Plot
 *  joins them in): a gap or the series' end on either side. Plot draws each as a one-point subpath
 *  (`M x,yZ`), which renders about 1px wide, so the line builder marks it with a dot. */
export function lonePoints(rows: PreparedRow[], defined: (r: PreparedRow) => boolean): PreparedRow[] {
  const bySeries = new Map<string, PreparedRow[]>();
  for (const r of rows) {
    const list = bySeries.get(r.series);
    if (list) list.push(r);
    else bySeries.set(r.series, [r]);
  }
  const lone: PreparedRow[] = [];
  for (const list of bySeries.values()) {
    list.forEach((r, i) => {
      const before = i > 0 && defined(list[i - 1] as PreparedRow);
      const after = i < list.length - 1 && defined(list[i + 1] as PreparedRow);
      if (defined(r) && !before && !after) lone.push(r);
    });
  }
  return lone;
}

/** The radius of the dot at a lone point of `series`: 1.5x the width its line is drawn at, as
 *  buildLineMarks draws it (a bold series' line, dashed or not, is wider). */
export function lonePointRadius(spec: ChartSpec, series: string): number {
  const style = ownValue(spec.series_styles, series);
  return 1.5 * (style?.bold ? TBL.strokeWidth.bold : style?.dashed ? TBL.strokeWidth.dashed : TBL.strokeWidth.solid);
}

/** Stamped on every `end_labels` name (one text mark per name). */
export const END_LABEL_CLASS = "tbl-end-label";
/** Least centre-to-centre distance (px) between two end labels. The names draw at the annotation
 *  size (11px), so 13px leaves a hair between their glyphs. */
export const END_LABEL_MIN_GAP = 13;
/** Space (px) between a line's last point (on a numeric or temporal x, the frame's right edge) and
 *  the start of its name, so the names sit in white space clear of the last x tick and the crosshair. */
export const END_LABEL_GAP = 8;

export { drawsEndLabels };

/** The name an end label draws for `series`: its `series_labels` entry, else the key. */
function endLabelText(spec: ChartSpec, series: string): string {
  return ownValue(spec.series_labels, series) ?? series;
}

/** The series of `series` an end label names: every one but `series_groups` members, which stay
 *  keyed by their group's legend row (a group exists to collapse lines too many to name). */
function endLabelledSeries(spec: ChartSpec, series: readonly string[]): string[] {
  const members = resolveSeriesGroups(spec, [...series]);
  return series.filter((s) => !members.has(s) && endLabelText(spec, s) !== "");
}

/** The right margin (px) a chart naming `series` at their line ends needs: room for the widest name
 *  past the frame (Figtree's advances at the annotation size plus FRAME_LABEL_EDGE_PAD, which covers
 *  the 600 weight's wider ink), never less than `base`. Undefined when the chart draws no end labels,
 *  so the caller's margin is untouched. A small-multiples figure takes it over the figure's series, so
 *  every pane is as wide as every other. */
export function endLabelsMarginRight(spec: ChartSpec, series: readonly string[], base: number): number | undefined {
  if (!drawsEndLabels(spec)) return undefined;
  const widest = Math.max(0, ...endLabelledSeries(spec, series).map((s) => edgeLabelWidth(endLabelText(spec, s))));
  return widest ? Math.max(base, Math.ceil(END_LABEL_GAP + widest + FRAME_LABEL_EDGE_PAD)) : base;
}

/** Positions (px) for labels that want to sit at `desired`, at least `gap` apart, returned in input
 *  order. A label nothing crowds stays where it is; a crowd is spread evenly about the mean of what
 *  its members want, then the whole set is moved inside [lo, hi] where it fits there. */
export function spreadLabels(desired: readonly number[], gap: number, lo: number, hi: number): number[] {
  const order = desired.map((_, i) => i).sort((a, b) => (desired[a] as number) - (desired[b] as number) || a - b);
  // Clusters in top-to-bottom order; each holds its members (indices into `desired`) and its top.
  const clusters: Array<{ members: number[]; top: number }> = [];
  for (const idx of order) {
    clusters.push({ members: [idx], top: desired[idx] as number });
    for (;;) {
      const cur = clusters[clusters.length - 1]!;
      const prev = clusters[clusters.length - 2];
      if (!prev || prev.top + prev.members.length * gap <= cur.top) break;
      const members = [...prev.members, ...cur.members];
      const mean = members.reduce((s, m) => s + (desired[m] as number), 0) / members.length;
      clusters.splice(-2, 2, { members, top: mean - ((members.length - 1) * gap) / 2 });
    }
  }
  const sorted = clusters.flatMap((c) => c.members.map((m, k) => ({ m, y: c.top + k * gap })));
  // Inside the bounds where the set fits, keeping every gap: down from the top, then up from the bottom.
  for (let i = 0; i < sorted.length; i++) {
    const floor = i === 0 ? lo : sorted[i - 1]!.y + gap;
    if (sorted[i]!.y < floor) sorted[i]!.y = floor;
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const ceil = i === sorted.length - 1 ? hi : sorted[i + 1]!.y - gap;
    if (sorted[i]!.y > ceil) sorted[i]!.y = ceil;
  }
  const out = new Array<number>(desired.length);
  for (const { m, y } of sorted) out[m] = y;
  return out;
}

/** Each drawn series' last point: its rightmost row with a value (by x on a numeric or date axis,
 *  by category position on a categorical one), in `seriesNames` order. Under a pinned numeric x
 *  (`bounds`, spec/x-bounds.ts) it is the rightmost point of the line that is VISIBLE: a point inside
 *  the bounds, or where a drawn segment crosses one (the line is clipped there), so a name never sits
 *  past the frame. A series with nothing inside the bounds has no end. */
function lineEnds(
  data: PreparedRow[],
  seriesNames: readonly string[],
  xField: string,
  bounds: { min: number; max: number } | null,
): PreparedRow[] {
  if (bounds && xField === "_xn") return visibleLineEnds(data, seriesNames, bounds);
  const catRank = new Map<string, number>();
  if (xField === "_xc") for (const r of data) if (r._xc != null && !catRank.has(r._xc)) catRank.set(r._xc, catRank.size);
  const xOf = (r: PreparedRow): number =>
    xField === "_xc"
      ? (catRank.get(r._xc ?? "") ?? NaN)
      : xField === "_xd"
        ? (r._xd?.getTime() ?? NaN)
        : (r._xn ?? NaN);
  const end = new Map<string, PreparedRow>();
  for (const r of data) {
    if (!Number.isFinite(r._y) || !Number.isFinite(xOf(r))) continue;
    const cur = end.get(r.series);
    if (!cur || xOf(r) >= xOf(cur)) end.set(r.series, r);
  }
  return seriesNames.flatMap((s) => {
    const r = end.get(s);
    return r ? [r] : [];
  });
}

/** lineEnds under pinned numeric x bounds. Segments join consecutive rows of a series in row order
 *  (Plot's own join), both with a value; a crossing point is a copy of the segment's later row at the
 *  bound, its value interpolated. */
function visibleLineEnds(data: PreparedRow[], seriesNames: readonly string[], b: { min: number; max: number }): PreparedRow[] {
  const defined = (r: PreparedRow | undefined): r is PreparedRow => !!r && Number.isFinite(r._y) && Number.isFinite(r._xn);
  const bySeries = new Map<string, PreparedRow[]>();
  for (const r of data) {
    const list = bySeries.get(r.series);
    if (list) list.push(r);
    else bySeries.set(r.series, [r]);
  }
  return seriesNames.flatMap((s) => {
    let best: PreparedRow | null = null;
    const consider = (r: PreparedRow): void => {
      const x = r._xn as number;
      if (x >= b.min && x <= b.max && (!best || x >= (best._xn as number))) best = r;
    };
    const list = bySeries.get(s) ?? [];
    list.forEach((r, i) => {
      if (!defined(r)) return;
      consider(r);
      const prev = list[i - 1];
      if (!defined(prev)) return;
      const [x0, y0, x1, y1] = [prev._xn as number, prev._y as number, r._xn as number, r._y as number];
      for (const bound of [b.min, b.max]) {
        if (Number.isFinite(bound) && (x0 - bound) * (x1 - bound) < 0) {
          consider({ ...r, _xn: bound, _y: y0 + ((bound - x0) / (x1 - x0)) * (y1 - y0) });
        }
      }
    });
    return best ? [best] : [];
  });
}

/** `end_labels`: one text mark per drawn series, its name right of its last point in its colour (the
 *  `fill: "series"` channel maps through the chart's colour scale, as the lines' stroke does). Names
 *  whose ends sit closer than END_LABEL_MIN_GAP are nudged apart vertically (spreadLabels), in px
 *  measured on the frame the builder is told about (`yDomain`, `plotHeight`); without both, each
 *  name sits at its end. Never clipped, like every other in-frame label. */
function endLabelMarks(data: PreparedRow[], spec: ChartSpec, ctx: MarkContext, texts: NonNullable<MarkLayers["seriesTexts"]>): unknown[] {
  const names = ctx.seriesNames ?? Array.from(new Set(data.map((r) => r.series)));
  const ends = lineEnds(data, endLabelledSeries(spec, names), ctx.xField, pinnedXBounds(spec));
  if (!ends.length) return [];
  const toPx = ((): ((v: number) => number) | null => {
    const d = ctx.yDomain;
    const h = ctx.plotHeight;
    if (!d || !h || d[1] === d[0]) return null;
    return (v) => h * (1 - (v - d[0]) / (d[1] - d[0]));
  })();
  const at = toPx ? ends.map((r) => toPx(r._y as number)) : ends.map(() => 0);
  const placed = toPx ? spreadLabels(at, END_LABEL_MIN_GAP, 0, ctx.plotHeight as number) : at;
  // A categorical x draws its last category at the band's centre, inside the frame; a line reaching
  // it is named from the frame's right edge (no x channel, frameAnchor "right"), in the gutter as on
  // a numeric or temporal x. The band domain is the categories in data order (x-adapter.ts).
  const lastCategory = ctx.xField === "_xc" ? [...new Set(data.map((r) => r._xc).filter((c) => c))].pop() : undefined;
  ends.forEach((r, i) => texts.push({
    x: lastCategory != null && r._xc === lastCategory ? null : ctx.xField === "_xc" ? r._xc! : ctx.xField === "_xd" ? +r._xd! : r._xn!,
    y: r._y!,
    box: annotationDrawnBox(endLabelText(spec, r.series).split("\n"), END_LABEL_GAP, placed[i]! - at[i]!, "start", "middle", TBL.size.annotation),
  }));
  return ends.map((r, i) =>
    Plot.text([{ ...r, _endLabel: endLabelText(spec, r.series) }], {
      ...(lastCategory != null && r._xc === lastCategory ? { frameAnchor: "right" as const } : { x: ctx.xField }),
      y: "_y",
      text: "_endLabel",
      textAnchor: "start",
      dx: END_LABEL_GAP,
      dy: (placed[i] as number) - (at[i] as number),
      fill: "series",
      fontSize: TBL.size.annotation,
      fontWeight: 600,
      className: END_LABEL_CLASS,
      ...LABEL_HALO,
    }),
  );
}


export function buildLineMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const { xField, colors } = ctx;

  // Lines render at the full weight in panes too (matches single charts) for legibility.
  const solidStroke = TBL.strokeWidth.solid;
  const dashedStroke = TBL.strokeWidth.dashed;
  // Truncated value axis (see assemblePaneResult's clip gate): clip the data marks to the frame. Geometric,
  // not a data filter — the stroke runs to its true crossing with the axis edge and is cut there, so
  // a series that leaves and re-enters the domain resumes at the right x. No-op (and byte-identical)
  // when the domain covers the data.
  const clipOpt = ctx.clipMarks ? { clip: true as const } : {};

  const underlay: unknown[] = [];

  // Shaded line-to-baseline regions (spec.shading). Pushed FIRST so they paint under the confidence
  // bands — a CI band is the more specific statement and should read on top of a broad fill — and,
  // being in the underlay, both sit behind the gridlines.
  //
  // Each region's baseline is `region.baseline ?? 0` — a threshold rather than zero when the author
  // wants the breach shaded. `side` is measured against that raw value; the DRAWN edge is clamped
  // into the y-domain so a fill can never leave the frame, exactly as the zero case always did.
  // The clamp reads the domain's NUMERIC bounds (domainBounds), not the raw pair: a reversed axis
  // runs descending, and clamping against that as [lo, hi] pinned every threshold to the far edge.
  const shadeSeriesOrder: string[] = [];
  // Parallel to shadeSeriesOrder: the annotation key of the region each emitted path came from, for
  // the regions keyed in the legend (undefined for the rest). A fill therefore carries BOTH keys —
  // it dims with its own line, and lights up when its annotation row is hovered.
  const shadeAnnotationOrder: Array<string | undefined> = [];
  if (spec.shading?.length && ctx.yDomain) {
    const [domainLo, domainHi] = domainBounds(ctx.yDomain);
    const clampToDomain = (v: number) => Math.min(Math.max(v, domainLo), domainHi);
    const parseBound = (v: string | undefined) =>
      v == null ? null : (ctx.parseXValue?.(v) ?? null);
    for (const region of spec.shading) {
      const regionBaseline = region.baseline ?? 0;
      const drawnBaseline = clampToDomain(regionBaseline);
      const targets =
        region.series != null
          ? [region.series]
          : (ctx.seriesNames ?? Array.from(new Set(data.map((r) => r.series))));
      for (const seriesKey of targets) {
        const seriesPoints = data.filter((r) => r.series === seriesKey);
        if (!seriesPoints.length) continue;
        const runs = buildShadeRuns(seriesPoints, xField as ShadeXField, {
          side: region.side ?? "both",
          baseline: regionBaseline,
          from: parseBound(region.from),
          to: parseBound(region.to),
        });
        if (!runs.length) continue;
        const fill = resolveColorOr(region.color, colors.get(seriesKey) || TBL.color.blue);
        // One mark per (region, series) with z: "_seg" — Plot emits one path per run, in _seg
        // first-appearance order, which is the order pushed onto shadeSeriesOrder below.
        underlay.push(
          Plot.areaY(runs.flatMap((r) => r.rows), {
            x: xField,
            y1: drawnBaseline,
            y2: "_y",
            z: "_seg",
            fill,
            fillOpacity: region.fillOpacity ?? SHADE_FILL_OPACITY,
            className: SHADE_CLASS,
            ...clipOpt,
          }),
        );
        const annKey = labelMovedToLegend(spec, region) ? annotationKey(region.label as string) : undefined;
        for (let i = 0; i < runs.length; i++) {
          shadeSeriesOrder.push(seriesKey);
          shadeAnnotationOrder.push(annKey);
        }
      }
    }
  }

  // Confidence-band areas, painted behind the gridlines.
  for (const band of spec.confidence_bands ?? []) {
    const bandColor = colors.get(band.series) || TBL.color.blue;
    underlay.push(
      Plot.areaY(
        data.filter(
          (r) => r.series === band.series && Number.isFinite(r._lo) && Number.isFinite(r._hi),
        ),
        {
          x: xField,
          y1: "_lo",
          y2: "_hi",
          fill: bandColor,
          fillOpacity: 0.18,
          ...clipOpt,
        },
      ),
    );
  }

  // Group series into dashed vs solid so each is a single Plot.line call (z: "series").
  // Dashed paints first so solid lines paint over them where paths cross.
  const dashedNames = new Set<string>();
  const boldNames = new Set<string>();
  for (const [s, st] of Object.entries(spec.series_styles ?? {})) {
    if (st?.dashed) dashedNames.add(s);
    if (st?.bold) boldNames.add(s);
  }
  // Draw tiers, bottom to top: each tier paints its dashed group, then its solid group(s), and the
  // next tier paints over all of it. Bold series are the top tier, so they read over every
  // non-bold line they cross. With no bold series there is ONE tier holding every row, which is
  // exactly the old dashed-then-solid emission (byte-identical). A new tier goes into this list at
  // its paint position; the emission loop below needs no other change.
  type Tier = { rows: PreparedRow[]; solidWidth: number; dashedWidth: number };
  const boldTiers = (rows: PreparedRow[]): Tier[] =>
    boldNames.size
      ? [
          { rows: rows.filter((r) => !boldNames.has(r.series)), solidWidth: solidStroke, dashedWidth: dashedStroke },
          { rows: rows.filter((r) => boldNames.has(r.series)), solidWidth: TBL.strokeWidth.bold, dashedWidth: TBL.strokeWidth.bold },
        ]
      : [{ rows, solidWidth: solidStroke, dashedWidth: dashedStroke }];
  // `series_groups` members, and a series picker's grey picks (seriesBeneath), go beneath every other
  // series, each half split by bold as above: beneath (non-bold, bold), then the rest (non-bold,
  // bold). None: the tiers are unchanged.
  const beneath = seriesBeneath(spec);
  const groupMembers = resolveSeriesGroups(spec, [...new Set(data.map((r) => r.series))]);
  const members: ReadonlySet<string> | Map<string, number> = beneath.size ? new Set([...groupMembers.keys(), ...beneath]) : groupMembers;
  const tiers: Tier[] = members.size
    ? [...boldTiers(data.filter((r) => members.has(r.series))), ...boldTiers(data.filter((r) => !members.has(r.series)))]
    : boldTiers(data);
  // Mirrors Plot's own y-channel definedness test: Plot draws no path for a z group with no finite
  // scaled y, and the path tagging below counts groups by this predicate. The marks' `defined`
  // option is inert in Plot 0.6.16 (it decides from the scaled x/y values alone). Unguarded: a group
  // with finite y but no valid x draws no path yet is still counted here.
  const definedY = (r: PreparedRow): boolean => Number.isFinite(r._y);

  // Path encounter order within each line group, so post-render path tagging maps each
  // <path data-series> correctly even when several groups share a color. `g[aria-label="line"]
  // path` returns all line paths in document order, matching the overlay's paint order below.
  // Plot emits one <path> per z group with at least one defined point, in the group's
  // first-appearance order in its call's data (marks/emission-order.ts), so the tagging key must be
  // the z FIELD actually used by that call: plain "series" for the unsplit dashed/solid groups,
  // "_seg" (falling back to "series") once projected_field splits solidData into multiple per-run
  // paths per series — each unique _seg is its own path and must get its own (repeated) series tag.
  // A series with no finite value draws no path, so it takes no tag; counting it shifted every later
  // path's tag by one.
  const encounterOrder = (rs: PreparedRow[], keyField: "series" | "_seg" = "series"): string[] => {
    const zOf = (r: PreparedRow): string =>
      keyField === "_seg" ? ((r as PreparedRow & { _seg?: string })._seg ?? r.series) : r.series;
    return groupEmissionOrder(rs, zOf, definedY).map((r) => r.series);
  };

  const overlay: unknown[] = [];
  const seriesOrder: string[] = [];
  // Point rows in the lines' paint order (each tier's dashed, then its solid), so the dots stack
  // like their lines and the dot tagging below maps each marker to its series. Concatenated, not
  // `push(...rows)`: a spread passes every row as an argument and overflows the call stack on a
  // large chart (test/large-array-extent.test.ts).
  let pointSource: PreparedRow[] = [];
  const hasProjected = !!spec.projected_field;
  // Default true (projected runs render dashed); an explicit `false` opts a chart out of the
  // visual distinction while keeping projected_field wired (e.g. for tooling that only needs the
  // area fade, or a future non-dash treatment).
  const projDashed = spec.projected_style?.dashed !== false;

  // Lone points (see `lonePoints`): a dot of the line's colour, radius 1.5x its stroke width, painted
  // just after its line group. Skipped under `points`, whose markers already show every point. Found
  // per series over its whole row list, not per projected run: a projected run borrows its actual
  // neighbour, so a one-point run is not alone.
  const loneSeriesOrder: string[] = [];
  const loneDots: DrawnDot[] = [];
  const pushLoneDots = (rows: PreparedRow[], strokeWidth: number): void => {
    if (spec.points) return;
    const lone = lonePoints(rows, definedY);
    if (!lone.length) return;
    overlay.push(
      Plot.dot(lone, {
        x: xField,
        y: "_y",
        fill: "series",
        r: strokeWidth * 1.5,
        className: LONE_POINT_CLASS,
        ...clipOpt,
      }),
    );
    loneSeriesOrder.push(...lone.map((r) => r.series));
    loneDots.push(...dotsAt(lone, xField, strokeWidth * 1.5));
  };

  for (const tier of tiers) {
    const dashedData = tier.rows.filter((r) => dashedNames.has(r.series));
    const solidData = tier.rows.filter((r) => !dashedNames.has(r.series));
    if (spec.points) pointSource = pointSource.concat(dashedData, solidData);

    if (dashedData.length) {
      overlay.push(
        Plot.line(dashedData, {
          x: xField,
          y: "_y",
          z: "series",
          stroke: "series",
          strokeWidth: tier.dashedWidth,
          strokeDasharray: TBL.dashArray,
          defined: definedY,
          ...clipOpt,
        }),
      );
      seriesOrder.push(...encounterOrder(dashedData));
      pushLoneDots(dashedData, tier.dashedWidth);
    }
    // Projected-run split (task 12): a per-row `_projected` flag (spec.projected_field) splits
    // ONLY the solid group into maximal actual/projected runs per series, so the projected date
    // range(s) render dashed while the rest of the series stays solid — connecting continuously to
    // the adjacent actual points (splitProjectedRuns extends each projected run with a shallow copy
    // of its neighboring actual boundary point, so the connector segment renders once, dashed, with
    // no gap). A series ALSO listed in series_styles[..].dashed lives in dashedData (above), never
    // solidData, so it is NEVER split here — whole-series dashed wins outright over per-row
    // projected styling for that series.
    if (hasProjected) {
      const { projected: projRows, actual: actualRows } = splitProjectedRuns(solidData);
      // Paint order: dashed-series (above) → projected-runs → actual-runs. z:"_seg" (not "series")
      // is essential in both calls: grouping by series would let Plot bridge the projected gap (or
      // bridge two disjoint projected runs) with an unwanted solid/dashed segment.
      if (projRows.length) {
        overlay.push(
          Plot.line(projRows, {
            x: xField,
            y: "_y",
            z: "_seg",
            stroke: "series",
            strokeWidth: tier.solidWidth,
            ...(projDashed ? { strokeDasharray: TBL.dashArray } : {}),
            defined: definedY,
            ...clipOpt,
          }),
        );
        seriesOrder.push(...encounterOrder(projRows, "_seg"));
      }
      if (actualRows.length) {
        overlay.push(
          Plot.line(actualRows, {
            x: xField,
            y: "_y",
            z: "_seg",
            stroke: "series",
            strokeWidth: tier.solidWidth,
            defined: definedY,
            ...clipOpt,
          }),
        );
        seriesOrder.push(...encounterOrder(actualRows, "_seg"));
      }
      pushLoneDots(solidData, tier.solidWidth);
    } else if (solidData.length) {
      overlay.push(
        Plot.line(solidData, {
          x: xField,
          y: "_y",
          z: "series",
          stroke: "series",
          strokeWidth: tier.solidWidth,
          defined: definedY,
          ...clipOpt,
        }),
      );
      seriesOrder.push(...encounterOrder(solidData));
      pushLoneDots(solidData, tier.solidWidth);
    }
  }

  // Data-point markers (spec.points): a filled dot at each finite point, on top of the lines.
  // The tier-by-tier dashed-then-solid order matches the line groups so post-render tagging maps
  // each <circle> to its series (one tagging entry per circle, in this exact DOM order) → dots dim
  // with the legend like the lines. Pane charts use a slightly smaller radius.
  const pointData = spec.points ? pointSource.filter((r) => Number.isFinite(r._y)) : [];
  if (pointData.length) {
    overlay.push(
      Plot.dot(pointData, {
        x: xField,
        y: "_y",
        fill: "series",
        // Distinct symbol per series (accessibility): mapped via the symbol scale below so
        // series can be told apart without relying on color.
        symbol: "series",
        r: ctx.pane ? MARK_LINE_POINT_PANE_R : MARK_LINE_POINT_R,
        stroke: "#ffffff",
        strokeWidth: 1,
        ...clipOpt,
      }),
    );
  }

  // Line-end names last, so they paint over every line they sit beside.
  const seriesTexts: NonNullable<MarkLayers["seriesTexts"]> = [];
  if (drawsEndLabels(spec)) overlay.push(...endLabelMarks(data, spec, ctx, seriesTexts));

  // Categorical x (xField "_xc"): a line connects category points, so use a POINT scale (points
  // span the axis with only a small edge inset) instead of the bar BAND scale (whose outer
  // padding + half-bandwidth pushes the first/last point well inside the plot — wasted space on
  // a line). The band axis labels resolve to the same positions, so they stay aligned.
  const categorical = xField === "_xc";
  const xScaleOpts = categorical ? { type: "point" as const, padding: 0.08 } : undefined;

  // Shares the g[aria-label="line"] namespace with overlay marks (marks/overlay.ts): this selector
  // also matches an overlay's path, and is safe only because overlay marks paint AFTER the data
  // marks (so their paths sort later in DOM order) and assemble-plot.ts's tagging loop bounds by
  // `i < seriesOrder.length`, leaving those later indices untouched by this entry.
  const tagging = [{ selector: 'g[aria-label="line"] path', seriesOrder }];
  if (loneSeriesOrder.length) {
    tagging.push({ selector: `.${LONE_POINT_CLASS} circle`, seriesOrder: loneSeriesOrder });
  }
  // Shade fills get data-series too, so legend hover/pin/dim covers them with no extra wiring.
  if (shadeSeriesOrder.length) {
    tagging.push({
      selector: `g.${SHADE_CLASS} path`,
      seriesOrder: shadeSeriesOrder,
      ...(shadeAnnotationOrder.some((k) => k != null) ? { annotationOrder: shadeAnnotationOrder } : {}),
    });
  }
  // Per-series symbol scale for the markers (series → distinct shape, in MARKER_SYMBOLS order).
  // A pane takes each series' position in the FIGURE's list, the one the figure legend keys.
  let symbolScaleOpts: { domain: string[]; range: string[] } | undefined;
  if (pointData.length) {
    const symbolSeries = ctx.seriesNames ?? seriesOrder;
    symbolScaleOpts = {
      domain: symbolSeries,
      range: symbolSeries.map((s, i) => markerSymbolForSeries(s, i, ctx.paletteSeries)),
    };
    // Symbol markers render as <path>; tag each (DOM order == pointData order) with its series
    // so the dots dim with the legend exactly like the lines.
    tagging.push({
      selector: 'g[aria-label="dot"] path',
      seriesOrder: pointData.map((r) => r.series),
    });
  }

  return {
    seriesTexts,
    underlay,
    overlay,
    tagging,
    dashedNames,
    dots: spec.points ? dotsAt(pointData, xField) : loneDots,
    ...(xScaleOpts ? { xScaleOpts } : {}),
    ...(symbolScaleOpts ? { symbolScaleOpts } : {}),
  };
}
