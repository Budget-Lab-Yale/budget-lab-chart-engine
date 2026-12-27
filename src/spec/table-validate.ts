// Precompiled from table-schema.ts by scripts/gen-validators.mjs (no runtime `ajv.compile`, whose
// `new Function` the CSP of published pages forbids; this module ships in dist/embed/validate.js).
import structural from "./generated/table-spec-validator.js";
import type { TableSpec } from "./table-types.js";
import type { TidyRow } from "../data/index.js";
import { validateRichText } from "../table/richtext.js";
import { validateCellStyles } from "../table/cell-styles.js";
import { printColumnErrors, tableSchemaMessages } from "./print-block.js";
import { tableCellErrors, tableTextErrors } from "./control-chars.js";
import { buildTableModel } from "../table/model.js";

const labelOf = (e: string | { label: string }) => (typeof e === "string" ? e : e.label);

// Shared message for unsupported inline-math commands (the same wording for spec fields + data).
function richError(where: string, bad: string[]): string {
  return `${where}: unsupported math command(s) ${bad.map((c) => "\\" + c).join(", ")} — tables support `
    + `sub/superscripts (_{}, ^{}), Greek (\\sigma, \\theta), and inline italics (\\textit{}), `
    + `but not \\frac, \\sqrt, or other stacked/2-D constructs`;
}

/** Collect every author-supplied string in the spec that is rendered as table text. */
function richStrings(spec: TableSpec): Array<{ where: string; value: string }> {
  const out: Array<{ where: string; value: string }> = [];
  const add = (where: string, v: unknown) => { if (typeof v === "string") out.push({ where, value: v }); };
  add("title", spec.title);
  add("subtitle", spec.subtitle);
  add("source", spec.source);
  if (Array.isArray(spec.notes)) spec.notes.forEach((n, i) => add(`notes[${i}]`, n));
  else add("notes", spec.notes);
  if (typeof spec.stub_header === "string") add("stub_header", spec.stub_header);
  else if (spec.stub_header) for (const [k, v] of Object.entries(spec.stub_header)) add(`stub_header.${k}`, v);
  for (const e of spec.stub ?? []) if (typeof e !== "string") add("stub.label", e.label);
  for (const rec of ["column_labels", "row_labels", "group_labels", "header_labels", "sublabels", "group_notes", "pane_titles", "pane_subtitles", "footnotes"] as const) {
    const m = spec[rec];
    if (m) for (const [k, v] of Object.entries(m)) {
      if (v != null && typeof v === "object") for (const [k2, v2] of Object.entries(v)) add(`${rec}.${k}.${k2}`, v2);
      else add(`${rec}.${k}`, v);
    }
  }
  return out;
}

/** Fields a row tree (`stub_depth`) cannot be combined with, and why. */
const NOT_WITH_TREE: Record<"group_order" | "row_order" | "group_notes" | "group_labels" | "collapsible", string> = {
  group_order: "a row tree draws its rows in data order",
  row_order: "a row tree draws its rows in data order",
  group_notes: "a row tree draws no group headings",
  group_labels: "a row tree draws no group headings",
  collapsible: "collapsing a row tree is not supported",
};

function treeSpecErrors(spec: TableSpec): string[] {
  const errors: string[] = [];
  if (spec.stub_role != null && spec.stub_depth == null) errors.push("stub_role: needs stub_depth (a role belongs to a row tree)");
  if (spec.stub_depth != null) {
    for (const [field, why] of Object.entries(NOT_WITH_TREE)) {
      if (spec[field as keyof typeof NOT_WITH_TREE] != null) errors.push(`stub_depth: cannot be combined with ${field} (${why})`);
    }
  }
  return errors;
}

/** Row-tree checks, per pane (each pane is its own tree). Rows are stub paths in first-seen order;
 *  a row's depth and role come from its first line, as in table/model.ts. Each message names the
 *  row by its stub path. */
function treeDataErrors(spec: TableSpec, rows: TidyRow[]): string[] {
  const errors: string[] = [];
  const stubCols = spec.stub.map(labelOf);
  const cell = (r: TidyRow, c: string | undefined): string => (c == null ? "" : String((r as any)[c] ?? "").trim());
  interface TreeRow { name: string; depth: string; role: string; depths: Set<string>; roles: Set<string>; value?: string }
  const panes = new Map<string, Map<string, TreeRow>>();
  for (const r of rows) {
    const paneKey = spec.pane != null ? String((r as any)[spec.pane] ?? "") : "";
    let pane = panes.get(paneKey);
    if (pane == null) { pane = new Map(); panes.set(paneKey, pane); }
    const path = stubCols.map((c) => String((r as any)[c] ?? ""));
    const key = path.join("\x1F");
    const depth = cell(r, spec.stub_depth);
    const role = cell(r, spec.stub_role);
    let row = pane.get(key);
    if (row == null) {
      row = { name: path.filter((s) => s !== "").join(" / "), depth, role, depths: new Set(), roles: new Set() };
      pane.set(key, row);
    }
    row.depths.add(depth);
    row.roles.add(role);
    const value = cell(r, spec.value);
    if (value !== "" && row.value == null) row.value = value;
  }
  for (const [paneKey, pane] of panes) {
    const at = spec.pane != null ? `pane "${paneKey}": ` : "";
    let first = true;
    // The previous non-memo row: undefined before the first one (so it must be depth 0, even after
    // leading memos), null after one whose depth was itself invalid (already reported; no cascade).
    let prev: { name: string; depth: number } | null | undefined;
    for (const row of pane.values()) {
      const isFirst = first;
      first = false;
      const list = (s: Set<string>) => [...s].map((v) => JSON.stringify(v)).join(", ");
      if (row.depths.size > 1) errors.push(`${at}stub_depth: the lines of row "${row.name}" disagree on depth (${list(row.depths)}); every line of a row carries the same depth`);
      if (row.roles.size > 1) errors.push(`${at}stub_role: the lines of row "${row.name}" disagree on role (${list(row.roles)}); every line of a row carries the same role`);
      if (!["", "heading", "memo"].includes(row.role)) {
        errors.push(`${at}stub_role: row "${row.name}" has role ${JSON.stringify(row.role)}; a role is "heading", "memo" or blank`);
      }
      if (row.role === "heading" && row.value != null) {
        errors.push(`${at}stub_role: row "${row.name}" is a heading but has value ${JSON.stringify(row.value)}; a heading's values are blank`);
      }
      if (!/^\d+$/.test(row.depth)) {
        errors.push(`${at}stub_depth: row "${row.name}" has depth ${JSON.stringify(row.depth)}; a depth is a whole number, 0 or more`);
        if (row.role !== "memo") prev = null;
        continue;
      }
      const depth = Number(row.depth);
      if (isFirst && depth !== 0) {
        errors.push(`${at}stub_depth: row "${row.name}" is the first row and has depth ${depth}; the first row's depth is 0`);
      } else if (prev === undefined && depth !== 0) {
        errors.push(`${at}stub_depth: row "${row.name}" has depth ${depth}, but no non-memo row is above it; `
          + "every row up to the first non-memo row has depth 0");
      } else if (prev != null && depth > prev.depth + 1) {
        errors.push(`${at}stub_depth: row "${row.name}" has depth ${depth}, but the row above it, "${prev.name}", has depth ${prev.depth}; `
          + "a row is at most 1 deeper than the previous non-memo row");
      }
      if (row.role !== "memo") prev = { name: row.name, depth };
    }
  }
  return errors;
}

/** The removed per-pane `footnotes` form, `{ <paneValue>: { <key>: "text" } }`: each map value's
 *  JSON pointer (as Ajv reports its type error) and the message that replaces that error. */
function perPaneFootnoteMaps(spec: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const fn = spec != null && typeof spec === "object" ? (spec as { footnotes?: unknown }).footnotes : undefined;
  if (fn == null || typeof fn !== "object" || Array.isArray(fn)) return out;
  for (const [k, v] of Object.entries(fn)) {
    if (v == null || typeof v !== "object" || Array.isArray(v)) continue;
    out.set(`/footnotes/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`,
      `footnotes.${k}: per-pane footnote maps were removed; a table lists one block of footnotes, so give each note once, as "<key>": "text"`);
  }
  return out;
}

export function validateTableSpec(spec: unknown) {
  const ok = structural(spec);
  if (!ok) {
    const replaced = perPaneFootnoteMaps(spec);
    const others = tableSchemaMessages((structural.errors ?? []).filter((e) => !replaced.has(e.instancePath)), spec, (e) =>
      `${e.instancePath || "(root)"}: ${e.keyword === "additionalProperties"
        ? `unknown property "${(e.params as any).additionalProperty}"` : e.message}`);
    return { valid: false, errors: [...replaced.values(), ...others] };
  }
  // Inline-math markup check on the supported linear subset (rejects \frac, \sqrt, etc.).
  const errors: string[] = [...treeSpecErrors(spec as TableSpec), ...tableTextErrors(spec as TableSpec)];
  for (const { where, value } of richStrings(spec as TableSpec)) {
    const bad = validateRichText(value);
    if (bad.length) errors.push(richError(where, bad));
  }
  return { valid: errors.length === 0, errors };
}

export function validateTableData(spec: TableSpec, rows: TidyRow[]) {
  const errors: string[] = [];
  if (!rows.length) return { valid: false, errors: ["data has no rows"] };
  const cols = new Set(Object.keys(rows[0] as object));
  const roles = [...spec.stub.map(labelOf), ...spec.header, spec.value];
  if (spec.pane != null) roles.push(spec.pane);
  for (const c of roles) if (!cols.has(c)) errors.push(`config/data mismatch: column "${c}" not found`);
  // Read per cell by name (table/model.ts); a column the data lacks would silently drop every
  // emphasis flag or footnote marker.
  for (const field of ["emphasis_column", "footnote_column", "stub_depth", "stub_role"] as const) {
    const c = spec[field];
    if (c && !cols.has(c)) {
      errors.push(`config/data mismatch: ${field} is "${c}" but no such column exists (columns: ${JSON.stringify([...cols].sort())})`);
    }
  }
  if (errors.length) return { valid: false, errors };
  const stubCols = spec.stub.map(labelOf);
  const SEP = "\x1F";
  // Duplicate-cell check is scoped per pane: the same stub+header coordinate may legitimately
  // recur across panes (each pane is a separate sub-table).
  const seenByPane = new Map<string, Set<string>>();
  for (const r of rows) {
    const paneKey = spec.pane != null ? String((r as any)[spec.pane]) : "";
    let seen = seenByPane.get(paneKey);
    if (seen == null) { seen = new Set<string>(); seenByPane.set(paneKey, seen); }
    const key = [...stubCols, ...spec.header].map((c) => String((r as any)[c])).join(SEP);
    if (seen.has(key)) { errors.push(`duplicate cell for ${key.replace(/\x1F/g, " / ")}`); }
    seen.add(key);
  }
  if (spec.stub_depth != null) errors.push(...treeDataErrors(spec, rows));
  errors.push(...validateCellStyles(spec, rows));
  if (spec.print?.column_widths) {
    errors.push(...printColumnErrors(spec, buildTableModel(spec, rows).leaves.map((l) => l.lastValue)));
  }
  errors.push(...tableCellErrors(spec, rows));
  // Inline-math check on the CSV-derived text that becomes labels and text cells (row/group
  // labels come from the stub columns, column banners from the header columns). Deduped by value.
  const textRoles = [...stubCols, ...spec.header, spec.value];
  const richSeen = new Set<string>();
  for (const r of rows) {
    for (const c of textRoles) {
      const v = (r as any)[c];
      if (typeof v !== "string" || richSeen.has(v)) continue;
      const bad = validateRichText(v);
      if (bad.length) { errors.push(richError(`data "${v}"`, bad)); richSeen.add(v); }
    }
  }
  return { valid: errors.length === 0, errors };
}
