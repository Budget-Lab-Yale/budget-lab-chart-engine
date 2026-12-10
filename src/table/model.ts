import type { CellStyle, TableSpec } from "../spec/table-types";
import type { TidyRow } from "../data/index";
import { ownValue } from "../spec/own-key";
import { resolveFormat, formatCell, formattedSign } from "./format";
import { cellDecimalsOf, cellStylesOf } from "./cell-styles";

export interface LeafColumn { key: string; path: string[]; lastValue: string; label: string; sublabel?: string; isText?: boolean; }
export interface HeaderCell {
  text: string; colSpan: number; rowSpan: number; leafKey?: string;
  /** Index of the first leaf column the cell spans. A tier skips the leaves whose blank tier is
   *  absorbed from below, so the cells of a tier are NOT contiguous and a running colSpan sum
   *  cannot place them; this is the cell's column. */
  start: number;
}
export interface Cell {
  value: number | null; text: string; isText?: boolean; emphasis?: boolean; footnote?: string; signClass?: "pos" | "neg";
  /** `cell_style_column` styles, in CELL_STYLES order; set only when the cell names one. */
  styles?: CellStyle[];
  /** `cell_hover_column` text; set only when non-blank. */
  hover?: string;
  /** `cell_decimals_column` decimals, which `text` was formatted with; set only when given. */
  decimals?: number;
}
/** A row's place in a row tree (`stub_depth`). See treeNodes for the parent rule. */
export interface TreeNode { depth: number; parent: boolean; heading: boolean; memo: boolean }
export interface BodyRow {
  stubPath: string[]; label: string; level: number; groupKeys: string[]; cells: Cell[]; emphasis?: boolean;
  /** Tokens of every ancestor group prefix (deepest last); used to hide a row when collapsing. */
  groupTokens: string[];
  /** Set only on a row-tree table (`stub_depth`); `level` then equals `tree.depth`. */
  tree?: TreeNode;
  /** The row's `row_styles` entry, label and values alike. */
  style?: RowStyle;
}   // cells aligned to leaves
export type RowStyle = "bold" | "italic" | "bold-italic";
export const isBoldStyle = (row: BodyRow): boolean => row.style === "bold" || row.style === "bold-italic";
export const isItalicStyle = (row: BodyRow): boolean => row.style === "italic" || row.style === "bold-italic";
export interface RowGroup {
  label: string; level: number; note?: string;
  /** Stable, attribute-safe token of this group's own full prefix path (see groupKeyToken). */
  key: string;
  /** Tokens of ancestor group prefixes (nearest-last), NOT including this group's own key. */
  parents: string[];
  /** Default collapsed/expanded state, resolved from spec.collapsible against the RAW group value. */
  collapsed: boolean;
}
export interface TableModel {
  leaves: LeafColumn[];
  headerRows: HeaderCell[][];      // top tier first
  body: Array<{ kind: "group"; group: RowGroup } | { kind: "row"; row: BodyRow }>;
  stubHeader: string;              // top-left corner label (usually "")
  footnotes: Array<{ marker: string; text: string }>;
}

/** Resolve a stub/header entry to its underlying column name. */
function colOf(entry: string | { label: string }): string {
  return typeof entry === "string" ? entry : entry.label;
}

/** Truthy test for boolean-like CSV flags. */
function isTruthy(v: string | undefined): boolean {
  if (v == null) return false;
  const s = v.trim().toLowerCase();
  return s === "yes" || s === "1" || s === "true" || s === "y";
}

/** Parse a numeric cell; blank or non-finite → null. */
function parseValue(v: string | undefined): number | null {
  if (v == null) return null;
  const s = v.trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Collision-safe separator: use NUL byte so real labels (which may contain spaces) cannot collide.
const SEP = "\x00";

/** Stable, attribute-safe identity for a group's full prefix path — used as the DOM
 *  data-group-key / collapse-set member and as RowGroup.key / BodyRow.groupTokens entries.
 *  encodeURIComponent escapes "/" (and other reserved chars) within a segment, so joining with
 *  "/" cannot collide two different logical paths (e.g. ["a/b"] vs ["a","b"]) the way a naive
 *  join would. Stable across re-renders because it depends only on the raw stub values. */
export function groupKeyToken(path: string[]): string {
  return path.map(encodeURIComponent).join("/");
}

/** Resolve a group's default collapsed/expanded state from spec.collapsible, matching on the
 *  group's RAW (pre-group_labels) value. Precedence: collapsed-list > expanded-list > default
 *  (default itself defaults to "expanded" when collapsible is present but default is omitted). */
function resolveCollapsedDefault(rawValue: string, collapsible: TableSpec["collapsible"]): boolean {
  if (!collapsible) return false;
  if (collapsible.collapsed?.includes(rawValue)) return true;
  if (collapsible.expanded?.includes(rawValue)) return false;
  return collapsible.default === "collapsed";
}

/** Keep marker glyphs on the line of the word they annotate, by turning the space beside them into
 *  a no-break space (U+00A0; neither the browser nor the layout breaks there): a triangle
 *  (U+25B2 to U+25C5, e.g. the up/down arrows) joins the word after it; a lone trailing degree sign,
 *  dagger or double dagger joins the word before it. Text without these markers is unchanged. */
const LEADING_MARKER = /([\u25B2-\u25C5])[ \t]+(?=\S)/g;
const TRAILING_MARKER = /(\S)[ \t]+([\u00B0\u2020\u2021])(?=[\s.,;:!?)\]}]|$)/g;
function glueMarkers(s: string): string {
  return s.replace(LEADING_MARKER, "$1\u00a0").replace(TRAILING_MARKER, "$1\u00a0$2");
}

/** The cell texts that align as figures when `figure_marks` is absent or `true`; an array adds to
 *  them, `false` turns marks off. */
export const STANDARD_FIGURE_MARKS: readonly string[] = [
  "*", "**", "-", "--", "\u2014", "\u2013", "~", "n.a.", "N/A", "NA", "n/a", "(D)", "(X)", "(Z)", "\u00a7", "\u2020", "\u00b6",
];

function figureMarkSet(opt: TableSpec["figure_marks"]): Set<string> {
  if (opt === false) return new Set();
  return new Set([...STANDARD_FIGURE_MARKS, ...(Array.isArray(opt) ? opt : [])]);
}

/** The spec one pane draws with. Where every row shares one `pane` value, `format.panes[pane]`
 *  merges over `format.default`, and the pane's notes are its own `footnotes[pane]` map, then the
 *  flat entries for any other key (a marker resolves to the pane's own text first). Rows of
 *  several panes, or no pane: per-pane maps are dropped, never printed as objects. A spec with
 *  neither returns unchanged. Which notes a multi-pane table LISTS where is paneFootnoteLists'. */
function paneSpec(spec: TableSpec, rows: TidyRow[]): TableSpec {
  const fn = spec.footnotes;
  const fp = spec.format?.panes;
  const nested = fn != null && Object.values(fn).some((v) => v != null && typeof v === "object");
  if (!nested && fp == null) return spec;
  const vals = spec.pane == null ? [] : [...new Set(rows.map((r) => String(r[spec.pane!] ?? "")))];
  const pane = vals.length === 1 ? vals[0]! : null;
  const out: TableSpec = { ...spec };
  if (fp != null) {
    const own = pane == null ? undefined : ownValue(fp, pane);
    const { panes: _panes, ...rest } = spec.format!;
    out.format = own ? { ...rest, default: { ...(rest.default ?? {}), ...own } } : rest;
  }
  if (nested) {
    const own = pane == null ? undefined : ownValue(fn!, pane);
    const flat: Record<string, string> = {};
    if (own != null && typeof own === "object") Object.assign(flat, own);
    for (const [k, v] of Object.entries(fn!)) if (typeof v === "string" && !Object.hasOwn(flat, k)) flat[k] = v;
    out.footnotes = flat;
  }
  return out;
}

/** Structure of a row tree, rows in display order. A memo is never a parent and is skipped when
 *  finding one; a heading is always a parent; any other row is a parent when the next non-memo row
 *  is deeper. */
export function treeNodes(rows: Array<{ depth: number; role: "" | "heading" | "memo" }>): TreeNode[] {
  const nodes = rows.map((r) => ({ depth: r.depth, parent: r.role === "heading", heading: r.role === "heading", memo: r.role === "memo" }));
  let prev: TreeNode | undefined;
  for (const n of nodes) {
    if (n.memo) continue;
    if (prev && n.depth > prev.depth) prev.parent = true;
    prev = n;
  }
  return nodes;
}

/** A row-tree row's depth and role, read from one of its lines. validateTableData rejects anything
 *  but a whole number and heading/memo/blank; the fallbacks only keep an unvalidated table drawing. */
function treeInput(spec: TableSpec, r: TidyRow | undefined): { depth: number; role: "" | "heading" | "memo" } {
  const depth = Number((r?.[spec.stub_depth!] ?? "").trim());
  const role = spec.stub_role == null ? "" : (r?.[spec.stub_role] ?? "").trim();
  return {
    depth: Number.isInteger(depth) && depth >= 0 ? depth : 0,
    role: role === "heading" || role === "memo" ? role : "",
  };
}

export function buildTableModel(specIn: TableSpec, rows: TidyRow[]): TableModel {
  const spec = paneSpec(specIn, rows);
  const stubCols = spec.stub.map(colOf);
  const headerCols = spec.header;

  // ---- Leaves: distinct header-paths in first-seen order. ----
  // Leaves are deduped by their FULL path (not just the last-tier value), so a leaf value that
  // repeats under different banner groups (e.g. presub/postsub under both "Levels" and "Change vs.
  // default") produces distinct columns instead of colliding and being dropped. `key` is the
  // unique, attribute-safe identity used downstream (data-col, HeaderCell.leafKey, layout/mount
  // index lookups): it is the leaf's last value, suffixed with `~1`, `~2`, ... (first-seen order)
  // only when that value is already taken by an earlier leaf. `lastValue` is always the raw
  // last-tier value and is what header_labels/column_labels/sublabels/column_order/format resolve
  // against, so authoring stays simple. Tables whose leaf values are already globally unique never
  // hit the suffix branch, so key === lastValue and output is byte-identical to before this change.
  const leafMap = new Map<string, LeafColumn>();
  const usedKeys = new Set<string>();
  for (const r of rows) {
    const path = headerCols.map((c) => r[c] ?? "");
    const pathKey = path.join(SEP);
    if (leafMap.has(pathKey)) continue;
    const lastValue = path[path.length - 1] ?? "";
    let key = lastValue;
    if (usedKeys.has(key)) {
      let n = 1;
      while (usedKeys.has(`${lastValue}~${n}`)) n++;
      key = `${lastValue}~${n}`;
    }
    usedKeys.add(key);
    leafMap.set(pathKey, {
      key,
      path,
      lastValue,
      label: ownValue(spec.header_labels, lastValue) ?? ownValue(spec.column_labels, lastValue) ?? lastValue,
      ...(ownValue(spec.sublabels, lastValue) != null ? { sublabel: ownValue(spec.sublabels, lastValue)! } : {}),
    });
  }
  let leaves = [...leafMap.values()];

  // ---- Leaf ordering: super-group-contiguous, column_order within super. ----
  // Column analogue of the row-side hierarchical sort below (see the group_order comment). Rank
  // each SUPER tier (header path positions 0..T-2) first — by column_group_order if listed, else
  // that super's first-seen ordinal — so every super-group's leaves stay contiguous (each super
  // <th> merges into one colspan) regardless of input row order. The leaf tier (lastValue) is then
  // ordered WITHIN each super by column_order. On a single-tier header there is no super tier, so
  // this collapses to the prior behaviour: sort by column_order on lastValue when given, else keep
  // first-seen. Gated like the row side (superDepth > 0 || column_order) so a flat, unordered
  // header skips sorting entirely; the stable sort + first-seen fallbacks keep already-contiguous
  // multi-tier data byte-identical.
  const columnGroupOrderLevels: (string[] | undefined)[] =
    !spec.column_group_order || spec.column_group_order.length === 0
      ? []
      : Array.isArray(spec.column_group_order[0])
        ? (spec.column_group_order as string[][])
        : [spec.column_group_order as string[]];
  const columnGroupRankMaps: (Map<string, number> | undefined)[] = columnGroupOrderLevels.map((list) =>
    list ? new Map(list.map((v, i) => [v, i])) : undefined,
  );
  const colRank = spec.column_order && spec.column_order.length
    ? new Map(spec.column_order.map((k, i) => [k, i]))
    : null;
  const colOrderLen = spec.column_order?.length ?? 0;
  const superDepth = headerCols.length - 1;
  if (superDepth > 0 || colRank) {
    const superFirstSeen: Map<string, number>[] = Array.from({ length: superDepth }, () => new Map());
    for (const l of leaves) {
      for (let s = 0; s < superDepth; s++) {
        const key = l.path.slice(0, s + 1).join(SEP);
        const m = superFirstSeen[s]!;
        if (!m.has(key)) m.set(key, m.size);
      }
    }
    leaves = leaves
      .map((l, i) => ({ l, i }))
      .sort((a, b) => {
        for (let s = 0; s < superDepth; s++) {
          const va = a.l.path[s] ?? "";
          const vb = b.l.path[s] ?? "";
          const rankMap = columnGroupRankMaps[s];
          const listLen = columnGroupOrderLevels[s]?.length ?? 0;
          const ka = rankMap?.has(va) ? rankMap.get(va)! : listLen + superFirstSeen[s]!.get(a.l.path.slice(0, s + 1).join(SEP))!;
          const kb = rankMap?.has(vb) ? rankMap.get(vb)! : listLen + superFirstSeen[s]!.get(b.l.path.slice(0, s + 1).join(SEP))!;
          if (ka !== kb) return ka - kb;
        }
        const ra = colRank?.has(a.l.lastValue) ? colRank.get(a.l.lastValue)! : colOrderLen + a.i;
        const rb = colRank?.has(b.l.lastValue) ? colRank.get(b.l.lastValue)! : colOrderLen + b.i;
        return ra - rb;
      })
      .map((x) => x.l);
  }

  // ---- Header lattice. ----
  // A blank value at tier t for a leaf is absorbed by the nearest non-blank tier BELOW it (the
  // descendant), which spans UP to fill the gap. (The model.test fixture has a blank interior
  // tier — tier2 blank between "Dyn" and the "GDP" leaf — and expects the leaf cell carrying
  // `leafKey` to rowSpan up through that blank tier. The test is authoritative on this.) So each
  // tier position for a leaf is "owned" by the nearest non-blank tier at or below it; the owning
  // cell sits at that lower tier and rowSpans up across the run of blank tiers above it.
  const T = headerCols.length;
  const headerRows: HeaderCell[][] = Array.from({ length: T }, () => []);

  // For each leaf, a blank tier is filled by the nearest non-blank tier below it spanning UP. We
  // assign each tier position to the tier whose value visually occupies it: walking top-down, a
  // blank tier is occupied by the next non-blank tier below (so its cell starts at the topmost
  // blank tier of the run and spans down to the non-blank tier). `startTier[t]` = the tier at
  // which the cell occupying position t begins (its emission row); `endTier[t]` = where it ends.
  const startTier: number[][] = leaves.map((leaf) => {
    const starts: number[] = new Array(T).fill(0);
    let runStart = -1;
    for (let t = 0; t < T; t++) {
      const blank = (leaf.path[t] ?? "") === "";
      if (blank) {
        if (runStart === -1) runStart = t; // begin a run of blank tiers
        starts[t] = runStart;
      } else {
        starts[t] = runStart === -1 ? t : runStart; // non-blank closes a run begun above
        runStart = -1;
      }
    }
    return starts;
  });

  for (let t = 0; t < T; t++) {
    let i = 0;
    while (i < leaves.length) {
      const leaf = leaves[i]!;
      const starts = startTier[i]!;
      // Only emit a cell at the tier where the occupying value's span begins. A position whose
      // owning cell began at a higher tier (blank run absorbed from below) is skipped here.
      if (starts[t] !== t) { i++; continue; }

      // The value sits at the nearest non-blank tier at or below t (end of the blank run).
      let valueTier = t;
      while (valueTier < T && (leaf.path[valueTier] ?? "") === "") valueTier++;
      if (valueTier >= T) valueTier = t; // all-blank fallback
      const rawValue = leaf.path[valueTier] ?? "";
      const rowSpan = valueTier - t + 1;

      // Merge adjacent leaves whose path[0..valueTier] are equal into one cell with colSpan.
      let colSpan = 1;
      let j = i + 1;
      const samePrefix = (a: LeafColumn, b: LeafColumn): boolean => {
        for (let k = 0; k <= valueTier; k++) if ((a.path[k] ?? "") !== (b.path[k] ?? "")) return false;
        return true;
      };
      while (j < leaves.length && samePrefix(leaf, leaves[j]!)) { colSpan++; j++; }

      // The leaf-bottom cell occupies the bottom tier and covers exactly one leaf.
      const isLeafBottom = colSpan === 1 && valueTier === T - 1;
      // Resolve display label: leaf-bottom cells use the leaf's pre-computed label (which already
      // applies header_labels → column_labels → raw); banner/upper cells apply header_labels only.
      const text = isLeafBottom
        ? leaf.label
        : (ownValue(spec.header_labels, rawValue) ?? rawValue);
      const cell: HeaderCell = { text, colSpan, rowSpan, start: i };
      if (isLeafBottom) cell.leafKey = leaf.key;
      headerRows[t]!.push(cell);

      i = j;
    }
  }

  // ---- Body. ----
  // Group rows by full stub-path; emit group entries on first appearance of each group level,
  // honoring row_order (applied to the label column / row label).
  const rowOrder = spec.row_order;
  const rowRank = rowOrder ? new Map(rowOrder.map((k, i) => [k, i])) : null;

  // group_order normalization: a flat string[] orders level 0 only; string[][] orders each group
  // level independently. Levels beyond the given lists (or when group_order is absent) fall back
  // to first-seen order for that level.
  const groupOrderLevels: (string[] | undefined)[] = !spec.group_order || spec.group_order.length === 0
    ? []
    : Array.isArray(spec.group_order[0])
      ? (spec.group_order as string[][])
      : [spec.group_order as string[]];
  const groupRankMaps: (Map<string, number> | undefined)[] = groupOrderLevels.map((list) =>
    list ? new Map(list.map((v, i) => [v, i])) : undefined,
  );

  // Index cell values by stubPathKey -> leafPathKey -> row (last wins) for lookup + extras.
  const cellIndex = new Map<string, Map<string, TidyRow>>();
  for (const r of rows) {
    const stubKey = stubCols.map((c) => r[c] ?? "").join(SEP);
    const leafKey = headerCols.map((c) => r[c] ?? "").join(SEP);
    let inner = cellIndex.get(stubKey);
    if (!inner) { inner = new Map(); cellIndex.set(stubKey, inner); }
    inner.set(leafKey, r);
  }

  // Distinct full stub-paths in first-seen order, with each path's first line (a row tree reads its
  // depth and role there).
  const stubPaths: string[][] = [];
  const firstLine = new Map<string, TidyRow>();
  for (const r of rows) {
    const path = stubCols.map((c) => r[c] ?? "");
    const key = path.join(SEP);
    if (!firstLine.has(key)) { firstLine.set(key, r); stubPaths.push(path); }
  }
  // Row tree (stub_depth): data order is display order, so the grouping sort below is skipped.
  const isTree = spec.stub_depth != null;

  // Order-independent grouping + group_order + row_order-within-groups: a single hierarchical
  // comparator over stub-paths. For each group tier (levels 0..groupDepth-1) it ranks by
  // group_order if the value is listed, else by that group's first-seen ordinal (the existing
  // column_order idiom: `list.length + firstSeenOrdinal`, so unlisted values sort after all
  // listed ones and preserve their relative first-seen order). This also fixes the underlying
  // grouping bug: sorting by group tier makes every group's rows contiguous regardless of how
  // the source data was ordered (e.g. scenario-major CSVs), so the group-emission loop below
  // (unchanged) emits each header exactly once with all of that group's rows following. At the
  // leaf level it falls back to the same idiom using row_order, scoped within the group since the
  // group tiers already sorted first.
  //
  // Gated on groupDepth > 0 || row_order so a flat, unordered table skips sorting entirely and
  // stays byte-identical; a stable sort + first-seen fallbacks make already-contiguous grouped
  // data produce unchanged output too.
  const groupDepth = stubCols.length - 1;
  if (!isTree && (groupDepth > 0 || rowRank)) {
    const firstSeen = new Map(stubPaths.map((p, i) => [p.join(SEP), i]));
    const firstSeenPrefix: Map<string, number>[] = Array.from({ length: groupDepth }, () => new Map());
    for (const path of stubPaths) {
      for (let l = 0; l < groupDepth; l++) {
        const key = path.slice(0, l + 1).join(SEP);
        const m = firstSeenPrefix[l]!;
        if (!m.has(key)) m.set(key, m.size);
      }
    }
    stubPaths.sort((a, b) => {
      for (let l = 0; l < groupDepth; l++) {
        const la = a[l] ?? "";
        const lb = b[l] ?? "";
        const rankMap = groupRankMaps[l];
        const listLen = groupOrderLevels[l]?.length ?? 0;
        const ka = rankMap?.has(la) ? rankMap.get(la)! : listLen + firstSeenPrefix[l]!.get(a.slice(0, l + 1).join(SEP))!;
        const kb = rankMap?.has(lb) ? rankMap.get(lb)! : listLen + firstSeenPrefix[l]!.get(b.slice(0, l + 1).join(SEP))!;
        if (ka !== kb) return ka - kb;
      }
      const la = a[a.length - 1] ?? "";
      const lb = b[b.length - 1] ?? "";
      const ra = rowRank?.has(la) ? rowRank.get(la)! : (rowOrder?.length ?? 0) + (firstSeen.get(a.join(SEP)) ?? 0);
      const rb = rowRank?.has(lb) ? rowRank.get(lb)! : (rowOrder?.length ?? 0) + (firstSeen.get(b.join(SEP)) ?? 0);
      return ra - rb;
    });
  }

  const body: TableModel["body"] = [];
  const emittedGroup = new Set<string>();
  const emphasisRows = new Set(spec.emphasis_rows ?? []);
  // row_styles, keyed by the raw label like emphasis_rows.
  const styleOf = (label: string): { style?: RowStyle } => {
    const style = ownValue(spec.row_styles, label);
    return style != null ? { style } : {};
  };
  // figure_marks: exact cell texts that align as figures (centred, like a number) instead of as
  // left-aligned text, in a column that holds numbers (see the text-column pass below).
  const figureMarks = figureMarkSet(spec.figure_marks);
  const markCells = new Set<Cell>();

  const buildCells = (path: string[], groupPath: string[], label: string): Cell[] => {
    const inner = cellIndex.get(path.join(SEP));
    return leaves.map((leaf) => {
      const r = inner?.get(leaf.path.join(SEP));
      const raw = r ? r[spec.value] : undefined;
      const value = parseValue(raw);
      const rawTrim = raw?.trim() ?? "";
      // A figure_marks text is kept verbatim and aligned as a figure (a null numeric cell).
      const isMark = value == null && rawTrim !== "" && figureMarks.has(rawTrim);
      // A non-empty, non-numeric value is a text cell: kept verbatim, left-aligned, no number
      // formatting or sign coloring. Blank/missing stays a null numeric cell.
      const isText = value == null && rawTrim !== "" && !isMark;
      // format.columns is author-facing (authors write the leaf VALUE, e.g. "% of GDP"), so it must
      // resolve against lastValue, not the possibly-suffixed `key` — matching header_labels/
      // column_labels/sublabels/column_order, all of which resolve against lastValue too. A format
      // rule keyed by a repeated leaf value applies to every leaf sharing that value.
      const resolved = resolveFormat({ leafKey: leaf.lastValue, groupKeys: groupPath, rowLabel: label, spec });
      // cell_decimals_column: the last word on decimals, after default, column, group and row.
      const decimals = spec.cell_decimals_column && r ? cellDecimalsOf(r[spec.cell_decimals_column]) : undefined;
      const rule = decimals == null ? resolved : { ...resolved, decimals };
      const text = isMark ? rawTrim : isText ? glueMarkers(rawTrim) : formatCell(value, rule);
      const cell: Cell = isText ? { value: null, text, isText: true } : { value, text };
      if (isMark) markCells.add(cell);

      // Emphasis: row in emphasis_rows OR emphasis_column truthy on the source row.
      const colEmph = spec.emphasis_column && r ? isTruthy(r[spec.emphasis_column]) : false;
      if (emphasisRows.has(label) || colEmph) cell.emphasis = true;

      // Footnote from footnote_column.
      if (spec.footnote_column && r) {
        const fn = r[spec.footnote_column];
        if (fn != null && fn.trim() !== "") cell.footnote = fn.trim();
      }

      // Per-cell styles and hover text. Neither changes the cell's type, so a styled mark or blank
      // keeps its figure alignment.
      if (spec.cell_style_column && r) {
        const styles = cellStylesOf(r[spec.cell_style_column]);
        if (styles.length) cell.styles = styles;
      }
      if (spec.cell_hover_column && r) {
        const hover = r[spec.cell_hover_column]?.trim();
        if (hover) cell.hover = hover;
      }
      if (decimals != null) cell.decimals = decimals;

      // Sign coloring. `rule.signColor` already folds in the global default (resolveFormat), so a
      // per-column `signColor:false` correctly wins over global `sign_color:true`. Test the resolved
      // rule ONLY — ORing the global flag back in here would defeat that per-column override.
      // The sign is the DISPLAYED one (after rounding), so a cell printing "0.0" stays uncoloured.
      const sign = rule.signColor ? formattedSign(value, rule) : 0;
      if (sign !== 0) cell.signClass = sign > 0 ? "pos" : "neg";
      return cell;
    });
  };

  if (isTree) {
    // Group columns identify rows and scope format.groups; they draw no group headings.
    const nodes = treeNodes(stubPaths.map((p) => treeInput(spec, firstLine.get(p.join(SEP)))));
    stubPaths.forEach((path, i) => {
      const node = nodes[i]!;
      const groupPath = path.slice(0, -1);
      const label = path[path.length - 1] ?? "";
      body.push({
        kind: "row",
        row: {
          stubPath: path,
          label: ownValue(spec.row_labels, label) ?? label,
          level: node.depth,
          groupKeys: groupPath,
          groupTokens: [],
          // A heading draws its label only: no value, dash or footnote marker in its cells. An
          // emphasis_rows tint still spans the whole row, as on any row.
          cells: node.heading
            ? leaves.map(() => ({ value: null, text: "", ...(emphasisRows.has(label) ? { emphasis: true } : {}) }))
            : buildCells(path, groupPath, label),
          ...(emphasisRows.has(label) ? { emphasis: true } : {}),
          ...styleOf(label),
          tree: node,
        },
      });
    });
  }

  for (const path of isTree ? [] : stubPaths) {
    const groupPath = path.slice(0, -1);
    const label = path[path.length - 1] ?? "";

    // Emit group entries for any not-yet-emitted group level (nested -> one per level).
    for (let lvl = 0; lvl < groupPath.length; lvl++) {
      const gLabel = groupPath[lvl] ?? "";
      const gKey = groupPath.slice(0, lvl + 1).join(SEP);
      if (!emittedGroup.has(gKey)) {
        emittedGroup.add(gKey);
        // Display label may be overridden in the spec (so math/markup can live in YAML); the raw
        // CSV value `gLabel` stays the key for group_notes, format.groups, and collapsible matching.
        const group: RowGroup = {
          label: ownValue(spec.group_labels, gLabel) ?? gLabel,
          level: lvl,
          key: groupKeyToken(groupPath.slice(0, lvl + 1)),
          parents: groupPath.slice(0, lvl).map((_, i) => groupKeyToken(groupPath.slice(0, i + 1))),
          collapsed: resolveCollapsedDefault(gLabel, spec.collapsible),
        };
        const note = ownValue(spec.group_notes, gLabel);
        if (note != null) group.note = note;
        body.push({ kind: "group", group });
      }
    }

    // Build the row's cells aligned to leaves.
    const cells: Cell[] = buildCells(path, groupPath, label);

    body.push({
      kind: "row",
      row: {
        stubPath: path,
        // Display label may be overridden in the spec; raw `label` (above) stays the key for
        // emphasis_rows, format.rows, and row_order.
        label: ownValue(spec.row_labels, label) ?? label,
        level: groupPath.length,
        groupKeys: groupPath,
        groupTokens: groupPath.map((_, i) => groupKeyToken(groupPath.slice(0, i + 1))),
        cells,
        // Whole-row emphasis (stub included): set ONLY from emphasis_rows on the raw leaf label,
        // never from emphasis_column — that mechanism stays strictly per-cell (see cell.emphasis
        // above), so a column flag never forces the stub bold/highlighted.
        ...(emphasisRows.has(label) ? { emphasis: true } : {}),
        ...styleOf(label),
      },
    });
  }

  // paneSpec() leaves only string values.
  const footnotes = spec.footnotes
    ? Object.entries(spec.footnotes).map(([marker, text]) => ({ marker, text: text as string }))
    : [];

  // Mark a leaf as a text column when all its non-empty cells are text (no numbers) — drives
  // left alignment of both the cells and the column header. A mark aligns as a figure only in a
  // column that holds a number; elsewhere it is built as a text cell exactly as with marks off,
  // so a text column's dash stays left-aligned text.
  leaves.forEach((leaf, i) => {
    const cells = body.flatMap((b) => (b.kind === "row" && b.row.cells[i] ? [b.row.cells[i]!] : []));
    const hasNum = cells.some((c) => c.value != null);
    if (!hasNum) {
      for (const c of cells) {
        if (!markCells.has(c)) continue;
        c.text = glueMarkers(c.text);
        c.isText = true;
      }
    }
    if (!hasNum && cells.some((c) => c.isText)) leaf.isText = true;
  });

  return {
    leaves,
    headerRows,
    body,
    // Corner (top-left) label. A string applies to every pane; a per-pane map is resolved by the
    // multi-pane layer, which overrides this afterward.
    stubHeader: typeof spec.stub_header === "string" ? spec.stub_header : "",
    footnotes,
  };
}

/**
 * Filter a TableModel down to what remains visible when the groups in `collapsedKeys` are
 * collapsed: every row or nested group-header entry with a collapsed ANCESTOR is dropped, but a
 * collapsed group's OWN header entry remains (its `collapsed` flag is set to reflect the live
 * state passed in). Pure — returns a new model with a new `body` array; used by PNG export to
 * render a static snapshot that matches the live, collapsed-aware DOM.
 */
export function applyCollapse(model: TableModel, collapsedKeys: Set<string>): TableModel {
  const body: TableModel["body"] = [];
  for (const entry of model.body) {
    if (entry.kind === "group") {
      if (entry.group.parents.some((p) => collapsedKeys.has(p))) continue; // subtree of a collapsed ancestor
      const collapsed = collapsedKeys.has(entry.group.key);
      body.push(collapsed === entry.group.collapsed ? entry : { kind: "group", group: { ...entry.group, collapsed } });
    } else {
      if (entry.row.groupTokens.some((t) => collapsedKeys.has(t))) continue;
      body.push(entry);
    }
  }
  return { ...model, body };
}
