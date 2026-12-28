// Fields a chart type accepts and draws nothing for. `tbl-chart validate` warns about each one a spec
// sets (never an error: the chart publishes as it would without the field), and the LaTeX print port
// prints the same sentence, generated from this table. So the table is a contract: a pair, a
// condition's words or a trigger changed here changes in the print port too.
//
// A warning must never be false for the spec it is printed for. A pair is listed only when no chart of
// that type reads the field; one that some charts of the type draw carries a condition, decided from
// the spec or its data. test/noop-fields.test.ts renders each with and without the field.
import type { ChartSpec, ChartType } from "./types";
import type { TidyRow } from "../data/index";
import { resolveColumns } from "./columns";
import { valueAxisIsX } from "./dumbbell-orientation";
import { horizontalPanes, withDefaultPanes } from "./facet-groups";
import { paneRows, paneSeries } from "./texture-grounds";

/** What a sentence can add after the chart type, and what it is decided from. */
export const NOOP_CONDITIONS = {
  "when horizontal": "spec",
  "without gap_annotation": "spec",
  "without projected_field": "spec",
  "without columns.shape": "spec",
  "without columns.section": "spec",
  "without a categorical x-axis": "spec",
  "with two or more series": "data",
} as const;
export type NoopCondition = keyof typeof NOOP_CONDITIONS;

export interface NoopField {
  /** The field's path: a top-level field, or `<block>.<key>`. */
  field: string;
  chartType: ChartType;
  /** Absent: no chart of the type draws the field. */
  condition?: NoopCondition;
}

// Timelines, treemaps and state maps are absent: they refuse the fields they do not draw (validate.ts
// SPEC_GATES).
const TYPES = ["line", "area", "bar", "stacked", "scatter", "dotplot", "waterfall", "histogram", "dumbbell"] as const;
type Type = (typeof TYPES)[number];

const on = (fields: string[], types: readonly Type[], condition?: NoopCondition): NoopField[] =>
  fields.flatMap((field) => types.map((chartType) => ({ field, chartType, ...(condition ? { condition } : {}) })));
const off = (fields: string[], drawnOn: Type[]): NoopField[] => on(fields, TYPES.filter((t) => !drawnOn.includes(t)));

const SHAPE_FIELDS = ["shape_order", "shape_labels", "shape_legend_title", "color_legend_title"];
const SECTION_FIELDS = ["section_order", "section_labels"];
const ORDER_FIELDS = ["x_order", "category_order"];
const BAND_FIELDS = ["annotations.bands", "xAxisPolicy.bands"];

/** Every pair, in the order a spec's warnings print. */
export const NOOP_FIELDS: readonly NoopField[] = [
  ...off(["waterfall"], ["waterfall"]),
  ...off(["histogram"], ["histogram"]),
  ...off(["barStack"], ["stacked"]),
  ...on(["barStack.netLabelColor"], ["stacked"]),
  ...off(["valueLabels"], ["stacked", "waterfall"]),
  ...on(["valueLabels.signed"], ["stacked", "waterfall"]),
  ...off(["connector", "dot_radius", "gap_annotation", "series_marker"], ["dumbbell"]),
  ...off(["value_format"], ["dumbbell"]),
  ...on(["value_format"], ["dumbbell"], "without gap_annotation"),
  ...off(["value_axis_title"], []),
  ...off(["category_colors"], ["bar", "waterfall"]),
  ...on(["category_colors"], ["bar"], "with two or more series"),
  ...off(["bar_color"], ["bar", "histogram"]),
  ...on(["bar_color"], ["bar", "histogram"], "with two or more series"),
  ...off(["columns.kind"], ["waterfall"]),
  ...off(["columns.x0", "columns.x1"], ["histogram"]),
  ...off(["columns.shape", ...SHAPE_FIELDS], ["scatter", "dotplot"]),
  ...on(SHAPE_FIELDS, ["scatter", "dotplot"], "without columns.shape"),
  ...on(["orientation"], ["line", "area", "scatter", "dotplot", "histogram"]),
  ...off(["projected_field", "projected_style"], ["line", "area"]),
  ...on(["projected_style"], ["line", "area"], "without projected_field"),
  ...off(["confidence_bands"], ["line", "scatter", "dotplot"]),
  ...on(["points"], ["bar", "stacked", "waterfall", "histogram", "dumbbell"]),
  ...off(["series_styles"], ["line"]),
  ...off(SECTION_FIELDS, ["bar", "stacked", "dumbbell"]),
  ...on(SECTION_FIELDS, ["bar", "stacked", "dumbbell"], "without columns.section"),
  ...on(ORDER_FIELDS, ["scatter", "histogram"]),
  ...on(ORDER_FIELDS, ["line", "area"], "without a categorical x-axis"),
  ...on(["annotations.points"], ["bar"], "with two or more series"),
  ...on(BAND_FIELDS, ["bar", "stacked", "dumbbell"], "when horizontal"),
  ...on(BAND_FIELDS, ["bar"], "with two or more series"),
];

export const noopSentence = ({ field, chartType, condition }: NoopField): string =>
  `${field} draws nothing on chartType "${chartType}"${condition ? ` ${condition}` : ""}`;

/** The values that ask for something, for a field where not every value does. Any other field asks
 *  unless it is null, `false`, `{}` or `[]`. */
const ASKS: Record<string, (value: unknown) => boolean> = {
  orientation: (v) => v === "horizontal",
  series_styles: (v) => Object.values(v as Record<string, { dashed?: boolean }>).some((s) => s?.dashed === true),
};

function asks(field: string, value: unknown): boolean {
  if (value == null || value === false) return false;
  if (typeof value === "object" && !Object.keys(value).length) return false;
  return Object.hasOwn(ASKS, field) ? ASKS[field]!(value) : true;
}

function valueAt(spec: ChartSpec, field: string): unknown {
  return field.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | null | undefined)?.[key], spec);
}

/** Whether every pane draws two or more series, whatever the reader picks. A series picker, a menu or a
 *  title selector that filters rows can leave a pane with one, so a chart with any is not judged. */
function everyPaneGrouped(spec: ChartSpec, rows: TidyRow[]): boolean {
  if (spec.controls?.length || Object.values(spec.title_selectors ?? {}).some((s) => s.column != null)) return false;
  const figure = withDefaultPanes(spec);
  const cols = resolveColumns(figure, rows);
  const panes = paneRows(figure, rows, cols);
  return panes.length > 0 && panes.every((pane) => paneSeries(figure, pane, cols).length > 1);
}

function holds(condition: NoopCondition, spec: ChartSpec, rows: TidyRow[]): boolean {
  switch (condition) {
    case "when horizontal": return valueAxisIsX(spec);
    case "without gap_annotation": return !spec.gap_annotation;
    case "without projected_field": return !spec.projected_field;
    case "without columns.shape": return !spec.columns?.shape;
    case "without columns.section": return !spec.columns?.section;
    case "without a categorical x-axis": return spec.xAxisType !== "categorical";
    case "with two or more series": return everyPaneGrouped(spec, rows);
  }
}

/** The charts of a listed pair that draw the field after all, and are not worth a condition's words.
 *  - A band keyed in the legend draws its row there.
 *  - A horizontal stack split into a pane per series redraws on a narrow screen as one bar chart
 *    (engine/horizontal-panes.ts fallbackSpec), which takes a bar's colours when one pane is left. */
function drawsElsewhere(field: string, value: unknown, spec: ChartSpec, rows: TidyRow[]): boolean {
  if (BAND_FIELDS.includes(field)) return (value as Array<{ legend?: boolean }>).some((b) => b.legend === true);
  if (field === "bar_color" || field === "category_colors") {
    return spec.chartType === "stacked" && horizontalPanes(spec) && resolveColumns(spec, rows).series === spec.columns?.facet;
  }
  return false;
}

/** One warning per field `spec` sets that its chart draws nothing for, in the table's order. Assumes
 *  the spec and its rows passed validation. */
export function noopFieldWarnings(spec: ChartSpec, rows: TidyRow[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of NOOP_FIELDS) {
    const { field, chartType, condition } = entry;
    if (chartType !== spec.chartType || seen.has(field)) continue;
    const value = valueAt(spec, field);
    if (!asks(field, value) || (condition && !holds(condition, spec, rows)) || drawsElsewhere(field, value, spec, rows)) continue;
    seen.add(field);
    out.push(noopSentence(entry));
  }
  // A pane's own formats draw nothing where the figure's would not, and a stack's panes print no value labels.
  for (const [pane, formats] of Object.entries(spec.small_multiples?.pane_formats ?? {})) {
    for (const field of ["valueLabels", "value_format"] as const) {
      if (!asks(field, formats[field])) continue;
      const entry = NOOP_FIELDS.find((e) => e.field === field && e.chartType === spec.chartType && (!e.condition || holds(e.condition, spec, rows)));
      const unlabelled = field === "valueLabels" && spec.chartType === "stacked";
      if (entry || unlabelled) out.push(noopSentence({ chartType: spec.chartType, ...entry, field: `small_multiples.pane_formats[${JSON.stringify(pane)}].${field}` }));
    }
  }
  return out;
}

/** The warning for `data.map` beside `format: csv`: the loader renames fields for JSON only. */
export function dataMapWarnings(spec: ChartSpec): string[] {
  const data = spec.data;
  return typeof data === "object" && "url" in data && data.format === "csv" && data.map !== undefined
    ? ['data.map is ignored when data.format is "csv"']
    : [];
}
