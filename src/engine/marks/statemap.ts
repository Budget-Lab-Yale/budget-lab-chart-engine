// chartType: statemap — the 50 states and DC, each filled by the colour scale (color-scale.ts) from
// its row's value. `map.layout: tiles` (the default) draws one equal tile per state on the Data
// Book's 12 x 8 grid (assets/us-states-tiles.ts), with its abbreviation in the fill's ink;
// `map.layout: outline` draws the states' outlines (assets/us-states-outline.ts) scaled to the
// width. `map.labels` adds up to three callouts, on either layout (statemap-callouts.ts). Drawn as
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
import { STATE_CENTROIDS, STATE_PATHS } from "../assets/us-states-outline";
import { abbrCentre } from "./statemap-callouts";
import { layoutCallouts } from "./statemap-offsets";
import {
  CAP_CENTRE, SM_CALLOUT, SM_GEOM, SM_GRID_H, SM_GRID_W, SM_OUTLINE, abbrW, offshoreLabels, ringsOf,
  type CalloutBox, type CalloutLayout, type Pt, type StatemapLayout,
} from "./statemap-geometry";
import { formatValue, hoverValueFormat } from "../live/hover-options";
import { valueAxisFormat } from "../number-words";
import { resolveValueAffixes } from "../util";
import { ownValue } from "../../spec/own-key";
import { filterRowsBySelections, resolveTitleText } from "../../spec/title";
import { INNER_W } from "../../embed/figure-chrome";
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
/** The white plate under a callout's text that its author moved onto the map. It names no state, so the
 *  legend's hover does not dim it: the text on it must stay readable. */
export const STATEMAP_PLATE_CLASS = "statemap-callout-plate";
/** The white casing under a callout's leader and end dot. It names no state, so the legend's hover does
 *  not dim it. */
export const STATEMAP_CASING_CLASS = "statemap-callout-casing";
/** The white round a callout's leader and dot, px each side: what the 3px stroke round its text shows. */
const CASING = 1.5;

/** The no-data tile's dashed outline: the legend's no-data swatch's dash. */
export { NO_DATA_DASH };
export { layoutCallouts } from "./statemap-offsets";
export {
  OUTLINE_LABEL_NUDGE, OUTLINE_OFFSHORE, SM_CALLOUT, SM_GEOM, SM_GRID_H, SM_GRID_W, SM_OUTLINE,
  type CalloutBox, type CalloutLayout, type CalloutOffsets, type CalloutSide, type MapFrame, type PlacedCallout, type StatemapLayout,
} from "./statemap-geometry";

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** `map.layout`, default `tiles`. */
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
  /** Its entry's index in `map.labels`. */
  entry: number;
  /** Its entry's `dx` and `dy`, px: right and UP. */
  dx?: number;
  dy?: number;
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
  for (const [i, entry] of entries.slice(0, 3).entries()) {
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
    out.push({
      state: s, text: filled, entry: i,
      ...(entry.dx !== undefined ? { dx: entry.dx } : {}), ...(entry.dy !== undefined ? { dy: entry.dy } : {}),
    });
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
 *  of them. `map.labels` callouts come last (layoutCallouts). */
export function renderStatemap(spec: ChartSpec, rows: TidyRow[], opts: RenderStatemapOptions): SVGSVGElement {
  return drawStatemap(spec, rows, opts).svg;
}

/** Scale an outline path's absolute M/L coordinates by `k` and move the frame's corner to (left, top). */
const placePath = (d: string, k: number, left: number, top: number): string =>
  d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${r2(left + Number(x) * k)},${r2(top + Number(y) * k)}`);

/** The area of polygon `ring` inside `b`, signed by the ring's winding (so a hole subtracts):
 *  Sutherland-Hodgman, one box edge at a time. */
function clippedArea(ring: readonly Pt[], b: CalloutBox): number {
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
  return Math.abs(ringsOf(abbr).reduce((sum, ring) => sum + clippedArea(ring, box), 0)) >= 2 * hw * hh;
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
  // The callouts come first: room kept beside the map narrows it, a text above it moves it down.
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
        const [cx, cy] = abbrCentre(s.abbr, lay.frame);
        // White ink is for a dark fill: off the state's shape it would be white on the white page. The
        // other inks (black, the no-data grey) read there too, and stay.
        const lost = s.ink === tokens.structural.background && !abbrOnState(s.abbr, (cx - left) / k, (cy - top) / k, k);
        const ink = lost ? TBL.color.heading : s.ink;
        abbrs.push(text(cx, cy + CAP_CENTRE * fs, s.abbr, {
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
  // Every plate goes under every callout.
  for (const { box: b } of lay.offsets?.plates ?? []) {
    svg.append(el("rect", {
      class: STATEMAP_PLATE_CLASS, x: r2(b.x0), y: r2(b.y0), width: r2(b.x1 - b.x0), height: r2(b.y1 - b.y0), fill: "#FFFFFF", ...quiet,
    }));
  }
  // Then every leader's casing, under every callout, so that none cuts another's leader or text. It is
  // paint only: placement does not know of it. The line has no caps: one would run on over DC's circle
  // or an Atlantic label, where a leader with no dot ends.
  for (const c of lay.callouts) {
    if (c.bare) continue;
    const g = el("g", { class: STATEMAP_CASING_CLASS, ...quiet });
    g.append(el("line", {
      x1: r2(c.from[0]), y1: r2(c.from[1]), x2: r2(c.to[0]), y2: r2(c.to[1]), stroke: "#FFFFFF", "stroke-width": 1 + 2 * CASING, ...quiet,
    }));
    // The dot shows dark to half its own white stroke short of its radius.
    if (c.dot) g.append(el("circle", { cx: r2(c.to[0]), cy: r2(c.to[1]), r: SM_CALLOUT.dotRadius - 0.5 + CASING, fill: "#FFFFFF", ...quiet }));
    svg.append(g);
  }
  for (const c of lay.callouts) {
    const g = el("g", { class: STATEMAP_CALLOUT_CLASS, "data-state": c.label.state.abbr, "pointer-events": "none" });
    if (!c.bare) {
      g.append(el("line", {
        x1: r2(c.from[0]), y1: r2(c.from[1]), x2: r2(c.to[0]), y2: r2(c.to[1]), stroke: TBL.color.heading, "stroke-width": 1, ...quiet,
      }));
    }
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

/** Non-fatal warnings about `dx` and `dy` (`tbl-chart validate`), for the map as the default PNG export
 *  draws it: its width, and the title selectors' default options. The card is drawn at any width, and a
 *  callout that fits at one may not at another, so this is one width's answer, not every width's. */
export function statemapWarnings(spec: ChartSpec, rows: TidyRow[], width: number = INNER_W): string[] {
  if (!spec.map?.labels?.some((l) => l.dx || l.dy)) return [];
  const model = statemapModel(spec, filterRowsBySelections(spec, rows, {}));
  const { offsets } = layoutCallouts(model.labels, model.layout, width);
  if (!offsets) return [];
  const name = (l: StatemapLabel): string => `map.labels[${l.entry}] (${JSON.stringify(l.text)})`;
  const at = `at ${width}px wide,`;
  return [
    ...offsets.held.map((h) => `${name(h.label)}: ${at} its dx puts the text ${Math.round(h.by)}px past the chart's edge, and the map cannot be narrowed enough to make room; the text is held at the edge`),
    ...offsets.plates.map((p) => `${name(p.label)}: ${at} the text lies over the map, so it is drawn on a white plate${p.names.length ? `, which covers the name of ${p.names.join(", ")}` : ""}`),
    ...offsets.covers.map(([a, b]) => `${name(a)}: ${at} its dx and dy put the text on the text of ${name(b)}`),
  ];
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
