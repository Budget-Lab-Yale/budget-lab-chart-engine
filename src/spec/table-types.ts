/** Formatting rules for numeric cell values. Resolution precedence: default → column → group → row → cell. */
export interface FormatRule {
  /** "number" (default), "percent" (multiply by 100), or "currency". */
  type?: "number" | "percent" | "currency";
  /** Decimal places to display: an integer 0–10 (validated). */
  decimals?: number;
  /** Group thousands with ",". */
  thousands?: boolean;
  /** Apply color for negative (red) / positive (green) values. */
  signColor?: boolean;
  /** Print "+" before a value that rounds above zero ("+5.9"); zero and negative values print as without it. */
  showPlus?: boolean;
  /** Prefix (e.g. "$" for currency). */
  prefix?: string;
  /** Suffix (e.g. "%" for percent; overridden by type="percent"). */
  suffix?: string;
}

/** A named cell style (`cell_style_column` values, `key[].style`): engine-fixed, never a colour. */
export type CellStyle = "italic" | "underline" | "fill-1" | "fill-2" | "fill-3";

/** One `key` entry: what a footnote mark or a cell style means. */
export type KeyEntry = { mark: string; text: string } | { style: CellStyle; text: string };

/** Horizontal alignment for a data column (column_align). */
export type ColumnAlign = "left" | "center" | "right";

/** A table spec: layout, data source, and formatting.
 *  Tidy/long data: one row per (stub-path × header-path × value) cell.
 *  Stub entries nest to form the row hierarchy (all but last → groups; last → row label).
 *  Header entries nest to form the column hierarchy (all but last → banners; last → leaf metric).
 *  Value column holds numeric or null. */
export interface TableSpec {
  /** Table title. */
  title: string;
  /** Subtitle (optional). */
  subtitle?: string;
  /** Path to tidy CSV data file. */
  data: string;
  /** Stub columns (row nesting): each entry is a column name or {label: "display name"}.
   *  The last entry holds the row label. */
  stub: Array<string | { label: string }>;
  /** Row tree: column holding each row's depth (a whole number, 0 or more). The stub draws as a
   *  tree in data order; group columns identify rows and scope format.groups but draw no group
   *  headings. Omit for the grouped stub. */
  stub_depth?: string;
  /** Row tree: column holding each row's role, "heading", "memo" or blank. Only with stub_depth. */
  stub_role?: string;
  /** Top-left corner label above the row labels. A string applies to all panes; a { paneValue:
   *  label } map sets it per pane (multi-pane). Omit for a blank corner. */
  stub_header?: string | Record<string, string>;
  /** Header columns (column nesting): each entry is a column name.
   *  The last entry holds the leaf metric key. */
  header: string[];
  /** Value column name (holds numbers or null). */
  value: string;
  /** Multi-pane: column whose values split the data into separate stacked sub-tables. Each pane is
   *  rendered from its own row subset, so panes can have different rows AND column headers. The
   *  other roles (stub/header/value) and all formatting apply to every pane. Omit for one table. */
  pane?: string;
  /** Pane render order + inclusion filter (values not listed are dropped). Default: first-seen. */
  pane_order?: string[];
  /** Pane value → subheading shown above that pane. Defaults to the pane value itself. */
  pane_titles?: Record<string, string>;
  /** Pane value → a line drawn under that pane's title (e.g. its units), live and in the PNG.
   *  Rich text. A value no drawn pane has, and a table without `pane`, draw nothing. */
  pane_subtitles?: Record<string, string>;
  /** Render order for rows (optional); omitted entries appear in first-seen order. Scoped WITHIN
   *  each row group — it orders leaves inside a group, not across groups. */
  row_order?: string[];
  /** Render order for row GROUPS (the non-last stub tiers), mirroring row_order/column_order.
   *  A flat string[] orders the FIRST group tier only; a string[][] orders each group level
   *  independently (index 0 = first tier, index 1 = second tier, ...). Unlisted group values at a
   *  level follow first-seen order. Omit for first-seen order at every level. Groups are always
   *  gathered by stub path regardless of input row order (each group's rows render contiguously
   *  under one header, wherever they appear in the source data). */
  group_order?: string[] | string[][];
  /** Render order for columns (optional); last-tier values not listed appear in first-seen order.
   *  On a multi-tier header it orders the LEAF tier WITHIN each super-group — it never reorders
   *  across super-groups (which stay contiguous). Use column_group_order for the super tiers. */
  column_order?: string[];
  /** Render order for header super-groups (the non-last header tiers), the column analogue of
   *  group_order. A flat string[] orders the FIRST super tier only; a string[][] orders each super
   *  tier independently (index 0 = first tier, ...). Unlisted values at a level follow first-seen
   *  order. Omit for first-seen order at every level. Super-groups are always gathered by header
   *  path regardless of input row order, so each super `<th>` spans its leaves contiguously. */
  column_group_order?: string[] | string[][];
  /** Leaf column key → display label (overrides the raw header value). */
  column_labels?: Record<string, string>;
  /** Row label (last stub value) → display label (overrides the raw CSV value). Lets math/markup
   *  live in the spec while the CSV keeps short plain keys. Keying (row_order, emphasis_rows,
   *  format.rows) still uses the raw CSV value. */
  row_labels?: Record<string, string>;
  /** Group value (any non-last stub value) → display label (overrides the raw CSV value). Keying
   *  (group_notes, format.groups) still uses the raw CSV value. */
  group_labels?: Record<string, string>;
  /** Leaf column key → secondary label (e.g. units). Rendered below the column label. */
  sublabels?: Record<string, string>;
  /** Header value → display label (applied to banner tiers above the leaves). */
  header_labels?: Record<string, string>;
  /** Formatting rules: default (applies to all), by column (leaf key), by group (group value), by row (row label). */
  format?: {
    default?: FormatRule;
    columns?: Record<string, FormatRule>;
    groups?: Record<string, FormatRule>;
    rows?: Record<string, FormatRule>;
    /** Pane value → rule merged over `default` for that pane's cells (multi-pane tables). */
    panes?: Record<string, FormatRule>;
  };
  /** Group label → explanatory note (displayed under the group heading). */
  group_notes?: Record<string, string>;
  /** Row labels to render bold/highlighted. */
  emphasis_rows?: string[];
  /** Row label (raw CSV value, as emphasis_rows) → a whole-row style, label and values, no tint.
   *  For an exceptional row; hierarchy is shown by `stub_depth`. */
  row_styles?: Record<string, "bold" | "italic" | "bold-italic">;
  /** Non-numeric cell texts (exact, after trimming) that align as figures instead of as text, in a
   *  column that holds numbers. Absent or `true`: the standard set (STANDARD_FIGURE_MARKS); `false`:
   *  none; an array: the standard set plus the array. */
  figure_marks?: boolean | string[];
  /** CSV column name holding per-cell emphasis flag (boolean-like: "yes"/"1"/"true"). */
  emphasis_column?: string;
  /** Footnote key → text (e.g. { "a": "revised", "b": "estimate" }); one list per table, below
   *  the last pane of a multi-pane table. */
  footnotes?: Record<string, string>;
  /** CSV column name holding footnote keys per cell (comma-separated or space-separated). */
  footnote_column?: string;
  /** Apply color to negative (red) / positive (green) values (applies to all cells; overridable per FormatRule). */
  sign_color?: boolean;
  /** Allow interactive column sort (ascending/descending/none, per-group). */
  sort?: boolean;
  /** Sticky positioning: pin the first column (row labels) during horizontal scroll. */
  sticky?: { firstColumn?: boolean };
  /** Draw horizontal rules between header tiers. Default false (the single header→body rule always stays). */
  header_tier_rules?: boolean;
  /** Draw the flanking horizontal rules on multi-column banners. Default true; false → plain centered text. */
  spanner_rules?: boolean;
  /** Collapsible row groups: a caret on each group header toggles that group's rows (nested
   *  groups collapse their whole subtree). `default` sets the baseline open/closed state for every
   *  group; `expanded`/`collapsed` list group VALUES (raw CSV values, matching group_labels keying)
   *  that override the default — `collapsed` wins over `expanded` when a value appears in both.
   *  Omit entirely for the current plain (non-interactive) group headers. */
  collapsible?: {
    /** Baseline state for every group not named in expanded/collapsed. Default "expanded". */
    default?: "collapsed" | "expanded";
    /** Group values open despite a "collapsed" default. */
    expanded?: string[];
    /** Group values closed despite an "expanded" default. Wins over `expanded`. */
    collapsed?: string[];
    /** Where the expand/collapse-all control renders. "stub-header" (default) = the table's
     *  top-left corner cell, above the stub and beside the carets it controls; "footer" = the
     *  download action row (the pre-1.3.1 placement). PNG export omits the control either way. */
    control?: "stub-header" | "footer";
  };
  /** Px width for the stub column (overrides the computed width). A table narrower than its space
   *  is stretched to fill it; see CONFIG-SPEC for how this column follows. */
  stub_width?: number;
  /** Minimum px width for the stub column. Without stub_wrap it is a floor on the auto-sized width;
   * with stub_wrap it is the width the stub shrinks toward (labels wrap to it) — i.e. the knob for
   * how aggressively labels wrap. */
  stub_min_width?: number;
  /** Allow row-label (stub) cells to wrap onto multiple lines so the stub column can be narrower
   * than the longest label (down toward stub_min_width). Default false — labels stay on one line
   * and the stub is sized to the longest label. */
  stub_wrap?: boolean;
  /** When true, stub labels do not wrap; the stub is sized to the longest label. Default false. */
  stub_nowrap?: boolean;
  /** Px width for data columns: one number applies to all leaves, or a { leafKey: px } map. A table
   *  narrower than its space is stretched to fill it; see CONFIG-SPEC for how these columns follow. */
  column_width?: number | Record<string, number>;
  /** When true, a multi-pane table on screen keeps its column_width widths (and scrolls when wider
   *  than the card) instead of splitting the width equally. Default false. */
  pane_column_width?: boolean;
  /** Wrap body data cells onto multiple lines within the column width: `true` wraps every data
   * column, or a { leafKey: true } map wraps only the named ones. Default false. Pair with
   * `column_width` to cap the width; without a cap the column sizes to its natural width and nothing
   * wraps. Affects body cells only — column headers keep header_max_lines / the `\\` break token. */
  column_wrap?: boolean | Record<string, boolean>;
  /** Horizontal alignment of a data column's body cells AND its leaf header, regardless of cell
   * type: one value for every data column, or a { leafKey: value } map (keyed like column_width).
   * Omit for the type-driven default (numbers centered, text left). The stub is unaffected. */
  column_align?: ColumnAlign | Record<string, ColumnAlign>;
  /** Wrap bottom-tier (leaf) header labels to at most N lines. */
  header_max_lines?: number;
  /** Data source line (e.g. "U.S. Bureau of Labor Statistics"). */
  source?: string;
  /** Explanatory notes. String or array of strings (each rendered as a paragraph). */
  notes?: string | string[];

  // v1.23 (IRS Data Book) fields. Accepted by the schema; behaviour and rules live in the table
  // modules (table/cell-styles.ts and the renderers).
  /** CSV column holding each cell's styles (`CellStyle` values, space-separated). */
  cell_style_column?: string;
  /** CSV column holding each cell's hover text. */
  cell_hover_column?: string;
  /** CSV column holding each cell's decimals, overriding the format rules. */
  cell_decimals_column?: string;
  /** What each footnote mark or cell style means. */
  key?: KeyEntry[];
  /** Leaf column key → footnote markers on that column's header. */
  header_footnotes?: Record<string, string>;
  /** Row label → footnote markers on that row's label. */
  row_footnotes?: Record<string, string>;
  /** Footnote markers on the top-left corner cell. */
  corner_footnote?: string;
  chrome?: {
    /** The live table's logo. */
    logo?: boolean;
  };
  /** The print port's own options. Checked, and otherwise ignored on the web (spec/print-block.ts). */
  print?: TablePrint;
}

/** A printed width: a fraction of the text width (above 0, at most 1), or points ("120pt"). */
export type PrintWidth = number | string;

/** What the LaTeX print port reads from a table's `print` block. */
export interface TablePrint {
  width?: "natural" | "full";
  stub_width?: PrintWidth;
  /** Leaf column key → its width. */
  column_widths?: Record<string, PrintWidth>;
}
