// Facet-aware chrome collapse. Plot's `fx` faceting (grouped bars) repeats the engine's
// chrome marks inside EVERY facet frame: the gridlines + zero baseline become segmented
// per group, and the y-tick labels render once PER facet instead of once at the left
// margin. The Style-Guide requires CONTINUOUS gridlines spanning the full plot and y-tick
// labels ONCE at the left edge.
//
// In the vendored Plot 0.6.16 the clean Plot-native "render once" path is not available
// (`facet:"super"` is rejected for y-scaled marks; `facet:null` does not suppress the
// per-facet repetition — see task A6.5). So this module does a deterministic post-render
// DOM pass: it operates on the known Plot output structure (per-facet translated <g>s,
// tagged via findable classNames) with no Date.now / Math.random, so repeated renders stay
// byte-identical.
//
// Reusable for B3 (fx+fy small-multiples grids): `collapseFacetChrome` takes the facet
// geometry (column count now; a `rows` dimension is the documented extension point below).


/** ClassName stamped on the light-gridline ruleY mark (assemble-plot / axes). */
export const GRIDLINE_CLASS = "tbl-gridline";
/** ClassName stamped on the zero-baseline ruleY mark (assemble-plot). */
export const ZERO_BASELINE_CLASS = "tbl-zero-baseline";
/** ClassName already carried by the y-tick-label text mark (axes.gridAndYLabels). */
export const Y_TICK_LABEL_CLASS = "tbl-y-tick-label";
/** ClassName stamped on the value-axis tick-label text mark in the HORIZONTAL (fy) layout
 *  (assemble-plot) so the fy collapse can find the per-facet copies. */
export const X_TICK_LABEL_CLASS = "tbl-x-tick-label";
/** Horizontal value-axis tick labels drawn at the TOP (x_axis_ticks "top"/"both"). Collapsed to a
 *  single row at the plot top by collapseFacetChromeY (the first facet's row is already at the top). */
export const X_TICK_LABEL_TOP_CLASS = "tbl-x-tick-label-top";
/** ClassName PREFIX stamped on each yAxisPolicy reference-line ruleY (assemble-plot appends a
 *  per-marker index). The fx-facet collapse stretches each to the full plot width so the line
 *  runs edge-to-edge like a line chart instead of stopping at each facet's frame. */
export const ANNOTATION_LINE_CLASS = "tbl-annotation-line";
/** ClassName PREFIX stamped on each HORIZONTAL value-axis marker ruleX (assemble-plot appends a
 *  per-marker index) — grouped horizontal bars only (fy row facets repeat the rule per band). The
 *  fy collapse keeps one copy and stretches it to the full plot height so the rule runs
 *  top-to-bottom like the zero baseline. Single-band horizontal charts are untagged (no facets,
 *  nothing to collapse → byte-identical output). */
export const X_ANNOTATION_LINE_CLASS = "tbl-annotation-vline";
/** ClassName PREFIX stamped on an `annotations.bands` rect (assemble-plot appends a per-band index)
 *  — ONLY when that band is keyed in the legend, so the post-render pass can tag it with the
 *  annotation key that drives legend hover-dim. An unkeyed band stays untagged and byte-identical. */
export const X_BAND_CLASS = "tbl-annotation-band";

export interface CollapseFacetChromeOptions {
  /** Outer SVG width in px. Gridlines are stretched to span 0..width (the full pane,
   *  edge to edge), matching the non-faceted band gridline. */
  width: number;
  // Extension point for B3 (fx+fy grids): the `fy` row dimension. A faceted grid repeats
  // the y-chrome once per (column,row) cell. For the single-row `fx` case handled here,
  // every facet shares one y-scale and one row, so we keep the FIRST cell's chrome and
  // stretch gridlines to full width. B3 will add a `rows` count + per-row y-pixel handling
  // (each row band has its own y-scale origin) and keep one column's chrome per row.
}

export interface CollapseFacetChromeYOptions {
  /** What top value ticks of several lines add over a one-line row (px): they grow up from its place. */
  topTickExtra?: number;
  /** Outer SVG height in px (the bottom plot edge is height - marginBottom). */
  height: number;
  /** Top margin in px (the top plot edge). */
  marginTop: number;
  /** Bottom margin in px. */
  marginBottom: number;
  /** Absolute-y section gaps (spreadSections). The continuous gridlines + baseline are drawn as
   *  SEGMENTS that skip each one — so the value axis visibly stops between sections (the section
   *  headers then sit in clear space, crossing no line). Absent → gridlines span the full height. */
  sectionGaps?: Array<[number, number]>;
  /** Value-marker rule classes (`tbl-annotation-vline-N`) that span a block of rows rather than the
   *  plot height: class → the absolute [top, bottom] of the block's rows (blockRowSpan). */
  lineSpans?: ReadonlyMap<string, [number, number]>;
}

/** Subtract a set of [top,bottom] gap ranges from a [top,bottom] span, returning the surviving
 *  sub-segments (in order). PURE. */
function segmentsMinusGaps(
  top: number,
  bottom: number,
  gaps: Array<[number, number]>,
): Array<[number, number]> {
  let segs: Array<[number, number]> = [[top, bottom]];
  for (const [gt, gb] of gaps) {
    const next: Array<[number, number]> = [];
    for (const [st, sb] of segs) {
      if (gb <= st || gt >= sb) { next.push([st, sb]); continue; } // no overlap
      if (gt > st) next.push([st, gt]);
      if (gb < sb) next.push([gb, sb]);
    }
    segs = next;
  }
  return segs.filter(([a, b]) => b - a > 0.5);
}

/** What `svg.scale("fy")` returns in Plot 0.6.16 (the fields spreadSections reads). */
interface FyScale {
  domain: unknown[];
  apply: (v: unknown) => number | undefined;
  step: number;
  paddingInner: number;
}

/** Each sectioned svg's opened gaps, by the row origin (`fy.apply`) a row moves down past: a row
 *  whose origin is beyond `k` of the `thresholds` moved down `k × gapPx`. Recorded for the live
 *  `onRender` geometry (live/plot-geometry.ts), which converts on Plot's own fy scale and so must
 *  add the move spreadSections made after it. Nothing is drawn from it. */
const sectionSpreads = new WeakMap<SVGSVGElement, { thresholds: number[]; gapPx: number }>();

/** How far spreadSections moved the row whose `fy` origin is `fyOrigin` on `svg`: 0 on an svg it
 *  opened no gaps on. The same threshold rule it moves the facet groups by. */
export function sectionShiftAt(svg: SVGSVGElement, fyOrigin: number): number {
  const spread = sectionSpreads.get(svg);
  if (!spread) return 0;
  return spread.thresholds.filter((th) => fyOrigin > th).length * spread.gapPx;
}

/** The absolute [top, bottom] of the rows `first` to `last` of a sectioned `fy` plot, after
 *  spreadSections opened its gaps: the top of `first`'s band and the bottom of `last`'s. A block of
 *  rows lies within one section, so no gap falls between them. */
export function blockRowSpan(svg: SVGSVGElement, first: string, last: string): [number, number] {
  const scaleFn = (svg as unknown as { scale?: (name: string) => unknown }).scale;
  const fy = typeof scaleFn === "function" ? (scaleFn.call(svg, "fy") as (FyScale & { bandwidth: number }) | undefined) : undefined;
  const top = fy?.apply(first);
  const bottom = fy?.apply(last);
  if (top == null || bottom == null || !Number.isFinite(top) || !Number.isFinite(bottom) || typeof fy?.bandwidth !== "number") {
    throw new Error("blockRowSpan: Plot's fy scale does not place the block's rows (svg.scale(\"fy\"))");
  }
  return [top + sectionShiftAt(svg, top), bottom + sectionShiftAt(svg, bottom) + fy.bandwidth];
}

/**
 * Open the fixed section gaps of a sectioned `fy` plot in place: every facet group at or below the
 * first row of the k-th non-first section moves down by k × `gapPx`, and the SVG grows by the
 * total. The fy band holds only the categories, so the rows keep the band's pitch and only the gaps
 * between sections are fixed px — empty band slots there made the gap scale with the pitch.
 *
 * Runs straight after Plot.plot, before anything else is appended, when every child `<g>` of a mark
 * group is a facet group `translate(0,ty)` with ty = fy(category) − fy(first category). Returns the
 * absolute-y gap ranges (row slot edge to row slot edge) for collapseFacetChromeY's gridline breaks.
 */
export function spreadSections(svg: SVGSVGElement, { before, gapPx }: { before: string[]; gapPx: number }): Array<[number, number]> {
  if (!before.length) return [];
  const scaleFn = (svg as unknown as { scale?: (name: string) => unknown }).scale;
  const fy = typeof scaleFn === "function" ? (scaleFn.call(svg, "fy") as FyScale | undefined) : undefined;
  // Without the scale the gaps cannot be placed; failing loudly beats a sectioned chart that
  // silently loses them (and its header room) after a Plot upgrade changes `svg.scale`.
  if (!fy?.apply || typeof fy.step !== "number") {
    throw new Error("spreadSections: Plot's fy scale is unavailable (svg.scale(\"fy\")), so the section gaps cannot be opened");
  }
  const origin = fy.apply(fy.domain[0]) ?? 0;
  const starts = before
    .map((c) => fy.apply(c))
    .filter((y): y is number => y != null && Number.isFinite(y))
    .sort((a, b) => a - b);
  if (!starts.length) return [];
  // Half a step of tolerance: a facet origin is a whole-px band start, so this cannot misplace one.
  const thresholds = starts.map((s) => s - origin - fy.step / 2);
  sectionSpreads.set(svg, { thresholds: thresholds.map((th) => th + origin), gapPx });
  for (const mark of Array.from(svg.children)) {
    if (mark.tagName.toLowerCase() !== "g") continue;
    for (const facet of Array.from(mark.children)) {
      if (facet.tagName.toLowerCase() !== "g") continue;
      const m = /^translate\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/.exec(facet.getAttribute("transform") ?? "");
      if (!m) continue;
      const ty = Number(m[2]);
      const k = thresholds.filter((th) => ty > th).length;
      if (k) facet.setAttribute("transform", `translate(${m[1]},${ty + k * gapPx})`);
    }
  }
  const total = starts.length * gapPx;
  const height = Number(svg.getAttribute("height"));
  if (Number.isFinite(height)) svg.setAttribute("height", String(height + total));
  const vb = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite)) {
    svg.setAttribute("viewBox", `${vb[0]} ${vb[1]} ${vb[2]} ${vb[3]! + total}`);
  }
  // A row slot is the band step centred on the row: its edges sit half the inner padding outside
  // the band, so the gap before section k runs from that edge down by gapPx.
  const pad = (fy.paddingInner * fy.step) / 2;
  return starts.map((s, k) => {
    const top = s + k * gapPx - pad;
    return [top, top + gapPx] as [number, number];
  });
}

/** A line collapses to a horizontal full-width rule at a fixed y-pixel. We read the
 *  rendered y from the first facet's lines (deterministic — the shared y-scale puts every
 *  tick at the same y-pixel in every facet). */
function stretchLinesToFullWidth(
  group: SVGGElement,
  leftLocalX: number,
  rightLocalX: number,
): void {
  const lines = group.querySelectorAll<SVGLineElement>("line");
  for (const line of Array.from(lines)) {
    line.setAttribute("x1", String(leftLocalX));
    line.setAttribute("x2", String(rightLocalX));
  }
}

/**
 * Collapse the repeated per-facet chrome of an `fx`-faceted plot in place.
 *
 * - Y-tick labels: keep exactly ONE set (the leftmost facet's, already positioned at the
 *   SVG left edge via the `dx: -marginLeft` offset); remove the duplicate sets.
 * - Gridlines + zero baseline: keep the leftmost facet's group, stretch each line to span
 *   the full plot width (left gridline extension → right plot edge), and remove the
 *   duplicate per-facet groups so the lines read as continuous rules under the group gaps.
 *
 * No-op-safe: callers gate on faceting; if no faceted groups are found this returns
 * without mutating anything.
 */
export function collapseFacetChrome(
  svg: SVGSVGElement,
  { width }: CollapseFacetChromeOptions,
): void {
  // Collapse the repeated label/rule groups identified by className. For each class, the
  // matched groups are the per-facet copies in left-to-right facet order (DOM order, which
  // Plot emits in fx-domain order). We keep the first and drop the rest.
  const collapseDuplicateGroups = (className: string): SVGGElement[] => {
    const groups = Array.from(
      svg.querySelectorAll<SVGGElement>(`g.${className}`),
    );
    if (groups.length <= 1) return groups;
    for (let i = 1; i < groups.length; i++) groups[i]?.remove();
    return groups.length ? [groups[0] as SVGGElement] : [];
  };

  // 1. Y-tick labels: keep ONE set (the leftmost facet's) and strip its facet x-translate so
  //    the labels sit at the absolute left edge, matching the non-faceted band y-axis. Plot
  //    renders the per-facet label copies INSIDE each facet's `<g transform="translate(tx,0)">`;
  //    keeping the first leaves it shifted right by the leftmost facet's origin (tx). The
  //    label text's own dx and the parent offset already place it correctly relative to x=0,
  //    so removing the facet tx (preserving any ty) lands it at the left edge like single-series.
  const yLabelGroup = collapseDuplicateGroups(Y_TICK_LABEL_CLASS)[0];
  if (yLabelGroup) {
    yLabelGroup.setAttribute("transform", `translate(0,${readTranslateY(yLabelGroup)})`);
  }

  // 2 + 3. Gridlines and zero baseline: collapse to the leftmost facet, then stretch its
  // lines to full plot width.
  for (const cls of [GRIDLINE_CLASS, ZERO_BASELINE_CLASS]) {
    const kept = collapseDuplicateGroups(cls);
    const group = kept[0];
    if (!group) continue;

    // The kept group is the leftmost facet's; it is translated by the facet's x origin
    // (`transform="translate(tx,0)"`). Lines are in that local frame. Match the non-faceted
    // band gridline, which spans the FULL pane width (absolute 0 → svgWidth, edge to edge):
    // an `fx`-faceted group otherwise leaves its gridlines inset by the facet padding on the
    // left and the right margin on the right, so they float off the pane edges and the bars
    // read as unbalanced/"pushed". Convert the absolute pane edges into the kept group's
    // local frame by subtracting its tx.
    const tx = readTranslateX(group);
    const leftLocalX = 0 - tx;
    const rightLocalX = width - tx;
    stretchLinesToFullWidth(group, leftLocalX, rightLocalX);
  }

  // 4. Annotation reference lines (yAxisPolicy.markers): each marker is its own indexed class
  // (tbl-annotation-line-N), repeated per facet. Collapse each to its leftmost facet and stretch
  // to the full plot width so the line reads edge-to-edge (matching a non-faceted/line chart).
  const annoClasses = new Set<string>();
  for (const g of Array.from(svg.querySelectorAll<SVGGElement>(`g[class*="${ANNOTATION_LINE_CLASS}-"]`))) {
    for (const c of Array.from(g.classList)) {
      if (c.startsWith(`${ANNOTATION_LINE_CLASS}-`)) annoClasses.add(c);
    }
  }
  for (const cls of annoClasses) {
    const group = collapseDuplicateGroups(cls)[0];
    if (!group) continue;
    const tx = readTranslateX(group);
    stretchLinesToFullWidth(group, 0 - tx, width - tx);
  }
}

/** Read the X translation from a `transform="translate(tx,ty)"` attribute. Deterministic
 *  parse of Plot's emitted transform; returns 0 if absent/unparseable. */
function readTranslateX(el: SVGGElement): number {
  const t = el.getAttribute("transform") ?? "";
  const m = /translate\(\s*(-?[\d.]+)/.exec(t);
  return m ? Number(m[1]) : 0;
}

/** Read the Y translation from a `transform="translate(tx,ty)"` attribute (ty defaults to
 *  0 when only one value is present, matching SVG semantics). Returns 0 if absent. */
function readTranslateY(el: SVGGElement): number {
  const t = el.getAttribute("transform") ?? "";
  const m = /translate\(\s*-?[\d.]+\s*[ ,]\s*(-?[\d.]+)/.exec(t);
  return m ? Number(m[1]) : 0;
}

/** A line collapses to a vertical full-height rule at a fixed x-pixel (the value-tick).
 *  We rewrite each line's y1/y2 (in the kept group's local frame) to span the full plot
 *  height. The shared x-scale puts every value tick at the same x-pixel in every facet, so
 *  reading the first facet's x is deterministic. */
function stretchLinesToFullHeight(
  group: SVGGElement,
  topLocalY: number,
  bottomLocalY: number,
  gapsLocal: Array<[number, number]> = [],
): void {
  const segs = segmentsMinusGaps(topLocalY, bottomLocalY, gapsLocal);
  for (const line of Array.from(group.querySelectorAll<SVGLineElement>("line"))) {
    if (!segs.length) { line.remove(); continue; }
    line.setAttribute("y1", String(segs[0]![0]));
    line.setAttribute("y2", String(segs[0]![1]));
    // Additional surviving segments (a line broken by ≥1 gap): clone the line per extra segment.
    for (let k = 1; k < segs.length; k++) {
      const clone = line.cloneNode(true) as SVGLineElement;
      clone.setAttribute("y1", String(segs[k]![0]));
      clone.setAttribute("y2", String(segs[k]![1]));
      line.parentNode?.insertBefore(clone, line.nextSibling);
    }
  }
}

/** Set every line of `group` to run from `top` to `bottom` (the group's local y): a value marker
 *  that spans one block of rows (collapseFacetChromeY's `lineSpans`). */
export function stretchLinesToSpan(group: SVGGElement, top: number, bottom: number): void {
  for (const line of Array.from(group.querySelectorAll<SVGLineElement>("line"))) {
    line.setAttribute("y1", String(top));
    line.setAttribute("y2", String(bottom));
  }
}

/**
 * Collapse the repeated per-facet chrome of an `fy`-faceted plot (horizontal grouped bars)
 * in place. Mirror of {@link collapseFacetChrome} with the axes swapped (fx→fy, x→y,
 * width→height):
 *
 * - Value-axis tick labels: Plot renders them once PER ROW facet (each at that facet's
 *   bottom). Keep exactly ONE set and re-translate it to sit just below the WHOLE plot
 *   (the bottom plot edge), then drop the duplicates → one value-axis row at the bottom.
 * - Gridlines + zero baseline: keep the FIRST facet's group, stretch each vertical line to
 *   span the full plot height (top plot edge → bottom plot edge) so the value gridlines
 *   read as continuous rules across all row groups; drop the duplicate per-facet groups.
 *
 * No-op-safe: callers gate on fy faceting; if no faceted groups are found this returns
 * without mutating anything.
 */
export function collapseFacetChromeY(
  svg: SVGSVGElement,
  { height, marginTop, marginBottom, sectionGaps: gaps = [], lineSpans, topTickExtra = 0 }: CollapseFacetChromeYOptions,
): void {
  const collapseDuplicateGroups = (className: string): SVGGElement[] => {
    const groups = Array.from(svg.querySelectorAll<SVGGElement>(`g.${className}`));
    if (groups.length <= 1) return groups;
    for (let i = 1; i < groups.length; i++) groups[i]?.remove();
    return groups.length ? [groups[0] as SVGGElement] : [];
  };

  const topAbs = marginTop;
  const bottomAbs = height - marginBottom;

  // 1. Value-axis tick labels: keep one set and move it to the bottom plot edge. The kept
  //    group is the FIRST facet's, translated by that facet's y origin (`translate(0,ty)`);
  //    its labels are positioned relative to the facet's bottom. Re-translate the group so
  //    its content lands at the whole plot's bottom: subtract the facet height implied by
  //    the gridlines, i.e. set the group's ty so its local frame bottom == bottomAbs. We
  //    read the facet's local bottom from its gridline span (top facet runs topLocalY..
  //    bottomLocalY) — but the label group's own local frame already aligns text to the
  //    facet bottom, so translating the group by (bottomAbs - facetBottomAbs) suffices.
  const labelGroups = Array.from(
    svg.querySelectorAll<SVGGElement>(`g.${X_TICK_LABEL_CLASS}`),
  );
  if (labelGroups.length) {
    const kept = labelGroups[0] as SVGGElement;
    // Drop the duplicates first.
    for (let i = 1; i < labelGroups.length; i++) labelGroups[i]?.remove();
    // The kept group is translated to the first facet's origin. Its text sits at the
    // facet's local bottom (frameAnchor:"bottom"). Re-translate it from the first facet's
    // bottom to the whole-plot bottom. The first facet's bottom (absolute) is its ty plus
    // the facet's inner height; we infer the inner height from the first gridline group's
    // local y2 (deterministic, shared y-scale). Fallback: span to bottomAbs directly.
    const ty = readTranslateY(kept);
    const firstGrid = svg.querySelector<SVGGElement>(`g.${GRIDLINE_CLASS}`);
    let facetBottomLocal = bottomAbs - ty; // fallback
    if (firstGrid) {
      const gl = firstGrid.querySelector<SVGLineElement>("line");
      if (gl) facetBottomLocal = Number(gl.getAttribute("y2") ?? facetBottomLocal);
    }
    const facetBottomAbs = ty + facetBottomLocal;
    const dy = bottomAbs - facetBottomAbs;
    if (dy !== 0) {
      const tx = readTranslateX(kept);
      kept.setAttribute("transform", `translate(${tx},${ty + dy})`);
    }
  }

  // 1b. Top value-axis tick labels (x_axis_ticks "top"/"both"): keep the first facet's row and move
  //     it to near the SVG TOP (just under the pane title) — not the plot-area top, which would
  //     leave a big empty band above the ticks. The first facet's local top comes from the gridline
  //     y1; we re-translate so the ticks land at TOP_TICK_PLACE.
  const topLabelGroups = Array.from(svg.querySelectorAll<SVGGElement>(`g.${X_TICK_LABEL_TOP_CLASS}`));
  if (topLabelGroups.length) {
    const TOP_TICK_PLACE = 12 + topTickExtra; // facet-top target; the ticks' own dy (−8) lands the text ~4px down
    const kept = topLabelGroups[0] as SVGGElement;
    for (let i = 1; i < topLabelGroups.length; i++) topLabelGroups[i]?.remove();
    const ty = readTranslateY(kept);
    const firstGrid = svg.querySelector<SVGGElement>(`g.${GRIDLINE_CLASS}`);
    let facetTopLocal = topAbs - ty; // fallback
    if (firstGrid) {
      const gl = firstGrid.querySelector<SVGLineElement>("line");
      if (gl) facetTopLocal = Number(gl.getAttribute("y1") ?? facetTopLocal);
    }
    const dy = TOP_TICK_PLACE - (ty + facetTopLocal);
    if (dy !== 0) {
      const tx = readTranslateX(kept);
      kept.setAttribute("transform", `translate(${tx},${ty + dy})`);
    }
  }

  // 2 + 3. Gridlines and zero baseline: collapse to the first facet, then stretch its lines to full
  //         plot height. The top is extended a few px ABOVE the first bar (topAbs) so the scale has
  //         immediate context above the topmost bar; the zero baseline is not extended (it reads as
  //         a spine and shouldn't float above the data).
  // Section gaps (abs y, from spreadSections): the continuous gridlines/baseline are drawn as
  // segments that skip each gap.
  const GRIDLINE_TOP_EXTEND = 8;
  for (const cls of [GRIDLINE_CLASS, ZERO_BASELINE_CLASS]) {
    const kept = collapseDuplicateGroups(cls);
    const group = kept[0];
    if (!group) continue;
    const ty = readTranslateY(group);
    const top = cls === GRIDLINE_CLASS ? topAbs - GRIDLINE_TOP_EXTEND : topAbs;
    const gapsLocal = gaps.map(([a, b]) => [a - ty, b - ty] as [number, number]);
    stretchLinesToFullHeight(group, top - ty, bottomAbs - ty, gapsLocal);
  }

  // 4. Value-axis marker rules (annotations.xAxis on horizontal bars): each marker is its own
  //    indexed class (tbl-annotation-vline-N), repeated per row facet. Collapse each to the first
  //    facet and stretch to the full plot height (mirrors collapseFacetChrome's step 4 with the
  //    axes swapped; no top extend — like the zero baseline, the rule shouldn't float above the
  //    plot area).
  const annoClasses = new Set<string>();
  for (const g of Array.from(
    svg.querySelectorAll<SVGGElement>(`g[class*="${X_ANNOTATION_LINE_CLASS}-"]`),
  )) {
    for (const c of Array.from(g.classList)) {
      if (c.startsWith(`${X_ANNOTATION_LINE_CLASS}-`)) annoClasses.add(c);
    }
  }
  for (const cls of annoClasses) {
    const group = collapseDuplicateGroups(cls)[0];
    if (!group) continue;
    const ty = readTranslateY(group);
    // A block-scoped marker spans its block's rows, which no section gap crosses.
    const span = lineSpans?.get(cls);
    if (span) stretchLinesToSpan(group, span[0] - ty, span[1] - ty);
    else stretchLinesToFullHeight(group, topAbs - ty, bottomAbs - ty);
  }
}
