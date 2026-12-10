// Per-cell styles, hover text and decimals (`cell_style_column`, `cell_hover_column`,
// `cell_decimals_column`).
import type { CellStyle, TableSpec } from "../spec/table-types";
import type { TidyRow } from "../data/index";
import { tokens } from "../theme/tokens";

/** Every cell style, in the order a cell's classes list them. */
export const CELL_STYLES: readonly CellStyle[] = ["italic", "underline", "fill-1", "fill-2", "fill-3"];
type CellFill = "fill-1" | "fill-2" | "fill-3";

/** Largest `cell_decimals_column` value. */
export const MAX_CELL_DECIMALS = 6;

/** `hex` mixed with white, `share` of it kept. */
function tint(hex: string, share: number): string {
  const ch = [1, 3, 5].map((i) => Math.round(share * parseInt(hex.slice(i, i + 2), 16) + (1 - share) * 255));
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

const LIGHT = (key: string): string => tokens.categorical.find((c) => c.key === key)!.light;
// A quarter of the palette's light tier on white (#DBF2DD, #D5E8F9, #FFDBD8): body ink (#4A4A4A)
// reads at 6.9:1 or more on each (test/table-cell-styles.test.ts holds the 4.5:1 floor).
const FILL_SHARE = 0.25;

/** The three cell fills: engine-computed tints, named by authors as `fill-1` to `fill-3`, never as
 *  a colour. `label` names the colour for a key or a swatch. */
export const CELL_FILLS: Record<CellFill, { fill: string; label: string }> = {
  "fill-1": { fill: tint(LIGHT("green"), FILL_SHARE), label: "Light green" },
  "fill-2": { fill: tint(LIGHT("blue"), FILL_SHARE), label: "Light blue" },
  "fill-3": { fill: tint(LIGHT("red"), FILL_SHARE), label: "Light red" },
};

/** The `underline` style's line, live (styles.ts) and in the PNG (render-svg.ts): `thickness` px,
 *  its top edge `offset` px below the text's baseline. */
export const CELL_UNDERLINE = { thickness: 1, offset: 3 } as const;

/** WCAG 2 relative luminance of a `#RRGGBB` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const MIN_CONTRAST = 4.5;

/** A sign colour (`hue`'s categorical base) as drawn on `fill`: the base where it reaches 4.5:1,
 *  else the nearest darker tier of the hue's house scale that does. Should none, the base darkened
 *  toward black in 5% steps until it does (engine-computed, off-token). */
function signOnFill(hue: "green" | "red", fill: string): string {
  const base = tokens.categorical.find((c) => c.key === hue)!.base;
  if (contrast(base, fill) >= MIN_CONTRAST) return base;
  const darker = Object.values(tokens.scales[hue])
    .filter((c) => luminance(c) < luminance(base))
    .sort((a, b) => luminance(b) - luminance(a));
  const tier = darker.find((c) => contrast(c, fill) >= MIN_CONTRAST);
  if (tier) return tier;
  for (let share = 0.95; share > 0; share -= 0.05) {
    const c = shade(base, share);
    if (contrast(c, fill) >= MIN_CONTRAST) return c;
  }
  return "#000000";
}
/** `hex` mixed with black, `share` of it kept. */
function shade(hex: string, share: number): string {
  const ch = [1, 3, 5].map((i) => Math.round(share * parseInt(hex.slice(i, i + 2), 16)));
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** Sign colouring on each fill (`pos` green, `neg` red), each at 4.5:1 or more on its fill. An
 *  unfilled cell keeps the categorical bases. */
export const CELL_SIGN_ON_FILL: Record<CellFill, { pos: string; neg: string }> = Object.fromEntries(
  (Object.keys(CELL_FILLS) as CellFill[]).map((k) => [k, {
    pos: signOnFill("green", CELL_FILLS[k].fill),
    neg: signOnFill("red", CELL_FILLS[k].fill),
  }]),
) as Record<CellFill, { pos: string; neg: string }>;

const isCellStyle = (s: string): s is CellStyle => (CELL_STYLES as readonly string[]).includes(s);
const isFill = (s: CellStyle): s is CellFill => s.startsWith("fill-");
const tokensOf = (raw: string | undefined): string[] => (raw ?? "").trim().split(/\s+/).filter(Boolean);

/** A cell's styles from its `cell_style_column` text: the known ones, deduped, in CELL_STYLES order. */
export function cellStylesOf(raw: string | undefined): CellStyle[] {
  const named = new Set(tokensOf(raw));
  return CELL_STYLES.filter((s) => named.has(s));
}

/** The fill a cell's styles name (validation allows one), if any. */
export function cellFillOf(styles: readonly CellStyle[] | undefined): string | undefined {
  const f = styles?.find(isFill);
  return f ? CELL_FILLS[f].fill : undefined;
}

/** A filled cell's sign colour (CELL_SIGN_ON_FILL); undefined for an unfilled or unsigned cell. */
export function cellSignOnFill(styles: readonly CellStyle[] | undefined, sign: "pos" | "neg" | undefined): string | undefined {
  const f = styles?.find(isFill);
  return f && sign ? CELL_SIGN_ON_FILL[f][sign] : undefined;
}

/** A cell's decimals from its `cell_decimals_column` text; undefined when blank or out of range. */
export function cellDecimalsOf(raw: string | undefined): number | undefined {
  const s = (raw ?? "").trim();
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n <= MAX_CELL_DECIMALS ? n : undefined;
}

/** Data rules for the per-cell columns, run by validateTableData once the role columns are
 *  confirmed. Every error, in order; none when the spec and data pass. */
export function validateCellStyles(spec: TableSpec, rows: TidyRow[]): string[] {
  const errors: string[] = [];
  const cols = new Set(Object.keys(rows[0] ?? {}));
  const present = (field: "cell_style_column" | "cell_hover_column" | "cell_decimals_column"): string | undefined => {
    const c = spec[field];
    if (c == null) return undefined;
    if (cols.has(c)) return c;
    errors.push(`config/data mismatch: ${field} is "${c}" but no such column exists (columns: ${JSON.stringify([...cols].sort())})`);
    return undefined;
  };
  const styleCol = present("cell_style_column");
  present("cell_hover_column");
  const decCol = present("cell_decimals_column");
  if (styleCol == null && decCol == null) return errors;

  const coords = [...spec.stub.map((e) => (typeof e === "string" ? e : e.label)), ...spec.header];
  const where = (r: TidyRow): string => coords.map((c) => String(r[c] ?? "")).join(" / ");
  // Each bad value is reported once, at its first cell.
  const seen = new Set<string>();
  const once = (key: string, msg: () => string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    errors.push(msg());
  };
  for (const r of rows) {
    if (styleCol != null) {
      const raw = r[styleCol];
      const names = tokensOf(raw);
      for (const s of names) {
        if (!isCellStyle(s)) {
          once(`style ${s}`, () => `cell_style_column "${styleCol}": "${s}" (${where(r)}) is not a cell style; use italic, underline, fill-1, fill-2 or fill-3, space-separated`);
        }
      }
      if (new Set(names.filter((s) => isCellStyle(s) && isFill(s))).size > 1) {
        once(`fills ${raw!.trim()}`, () => `cell_style_column "${styleCol}": "${raw!.trim()}" (${where(r)}) names more than one fill; a cell takes one`);
      }
    }
    if (decCol != null) {
      const raw = (r[decCol] ?? "").trim();
      if (raw !== "" && cellDecimalsOf(raw) == null) {
        once(`dec ${raw}`, () => `cell_decimals_column "${decCol}": "${raw}" (${where(r)}) is not a whole number from 0 to ${MAX_CELL_DECIMALS}`);
      }
    }
  }
  return errors;
}
