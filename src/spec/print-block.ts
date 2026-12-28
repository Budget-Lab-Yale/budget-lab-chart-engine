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
import { parseTitleTokens, resolveSelections } from "./title";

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

/** What print draws of each title selector, in key order: those the block names several options of, those it leaves
 *  out though they filter the rows, those it leaves out that filter none, and the one whose options print as panels,
 *  if any. */
function printedSelectors(spec: ChartSpec): { several: string[]; open: string[]; unfiltered: string[]; panels: string | null } {
  const [several, open, unfiltered]: [string[], string[], string[]] = [[], [], []];
  for (const [key, selector] of Object.entries(spec.title_selectors ?? {})) {
    const listed = ownValue(spec.print?.selectors, key);
    if (listed) {
      if (listed.length > 1) several.push(key);
    } else if (selector.options.length > 1) (selector.column == null ? unfiltered : open).push(key);
  }
  const alone = !several.length && open.length === 1 && !spec.controls?.length && spec.chartType !== "statemap";
  return { several, open, unfiltered, panels: several.length === 1 ? several[0]! : alone ? open[0]! : null };
}

/** Several options named for two or more selectors: print draws panels in one direction alone, so it draws one chart. */
function severalSelectorsWarning(spec: ChartSpec): string | null {
  const { several, open, unfiltered } = printedSelectors(spec);
  if (several.length < 2) return null;
  const optionsOf = (key: string): TitleSelector["options"] => spec.title_selectors![key]!.options;
  const shown = (key: string, keep: (id: string) => boolean): string =>
    optionsOf(key).filter((o) => keep(o.id))
      .map((o) => JSON.stringify(o.id) + (o.label != null && o.label !== o.id ? ` (${o.label.replace(/\s+/g, " ").trim()})` : "")).join(", ");
  const listed = (key: string): string[] => spec.print!.selectors![key]!;
  const onLoad = resolveSelections(spec);
  const leftOut = [
    ...several.map((k) => `the other options named for title_selectors.${k}: ${shown(k, (id) => listed(k).indexOf(id) > 0)}`),
    ...[...open, ...unfiltered].map((k) => `the other options of title_selectors.${k}: ${shown(k, (id) => id !== onLoad[k])}`),
  ];
  const noPanels = spec.xAxisType === "categorical";
  return `print.selectors names several options of ${several.length} title selectors, and print draws no panels in ` +
    `${several.length === 2 ? "two" : "several"} directions: it shows one chart of the first option named for each, ` +
    `${several.map((k) => `${k} ${shown(k, (id) => id === listed(k)[0])}`).join(", ")}, and leaves out ${leftOut.join("; ")}. ` +
    `${noPanels ? "Name one option of each" : "To print panels, name several options of one selector and one of each other"} ` +
    `(print: { selectors: { ${several.map((k, i) => `${k}: [<id>${noPanels || i > 0 ? "" : ", ..."}]`).join(", ")} } }).`;
}

/** Print's non-fatal warnings on a valid block that the spec alone decides. */
export function printWarnings(spec: ChartSpec): string[] {
  if (!spec.print) return [];
  const several = severalSelectorsWarning(spec);
  return [
    ...(several ? [several] : []),
    ...(spec.print.title != null && printedSelectors(spec).panels === null
      ? ["print.title is ignored: one option of title_selectors prints, a single chart whose title has its token filled in"]
      : []),
  ];
}

/** The value a schema error is about. */
const valueAt = (spec: unknown, keys: string[]): unknown =>
  keys.reduce<unknown>((node, k) => (node as Record<string, unknown>)[k], spec);

/** Every null in `v`, named as print names it. `seen`: a YAML alias can make a value contain itself. */
function nullPlaces(v: unknown, where: string, seen = new Set<unknown>()): string[] {
  if (v === null) return [where];
  if (typeof v !== "object" || seen.has(v)) return [];
  seen.add(v);
  return Array.isArray(v)
    ? v.flatMap((x, i) => nullPlaces(x, `${where} entry ${i + 1}`, seen))
    : Object.entries(v).flatMap(([k, x]) => nullPlaces(x, `${where}.${k}`, seen));
}

/** A schema error in a table's block, in print's words. */
function printTableMessage(e: ErrorObject, keys: string[], value: unknown): string {
  if (e.keyword === "additionalProperties") {
    return `print: unknown key '${e.params.additionalProperty}' (print takes width, stub_width and column_widths)`;
  }
  if (keys.length === 1) return "print must be a mapping, e.g. { width: natural, stub_width: 0.3 }";
  if (keys[1] === "width") return "print.width must be natural or full";
  if (keys[1] === "column_widths" && keys.length === 2) {
    return "print.column_widths must be a mapping of column keys to widths, e.g. { c1: 60pt }";
  }
  const points = typeof value === "number" && value > 1 && Number.isFinite(value) ? `; for points write ${value}pt` : "";
  return `${keys.join(".")} must be a width in points (120pt) or a fraction of the text width (0.3)${points}`;
}

/** The web's layout fields, whose shapes print checks before its own block. */
const LAYOUT_FIELDS = new Set([
  "sticky", "sort", "collapsible", "cell_hover_column", "pane_column_width", "stub_width", "stub_min_width",
  "stub_wrap", "stub_nowrap", "column_width", "column_wrap", "header_max_lines",
]);

/** A table's schema errors as messages: those in its `print` block in print's words, each once (the
 *  schema reports a bad width once per form it could have taken), the others as `message` words them.
 *  With a fault in the block, they stand in the order print checks (tbltable.lua `load`): unknown
 *  fields, nulls in the file's order, layout fields, the block, the rest. Without one, the schema's. */
export function tableSchemaMessages(errors: readonly ErrorObject[], spec: unknown, message: (e: ErrorObject) => string): string[] {
  const inBlock = (e: ErrorObject): boolean => /^\/print(\/|$)/.test(e.instancePath);
  if (!errors.some(inBlock)) return errors.map(message);
  const fields = Object.keys(spec as object);
  const nullStep = (field: string): number => 1 + fields.indexOf(field) / fields.length;
  const out = nullPlaces((spec as { print: unknown }).print, "print").map((where) => ({
    step: nullStep("print"), text: `${where} is empty (null); no table field takes null: give it a value or remove it`,
  }));
  for (const e of errors) {
    const keys = pointerKeys(e.instancePath);
    const value = valueAt(spec, keys);
    if (inBlock(e)) {
      if (value === null) continue;
      const text = printTableMessage(e, keys, value);
      if (!out.some((m) => m.text === text)) out.push({ step: 3, text });
      continue;
    }
    const step = !keys.length ? (e.keyword === "additionalProperties" ? 0 : 4)
      : value === null ? nullStep(keys[0]!)
      : LAYOUT_FIELDS.has(keys[0]!) ? 2 : 4;
    out.push({ step, text: message(e) });
  }
  return out.sort((x, y) => x.step - y.step).map((m) => m.text);
}

/** A table's block against its columns, given as each one's value in the last `header` field, in
 *  table order. */
export function printColumnErrors(spec: TableSpec, columns: string[]): string[] {
  const known = [...new Set(columns)];
  return Object.keys(spec.print?.column_widths ?? {}).filter((key) => !known.includes(key)).map((key) =>
    `print.column_widths: there is no column '${key}' (the columns are ${known.join(", ")})`);
}
