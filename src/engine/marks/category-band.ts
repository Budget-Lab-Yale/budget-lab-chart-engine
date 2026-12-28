// The horizontal category band shared by the one-row-per-category builders: bar.ts (single-series
// and grouped), stacked.ts and dumbbell.ts. `columns.section` groups the rows into sections; every section after the
// first is set off by a fixed section gap (axes.ts sectionGapPx) that holds its bold header, and the
// first section's header sits in the top margin. Sectioned charts put the band on `fy` row facets (a mark
// with fy-bound header marks but a plain `y` band makes Plot facet the whole plot from the headers
// alone — the fig09/fig10 phantom-facet defect), so every builder composes the band here and they
// cannot drift apart.
import { ownValue } from "../../spec/own-key";
import type { ChartSpec } from "../../spec/types";
import {
  tblFacetGroupYAxis,
  tblSectionTopHeader,
  sectionGapPx,
  sectionHeaderLift,
  horizontalValueAxisMargins,
  horizontalLeftGutter,
  SECTION_LABEL_INDENT,
  FACETED_CAT_LABEL_PX,
} from "../axes";
import { TBL_MARGIN_TOP } from "../theme";
import type { MarkLayers, PreparedRow } from "./index";

// Outer padding fraction for the horizontal category band, with `align: 0` so the (small) outer
// pad goes to the BOTTOM only — the first bar then sits flush at marginTop (no empty band above it).
export const HBAND_PADDING_OUTER = 0.02;
/** Inner padding fraction between the rows of that band. */
export const HBAND_PADDING_INNER = 0.2;
/** Band padding (inner and outer) of an unsectioned horizontal stack's category band. */
export const HSTACK_BAND_PADDING = 0.2;
/** Inner and outer padding of the VERTICAL category band: single-series and grouped bars (the
 *  grouped figure's `fx` group band), vertical stacks and waterfalls. `pane_widths: "equal-bar"`
 *  (figure.ts) reads these too: a band of n bars spans n + 2·outer − inner steps, so a column's
 *  width has to follow that span, not n, for its bars to match another column's. */
export const VBAND_PADDING_INNER = 0.2;
export const VBAND_PADDING_OUTER = 0.2;
/** Band padding (inner and outer) of an unsectioned horizontal dumbbell's category band. */
export const HDUMBBELL_BAND_PADDING = 0.4;
/** Bottom margin of an unsectioned horizontal dumbbell: one value-tick row. */
export const HDUMBBELL_MARGIN_BOTTOM = 22;

/** The vertical geometry of a horizontal bar, stack or dumbbell's row band as its builder draws it
 *  (bar.ts, stacked.ts, dumbbell.ts, and fyCategoryBandLayer below), for the height model
 *  (figure.ts). `margins` is the top plus bottom margin; `inner` and `outer` the band's padding
 *  fractions. Over n rows drawn in rowsPx, Plot's band step is rowsPx / max(1, n − inner + 2·outer),
 *  rounded down to whole px when that wastes at most 30px in all (its autoScaleRound). `minTop` is the
 *  least top margin a dumbbell's gap-column header needs (pane.ts singleChartGapHeaderPx), `tickExtra` what
 *  value ticks of several lines add (axes.ts valueTickExtraPx). */
export function rowBandGeometry(
  chartType: ChartSpec["chartType"],
  xAxisTicks: ChartSpec["x_axis_ticks"],
  sectioned: boolean,
  minTop = 0,
  tickExtra = 0,
): { margins: number; inner: number; outer: number } {
  const rows = { inner: HBAND_PADDING_INNER, outer: HBAND_PADDING_OUTER };
  if (sectioned) {
    // Every sectioned chart puts its rows on fy, with the first section's header in the top margin.
    const m = horizontalValueAxisMargins(chartType === "dumbbell" ? undefined : xAxisTicks, {
      sectioned: true,
      topHeaderLift: sectionHeaderLift(FACETED_CAT_LABEL_PX),
      tickExtra,
    });
    return { margins: Math.max(m.marginTop, minTop) + m.marginBottom, ...rows };
  }
  if (chartType === "dumbbell") {
    return { margins: Math.max(TBL_MARGIN_TOP, minTop) + HDUMBBELL_MARGIN_BOTTOM + tickExtra, inner: HDUMBBELL_BAND_PADDING, outer: HDUMBBELL_BAND_PADDING };
  }
  const m = horizontalValueAxisMargins(xAxisTicks, { tickExtra });
  return {
    margins: m.marginTop + m.marginBottom,
    ...(chartType === "stacked" ? { inner: HSTACK_BAND_PADDING, outer: HSTACK_BAND_PADDING } : rows),
  };
}

type Header = { category: string; label: string };

export interface CategoryBand {
  /** Whether `columns.section` applies: horizontal, and some row carries a section. */
  sectioned: boolean;
  /** The categories in data-encounter order. */
  categories: string[];
  /** The band domain: the categories, section-grouped when sectioned. */
  bandDomain: string[];
  /** The categories in drawn order (== bandDomain). With fy faceting Plot emits marks facet by facet
   *  in this order, so DOM-order tagging must follow it, not encounter order. */
  drawnOrder: string[];
  sectionHeaders: Header[];
  topSectionHeader: Header | null;
  /** Sectioned: each drawn section's value → its categories in drawn order. */
  sectionRows?: Map<string, string[]>;
}

/** The non-empty category values of `catField`, in data-encounter order — declaration /
 *  `category_order` is authoritative (the pane already sorted the rows by it upstream). */
export function encounterCategories(data: readonly PreparedRow[], catField: string): string[] {
  const categories: string[] = [];
  const seen = new Set<string>();
  for (const r of data) {
    const cat = (r as unknown as Record<string, unknown>)[catField] as string | undefined;
    if (typeof cat === "string" && cat !== "" && !seen.has(cat)) {
      seen.add(cat);
      categories.push(cat);
    }
  }
  return categories;
}

/** Group `categories` (encounter order) into sections. Section order: `section_order` (filter +
 *  order), else encounter order; within a section, encounter order. A category belongs to the
 *  section of its first row. Unsectioned: the band is just `categories`.
 *  Horizontal panes pass the figure's row order as `categories` and its sections as `sharedSectionOf`
 *  (MarkContext.sharedSectionOf), so every pane groups the same rows into the same sections, and opens
 *  its section gaps before the same rows, whatever its own rows hold. */
export function categoryBand(
  data: PreparedRow[],
  catField: string,
  categories: string[],
  spec: ChartSpec,
  horizontal: boolean,
  sharedSectionOf?: ReadonlyMap<string, string>,
): CategoryBand {
  const sectioned = horizontal && (sharedSectionOf != null || data.some((r) => r._section != null));
  if (!sectioned) {
    return { sectioned, categories, bandDomain: categories, drawnOrder: categories, sectionHeaders: [], topSectionHeader: null };
  }
  const sectionOf = new Map<string, string>(sharedSectionOf ?? []);
  if (!sharedSectionOf) {
    for (const r of data) {
      const cat = (r as unknown as Record<string, unknown>)[catField] as string | undefined;
      if (cat && r._section != null && !sectionOf.has(cat)) sectionOf.set(cat, r._section);
    }
  }
  const encountered: string[] = [];
  const seenSec = new Set<string>();
  for (const cat of categories) {
    const s = sectionOf.get(cat) ?? "";
    if (!seenSec.has(s)) {
      seenSec.add(s);
      encountered.push(s);
    }
  }
  const order =
    spec.section_order && spec.section_order.length
      ? spec.section_order.filter((s) => seenSec.has(s))
      : encountered;
  const labelOf = (s: string): string => ownValue(spec.section_labels, s) ?? s;
  const domain: string[] = [];
  const sectionRows = new Map<string, string[]>();
  const sectionHeaders: Header[] = [];
  let topSectionHeader: Header | null = null;
  for (const s of order) {
    const catsInSection = categories.filter((cat) => (sectionOf.get(cat) ?? "") === s);
    if (!catsInSection.length) continue;
    if (!topSectionHeader) {
      topSectionHeader = { category: catsInSection[0] as string, label: labelOf(s) };
    } else {
      sectionHeaders.push({ category: catsInSection[0] as string, label: labelOf(s) });
    }
    for (const cat of catsInSection) domain.push(cat);
    sectionRows.set(s, catsInSection);
  }
  return {
    sectioned,
    categories,
    bandDomain: domain,
    drawnOrder: domain,
    sectionHeaders,
    topSectionHeader,
    sectionRows,
  };
}

/** The left gutter for a horizontal category band: wide enough for the longest label, plus the
 *  section indent when sectioned. A horizontal pane takes its figure's (`shared`) instead. */
export function bandGutter(categories: string[], catFont: number, sectioned: boolean, shared?: number): number {
  return shared ?? horizontalLeftGutter(categories, { fontSize: catFont, indent: sectioned ? SECTION_LABEL_INDENT : 0 });
}

/** The fy layer pieces for a category band on `fy` row facets: the band scale, the left-gutter
 *  category labels + section headers, the section gaps, and the margins. For an unsectioned band the
 *  header marks and gaps contribute nothing. `hideLabels` (a horizontal pane right of the label
 *  column) draws no labels or headers; the band, gaps and margins are unchanged, so its rows align. */
export function fyCategoryBandLayer(
  band: CategoryBand,
  opts: { gutter: number; catFont: number; xAxisTicks: ChartSpec["x_axis_ticks"]; tickExtra: number; hideLabels?: boolean },
): Pick<MarkLayers, "fyScaleOpts" | "xAxisMarks" | "marginLeft" | "marginTop" | "marginBottom" | "sectionGaps" | "sectionRows"> {
  const { gutter, catFont } = opts;
  const lift = sectionHeaderLift(catFont);
  return {
    // Declaration order; never auto-sort (Style-Guide §9). No axis: labelled by the marks below.
    fyScaleOpts: { domain: band.bandDomain, paddingInner: HBAND_PADDING_INNER, paddingOuter: HBAND_PADDING_OUTER, align: 0, axis: null },
    xAxisMarks: opts.hideLabels
      ? []
      : [
          ...tblFacetGroupYAxis(band.categories, gutter, catFont, band.sectioned ? SECTION_LABEL_INDENT : 0),
          ...band.sectionHeaders.flatMap((h) => tblSectionTopHeader(h, gutter, lift, catFont)),
          ...(band.topSectionHeader ? tblSectionTopHeader(band.topSectionHeader, gutter, lift, catFont) : []),
        ],
    marginLeft: gutter,
    ...(band.sectionHeaders.length
      ? { sectionGaps: { before: band.sectionHeaders.map((h) => h.category), px: sectionGapPx(catFont) } }
      : {}),
    ...(band.sectionRows ? { sectionRows: band.sectionRows } : {}),
    ...horizontalValueAxisMargins(opts.xAxisTicks, {
      sectioned: band.sectioned,
      tickExtra: opts.tickExtra,
      ...(band.topSectionHeader ? { topHeaderLift: lift } : {}),
    }),
  };
}
