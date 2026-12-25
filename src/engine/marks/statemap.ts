// chartType: statemap — the 50 states and DC, each filled by the colour scale (color-scale.ts) from
// its row's value. `map.layout: tiles` (the default) draws one equal tile per state on the Data
// Book's 12 x 8 grid (assets/us-states-tiles.ts), with its abbreviation in the fill's ink;
// `map.layout: outline` draws the states' outlines (assets/us-states-outline.ts) scaled to the
// width. `map.labels` adds up to three callouts around the map, on either layout. Drawn as
// hand-built SVG; the live mount and the PNG export both call renderStatemap at their width, so
// nothing here is live-only except the keyboard and ARIA attributes `medium: "html"` adds. All text
// is SVG <text> (HTML inside an SVG does not rasterise). The legend is drawn by the caller
// (scale-legend.ts: HTML live, SVG in the export) from the same model (statemapModel), so the map
// and the legend read one scale.
import { TBL } from "../theme";
import { tokens } from "../../theme/tokens";
import { buildColorScale, type ColorScale } from "../color-scale";
import { NO_DATA_DASH, type ScaleFormatter } from "../scale-legend";
import { US_STATES, matchState, type UsState } from "../us-states";
import { STATE_TILES } from "../assets/us-states-tiles";
import { OUTLINE_VIEWBOX, STATE_CENTROIDS, STATE_PATHS } from "../assets/us-states-outline";
import { measuredLabelWidth } from "../axes";
import { formatValue, hoverValueFormat } from "../live/hover-options";
import { valueAxisFormat } from "../number-words";
import { resolveValueAffixes } from "../util";
import { ownValue } from "../../spec/own-key";
import { resolveTitleText } from "../../spec/title";
import { statemapColorScaleSpec, statemapColumns, statemapValue } from "../../spec/statemap";
import type { ChartSpec, MapLabel } from "../../spec/types";
import type { RenderHooks } from "../../spec/hooks";
import type { TidyRow } from "../../data/index";

const SVG_NS = "http://www.w3.org/2000/svg";
export const STATEMAP_CLASS = "tbl-statemap";
export const STATEMAP_STATE_CLASS = "statemap-state";
export const STATEMAP_TILE_CLASS = "statemap-tile";
/** An outline state's shape. */
export const STATEMAP_PATH_CLASS = "statemap-path";
/** DC's circle on the outline layout (its own outline is a few pixels across). */
export const STATEMAP_DOT_CLASS = "statemap-dot";
/** A pointer target drawn over the states for a state whose own shape is covered or out of reach:
 *  DC's circle as painted on top, and each offshore label's box. Its `data-state` names the state;
 *  statemap-hover.ts gives it that state's pointer handlers. */
export const STATEMAP_PROXY_CLASS = "statemap-proxy";
/** One `map.labels` callout: its leader, its end dot and its text. */
export const STATEMAP_CALLOUT_CLASS = "statemap-callout";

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

/** Outline geometry. The map is the outline asset's 975 x 610 frame, at full size where the width
 *  allows and scaled down below that. Each state's abbreviation is `fontSize` px whatever the scale
 *  (shrinking it with the map made it unreadable on a card), and none is drawn on a map drawn at
 *  under `minLabelScale` of full size (about 439px wide), where they no longer fit their states.
 *  States meet along a white `border`. DC is a circle `dcRadius` px in radius at its centroid. */
export const SM_OUTLINE = {
  fontSize: 10, fontWeight: 500, minLabelScale: 0.45, border: 0.75, dcRadius: 3,
  /** Distance between the baselines of two stacked offshore abbreviations, px. */
  offshorePitch: 14,
} as const;

/** Abbreviation offsets, in outline-frame units, from the state's area centroid, for the states
 *  whose centroid reads badly: Michigan's falls in Lake Michigan between its two peninsulas,
 *  Florida's on the Gulf coast of the peninsula's neck and Louisiana's on its southern marshes. */
export const OUTLINE_LABEL_NUDGE: Readonly<Record<string, readonly [number, number]>> = {
  MI: [12, 18],
  FL: [12, 4],
  LA: [-8, -6],
};

/** The states too small to hold their abbreviation, labelled in the Atlantic instead: two stacked
 *  columns, each a fixed start point in outline-frame units and its states top to bottom (in their
 *  centroids' order, so the leaders do not cross), `SM_OUTLINE.offshorePitch` px apart. A thin
 *  leader runs from each label to its state's centroid. DC's is the label "DC" outside the coast. */
export const OUTLINE_OFFSHORE: ReadonlyArray<{ readonly x: number; readonly y: number; readonly states: readonly string[] }> = [
  { x: 938, y: 132, states: ["VT", "NH", "MA", "RI", "CT"] },
  { x: 885, y: 232, states: ["NJ", "DE", "MD", "DC"] },
];

/** `map.labels` callouts, in the house callout style (annotation size and weight, heading ink, a
 *  white halo, a 1px leader). Each sits outside the map, `pad` px clear of it, in one of four
 *  margins: left or right (its text at most `maxWidth` px, and `maxShare` of the chart's width,
 *  before it wraps; callouts stacked in one margin are `gap` px apart), or a row above or below
 *  (`rowGap` px apart, each wrapped to an equal share of the width). The leader ends in a
 *  `dotRadius` dot on the state. Side margins narrow the map; they are not used where they would
 *  shrink it below its readable size (tiles under `minTile` px; an outline under
 *  SM_OUTLINE.minLabelScale, where it loses its abbreviations). `rowBias` is the extra cost, in
 *  full-size px, of a row over a side margin (see layoutCallouts), tilting a tie towards the side. */
export const SM_CALLOUT = {
  fontSize: TBL.size.annotation, fontWeight: 600, lineHeight: 13, gap: 6, pad: 14, maxWidth: 140, maxShare: 0.2,
  dotRadius: 2.5, minTile: 28, rowGap: 12, rowBias: 4,
} as const;

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** The layout a statemap draws: `map.layout`, default `tiles`. */
export type StatemapLayout = "tiles" | "outline";
export function statemapLayout(spec: ChartSpec): StatemapLayout {
  return spec.map?.layout === "outline" ? "outline" : "tiles";
}

/** One state as drawn: its place, its row's value (null for no row, a blank or a non-numeric cell),
 *  the hover card's value line, its note, and its fill and ink. */
export interface StatemapStateInfo {
  abbr: string;
  name: string;
  row: number;
  col: number;
  /** Where the arrow keys measure from: the tile's [col, row] on the tiles layout, the state's area
   *  centroid (outline-frame units) on the outline. */
  at: readonly [number, number];
  value: number | null;
  /** The value line of the hover card and the aria-label: "No data" for a state with no value, else
   *  the value formatted as hover values are (affixes, `tooltip_decimals`, `tooltip_units`,
   *  `tooltip_significant_digits`). */
  valueText: string;
  /** The row's `map.columns.note` cell, "" when blank or absent. */
  note: string;
  /** The data row drawn for the state, null when it has none. */
  datum: TidyRow | null;
  fill: string;
  ink: string;
  noData: boolean;
}

/** One `map.labels` entry, resolved: the state it labels and its text, tokens filled in. */
export interface StatemapLabel {
  state: StatemapStateInfo;
  text: string;
}

export interface StatemapModel {
  layout: StatemapLayout;
  /** Every state, in the map's focus order: reading order (grid row, then column) on the tiles, by
   *  name on the outline. */
  states: StatemapStateInfo[];
  /** The `map.labels` callouts, in their entries' order (see statemapLabels). */
  labels: StatemapLabel[];
  /** The scale, built from the values drawn. */
  scale: ColorScale;
  /** Some state has no value: the legend adds the no-data swatch. */
  hasNoData: boolean;
  /** The legend's formatter: the value affixes, grouped under `thousands_separator`; under
   *  `axis_units`, the value in that unit (after `data_units`), always grouped. A statemap has no
   *  axis: its legend is its scale. */
  legendFormat: ScaleFormatter;
  /** The legend's base decimals (ScaleLegendOpts.decimals): `axis_decimals`, else
   *  `value_format.decimals`, else 0. */
  legendDecimals: number;
}

/** The legend's no-data label. */
export const NO_DATA_LABEL = "No data";

const cell = (row: TidyRow | null, column: string | null | undefined): string => {
  if (row == null || column == null) return "";
  const v = ownValue(row as Record<string, unknown>, column);
  return v == null ? "" : String(v);
};

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** A `pick` entry's text when it has none. */
export const LABEL_DEFAULT_TEXT: Readonly<Record<"highest" | "lowest", string>> = {
  highest: "Highest: {state}, {value}",
  lowest: "Lowest: {state}, {value}",
};

/** The `map.labels` callouts. A `pick: highest` (or `lowest`) entry labels the state with the
 *  highest (lowest) value drawn, the first by name of a tie, and none when no state has a value; a
 *  `state` entry labels that state. The text's `{state}` is the state's name and `{value}` its
 *  value formatted by `fmt` (the hover values' format), or `No data`; a `pick` entry with no
 *  `text` reads `Highest: {state}, {value}` (`Lowest: …`). A state takes one callout, its first
 *  entry's; an entry whose text is blank draws none. */
export function statemapLabels(
  entries: readonly MapLabel[], states: readonly StatemapStateInfo[], fmt: (v: number) => string,
): StatemapLabel[] {
  const valued = [...states].filter((s) => s.value != null).sort(byName);
  const pick = (dir: 1 | -1): StatemapStateInfo | null =>
    valued.reduce<StatemapStateInfo | null>((best, s) => (best == null || (s.value! - best.value!) * dir > 0 ? s : best), null);
  const out: StatemapLabel[] = [];
  for (const entry of entries.slice(0, 3)) {
    let state: StatemapStateInfo | null;
    let text: string;
    if ("pick" in entry) {
      state = pick(entry.pick === "highest" ? 1 : -1);
      text = entry.text ?? LABEL_DEFAULT_TEXT[entry.pick];
    } else {
      const abbr = matchState(entry.state)?.abbr;
      state = states.find((s) => s.abbr === abbr) ?? null;
      text = entry.text;
    }
    if (state == null || out.some((l) => l.state === state) || text.trim() === "") continue;
    const s = state;
    const filled = text.replace(/\{(state|value)\}/g, (_, token: string) =>
      token === "state" ? s.name : s.value == null ? NO_DATA_LABEL : fmt(s.value));
    out.push({ state: s, text: filled });
  }
  return out;
}

/** What the map draws from `rows` (the rows the view and title selectors keep): each state's row,
 *  matched by name, abbreviation or FIPS code (spec/us-states.ts matchState); a row naming no state
 *  (Puerto Rico, "United States") is skipped. Of two rows naming one state, the first is drawn
 *  (validation rejects the pair). The scale's breaks come from the values drawn. */
export function statemapModel(spec: ChartSpec, rows: TidyRow[]): StatemapModel {
  const layout = statemapLayout(spec);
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
  const axisFmt = valueAxisFormat(spec);

  const states = US_STATES.map((s): StatemapStateInfo => {
    const datum = byState.get(s.abbr) ?? null;
    const value = valueOf(s);
    const paint = value != null ? scale.color(value) : null;
    const tile = STATE_TILES[s.abbr]!;
    return {
      abbr: s.abbr,
      name: s.name,
      row: tile.row,
      col: tile.col,
      at: layout === "outline" ? STATE_CENTROIDS[s.abbr]! : [tile.col, tile.row],
      value,
      valueText: value == null ? NO_DATA_LABEL : hoverFmt(value),
      note: cell(datum, cols.note).trim(),
      datum,
      fill: paint?.fill ?? scale.noData.fill,
      ink: paint?.ink ?? scale.noData.ink,
      noData: paint == null,
    };
  }).sort(layout === "outline" ? byName : (a, b) => a.row - b.row || a.col - b.col);

  const legendFormat: ScaleFormatter = axisFmt
    ? (v, d) => formatValue(axisFmt.scale(v), affixes, d, group || axisFmt.group)
    : (v, d) => formatValue(v, affixes, d, group);
  const baseDecimals = spec.axis_decimals ?? spec.value_format?.decimals ?? 0;
  return {
    layout,
    states,
    labels: statemapLabels(spec.map?.labels ?? [], states, hoverFmt),
    scale,
    hasNoData: states.some((s) => s.noData),
    legendFormat,
    legendDecimals: axisFmt ? distinctLegendDecimals(scale, legendFormat, baseDecimals) : baseDecimals,
  };
}

/** The fewest decimals, from `base`, at which every two different numbers the legend shows (its
 *  breaks, and both ends unless the breaks are the spec's own list, as scale-legend.ts labels them)
 *  read differently. Under `axis_units` the numbers can be far smaller than the data (1 and 2 under
 *  `trillion`), past the three decimals scale-legend.ts adds on its own, so the base is raised to
 *  what the scaled numbers need. Where the base already tells them apart it is returned unchanged,
 *  and scale-legend.ts picks the same precision it would have. */
function distinctLegendDecimals(scale: ColorScale, fmt: ScaleFormatter, base: number): number {
  const n = scale.steps.length;
  if (n === 0) return base;
  const values = scale.explicitBreaks ? [...scale.breaks] : [scale.steps[0]!.from, ...scale.breaks, scale.steps[n - 1]!.to];
  const shown = [...new Set(values)].sort((a, b) => a - b);
  for (let d = base; d <= 100; d++) {
    if (shown.every((v, i) => i === 0 || fmt(v, d) !== fmt(shown[i - 1]!, d))) return d;
  }
  return base;
}

/** The tile map's height at `width`, with no `map.labels`: the grid's, scaled down with it below its
 *  full width. (The drawn svg's `height` is the height on either layout.) */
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

/** Draw the map at `width`: one `<g class="statemap-state" data-state="CA">` per state, in the
 *  model's order. Tiles: each group holds its tile and abbreviation; the grid is centred, at full
 *  size (40px tiles) where `width` allows and scaled down below that. Outline: each group holds its
 *  path (DC: its circle); the abbreviations, offshore labels and no-data dashes are drawn over all
 *  of them. `map.labels` callouts come last, around the map (layoutCallouts). */
export function renderStatemap(spec: ChartSpec, rows: TidyRow[], opts: RenderStatemapOptions): SVGSVGElement {
  return drawStatemap(spec, rows, opts).svg;
}

/** A callout's text width (px): Figtree's weight-500 advances, widened for the callout's 600. */
const calloutWidth = (text: string): number => measuredLabelWidth(text, SM_CALLOUT.fontSize) * 1.04;

/** A callout's lines: its text word-wrapped to `maxW` (a single longer word keeps its own line);
 *  a "\n" in the text is a hard break. */
function wrapCallout(text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const trial = cur ? `${cur} ${w}` : w;
      if (!cur || calloutWidth(trial) <= maxW) cur = trial;
      else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** Spread boxes (`want`: the centre each wants, `h`: its extent) along a line, down a column or
 *  across a row, so none comes nearer the next than `gap`, then back from `limit`, then forward
 *  from 0: where each starts, in order. */
function stackColumn(boxes: ReadonlyArray<{ want: number; h: number }>, gap: number, limit: number): number[] {
  const tops = boxes.map((b) => b.want - b.h / 2);
  for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i]!, tops[i - 1]! + boxes[i - 1]!.h + gap);
  for (let i = tops.length - 1; i >= 0; i--) {
    const floor = i === tops.length - 1 ? limit : tops[i + 1]! - gap;
    tops[i] = Math.min(tops[i]!, floor - boxes[i]!.h);
  }
  for (let i = 0; i < tops.length; i++) tops[i] = Math.max(tops[i]!, i === 0 ? 0 : tops[i - 1]! + boxes[i - 1]!.h + gap);
  return tops;
}

/** Scale an outline path's absolute M/L coordinates by `k` and move the frame's corner to (left, top). */
const placePath = (d: string, k: number, left: number, top: number): string =>
  d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${r2(left + Number(x) * k)},${r2(top + Number(y) * k)}`);

/** Where the map is drawn: at `k` of full size, its frame's top left corner at (left, top). */
export interface MapFrame { k: number; left: number; top: number }
type Pt = readonly [number, number];
/** A box, px: x0 to x1 across, y0 to y1 down. */
export interface CalloutBox { x0: number; y0: number; x1: number; y1: number }

const abbrW = (a: string): number => measuredLabelWidth(a, SM_OUTLINE.fontSize);

/** The area of polygon `ring` inside `b`, signed by the ring's winding (so a hole subtracts):
 *  Sutherland-Hodgman, one box edge at a time. */
function clippedArea(ring: Pt[], b: CalloutBox): number {
  let poly = ring;
  for (const [axis, at, sign] of [[0, b.x0, 1], [0, b.x1, -1], [1, b.y0, 1], [1, b.y1, -1]] as const) {
    const next: Pt[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      const pIn = sign * (p[axis] - at) >= 0;
      if (pIn) next.push(p);
      if (pIn !== sign * (q[axis] - at) >= 0) {
        const t = (at - p[axis]) / (q[axis] - p[axis]);
        next.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    });
    poly = next;
  }
  return poly.reduce((sum, p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return sum + (p[0] * q[1] - q[0] * p[1]) / 2;
  }, 0);
}

/** Whether at least half of an in-state abbreviation's box (its text's width by the cap height,
 *  centred on (`cx`, `cy`) in outline-frame units, on a map at scale `k`) is over its own state. One
 *  that is not reads against the page, not the state's fill: Hawaii's, whose centroid is open sea
 *  between the islands. Every other state's box is at least 96% on its state at every scale that
 *  draws it, so none that fails lies over a neighbour's fill. */
function abbrOnState(abbr: string, cx: number, cy: number, k: number): boolean {
  const hw = abbrW(abbr) / 2 / k;
  const hh = (CAP_CENTRE * SM_OUTLINE.fontSize) / k;
  const box: CalloutBox = { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
  const rings = STATE_PATHS[abbr]!.split("M").filter(Boolean).map((ring) =>
    ring.replace("Z", "").split("L").map((p): Pt => p.split(",").map(Number) as unknown as Pt));
  return Math.abs(rings.reduce((sum, ring) => sum + clippedArea(ring, box), 0)) >= 2 * hw * hh;
}

/** The outline's offshore labels at frame `f`: each state's label start (its text's x, its centre's
 *  y). None on a map drawn under SM_OUTLINE.minLabelScale, which draws none. */
function offshoreLabels(f: MapFrame): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  if (f.k < SM_OUTLINE.minLabelScale) return out;
  for (const col of OUTLINE_OFFSHORE) {
    const x0 = f.left + col.x * f.k;
    const y0 = f.top + col.y * f.k;
    col.states.forEach((a, i) => out.set(a, [x0, y0 + i * SM_OUTLINE.offshorePitch]));
  }
  return out;
}

/** An offshore label's box (its pointer box) and the start of its leader. */
const offshoreBox = (a: string, [lx, ly]: readonly [number, number]): CalloutBox => {
  const fs = SM_OUTLINE.fontSize;
  return { x0: lx - 2, y0: ly - fs / 2 - 1, x1: lx + abbrW(a) + 2, y1: ly + fs / 2 + 1 };
};

/** The offshore labels drawn at frame `f`, each with its box and its leader (from 3px before the
 *  label to the state's centroid). */
interface OffshoreMark { abbr: string; box: CalloutBox; p: Pt; q: Pt }
function offshoreMarks(f: MapFrame): OffshoreMark[] {
  return [...offshoreLabels(f)].map(([abbr, at]) => {
    const c = STATE_CENTROIDS[abbr]!;
    return { abbr, box: offshoreBox(abbr, at), p: [at[0] - 3, at[1]] as Pt, q: [f.left + c[0] * f.k, f.top + c[1] * f.k] as Pt };
  });
}

/** Where a callout's leader ends on its state at frame `f`, for a callout on `side` of the map
 *  (`map`: the map's extent): `hw` px to the side of (x, y), or `hh` px above or below it, clear of
 *  the state's abbreviation; and whether a dot marks the end. A state labelled in the Atlantic is
 *  reached through its offshore label (the leader ends 3px past the label, whose own leader runs on
 *  to the state) from a side margin, and from a row where the straight line from the label's end
 *  to the row crosses no other offshore label or leader; otherwise the leader runs to the state
 *  itself, ending in a dot at its centroid (at the edge of DC's circle, with no dot). */
interface CalloutAnchor { x: number; y: number; hw: number; hh: number; dot: boolean; lane?: boolean }
function calloutAnchor(outline: boolean, abbr: string, f: MapFrame, side: CalloutSide, map: CalloutBox): CalloutAnchor {
  if (!outline) {
    const s = STATE_TILES[abbr]!;
    const pitch = SM_GEOM.tile + SM_GEOM.gap;
    // Beside (or below) the abbreviation, 5px (at full size) in from the tile's edge.
    const reach = (SM_GEOM.tile / 2 - 5) * f.k;
    return {
      x: f.left + (s.col * pitch + SM_GEOM.tile / 2) * f.k, y: f.top + (s.row * pitch + SM_GEOM.tile / 2) * f.k,
      hw: reach, hh: reach, dot: true,
    };
  }
  const c = STATE_CENTROIDS[abbr]!;
  const cx = f.left + c[0] * f.k;
  const cy = f.top + c[1] * f.k;
  // DC's own circle marks the end: the leader stops at its edge.
  const dc: CalloutAnchor = { x: cx, y: cy, hw: SM_OUTLINE.dcRadius, hh: SM_OUTLINE.dcRadius, dot: false };
  const off = offshoreLabels(f).get(abbr);
  if (off) {
    const end: Pt = [off[0] + abbrW(abbr) + 3, off[1]];
    if (!isRow(side)) return { x: end[0], y: end[1], hw: 0, hh: 0, dot: false };
    // From a row: the first of the label's end, the state, and a lane just right of the label's
    // column whose straight line to the row crosses no other offshore label or leader.
    const marks = offshoreMarks(f).filter((m) => m.abbr !== abbr);
    const clear = (p: Pt): boolean => {
      const row: Pt = [p[0], side === "top" ? map.y0 - 1 : map.y1 + 1];
      return marks.every((m) => lengthInside(p, row, m.box) <= 0.01 && !segmentsMeet(p, row, m.p, m.q));
    };
    if (clear(end)) return { x: end[0], y: end[1], hw: 0, hh: 0, dot: false };
    const state: CalloutAnchor = abbr === "DC" ? dc : { x: cx, y: cy, hw: 0, hh: 0, dot: true };
    if (clear([state.x, side === "top" ? state.y - state.hh : state.y + state.hh])) return state;
    const column = OUTLINE_OFFSHORE.find((c) => c.states.includes(abbr))!.states;
    const laneX = Math.max(...offshoreMarks(f).filter((m) => column.includes(m.abbr)).map((m) => m.box.x1)) + 3;
    if (clear([laneX, off[1]])) return { x: laneX, y: off[1], hw: 0, hh: 0, dot: false, lane: true };
    return state;
  }
  if (abbr === "DC") return dc;
  if (f.k < SM_OUTLINE.minLabelScale) return { x: cx, y: cy, hw: 0, hh: 0, dot: true };
  const nudge = OUTLINE_LABEL_NUDGE[abbr] ?? [0, 0];
  return {
    x: cx + nudge[0] * f.k, y: cy + nudge[1] * f.k, hw: abbrW(abbr) / 2 + 5, hh: SM_OUTLINE.fontSize / 2 + 4, dot: true,
  };
}

/** The west-coast states, whose callouts go in the left margin wherever it leaves the map readable
 *  (layoutCallouts), as the PNG's wider frame puts them, rather than in a row with a leader down
 *  over the map. Nevada and Hawaii are not among them: a leader from the left margin would cross
 *  California to Nevada, and Alaska on the outline to Hawaii. */
const WEST_COAST: ReadonlySet<string> = new Set(["WA", "OR", "CA", "AK"]);

/** The margins a callout can take. */
export type CalloutSide = "left" | "right" | "top" | "bottom";
const SIDES: readonly CalloutSide[] = ["left", "right", "top", "bottom"];
const isRow = (s: CalloutSide): boolean => s === "top" || s === "bottom";
/** The row nearer a state: `top` where its tile's centre (its centroid, on the outline) is in the
 *  map's upper half, else `bottom`. */
function nearerRow(outline: boolean, abbr: string): CalloutSide {
  const y = outline ? STATE_CENTROIDS[abbr]![1] : STATE_TILES[abbr]!.row * (SM_GEOM.tile + SM_GEOM.gap) + SM_GEOM.tile / 2;
  return y < (outline ? OUTLINE_VIEWBOX.height : SM_GRID_H) / 2 ? "top" : "bottom";
}
/** A leader's nearest approach to point `c`, px. */
function distanceTo(c: Pt, p: Pt, q: Pt): number {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / l2)) : 0;
  return Math.hypot(c[0] - p[0] - t * dx, c[1] - p[1] - t * dy);
}
/** Whether two callouts' leaders get in each other's way: they meet, or one passes within a pixel
 *  of the other's end dot. */
const leadersClash = (p: PlacedCallout, q: PlacedCallout): boolean =>
  segmentsMeet(p.from, p.to, q.from, q.to)
  || (q.dot && distanceTo(q.to, p.from, p.to) < SM_CALLOUT.dotRadius + 1)
  || (p.dot && distanceTo(p.to, q.from, q.to) < SM_CALLOUT.dotRadius + 1);

/** One callout, placed: its margin, its lines, its text box, where its text is anchored, and its
 *  leader from `from` (3px off the box's edge facing its state) to `to` (on the state). */
export interface PlacedCallout {
  label: StatemapLabel;
  side: CalloutSide;
  lines: string[];
  box: CalloutBox;
  textX: number;
  textAnchor: "start" | "middle" | "end";
  from: Pt;
  to: Pt;
  dot: boolean;
}

/** The map's frame, the svg's height, and the callouts placed around the map. */
export interface CalloutLayout {
  frame: MapFrame;
  /** The map's own extent: the full frame (natural size times k), tiles' empty corners included. */
  map: CalloutBox;
  height: number;
  callouts: PlacedCallout[];
}

const cross = (o: Pt, a: Pt, b: Pt): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Whether segments pq and rs meet (touching counts). */
function segmentsMeet(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  const d1 = cross(r, s, p);
  const d2 = cross(r, s, q);
  const d3 = cross(p, q, r);
  const d4 = cross(p, q, s);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (a: Pt, b: Pt, c: Pt): boolean =>
    Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
  return (d1 === 0 && on(r, s, p)) || (d2 === 0 && on(r, s, q)) || (d3 === 0 && on(p, q, r)) || (d4 === 0 && on(p, q, s));
}
/** The length of segment pq inside box `b` (Liang-Barsky clipping). */
function lengthInside(p: Pt, q: Pt, b: CalloutBox): number {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  let t0 = 0;
  let t1 = 1;
  for (const [pp, qq] of [[-dx, p[0] - b.x0], [dx, b.x1 - p[0]], [-dy, p[1] - b.y0], [dy, b.y1 - p[1]]] as const) {
    if (pp === 0) {
      if (qq < 0) return 0;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) {
      if (r > t1) return 0;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return 0;
      if (r < t1) t1 = r;
    }
  }
  return t1 > t0 ? (t1 - t0) * Math.hypot(dx, dy) : 0;
}
const overlaps = (a: CalloutBox, b: CalloutBox): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The orders of `items`, the given order first. */
function orders<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((first, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [first, ...rest]));
}

/** Lay out the `map.labels` callouts around the map at `width`. Each callout takes one of four
 *  margins: left or right of the map (stacked down the margin as near its state's height as it can
 *  be), or a row above or below it (across the row as near its state's x as it can be). Side
 *  margins narrow the map, which stays centred where the width allows and otherwise moves just far
 *  enough to clear them; a choice that would narrow it below its readable size (tiles under
 *  SM_CALLOUT.minTile px, an outline under SM_OUTLINE.minLabelScale) is not considered. Every
 *  choice of margins is tried (at most 4^3) and the one kept has, in turn: the fewest collisions
 *  (two leaders meeting, or one passing within a pixel of another's end dot; a leader through
 *  another callout's text or an offshore label, or across an offshore leader; two callouts' text
 *  overlapping); the fewest callouts in the row farther from their state (nearerRow); the most
 *  west-coast callouts (WEST_COAST) in the left margin; and the
 *  least leader over the map (the tiles on the tile grid, the frame on the outline), measured at
 *  full size, plus a quarter of its length off it and SM_CALLOUT.rowBias per callout in a row. The
 *  first such in the order left, right, top, bottom wins a tie. Within a margin callouts follow
 *  their states' order, unless that makes two of their leaders clash and another order does not.
 *  Where an outline still has a collision, its callouts are laid out again on a map just under
 *  SM_OUTLINE.minLabelScale, which draws no offshore labels, and that is kept if it has fewer.
 *  With no callouts the frame is the plain map's: full size and centred where the width allows,
 *  scaled to the width below that. */
export function layoutCallouts(labels: readonly StatemapLabel[], layout: StatemapLayout, width: number): CalloutLayout {
  const outline = layout === "outline";
  const natW = outline ? OUTLINE_VIEWBOX.width : SM_GRID_W;
  const natH = outline ? OUTLINE_VIEWBOX.height : SM_GRID_H;
  const plainK = Math.min(1, width / natW);
  if (!labels.length) {
    const k = plainK;
    const frame = { k, left: (width - natW * k) / 2, top: 0 };
    return { frame, map: { x0: frame.left, y0: 0, x1: frame.left + natW * k, y1: natH * k }, height: Math.ceil(natH * k), callouts: [] };
  }
  const { pad, gap, rowGap, lineHeight } = SM_CALLOUT;
  const cap = Math.min(SM_CALLOUT.maxWidth, Math.round(width * SM_CALLOUT.maxShare));
  const readable = outline ? SM_OUTLINE.minLabelScale : SM_CALLOUT.minTile / SM_GEOM.tile;

  type Scored = { lay: CalloutLayout; collisions: number; westOff: number; farRows: number; cost: number };
  const attempt = (assign: readonly CalloutSide[], kCap = Infinity): Scored | null => {
    const westOff = assign.filter((side, i) => side !== "left" && WEST_COAST.has(labels[i]!.state.abbr)).length;
    const farRows = assign.filter((side, i) => isRow(side) && side !== nearerRow(outline, labels[i]!.state.abbr)).length;
    const items = labels.map((label, i) => {
      const side = assign[i]!;
      const n = assign.filter((s) => s === side).length;
      const lines = wrapCallout(label.text, isRow(side) ? (width - rowGap * (n - 1)) / n : cap);
      return { label, side, lines, w: Math.max(...lines.map(calloutWidth)), h: lines.length * lineHeight };
    });
    const gutter = (side: CalloutSide): number => {
      const ws = items.filter((it) => it.side === side).map((it) => it.w);
      return ws.length ? Math.max(...ws) + pad : 0;
    };
    const gL = gutter("left");
    const gR = gutter("right");
    const beside = gL > 0 || gR > 0;
    const k = Math.min(kCap, beside ? Math.min(1, Math.max(1, width - gL - gR) / natW) : plainK);
    if (beside && k < readable) return null;
    const height = (side: CalloutSide): number => Math.max(0, ...items.filter((it) => it.side === side).map((it) => it.h));
    const top = height("top") > 0 ? height("top") + pad : 0;
    const frameAt = (kk: number): { frame: MapFrame; map: CalloutBox } => {
      const w = natW * kk;
      const centred = (width - w) / 2;
      const l = beside ? Math.min(Math.max(centred, gL), width - gR - w) : centred;
      return { frame: { k: kk, left: l, top }, map: { x0: l, y0: top, x1: l + w, y1: top + natH * kk } };
    };
    // A row callout's lane beside the column of offshore labels must fit inside the svg: where it
    // does not, the map narrows until it does (or until it drops its offshore labels).
    const laneOut = (kk: number): boolean => {
      const { frame: fr, map: mp } = frameAt(kk);
      return items.some((it) => {
        if (!isRow(it.side)) return false;
        const a = calloutAnchor(outline, it.label.state.abbr, fr, it.side, mp);
        return a.lane === true && a.x > width - 2;
      });
    };
    if (outline && kCap === Infinity && gR === 0 && laneOut(k)) {
      let lo = 0;
      let hi = k;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (laneOut(mid)) hi = mid;
        else lo = mid;
      }
      return attempt(assign, lo);
    }
    const { frame, map } = frameAt(k);
    const { left } = frame;
    const mapW = natW * k;
    const mapBottom = top + Math.ceil(natH * k);
    const belowTop = mapBottom + pad;
    const contentH = height("bottom") > 0 ? Math.ceil(belowTop + height("bottom")) : mapBottom;
    let svgH = contentH;

    type Item = (typeof items)[number];
    type Entry = { it: Item; a: CalloutAnchor };
    const end = (a: CalloutAnchor, side: CalloutSide): Pt =>
      side === "left" ? [a.x - a.hw, a.y] : side === "right" ? [a.x + a.hw, a.y] : side === "top" ? [a.x, a.y - a.hh] : [a.x, a.y + a.hh];
    const make = (e: Entry, box: CalloutBox, textX: number, textAnchor: PlacedCallout["textAnchor"], from: Pt): PlacedCallout => ({
      label: e.it.label, side: e.it.side, lines: e.it.lines, box, textX, textAnchor, from, to: end(e.a, e.it.side), dot: e.a.dot,
    });
    // The first order of a margin's callouts whose leaders do not meet, else its states' order.
    const settle = (entries: Entry[], place: (order: Entry[]) => PlacedCallout[]): PlacedCallout[] => {
      let first: PlacedCallout[] | null = null;
      for (const order of orders(entries)) {
        const placed = place(order);
        first ??= placed;
        if (placed.every((p, i) => placed.every((q, j) => j <= i || !leadersClash(p, q)))) return placed;
      }
      return first!;
    };
    const entries = (side: CalloutSide): Entry[] => items
      .filter((it) => it.side === side)
      .map((it) => ({ it, a: calloutAnchor(outline, it.label.state.abbr, frame, side, map) }))
      .sort((p, q) => (isRow(side) ? p.a.x - q.a.x : p.a.y - q.a.y));

    const callouts: PlacedCallout[] = [];
    for (const side of ["top", "bottom"] as const) {
      const row = entries(side);
      if (!row.length) continue;
      callouts.push(...settle(row, (order) => {
        const lefts = stackColumn(order.map((e) => ({ want: e.a.x, h: e.it.w })), rowGap, width);
        return order.map((e, i) => {
          const x0 = lefts[i]!;
          const y0 = side === "top" ? top - pad - e.it.h : belowTop;
          const box = { x0, y0, x1: x0 + e.it.w, y1: y0 + e.it.h };
          const fx = Math.min(Math.max(e.a.x, box.x0), box.x1);
          return make(e, box, x0 + e.it.w / 2, "middle", [fx, side === "top" ? box.y1 + 3 : box.y0 - 3]);
        });
      }));
    }
    for (const side of ["left", "right"] as const) {
      const column = entries(side);
      if (!column.length) continue;
      const stackH = column.reduce((sum, e) => sum + e.it.h, 0) + gap * (column.length - 1);
      svgH = Math.max(svgH, Math.ceil(stackH));
      const limit = Math.max(contentH, Math.ceil(stackH));
      const tx = side === "left" ? left - pad : left + mapW + pad;
      callouts.push(...settle(column, (order) => {
        const tops = stackColumn(order.map((e) => ({ want: e.a.y, h: e.it.h })), gap, limit);
        return order.map((e, i) => {
          const y0 = tops[i]!;
          const x0 = side === "left" ? tx - e.it.w : tx;
          const box = { x0, y0, x1: x0 + e.it.w, y1: y0 + e.it.h };
          // Level with the state where the text's lines reach its height.
          const fy = Math.min(Math.max(e.a.y, y0 + lineHeight / 2), box.y1 - lineHeight / 2);
          return make(e, box, tx, side === "left" ? "end" : "start", [side === "left" ? tx + 3 : tx - 3, fy]);
        });
      }));
    }

    // Obstacles the map draws: the offshore labels and their leaders.
    const marks = outline ? offshoreMarks(frame) : [];
    // What a leader runs over: on the tile grid its tiles (not the grid's empty cells), on the
    // outline its frame.
    const pitch = (SM_GEOM.tile + SM_GEOM.gap) * k;
    const ground: CalloutBox[] = outline ? [map] : Object.values(STATE_TILES).map((s) => ({
      x0: left + s.col * pitch, y0: top + s.row * pitch, x1: left + s.col * pitch + SM_GEOM.tile * k, y1: top + s.row * pitch + SM_GEOM.tile * k,
    }));
    let collisions = 0;
    let cost = 0;
    callouts.forEach((p, i) => {
      const len = Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1]);
      const over = ground.reduce((sum, b) => sum + lengthInside(p.from, p.to, b), 0);
      cost += (over + (len - over) / 4) / k + (isRow(p.side) ? SM_CALLOUT.rowBias : 0);
      if (p.box.x0 < -0.5 || p.box.x1 > width + 0.5) collisions++;
      callouts.forEach((q, j) => {
        if (j === i) return;
        if (j > i && leadersClash(p, q)) collisions++;
        if (j > i && overlaps(p.box, q.box)) collisions++;
        if (lengthInside(p.from, p.to, q.box) > 0.01) collisions++;
      });
      for (const m of marks) {
        if (lengthInside(p.from, p.to, m.box) > 0.01) collisions++;
        if (m.abbr !== p.label.state.abbr && segmentsMeet(p.from, p.to, m.p, m.q)) collisions++;
      }
    });
    return { lay: { frame, map, height: svgH, callouts }, collisions, westOff, farRows, cost };
  };

  const better = (got: Scored | null, than: Scored | null): boolean => got != null && (than == null
    || got.collisions < than.collisions || (got.collisions === than.collisions
      && (got.farRows < than.farRows || (got.farRows === than.farRows
        && (got.westOff < than.westOff || (got.westOff === than.westOff && got.cost < than.cost))))));
  const search = (kCap: number): Scored => {
    let best: Scored | null = null;
    for (let code = 0; code < SIDES.length ** labels.length; code++) {
      const assign = labels.map((_, i) => SIDES[Math.floor(code / SIDES.length ** i) % SIDES.length]!);
      const got = attempt(assign, kCap);
      if (better(got, best)) best = got;
    }
    // Every choice of rows keeps a map no larger than the plain one, so one is always readable.
    return best!;
  };
  const best = search(Infinity);
  // Where the Atlantic labels leave no arrangement free of collisions, the outline is drawn just
  // under the size at which it drops them, its callouts in rows.
  if (outline && best.collisions > 0 && best.lay.frame.k >= SM_OUTLINE.minLabelScale) {
    const small = search(SM_OUTLINE.minLabelScale * (1 - 1e-9));
    if (small.collisions < best.collisions) return small.lay;
  }
  return best.lay;
}

/** renderStatemap, with the model it drew (the live mount and the export draw the legend and wire
 *  the hover from it) and its layout (the export sizes its frame to it). */
export function drawStatemap(
  spec: ChartSpec, rows: TidyRow[], opts: RenderStatemapOptions,
): { svg: SVGSVGElement; model: StatemapModel; layout: CalloutLayout } {
  const doc = opts.document ?? document;
  const model = statemapModel(spec, rows);
  const width = Math.max(1, opts.width);
  const outline = model.layout === "outline";
  // The callouts' margins come first: side margins narrow the map, a row above moves it down.
  const lay = layoutCallouts(model.labels, model.layout, width);
  const { k, left, top } = lay.frame;

  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] => {
    const n = doc.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
    for (const [a, v] of Object.entries(attrs)) n.setAttribute(a, String(v));
    return n;
  };
  const text = (x: number, y: number, s: string, attrs: Record<string, string | number>): SVGTextElement => {
    const t = el("text", { x: r2(x), y: r2(y), ...attrs });
    t.textContent = s;
    return t;
  };
  // role="group", not "img": an img's children are presentational, which would hide each state's own
  // label from assistive technology.
  const svg = el("svg", {
    class: STATEMAP_CLASS, width, height: lay.height, viewBox: `0 0 ${width} ${lay.height}`, "font-family": TBL.font,
    ...(opts.medium === "html" ? { role: "group" } : {}),
    ...(spec.title ? { "aria-label": resolveTitleText(spec, opts.selections) } : {}),
  });
  const stateGroup = (s: StatemapStateInfo): SVGGElement => el("g", {
    class: STATEMAP_STATE_CLASS, "data-state": s.abbr,
    ...(opts.medium === "html" ? { tabindex: 0, role: "img", "aria-label": stateLabel(s) } : {}),
  });

  if (!outline) {
    const tile = SM_GEOM.tile * k;
    const pitch = (SM_GEOM.tile + SM_GEOM.gap) * k;
    const fontSize = r2(SM_GEOM.fontSize * k);
    for (const s of model.states) {
      const x = r2(left + s.col * pitch);
      const y = r2(top + s.row * pitch);
      const g = stateGroup(s);
      // A no-data tile's 1px dashed outline sits inside the tile: inset by half its stroke.
      const inset = s.noData ? 0.5 : 0;
      g.append(el("rect", {
        class: STATEMAP_TILE_CLASS, x: r2(x + inset), y: r2(y + inset), width: r2(tile - 2 * inset), height: r2(tile - 2 * inset),
        rx: r2(SM_GEOM.radius * k), fill: s.fill,
        ...(s.noData ? { stroke: model.scale.noData.stroke, "stroke-width": 1, "stroke-dasharray": NO_DATA_DASH } : {}),
      }));
      g.append(text(x + tile / 2, y + tile / 2 + CAP_CENTRE * fontSize, s.abbr, {
        "text-anchor": "middle", "font-size": fontSize, "font-weight": SM_GEOM.fontWeight, fill: s.ink, "aria-hidden": "true",
        "pointer-events": "none",
      }));
      svg.append(g);
    }
  } else {
    const at = (p: readonly [number, number]): [number, number] => [left + p[0] * k, top + p[1] * k];
    const labelled = k >= SM_OUTLINE.minLabelScale;
    const fs = SM_OUTLINE.fontSize;
    const offshore = offshoreLabels(lay.frame);
    const dc = at(STATE_CENTROIDS.DC!);
    const overlay: SVGElement[] = [];
    const noDataDashes: SVGElement[] = [];
    const abbrs: SVGElement[] = [];
    const proxies: SVGElement[] = [];
    const leaderTo = (lx: number, ly: number, tx: number, ty: number, stopShort: number): SVGLineElement | null => {
      const dx = tx - lx;
      const dy = ty - ly;
      const len = Math.hypot(dx, dy);
      if (len <= stopShort) return null;
      const f = (len - stopShort) / len;
      return el("line", {
        x1: r2(lx), y1: r2(ly), x2: r2(lx + dx * f), y2: r2(ly + dy * f), stroke: TBL.color.axisStroke, "stroke-width": 0.75,
        "aria-hidden": "true", "pointer-events": "none",
      });
    };
    for (const s of model.states) {
      const g = stateGroup(s);
      const isDc = s.abbr === "DC";
      if (isDc) {
        // DC's circle draws in its place in the focus order and again over the states drawn after
        // it (Maryland, Virginia), which would otherwise cover most of it: the copy on top is the
        // one the pointer reaches, so it is DC's pointer target.
        const dot = (extra: Record<string, string | number>): SVGCircleElement => el("circle", {
          cx: r2(dc[0]), cy: r2(dc[1]), r: SM_OUTLINE.dcRadius, fill: s.fill,
          ...(s.noData
            ? { stroke: model.scale.noData.stroke, "stroke-width": 1, "stroke-dasharray": NO_DATA_DASH }
            : { stroke: "#FFFFFF", "stroke-width": SM_OUTLINE.border }),
          ...extra,
        });
        g.append(dot({ class: STATEMAP_DOT_CLASS }));
        overlay.push(dot({ class: STATEMAP_PROXY_CLASS, "data-state": s.abbr, "aria-hidden": "true" }));
      } else {
        g.append(el("path", {
          class: STATEMAP_PATH_CLASS, d: placePath(STATE_PATHS[s.abbr]!, k, left, top), fill: s.fill,
          stroke: "#FFFFFF", "stroke-width": SM_OUTLINE.border, "stroke-linejoin": "round",
        }));
        if (s.noData) {
          noDataDashes.push(el("path", {
            "data-state": s.abbr, d: placePath(STATE_PATHS[s.abbr]!, k, left, top), fill: "none", stroke: model.scale.noData.stroke, "stroke-width": 1,
            "stroke-dasharray": NO_DATA_DASH, "stroke-linejoin": "round", "aria-hidden": "true", "pointer-events": "none",
          }));
        }
      }
      const centroid = at(STATE_CENTROIDS[s.abbr]!);
      const off = offshore.get(s.abbr);
      if (off) {
        // An offshore label, its leader to the state, and a box over the label, drawn over every
        // state, so pointing at the label points at the state.
        const [lx, ly] = off;
        const line = leaderTo(lx - 3, ly, centroid[0], centroid[1], isDc ? SM_OUTLINE.dcRadius + 1 : 0);
        if (line) {
          line.setAttribute("data-state", s.abbr);
          overlay.push(line);
        }
        overlay.push(text(lx, ly + CAP_CENTRE * fs, s.abbr, {
          "data-state": s.abbr, "font-size": fs, "font-weight": SM_OUTLINE.fontWeight, fill: TBL.color.heading, "aria-hidden": "true", "pointer-events": "none",
        }));
        proxies.push(el("rect", {
          class: STATEMAP_PROXY_CLASS, "data-state": s.abbr, x: r2(lx - 2), y: r2(ly - fs / 2 - 1), width: r2(abbrW(s.abbr) + 4), height: fs + 2,
          fill: "none", "pointer-events": "all", "aria-hidden": "true",
        }));
      } else if (labelled && !isDc) {
        const nudge = OUTLINE_LABEL_NUDGE[s.abbr] ?? [0, 0];
        const [cx, cy] = STATE_CENTROIDS[s.abbr]!;
        // White ink is for a dark fill: off the state's shape it would be white on the white page. The
        // other inks (black, the no-data grey) read there too, and stay.
        const lost = s.ink === tokens.structural.background && !abbrOnState(s.abbr, cx + nudge[0], cy + nudge[1], k);
        const ink = lost ? TBL.color.heading : s.ink;
        abbrs.push(text(centroid[0] + nudge[0] * k, centroid[1] + nudge[1] * k + CAP_CENTRE * fs, s.abbr, {
          "data-state": s.abbr, "text-anchor": "middle", "font-size": fs, "font-weight": SM_OUTLINE.fontWeight, fill: ink, "aria-hidden": "true",
          "pointer-events": "none",
        }));
      }
      svg.append(g);
    }
    // Over every state: the no-data dashes (a later neighbour's white border would cut them), DC's
    // circle and the offshore labels, the abbreviations, then the offshore labels' pointer boxes.
    // Each names its state on `data-state`, so the legend's linked hover dims it with its state.
    for (const n of [...noDataDashes, ...overlay, ...abbrs, ...proxies]) svg.append(n);
  }

  // The callouts, last, over the map. Never a pointer target: a pointer passing over one reaches
  // the state beneath.
  const quiet = { "aria-hidden": "true", "pointer-events": "none" } as const;
  for (const c of lay.callouts) {
    const g = el("g", { class: STATEMAP_CALLOUT_CLASS, "data-state": c.label.state.abbr, "pointer-events": "none" });
    g.append(el("line", {
      x1: r2(c.from[0]), y1: r2(c.from[1]), x2: r2(c.to[0]), y2: r2(c.to[1]), stroke: TBL.color.heading, "stroke-width": 1, ...quiet,
    }));
    if (c.dot) {
      g.append(el("circle", {
        cx: r2(c.to[0]), cy: r2(c.to[1]), r: SM_CALLOUT.dotRadius, fill: TBL.color.heading, stroke: "#FFFFFF", "stroke-width": 1, ...quiet,
      }));
    }
    const t = el("text", {
      "text-anchor": c.textAnchor, "font-size": SM_CALLOUT.fontSize, "font-weight": SM_CALLOUT.fontWeight,
      fill: TBL.color.heading, stroke: "#FFFFFF", "stroke-width": 3, "paint-order": "stroke", "pointer-events": "none",
    });
    c.lines.forEach((line, j) => {
      const span = el("tspan", { x: r2(c.textX), y: r2(c.box.y0 + (j + 0.5) * SM_CALLOUT.lineHeight + CAP_CENTRE * SM_CALLOUT.fontSize) });
      span.textContent = line;
      t.append(span);
    });
    g.append(t);
    svg.append(g);
  }
  // Last, as on every chart type: nothing below touches the SVG.
  if (opts.hooks?.afterRender) opts.hooks.afterRender(svg, { phase: opts.phase ?? "live" });
  return { svg, model, layout: lay };
}

/** What a drawn map occupies across its svg, px: the map's frame (the tile grid's, whose first and
 *  last columns hold Alaska and Maine; the outline's) and its callouts' text. The PNG export sizes
 *  its frame to this (export-png.ts buildStatemapExportSvg). */
export function statemapExtent(lay: CalloutLayout): { x0: number; x1: number } {
  return {
    x0: Math.min(lay.map.x0, ...lay.callouts.map((c) => c.box.x0)),
    x1: Math.max(lay.map.x1, ...lay.callouts.map((c) => c.box.x1)),
  };
}

/** The map's ring colour, for the hovered or focused state (statemap-hover.ts). */
export const STATEMAP_RING = tokens.structural.text_heading;
