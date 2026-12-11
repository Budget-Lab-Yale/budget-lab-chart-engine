// The legend for a `color_scale` (CONFIG-SPEC "Colour scale"): one swatch per class with its range,
// or a gradient bar for a continuous scale, and an optional dashed "no data" swatch.
//
// A PAIR, like `legendRowMarkup` / `legendRowMarkupSvg` in icon.ts: `scaleLegendHtml` for the live
// page, `scaleLegendSvg` for the PNG export, which re-renders from the spec and cannot take HTML
// (nodes injected into an SVG land in the XHTML namespace and do not rasterise). Both draw from one
// `legendModel` (labels, their precision, and where a bar's labels sit), so they cannot list or
// place different things.
import type { ColorScale } from "./color-scale";
import { ICON_BOX, iconSvgElement, iconSvgGroup, type IconSpec } from "./icon";
import { TBL } from "./theme";
import { timelineTextWidth } from "./timeline-text";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The continuous bar. */
const BAR_W = 200;
const BAR_H = 10;
/** Gradient stops sampled along the bar. The scale blends in CIELAB through every tonal tier, and
 *  the renderer blends between stops in sRGB, so the bar has to carry many stops to show the fills
 *  the map draws. 25 (24 steps) lands a stop on each of a sequential scale's seven tiers (every
 *  fourth) and on a diverging scale's midpoint (the twelfth). */
const BAR_STOPS = 25;
/** The least space between two labels under the bar. */
const BAR_LABEL_GAP = 8;

/** The export legend's metrics (export-png.ts `drawLegend`): swatch-to-label gap, gap between
 *  items, row pitch, and its type. */
const GAP = 6;
const ITEM_GAP = 18;
const ROW_H = 20;
const FONT_PX = 13;
const FONT_WEIGHT = 500;
/** Icon top and label baseline within a row: the icon centred on the row, the baseline 4px below
 *  its centre, as the export legend draws them. */
const ICON_Y = (ROW_H - ICON_BOX) / 2;
const BASELINE = ICON_Y + ICON_BOX / 2 + 4;
/** The continuous bar, centred on a row like an icon, and its labels' baseline under it. */
const BAR_Y = (ROW_H - BAR_H) / 2;
const BAR_LABEL_BASELINE = BAR_Y + BAR_H + FONT_PX;
const BAR_BLOCK_H = BAR_LABEL_BASELINE + 4;

/** The no-data dash: short enough to read as dashed on a 14px box. A state map's no-data tile takes
 *  the same (marks/statemap.ts), so the swatch keys the tile. */
export const NO_DATA_DASH = "2 2";

/** How many decimals past the base precision the legend may add to tell two labels apart. */
const MAX_EXTRA_DECIMALS = 3;

/** Formats a value at a given number of decimal places (the caller's prefix, suffix and grouping). */
export type ScaleFormatter = (v: number, decimals: number) => string;

export interface ScaleLegendOpts {
  /** Label for a dashed no-data swatch, drawn last. Absent or empty: no such swatch. */
  noData?: string;
  /** The base precision handed to the formatter. Default 0. */
  decimals?: number;
  /** SVG twin only: wrap items onto a new row past this width. Absent: one row. */
  maxWidth?: number;
  /** The document to build in. Default: the global `document`. */
  doc?: Document;
}

type Anchor = "start" | "middle" | "end";
/** A label under the bar: its text, anchored at `at` px from the bar's left end. */
interface BarLabel {
  text: string;
  anchor: Anchor;
  at: number;
}

interface LegendModel {
  /** Every label, lowest first, without the no-data label. */
  labels: string[];
  /** Continuous only: the bar's labels placed, and the width they and the bar span (>= BAR_W). */
  bar: { labels: BarLabel[]; width: number } | null;
}

const textW = (s: string): number => timelineTextWidth(s, FONT_PX, FONT_WEIGHT);

/** The fewest decimals, from `base` up to `base + MAX_EXTRA_DECIMALS`, at which every two different
 *  values shown read differently; the most when none does. */
function decimalsFor(values: number[], fmt: ScaleFormatter, base: number): number {
  const shown = [...new Set(values)].sort((a, b) => a - b);
  for (let d = base; d < base + MAX_EXTRA_DECIMALS; d++) {
    if (shown.every((v, i) => i === 0 || fmt(v, d) !== fmt(shown[i - 1]!, d))) return d;
  }
  return base + MAX_EXTRA_DECIMALS;
}

/** Places a continuous bar's labels so none overlaps another: the ends flush with the bar's ends,
 *  the midpoint (always the centre: a diverging domain is symmetric about it) centred. The midpoint
 *  is dropped first when it would come within BAR_LABEL_GAP of an end label; end labels too wide to
 *  sit side by side under the bar put the high one just right of the low one, past the bar's end. */
function placeBarLabels(texts: string[]): { labels: BarLabel[]; width: number } {
  if (texts.length === 1) {
    const w = textW(texts[0]!);
    return w <= BAR_W
      ? { labels: [{ text: texts[0]!, anchor: "middle", at: BAR_W / 2 }], width: BAR_W }
      : { labels: [{ text: texts[0]!, anchor: "start", at: 0 }], width: w };
  }
  const lo = texts[0]!;
  const hi = texts[texts.length - 1]!;
  const wLo = textW(lo);
  const wHi = textW(hi);
  const ends: BarLabel[] = [{ text: lo, anchor: "start", at: 0 }];
  let width = BAR_W;
  let hiLeft = BAR_W - wHi;
  if (wLo + BAR_LABEL_GAP > hiLeft) {
    hiLeft = wLo + BAR_LABEL_GAP;
    width = hiLeft + wHi;
    ends.push({ text: hi, anchor: "start", at: hiLeft });
  } else {
    ends.push({ text: hi, anchor: "end", at: BAR_W });
  }
  if (texts.length === 3) {
    const half = textW(texts[1]!) / 2;
    if (BAR_W / 2 - half >= wLo + BAR_LABEL_GAP && BAR_W / 2 + half <= hiLeft - BAR_LABEL_GAP) {
      return { labels: [ends[0]!, { text: texts[1]!, anchor: "middle", at: BAR_W / 2 }, ends[1]!], width };
    }
  }
  return { labels: ends, width };
}

/** The legend's labels and, for a continuous scale, where they sit.
 *
 *  Stepped: one label per class. Under computed breaks, a class whose values are all equal is
 *  labelled with that value; with an explicit list every class keeps its range. A class runs from its lower break (inclusive) to the next (exclusive), so the first is
 *  "Under <break>", the last "<break> and over", and each between "<a> – <b>" (an en dash with
 *  spaces, the wording of the histogram's bin ranges, histogram-label.ts). A scale with no breaks
 *  and a spread of values is labelled with its range.
 *
 *  Continuous: the two ends, with the midpoint between them when diverging and there is room; one
 *  label when the ends coincide.
 *
 *  Every number is written at one precision: the base, plus up to three decimals until no two
 *  different numbers shown read the same. */
function legendModel(scale: ColorScale, fmt: ScaleFormatter, base: number): LegendModel {
  if (scale.continuous) {
    const [lo, hi] = scale.domain;
    const values = lo === hi ? [lo] : scale.midpoint != null ? [lo, scale.midpoint, hi] : [lo, hi];
    const d = decimalsFor(values, fmt, base);
    const bar = placeBarLabels(values.map((v) => fmt(v, d)));
    return { labels: bar.labels.map((l) => l.text), bar };
  }
  const { breaks, steps } = scale;
  // An explicit list's boundaries are the author's: every class keeps its range.
  const single = (i: number): number | null => {
    if (scale.explicitBreaks) return null;
    const { min, max } = steps[i]!;
    return min != null && min === max ? min : null;
  };
  const shown = [...breaks];
  steps.forEach((st, i) => {
    const v = single(i);
    if (v != null) shown.push(v);
    else if (!breaks.length) shown.push(st.from, st.to);
  });
  const d = decimalsFor(shown, fmt, base);
  const f = (v: number): string => fmt(v, d);
  const labels = steps.map((st, i) => {
    const v = single(i);
    if (v != null) return f(v);
    if (!breaks.length) return st.from === st.to ? f(st.from) : `${f(st.from)} – ${f(st.to)}`;
    if (i === 0) return `Under ${f(breaks[0]!)}`;
    if (i === steps.length - 1) return `${f(breaks[i - 1]!)} and over`;
    return `${f(breaks[i - 1]!)} – ${f(breaks[i]!)}`;
  });
  return { labels, bar: null };
}

/** The labels the legend lists, lowest first, without the no-data label (see `legendModel`). */
export function scaleLegendLabels(scale: ColorScale, fmt: ScaleFormatter, opts: { decimals?: number } = {}): string[] {
  return legendModel(scale, fmt, opts.decimals ?? 0).labels;
}

function svgEl(doc: Document, tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** A class swatch: the house legend chip (icon.ts), the same drawing the series legend uses. */
const swatchIcon = (fill: string): IconSpec => ({ shape: "rect", color: fill });

/** The no-data swatch's one shape: a box in the no-data fill with a dashed outline, inset by half
 *  its stroke so the outline is not clipped. */
function noDataRect(doc: Document, scale: ColorScale): SVGElement {
  return svgEl(doc, "rect", {
    x: 0.5,
    y: 0.5,
    width: ICON_BOX - 1,
    height: ICON_BOX - 1,
    rx: 1,
    fill: scale.noData.fill,
    stroke: scale.noData.stroke,
    "stroke-width": 1,
    "stroke-dasharray": NO_DATA_DASH,
  });
}

/** The bar's stops: [offset, colour] at BAR_STOPS even steps across the domain. */
function barStops(scale: ColorScale): Array<[number, string]> {
  const [lo, hi] = scale.domain;
  return Array.from({ length: BAR_STOPS }, (_, k): [number, string] => {
    const t = k / (BAR_STOPS - 1);
    return [t, scale.color(lo + t * (hi - lo))!.fill];
  });
}

/** A short, stable hash of the stops. In the export the id names the gradient's content, so two bars
 *  that share an id draw the same colours. */
function gradientId(stops: Array<[number, string]>): string {
  let h = 5381;
  for (const ch of stops.map(([, c]) => c).join("")) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `tbl-scale-ramp-${h.toString(36)}`;
}

/** Live legends on one page each get their own gradient id, so removing one cannot strand another
 *  that pointed at its `<linearGradient>`. */
let liveRampSeq = 0;

/** The gradient bar's shapes at the origin: its `<defs>` and the 200 x 10 rect painted with it. */
function barShapes(doc: Document, scale: ColorScale, live: boolean): SVGElement[] {
  const stops = barStops(scale);
  const id = live ? `${gradientId(stops)}-${++liveRampSeq}` : gradientId(stops);
  const defs = svgEl(doc, "defs", {});
  const grad = svgEl(doc, "linearGradient", { id, x1: 0, y1: 0, x2: 1, y2: 0 });
  for (const [offset, color] of stops) grad.appendChild(svgEl(doc, "stop", { offset, "stop-color": color }));
  defs.appendChild(grad);
  return [defs, svgEl(doc, "rect", { x: 0, y: 0, width: BAR_W, height: BAR_H, fill: `url(#${id})` })];
}

// ---------------------------------------------------------------------------------------------
// Live (HTML)
// ---------------------------------------------------------------------------------------------

/** The live legend: a `.tbl-legend` row in the series legend's classes, so it takes the same type,
 *  ink and swatch box. Not interactive: every item is `is-static`. */
export function scaleLegendHtml(scale: ColorScale, fmt: ScaleFormatter, opts: ScaleLegendOpts = {}): HTMLElement {
  const doc = opts.doc ?? document;
  const legend = doc.createElement("div");
  legend.className = "tbl-legend tbl-scale-legend";
  const model = legendModel(scale, fmt, opts.decimals ?? 0);

  const item = (): HTMLElement => {
    const el = doc.createElement("span");
    el.className = "tbl-legend-item is-static";
    return el;
  };
  const labelSpan = (text: string): HTMLElement => {
    const el = doc.createElement("span");
    el.dataset.scaleLabel = "";
    el.textContent = text;
    return el;
  };

  if (model.bar) {
    // The bar above its labels; the item's class supplies the legend type.
    const ramp = item();
    ramp.classList.add("tbl-scale-legend-ramp");
    ramp.style.flexDirection = "column";
    ramp.style.alignItems = "flex-start";
    ramp.style.gap = "3px";
    const svg = svgEl(doc, "svg", { width: BAR_W, height: BAR_H, viewBox: `0 0 ${BAR_W} ${BAR_H}`, "aria-hidden": "true" });
    svg.style.display = "block";
    for (const s of barShapes(doc, scale, true)) svg.appendChild(s);
    ramp.appendChild(svg);
    const ticks = doc.createElement("span");
    ticks.style.position = "relative";
    ticks.style.display = "block";
    ticks.style.width = `${model.bar.width}px`;
    ticks.style.height = "1.2em";
    for (const { text, anchor, at } of model.bar.labels) {
      const t = labelSpan(text);
      t.style.position = "absolute";
      t.style.whiteSpace = "nowrap";
      if (anchor === "end") t.style.right = `${model.bar.width - at}px`;
      else t.style.left = `${at}px`;
      if (anchor === "middle") t.style.transform = "translateX(-50%)";
      ticks.appendChild(t);
    }
    ramp.appendChild(ticks);
    legend.appendChild(ramp);
  } else {
    scale.steps.forEach((step, i) => {
      const row = item();
      const swatch = doc.createElement("span");
      swatch.className = "tbl-legend-swatch";
      swatch.dataset.scaleSwatch = "";
      const drawing = iconSvgElement(doc, swatchIcon(step.fill));
      if (drawing) swatch.appendChild(drawing);
      row.appendChild(swatch);
      row.appendChild(labelSpan(model.labels[i]!));
      legend.appendChild(row);
    });
  }

  if (opts.noData) {
    const row = item();
    const swatch = doc.createElement("span");
    swatch.className = "tbl-legend-swatch";
    swatch.dataset.scaleNodata = "";
    const svg = svgEl(doc, "svg", { width: ICON_BOX, height: ICON_BOX, viewBox: `0 0 ${ICON_BOX} ${ICON_BOX}`, "aria-hidden": "true" });
    svg.appendChild(noDataRect(doc, scale));
    swatch.appendChild(svg);
    row.appendChild(swatch);
    row.appendChild(labelSpan(opts.noData));
    legend.appendChild(row);
  }
  return legend;
}

// ---------------------------------------------------------------------------------------------
// Export (SVG)
// ---------------------------------------------------------------------------------------------

/** The export legend: an SVG `<g>` with its top-left at the origin, for the export to place. Its
 *  extent is on `data-width` / `data-height` (px), since the export builds detached and cannot
 *  measure. Type and ink are the export legend's (13px, weight 500, body text). */
export function scaleLegendSvg(scale: ColorScale, fmt: ScaleFormatter, opts: ScaleLegendOpts = {}): SVGGElement {
  const doc = opts.doc ?? document;
  const root = svgEl(doc, "g", { class: "tbl-scale-legend" }) as SVGGElement;
  const model = legendModel(scale, fmt, opts.decimals ?? 0);
  const text = (x: number, y: number, str: string, anchor: Anchor = "start"): SVGElement => {
    const t = svgEl(doc, "text", {
      x,
      y,
      fill: TBL.color.text,
      "font-family": TBL.font,
      "font-size": FONT_PX,
      "font-weight": FONT_WEIGHT,
      "text-anchor": anchor,
    });
    t.textContent = str;
    return t;
  };

  // Swatch-and-label items flow left to right from `x`, wrapping to a new row past maxWidth.
  let x = 0;
  let top = 0;
  let rowH = 0;
  let width = 0;
  const place = (itemW: number, itemH: number): [number, number] => {
    if (x > 0 && opts.maxWidth != null && x + itemW > opts.maxWidth) {
      x = 0;
      top += rowH;
      rowH = 0;
    }
    const at: [number, number] = [x, top];
    x += itemW + ITEM_GAP;
    rowH = Math.max(rowH, itemH);
    width = Math.max(width, at[0] + itemW);
    return at;
  };
  const swatchItem = (swatch: SVGElement, label: string): void => {
    const [ix, iy] = place(ICON_BOX + GAP + textW(label), ROW_H);
    swatch.setAttribute("transform", `translate(${ix},${iy + ICON_Y})`);
    root.appendChild(swatch);
    root.appendChild(text(ix + ICON_BOX + GAP, iy + BASELINE, label));
  };

  if (model.bar) {
    const [bx, by] = place(model.bar.width, BAR_BLOCK_H);
    const bar = svgEl(doc, "g", { class: "tbl-scale-legend-ramp", transform: `translate(${bx},${by + BAR_Y})` });
    for (const s of barShapes(doc, scale, false)) bar.appendChild(s);
    root.appendChild(bar);
    for (const { text: str, anchor, at } of model.bar.labels) {
      root.appendChild(text(bx + at, by + BAR_LABEL_BASELINE, str, anchor));
    }
  } else {
    scale.steps.forEach((step, i) => {
      const g = iconSvgGroup(doc, swatchIcon(step.fill))!;
      g.setAttribute("data-scale-swatch", "");
      swatchItem(g, model.labels[i]!);
    });
  }

  if (opts.noData) {
    const g = svgEl(doc, "g", { class: "tbl-icon", "data-scale-nodata": "" });
    g.appendChild(noDataRect(doc, scale));
    swatchItem(g, opts.noData);
  }

  root.setAttribute("data-width", String(Math.ceil(width)));
  root.setAttribute("data-height", String(top + rowH));
  return root;
}
