// Pure table geometry. Given a `TableModel` and a `measureText` callback, compute the pixel
// layout (column widths, stub width, header/body rects) so the HTML and SVG renderers can share
// an identical layout. No Date/random — fully deterministic for a given model + measureText.
//
// All text wrapping (leaf-header lines, group notes) is resolved HERE using the caller's
// measureText, and the resulting line arrays are stored on the layout — so the SVG renderer draws
// exactly the lines this module measured, and the two cannot disagree on line counts (which would
// otherwise mismatch the reserved height and overlap neighboring rows).
import type { TableModel, HeaderCell, BodyRow, RowGroup, LeafColumn, Cell } from "./model";
import { isBoldStyle } from "./model";
import type { TableSpec, ColumnAlign, KeyEntry } from "../spec/table-types";
import { ownValue } from "../spec/own-key";
import { TBL } from "../engine/theme";
import { endsSoft, HYPHEN, textPieces } from "../engine/title-lines";
import { richWidth, collapseSpace, hasBreak, hasMath, splitBreaks, splitWords, splitRichWords, splitRichAtoms, lineEnd } from "./richtext";
import { KEY_GAP, keyColumnWidth, keyListHeight } from "./notes-key";

export interface LayoutOptions {
  measureText: (s: string, fontPx: number, weight: number) => number;
  /** Fixed px width for the stub column (overrides the computed width). */
  stubWidth?: number;
  /** Fixed px width for data columns: a single number (all leaves) or per-leaf-key map. */
  columnWidth?: number | Record<string, number>;
  /** Allow body data cells to wrap within their column width: `true` (all leaves) or a per-leaf-key
   *  map. Pairs with columnWidth to cap the width; without a cap the column sizes to its natural
   *  (widest-segment) width and nothing wraps. */
  columnWrap?: boolean | Record<string, boolean>;
  /** Wrap bottom-tier (leaf) header labels to at most N lines. */
  headerMaxLines?: number;
  /** Minimum px width for the stub column (a floor; or the wrap target when stubWrap is set). */
  stubMinWidth?: number;
  /** Allow stub (row-label) cells to wrap, shrinking the column toward stubMinWidth. */
  stubWrap?: boolean;
  /** Stretch the table to this total width by scaling the data columns proportionally (the stub
   *  keeps its width). Aligns multi-pane sub-tables to a shared width, and fills a narrow table's
   *  PNG frame. Ignored when ≤ the natural width. */
  fillWidth?: number;
  /** Exact px width per leaf, keyed by `leafPathKey` (its full header path), replacing the computed
   *  width after every floor. Multi-pane `pane_column_width` uses it to give a column the widest
   *  width it has in any pane. */
  leafWidths?: ReadonlyMap<string, number>;
  /** Footnote markers after a leaf header's label, by leaf value (`header_footnotes`). */
  headerMarkers?: Readonly<Record<string, string>>;
  /** Footnote markers after a row label, by raw row label (`row_footnotes`). */
  rowMarkers?: Readonly<Record<string, string>>;
  /** Footnote markers after the corner label (`corner_footnote`). */
  cornerMarker?: string;
  /** The notes key entries to list above the footnotes (keyEntriesDrawn), wrapped to the table's
   *  width. The single-pane PNG passes them; nothing else reserves the key's height. */
  keyEntries?: KeyEntry[];
  /** Wrap the corner label (stub_header) to the stub width: a spec `stub_width` sets it, as the
   *  stub is then not sized to fit the corner. */
  cornerWrap?: boolean;
}

/** A leaf's identity across panes: its full header path. Not `leaf.key`, whose `~n` suffix for a
 *  repeated leaf value depends on which columns a pane holds (P with A/x and B/x keys B/x as
 *  "x~1"; Q with only B/x keys it "x"). */
export function leafPathKey(leaf: LeafColumn): string {
  return JSON.stringify(leaf.path);
}
export interface CellRect { x: number; y: number; w: number; h: number; }
export interface HeaderEntry { cell: HeaderCell; rect: CellRect; tier: number; lines?: string[]; }
export type RowEntry =
  | {
      row: BodyRow; rect: CellRect; cellRects: CellRect[]; stubLines?: string[]; cellLines?: (string[] | undefined)[];
      /** A row tree's top-level parent (`stub_depth`): its top padding, as a group heading's, and
       *  whether it is the first body row (which draws no rule above it). Absent on every other row. */
      topGap?: number; isFirst?: boolean;
    }
  | {
      group: RowGroup; rect: CellRect; noteLines: string[]; topGap: number; isFirst: boolean;
      /** Lines of the group label when it has a `\\` break (absent for a one-line label). */
      labelLines?: number;
    };
export interface TableLayout {
  totalWidth: number; totalHeight: number;
  stubWidth: number; colX: number[]; colW: number[];        // per leaf
  headerHeight: number; rowHeight: number;
  tierY: number[];                  // y offset of each header tier (length = tier count)
  footnotesHeight: number;          // reserved height for the footnote list below the body (0 if none)
  /** Lines in every sublabel block when some sublabel has a `\\` break (absent otherwise). */
  sublabelLines?: number;
  /** The footnote list as drawn, one entry per line (absent when there are no footnotes). */
  footnoteLines?: FootnoteLine[];
  /** The notes key, between the body and the footnote list, and the height reserved for it (a top
   *  gap and its lines). Absent without `keyEntries`. */
  key?: KeyList & { height: number };
  /** The corner label's lines when `cornerWrap` wraps it onto more lines than its `\\` breaks give
   *  (absent otherwise, so a corner that fits draws as it always has). */
  cornerLines?: string[];
  header: HeaderEntry[][];
  rows: RowEntry[];
}

// ---- Local geometry constants (kept small + explicit; type sizes pulled from TBL where sensible). ----
// Type sizes mirror the live HTML (styles.ts): header 12px, body 13px.
const headerFontPx = TBL.size.legend;       // 12 — header label type size
const bodyFontPx = 13;                       // 13 — body cell type size (matches HTML td/th)
const noteFontPx = TBL.size.annotation;      // 11 — group-note / sublabel type size
const headerWeight = 700;
const bodyWeight = 400;
// The weights body cells render at LIVE (styles.ts --tw-body / --tw-bold on .is-emphasis), heavier
// than the 400 / 700 the export draws. Used only for the word floor, which must hold in both.
const liveBodyWeight = 500;
const liveEmphasisWeight = 800;
// A row tree's nested-parent weight live (styles.ts --tw-semi).
const liveSemiWeight = 700;
/** The footnote list's weight, live (`--tw-body`) and in the PNG. */
export const FOOTNOTE_LIST_WEIGHT = liveBodyWeight;
const padX = 16;            // total horizontal padding per cell (left + right)
const tierHeight = 26;      // one banner tier's row height (HTML header ≈ 12px + 6+6 padding)
const sublabelLine = 14;    // extra height on the bottom tier when any leaf has a sublabel
// Flanking-rule gap on a banner cell (one side). Mirrors the SVG renderer's PAD_X inset (8px),
// so the banner-width fit reserves room for the rule gaps on both sides of the centered text.
const spannerGap = 8;
// Per-line height for wrapped leaf-header labels (header_max_lines). Lines beyond the first
// add this much to the bottom tier.
const headerLineHeight = 15;
const rowHeight = 26;       // one body row's height (HTML td ≈ 13px + 5+5 padding + border)
// A body cell's top padding (HTML `.tbl-table tbody td` padding 5px). A row tree's top-level parent
// replaces it with a group heading's top padding, so its row grows by the difference.
export const ROW_PAD_TOP = 5;
// Row-group breathing room (HTML: border-top + padding-top 14px above a heading, 4px for the
// first group; an italic note sits below the label).
const groupTopGap = 14;
const groupFirstTopGap = 4;
const groupLabelLine = 18;
const groupNoteLineHeight = 15;
const groupNoteGap = 7;
const groupBottomPad = 4;
// Per-level indentation of stub labels. Exported so the HTML and SVG renderers indent identically.
export const INDENT_STEP = 14;
// Footnote list (below the body): a top gap plus one line per footnote. Exported so the SVG
// renderer places each footnote text row at the same baseline the layout reserved.
export const FOOTNOTE_TOP_GAP = 8;
export const FOOTNOTE_LINE_HEIGHT = 16;
// The footnote list's marker, drawn as the live list's <sup> renders. The list sets no rule on that
// <sup>, so it takes Chromium's UA style under the list's 11 px type: `font-size: smaller` (1/1.2)
// and `vertical-align: super`, which raises its baseline a third of the list's size plus 1 px. The
// text follows at once. test/table/footnote-marker-live.test.ts measures both in Chromium.
const FOOTNOTE_LIST_FONT = TBL.size.annotation;
export const FOOTNOTE_MARKER_SIZE = FOOTNOTE_LIST_FONT / 1.2;
export const FOOTNOTE_MARKER_RISE = FOOTNOTE_LIST_FONT / 3 + 1;
/** A body cell's footnote marker size: the live `.tbl-table sup` (0.7em) under the 13 px body, as
 *  render-svg's CELL_MARKER draws it. The marker follows the value on its line, so it counts in the
 *  column's auto width. */
export const CELL_MARKER_SIZE = bodyFontPx * 0.7;
// Shared with render-svg so drawn text aligns with the heights reserved here.
export const HEADER_LINE_HEIGHT = headerLineHeight;
export const SUBLABEL_LINE = sublabelLine;
export const GROUP_LABEL_LINE = groupLabelLine;
export const GROUP_NOTE_GAP = groupNoteGap;
export const GROUP_NOTE_LINE_HEIGHT = groupNoteLineHeight;
export const STUB_LINE_HEIGHT = 16; // per-line height for a wrapped stub label
// Horizontal inset used for wrapping group notes to the table width (mirrors render-svg PAD_X*2).
const NOTE_WRAP_PAD = 16;
const NOTE_WRAP_MAX_LINES = 4;

/** Soft-wrap without a line cap (wrapSegment's cap makes its last line absorb the overflow). */
const UNLIMITED_LINES = 99;
const ELLIPSIS = "\u2026";

/** A heading's footnote marker size: the live `.tbl-table sup` is 0.7em of its cell's type. */
export const HEADER_MARKER_SIZE = TBL.size.legend * 0.7;
export const BODY_MARKER_SIZE = 13 * 0.7;

/** Stands for a marker glued to the end of a label while it is wrapped (a private-use character). */
const MARK = "\uE000";

/** Width of text as drawn (`richWidth` at one size and weight). `followed`: a marker comes right after
 *  it, so a space at its end counts. */
type LineMeasure = (s: string, followed?: boolean) => number;

/** `measure`, counting a trailing MARK as `markW` px. */
function gluedMeasure(measure: LineMeasure, markW: number): LineMeasure {
  return (s) => (s.endsWith(MARK) ? measure(s.slice(0, -1), true) + markW : measure(s));
}

/** A line of text as it is drawn (`collapseSpace`). A line with math is kept as written: its white space
 *  collapses when its runs are measured and drawn. `followed`: a marker comes right after it. */
const drawnLine = (s: string, followed = false): string => (hasMath(s) ? s : collapseSpace(s, { trail: followed }));

/** `s` without the collapsible white space at its ends. Other Unicode spaces are drawn, so they stay. */
const trimSpace = (s: string): string => s.replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, "");

/** A string's lines when only its hard breaks split it. `followed`: a marker comes after the last. */
function brokenLines(s: string, followed: boolean): string[] {
  return splitBreaks(s).map((seg, i, segs) => drawnLine(seg, followed && i === segs.length - 1));
}

/** A label's width with a `markW` px marker after its last line (each `\\` segment measured alone). */
function markedWidth(label: string, markW: number, measure: LineMeasure): number {
  if (!hasBreak(label)) return measure(label, true) + markW;
  const segs = splitBreaks(label);
  return Math.max(...segs.map((seg, i) => (i === segs.length - 1 ? measure(seg, true) + markW : measure(seg))));
}

/** A label with a `markW` px footnote marker after it, wrapped to `maxWidth` as the browser wraps
 *  `label<sup>marker</sup>`: the marker is glued to the last word, so that word and the marker move
 *  to a new line together. Past `maxLines` lines it is clamped with an ellipsis that leaves the
 *  marker room after it, so the marker always shows. The lines do not include the marker. Used by
 *  the layout (PNG) and the live table's header fit (mount.ts), so both break a label alike. */
export function wrapWithMarker(
  label: string, markW: number, maxWidth: number, maxLines: number, measure: LineMeasure,
): string[] {
  const all = wrapToLines(label + MARK, maxWidth, UNLIMITED_LINES, gluedMeasure(measure, markW))
    .map((ln) => (ln.endsWith(MARK) ? ln.slice(0, -1) : ln));
  return all.length > maxLines ? clampWithEllipsis(all, maxLines, maxWidth - markW, measure) : all;
}

/** The corner label wrapped inside a `stubWidth` column, or undefined when it stays on its lines.
 *  It wraps only when, drawn from the cell's left padding, the label (and its marker) would run past
 *  the column's right edge into the next column; one that only reaches into the right padding stays
 *  as it is. It wraps to the cell's content width with the marker glued to the last word, and a word
 *  wider than that breaks by characters, as the live corner's `overflow-wrap: anywhere` does. */
function wrapCorner(
  label: string, stubWidth: number, marker: string | undefined,
  measureText: LayoutOptions["measureText"], measure: LineMeasure,
): string[] | undefined {
  if (!label) return undefined;
  const markW = marker ? measureText(marker, HEADER_MARKER_SIZE, headerWeight) : 0;
  if (markedWidth(label, markW, measure) <= stubWidth - padX / 2) return undefined;
  const avail = Math.max(1, stubWidth - padX);
  const lines = marker
    ? wrapWithMarker(label, markW, avail, UNLIMITED_LINES, measure)
    : wrapToLines(label, avail, UNLIMITED_LINES, measure);
  // Trimmed: a line with math keeps the spaces around a `\\`, which would indent it.
  const trimmed = lines.map(trimSpace);
  const broken = trimmed.flatMap((ln, i) => breakLongWord(ln, avail, i === trimmed.length - 1 ? markW : 0, measure));
  return broken.length > breakLineCount(label) ? broken : undefined;
}

/** A line wider than `maxWidth` (an over-long word) split by characters into lines that fit, the
 *  last leaving `tailW` px for a marker. In a line with math only the text outside the math breaks:
 *  each math region stays whole (splitRichAtoms), since a cut inside one would split a delimiter. */
function breakLongWord(line: string, maxWidth: number, tailW: number, measure: (s: string) => number): string[] {
  if (measure(line) + tailW <= maxWidth) return [line];
  const pieces = (s: string): string[] => (hasMath(s) ? splitRichAtoms(s) : Array.from(s));
  const out: string[] = [];
  let cur = "";
  for (const ch of pieces(line)) {
    if (cur && measure(cur + ch) > maxWidth) { out.push(cur); cur = ch; } else cur += ch;
  }
  if (tailW > 0 && measure(cur) + tailW > maxWidth) {
    // The marker follows the last piece: keep the longest tail that fits beside it.
    const cs = pieces(cur);
    let k = cs.length - 1;
    while (k > 0 && measure(cs.slice(k - 1).join("")) + tailW <= maxWidth) k--;
    if (k > 0) { out.push(cs.slice(0, k).join("")); cur = cs.slice(k).join(""); }
  }
  out.push(cur);
  return out;
}

/** Lines a string draws on when only its hard breaks split it (1 when it has none). */
export function breakLineCount(s: string): number {
  return hasBreak(s) ? splitBreaks(s).length : 1;
}

/** Keep the first `maxLines` lines and end the last with an ellipsis that fits `maxWidth`, as the
 *  live -webkit-line-clamp does. The line is cut by characters; a line with math is cut by whole
 *  words, since a character cut could split a math delimiter. */
function clampWithEllipsis(lines: string[], maxLines: number, maxWidth: number, measure: (s: string) => number): string[] {
  const kept = lines.slice(0, maxLines);
  const fits = (s: string) => measure(s + ELLIPSIS) <= maxWidth;
  let cut = kept[maxLines - 1]!.trimEnd();
  if (!fits(cut)) {
    if (hasMath(cut)) {
      const words = splitRichWords(cut);
      while (words.length > 1 && !fits(lineEnd(words.join("")))) words.pop();
      cut = lineEnd(words.join(""));
    } else {
      const chars = Array.from(cut);
      while (chars.length > 1 && !fits(chars.join("").trimEnd())) chars.pop();
      cut = chars.join("").trimEnd();
    }
  }
  kept[maxLines - 1] = cut + ELLIPSIS;
  return kept;
}

/** One drawn line of the footnote list. A footnote's first line carries its `marker`, drawn as a
 *  superscript, and its `text` starts with the space after the marker; the lines after it carry
 *  no marker. */
export interface FootnoteLine { marker?: string; text: string }

/** The footnote list as drawn, one entry per line. A `\\` in a footnote starts a new line, and with
 *  `wrap` a line also soft-wraps to `wrap.maxWidth` (`wrap.measure` measures at the list's size).
 *  The first line's room is less the marker as drawn (`wrap.markerWidth`) and the space after it
 *  (`wrap.space`, its width, which `wrap.measure` gives as 0: a line of only a space draws nothing). */
export function footnoteListLines(
  footnotes: Array<{ marker: string; text: string }>,
  wrap?: { maxWidth: number; measure: (s: string) => number; space: number; markerWidth: (marker: string) => number },
): FootnoteLine[] {
  return footnotes.flatMap((fn) => {
    const lines = splitBreaks(fn.text).flatMap((seg, i) => wrap
      ? wrapSegment(seg, wrap.maxWidth, UNLIMITED_LINES, wrap.measure, i === 0 ? wrap.markerWidth(fn.marker) + wrap.space : 0, noteWords)
      : [drawnLine(seg)]);
    const drawn = hasBreak(fn.text) ? lines.map(trimSpace) : lines;
    return drawn.map((text, i): FootnoteLine => (i === 0 ? { marker: fn.marker, text: text && ` ${text}` } : { text }));
  });
}

/** One drawn line of the notes key. An entry's first line carries the `entry`, whose sample is drawn
 *  in the key column; every line's `text` starts after that column. */
export interface KeyLine { entry?: KeyEntry; text: string }
/** The notes key as drawn: the key column's width (keyColumnWidth) and the lines. */
export interface KeyList { columnWidth: number; lines: KeyLine[] }

/** The notes key as drawn, one entry per line. A `\\` in an entry's text starts a new line, and with
 *  `maxWidth` a line also soft-wraps to the room right of the key column (`measure` measures at the
 *  list's type, as the footnote list's). */
export function keyListLines(entries: KeyEntry[], measure: (s: string) => number, maxWidth?: number): KeyList {
  const columnWidth = keyColumnWidth(entries, measure);
  const room = maxWidth == null ? undefined : Math.max(1, maxWidth - columnWidth - KEY_GAP);
  const lines = entries.flatMap((entry) => {
    const segs = splitBreaks(entry.text).map((s) => (hasBreak(entry.text) ? trimSpace(drawnLine(s)) : drawnLine(s)));
    const drawn = room == null ? segs : segs.flatMap((s) => wrapSegment(s, room, UNLIMITED_LINES, measure, 0, noteWords));
    return drawn.map((text, i): KeyLine => (i === 0 ? { entry, text } : { text }));
  });
  return { columnWidth, lines };
}

/** A rich string as drawn lines: split at hard breaks (`\\`), each segment trimmed and word-wrapped
 *  to `maxWidth` px (via `measure`), with no line limit. */
export function wrapRichLines(s: string, maxWidth: number, measure: (s: string) => number): string[] {
  return splitBreaks(s).flatMap((seg) => wrapSegment(trimSpace(seg), maxWidth, UNLIMITED_LINES, measure, 0, noteWords));
}

/** Where text the PNG wraps and the live card leaves to the browser (footnotes, the notes key, a pane
 *  subtitle) may break: where Chromium breaks it (engine/title-lines.ts), each piece with the space
 *  after it. Text with math breaks only at its spaces, as a cell does. */
function noteWords(s: string): string[] {
  if (hasMath(s)) return splitRichWords(s);
  return textPieces(s).map(({ start, end }, i, all) => s.slice(start, end) + (all[i + 1]?.space ? " " : ""));
}

/** Split on hard breaks (`\\`) first — each segment is an independent line that soft-wraps within
 * itself — then greedily word-wrap each segment via `wrapSegment`. Hard breaks are always honored;
 * `maxLines` caps only the soft-wrapping WITHIN a segment. */
function wrapToLines(s: string, maxWidth: number, maxLines: number, measure: (s: string) => number): string[] {
  const segments = splitBreaks(s);
  if (segments.length === 1) return wrapSegment(s, maxWidth, maxLines, measure);
  return segments.flatMap((seg) => wrapSegment(seg, maxWidth, maxLines, measure));
}

/** Greedy word-wrap into at most `maxLines` lines that each fit `maxWidth` px (via `measure`).
 * The final line absorbs any overflow rather than dropping words, so no text is lost. Returns a
 * single-element array when the text fits on one line. The lines are the text as drawn (`drawnLine`). The first line has `firstIndent` px less
 * room (taken by something drawn before it); a first word that does not fit beside that starts the
 * second line, leaving the first empty. Split by `noteWords`, a line that ends at a soft hyphen shows a
 * hyphen, as on the page. */
function wrapSegment(
  s: string, maxWidth: number, maxLines: number, measure: (s: string) => number, firstIndent = 0,
  split: (s: string) => string[] = splitRichWords,
): string[] {
  if (maxLines <= 1 || measure(s) + firstIndent <= maxWidth) return [drawnLine(s)];
  const words = split(s);
  const isSoft = (i: number): boolean => split === noteWords && i < words.length - 1 && endsSoft(lineEnd(words[i]!));
  /** The line that ends with word `i`. */
  const lineTo = (i: number, line: string): string => lineEnd(line) + (isSoft(i) ? HYPHEN : "");
  const lines: string[] = [];
  let cur = "";
  let consumed = 0; // words already pushed onto `lines`
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = cur + w;
    const indented = lines.length === 0 && firstIndent > 0;
    const room = indented ? maxWidth - firstIndent : maxWidth;
    let fits = measure(lineTo(i, next)) <= room;
    // Past a soft hyphen the line may still take what follows where it does not take the hyphen.
    for (let j = i, line = next; !fits && isSoft(j); ) fits = measure(lineTo(++j, line += words[j]!)) <= room;
    // A word too wide for any line still goes on one, alone, unless an indent leaves it a wider line below.
    if (fits || (cur === "" && !indented)) {
      cur = next;
    } else {
      lines.push(cur === "" ? "" : lineTo(i - 1, cur));
      consumed = i;
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  const rest = words.slice(consumed).join("").replace(/ $/, "");
  if (rest) lines.push(rest);
  return lines.length ? lines.slice(0, maxLines) : [drawnLine(s)];
}

/** A cell's widest drawn line with its footnote marker, which follows the last line with no break
 *  before it (as both renderers draw it). */
function cellRunWidth(
  cell: Cell, weight: number, measure: (s: string, fontPx: number, weight: number) => number,
): number {
  const segs = splitBreaks(cell.text);
  let widest = richWidth(cell.text, bodyFontPx, weight, measure);
  if (cell.footnote != null) {
    const last = richWidth(segs[segs.length - 1]!, bodyFontPx, weight, measure, true);
    widest = Math.max(widest, last + measure(cell.footnote, CELL_MARKER_SIZE, weight));
  }
  return widest;
}

/** A measure for figures as td.is-num draws them live: tabular (one advance per digit), which canvas
 *  measureText cannot do. Each digit is measured as a `0`, in Figtree at least as wide as the tabular
 *  advance (13 px, weight 500: `00,000` 44.86 px proportional, `19,892` 43.75 px tabular), so the
 *  width holds the live figures and the proportional ones the PNG draws. */
function measureTabular(
  measure: (s: string, fontPx: number, weight: number) => number,
): (s: string, fontPx: number, weight: number) => number {
  return (s, fontPx, weight) => measure(s.replace(/[0-9]/g, "0"), fontPx, weight);
}

/** The narrowest leaf `i` can be under a column_width cap, less padding. A cell that soft-wraps
 *  (text, or any cell under column_wrap) needs its widest unbreakable word, so no word is split
 *  (live, overflow-wrap: break-word) or overflows (export); its footnote marker is glued to its last
 *  word (the live <sup> follows the word with no space, and the layout wraps the two together). A
 *  number cell never wraps (td.is-num), so it needs its whole drawn run, footnote marker included. */
function columnFloor(
  bodyRows: BodyRow[], i: number, wrapsAll: boolean, measure: (s: string, fontPx: number, weight: number) => number,
): number {
  let widest = 0;
  for (const row of bodyRows) {
    const cell = row.cells[i];
    if (!cell || cell.text === "") continue;
    // Measured at the heavier of the two renderings (live CSS vs the export's SVG), so it fits both.
    const weight = cell.emphasis ? liveEmphasisWeight : heavyRowWeight(row) ?? liveBodyWeight;
    if (!(wrapsAll || cell.isText)) {
      widest = Math.max(widest, cellRunWidth(cell, weight, measureTabular(measure)));
      continue;
    }
    // A number cell under column_wrap draws its figures (and its marker's) tabular live (td.is-num).
    const m = cell.isText ? measure : measureTabular(measure);
    let last = "";
    for (const seg of splitBreaks(cell.text)) {
      for (const w of splitRichWords(seg)) {
        widest = Math.max(widest, richWidth(w, bodyFontPx, weight, m));
        last = w;
      }
    }
    if (cell.footnote != null) {
      widest = Math.max(widest, richWidth(last, bodyFontPx, weight, m) + m(cell.footnote, CELL_MARKER_SIZE, weight));
    }
  }
  return widest;
}

/** The author's column_align for a leaf (keyed by leaf VALUE, like column_width), or undefined for
 *  the type-driven default. Shared by the HTML and SVG renderers so both align identically. */
export function columnAlignOf(spec: TableSpec | undefined, leafValue: string): ColumnAlign | undefined {
  const ca = spec?.column_align;
  if (ca == null) return undefined;
  return typeof ca === "string" ? ca : ownValue(ca, leafValue);
}

/** header_max_lines as the layout and the live clamp use it: a whole number of lines, at least 1.
 *  The schema accepts any number; below 1 (or not finite) means no clamp, and a fraction is floored
 *  (the live -webkit-line-clamp takes an integer). */
export function normalizeMaxLines(n: number | undefined): number | undefined {
  return n != null && Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
}

/** Translate the per-table spec sizing fields into LayoutOptions (shared by the HTML and PNG
 * paths so they size columns identically). */
export function layoutOptionsFromSpec(spec: TableSpec): Partial<LayoutOptions> {
  return {
    ...(spec.stub_width != null ? { stubWidth: spec.stub_width, cornerWrap: true } : {}),
    ...(spec.column_width != null ? { columnWidth: spec.column_width } : {}),
    ...(spec.column_wrap != null ? { columnWrap: spec.column_wrap } : {}),
    ...(normalizeMaxLines(spec.header_max_lines) != null ? { headerMaxLines: normalizeMaxLines(spec.header_max_lines)! } : {}),
    ...(spec.stub_min_width != null ? { stubMinWidth: spec.stub_min_width } : {}),
    // stub_nowrap wins over stub_wrap, as it does in the live table (render-html) and the SVG clip.
    ...(spec.stub_wrap != null ? { stubWrap: spec.stub_wrap && spec.stub_nowrap !== true } : {}),
    ...(spec.header_footnotes != null ? { headerMarkers: spec.header_footnotes } : {}),
    ...(spec.row_footnotes != null ? { rowMarkers: spec.row_footnotes } : {}),
    ...(spec.corner_footnote ? { cornerMarker: spec.corner_footnote } : {}),
  };
}

/** A body row's `row_footnotes` markers, keyed by its raw label (the last stub value). */
function rowMarkerOf(opts: LayoutOptions, row: BodyRow): string | undefined {
  return ownValue(opts.rowMarkers, row.stubPath[row.stubPath.length - 1] ?? "") || undefined;
}

/** A row tree's top-level parent (`stub_depth`): drawn as a group heading (bold, heading colour,
 *  rule and gap above). */
export function isTreeTopParent(row: BodyRow): boolean {
  return row.tree?.parent === true && row.tree.depth === 0;
}

/** The live weight of a row drawn heavier than body text, label and values alike: a `row_styles`
 *  bold row and a row-tree top parent --tw-bold, a nested parent --tw-semi (styles.ts). It is the
 *  heavier of the row's two renderings, so its text is measured at it to fit live and in the PNG.
 *  Undefined for every other row, `emphasis_rows` included, which measures as it always has. */
function heavyRowWeight(row: BodyRow): number | undefined {
  if (isBoldStyle(row)) return liveEmphasisWeight;
  if (row.tree?.parent !== true) return undefined;
  return row.tree.depth === 0 ? liveEmphasisWeight : liveSemiWeight;
}

export function layoutTable(model: TableModel, opts: LayoutOptions): TableLayout {
  const { measureText } = opts;
  const leaves = model.leaves;
  const headerMaxLines = normalizeMaxLines(opts.headerMaxLines);
  // Rich-aware measurers: text without math delimiters measures exactly as before, so plain
  // tables size identically; math markup measures at its RENDERED width (not the raw source).
  const measureHeader: LineMeasure = (s, followed) => richWidth(s, headerFontPx, headerWeight, measureText, followed);
  const measureNote = (s: string) => richWidth(s, noteFontPx, bodyWeight, measureText);

  // Body rows only (group entries don't have per-leaf cells).
  const bodyRows = model.body
    .filter((b): b is { kind: "row"; row: BodyRow } => b.kind === "row")
    .map((b) => b.row);

  // Resolve a per-leaf width override from opts.columnWidth (single number or per-key map).
  // The map is author-facing: authors write the raw leaf VALUE (leaf.lastValue), never a
  // collision-suffixed key like "presub~1" — a width keyed by a repeated leaf value applies to
  // every leaf sharing that value (same convention as header_labels / format.columns).
  const colWidthOverride = (leafValue: string): number | undefined => {
    const cw = opts.columnWidth;
    if (cw == null) return undefined;
    if (typeof cw === "number") return cw;
    return ownValue(cw, leafValue);
  };

  // Resolve whether a leaf's body cells wrap (opts.columnWrap: true for all, or a per-leaf-value
  // map). Keyed by leaf VALUE like columnWidth, so a repeated value wraps every column sharing it.
  const colWrapEnabled = (leafValue: string): boolean => {
    const cw = opts.columnWrap;
    if (cw == null) return false;
    if (typeof cw === "boolean") return cw;
    return ownValue(cw, leafValue) === true;
  };

  // ---- Per-leaf natural width = max(label, sublabel, every body cell text) + padding. ----
  // When header_max_lines is set, the leaf header label is allowed to WRAP, so it does NOT force
  // the column wide enough for the full label (only the sublabel + body cells do). A per-leaf
  // columnWidth override always wins.
  const colW = leaves.map((leaf, i) => {
    const override = colWidthOverride(leaf.lastValue);
    if (override != null) {
      // A cap narrower than a wrapping cell's widest word would split that word mid-way on screen
      // and run it into the next column in the export, and one narrower than a number cell's run
      // would run it into the next column in both, so the cap floors at them.
      const floor = columnFloor(bodyRows, i, colWrapEnabled(leaf.lastValue), measureText);
      // Rounded up: the browser compares the same width, and a sub-pixel shortfall would wrap it.
      return floor > 0 ? Math.max(override, Math.ceil(floor) + padX) : override;
    }
    const headMark = ownValue(opts.headerMarkers, leaf.lastValue);
    let natural = headerMaxLines != null ? 0
      : headMark ? markedWidth(leaf.label, measureText(headMark, HEADER_MARKER_SIZE, headerWeight), measureHeader)
      : measureHeader(leaf.label);
    if (leaf.sublabel != null) {
      natural = Math.max(natural, richWidth(leaf.sublabel, headerFontPx, bodyWeight, measureText));
    }
    for (const row of bodyRows) {
      const cell = row.cells[i];
      if (cell) natural = Math.max(natural, cellRunWidth(cell, heavyRowWeight(row) ?? bodyWeight, measureText));
    }
    return natural + padX;
  });

  // ---- Banner fit: a banner (colSpan>1) whose text is wider than the columns it spans widens
  // them. Required width = text + padX + 2*spannerGap (room for the flanking rules). If that
  // exceeds the spanned leaves' total colW, distribute the deficit evenly across them. ----
  for (const tierCells of model.headerRows) {
    for (const cell of tierCells) {
      const start = cell.start;
      const end = start + cell.colSpan - 1;
      if (cell.colSpan > 1) {
        const required = measureHeader(cell.text) + padX + 2 * spannerGap;
        let spanned = 0;
        for (let k = start; k <= end && k < colW.length; k++) spanned += colW[k]!;
        if (required > spanned) {
          const add = (required - spanned) / cell.colSpan;
          for (let k = start; k <= end && k < colW.length; k++) colW[k]! += add;
        }
      }
    }
  }

  // ---- Stub width = max(group labels, row labels + indent) + padding. ----
  // With stub_nowrap the longest label must fit on one line — same natural-width computation,
  // but the renderers add `white-space:nowrap` so it isn't clipped.
  // A corner or row-label marker (corner_footnote, row_footnotes) counts in the width, after the
  // label's last line, so it does not run past the column.
  let stubNatural = opts.cornerMarker
    ? markedWidth(model.stubHeader, measureText(opts.cornerMarker, HEADER_MARKER_SIZE, headerWeight), measureHeader)
    : measureHeader(model.stubHeader);
  for (const b of model.body) {
    if (b.kind === "group") {
      stubNatural = Math.max(
        stubNatural,
        richWidth(b.group.label, bodyFontPx, headerWeight, measureText) + b.group.level * INDENT_STEP,
      );
    } else {
      const weight = heavyRowWeight(b.row) ?? bodyWeight;
      const rowMark = rowMarkerOf(opts, b.row);
      const w = rowMark
        ? markedWidth(b.row.label, measureText(rowMark, BODY_MARKER_SIZE, weight), (s, followed) => richWidth(s, bodyFontPx, weight, measureText, followed))
        : richWidth(b.row.label, bodyFontPx, weight, measureText);
      stubNatural = Math.max(stubNatural, w + b.row.level * INDENT_STEP);
    }
  }
  // Widest single (unbreakable) word among row labels — the narrowest the stub can wrap to without
  // a word overflowing its line. Only needed when wrapping.
  let widestWord = 0;
  if (opts.stubWrap) {
    for (const b of model.body) {
      if (b.kind !== "row") continue;
      // Measure words per hard-break segment so the `\\` token itself is never counted as a word.
      // A row-label marker is glued to the last word, so that word is measured with it.
      const rowMark = rowMarkerOf(opts, b.row);
      const markW = rowMark ? measureText(rowMark, BODY_MARKER_SIZE, heavyRowWeight(b.row) ?? bodyWeight) : 0;
      const segs = splitBreaks(b.row.label);
      for (const [si, seg] of segs.entries()) {
        const words = splitWords(seg);
        for (const [wi, w] of words.entries()) {
          const glued = si === segs.length - 1 && wi === words.length - 1 ? markW : 0;
          widestWord = Math.max(widestWord, richWidth(w, bodyFontPx, heavyRowWeight(b.row) ?? bodyWeight, measureText) + glued + b.row.level * INDENT_STEP);
        }
      }
    }
  }
  // Stub width:
  // - fixed stub_width wins outright;
  // - with stub_wrap, shrink toward stub_min_width so long labels wrap (never below the widest
  //   word, so no word overflows; a min ≥ the natural width simply means nothing wraps);
  // - otherwise size to the longest label, floored at stub_min_width.
  const naturalStubW = stubNatural + padX;
  const stubWidth =
    opts.stubWidth != null
      ? opts.stubWidth
      : opts.stubWrap
        ? Math.max(opts.stubMinWidth ?? 0, widestWord + padX)
        : Math.max(naturalStubW, opts.stubMinWidth ?? 0);

  // ---- leafWidths: exact per-key widths, after the floors (pane_column_width's cross-pane match).
  if (opts.leafWidths) {
    leaves.forEach((leaf, i) => {
      const w = opts.leafWidths!.get(leafPathKey(leaf));
      if (w != null) colW[i] = w;
    });
  }

  // ---- fillWidth: stretch the table to a shared total by widening the DATA columns only (the stub
  // stays put). Used to align multi-pane sub-tables, which pin the stub to a shared width and then
  // fill — so both the stub column and the right edge line up across panes. ----
  const dataNatural = colW.reduce((a, b) => a + b, 0);
  if (opts.fillWidth != null && dataNatural > 0) {
    const targetData = opts.fillWidth - stubWidth;
    if (targetData > dataNatural) {
      const f = targetData / dataNatural;
      for (let i = 0; i < colW.length; i++) colW[i]! *= f;
    }
  }

  // ---- Column x offsets, starting after the stub column. ----
  const colX: number[] = [];
  let x = stubWidth;
  for (const w of colW) { colX.push(x); x += w; }

  const totalWidth = stubWidth + colW.reduce((a, b) => a + b, 0);

  // ---- Leaf-header wrapping: resolve the actual lines per leaf now, using the final column widths,
  // so the renderer draws exactly these. Soft-wrapping needs header_max_lines; a hard break (`\\`)
  // always splits, even without it (each segment stays on one line). ----
  // header_max_lines mirrors the live clamp (-webkit-line-clamp on .tbl-table-header-clamp): the
  // label wraps at the column width and only the first N lines show, the Nth ending in an ellipsis
  // when more text follows. A label that fits in N lines wraps exactly as it always has.
  const leafLines: (string[] | null)[] = leaves.map((leaf, i) => {
    if (headerMaxLines == null && !hasBreak(leaf.label)) return null;
    const avail = Math.max(1, colW[i]! - padX);
    let lines: string[];
    const headMark = ownValue(opts.headerMarkers, leaf.lastValue);
    if (headerMaxLines != null && headMark) {
      lines = wrapWithMarker(leaf.label, measureText(headMark, HEADER_MARKER_SIZE, headerWeight), avail, headerMaxLines, measureHeader);
    } else if (headerMaxLines != null) {
      const all = wrapToLines(leaf.label, avail, UNLIMITED_LINES, measureHeader);
      lines = all.length > headerMaxLines ? clampWithEllipsis(all, headerMaxLines, avail, measureHeader) : all;
    } else {
      lines = brokenLines(leaf.label, !!headMark);
    }
    return lines.length > 1 || lines[0] !== leaf.label ? lines : null;
  });
  const maxLeafLines = leafLines.reduce((m, l) => Math.max(m, l ? l.length : 1), 1);

  // ---- Header tier heights. The bottom (leaf) tier is taller to hold any wrapped lines + the
  // sublabel line; banner tiers above stay one tier tall. Non-uniform tiers mean a leaf that
  // rowSpans up through a blank tier gets the sum of the tier heights it covers. ----
  const tiers = model.headerRows.length;
  const hasSublabel = leaves.some((l) => l.sublabel != null);
  // A `\\` in a sublabel stacks its lines under the leaf labels: every sublabel line gets a
  // sublabel line of height, and all leaves share the deepest block, as they share a label baseline.
  // Break-free sublabels keep the single line they always had.
  const maxSublabelLines = leaves.reduce((m, l) => Math.max(m, l.sublabel != null ? breakLineCount(l.sublabel) : 1), 1);
  const sublabelH = hasSublabel ? sublabelLine * maxSublabelLines : 0;
  const leafTierHeight = tierHeight + (maxLeafLines - 1) * headerLineHeight + sublabelH;
  const tierH: number[] = Array.from({ length: tiers }, (_, t) =>
    t === tiers - 1 ? leafTierHeight : tierHeight,
  );
  // A `\\` in a banner (any non-leaf header cell) needs one header line per extra line. A one-tier
  // cell grows its own tier; a cell spanning several tiers (a blank tier absorbed from below) takes
  // only what its tiers do not already give it, on its top tier. One-tier cells go first, so a
  // spanning cell sees their growth. Break-free banners never enter this loop.
  const brokenBanners = model.headerRows
    .flatMap((cells, tier) => cells.map((cell) => ({ cell, tier })))
    .filter(({ cell }) => cell.leafKey == null && hasBreak(cell.text))
    .sort((a, b) => a.cell.rowSpan - b.cell.rowSpan);
  for (const { cell, tier } of brokenBanners) {
    const need = tierHeight + (breakLineCount(cell.text) - 1) * headerLineHeight;
    let covered = 0;
    for (let r = 0; r < cell.rowSpan && tier + r < tiers; r++) covered += tierH[tier + r]!;
    if (need > covered) tierH[tier]! += need - covered;
  }
  // A `\\` in the corner (stub_header), or a corner wrapped to its stub_width: the corner
  // bottom-aligns with the leaf labels and spans every tier, so it grows the leaf tier only by what
  // the whole header cannot already hold. Its first line then sits no higher than a one-tier leaf
  // label's first line.
  const cornerWrapped = opts.cornerWrap ? wrapCorner(model.stubHeader, stubWidth, opts.cornerMarker, measureText, measureHeader) : undefined;
  const cornerLines = cornerWrapped?.length ?? breakLineCount(model.stubHeader);
  if (cornerLines > 1) {
    const need = tierHeight + sublabelH + (cornerLines - 1) * headerLineHeight;
    const have = tierH.reduce((a, b) => a + b, 0);
    if (need > have) tierH[tiers - 1]! += need - have;
  }
  const tierY: number[] = [];
  { let acc = 0; for (const h of tierH) { tierY.push(acc); acc += h; } }
  const headerHeight = tierH.reduce((a, b) => a + b, 0);

  // ---- Header cell rects. Each HeaderCell spans leaves [start, start + colSpan - 1] (`start`
  // comes from the model, so cells after a skipped, absorbed leaf land on their own columns).
  // Height = the sum of the tier heights the cell's rowSpan covers. ----
  const header: HeaderEntry[][] = model.headerRows.map((tierCells, tier) => {
    return tierCells.map((cell) => {
      const start = cell.start;
      const end = start + cell.colSpan - 1; // inclusive last leaf index
      const xStart = colX[start] ?? stubWidth;
      let w = 0;
      for (let i = start; i <= end && i < colW.length; i++) w += colW[i]!;
      let h = 0;
      for (let r = 0; r < cell.rowSpan && tier + r < tiers; r++) h += tierH[tier + r]!;
      const rect: CellRect = { x: xStart, y: tierY[tier]!, w, h };
      const lines = cell.leafKey != null ? leafLines[start] : null;
      return lines ? { cell, rect, tier, lines } : { cell, rect, tier };
    });
  });

  // ---- Body rows: group entries get a full-width band (with breathing room + an optional wrapped
  // note); data rows get a stub rect + cellRects. Heights vary per entry. ----
  let y = headerHeight;
  let firstGroupSeen = false;
  const rows: RowEntry[] = model.body.map((entry, entryIdx) => {
    if (entry.kind === "group") {
      const isFirst = !firstGroupSeen;
      firstGroupSeen = true;
      const topGap = isFirst ? groupFirstTopGap : groupTopGap;
      const noteLines =
        entry.group.note != null
          ? wrapToLines(entry.group.note, totalWidth - NOTE_WRAP_PAD, NOTE_WRAP_MAX_LINES, measureNote)
          : [];
      const noteH = noteLines.length ? groupNoteGap + noteLines.length * groupNoteLineHeight : 0;
      // A `\\` in the group label: each extra line adds a body line (the note moves down with it).
      const labelLines = breakLineCount(entry.group.label);
      const h = topGap + groupLabelLine + (labelLines - 1) * STUB_LINE_HEIGHT + noteH + groupBottomPad;
      const rect: CellRect = { x: 0, y, w: totalWidth, h };
      y += h;
      const groupEntry: Extract<RowEntry, { group: RowGroup }> = { group: entry.group, rect, noteLines, topGap, isFirst };
      if (labelLines > 1) groupEntry.labelLines = labelLines;
      return groupEntry;
    }
    // Row height grows to fit the tallest wrapped content: the row label (soft-wrapped when
    // stub_wrap is on, hard-broken on `\\` regardless) and any data cell that wraps — text columns
    // and column_wrap columns soft-wrap to their width; every cell hard-breaks on `\\`.
    // A row drawn heavier than body text measures its label and values at that weight.
    const rowWeight = heavyRowWeight(entry.row) ?? bodyWeight;
    const measureRow: LineMeasure = (s, followed) => richWidth(s, bodyFontPx, rowWeight, measureText, followed);
    let maxLines = 1;
    let stubLines: string[] | undefined;
    if (opts.stubWrap || hasBreak(entry.row.label)) {
      const avail = Math.max(1, stubWidth - padX - entry.row.level * INDENT_STEP);
      const rowMark = rowMarkerOf(opts, entry.row);
      const lines = !opts.stubWrap
        ? brokenLines(entry.row.label, rowMark != null)
        : rowMark
          ? wrapWithMarker(entry.row.label, measureText(rowMark, BODY_MARKER_SIZE, rowWeight), avail, UNLIMITED_LINES, measureRow)
          : wrapToLines(entry.row.label, avail, 99, measureRow);
      if (lines.length > 1) { stubLines = lines; maxLines = Math.max(maxLines, lines.length); }
    }
    let cellLines: (string[] | undefined)[] | undefined;
    entry.row.cells.forEach((cell, i) => {
      if (cell.text === "") return;
      const softWrap = cell.isText || colWrapEnabled(leaves[i]!.lastValue);
      if (!softWrap && !hasBreak(cell.text)) return;
      const avail = Math.max(1, colW[i]! - padX);
      // A soft-wrapping cell's footnote marker moves to a new line with its last word, as live.
      const lines = !softWrap
        ? brokenLines(cell.text, cell.footnote != null)
        : cell.footnote != null
          ? wrapWithMarker(cell.text, measureText(cell.footnote, CELL_MARKER_SIZE, rowWeight), avail, UNLIMITED_LINES, measureRow)
          : wrapToLines(cell.text, avail, 99, measureRow);
      if (lines.length > 1) {
        if (!cellLines) cellLines = leaves.map(() => undefined);
        cellLines[i] = lines;
        maxLines = Math.max(maxLines, lines.length);
      }
    });
    // A row tree's top-level parent takes a group heading's top padding (the first group's when it
    // is the first body row) in place of the row's own, so it is that much taller.
    const topParent = isTreeTopParent(entry.row);
    const isFirst = entryIdx === 0;
    const topGap = isFirst ? groupFirstTopGap : groupTopGap;
    const contentH = maxLines > 1 ? maxLines * STUB_LINE_HEIGHT + (rowHeight - STUB_LINE_HEIGHT) : rowHeight;
    const h = topParent ? contentH + topGap - ROW_PAD_TOP : contentH;
    const rowRect: CellRect = { x: 0, y, w: stubWidth, h };
    const cellRects: CellRect[] = leaves.map((_, i) => ({ x: colX[i]!, y, w: colW[i]!, h }));
    y += h;
    const rowEntry: Extract<RowEntry, { row: BodyRow }> = { row: entry.row, rect: rowRect, cellRects };
    if (stubLines) rowEntry.stubLines = stubLines;
    if (cellLines) rowEntry.cellLines = cellLines;
    if (topParent) { rowEntry.topGap = topGap; rowEntry.isFirst = isFirst; }
    return rowEntry;
  });

  // Footnote list height: a top gap plus one line per drawn footnote line (0 if there are none).
  const footnoteLines = model.footnotes.length > 0 ? footnoteListLines(model.footnotes) : undefined;
  const footnotesHeight = footnoteLines ? FOOTNOTE_TOP_GAP + footnoteLines.length * FOOTNOTE_LINE_HEIGHT : 0;
  // The notes key, wrapped to the table less the list's inset on either side (render-svg PAD_X).
  const keyList = opts.keyEntries?.length
    ? keyListLines(opts.keyEntries, (s) => richWidth(s, noteFontPx, FOOTNOTE_LIST_WEIGHT, measureText), totalWidth - NOTE_WRAP_PAD)
    : undefined;
  const key = keyList ? { ...keyList, height: FOOTNOTE_TOP_GAP + keyListHeight(keyList.lines) } : undefined;

  const totalHeight = y + (key?.height ?? 0) + footnotesHeight;

  return {
    totalWidth, totalHeight,
    stubWidth, colX, colW,
    headerHeight, rowHeight,
    tierY,
    footnotesHeight,
    ...(maxSublabelLines > 1 ? { sublabelLines: maxSublabelLines } : {}),
    ...(footnoteLines ? { footnoteLines } : {}),
    ...(key ? { key } : {}),
    ...(cornerWrapped ? { cornerLines: cornerWrapped } : {}),
    header, rows,
  };
}
