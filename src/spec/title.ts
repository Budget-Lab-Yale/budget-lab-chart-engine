// Pure helpers for the inline title selector (`title_selectors` + `{token}` in `title`). See
// spec/types.ts (TitleSelector) for the shape and spec/validate.ts for the cross-field rules
// (every key must appear as `{key}` in the title; `default` must be an option id; etc.).
//
// No DOM here — the live `<select>` wiring lives in engine/render-live.ts (buildFigureHeader);
// export-png.ts and bundle-standalone.ts use resolveTitleText to get the plain-text title with
// tokens substituted by their active option's label.
import type { TitleSelector } from "./types";
import type { TidyRow } from "../data/index";
import { ownValue } from "./own-key";

/** Structural subset of ChartSpec these helpers need — lets TableSpec-shaped objects (which
 *  never have title_selectors) pass through resolveTitleText unchanged, matching the
 *  buildFigureHeader convention of accepting a spec subset rather than the full ChartSpec. */
export interface TitleSpec {
  title: string;
  title_selectors?: Record<string, TitleSelector>;
}

export type TitleSegment = { kind: "text"; text: string } | { kind: "token"; key: string };

// A token is `{key}` where key is letters/digits/underscore/dash — matches YAML-friendly map
// keys. Only keys present in `selectors` become tokens; anything else (including a syntactically
// matching `{unknownKey}`) stays literal text.
const TOKEN_RE = /\{([A-Za-z0-9_-]+)\}/g;

/** Split `title` into text/token segments. Only `{key}` sequences whose `key` is a property of
 *  `selectors` become `{kind:"token"}` segments — an absent or empty `selectors` (or a
 *  syntactically matching but unregistered key) leaves the corresponding text literal. */
export function parseTitleTokens(
  title: string,
  selectors: Record<string, TitleSelector> | undefined,
): TitleSegment[] {
  if (!selectors || !Object.keys(selectors).length) return [{ kind: "text", text: title }];

  const segments: TitleSegment[] = [];
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(title))) {
    const key = m[1]!;
    // Object.hasOwn (not `key in selectors`): the `in` operator also matches inherited
    // Object.prototype properties (`constructor`, `toString`, `hasOwnProperty`, …), so a title
    // containing a literal `{constructor}` would be misparsed as a registered token and
    // resolveTitleText would then crash reading `.options` off the constructor function.
    if (!Object.hasOwn(selectors, key)) continue; // unregistered — leave as literal text (no split here)
    if (m.index > lastIndex) segments.push({ kind: "text", text: title.slice(lastIndex, m.index) });
    segments.push({ kind: "token", key });
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < title.length) segments.push({ kind: "text", text: title.slice(lastIndex) });
  return segments.length ? segments : [{ kind: "text", text: title }];
}

/** Resolve the effective selections map for a spec: per key, `initial[key]` (when it names a
 *  real option) wins, else `selector.default` (when valid), else the first option. Returns `{}`
 *  when the spec has no title_selectors. */
export function resolveSelections(
  spec: TitleSpec,
  initial?: Record<string, string>,
): Record<string, string> {
  const selectors = spec.title_selectors;
  const result: Record<string, string> = {};
  if (!selectors) return result;
  for (const [key, selector] of Object.entries(selectors)) {
    const isValidId = (id: string | undefined): id is string =>
      id != null && selector.options.some((o) => o.id === id);
    const fromInitial = initial?.[key];
    if (isValidId(fromInitial)) {
      result[key] = fromInitial;
    } else if (isValidId(selector.default)) {
      result[key] = selector.default;
    } else {
      result[key] = selector.options[0]?.id ?? "";
    }
  }
  return result;
}

/** Whether any of the spec's title selectors filters rows (has a `column`). False ⇒ every
 *  selector only changes the title text and accent, and the rows are drawn as given. */
export function hasRowFilter(spec: TitleSpec): boolean {
  return Object.values(spec.title_selectors ?? {}).some((s) => s.column != null);
}

/** The rows a chart draws under `selections`. A row is kept iff, for EVERY selector with a
 *  `column`, the active option has `all: true`, or the row's cell in that column is blank (the empty
 *  string, or no such key on the row), or the cell is exactly the active option's id. Matching is
 *  exact string equality, like every other data reference: no trimming, case-sensitive, so a
 *  whitespace-only cell is not blank. `selections` is resolved first (`resolveSelections`), so a
 *  missing or unknown id falls back to the default. With no filtering selector this returns `rows`
 *  itself (the same array), which is what keeps every other chart's render unchanged. */
export function filterRowsBySelections(
  spec: TitleSpec,
  rows: TidyRow[],
  selections: Record<string, string>,
): TidyRow[] {
  if (!hasRowFilter(spec)) return rows;
  const active = resolveSelections(spec, selections);
  const tests: Array<{ column: string; id: string }> = [];
  for (const [key, selector] of Object.entries(spec.title_selectors ?? {})) {
    if (selector.column == null) continue;
    const opt = selector.options.find((o) => o.id === active[key]);
    if (!opt || opt.all === true) continue;
    tests.push({ column: selector.column, id: opt.id });
  }
  if (!tests.length) return rows.slice();
  return rows.filter((row) =>
    tests.every(({ column, id }) => {
      // Own-property read: a column named like an Object.prototype member must not match it.
      const cell = ownValue(row, column);
      return cell == null || cell === "" || cell === id;
    }),
  );
}

/** How many selections (the cross-product of the filtering selectors' options) validation checks
 *  before refusing the spec instead (Ruling R12): past it the check would be too slow to run. The
 *  render's value axis (engine/figure.ts) measures no more than this many either. */
export const SELECTOR_COMBINATION_LIMIT = 10_000;

/** How many selections the filtering selectors make: the product of their option counts (1 when
 *  none filters). */
export function selectionCount(spec: TitleSpec): number {
  return Object.values(spec.title_selectors ?? {}).reduce((n, s) => (s.column == null ? n : n * s.options.length), 1);
}

/** Every selection of the filtering selectors (`column` set): each combination of their options,
 *  `all` included, as a `selections` map naming only those selectors, the last selector's option
 *  varying fastest. Nothing when no selector filters. Lazy, so a caller can stop early; check
 *  `selectionCount` first before walking a large product. Validation's "every selection keeps a
 *  drawn row" rule and the render's value axis (the union over these, engine/figure.ts) both walk it. */
export function* filteringSelections(spec: TitleSpec): Generator<Record<string, string>> {
  const filtering = Object.entries(spec.title_selectors ?? {}).filter(([, s]) => s.column != null);
  if (!filtering.length || filtering.some(([, s]) => !s.options.length)) return;
  const index = filtering.map(() => 0);
  for (;;) {
    const selections: Record<string, string> = {};
    filtering.forEach(([key, s], i) => (selections[key] = s.options[index[i]!]!.id));
    yield selections;
    let i = index.length - 1;
    for (; i >= 0; i--) {
      index[i]!++;
      if (index[i]! < filtering[i]![1].options.length) break;
      index[i] = 0;
    }
    if (i < 0) return;
  }
}

/** Resolve `spec.title` to a plain string, substituting each `{key}` token with its active
 *  option's label (falling back to the option id). `selections` omitted ⇒ resolved via
 *  `resolveSelections(spec)` (i.e. the defaults). A spec without title_selectors returns
 *  `spec.title` untouched. */
export function resolveTitleText(spec: TitleSpec, selections?: Record<string, string>): string {
  const selectors = spec.title_selectors;
  if (!selectors || !Object.keys(selectors).length) return spec.title;
  const effective = selections ?? resolveSelections(spec);
  const segments = parseTitleTokens(spec.title, selectors);
  return segments
    .map((seg) => {
      if (seg.kind === "text") return seg.text;
      const selector = selectors[seg.key]!;
      const activeId = effective[seg.key];
      const opt =
        selector.options.find((o) => o.id === activeId) ??
        selector.options.find((o) => o.id === selector.default) ??
        selector.options[0];
      return opt ? (opt.label ?? opt.id) : `{${seg.key}}`;
    })
    .join("");
}

/** Resolve the RAW color (a `ColorRef` — a token name or hex string, not yet run through
 *  `engine/palette`'s `resolveColor`) of the currently-ACTIVE option across a spec's
 *  `title_selectors`, or `undefined` if none resolves a color. Mirrors the AI Labor Market
 *  Tracker's `activeSelectorColor` (charts.js): per selector, in declaration order, the active
 *  option's explicit `color` wins; else the spec's `series_colors[label ?? id]` (the shared
 *  per-series color map); the first selector that resolves a color wins. Callers (render-live's
 *  live mount + export-png's static export) apply `resolveColor` to the result before using it —
 *  this function stays palette-agnostic, matching title.ts's "no DOM / no engine imports"
 *  convention. `effectiveSelections` must already be fully resolved (see `resolveSelections`) —
 *  every selector key populated with a valid option id. */
export function resolveActiveOptionColor(
  selectors: Record<string, TitleSelector> | undefined,
  effectiveSelections: Record<string, string>,
  seriesColors: Record<string, string> | undefined,
): string | undefined {
  if (!selectors) return undefined;
  for (const [key, selector] of Object.entries(selectors)) {
    const activeId = effectiveSelections[key];
    const opt = selector.options.find((o) => o.id === activeId);
    if (!opt) continue;
    const color = opt.color ?? ownValue(seriesColors, opt.label ?? opt.id);
    if (color) return color;
  }
  return undefined;
}
