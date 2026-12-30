// ajv JSON Schema for a single TableSpec. Kept strict — `additionalProperties: false` at
// every level so a typo is caught loudly instead of silently ignored.
//
// This must stay in lockstep with spec/table-types.ts (the TS contract). Both describe
// the same shape; the type is for authoring, the schema for runtime validation. Gated by
// test/types-schema-sync.test.ts (types) and test/schema-doc-coverage.test.ts (CONFIG-SPEC.md).

const FORMAT_RULE = {
  type: "object",
  additionalProperties: false,
  properties: {
    type: { type: "string", enum: ["number", "percent", "currency"] },
    // Integer 0–10, the chart `decimals` bound: table/format.ts hands it to Number#toFixed, which
    // throws a RangeError outside 0–100 and silently truncates a fraction.
    decimals: { type: "integer", minimum: 0, maximum: 10 },
    thousands: { type: "boolean" },
    signColor: { type: "boolean" },
    showPlus: { type: "boolean" },
    prefix: { type: "string" },
    suffix: { type: "string" },
  },
} as const;

const COLUMN_ALIGN = { type: "string", enum: ["left", "center", "right"] } as const;

/** The named cell styles (table-types.ts CellStyle). */
const CELL_STYLE = { type: "string", enum: ["italic", "underline", "fill-1", "fill-2", "fill-3"] } as const;

const STUB_ITEM = {
  anyOf: [
    { type: "string" },
    {
      type: "object",
      additionalProperties: false,
      required: ["label"],
      properties: { label: { type: "string" } },
    },
  ],
} as const;

/** A printed width: a fraction of the text width, or digits and a decimal point then `pt`, over zero. */
const PRINT_WIDTH = {
  anyOf: [
    { type: "number", exclusiveMinimum: 0, maximum: 1 },
    { type: "string", pattern: "^[ \\t\\n\\v\\f\\r]*(?=[0-9.]*[1-9])[0-9]*\\.?[0-9]+[ \\t\\n\\v\\f\\r]*pt[ \\t\\n\\v\\f\\r]*$" },
  ],
} as const;

export const TABLE_SPEC_SCHEMA = {
  $id: "https://budget-lab-yale.github.io/schemas/table-spec.json",
  type: "object",
  additionalProperties: false,
  required: ["title", "data", "stub", "header", "value"],
  properties: {
    title: { type: "string", minLength: 1 },
    subtitle: { type: "string" },
    data: { type: "string", minLength: 1 },
    stub: { type: "array", items: STUB_ITEM },
    stub_depth: { type: "string" },
    stub_role: { type: "string" },
    stub_header: { anyOf: [{ type: "string" }, { type: "object", additionalProperties: { type: "string" } }] },
    header: { type: "array", items: { type: "string" } },
    value: { type: "string" },
    pane: { type: "string" },
    pane_order: { type: "array", items: { type: "string" } },
    pane_titles: { type: "object", additionalProperties: { type: "string" } },
    pane_subtitles: { type: "object", additionalProperties: { type: "string" } },
    row_order: { type: "array", items: { type: "string" } },
    group_order: {
      anyOf: [
        { type: "array", items: { type: "string" } },
        { type: "array", items: { type: "array", items: { type: "string" } } },
      ],
    },
    column_order: { type: "array", items: { type: "string" } },
    column_group_order: {
      anyOf: [
        { type: "array", items: { type: "string" } },
        { type: "array", items: { type: "array", items: { type: "string" } } },
      ],
    },
    column_labels: { type: "object", additionalProperties: { type: "string" } },
    row_labels: { type: "object", additionalProperties: { type: "string" } },
    group_labels: { type: "object", additionalProperties: { type: "string" } },
    sublabels: { type: "object", additionalProperties: { type: "string" } },
    header_labels: { type: "object", additionalProperties: { type: "string" } },
    format: {
      type: "object",
      additionalProperties: false,
      properties: {
        default: FORMAT_RULE,
        columns: { type: "object", additionalProperties: FORMAT_RULE },
        groups: { type: "object", additionalProperties: FORMAT_RULE },
        rows: { type: "object", additionalProperties: FORMAT_RULE },
        panes: { type: "object", additionalProperties: FORMAT_RULE },
      },
    },
    group_notes: { type: "object", additionalProperties: { type: "string" } },
    emphasis_rows: { type: "array", items: { type: "string" } },
    row_styles: { type: "object", additionalProperties: { type: "string", enum: ["bold", "italic", "bold-italic"] } },
    figure_marks: { anyOf: [{ type: "boolean" }, { type: "array", items: { type: "string" } }] },
    emphasis_column: { type: "string" },
    // marker -> text. A map value (the removed per-pane form) gets its own message (table-validate.ts).
    footnotes: { type: "object", additionalProperties: { type: "string" } },
    footnote_column: { type: "string" },
    sign_color: { type: "boolean" },
    sort: { type: "boolean" },
    sticky: {
      type: "object",
      additionalProperties: false,
      properties: {
        firstColumn: { type: "boolean" },
      },
    },
    header_tier_rules: { type: "boolean" },
    spanner_rules: { type: "boolean" },
    collapsible: {
      type: "object",
      additionalProperties: false,
      properties: {
        default: { type: "string", enum: ["collapsed", "expanded"] },
        expanded: { type: "array", items: { type: "string" } },
        collapsed: { type: "array", items: { type: "string" } },
        control: { type: "string", enum: ["stub-header", "footer"] },
      },
    },
    stub_width: { type: "number" },
    stub_min_width: { type: "number" },
    stub_wrap: { type: "boolean" },
    stub_nowrap: { type: "boolean" },
    column_width: {
      anyOf: [
        { type: "number" },
        { type: "object", additionalProperties: { type: "number" } },
      ],
    },
    pane_column_width: { type: "boolean" },
    column_wrap: {
      anyOf: [
        { type: "boolean" },
        { type: "object", additionalProperties: { type: "boolean" } },
      ],
    },
    column_align: {
      anyOf: [
        COLUMN_ALIGN,
        { type: "object", additionalProperties: COLUMN_ALIGN },
      ],
    },
    header_max_lines: { type: "number" },
    source: { type: "string" },
    notes: {
      anyOf: [
        { type: "string" },
        { type: "array", items: { type: "string" } },
      ],
    },
    // v1.23 (IRS Data Book). Shape only: the value and data rules live in table/cell-styles.ts.
    cell_style_column: { type: "string", minLength: 1 },
    cell_hover_column: { type: "string", minLength: 1 },
    cell_decimals_column: { type: "string", minLength: 1 },
    key: {
      type: "array",
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["mark", "text"],
            properties: { mark: { type: "string", minLength: 1 }, text: { type: "string" } },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["style", "text"],
            properties: { style: CELL_STYLE, text: { type: "string" } },
          },
        ],
      },
    },
    header_footnotes: { type: "object", additionalProperties: { type: "string" } },
    row_footnotes: { type: "object", additionalProperties: { type: "string" } },
    corner_footnote: { type: "string" },
    chrome: {
      type: "object",
      additionalProperties: false,
      properties: { logo: { type: "boolean" } },
    },
    // The print port's options (spec/print-block.ts)
    print: {
      type: "object",
      additionalProperties: false,
      properties: {
        width: { type: "string", enum: ["natural", "full"] },
        stub_width: PRINT_WIDTH,
        column_widths: { type: "object", additionalProperties: PRINT_WIDTH },
      },
    },
  },
} as const;
