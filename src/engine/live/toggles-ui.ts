// The `annotation_toggles` chips in a card's control row: one per group, in group order, each a
// `<button role="switch">` (Tab to it, Space or Enter flips it) holding the swatch of the group's
// annotations, drawn as the legend draws it, and the group's `label`. On screen the chip is the group's
// legend entry, so the live legend leaves out the rows only the group's annotations give
// (screenLegendItems). Screen only: the PNG export draws no chips, and keeps those rows for the groups
// it shows (applyToggles, under the state handed to it).
import type { ChartSpec } from "../../spec/types.js";
import type { LegendItem } from "../index.js";
import type { ControlRowCtx } from "./control-row.js";
import { ownValue } from "../../spec/own-key.js";
import { resolveAnnotations } from "../../spec/annotations.js";
import { applyToggles } from "../../spec/annotation-toggles.js";
import { annotationKey, buildAnnotationLegendItems } from "../annotation-legend.js";
import { iconFromLegendItem, iconSvgElement, type IconSpec } from "../icon.js";
import { resolveColor, resolveColorOr } from "../palette.js";
import { TBL } from "../theme.js";

/** Draw the spec's `annotation_toggles` into `row`; a change calls `ctx.setState`. */
export function mountTogglesUi(row: HTMLElement, ctx: ControlRowCtx): void {
  const groups = ctx.spec.annotation_toggles;
  if (!groups?.length) return;
  const { doc } = ctx;
  const wrap = doc.createElement("div");
  wrap.className = "tbl-toggles";
  const isChecked = (id: string, fallback: boolean | undefined): boolean =>
    ownValue(ctx.state.toggles, id) ?? fallback ?? true;
  for (const g of groups) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "tbl-toggle";
    btn.setAttribute("role", "switch");
    btn.dataset.toggle = g.id;
    btn.setAttribute("aria-checked", String(isChecked(g.id, g.default)));
    const swatch = doc.createElement("span");
    swatch.className = "tbl-toggle-swatch";
    swatch.setAttribute("aria-hidden", "true");
    const icon = groupIcon(ctx.spec, g.id);
    const svg = icon ? iconSvgElement(doc, icon) : null;
    if (svg) swatch.appendChild(svg);
    // A dot for a callout that takes its series' colour: recoloured from each draw's colours.
    if (icon?.shape === "dot" && icon.series != null) swatch.dataset.series = icon.series;
    const label = doc.createElement("span");
    label.className = "tbl-toggle-label";
    label.textContent = g.label;
    btn.append(swatch, label);
    btn.addEventListener("click", () => {
      ctx.setState({ toggles: { [g.id]: !isChecked(g.id, g.default) } });
      // From the state, so a torn-down mount (whose setState is a no-op) leaves the chip as drawn.
      btn.setAttribute("aria-checked", String(isChecked(g.id, g.default)));
    });
    wrap.appendChild(btn);
  }
  row.appendChild(wrap);
}

/** The swatch of group `id`: its first band's block, else (no band, or a band that gives no row:
 *  one past a pinned x bound) its first xAxis line, as the legend draws a `legend: true` row for it
 *  (buildAnnotationLegendItems, so the chip follows any change to the legend's swatches); else its
 *  first point callout's dot, in the colour the callout draws in: its `color`, else the colour of
 *  its `series` (`series` set: recolourToggleChips paints it once the chart is drawn), else the
 *  neutral heading colour. null when the group names nothing drawable. */
function groupIcon(spec: ChartSpec, id: string): (IconSpec & { series?: string }) | null {
  const ann = resolveAnnotations(spec);
  const band = ann.bands.find((b) => b.toggle === id);
  const line = ann.xAxis.find((m) => m.toggle === id);
  const keyed = (annotations: { bands: unknown[]; xAxis: unknown[] }): IconSpec | null => {
    // The entry alone on the chart, keyed: the one row the legend gives it is its swatch.
    const lone = {
      ...spec,
      legend: undefined,
      shading: undefined,
      overlays: undefined,
      rug: undefined,
      annotations: { ...annotations, yAxis: [], points: [] },
    } as unknown as ChartSpec;
    const row = buildAnnotationLegendItems(lone, [], new Map())[0];
    return row ? iconFromLegendItem(row) : null;
  };
  const fromBand = band ? keyed({ bands: [{ ...band, label: "swatch", legend: true }], xAxis: [] }) : null;
  if (fromBand) return fromBand;
  const fromLine = line ? keyed({ bands: [], xAxis: [{ ...line, label: "swatch", legend: true, legend_group: undefined }] }) : null;
  if (fromLine) return fromLine;
  const point = ann.points.find((p) => p.toggle === id);
  if (!point) return null;
  const dot = iconFromLegendItem({ markerShape: "dot", color: resolveColorOr(point.color, TBL.color.heading) });
  return resolveColor(point.color) == null && point.series != null ? { ...dot, series: point.series } : dot;
}

/** Paint each chip dot that stands for a series callout (its swatch's `data-series`) in that
 *  series' colour from `colors`, the colours a draw painted the callout from (assemble-plot: the
 *  callout's `color`, else its series' colour, else the heading colour). The bodies call it after
 *  each draw, so the dot follows a series picker's repaint. */
export function recolourToggleChips(root: HTMLElement, colors: ReadonlyMap<string, string>): void {
  for (const swatch of root.querySelectorAll<HTMLElement>(".tbl-toggle-swatch[data-series]")) {
    const color = colors.get(swatch.dataset.series!) ?? TBL.color.heading;
    const svg = iconSvgElement(swatch.ownerDocument, iconFromLegendItem({ markerShape: "dot", color }));
    swatch.replaceChildren(...(svg ? [svg] : []));
  }
}

const chipRowsOf = new WeakMap<ChartSpec, ReadonlySet<string>>();

/** A legend row's identity: its key, swatch shape and dash, which is what buildAnnotationLegendItems
 *  merges rows by (two rows of one label, a dashed and a solid line, stay two rows). */
const rowId = (r: Pick<LegendItem, "series" | "markerShape" | "dashed">): string =>
  JSON.stringify([r.series, r.markerShape ?? null, !!r.dashed]);

/** The identities (rowId) of the annotation rows that only toggle-grouped entries give: the rows the
 *  spec's annotations key, less those it keys with every group unchecked. A row an untoggled entry
 *  also gives (same label, swatch and dash) is not among them. Only rows with `__annotation:` keys
 *  (annotationKey), so a row of another kind in the legend's annotation dimension is never among
 *  them. */
function chipRows(spec: ChartSpec): ReadonlySet<string> {
  const known = chipRowsOf.get(spec);
  if (known) return known;
  const groups = spec.annotation_toggles ?? [];
  // Entries, so a group id `__proto__` is an ordinary key.
  const allOff = applyToggles(spec, { toggles: Object.fromEntries(groups.map((g) => [g.id, false])) });
  const kept = new Set(buildAnnotationLegendItems(allOff, [], new Map()).map(rowId));
  const prefix = annotationKey("");
  const rows = new Set(
    buildAnnotationLegendItems(spec, [], new Map())
      .filter((r) => r.series.startsWith(prefix))
      .map(rowId)
      .filter((id) => !kept.has(id)),
  );
  chipRowsOf.set(spec, rows);
  return rows;
}

/** The legend rows a live card draws for `spec` (the spec drawn, after applyToggles): `items` less
 *  the annotation rows its toggle chips stand for (chipRows). null when no row is left. `items`
 *  itself when the spec has no `annotation_toggles` or none of its rows gives way. The PNG export
 *  does not call this: it draws no chips, so it keeps the rows. */
export function screenLegendItems(spec: ChartSpec, items: LegendItem[] | null): LegendItem[] | null {
  if (!items || !spec.annotation_toggles?.length) return items;
  const omit = chipRows(spec);
  if (!omit.size) return items;
  // By row identity: only the `__annotation:` rows chipRows returns give way.
  const kept = items.filter((r) => !omit.has(rowId(r)));
  if (kept.length === items.length) return items;
  return kept.length ? kept : null;
}
