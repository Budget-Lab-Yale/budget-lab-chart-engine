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
import { areaBandRuns, areaDrawRows, areaStack, stackSequence } from "./stack-order";
import { lonePoints } from "./line";
import { clampSpanToPinnedX } from "../../spec/x-bounds";
import { MARK_LINE_POINT_R, MARK_LINE_POINT_PANE_R } from "../theme";

/** Stamped on the dots an area draws: at a single x under `points`, and at a value between blanks
 *  (see buildAreaMarks). */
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
  const sorted = areaDrawRows(data, stackSeq, xField);
  const blank = (r: PreparedRow): boolean => !Number.isFinite(r._y);
  const stack = areaStack(sorted);

  // A blank adds nothing to the stack and leaves a gap in its own band; the bands above rest on the
  // bands below it there. Plot's stack gives a blank row a zero-height place at the positive total, and
  // the area mark ignores `defined`, so the band would pinch through it: blank the stacked channels
  // instead. Only with a blank, so any other area is handed to Plot as it always was.
  type Column = { transform: (data: unknown) => ArrayLike<number> };
  const gapped = <T extends object>(stacked: T): T => {
    const cut = (c: Column): Column => ({
      ...c,
      transform: (d) => Array.from(c.transform(d), (v, i) => (blank(sorted[i]!) ? NaN : v)),
    });
    const { y1, y2 } = stacked as unknown as { y1: Column; y2: Column };
    return { ...stacked, y1: cut(y1), y2: cut(y2) };
  };
  const band = {
    x: xField,
    y: "_y",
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
  const overlay: unknown[] = [
    Plot.areaY(sorted, sorted.some(blank) ? gapped(Plot.stackY(band)) : band),
  ];

  const xKey = (r: PreparedRow): unknown => {
    const v = (r as unknown as Record<string, unknown>)[xField];
    return v instanceof Date ? v.getTime() : v;
  };
  const drawn = sorted.filter((r) => !blank(r));
  const oneX = drawn.every((r) => xKey(r) === xKey(drawn[0]!));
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
  // With values at one x only there is no stretch of band to fade, so no veil: the dots there draw
  // hollow instead (below). (A veil at one x has no width, and Plot spans the whole frame with a rect
  // on an axis of one value.)
  const veil: unknown[] = [];
  const overVeil: unknown[] = [];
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
  const present = stackSeq.filter((s) => sorted.some((r) => r.series === s && !blank(r)));
  const tagging: MarkLayers["tagging"] = [{ selector: 'g[aria-label="area"] path', seriesOrder: present, fill: true as const }];

  // `points` on an area whose rows all share one x (an explorer range of one year sets it,
  // spec/controls.ts): the bands have no width there, so each series' stack top draws as a dot of
  // its colour, emitted in stack order. So does a value with a blank on each side of it (or a blank and
  // the series' end), whose piece of band has no width either. Any other area draws no dots, `points`
  // or not.
  const hasBlank = new Set(sorted.filter(blank).map((r) => r.series));
  const dotRows =
    spec.points === true && oneX ? drawn : lonePoints(sorted, (r) => !blank(r)).filter((r) => hasBlank.has(r.series));
  // A dot where every series is projected is hollow, as a projected timeline event is, and no dot is
  // under the veil, whose edge would cut one in half.
  const isHollow = (r: PreparedRow): boolean => byX.get(xKey(r))!.allProjected;
  const dotLayer = veil.length ? overVeil : overlay;
  const dots: DrawnDot[] = [];
  const dotSeries: string[] = [];
  if (dotRows.length) {
    const top = (r: PreparedRow): number => stack.get(r)!.y2;
    const r = ctx.pane ? MARK_LINE_POINT_PANE_R : MARK_LINE_POINT_R;
    for (const hollow of [false, true]) {
      const group = dotRows.filter((d) => isHollow(d) === hollow);
      if (!group.length) continue;
      dotLayer.push(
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

  return {
    underlay: [],
    overlay,
    tagging,
    dashedNames: new Set<string>(),
    bandRuns: areaBandRuns(sorted, stack, xField),
    ...(veil.length ? { veil } : {}),
    ...(overVeil.length ? { overVeil } : {}),
    ...(dots.length ? { dots } : {}),
    ...(xScaleOpts ? { xScaleOpts } : {}),
  };
}
