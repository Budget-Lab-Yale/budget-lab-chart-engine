// The root `print` block: the LaTeX print port's own options. The engine checks the block and
// otherwise ignores it, so one config serves both: nothing in src/engine reads it, and a published page
// does not carry it (embed/bundle-standalone.ts). The schemas hold its shape.
//
// The rules and warnings below are the print port's, in its words (latex-templates
// lua/tblchart_selectors.lua, tblchart_statemap_fields.lua, tblchart_*_fields.lua). They cover what the
// spec and its data decide; what depends on the page, or fires without a block, print reports alone. A
// message changed here changes there too.
import type { ErrorObject } from "ajv";
import type { ChartSpec, ChartType, TitleSelector } from "./types";
import type { TableSpec } from "./table-types";
import { isHorizontalDumbbell } from "./dumbbell-orientation";
import { ownValue } from "./own-key";
import { parseTitleTokens } from "./title";

const quoted = (keys: string[]): string => keys.map((k) => JSON.stringify(k)).join(", ");
const optionIds = (s: TitleSelector): string => quoted(s.options.map((o) => o.id));

/** `/print/selectors/a~1b/0` as its keys. */
const pointerKeys = (path: string): string[] =>
  path.split("/").slice(1).map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));

/** A schema error in a chart's block in print's words, where the schema's do not say how to fix it: an
 *  option id written as a number (an unquoted year). Undefined for every other error. */
export function printSchemaMessage(e: ErrorObject, spec: unknown): string | undefined {
  if (e.keyword !== "type" || !e.instancePath.startsWith("/print/selectors/")) return undefined;
  const [, , key, index] = pointerKeys(e.instancePath) as [string, string, string, string?];
  if (index === undefined) return undefined;
  const s = spec as ChartSpec;
  const id: unknown = s.print!.selectors![key]![Number(index)];
  if (typeof id !== "number") return undefined;
  const options = ownValue(s.title_selectors, key)?.options;
  const known = Array.isArray(options) ? ` (the options of ${JSON.stringify(key)}: ${quoted(options.map((o) => o?.id))})` : "";
  return `print.selectors.${key} lists ${id}, a number: option ids are text, so write it in quotes ("${id}")${known}`;
}

/** The title selectors whose options would print as panes, in key order: each that nothing pins to one
 *  option. Listing one id pins it; so does having one option, or no `column` (its options change only
 *  the title and the accent, so its default prints). */
function varyingSelectors(spec: ChartSpec): string[] {
  return Object.entries(spec.title_selectors ?? {}).flatMap(([key, selector]) => {
    const listed = ownValue(spec.print?.selectors, key);
    const pinned = listed ? listed.length === 1 : selector.options.length === 1 || selector.column == null;
    return pinned ? [] : [key];
  });
}

function selectorErrors(spec: ChartSpec): string[] {
  const { title, selectors } = spec.print!;
  const own = spec.title_selectors;
  const errors: string[] = [];
  if (title != null && !own) {
    errors.push("print.title: the chart has no title_selectors (print.title titles a figure of their options)");
  }
  if (selectors && !own) {
    errors.push("print.selectors: the chart has no title_selectors (print.selectors picks which of their options print)");
  }
  if (!own) return errors;
  for (const [key, ids] of Object.entries(selectors ?? {})) {
    const selector = ownValue(own, key);
    if (!selector) {
      errors.push(`print.selectors: unknown title selector ${JSON.stringify(key)} (the chart's title selectors: ${quoted(Object.keys(own))})`);
      continue;
    }
    for (const id of ids) {
      if (selector.options.some((o) => o.id === id)) continue;
      errors.push(`print.selectors.${key}: unknown option id ${JSON.stringify(id)} (the options of ${JSON.stringify(key)}: ${optionIds(selector)})`);
    }
  }
  return errors;
}

/** What prints, once every selector and option the block names exists. */
function printedOptionErrors(spec: ChartSpec): string[] {
  const { title, selectors } = spec.print!;
  if (spec.chartType === "statemap") {
    return Object.entries(selectors ?? {}).filter(([, ids]) => ids.length > 1).map(([key, ids]) =>
      `print.selectors.${key} lists ${ids.length} options, and a state map prints one: name it with print.selectors ` +
      `(print: { selectors: { ${key}: [<id>] } }); the options of ${JSON.stringify(key)}: ${optionIds(spec.title_selectors![key]!)}`);
  }
  const varying = varyingSelectors(spec);
  if (title == null || varying.length !== 1) return [];
  const key = varying[0]!;
  if (!parseTitleTokens(title, spec.title_selectors).some((s) => s.kind === "token" && s.key === key)) return [];
  return [
    `print.title ${JSON.stringify(title)}: the token {${key}} names the selector whose options print as panes, ` +
    `so a title for all of them cannot carry it; leave it out`,
  ];
}

const HORIZONTAL_BARS = "a horizontal bar or stacked chart (its rows decide its height) is not supported in documents yet";
const noPage = (what: string, why: string): string =>
  `print.size: page on a ${what} is not available in documents. A ${why}, so it has no page size; remove print.size`;

function pageSizeError(spec: ChartSpec): string | null {
  switch (spec.chartType) {
    case "bar":
    case "stacked": return spec.orientation === "horizontal" ? `print.size: page on ${HORIZONTAL_BARS}` : null;
    case "dumbbell": return isHorizontalDumbbell(spec)
      ? "print.size: page on a horizontal dumbbell (its rows decide its height) is not supported in documents yet"
      : null;
    case "timeline": return noPage("timeline", "timeline's height is its content's (its label rows, or its vertical column)");
    case "treemap": return noPage("treemap", "treemap's height follows its width");
    case "statemap": return noPage("state map", "map's height follows its width");
    default: return null;
  }
}

const BAR_ENDS =
  "print.value_labels: end on a bar or stacked chart (the engine draws no per-bar value labels) is not supported in documents yet";
const noEnds = (what: string, noun = what, instead = ""): string =>
  `print.value_labels: end on ${what} is not available in documents. It labels line ends, and ${noun} has none; ` +
  `remove print.value_labels${instead}`;

/** Why a chart type prints no end labels; a line chart does. */
const END_LABEL_ERRORS: Record<Exclude<ChartType, "line">, string> = {
  area: noEnds("an area chart"),
  scatter: noEnds("a scatter"),
  dotplot: noEnds("a dot plot"),
  bar: BAR_ENDS,
  stacked: BAR_ENDS,
  waterfall: noEnds("a waterfall", "a waterfall", " (valueLabels.show labels its levels)"),
  histogram: noEnds("a histogram"),
  dumbbell: noEnds("a dumbbell", "a dumbbell", " (gap_annotation labels the gaps)"),
  timeline: noEnds("a timeline"),
  treemap: noEnds("a treemap"),
  statemap: noEnds("a state map", "a map", " (map.labels names states)"),
};

/** The block's cross-field rules on a chart. */
export function printBlockErrors(spec: ChartSpec): string[] {
  if (!spec.print) return [];
  const errors = selectorErrors(spec);
  if (!errors.length) errors.push(...printedOptionErrors(spec));
  const page = spec.print.size === "page" ? pageSizeError(spec) : null;
  if (page) errors.push(page);
  if (spec.print.value_labels === "end" && spec.chartType !== "line") errors.push(END_LABEL_ERRORS[spec.chartType]);
  return errors;
}

/** Print's non-fatal warning on a valid block that the spec alone decides. */
export function printWarnings(spec: ChartSpec): string[] {
  if (spec.print?.title == null) return [];
  if (spec.chartType !== "statemap" && varyingSelectors(spec).length > 0) return [];
  return ["print.title is ignored: one option of title_selectors prints, a single chart whose title has its token filled in"];
}

/** Every null in `v`, named as print names it. */
const nullPlaces = (v: unknown, where: string): string[] =>
  v === null ? [where]
    : Array.isArray(v) ? v.flatMap((x, i) => nullPlaces(x, `${where} entry ${i + 1}`))
    : typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => nullPlaces(x, `${where}.${k}`))
    : [];

/** Whether a table's schema error is in its `print` block. */
export const inPrintBlock = (e: ErrorObject): boolean => /^\/print(\/|$)/.test(e.instancePath);

/** The faults the schema finds in a table's block, in print's words, each once: the schema reports a
 *  bad width once per form it could have taken. */
export function printTableMessages(errors: readonly ErrorObject[], spec: unknown): string[] {
  const own = errors.filter(inPrintBlock);
  if (!own.length) return [];
  const out = nullPlaces((spec as { print: unknown }).print, "print").map((where) =>
    `${where} is empty (null); no table field takes null: give it a value or remove it`);
  for (const e of own) {
    const keys = pointerKeys(e.instancePath);
    const value = keys.reduce<unknown>((node, k) => (node as Record<string, unknown>)[k], spec);
    if (value === null) continue;
    if (e.keyword === "additionalProperties") {
      out.push(`print: unknown key '${e.params.additionalProperty}' (print takes width, stub_width and column_widths)`);
    } else if (keys.length === 1) {
      out.push("print must be a mapping, e.g. { width: natural, stub_width: 0.3 }");
    } else if (keys[1] === "width") {
      out.push("print.width must be natural or full");
    } else if (keys[1] === "column_widths" && keys.length === 2) {
      out.push("print.column_widths must be a mapping of column keys to widths, e.g. { c1: 60pt }");
    } else {
      const points = typeof value === "number" && value > 1 && Number.isFinite(value) ? `; for points write ${value}pt` : "";
      out.push(`${keys.join(".")} must be a width in points (120pt) or a fraction of the text width (0.3)${points}`);
    }
  }
  return [...new Set(out)];
}

/** A table's block against its columns, given as each one's value in the last `header` field, in
 *  table order. */
export function printColumnErrors(spec: TableSpec, columns: string[]): string[] {
  const known = [...new Set(columns)];
  return Object.keys(spec.print?.column_widths ?? {}).filter((key) => !known.includes(key)).map((key) =>
    `print.column_widths: there is no column '${key}' (the columns are ${known.join(", ")})`);
}
