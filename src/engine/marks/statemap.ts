// chartType: statemap — the 50 states and DC, each filled by the colour scale (color-scale.ts) from
// its row's value. `map.layout: tiles` (the default) draws one equal tile per state on the Data
// Book's 12 x 8 grid (assets/us-states-tiles.ts), with its abbreviation in the fill's ink;
// `map.layout: outline` draws the states' outlines (assets/us-states-outline.ts) scaled to the
// width. `map.labels` adds up to three callouts beside or below the map, on either layout. Drawn as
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
 *  white halo, a 1px leader). Each sits beside the map on the side its state is on, its text at
 *  most `maxWidth` px (and `maxShare` of the chart's width) before it wraps, `pad` px clear of the
 *  map; stacked callouts are `gap` px apart. The leader ends in a `dotRadius` dot on the state.
 *  Where room beside the map would shrink it below its readable size (tiles under `minTile` px;
 *  an outline under SM_OUTLINE.minLabelScale, where it loses its abbreviations), the callouts go in
 *  a row `pad` px below the full-width map instead, `rowGap` px apart. */
export const SM_CALLOUT = {
  fontSize: TBL.size.annotation, fontWeight: 600, lineHeight: 13, gap: 6, pad: 14, maxWidth: 140, maxShare: 0.2,
  dotRadius: 2.5, minTile: 28, rowGap: 12,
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
  const text = spec.tooltip_text_column;

  const states = US_STATES.map((s): StatemapStateInfo => {
    const datum = byState.get(s.abbr) ?? null;
    const value = valueOf(s);
    const paint = value != null ? scale.color(value) : null;
    const own = cell(datum, text);
    const tile = STATE_TILES[s.abbr]!;
    return {
      abbr: s.abbr,
      name: s.name,
      row: tile.row,
      col: tile.col,
      at: layout === "outline" ? STATE_CENTROIDS[s.abbr]! : [tile.col, tile.row],
      value,
      valueText: value == null ? NO_DATA_LABEL : own.trim() !== "" ? own : hoverFmt(value),
      note: cell(datum, cols.note).trim(),
      datum,
      fill: paint?.fill ?? scale.noData.fill,
      ink: paint?.ink ?? scale.noData.ink,
      noData: paint == null,
    };
  }).sort(layout === "outline" ? byName : (a, b) => a.row - b.row || a.col - b.col);

  return {
    layout,
    states,
    labels: statemapLabels(spec.map?.labels ?? [], states, hoverFmt),
    scale,
    hasNoData: states.some((s) => s.noData),
    legendFormat: (v, d) => formatValue(v, affixes, d, group),
    legendDecimals: spec.value_format?.decimals ?? 0,
  };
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
 *  of them. `map.labels` callouts come last, beside or below the map. */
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

/** Spread boxes (`want`: the centre each wants, `h`: its height) down a column so none overlaps
 *  the next by less than `gap`, then back up from `limit`, then down from 0: their tops, in order. */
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

/** Scale an outline path's absolute M/L coordinates by `k` and shift them right by `left`. */
const placePath = (d: string, k: number, left: number): string =>
  d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${r2(left + Number(x) * k)},${r2(Number(y) * k)}`);

/** renderStatemap, with the model it drew: the live mount and the export draw the legend and wire
 *  the hover from it. */
export function drawStatemap(spec: ChartSpec, rows: TidyRow[], opts: RenderStatemapOptions): { svg: SVGSVGElement; model: StatemapModel } {
  const doc = opts.document ?? document;
  const model = statemapModel(spec, rows);
  const width = Math.max(1, opts.width);
  const outline = model.layout === "outline";
  const natW = outline ? OUTLINE_VIEWBOX.width : SM_GRID_W;
  const natH = outline ? OUTLINE_VIEWBOX.height : SM_GRID_H;

  // The callouts' sides and widths come first: a callout too wide for the margin a full-size,
  // centred map leaves takes a gutter of its own, and the map scales to what remains.
  const cap = Math.min(SM_CALLOUT.maxWidth, Math.round(width * SM_CALLOUT.maxShare));
  const natX = (s: StatemapStateInfo): number => (outline ? STATE_CENTROIDS[s.abbr]![0] : s.col * (SM_GEOM.tile + SM_GEOM.gap) + SM_GEOM.tile / 2);
  const callouts = model.labels.map((l) => {
    const lines = wrapCallout(l.text, cap);
    return { ...l, lines, w: Math.max(...lines.map(calloutWidth)), side: natX(l.state) < natW / 2 ? "left" as const : "right" as const };
  });
  const need = (side: "left" | "right"): number => {
    const ws = callouts.filter((c) => c.side === side).map((c) => c.w);
    return ws.length ? Math.max(...ws) + SM_CALLOUT.pad : 0;
  };
  const fitsBeside = natW + 2 * Math.max(need("left"), need("right")) <= width;
  // Gutters that would shrink the map past its readable size send the callouts below it.
  const readable = outline ? SM_OUTLINE.minLabelScale : SM_CALLOUT.minTile / SM_GEOM.tile;
  const below = callouts.length > 0 && !fitsBeside && Math.min(1, Math.max(1, width - need("left") - need("right")) / natW) < readable;
  const gutterL = fitsBeside || below ? 0 : need("left");
  const gutterR = fitsBeside || below ? 0 : need("right");
  const area = Math.max(1, width - gutterL - gutterR);
  const k = Math.min(1, area / natW);
  const left = gutterL + (area - natW * k) / 2;
  const mapH = Math.ceil(natH * k);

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
    class: STATEMAP_CLASS, width, height: mapH, viewBox: `0 0 ${width} ${mapH}`, "font-family": TBL.font,
    ...(opts.medium === "html" ? { role: "group" } : {}),
    ...(spec.title ? { "aria-label": resolveTitleText(spec, opts.selections) } : {}),
  });
  const stateGroup = (s: StatemapStateInfo): SVGGElement => el("g", {
    class: STATEMAP_STATE_CLASS, "data-state": s.abbr,
    ...(opts.medium === "html" ? { tabindex: 0, role: "img", "aria-label": stateLabel(s) } : {}),
  });
  /** Where a callout's leader ends on each state, px: `hw` / `hh` px to the side of or below
   *  (cx, cy), clear of the state's abbreviation, as the callout is beside or below the map. */
  const anchors = new Map<string, { cx: number; cy: number; hw: number; hh: number; dot: boolean }>();

  if (!outline) {
    const tile = SM_GEOM.tile * k;
    const pitch = (SM_GEOM.tile + SM_GEOM.gap) * k;
    const fontSize = r2(SM_GEOM.fontSize * k);
    for (const s of model.states) {
      const x = r2(left + s.col * pitch);
      const y = r2(s.row * pitch);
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
      // A callout ends beside (or below) the abbreviation, 5px (at full size) in from the tile's edge.
      const reach = tile / 2 - 5 * k;
      anchors.set(s.abbr, { cx: x + tile / 2, cy: y + tile / 2, hw: reach, hh: reach, dot: true });
    }
  } else {
    const at = (p: readonly [number, number]): [number, number] => [left + p[0] * k, p[1] * k];
    const labelled = k >= SM_OUTLINE.minLabelScale;
    const fs = SM_OUTLINE.fontSize;
    const offshore = new Map<string, [number, number]>();
    for (const col of OUTLINE_OFFSHORE) {
      const [x0, y0] = at([col.x, col.y]);
      col.states.forEach((a, i) => offshore.set(a, [x0, y0 + i * SM_OUTLINE.offshorePitch]));
    }
    const abbrW = (a: string): number => measuredLabelWidth(a, fs);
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
          class: STATEMAP_PATH_CLASS, d: placePath(STATE_PATHS[s.abbr]!, k, left), fill: s.fill,
          stroke: "#FFFFFF", "stroke-width": SM_OUTLINE.border, "stroke-linejoin": "round",
        }));
        if (s.noData) {
          noDataDashes.push(el("path", {
            "data-state": s.abbr, d: placePath(STATE_PATHS[s.abbr]!, k, left), fill: "none", stroke: model.scale.noData.stroke, "stroke-width": 1,
            "stroke-dasharray": NO_DATA_DASH, "stroke-linejoin": "round", "aria-hidden": "true", "pointer-events": "none",
          }));
        }
      }
      const centroid = at(STATE_CENTROIDS[s.abbr]!);
      const off = offshore.get(s.abbr);
      if (labelled && off) {
        // An offshore label, its leader to the state, and a box over the label, drawn over every
        // state, so pointing at the label points at the state.
        const [lx, ly] = off;
        const w = abbrW(s.abbr);
        const line = leaderTo(lx - 3, ly, centroid[0], centroid[1], isDc ? SM_OUTLINE.dcRadius + 1 : 0);
        if (line) {
          line.setAttribute("data-state", s.abbr);
          overlay.push(line);
        }
        overlay.push(text(lx, ly + CAP_CENTRE * fs, s.abbr, {
          "data-state": s.abbr, "font-size": fs, "font-weight": SM_OUTLINE.fontWeight, fill: TBL.color.heading, "aria-hidden": "true", "pointer-events": "none",
        }));
        proxies.push(el("rect", {
          class: STATEMAP_PROXY_CLASS, "data-state": s.abbr, x: r2(lx - 2), y: r2(ly - fs / 2 - 1), width: r2(w + 4), height: fs + 2,
          fill: "none", "pointer-events": "all", "aria-hidden": "true",
        }));
        anchors.set(s.abbr, { cx: centroid[0], cy: centroid[1], hw: 0, hh: 0, dot: !isDc });
      } else if (labelled && !isDc) {
        const nudge = OUTLINE_LABEL_NUDGE[s.abbr] ?? [0, 0];
        const [px, py] = [centroid[0] + nudge[0] * k, centroid[1] + nudge[1] * k];
        abbrs.push(text(px, py + CAP_CENTRE * fs, s.abbr, {
          "data-state": s.abbr, "text-anchor": "middle", "font-size": fs, "font-weight": SM_OUTLINE.fontWeight, fill: s.ink, "aria-hidden": "true",
          "pointer-events": "none",
        }));
        anchors.set(s.abbr, { cx: px, cy: py, hw: abbrW(s.abbr) / 2 + 5, hh: fs / 2 + 4, dot: true });
      } else {
        anchors.set(s.abbr, { cx: centroid[0], cy: centroid[1], hw: 0, hh: 0, dot: !isDc });
      }
      svg.append(g);
    }
    // Over every state: the no-data dashes (a later neighbour's white border would cut them), DC's
    // circle and the offshore labels, the abbreviations, then the offshore labels' pointer boxes.
    // Each names its state on `data-state`, so the legend's linked hover dims it with its state.
    for (const n of [...noDataDashes, ...overlay, ...abbrs, ...proxies]) svg.append(n);
  }

  // The callouts: stacked down each side from their states' heights, or in a row below the map.
  // Never a pointer target: a pointer passing over one reaches the state beneath.
  if (callouts.length) {
    const quiet = { "aria-hidden": "true", "pointer-events": "none" } as const;
    const drawCallout = (c: (typeof callouts)[number], lines: string[], top: number, tx: number,
      anchor: "start" | "middle" | "end", from: [number, number], to: [number, number], dot: boolean): void => {
      const g = el("g", { class: STATEMAP_CALLOUT_CLASS, "data-state": c.state.abbr, "pointer-events": "none" });
      g.append(el("line", {
        x1: r2(from[0]), y1: r2(from[1]), x2: r2(to[0]), y2: r2(to[1]), stroke: TBL.color.heading, "stroke-width": 1, ...quiet,
      }));
      if (dot) {
        g.append(el("circle", {
          cx: r2(to[0]), cy: r2(to[1]), r: SM_CALLOUT.dotRadius, fill: TBL.color.heading, stroke: "#FFFFFF", "stroke-width": 1, ...quiet,
        }));
      }
      const t = el("text", {
        "text-anchor": anchor, "font-size": SM_CALLOUT.fontSize, "font-weight": SM_CALLOUT.fontWeight,
        fill: TBL.color.heading, stroke: "#FFFFFF", "stroke-width": 3, "paint-order": "stroke", "pointer-events": "none",
      });
      lines.forEach((line, j) => {
        const span = el("tspan", { x: r2(tx), y: r2(top + (j + 0.5) * SM_CALLOUT.lineHeight + CAP_CENTRE * SM_CALLOUT.fontSize) });
        span.textContent = line;
        t.append(span);
      });
      g.append(t);
      svg.append(g);
    };
    let height = mapH;
    if (below) {
      // Left to right as their states are, each centred in an equal share of the width and wrapped
      // to it, with its leader up to its state: ordered so, no two leaders cross.
      const row = callouts.map((c) => ({ c, a: anchors.get(c.state.abbr)! })).sort((p, q) => p.a.cx - q.a.cx);
      const share = (width - SM_CALLOUT.rowGap * (row.length - 1)) / row.length;
      const top = mapH + SM_CALLOUT.pad;
      let rowH = 0;
      row.forEach(({ c, a }, i) => {
        const lines = wrapCallout(c.text, share);
        rowH = Math.max(rowH, lines.length * SM_CALLOUT.lineHeight);
        const tx = i * (share + SM_CALLOUT.rowGap) + share / 2;
        drawCallout(c, lines, top, tx, "middle", [tx, top - 3], [a.cx, a.cy + a.hh], a.dot);
      });
      height = Math.ceil(top + rowH);
    } else {
      const mapLeft = left;
      const mapRight = left + natW * k;
      for (const side of ["left", "right"] as const) {
        const column = callouts
          .filter((c) => c.side === side)
          .map((c) => ({ c, a: anchors.get(c.state.abbr)!, h: c.lines.length * SM_CALLOUT.lineHeight }))
          .sort((p, q) => p.a.cy - q.a.cy);
        if (!column.length) continue;
        const stackH = column.reduce((sum, p) => sum + p.h, 0) + SM_CALLOUT.gap * (column.length - 1);
        height = Math.max(height, Math.ceil(stackH));
        const tops = stackColumn(column.map((p) => ({ want: p.a.cy, h: p.h })), SM_CALLOUT.gap, Math.max(mapH, Math.ceil(stackH)));
        column.forEach(({ c, a, h }, i) => {
          const top = tops[i]!;
          const tx = side === "left" ? mapLeft - SM_CALLOUT.pad : mapRight + SM_CALLOUT.pad;
          // The leader leaves 3px clear of the text's edge facing the map and ends on the state.
          const to: [number, number] = [side === "left" ? a.cx - a.hw : a.cx + a.hw, a.cy];
          drawCallout(c, c.lines, top, tx, side === "left" ? "end" : "start", [side === "left" ? tx + 3 : tx - 3, top + h / 2], to, a.dot);
        });
      }
    }
    if (height !== mapH) {
      svg.setAttribute("height", String(height));
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    }
  }
  // Last, as on every chart type: nothing below touches the SVG.
  if (opts.hooks?.afterRender) opts.hooks.afterRender(svg, { phase: opts.phase ?? "live" });
  return { svg, model };
}

/** The map's ring colour, for the hovered or focused state (statemap-hover.ts). */
export const STATEMAP_RING = tokens.structural.text_heading;
