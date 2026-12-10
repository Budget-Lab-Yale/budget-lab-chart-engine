// The legend for a `color_scale` (CONFIG-SPEC "Colour scale"): one swatch per class with its range,
// or a gradient bar for a continuous scale, and an optional dashed "no data" swatch.
//
// A PAIR, like `legendRowMarkup` / `legendRowMarkupSvg` in icon.ts: `scaleLegendHtml` for the live
// page, `scaleLegendSvg` for the PNG export, which re-renders from the spec and cannot take HTML
// (nodes injected into an SVG land in the XHTML namespace and do not rasterise). Both read their
// labels from `scaleLegendLabels` and their geometry from the constants and builders below, so they
// cannot list different things.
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

/** The no-data swatch's dash: short enough to read as dashed on a 14px box. */
const NO_DATA_DASH = "2 2";

export interface ScaleLegendOpts {
  /** Label for a dashed no-data swatch, drawn last. Absent or empty: no such swatch. */
  noData?: string;
  /** SVG twin only: wrap items onto a new row past this width. Absent: one row. */
  maxWidth?: number;
  /** The document to build in. Default: the global `document`. */
  doc?: Document;
}

/** The legend's labels, lowest first, without the no-data label.
 *
 *  Stepped: one per class. A class runs from its lower break (inclusive) to the next (exclusive), so
 *  the first is "Under <break>", the last "<break> and over", and each between "<a> – <b>" (an en
 *  dash with spaces, the wording of the histogram's bin ranges, histogram-label.ts). A single class
 *  is labelled with its value (or its range, when it spans one).
 *
 *  Continuous: the two ends, with the midpoint between them when diverging; one label when the ends
 *  coincide. */
export function scaleLegendLabels(scale: ColorScale, fmt: (v: number) => string): string[] {
  if (scale.continuous) {
    const [lo, hi] = scale.domain;
    if (lo === hi) return [fmt(lo)];
    return scale.midpoint != null ? [fmt(lo), fmt(scale.midpoint), fmt(hi)] : [fmt(lo), fmt(hi)];
  }
  const { breaks, steps } = scale;
  if (breaks.length === 0) {
    const { from, to } = steps[0]!;
    return [from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`];
  }
  return steps.map((_, i) => {
    if (i === 0) return `Under ${fmt(breaks[0]!)}`;
    if (i === steps.length - 1) return `${fmt(breaks[i - 1]!)} and over`;
    return `${fmt(breaks[i - 1]!)} – ${fmt(breaks[i]!)}`;
  });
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

/** A short, stable hash of the stops. The id names the gradient's content, so two bars that share an
 *  id draw the same colours, and a page holding several maps cannot paint one with another's ramp. */
function gradientId(stops: Array<[number, string]>): string {
  let h = 5381;
  for (const ch of stops.map(([, c]) => c).join("")) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `tbl-scale-ramp-${h.toString(36)}`;
}

/** The gradient bar's shapes at the origin: its `<defs>` and the 200 x 10 rect painted with it. */
function barShapes(doc: Document, scale: ColorScale): SVGElement[] {
  const stops = barStops(scale);
  const id = gradientId(stops);
  const defs = svgEl(doc, "defs", {});
  const grad = svgEl(doc, "linearGradient", { id, x1: 0, y1: 0, x2: 1, y2: 0 });
  for (const [offset, color] of stops) grad.appendChild(svgEl(doc, "stop", { offset, "stop-color": color }));
  defs.appendChild(grad);
  return [defs, svgEl(doc, "rect", { x: 0, y: 0, width: BAR_W, height: BAR_H, fill: `url(#${id})` })];
}

/** Where each continuous label sits along the bar: the ends flush with its ends, the midpoint (always
 *  at the centre: a diverging domain is symmetric about it) centred. One label is centred. */
function barLabelAnchors(count: number): Array<"start" | "middle" | "end"> {
  if (count === 1) return ["middle"];
  return count === 3 ? ["start", "middle", "end"] : ["start", "end"];
}

// ---------------------------------------------------------------------------------------------
// Live (HTML)
// ---------------------------------------------------------------------------------------------

/** The live legend: a `.tbl-legend` row in the series legend's classes, so it takes the same type,
 *  ink and swatch box. Not interactive. */
export function scaleLegendHtml(
  scale: ColorScale,
  fmt: (v: number) => string,
  opts: ScaleLegendOpts = {},
): HTMLElement {
  const doc = opts.doc ?? document;
  const legend = doc.createElement("div");
  legend.className = "tbl-legend tbl-scale-legend";
  const labels = scaleLegendLabels(scale, fmt);

  const item = (): HTMLElement => {
    const el = doc.createElement("span");
    el.className = "tbl-legend-item";
    return el;
  };
  const labelSpan = (text: string): HTMLElement => {
    const el = doc.createElement("span");
    el.dataset.scaleLabel = "";
    el.textContent = text;
    return el;
  };

  if (scale.continuous) {
    // The bar above its labels; the item's class supplies the legend type.
    const ramp = item();
    ramp.classList.add("tbl-scale-legend-ramp");
    ramp.style.flexDirection = "column";
    ramp.style.alignItems = "stretch";
    ramp.style.gap = "3px";
    const svg = svgEl(doc, "svg", { width: BAR_W, height: BAR_H, viewBox: `0 0 ${BAR_W} ${BAR_H}`, "aria-hidden": "true" });
    svg.style.display = "block";
    for (const s of barShapes(doc, scale)) svg.appendChild(s);
    ramp.appendChild(svg);
    const ticks = doc.createElement("span");
    ticks.style.position = "relative";
    ticks.style.display = "block";
    ticks.style.width = `${BAR_W}px`;
    ticks.style.height = "1.2em";
    barLabelAnchors(labels.length).forEach((anchor, i) => {
      const t = labelSpan(labels[i]!);
      t.style.position = "absolute";
      t.style.whiteSpace = "nowrap";
      if (anchor === "start") t.style.left = "0";
      else if (anchor === "end") t.style.right = "0";
      else {
        t.style.left = "50%";
        t.style.transform = "translateX(-50%)";
      }
      ticks.appendChild(t);
    });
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
      row.appendChild(labelSpan(labels[i]!));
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
export function scaleLegendSvg(
  scale: ColorScale,
  fmt: (v: number) => string,
  opts: ScaleLegendOpts = {},
): SVGGElement {
  const doc = opts.doc ?? document;
  const root = svgEl(doc, "g", { class: "tbl-scale-legend" }) as SVGGElement;
  const labels = scaleLegendLabels(scale, fmt);
  const text = (x: number, y: number, str: string, anchor: "start" | "middle" | "end" = "start"): SVGElement => {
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
  const textW = (s: string): number => timelineTextWidth(s, FONT_PX, FONT_WEIGHT);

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

  if (scale.continuous) {
    const [bx, by] = place(BAR_W, BAR_BLOCK_H);
    const bar = svgEl(doc, "g", { class: "tbl-scale-legend-ramp", transform: `translate(${bx},${by + BAR_Y})` });
    for (const s of barShapes(doc, scale)) bar.appendChild(s);
    root.appendChild(bar);
    barLabelAnchors(labels.length).forEach((anchor, i) => {
      const lx = bx + (anchor === "start" ? 0 : anchor === "end" ? BAR_W : BAR_W / 2);
      root.appendChild(text(lx, by + BAR_LABEL_BASELINE, labels[i]!, anchor));
    });
  } else {
    scale.steps.forEach((step, i) => {
      const g = iconSvgGroup(doc, swatchIcon(step.fill))!;
      g.setAttribute("data-scale-swatch", "");
      swatchItem(g, labels[i]!);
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
