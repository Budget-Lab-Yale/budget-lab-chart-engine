// ajv JSON Schema (Draft 2020-12) for a single ChartSpec. Ported and reduced from the
// tracker's build-manifest.py CHART_SCHEMA: one chart = one spec, so the figure / tracker
// / nav wrappers and the variant / selector / chartLetter UI machinery are dropped. What
// remains is the chart-block schema, kept strict — `additionalProperties: false` at every
// level so a typo like `xAxisTpye` or `serires_order` fails loudly instead of being
// silently ignored.
//
// This must stay in lockstep with spec/types.ts (the TS contract). Both describe the same
// shape; the type is for authoring, the schema for runtime validation. test/types-schema-sync.test.ts
// gates the two agreeing, and test/schema-doc-coverage.test.ts gates every field being in CONFIG-SPEC.md.
import { Y_BOUND_LIMIT } from "./defaults";

// Shared annotation fragments — reused by the legacy axis policies AND the unified `annotations`
// block, so both accept the same shapes.
// `{value}` token formatting, shared by the three annotation shapes whose `label` may
// reference their own coordinate value (see spec/annotations.ts substituteValueToken).
const VALUE_FORMAT = {
  type: "object",
  additionalProperties: false,
  properties: {
    // Integer 0–10, matching tooltip_decimals / valueLabels.decimals — an out-of-range value
    // would otherwise throw inside Number.toFixed at render time instead of failing validation.
    decimals: { type: "integer", minimum: 0, maximum: 10 },
    prefix: { type: "string" },
    suffix: { type: "string" },
  },
} as const;

const X_MARKER_ARRAY = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["x"],
    properties: {
      // A number reads as String(x) (spec/annotations.ts resolveAnnotations).
      x: { anyOf: [{ type: "string" }, { type: "number" }] },
      label: { type: "string" },
      value_format: VALUE_FORMAT,
      style: { type: "string", enum: ["dashed", "solid"] },
      color: { type: "string" },
      strokeWidth: { type: "number" },
      labelSide: { type: "string", enum: ["left", "middle", "right"] },
      labelPosition: { type: "string", enum: ["top", "middle", "bottom"] },
      labelDx: { type: "number" },
      labelDy: { type: "number" },
      legend: { type: "boolean" },
      facet: { type: "string" },
      toggle: { type: "string", minLength: 1 },
      legend_group: { type: "string", minLength: 1 },
    },
  },
} as const;

const X_BAND_ARRAY = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["start", "end"],
    properties: {
      start: { type: "string" },
      end: { type: "string" },
      label: { type: "string" },
      color: { type: "string" },
      legend: { type: "boolean" },
      rug: { type: "boolean" },
      toggle: { type: "string", minLength: 1 },
    },
  },
} as const;

const Y_MARKER_ARRAY = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["y"],
    properties: {
      y: { type: "number" },
      label: { type: "string" },
      value_format: VALUE_FORMAT,
      style: { type: "string", enum: ["dashed", "solid"] },
      color: { type: "string" },
      strokeWidth: { type: "number" },
      labelSide: { type: "string", enum: ["top", "middle", "bottom"] },
      labelPosition: { type: "string", enum: ["left", "middle", "right"] },
      labelDx: { type: "number" },
      labelDy: { type: "number" },
      legend: { type: "boolean" },
      facet: { type: "string" },
    },
  },
} as const;

const POINT_CALLOUT_ARRAY = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    // `x` is NOT required here: a callout may be keyed by `point` instead. The exactly-one-of rule
    // is a cross-field check in validate.ts (pointCalloutSpecErrors), where the message can name
    // the index and the values.
    required: ["label"],
    properties: {
      x: { type: "string" },
      point: { type: "string", minLength: 1 },
      y: { type: "number" },
      series: { type: "string" },
      label: { type: "string" },
      value_format: VALUE_FORMAT,
      color: { type: "string" },
      dx: { type: "number" },
      dy: { type: "number" },
      position: { type: "string", enum: ["above", "below", "left", "right"] },
      connector: { type: "boolean" },
      maxWidth: { type: "number", exclusiveMinimum: 0 },
      facet: { type: "string" },
      toggle: { type: "string", minLength: 1 },
    },
  },
} as const;

const ANNOTATIONS = {
  type: "object",
  additionalProperties: false,
  properties: {
    xAxis: X_MARKER_ARRAY,
    yAxis: Y_MARKER_ARRAY,
    bands: X_BAND_ARRAY,
    points: POINT_CALLOUT_ARRAY,
  },
} as const;

/** The largest |yAxisPolicy.min| / |max| accepted — see spec/defaults.ts. Re-exported here, where
 *  it has always been exported from. It bounds `xAxisPolicy.min` / `max` too. */
export { Y_BOUND_LIMIT };

const X_AXIS_POLICY = {
  type: "object",
  additionalProperties: false,
  properties: {
    // Numeric x only, never reversed (validate.ts xAxisBoundsErrors); limits as yAxisPolicy's. A
    // string is a timeline's date (spec/timeline.ts timelinePolicyErrors); on every other chart type
    // validateSpec rejects it as the wrong type (validate.ts textBoundErrors).
    min: { type: ["number", "string"], minimum: -Y_BOUND_LIMIT, maximum: Y_BOUND_LIMIT },
    max: { type: ["number", "string"], minimum: -Y_BOUND_LIMIT, maximum: Y_BOUND_LIMIT },
    tickCount: { type: "integer", minimum: 1 },
    anchorAtZero: { type: "boolean" },
    markers: X_MARKER_ARRAY,
    bands: X_BAND_ARRAY,
  },
} as const;

const Y_AXIS_POLICY = {
  type: "object",
  additionalProperties: false,
  properties: {
    min: { type: "number", minimum: -Y_BOUND_LIMIT, maximum: Y_BOUND_LIMIT },
    max: { type: "number", minimum: -Y_BOUND_LIMIT, maximum: Y_BOUND_LIMIT },
    includeZero: { type: "boolean" },
    tickCount: { type: "integer", minimum: 1 },
    autoWiden: {
      type: "object",
      additionalProperties: false,
      required: ["step"],
      properties: { step: { type: "number", exclusiveMinimum: 0 } },
    },
    markers: Y_MARKER_ARRAY,
  },
} as const;

const CONFIDENCE_BAND = {
  type: "object",
  additionalProperties: false,
  required: ["series", "lower", "upper"],
  properties: {
    series: { type: "string" },
    lower: { type: "string" },
    upper: { type: "string" },
  },
} as const;

// One `overlays` entry. Structurally permissive on the kind keys — "exactly one of" and the
// applicability rules are semantic, and ajv would report them as an unreadable anyOf failure. They
// live in validate.ts's overlaySpecErrors instead, which can name the field.
const OVERLAY = {
  type: "object",
  additionalProperties: false,
  properties: {
    method: { type: "string", enum: ["lm", "poly"] },
    degree: { type: "integer", minimum: 2, maximum: 5 },
    fun: { type: "string", minLength: 1 },
    params: { type: "object", additionalProperties: { type: "number" } },
    n: { type: "integer", minimum: 2, maximum: 2000 },
    slope: { type: "number" },
    intercept: { type: "number" },
    column: { type: "string", minLength: 1 },
    by: { type: "string", enum: ["series", "none"] },
    // Capped at 0.999: within an ulp of 1 the t-quantile is finite but meaningless (~1e16).
    ci: { type: "number", exclusiveMinimum: 0, maximum: 0.999 },
    domain: {
      anyOf: [
        { type: "string", enum: ["axis"] },
        { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
      ],
    },
    label: { type: "string" },
    legend: { type: "boolean" },
    color: { type: "string" },
    style: { type: "string", enum: ["dashed", "solid"] },
    strokeWidth: { type: "number", exclusiveMinimum: 0 },
    labelSide: { type: "string", enum: ["top", "middle", "bottom"] },
    labelPosition: { type: "string", enum: ["left", "middle", "right"] },
    labelDx: { type: "number" },
    labelDy: { type: "number" },
    facet: { type: "string" },
    tooltip: { type: "boolean" },
  },
} as const;

// One shaded line-to-baseline region (line charts only). Every field is optional: a bare `{}` means
// "fill under every series, both sides, full x range, in each series' own color".
const SHADE_REGION = {
  type: "object",
  additionalProperties: false,
  properties: {
    series: { type: "string" },
    baseline: { type: "number" },
    side: { type: "string", enum: ["both", "positive", "negative"] },
    from: { type: "string" },
    to: { type: "string" },
    color: { type: "string" },
    fillOpacity: { type: "number", minimum: 0, maximum: 1 },
    label: { type: "string" },
    legend: { type: "boolean" },
    rug: { type: "boolean" },
  },
} as const;

// The x-axis rug: a thin strip of solid interval blocks under the x-axis. `tracks` is optional —
// tracks are usually DERIVED from `rug: true` on bands/shading (see spec/rug.ts), so a chart may
// carry `rug: {}` (or only `height`) and still draw a strip.
const RUG = {
  type: "object",
  additionalProperties: false,
  properties: {
    height: { type: "number", exclusiveMinimum: 0 },
    rows: { type: "string", enum: ["single", "per-track"] },
    tracks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "intervals"],
        properties: {
          label: { type: "string", minLength: 1 },
          color: { type: "string" },
          legend: { type: "boolean" },
          intervals: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["from", "to"],
              properties: {
                from: { type: "string" },
                to: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const;

// data: a bare string (filename) is sugar for { file }; otherwise an object — either a
// local { file } or a remote { url, format, map? }.
const DATA_SOURCE = {
  anyOf: [
    { type: "string", minLength: 1 },
    {
      type: "object",
      additionalProperties: false,
      required: ["file"],
      properties: { file: { type: "string", minLength: 1 } },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["url", "format"],
      properties: {
        url: { type: "string", minLength: 1 },
        format: { type: "string", enum: ["csv", "json"] },
        map: {
          type: "object",
          additionalProperties: false,
          required: ["timeField", "seriesField", "valueField"],
          properties: {
            timeField: { type: "string" },
            seriesField: { type: "string" },
            valueField: { type: "string" },
          },
        },
      },
    },
  ],
} as const;

// Inline title selector: a `{key}` token in `title` bound to a dropdown of options. Cross-field
// rules that ajv can't express (key must appear as `{key}` in title; default must be an option
// id; option ids must be unique) live in validate.ts's titleSelectorsError.
const TITLE_SELECTOR = {
  type: "object",
  additionalProperties: false,
  required: ["options"],
  properties: {
    options: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string", minLength: 1 },
          label: { type: "string" },
          // Explicit trigger-label tint for this option; falls back to
          // series_colors[label ?? id] when absent (see spec/title.ts).
          color: { type: "string" },
          // Keeps every row; only with `column` (validate.ts titleSelectorsError).
          all: { type: "boolean" },
        },
      },
    },
    default: { type: "string" },
    // A data column the selector filters the drawn rows by (spec/title.ts filterRowsBySelections).
    column: { type: "string", minLength: 1 },
  },
} as const;

// Declarative switches that turn engine chrome OFF from the spec (see spec/types.ts
// ChartSpec.chrome). Of the hover switches, deliberately just `tooltip` and `valuePills` —
// netMarker and legend already have an owning field (barStack.netDisplay, top-level legend) and
// duplicating that decision here is the defect class this exists to end. `logo` is the card's
// logo, accepted on every chart type (validate.ts lets it through the timeline and treemap gates).
const CHROME = {
  type: "object",
  additionalProperties: false,
  properties: {
    tooltip: { type: "boolean" },
    valuePills: { type: "boolean" },
    logo: { type: "boolean" },
  },
} as const;

// v1.23 (IRS Data Book) fragments. Shape only: every cross-field rule lives in the feature's own
// validator (spec/color-scale-spec.ts, statemap.ts, annotation-toggles.ts, controls.ts).

/** The hues with a tonal scale: `series_ramp`, `color_scale.hue` and `color_scale.hues`. */
const RAMP_HUE = {
  type: "string",
  enum: ["blue", "amber", "violet", "green", "red", "rose", "russet", "purple", "pink", "yellow", "brown", "grey", "gray"],
} as const;

const COLOR_SCALE = {
  type: "object",
  additionalProperties: false,
  properties: {
    type: { type: "string", enum: ["sequential", "diverging"] },
    hue: RAMP_HUE,
    hues: { type: "array", items: RAMP_HUE, minItems: 2, maxItems: 2 },
    midpoint: { type: "number" },
    classes: { type: "integer", minimum: 3, maximum: 7 },
    breaks: {
      anyOf: [
        { type: "string", enum: ["quantile", "equal"] },
        { type: "array", items: { type: "number" }, minItems: 1 },
      ],
    },
  },
} as const;

const MAP = {
  type: "object",
  additionalProperties: false,
  properties: {
    layout: { type: "string", enum: ["tiles", "outline"] },
    columns: {
      type: "object",
      additionalProperties: false,
      properties: {
        state: { type: "string", minLength: 1 },
        value: { type: "string", minLength: 1 },
        note: { type: "string", minLength: 1 },
      },
    },
    labels: {
      type: "array",
      maxItems: 3,
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["pick"],
            properties: {
              pick: { type: "string", enum: ["highest", "lowest"] },
              text: { type: "string" },
              dx: { type: "number" },
              dy: { type: "number" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["state", "text"],
            properties: {
              state: { type: "string", minLength: 1 },
              text: { type: "string" },
              dx: { type: "number" },
              dy: { type: "number" },
            },
          },
        ],
      },
    },
    color_scale: COLOR_SCALE,
  },
} as const;

const ANNOTATION_TOGGLE = {
  type: "object",
  additionalProperties: false,
  required: ["id", "label"],
  properties: {
    id: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    default: { type: "boolean" },
    note: { type: "string" },
  },
} as const;

// A control id may appear as a `{id}` title token, so it takes the token character set, as a
// `title_selectors` key does (spec/title.ts TOKEN_RE).
const CONTROL_ID = { type: "string", pattern: "^[A-Za-z0-9_-]+$" } as const;
const RANGE_BOUND = { anyOf: [{ type: "string" }, { type: "number" }] } as const;

const SERIES_CONTROL = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "label", "default"],
  properties: {
    kind: { const: "series" },
    id: CONTROL_ID,
    label: { type: "string", minLength: 1 },
    max: { type: "integer", minimum: 1 },
    default: { type: "array", items: { type: "string" } },
    presets: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "series"],
        properties: {
          label: { type: "string", minLength: 1 },
          series: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
} as const;

const RANGE_CONTROL = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "label"],
  properties: {
    kind: { const: "range" },
    id: CONTROL_ID,
    label: { type: "string", minLength: 1 },
    default: { type: "array", items: RANGE_BOUND, minItems: 2, maxItems: 2 },
  },
} as const;

const MENU_CONTROL = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "label", "options"],
  properties: {
    kind: { const: "menu" },
    id: CONTROL_ID,
    label: { type: "string", minLength: 1 },
    default: { type: "string" },
    options: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label"],
        properties: {
          id: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          column_value: { type: "string" },
          patch: {
            type: "object",
            additionalProperties: false,
            properties: {
              subtitle: { type: "string" },
              note: { type: "string" },
              value_prefix: { type: "string" },
              value_suffix: { type: "string" },
              value_format: VALUE_FORMAT,
              color_scale: COLOR_SCALE,
            },
          },
        },
      },
    },
    column: { type: "string", minLength: 1 },
    placement: { enum: ["row", "title"] },
  },
} as const;

const SMALL_MULTIPLES = {
  type: "object",
  additionalProperties: false,
  properties: {
    // Grid column COUNT (integer). The pane-splitting column is `columns.facet` (top level).
    columns: { type: "integer", minimum: 1 },
    mode: { type: "string", enum: ["shared", "per-pane"] },
    pane_order: { type: "array", items: { type: "string" } },
    pane_titles: { type: "object", additionalProperties: { type: "string" } },
    pane_subtitles: { type: "object", additionalProperties: { type: "string" } },
    // Each field is its figure-level namesake's schema.
    pane_formats: {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: {
          value_prefix: { type: "string" },
          value_suffix: { type: "string" },
          value_format: VALUE_FORMAT,
          thousands_separator: { type: "boolean" },
          axis_units: { type: "string", enum: ["thousand", "million", "billion", "trillion"] },
          axis_decimals: { type: "integer", minimum: 0, maximum: 10 },
          valueLabels: {
            type: "object",
            additionalProperties: false,
            properties: { decimals: { type: "integer", minimum: 0, maximum: 10 } },
          },
          tooltip_decimals: { type: "integer", minimum: 0, maximum: 10 },
          tooltip_units: { type: "string", enum: ["auto", "thousand", "million", "billion", "trillion"] },
        },
      },
    },
    coordinated_cursor: { type: "boolean" },
    x_range: { type: "string", enum: ["shared", "per-pane"] },
    pane_widths: {
      anyOf: [
        { type: "string", enum: ["equal", "equal-bar"] },
        { type: "array", items: { type: "number", exclusiveMinimum: 0 }, minItems: 1 },
      ],
    },
  },
} as const;

export const CHART_SPEC_SCHEMA = {
  $id: "https://budget-lab-yale.github.io/schemas/chart-spec.json",
  type: "object",
  additionalProperties: false,
  required: ["chartType", "title", "xAxisType", "data"],
  properties: {
    chartType: { type: "string", enum: ["line", "area", "bar", "stacked", "scatter", "dotplot", "waterfall", "histogram", "dumbbell", "timeline", "treemap", "statemap"] },

    // Data column → role mapping (any column names; absent ⇒ defaults x:"time"/value:"value"/series:"series").
    columns: {
      type: "object",
      additionalProperties: false,
      properties: {
        x: { type: "string" },
        category: { type: "string" },
        value: { type: "string" },
        series: { type: "string" },
        facet: { type: "string" },
        shape: { type: "string" },
        point_label: { type: "string" },
        section: { type: "string" },
        kind: { type: "string" },
        x0: { type: "string" },
        x1: { type: "string" },
        end: { type: "string" },
        label: { type: "string" },
        description: { type: "string" },
        date_label: { type: "string" },
      },
    },

    // Text
    // (No `eyebrow` — the figure number is an embed-time property of the article, not the spec.)
    title: { type: "string", minLength: 1 },
    // Keys are constrained to the {token} character set (spec/title.ts TOKEN_RE) so a key that
    // could never match a title token (e.g. one containing a space) fails structurally instead
    // of passing validation but silently rendering no control.
    title_selectors: {
      type: "object",
      propertyNames: { pattern: "^[A-Za-z0-9_-]+$" },
      additionalProperties: TITLE_SELECTOR,
    },
    subtitle: { type: "string" },
    value_prefix: { type: "string" },
    value_suffix: { type: "string" },
    // A numeric x-axis' own affixes (spec/validate.ts rejects them on any other x type).
    x_value_prefix: { type: "string" },
    x_value_suffix: { type: "string" },
    thousands_separator: { type: "boolean" },
    source: { type: "string" },
    note: { type: "string" },
    x_axis_title: { type: "string" },
    x_axis_ticks: { type: "string", enum: ["bottom", "top", "both"] },
    y_axis_title: { type: "string" },
    tooltip_decimals: { type: "integer", minimum: 0, maximum: 10 },
    tooltip_series_name: { type: "boolean" },
    tooltip_section: { type: "boolean" },
    // A d3 timeFormat pattern. Only the emptiness is structural; "is this axis date-based?" is a
    // cross-field question, so it lives in validate.ts.
    tooltip_x_format: { type: "string", minLength: 1 },
    // Scatter-only row-label overrides for the hover card. Only the emptiness is structural;
    // "is this chartType scatter?" is a cross-field question, so it lives in validate.ts.
    tooltip_x_label: { type: "string", minLength: 1 },
    tooltip_y_label: { type: "string", minLength: 1 },

    // Axes
    xAxisType: { type: "string", enum: ["numeric", "temporal", "quarterly", "categorical"] },
    xAxisPolicy: X_AXIS_POLICY,
    yAxisPolicy: Y_AXIS_POLICY,
    // Floor on the plot area's height where the engine picks the height (engine/pane.ts
    // applyMinPlotHeight). Timeline and treemap reject it (spec/validate.ts).
    min_plot_height: { type: "integer", minimum: 1 },
    annotations: ANNOTATIONS,

    // Series (the series COLUMN is mapped via `columns.series`)
    // A repeated entry is an author error (validate.ts formats the message naming the value).
    series_order: { type: "array", items: { type: "string" }, uniqueItems: true },
    series_colors: { type: "object", additionalProperties: { type: "string" } },
    palette: { type: "string", enum: ["extended"] },
    // Every hue with a tonal scale (the 7 categorical hues + grey) and their Style-Guide aliases
    // (theme tokens `scales` / `aliases`).
    series_ramp: RAMP_HUE,
    // Member lists, label and colour are checked further in validate.ts (seriesGroupErrors).
    series_groups: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "series"],
        properties: {
          label: { type: "string" },
          series: {
            anyOf: [
              { const: "rest" },
              { type: "array", minItems: 1, uniqueItems: true, items: { type: "string" } },
            ],
          },
          color: { type: "string" },
        },
      },
    },
    // A closed enum, so an unrecognised hatch (including a matplotlib density repeat like "//")
    // fails at load rather than silently rendering a flat fill.
    series_patterns: {
      type: "object",
      additionalProperties: { enum: ["/", "\\", "|", "-", "+", "x"] },
    },
    bar_color: { type: "string" },
    category_colors: { type: "object", additionalProperties: { type: "string" } },
    series_styles: {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: { dashed: { type: "boolean" }, bold: { type: "boolean" } },
      },
    },
    series_labels: { type: "object", additionalProperties: { type: "string" } },

    // Section axis (horizontal bar/stacked/dumbbell; the section COLUMN is mapped via columns.section).
    section_order: { type: "array", items: { type: "string" } },
    section_labels: { type: "object", additionalProperties: { type: "string" } },
    x_order: { type: "array", items: { type: "string" } },
    // Continuous x-axis tick positions: the data's own x values, or an explicit list in the axis'
    // grammar (applicability and value grammar are checked in validate.ts).
    x_ticks: {
      anyOf: [
        { const: "data" },
        { type: "array", minItems: 1, items: { anyOf: [{ type: "string" }, { type: "number" }] } },
      ],
    },
    category_order: { type: "array", items: { type: "string" } },
    x_labels: { type: "object", additionalProperties: { type: "string" } },

    // Shape channel (point charts). The shape COLUMN is mapped via columns.shape.
    shape_order: { type: "array", items: { type: "string" }, uniqueItems: true },
    shape_labels: { type: "object", additionalProperties: { type: "string" } },
    color_legend_title: { type: "string" },
    shape_legend_title: { type: "string" },

    confidence_bands: { type: "array", items: CONFIDENCE_BAND },
    overlays: { type: "array", items: OVERLAY },
    shading: { type: "array", items: SHADE_REGION },
    rug: RUG,
    points: { type: "boolean" },
    projected_field: { type: "string" },
    projected_style: {
      type: "object",
      additionalProperties: false,
      properties: {
        dashed: { type: "boolean" },
        fillOpacity: { type: "number", minimum: 0, maximum: 1 },
      },
    },

    // Bar / stacked bar
    orientation: { type: "string", enum: ["vertical", "horizontal"] },
    valueLabels: {
      type: "object",
      additionalProperties: false,
      properties: {
        show: { type: "boolean" },
        signed: { type: "boolean" },
        decimals: { type: "integer", minimum: 0, maximum: 10 },
      },
    },
    barStack: {
      type: "object",
      additionalProperties: false,
      properties: {
        netDisplay: { type: "string", enum: ["auto", "text", "dot", "none"] },
        mono: {
          type: "object",
          additionalProperties: false,
          required: ["base"],
          properties: { base: { type: "string" } },
        },
        netLabelColor: { type: "string", enum: ["white", "black"] },
        normalize: { type: "boolean" },
        stackOrder: { type: "array", items: { type: "string" } },
        // px. Capped well below any sane bar width — a larger value would consume the bar rather
        // than separate its parts.
        segmentGap: { type: "number", minimum: 0, maximum: 12 },
        hover: { type: "string", enum: ["tooltip", "pills"] },
        total: {
          type: "object",
          additionalProperties: false,
          properties: {
            position: { type: "string", enum: ["first", "last"] },
            bold: { type: "boolean" },
            divider: { type: "boolean" },
          },
        },
      },
    },
    waterfall: {
      type: "object",
      additionalProperties: false,
      properties: {
        colors: {
          type: "object",
          additionalProperties: false,
          properties: {
            increase: { type: "string" },
            decrease: { type: "string" },
            total: { type: "string" },
          },
        },
        connectors: { type: "boolean" },
        connectorColor: { type: "string" },
      },
    },
    histogram: {
      type: "object",
      additionalProperties: false,
      properties: {
        // A positive integer: the binner reads bins <= 0 as "auto" and draws a fractional count's
        // width, so either would publish a differently binned chart without a word. binWidth's
        // value rules depend on xAxisType and live in validate.ts (histogramSpecError).
        bins: { type: "integer", minimum: 1 },
        binWidth: { anyOf: [{ type: "number" }, { type: "string" }] },
        domain: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
        normalize: { type: "string", enum: ["none", "proportion", "density"] },
        weight: { type: "string" },
        bin_label: {
          type: "object",
          additionalProperties: false,
          properties: {
            unit: { type: "string" },
            unit_position: { type: "string", enum: ["prefix", "suffix"] },
            // Integer 0–10 (matches tooltip_decimals): a fractional/negative value would reach
            // toLocaleString's fraction-digit options and throw RangeError at render time.
            decimals: { type: "integer", minimum: 0, maximum: 10 },
          },
        },
      },
    },
    timeline: {
      type: "object",
      additionalProperties: false,
      properties: {
        spacing: { type: "string", enum: ["proportional", "even"] },
        lanes: { type: "boolean" },
        axis: { type: "boolean" },
        date_format: { type: "string", minLength: 1 },
        label_width: { type: "number", minimum: 60, maximum: 400 },
        max_rows: { type: "integer", minimum: 1, maximum: 6 },
        auto_vertical: { type: "boolean" },
        vertical_lanes: { type: "string", enum: ["columns", "single"] },
      },
    },
    treemap: {
      type: "object",
      additionalProperties: false,
      properties: {
        label_value: { type: "string", enum: ["share", "value", "none"] },
        shading: { type: "string", enum: ["size", "none"] },
        share_decimals: { type: "integer", minimum: 0, maximum: 3 },
        tooltip_values: { type: "string", enum: ["both", "share", "value", "none"] },
        share_label: { type: "string", minLength: 1 },
        value_label: { type: "string", minLength: 1 },
        tooltip_note: { type: "string", minLength: 1 },
        tooltip_group: { type: "boolean" },
        tooltip: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["column"],
            properties: {
              column: { type: "string", minLength: 1 },
              label: { type: "string", minLength: 1 },
              format: VALUE_FORMAT,
            },
          },
        },
      },
    },
    // Dumbbell (connected dot plot). Categorical axis via xAxisType; orientation flips it.
    series_marker: {
      type: "object",
      additionalProperties: { type: "string", enum: ["filled", "hollow", "ink"] },
    },
    connector: {
      type: "object",
      additionalProperties: false,
      properties: {
        color: { type: "string" },
        width: { type: "number", exclusiveMinimum: 0 },
        style: { type: "string", enum: ["solid", "dashed", "dotted"] },
      },
    },
    dot_radius: { type: "number", exclusiveMinimum: 0 },
    gap_annotation: {
      anyOf: [
        { type: "boolean" },
        {
          type: "object",
          additionalProperties: false,
          required: ["series_a", "series_b"],
          properties: {
            series_a: { type: "string" },
            series_b: { type: "string" },
            format: VALUE_FORMAT,
          },
        },
      ],
    },
    value_axis_title: { type: "string" },
    value_format: VALUE_FORMAT,

    highlightSeries: { type: "array", items: { type: "string" } },
    legendPosition: { type: "string", enum: ["top", "right"] },
    legend: { type: "boolean" },
    series_legend: { type: "boolean" },
    chrome: CHROME,

    // v1.23 (IRS Data Book). Shape only; see the fragments above.
    map: MAP,
    color_scale: COLOR_SCALE,
    annotation_toggles: { type: "array", items: ANNOTATION_TOGGLE },
    controls: { type: "array", items: { anyOf: [SERIES_CONTROL, RANGE_CONTROL, MENU_CONTROL] } },
    series_notes: { type: "object", additionalProperties: { type: "string" } },
    tooltip_units: { type: "string", enum: ["auto", "thousand", "million", "billion", "trillion"] },
    tooltip_significant_digits: { type: "integer", minimum: 1, maximum: 6 },
    data_units: { type: "string", enum: ["thousand", "million", "billion", "trillion"] },
    axis_units: { type: "string", enum: ["thousand", "million", "billion", "trillion"] },
    axis_decimals: { type: "integer", minimum: 0, maximum: 10 },
    tooltip_pill_names: { type: "boolean" },
    tooltip_hide_empty: { type: "boolean" },
    no_hover_series: { type: "array", items: { type: "string" } },
    end_labels: { type: "boolean" },
    category_legend: { type: "boolean" },

    // Small multiples (multi-panel)
    small_multiples: SMALL_MULTIPLES,

    // Data
    data: DATA_SOURCE,

    // Catalog facets
    tags: { type: "array", items: { type: "string" } },

    // The print port's options (spec/print-block.ts)
    print: {
      type: "object",
      additionalProperties: false,
      properties: {
        size: { type: "string", enum: ["width", "page"] },
        value_labels: { type: "string", enum: ["end", "none"] },
        selectors: {
          type: "object",
          additionalProperties: { type: "array", items: { type: "string" }, minItems: 1, uniqueItems: true },
        },
        title: { type: "string", minLength: 1 },
      },
    },
  },
} as const;
