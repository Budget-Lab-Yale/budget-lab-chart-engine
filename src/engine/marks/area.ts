// Area chart mark builder. Stacked areas for multi-series (Plot.areaY applies the stack transform
// by default); a single series degenerates to one band filled to the zero baseline. Borrows the
// line builder's structure — the generic chrome (axes, gridlines, zero baseline, annotations) is
// added by assemblePlot, and the coordinated crosshair is driven by the prepared data, not the
// mark type, so it works here unchanged.
import { Plot } from "../vendor";
import type { ChartSpec } from "../../spec/types";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";
import { dotsAt, type DrawnDot } from "./drawn-dots";
import { splitProjectedRuns } from "./projected";
import { areaLayout, seriesBandRuns, stackSequence } from "./stack-order";
import { hatchedFills } from "../hatch";
import type { PaintedMark } from "../callout-ink";
import { clampSpanToPinnedX } from "../../spec/x-bounds";
import { MARK_LINE_POINT_R, MARK_LINE_POINT_PANE_R } from "../theme";

/** Stamped on the dots an area with a single x draws under `points` (see buildAreaMarks). */
export const AREA_POINT_CLASS = "tbl-area-point";

/** Ring width of a projected (hollow) dot. */
const HOLLOW_W = 1.5;

export function buildAreaMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const { xField } = ctx;

  const seriesNames = ctx.seriesNames ?? [];
  // Stacking order (bottom→top): the dynamic stackOrder when the live layer supplies one
  // (selected-to-bottom restacking), else series_order. Any series missing from stackOrder keeps
  // its series_order position after the listed ones. A series-snapped callout reads the same order
  // (pane.ts, via stack-order.ts).
  const stackSeq = stackSequence(seriesNames, ctx.stackOrder);

  // Rows bottom series first (Plot stacks z groups in first-appearance order), each series along x.
  // A copy: the hover, the downloaded data and the callouts read `data` in its own order.
  const layout = areaLayout(data, stackSeq, xField);
  const { rows: sorted, stack, turns } = layout;

  // Plot stacks the rows itself unless some series has an empty place in the stack (areaLayout), which
  // Plot would put at the positive total whatever its series' own place.
  const band = {
    x: xField,
    z: "series",
    fill: "series",
    // Hairline separator between stacked bands (and a clean edge on a single fill): white,
    // matching the chart background.
    stroke: "#FFFFFF",
    strokeWidth: 0.75,
    // Truncated value axis (see assemblePaneResult's clip gate): a stack top above a hard `max`
    // would otherwise paint over the title and legend. The veil below spans yDomain, so it is
    // already inside the frame and needs no clip.
    ...(ctx.clipMarks ? { clip: true as const } : {}),
  };

  // Single filled band (one series) vs stacked bands (many): the same areaY call covers both —
  // with one z group it fills to the zero baseline.
  // A row with no place ahead of each change of side ends the outline's piece there: Plot starts a new one
  // in the same path, so a series still has one path.
  const outline = turns.size ? sorted.flatMap((r) => (turns.has(r) ? [{ ...r }, r] : [r])) : sorted;
  const overlay: unknown[] = [
    Plot.areaY(
      outline,
      layout.tapered
        ? { ...band, y1: (r: PreparedRow) => stack.get(r)?.y1 ?? NaN, y2: (r: PreparedRow) => stack.get(r)?.y2 ?? NaN }
        : { ...band, y: "_y" },
    ),
  ];

  const xKey = (r: PreparedRow): unknown => {
    const v = (r as unknown as Record<string, unknown>)[xField];
    return v instanceof Date ? v.getTime() : v;
  };
  const oneX = sorted.every((r) => xKey(r) === xKey(sorted[0]!));
  /** Each x, and whether every row there is flagged projected. */
  const byX = new Map<unknown, { x: unknown; allProjected: boolean }>();
  for (const r of data) {
    const entry = byX.get(xKey(r));
    const projectedHere = r._projected === true;
    if (entry) entry.allProjected = entry.allProjected && projectedHere;
    else byX.set(xKey(r), { x: (r as unknown as Record<string, unknown>)[xField], allProjected: projectedHere });
  }

  // Projected-range fade veil (task 12): a stacked area can't split per-series like the line
  // builder does — a per-series projected sub-range would need its OWN areaY z-group, which
  // would double-count / misalign Plot's stack transform. Instead, paint a translucent WHITE
  // rect over the x-range(s) where EVERY in-scope series is flagged projected, painted on top of
  // the stacked fill. Returned in its own `veil` layer (NOT `overlay` — see fix-wave I1) so
  // assemblePlot can paint xAxis marker rules above it while keeping the fill exactly where it
  // paints today. This is conservative and documented as a known limitation: a stack has no way
  // to visually express ONE series' projected flag without affecting the read of the other
  // series sharing that x, so an x where only SOME series are flagged is NOT faded.
  //
  // Reuses the exact run-boundary/extension algorithm the line builder uses (splitProjectedRuns)
  // over a synthetic one-row-per-x "virtual series", so the veil's edges extend to the adjacent
  // ACTUAL x exactly like the line's dashed connector does (an edge run — no adjacent actual x on
  // that side, e.g. a trailing forecast — clamps to the run's own x extent).
  //
  // With one x only there is no stretch of band to fade, so no veil: the dots there draw
  // hollow instead (below). (A veil at one x has no width, and Plot spans the whole frame with a rect
  // on an axis of one value.)
  const veil: unknown[] = [];
  let unseen: MarkLayers["unseen"];
  const fades: PaintedMark[] = [];
  if (spec.projected_field && ctx.yDomain && !oneX) {
    const [y1, y2] = ctx.yDomain;
    const entries = Array.from(byX.values());
    // Numeric/temporal: sort by the parsed value so the virtual sequence is true x-order even if
    // the input happens to be series-major with series covering different x subsets. Categorical
    // x keeps Map insertion order, which already matches dataInScope's resolved category order
    // (x_order is applied upstream in renderPane before the mark builder runs).
    if (xField === "_xn" || xField === "_xd") {
      entries.sort((a, b) => {
        const av = xField === "_xd" ? (a.x as Date | null)?.getTime() ?? 0 : (a.x as number);
        const bv = xField === "_xd" ? (b.x as Date | null)?.getTime() ?? 0 : (b.x as number);
        return av - bv;
      });
    }
    // _y: 0 is a finite sentinel (every real x has data for at least one series) so
    // splitProjectedRuns' null-boundary rule never fires on this synthetic sequence.
    const virtualRows = entries.map(
      (v) => ({ series: " veil", time: "", _y: 0, _projected: v.allProjected, [xField]: v.x }) as unknown as PreparedRow,
    );
    const { projected: veilRuns } = splitProjectedRuns(virtualRows);
    const bySeg = new Map<string, PreparedRow[]>();
    for (const r of veilRuns) {
      const seg = (r as unknown as { _seg: string })._seg;
      const bucket = bySeg.get(seg);
      if (bucket) bucket.push(r);
      else bySeg.set(seg, [r]);
    }
    const fillOpacity = spec.projected_style?.fillOpacity ?? 0.2;
    if (fillOpacity <= 0) unseen = Array.from(bySeg.values(), (rows) => rows.map((r) => xKey(r) as number | string));
    const veilRects = Array.from(bySeg.values()).flatMap((rows) => {
      const x1 = (rows[0] as unknown as Record<string, unknown>)[xField];
      const x2 = (rows[rows.length - 1] as unknown as Record<string, unknown>)[xField];
      // A pinned xAxisPolicy bound is hard: cut the veil at it, and drop a run wholly past it, so
      // the white rect never paints over the margin. Identity without a pinned bound.
      if (typeof x1 === "number" && typeof x2 === "number") {
        const cut = clampSpanToPinnedX(spec, x1, x2);
        return cut ? [{ x1: cut[0], x2: cut[1], y1, y2 }] : [];
      }
      return [{ x1, x2, y1, y2 }];
    });
    if (veilRects.length) {
      const at = (x: unknown): number | string => (x instanceof Date ? x.getTime() : (x as number | string));
      for (const v of veilRects) fades.push({ x0: at(v.x1), x1: at(v.x2), lo: y1, hi: y2, fills: ["#FFFFFF"], opacity: 1 - fillOpacity });
      veil.push(
        Plot.rect(veilRects, {
          x1: "x1",
          x2: "x2",
          y1: "y1",
          y2: "y2",
          fill: "#FFFFFF",
          fillOpacity: 1 - fillOpacity,
        }),
      );
    }
  }

  // Plot emits one <path> per z group in STACK order; tag each with its series so legend
  // hover/pin/dim maps correctly even after a restack. A series with no value draws no path.
  const present = stackSeq.filter((s) => sorted.some((r) => r.series === s));
  const tagging: MarkLayers["tagging"] = [{ selector: 'g[aria-label="area"] path', seriesOrder: present, fill: true as const }];

  // `points` on an area whose rows all share one x (an explorer range of one year sets it,
  // spec/controls.ts): the bands have no width there, so each series' stack top draws as a dot of
  // its colour, emitted in stack order. Any other area draws no dots, `points` or not.
  const dotRows = spec.points === true && oneX ? sorted.filter((r) => Number.isFinite(r._y)) : [];
  // A dot where every series is projected is hollow, as a projected timeline event is.
  const isHollow = (r: PreparedRow): boolean => byX.get(xKey(r))!.allProjected;
  const dots: DrawnDot[] = [];
  const dotSeries: string[] = [];
  if (dotRows.length) {
    const top = (r: PreparedRow): number => stack.get(r)!.y2;
    const r = ctx.pane ? MARK_LINE_POINT_PANE_R : MARK_LINE_POINT_R;
    for (const hollow of [false, true]) {
      const group = dotRows.filter((d) => isHollow(d) === hollow);
      if (!group.length) continue;
      overlay.push(
        Plot.dot(group, {
          x: xField,
          y: top,
          // Both sizes end at the same outline.
          ...(hollow
            ? { fill: "#ffffff", stroke: "series", strokeWidth: HOLLOW_W, r: r + 0.5 - HOLLOW_W / 2 }
            : { fill: "series", stroke: "#ffffff", strokeWidth: 1, r }),
          className: AREA_POINT_CLASS,
          ...(ctx.clipMarks ? { clip: true as const } : {}),
        }),
      );
      dots.push(...group.flatMap((d) => dotsAt([{ ...d, _y: top(d) }], xField, r + 0.5)));
      dotSeries.push(...group.map((d) => d.series));
    }
    tagging.push({ selector: `.${AREA_POINT_CLASS} circle`, seriesOrder: dotSeries });
  }

  // Categorical x: areas span a point scale (small edge inset) rather than the bar band scale,
  // matching the line builder so the first/last point sit near the edges.
  const categorical = xField === "_xc";
  const xScaleOpts = categorical ? { type: "point" as const, padding: 0.08 } : undefined;

  const runs = seriesBandRuns(layout, xField);
  return {
    underlay: [],
    overlay,
    paintedBands: () => ({ bands: runs.map(({ series, run }) => ({ run, fills: hatchedFills(spec.series_patterns, series, ctx.colors.get(series) ?? "", undefined) })), fades }),
    tagging,
    dashedNames: new Set<string>(),
    bandRuns: runs.map((b) => b.run),
    ...(veil.length ? { veil } : {}),
    ...(unseen ? { unseen } : {}),
    ...(dots.length ? { dots } : {}),
    ...(xScaleOpts ? { xScaleOpts } : {}),
  };
}
