// chartType: statemap — one equal tile per state (the 50 states and DC) on the Data Book's 12 x 8
// grid (assets/us-states-tiles.ts), each filled by the colour scale (color-scale.ts) from its row's
// value, with its abbreviation in the fill's ink. Drawn as hand-built SVG; the live mount and the PNG
// export both call renderStatemap at their width, so nothing here is live-only except the keyboard
// and ARIA attributes `medium: "html"` adds. All text is SVG <text> (HTML inside an SVG does not
// rasterise). The legend is drawn by the caller (scale-legend.ts: HTML live, SVG in the export) from
// the same model (statemapModel), so the tiles and the legend read one scale.
import { TBL } from "../theme";
import { tokens } from "../../theme/tokens";
import { buildColorScale, type ColorScale } from "../color-scale";
import { NO_DATA_DASH, type ScaleFormatter } from "../scale-legend";
import { US_STATES, matchState, type UsState } from "../us-states";
import { STATE_TILES } from "../assets/us-states-tiles";
import { formatValue, hoverValueFormat } from "../live/hover-options";
import { resolveValueAffixes } from "../util";
import { ownValue } from "../../spec/own-key";
import { resolveTitleText } from "../../spec/title";
import { statemapColorScaleSpec, statemapColumns, statemapValue } from "../../spec/statemap";
import type { ChartSpec } from "../../spec/types";
import type { RenderHooks } from "../../spec/hooks";
import type { TidyRow } from "../../data/index";

const SVG_NS = "http://www.w3.org/2000/svg";
export const STATEMAP_CLASS = "tbl-statemap";
export const STATEMAP_STATE_CLASS = "statemap-state";
export const STATEMAP_TILE_CLASS = "statemap-tile";

/** Tile geometry at full size: a 40px tile, 2px between tiles, 12 columns by 8 rows. A chart
 *  narrower than the grid scales all of it down alike. */
export const SM_GEOM = { tile: 40, gap: 2, cols: 12, rows: 8, fontSize: 13, fontWeight: 500, radius: 2 } as const;
/** The grid's full-size extent. */
export const SM_GRID_W = SM_GEOM.cols * SM_GEOM.tile + (SM_GEOM.cols - 1) * SM_GEOM.gap;
export const SM_GRID_H = SM_GEOM.rows * SM_GEOM.tile + (SM_GEOM.rows - 1) * SM_GEOM.gap;
/** The no-data tile's dashed outline: the legend's no-data swatch's dash. */
export { NO_DATA_DASH };
/** Baseline below a box's centre that centres Figtree's cap height (0.7 em) in it. */
const CAP_CENTRE = 0.35;

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** One state as drawn: its place, its row's value (null for no row, a blank or a non-numeric cell),
 *  the hover card's value line, its note, and its fill and ink. */
export interface StatemapStateInfo {
  abbr: string;
  name: string;
  row: number;
  col: number;
  value: number | null;
  /** The value line of the hover card and the aria-label: "No data" for a state with no value, else
   *  the row's `tooltip_text_column` cell when not blank, else the value formatted as hover values
   *  are (affixes, `tooltip_decimals`, `tooltip_value_words`). */
  valueText: string;
  /** The row's `map.columns.note` cell, "" when blank or absent. */
  note: string;
  /** The data row drawn for the state, null when it has none. */
  datum: TidyRow | null;
  fill: string;
  ink: string;
  noData: boolean;
}

export interface StatemapModel {
  /** Every state, in reading order (grid row, then column). */
  states: StatemapStateInfo[];
  /** The scale, built from the values drawn. */
  scale: ColorScale;
  /** Some state has no value: the legend adds the no-data swatch. */
  hasNoData: boolean;
  /** The legend's formatter: the value affixes, grouped under `thousands_separator`. */
  legendFormat: ScaleFormatter;
  /** The legend's base decimals (ScaleLegendOpts.decimals): `value_format.decimals`, else 0. */
  legendDecimals: number;
}

/** The legend's no-data label. */
export const NO_DATA_LABEL = "No data";

const cell = (row: TidyRow | null, column: string | null | undefined): string => {
  if (row == null || column == null) return "";
  const v = ownValue(row as Record<string, unknown>, column);
  return v == null ? "" : String(v);
};

/** What the map draws from `rows` (the rows the view and title selectors keep): each state's row,
 *  matched by name, abbreviation or FIPS code (spec/us-states.ts matchState); a row naming no state
 *  (Puerto Rico, "United States") is skipped. Of two rows naming one state, the first is drawn
 *  (validation rejects the pair). The scale's breaks come from the values drawn. */
export function statemapModel(spec: ChartSpec, rows: TidyRow[]): StatemapModel {
  const cols = statemapColumns(spec);
  const byState = new Map<string, TidyRow>();
  for (const r of rows) {
    const s = matchState(cell(r, cols.state));
    if (s && !byState.has(s.abbr)) byState.set(s.abbr, r);
  }
  const valueOf = (s: UsState): number | null => {
    const r = byState.get(s.abbr);
    return r ? statemapValue(cell(r, cols.value)) : null;
  };
  const values = US_STATES.map(valueOf).filter((v): v is number => v != null);
  const scale = buildColorScale(statemapColorScaleSpec(spec), values);
  const affixes = resolveValueAffixes(spec);
  const hoverFmt = hoverValueFormat(spec, affixes);
  const group = spec.thousands_separator === true;
  const text = spec.tooltip_text_column;

  const states = US_STATES.map((s): StatemapStateInfo => {
    const datum = byState.get(s.abbr) ?? null;
    const value = valueOf(s);
    const paint = value != null ? scale.color(value) : null;
    const own = cell(datum, text);
    return {
      abbr: s.abbr,
      name: s.name,
      row: STATE_TILES[s.abbr]!.row,
      col: STATE_TILES[s.abbr]!.col,
      value,
      valueText: value == null ? NO_DATA_LABEL : own.trim() !== "" ? own : hoverFmt(value),
      note: cell(datum, cols.note).trim(),
      datum,
      fill: paint?.fill ?? scale.noData.fill,
      ink: paint?.ink ?? scale.noData.ink,
      noData: paint == null,
    };
  }).sort((a, b) => a.row - b.row || a.col - b.col);

  return {
    states,
    scale,
    hasNoData: states.some((s) => s.noData),
    legendFormat: (v, d) => formatValue(v, affixes, d, group),
    legendDecimals: spec.value_format?.decimals ?? 0,
  };
}

/** The map's height at `width`: the grid's, scaled down with it below its full width. */
export function statemapHeight(width: number): number {
  return Math.ceil(SM_GRID_H * Math.min(1, width / SM_GRID_W));
}

/** A state's aria-label and screen-reader text: `California: $1.2 billion`, then its note. */
export function stateLabel(s: StatemapStateInfo): string {
  return `${s.name}: ${s.valueText}${s.note ? `. ${s.note}` : ""}`;
}

export interface RenderStatemapOptions {
  width: number;
  /** `html`: the live map, each state a focusable `role="img"` with its aria-label. `svg`: the PNG
   *  export's, without them. */
  medium: "html" | "svg";
  hooks?: RenderHooks;
  phase?: "live" | "export";
  document?: Document;
  /** The title selectors' active options, for the map's aria-label (the title as the card shows
   *  it). Absent: their defaults. */
  selections?: Record<string, string>;
}

/** Draw the map at `width`: one `<g class="statemap-state" data-state="CA">` per state, in reading
 *  order, holding its tile and abbreviation. The grid is centred, at full size (40px tiles) where
 *  `width` allows and scaled down below that. */
export function renderStatemap(spec: ChartSpec, rows: TidyRow[], opts: RenderStatemapOptions): SVGSVGElement {
  return drawStatemap(spec, rows, opts).svg;
}

/** renderStatemap, with the model it drew: the live mount and the export draw the legend and wire
 *  the hover from it. */
export function drawStatemap(spec: ChartSpec, rows: TidyRow[], opts: RenderStatemapOptions): { svg: SVGSVGElement; model: StatemapModel } {
  const doc = opts.document ?? document;
  const model = statemapModel(spec, rows);
  const width = Math.max(1, opts.width);
  const k = Math.min(1, width / SM_GRID_W);
  const height = statemapHeight(width);
  const tile = SM_GEOM.tile * k;
  const pitch = (SM_GEOM.tile + SM_GEOM.gap) * k;
  const left = (width - SM_GRID_W * k) / 2;
  const fontSize = r2(SM_GEOM.fontSize * k);

  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] => {
    const n = doc.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
    for (const [a, v] of Object.entries(attrs)) n.setAttribute(a, String(v));
    return n;
  };
  // role="group", not "img": an img's children are presentational, which would hide each state's own
  // label from assistive technology.
  const svg = el("svg", {
    class: STATEMAP_CLASS, width, height, viewBox: `0 0 ${width} ${height}`, "font-family": TBL.font,
    ...(opts.medium === "html" ? { role: "group" } : {}),
    ...(spec.title ? { "aria-label": resolveTitleText(spec, opts.selections) } : {}),
  });
  for (const s of model.states) {
    const x = r2(left + s.col * pitch);
    const y = r2(s.row * pitch);
    const g = el("g", {
      class: STATEMAP_STATE_CLASS, "data-state": s.abbr,
      ...(opts.medium === "html" ? { tabindex: 0, role: "img", "aria-label": stateLabel(s) } : {}),
    });
    // A no-data tile's 1px dashed outline sits inside the tile: inset by half its stroke.
    const inset = s.noData ? 0.5 : 0;
    g.append(el("rect", {
      class: STATEMAP_TILE_CLASS, x: r2(x + inset), y: r2(y + inset), width: r2(tile - 2 * inset), height: r2(tile - 2 * inset),
      rx: r2(SM_GEOM.radius * k), fill: s.fill,
      ...(s.noData ? { stroke: model.scale.noData.stroke, "stroke-width": 1, "stroke-dasharray": NO_DATA_DASH } : {}),
    }));
    const label = el("text", {
      x: r2(x + tile / 2), y: r2(y + tile / 2 + CAP_CENTRE * fontSize), "text-anchor": "middle",
      "font-size": fontSize, "font-weight": SM_GEOM.fontWeight, fill: s.ink, "aria-hidden": "true",
      "pointer-events": "none",
    });
    label.textContent = s.abbr;
    g.append(label);
    svg.append(g);
  }
  // Last, as on every chart type: nothing below touches the SVG.
  if (opts.hooks?.afterRender) opts.hooks.afterRender(svg, { phase: opts.phase ?? "live" });
  return { svg, model };
}

/** The map's ring colour, for the hovered or focused state (statemap-hover.ts). */
export const STATEMAP_RING = tokens.structural.text_heading;
