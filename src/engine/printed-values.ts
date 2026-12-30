// The bar values a chart prints as callouts, kept beside its svg for the live hover, as callout-boxes.ts keeps their
// boxes. A bar whose value is printed gets no value pill: the printed callout is emphasized in its place.
import { NUMBER } from "./grouped-values";
import { TOTAL_SERIES_KEY } from "./series-keys";

interface PrintedValue {
  cat: string;
  series: string | undefined;
  value: number;
  /** The callout's text, as Plot drew it. */
  el: Element;
}

/** What asks for an emphasis: the category under the cursor, or the series picked in the legend. */
type Source = "cursor" | "legend";

const printed = new WeakMap<Element, { values: PrintedValue[]; on: Map<Source, Set<Element>> }>();

export const setPrintedValues = (svg: Element, values: PrintedValue[]): void => {
  if (values.length) printed.set(svg, { values, on: new Map() });
};

/** Whether a callout's `label`, as its author wrote it, prints the value `y` of its point: a `{value}` token, or the
 *  same number typed out, with its sign, to the decimals typed: in the data's own units, or in the axis's
 *  (`inUnit`, under `axis_units`). */
export function printsValue(label: string, y: number, inUnit = y): boolean {
  if (label.includes("{value}")) return true;
  if (!NUMBER.test(label.trim())) return false;
  const typed = label.replaceAll(",", "").match(/\d+(?:\.(\d+))?/)!;
  // A minus (hyphen, en dash or minus sign) or an accountant's bracket before the digits.
  const sign = /[-\u2013\u2212(]/.test(label.slice(0, label.search(/\d/))) ? -1 : 1;
  return Math.min(...[y, inUnit].map((v) => Math.abs(v - sign * Number(typed[0])))) <= 0.5 * 10 ** -(typed[1]?.length ?? 0) + 1e-9;
}

/** The same value, but for the rounding error of a stack's sum. */
const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

/** Those of a category's `bars` that `picked` takes and whose value is not printed as a callout. The callouts of the
 *  others it takes are emphasized, with those already emphasized for `source`, until `calmValues`. */
export function withoutPrinted<T extends { rect: { series: string }; v: number }>(svg: Element, source: Source, cat: string, bars: T[], picked: (bar: T) => boolean = () => true): T[] {
  const state = printed.get(svg);
  if (!state) return bars.filter(picked);
  const on = state.on.get(source) ?? new Set();
  const left = bars.filter(picked).filter(({ rect, v }) => {
    const of = state.values.filter((p) => p.cat === cat && same(p.value, v) && (p.series === undefined ? bars.length === 1 : p.series === rect.series));
    for (const p of of) on.add(p.el);
    return !of.length;
  });
  state.on.set(source, on);
  paint(state);
  return left;
}

type ValueRow = { _xc?: string; series: string; _y: number | null };

/** Emphasizes the printed values of the category under the cursor, and no others, whatever else the hover draws (a card,
 *  pills or a bare shade): those of its bars or segments, from the `rows` it reads, and with `stack`, the rows the stack
 *  is drawn from, its total. */
export function hoverPrinted(svg: Element, cat: string, rows: ValueRow[], stack?: ValueRow[]): void {
  calmValues(svg, "cursor");
  if (!printed.has(svg)) return;
  const barsOf = (from: ValueRow[]) => from.flatMap((r) => (r._xc === cat && r._y != null && Number.isFinite(r._y) ? [{ rect: { series: r.series }, v: r._y }] : []));
  withoutPrinted(svg, "cursor", cat, barsOf(rows));
  const parts = stack ? barsOf(stack) : [];
  if (parts.length) withoutPrinted(svg, "cursor", cat, [{ rect: { series: TOTAL_SERIES_KEY }, v: parts.reduce((sum, b) => sum + b.v, 0) }]);
}

export function calmValues(svg: Element, source: Source): void {
  const state = printed.get(svg);
  if (state?.on.delete(source)) paint(state);
}

/** How far the chart's other printed values fade while a category is hovered: their bars do not, so they stay readable. */
const HOVER_FADE = "0.45";

/** Bolder, as the hovered category's name is, and the chart's other printed values faded: under the cursor to
 *  HOVER_FADE, and for a series picked in the legend as far as the legend fades the other series' bars. */
function paint({ values, on }: { values: PrintedValue[]; on: Map<Source, Set<Element>> }): void {
  const lit = new Set([...on.values()].flatMap((s) => [...s]));
  const picked = (on.get("legend")?.size ?? 0) > 0;
  for (const { el } of values) {
    const other = lit.size > 0 && !lit.has(el);
    el.setAttribute("font-weight", lit.has(el) ? "700" : "600");
    if (other && !picked) el.setAttribute("opacity", HOVER_FADE);
    else el.removeAttribute("opacity");
    el.classList.toggle("tbl-dimmed", other && picked);
    if (!el.classList.length) el.removeAttribute("class");
  }
}
