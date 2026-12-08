// Fixture mounts shared by test/screen-chrome.test.ts: a single chart, a small-multiples figure, a
// table and a multi-pane table, each with a logo, a note, a source and the download buttons. The
// pre-1.22 card markup of each (no screenChrome option) is pinned under
// test/fixtures/card-chrome/<name>.html, so the option's absence can be checked byte for byte.
import { mountChart, type MountOptions } from "../../src/engine/render-live";
import { mountTable, type MountTableOptions } from "../../src/table/mount";
import type { ChartSpec } from "../../src/spec/types";
import type { TableSpec } from "../../src/spec/table-types";
import type { TidyRow } from "../../src/data/index";

export const LINE_SPEC: ChartSpec = {
  chartType: "line",
  title: "Test Chart Title",
  subtitle: "Percent",
  source: "Test Source",
  note: "Test note.",
  xAxisType: "temporal",
  data: { file: "fake.csv" },
};

export const LINE_ROWS: TidyRow[] = [
  { time: "2020-01-01", series: "A", value: "10" },
  { time: "2020-07-01", series: "A", value: "20" },
  { time: "2021-01-01", series: "A", value: "15" },
  { time: "2020-01-01", series: "B", value: "12" },
  { time: "2020-07-01", series: "B", value: "8" },
  { time: "2021-01-01", series: "B", value: "11" },
];

export const SM_SPEC = {
  chartType: "scatter",
  title: "Scatter figure",
  source: "Test Source",
  note: "Test note.",
  xAxisType: "numeric",
  columns: { x: "x", value: "y", facet: "f" },
  small_multiples: { columns: 2 },
  data: "inline",
} as unknown as ChartSpec;

export const SM_ROWS: TidyRow[] = [
  { x: "1", y: "10", f: "P" },
  { x: "2", y: "20", f: "P" },
  { x: "1", y: "5", f: "Q" },
  { x: "2", y: "15", f: "Q" },
];

export const TABLE_SPEC: TableSpec = {
  title: "Test Table",
  subtitle: "Billions of dollars",
  data: "inline",
  stub: [{ label: "row" }],
  header: ["metric"],
  value: "value",
  source: "CBO",
  notes: "Preliminary figures.",
  format: { default: { type: "number", decimals: 1 } },
};

export const TABLE_ROWS: TidyRow[] = [
  { row: "Revenue", metric: "2024", value: "4500" },
  { row: "Revenue", metric: "2025", value: "4700" },
  { row: "Outlays", metric: "2024", value: "6100" },
  { row: "Outlays", metric: "2025", value: "6400" },
];

export const PANE_SPEC: TableSpec = {
  title: "Two Panes",
  data: "inline",
  pane: "section",
  pane_titles: { dist: "Distribution" },
  stub: [{ label: "row" }],
  header: ["metric"],
  value: "value",
  source: "CBO",
  notes: "Pane note.",
  format: { default: { type: "number", decimals: 1 } },
};

export const PANE_ROWS: TidyRow[] = [
  { section: "budget", row: "Lower rates", metric: "2026", value: "1.2" },
  { section: "budget", row: "Lower rates", metric: "2027", value: "1.4" },
  { section: "dist", row: "Lower rates", metric: "Bottom", value: "2.1" },
  { section: "dist", row: "Lower rates", metric: "Top", value: "9.0" },
];

type ChartExtra = Omit<MountOptions, "spec" | "rows">;
type TableExtra = Omit<MountTableOptions, "spec" | "rows">;

/** Each fixture mounts into a fresh container and returns it. `extra` carries the options under
 *  test; the baseline mounts pass none. */
export const CARD_FIXTURES: Array<{
  name: string;
  kind: "chart" | "table";
  mount: (extra?: ChartExtra & TableExtra) => HTMLElement;
}> = [
  {
    name: "line",
    kind: "chart",
    mount: (extra = {}) => {
      const c = document.createElement("div");
      mountChart(c, { spec: LINE_SPEC, rows: LINE_ROWS, width: 640, eyebrow: "Figure 1", ...extra });
      return c;
    },
  },
  {
    name: "small-multiples",
    kind: "chart",
    mount: (extra = {}) => {
      const c = document.createElement("div");
      mountChart(c, { spec: SM_SPEC, rows: SM_ROWS, width: 640, ...extra });
      return c;
    },
  },
  {
    name: "table",
    kind: "table",
    mount: (extra = {}) => {
      const c = document.createElement("div");
      mountTable(c, { spec: TABLE_SPEC, rows: TABLE_ROWS, eyebrow: "Table 1", ...extra });
      return c;
    },
  },
  {
    name: "multi-pane-table",
    kind: "table",
    mount: (extra = {}) => {
      const c = document.createElement("div");
      mountTable(c, { spec: PANE_SPEC, rows: PANE_ROWS, ...extra });
      return c;
    },
  },
];
