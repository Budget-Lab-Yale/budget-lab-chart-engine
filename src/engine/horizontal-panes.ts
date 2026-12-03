// Horizontal panes (1.22.0, spec/facet-groups.ts): `columns.facet` on a horizontal bar or stacked chart
// draws one row of side-by-side panes. Every pane draws the SAME rows in the SAME order, and only the
// leftmost one labels them, in a label column to its left. That makes the figure's row order the
// alignment invariant: it is decided once here, over every drawn pane's rows, and handed to each pane
// (RenderOptions.sharedRowOrder). A pane that ordered its own rows put values beside the wrong label
// whenever its data reached the categories in another order (the A38 defect).
//
// renderFigure (figure.ts) lays the panes out; the height model is horizontalPanesHeight there.
import type { ChartSpec } from "../spec/types";
import type { TidyRow } from "../data/index";
import { resolveColumns, SINGLE_SERIES_KEY } from "../spec/columns";
import { figurePaneValues } from "../spec/panes";
import { labelsRepeatAcrossSections, rowsInSectionOrder } from "../spec/section-key";
import { horizontalLeftGutter, FACETED_CAT_LABEL_PX, SECTION_LABEL_INDENT } from "./axes";
import { drawnRowOrder } from "./pane";
import { normalizeSpec } from "./util";
import { SHARED_LABELLESS_MARGIN_LEFT } from "./theme";

/** The gap (px) between two horizontal panes, live and in the PNG export. */
export const HPANE_GAP = 20;

/** A horizontal pane's title: section-header type (13px bold), left-aligned at the pane's plot edge. */
export const HPANE_TITLE_FONT_PX = 13;

/** The figure's one row order. `categories` are category keys (`_xc`) in drawn order; `sectionOf`
 *  maps each to its section, null without sections; `sectionKeyed` is whether a label repeats across
 *  sections, so rows are keyed by section and category (spec/section-key.ts). */
export interface PaneRowOrder {
  categories: string[];
  sectionOf: Map<string, string> | null;
  sectionKeyed: boolean;
}

/** The rows of every pane the figure draws, pane by pane in pane order. */
function drawnPaneRows(spec: ChartSpec, rows: TidyRow[]): TidyRow[] {
  const facet = resolveColumns(spec, rows).facet;
  if (!facet) return rows;
  return figurePaneValues(spec, rows, facet).flatMap((v) => rows.filter((r) => (r[facet] as string) === v));
}

/** The row order every pane of a horizontal-panes figure draws, computed ONCE over the rows of every
 *  drawn pane by a pane's own row rule (pane.ts drawnRowOrder: `x_order`, then the order the rows reach
 *  the categories; sections in `section_order`, else as reached). The panes' rows are read pane by
 *  pane in pane order, so the order is the leftmost pane's own: it is the pane that labels them.
 *  Validation gives every pane the same categories (and sections), so no pane draws a row this lacks. */
export function sharedPaneRowOrder(spec: ChartSpec, rows: TidyRow[]): PaneRowOrder {
  spec = normalizeSpec(spec);
  const drawn = drawnPaneRows(spec, rows);
  const cols = resolveColumns(spec, rows);
  const section = cols.section;
  // Keyed when a label repeats across sections in ANY drawn pane's rows (as a pane's row prep reads
  // them, before series_order scopes them), and then in every pane alike: a pane deciding over its own
  // rows alone could key them where another did not, and draw under keys this order does not hold.
  const sectionKeyed = section
    ? labelsRepeatAcrossSections(
        rowsInSectionOrder(drawn, spec.section_order, (r) => r[section] as string),
        (r) => r[cols.x] as string,
        (r) => r[section] as string,
      )
    : false;
  const { categories, sectionOf } = drawnRowOrder(spec, drawn, sectionKeyed);
  return { categories, sectionOf, sectionKeyed };
}

/** The series a horizontal pane lays its rows out for. When `columns.series` is the facet column, each
 *  pane draws one series, its own: `[paneValue]`, one bar per row in the pane's colour. Otherwise the
 *  figure's series, the same for every pane: the series of the drawn panes' rows (a blank series cell is
 *  the series ""), in `series_order` when set (which also filters) and else in the order the rows reach
 *  them. More than one means grouped bars in every pane. */
export function sharedPaneSeries(spec: ChartSpec, rows: TidyRow[], paneValue: string): string[] {
  spec = normalizeSpec(spec);
  const cols = resolveColumns(spec, rows);
  const series = cols.series;
  if (series && series === cols.facet) return [paneValue];
  const section = cols.section;
  const drawn = rowsInSectionOrder(drawnPaneRows(spec, rows), spec.section_order, section ? (r) => r[section] as string : null);
  const seen: string[] = [];
  for (const r of drawn) {
    const s = series ? ((r[series] as string | undefined) ?? "") : SINGLE_SERIES_KEY;
    if (!seen.includes(s)) seen.push(s);
  }
  return spec.series_order?.length ? spec.series_order.filter((s) => seen.includes(s)) : seen;
}

/** The figure's label column (px): the leftmost pane's left gutter, wide enough for the longest of the
 *  shared row labels at the horizontal label font, plus the section indent when sectioned, as a single
 *  chart's (marks/category-band.ts bandGutter). */
export function horizontalPanesGutter(spec: ChartSpec, order: PaneRowOrder): number {
  return horizontalLeftGutter(order.categories, {
    fontSize: FACETED_CAT_LABEL_PX,
    indent: order.sectionOf ? SECTION_LABEL_INDENT : 0,
  });
}

/** Where a pane's title starts within its cell: its plot's left edge, the label column in the leftmost
 *  pane and the label-less margin in the others. */
export function horizontalPaneTitleDx(col: number, gutter: number): number {
  return col === 0 ? gutter : SHARED_LABELLESS_MARGIN_LEFT;
}
