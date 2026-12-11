// The notes key (`key`): a list under a table pairing a mark, a cell style sample or a fill swatch
// with its meaning. Drawn live by render-html.ts (fillNotesKeyHtml) and in the PNG by render-svg.ts
// (renderKeyLinesSvg), each line laid out by layout.ts (keyListLines), above the footnote list.
import type { CellStyle, KeyEntry, TableSpec } from "../spec/table-types";
import type { Cell, TableModel } from "./model";
import { CELL_FILLS } from "./cell-styles";

/** The figure a style entry's sample sets in its style. */
export const KEY_SAMPLE_TEXT = "123";
/** A fill entry's swatch: a square this many px a side, its bottom edge `KEY_SWATCH_DROP` px below
 *  the line's baseline (live: `vertical-align: -2px`), which centres it on the figures' height. */
export const KEY_SWATCH = 12;
export const KEY_SWATCH_DROP = 2;
/** The key is a two-column grid. The key column is as wide as the widest sample, and never narrower
 *  than KEY_COLUMN_MIN px; every sample is centred in it. */
export const KEY_COLUMN_MIN = 24;
/** Gap (px) between the key column and the entries' text, which share one left edge. */
export const KEY_GAP = 10;
/** Line height (px) of the key's text, live and in the PNG (the PNG's footnote line). */
export const KEY_LINE = 16;
/** Extra space (px) between one entry and the next. */
export const KEY_ROW_GAP = 4;

type CellFill = keyof typeof CELL_FILLS;
const isFill = (s: CellStyle): s is CellFill => s.startsWith("fill-");

/** The fill an entry's swatch shows, for a fill entry; undefined otherwise. */
export function keyFillOf(entry: KeyEntry): string | undefined {
  return "style" in entry && isFill(entry.style) ? CELL_FILLS[entry.style].fill : undefined;
}

/** An entry's sample as read aloud live (a style or a fill), or undefined for a mark, which reads as
 *  itself. */
export function keySampleLabel(entry: KeyEntry): string | undefined {
  if (!("style" in entry)) return undefined;
  if (entry.style === "italic") return "Italic";
  if (entry.style === "underline") return "Underlined";
  return `${CELL_FILLS[entry.style].label} fill`;
}

/** Width of an entry's sample: a mark or a style's "123" as `measure` (at the list's type) gives it,
 *  a fill's swatch KEY_SWATCH. */
export function keySampleWidth(entry: KeyEntry, measure: (s: string) => number): number {
  if ("mark" in entry) return measure(entry.mark);
  return isFill(entry.style) ? KEY_SWATCH : measure(KEY_SAMPLE_TEXT);
}

/** The key column's width: the widest sample (keySampleWidth), at least KEY_COLUMN_MIN. */
export function keyColumnWidth(entries: readonly KeyEntry[], measure: (s: string) => number): number {
  return Math.max(KEY_COLUMN_MIN, ...entries.map((e) => keySampleWidth(e, measure)));
}

/** The key's height (px) from its first line's top to its last line's bottom: KEY_LINE per drawn
 *  line, plus KEY_ROW_GAP between entries (a line carrying `entry` starts one). */
export function keyListHeight(lines: ReadonlyArray<{ entry?: KeyEntry }>): number {
  const entries = lines.filter((l) => l.entry != null).length;
  return lines.length * KEY_LINE + Math.max(0, entries - 1) * KEY_ROW_GAP;
}

/** Every value cell of a model's body rows, in draw order. */
export function modelCells(model: TableModel): Cell[] {
  return model.body.flatMap((b) => (b.kind === "row" ? b.row.cells : []));
}

/** The `key` entries a table draws, in spec order: a mark entry when one of `cells` displays exactly
 *  that mark (its text after figure_marks handling, without its footnote marker), a style entry when
 *  one of `cells` carries that style. Empty without `key`. A multi-pane table passes every pane's
 *  cells (each pane's model before any collapse) and draws one key, under the last pane. */
export function keyEntriesDrawn(spec: TableSpec, cells: Cell[]): KeyEntry[] {
  const key = spec.key;
  if (key == null || key.length === 0) return [];
  const texts = new Set(cells.map((c) => c.text));
  const styles = new Set(cells.flatMap((c) => c.styles ?? []));
  return key.filter((e) => ("mark" in e ? texts.has(e.mark) : styles.has(e.style)));
}
