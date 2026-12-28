// `columns.facet` on a horizontal chart.
//
// HORIZONTAL PANES (1.22.0). On a horizontal `bar` or `stacked` chart, `columns.facet` makes one ROW
// of at most HORIZONTAL_PANES_MAX side-by-side panes that share their categories (and sections), on
// one shared value axis. `small_multiples` may be omitted: `withDefaultPanes` fills it, and every
// exported render entry (engine/util.ts normalizeSpec) and data validation (validate.ts) run it first,
// so every `spec.small_multiples` site downstream sees a figure. Accepted for archive compatibility
// (State of Tariffs' consumer-prices vintages carry `{mode: shared, columns: 2}`): `mode: shared`, and
// `columns` equal to the pane count. Rejected: any other `columns`, `mode: per-pane` (the value axis
// is always shared), `pane_widths` (panes are equal width), `coordinated_cursor` (hover is always
// coordinated) and a repeated `pane_order` entry (one pane per facet value).
//
// A horizontal DUMBBELL (orientation omitted included) has no panes: `columns.facet` there is a
// validation error, and every exported render entry throws the same message rather than draw it.
// Ruling 80 (1.16.0) drew such a spec as sections by mapping facet -> section, pane_order ->
// section_order and pane_titles -> section_labels; that mapping was exact, so the section spelling
// draws the same chart.
import type { ChartSpec } from "./types";
import type { TidyRow } from "../data/index";
import { isHorizontalDumbbell } from "./dumbbell-orientation";
import { figurePaneValues } from "./panes";
import { resolveColumns } from "./columns";
import { rowsInSectionOrder } from "./section-key";

type FacetShape = Pick<ChartSpec, "chartType" | "orientation" | "columns">;

/** The most panes a horizontal-panes figure draws: they sit side by side in one row. */
export const HORIZONTAL_PANES_MAX = 3;

/** Whether `spec` is a horizontal-panes figure: a horizontal `bar` or `stacked` chart with
 *  `columns.facet`. */
export function horizontalPanes(spec: FacetShape): boolean {
  return (spec.chartType === "bar" || spec.chartType === "stacked") &&
    spec.orientation === "horizontal" &&
    spec.columns?.facet != null;
}

/** Whether `spec` draws as a small-multiples figure, for a site that runs BEFORE normalizeSpec (after
 *  it, `spec.small_multiples != null` says the same). */
export function isFigureSpec(spec: FacetShape & Pick<ChartSpec, "small_multiples">): boolean {
  return spec.small_multiples != null || horizontalPanes(spec);
}

/** `spec` with a horizontal-panes figure's `small_multiples` filled to `{mode: "shared", ...existing}`.
 *  Needs no rows. Any other spec, and one whose `small_multiples.mode` is already set, is returned
 *  unchanged (the same object), so it is idempotent. A `per-pane` mode is kept: validation rejects it. */
export function withDefaultPanes(spec: ChartSpec): ChartSpec {
  if (!horizontalPanes(spec) || spec.small_multiples?.mode != null) return spec;
  return { ...spec, small_multiples: { ...spec.small_multiples, mode: "shared" } };
}

/** How many panes a horizontal-panes figure draws (figurePaneValues: blank facet cells are not panes,
 *  and `pane_order` filters and orders). The figure is one row, so this is also its column count. */
export function horizontalPaneCount(spec: ChartSpec, rows: TidyRow[]): number {
  const facet = spec.columns?.facet;
  return facet == null ? 0 : figurePaneValues(spec, rows, facet).length;
}

/** Whether `spec` sets `columns.facet` on a horizontal dumbbell (orientation omitted included), which
 *  is rejected. */
export function facetOnHorizontalDumbbell(spec: FacetShape): boolean {
  return isHorizontalDumbbell(spec) && spec.columns?.facet != null;
}

export const HORIZONTAL_DUMBBELL_FACET_ERROR =
  "columns.facet is not supported on a horizontal dumbbell: set columns.section instead, " +
  "with section_order and section_labels in place of small_multiples.pane_order and small_multiples.pane_titles, " +
  "and remove small_multiples — it draws the same chart";

/** Throws HORIZONTAL_DUMBBELL_FACET_ERROR for a spec facetOnHorizontalDumbbell rejects: renderChart
 *  does not validate, so the render entries refuse it here rather than draw it. */
export function assertNoHorizontalDumbbellFacet(spec: ChartSpec): void {
  if (facetOnHorizontalDumbbell(spec)) throw new Error(HORIZONTAL_DUMBBELL_FACET_ERROR);
}

/** The spec-level rules for `columns.facet` on a horizontal chart.
 *
 *  A horizontal dumbbell: the one error, which covers every small_multiples and section setting by
 *  naming the rename, plus each `facet` scope on an annotation, marker or overlay, which the rename
 *  does not cover (left in place, an annotation's scope is ignored on an unfaceted chart and it draws
 *  across every section).
 *
 *  Horizontal panes: the `small_multiples` settings they do not take, and a repeated `pane_order`
 *  entry. The pane count, `columns` and the shared categories need the rows
 *  (horizontalPanesDataErrors). */
export function horizontalPanesErrors(spec: ChartSpec): string[] {
  if (facetOnHorizontalDumbbell(spec)) {
    const errors = [HORIZONTAL_DUMBBELL_FACET_ERROR];
    const scoped: Array<[string, Array<{ facet?: string }> | undefined]> = [
      ["annotations.xAxis", spec.annotations?.xAxis],
      ["annotations.yAxis", spec.annotations?.yAxis],
      ["annotations.points", spec.annotations?.points],
      ["yAxisPolicy.markers", spec.yAxisPolicy?.markers],
      ["overlays", spec.overlays],
    ];
    for (const [at, list] of scoped) {
      for (const [i, entry] of (list ?? []).entries()) {
        if (entry.facet != null) {
          errors.push(`${at}[${i}].facet has no pane to scope to: a horizontal dumbbell has no panes; remove facet`);
        }
      }
    }
    return errors;
  }
  if (!horizontalPanes(spec)) return [];
  const sm = spec.small_multiples;
  if (!sm) return [];
  const errors: string[] = [];
  if (sm.mode === "per-pane") {
    errors.push(
      `small_multiples.mode "per-pane" is not supported on horizontal panes (columns.facet on a horizontal ` +
      `${JSON.stringify(spec.chartType)} chart): their value axis is always shared — remove mode or set it to "shared"`,
    );
  }
  if (sm.pane_widths !== undefined) {
    errors.push(`small_multiples.pane_widths is not supported on horizontal panes: the panes are always equal width — remove it`);
  }
  if (sm.coordinated_cursor !== undefined) {
    errors.push(`small_multiples.coordinated_cursor is not supported on horizontal panes: their hover is always coordinated — remove it`);
  }
  if (sm.pane_formats !== undefined) {
    errors.push(`small_multiples.pane_formats is not supported on horizontal panes: they share one value axis, so they print its numbers one way — remove it`);
  }
  if (sm.pane_subtitles !== undefined) {
    errors.push(`small_multiples.pane_subtitles is not supported on horizontal panes — remove it`);
  }
  // figurePaneValues draws a repeated entry's pane twice, which a vertical figure allows; horizontal
  // panes are one per facet value.
  const order = sm.pane_order ?? [];
  const repeated = order.filter((v, i) => order.indexOf(v) !== i);
  for (const v of new Set(repeated)) {
    errors.push(
      `small_multiples.pane_order lists ${JSON.stringify(v)} more than once: horizontal panes draw one pane per facet value — remove the repeat`,
    );
  }
  return errors;
}

/** The data rules for horizontal panes: at most HORIZONTAL_PANES_MAX panes; an explicit
 *  `small_multiples.columns` equal to the pane count (the panes are one row); every pane carrying the
 *  same categories, a category's identity being its (section, category) pair so a label repeated
 *  across sections is two categories (spec/section-key.ts) and a category in different sections in
 *  different panes is missing from each; and, when `columns.series` is not the facet, every pane
 *  carrying the same series, so every pane groups its bars alike.
 *
 *  Over the rows the panes draw: in a drawn pane (figurePaneValues), in a section `section_order`
 *  keeps and of a series `series_order` keeps. A row with a blank value cell counts: it holds its
 *  category's place and draws nothing. A pane's series are read as the pane pipeline reads them
 *  (engine/pane.ts prepareRows, then scopeToSeries): a blank series cell is the series "", compared
 *  like any other. Assumes every declared column exists. */
export function horizontalPanesDataErrors(spec: ChartSpec, rows: TidyRow[]): string[] {
  if (!horizontalPanes(spec)) return [];
  const cols = resolveColumns(spec, rows);
  const facet = cols.facet as string;
  const panes = figurePaneValues(spec, rows, facet);
  const errors: string[] = [];
  if (panes.length > HORIZONTAL_PANES_MAX) {
    errors.push(
      `columns.facet ${JSON.stringify(facet)} makes ${panes.length} panes (${panes.map((p) => JSON.stringify(p)).join(", ")}): ` +
      `horizontal panes sit side by side in one row, at most ${HORIZONTAL_PANES_MAX} panes — choose the panes with small_multiples.pane_order`,
    );
  }
  const columns = spec.small_multiples?.columns;
  if (columns != null && columns !== panes.length) {
    errors.push(
      `small_multiples.columns is ${columns} but the figure draws ${panes.length} pane(s): horizontal panes are one row, ` +
      `so columns must equal the pane count — set it to ${panes.length} or remove it`,
    );
  }

  const section = cols.section;
  const series = cols.series;
  const seriesOrder = series && spec.series_order?.length ? new Set(spec.series_order) : null;
  const paneSet = new Set(panes);
  const drawn = rowsInSectionOrder(rows, spec.section_order, section ? (r) => r[section] : null).filter((r) =>
    paneSet.has(r[facet] as string) && (!seriesOrder || seriesOrder.has((r[series as string] as string) ?? "")));

  // Every (section, category) pair, in first-encounter order, and the pairs each pane holds.
  const allPairs = new Map<string, { section: string | null; category: string }>();
  const pairsOf = new Map<string, Set<string>>(panes.map((p) => [p, new Set<string>()]));
  const compareSeries = series != null && series !== facet;
  const allSeries: string[] = [];
  const seriesOf = new Map<string, Set<string>>(panes.map((p) => [p, new Set<string>()]));
  for (const r of drawn) {
    const pane = r[facet] as string;
    if (compareSeries) {
      const s = (r[series as string] as string) ?? "";
      if (!allSeries.includes(s)) allSeries.push(s);
      (seriesOf.get(pane) as Set<string>).add(s);
    }
    const category = r[cols.x] as string;
    if (category == null || category === "") continue;
    const sec = section ? ((r[section] as string) ?? "") : null;
    const key = JSON.stringify([sec, category]);
    if (!allPairs.has(key)) allPairs.set(key, { section: sec, category });
    (pairsOf.get(pane) as Set<string>).add(key);
  }
  for (const pane of paneSet) {
    const held = pairsOf.get(pane) as Set<string>;
    for (const [key, { section: sec, category }] of allPairs) {
      if (held.has(key)) continue;
      errors.push(
        `pane ${JSON.stringify(pane)} has no row for category ${JSON.stringify(category)}` +
        `${sec != null ? ` in section ${JSON.stringify(sec)}` : ""} — horizontal panes share their categories` +
        `${sec != null ? ", each in the same section," : ""} so every pane needs a row for each ` +
        `(a row with a blank value cell holds the category's place and draws nothing)`,
      );
    }
  }
  if (compareSeries) {
    for (const pane of paneSet) {
      const held = seriesOf.get(pane) as Set<string>;
      for (const s of allSeries) {
        if (held.has(s)) continue;
        errors.push(
          `pane ${JSON.stringify(pane)} has no ${JSON.stringify(s)} rows — when columns.series is not the facet, ` +
          `every horizontal pane must carry the same series, so each pane groups its bars alike`,
        );
      }
    }
  }
  return errors;
}
