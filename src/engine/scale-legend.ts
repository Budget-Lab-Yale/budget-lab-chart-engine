// The legend for a `color_scale` (CONFIG-SPEC "Colour scale"): one stepped bar, a segment per class
// in its shade, labelled at the class boundaries beneath it, and an optional dashed "no data"
// swatch on the bar's row after it.
//
// A PAIR, like `legendRowMarkup` / `legendRowMarkupSvg` in icon.ts: `scaleLegendHtml` for the live
// page, `scaleLegendSvg` for the PNG export, which re-renders from the spec and cannot take HTML
// (nodes injected into an SVG land in the XHTML namespace and do not rasterise). Both draw from one
// `legendModel` (every segment's and label's place), so they cannot list or place different things.
// The live twin's segments (and its no-data swatch) are focusable, each named by its class's range
// and count, for the linked hover in statemap-hover.ts; `markScaleLegend` rings one of them.
import type { ColorScale } from "./color-scale";
import { TBL } from "./theme";
import { tokens } from "../theme/tokens";
import { timelineTextWidth } from "./timeline-text";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The bar: its top and height on the legend's first row. */
const BAR_Y = 3;
const BAR_H = 12;
/** A segment's width: wide enough for its boundary labels to sit side by side (the widest pair of
 *  neighbours plus LABEL_GAP), clamped to SEG_MIN..SEG_MAX, then narrowed to fit `maxWidth`, but
 *  never below SEG_FLOOR. Whole pixels, so neighbouring segments meet without a seam. */
const SEG_MIN = 40;
const SEG_MAX = 120;
const SEG_FLOOR = 12;
/** The least space between two labels under the bar. */
const LABEL_GAP = 8;
/** The bar's labels' baseline, and the legend's height with one row of labels. */
const FONT_PX = 13;
const FONT_WEIGHT = 500;
const LABEL_BASELINE = BAR_Y + BAR_H + FONT_PX;
const LEGEND_H = LABEL_BASELINE + 4;
/** How far the second row of labels sits below the first (a wrapped legend label's line pitch),
 *  and so how much taller the legend is when it uses that row. */
const ROW_STEP = 16;
/** The no-data swatch: BAR_GAP right of the bar, the bar's height (square), its label GAP right of
 *  it with its baseline centring the cap height on the bar. */
const NO_DATA_GAP = 16;
const GAP = 6;
const NO_DATA_BASELINE = BAR_Y + BAR_H / 2 + 0.35 * FONT_PX;
/** The ring a marked segment takes (the state map's hover ring). */
const MARK_COLOR = tokens.structural.text_heading;

/** The no-data dash: short enough to read as dashed on a 12px box. A state map's no-data tile takes
 *  the same (marks/statemap.ts), so the swatch keys the tile. */
export const NO_DATA_DASH = "2 2";

/** How many decimals past the base precision the legend may add to tell two labels apart. */
const MAX_EXTRA_DECIMALS = 3;

/** Formats a value at a given number of decimal places (the caller's prefix, suffix and grouping). */
export type ScaleFormatter = (v: number, decimals: number) => string;

export interface ScaleLegendOpts {
  /** Label for a dashed no-data swatch, drawn on the bar's row after it. Absent or empty: none. */
  noData?: string;
  /** How many shapes have no value: the live no-data swatch's accessible name counts them. */
  noDataCount?: number;
  /** The base precision handed to the formatter. Default 0. */
  decimals?: number;
  /** The width the legend has: segments narrow (down to SEG_FLOOR) so bar and no-data swatch fit.
   *  Absent: no limit. */
  maxWidth?: number;
  /** The counted shape in a segment's accessible name. Default `state` / `states`. */
  noun?: { one: string; other: string };
  /** The document to build in. Default: the global `document`. */
  doc?: Document;
}

type Anchor = "start" | "middle" | "end";
/** A label under the bar: its text, anchored at `x` px from the legend's left, on the first row of
 *  labels (0) or the second (1). */
interface BarLabel {
  text: string;
  anchor: Anchor;
  x: number;
  row: 0 | 1;
}

interface LegendModel {
  /** Each class's segment, lowest first: its left edge, its shade, and its accessible-name range. */
  segments: Array<{ x: number; fill: string; range: string; count: number }>;
  segW: number;
  /** The labels drawn under the bar, left to right (some boundaries may go unlabelled). */
  labels: BarLabel[];
  /** The no-data swatch's left edge and its label's, when there is one. */
  noData: { x: number; labelX: number; text: string } | null;
  width: number;
  height: number;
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

/** Where everything sits.
 *
 *  Labels mark the class boundaries: computed breaks (`quantile`, `equal`) label every break and
 *  both ends of the bar (the lowest and highest value; a diverging scale's ends sit as far either
 *  side of the midpoint as the farthest value); an explicit list labels its breaks only, since its
 *  outer classes are open ("Under 10", "20 and over"). The end labels sit flush with the bar's
 *  ends and each break's label is centred on it. A break that would read the same as an end (a top
 *  class holding one value) is labelled at the end only, and a one-class scale whose ends coincide
 *  has one label, centred.
 *
 *  Labels never overlap: the ends are placed first, then a diverging scale's midpoint when it is a
 *  break, then the other breaks left to right; one that would come within LABEL_GAP of a label
 *  already placed on its row is left out. End labels too wide to sit side by side put the high one
 *  just right of the low one, past the bar's end. Anything left of the legend's edge shifts the
 *  whole legend right. Under `maxWidth`, the whole legend (labels reaching past the bar's ends
 *  included) is fitted by narrowing the segments, down to SEG_FLOOR; a label still outside it is
 *  left out.
 *
 *  All on one row first. When that leaves a label out, every other label (the second, fourth, ...
 *  left to right) moves to a second row ROW_STEP below, and the bar starts again at the width one
 *  row started at; that layout is used when it labels more boundaries than one row did, so the
 *  legend is one row taller only when the second row labels something one row could not. A label
 *  collides only with labels on its own row; where two rows still collide, the rule above leaves
 *  labels out row by row. Row-two labels sit at their boundaries as row-one labels do, with no
 *  tick: a tick would cross the row-one label it passes under, since staggering only helps where
 *  labels on neighbouring boundaries overlap.
 *
 *  Every number is written at one precision: the base, plus up to three decimals until no two
 *  different numbers shown read the same. */
function legendModel(scale: ColorScale, fmt: ScaleFormatter, opts: ScaleLegendOpts): LegendModel {
  const { breaks, steps } = scale;
  const n = steps.length;
  const explicit = scale.explicitBreaks;
  const lo = steps[0]!.from;
  const hi = steps[n - 1]!.to;
  const d = decimalsFor(explicit ? [...breaks] : [lo, ...breaks, hi], fmt, opts.decimals ?? 0);
  const f = (v: number): string => fmt(v, d);

  // Candidate labels at boundary positions 0..n.
  type Cand = { p: number; text: string; w: number; end?: "lo" | "hi" };
  let cands: Cand[] = breaks.map((b, i) => ({ p: i + 1, text: f(b), w: textW(f(b)) }));
  let single: Cand | null = null;
  if (!explicit) {
    if (n === 1 && f(lo) === f(hi)) single = { p: 0.5, text: f(lo), w: textW(f(lo)) };
    else {
      const ends: Cand[] = [{ p: 0, text: f(lo), w: textW(f(lo)), end: "lo" }, { p: n, text: f(hi), w: textW(f(hi)), end: "hi" }];
      cands = [ends[0]!, ...cands.filter((c) => !ends.some((e) => e.text === c.text)), ends[1]!];
    }
  }

  // Segment width: room for every pair of neighbouring labels.
  const reachL = (c: Cand): number => (c.end === "lo" ? 0 : c.end === "hi" ? c.w : c.w / 2);
  const reachR = (c: Cand): number => (c.end === "lo" ? c.w : c.end === "hi" ? 0 : c.w / 2);
  let need = single ? single.w + LABEL_GAP : 0;
  for (let i = 1; i < cands.length; i++) {
    const a = cands[i - 1]!;
    const b = cands[i]!;
    need = Math.max(need, (reachR(a) + LABEL_GAP + reachL(b)) / (b.p - a.p));
  }
  const noDataText = opts.noData ? opts.noData : "";
  const noDataW = noDataText ? NO_DATA_GAP + BAR_H + GAP + textW(noDataText) : 0;

  // Place the labels on a bar of `segW` segments: ends, then the midpoint break, then the other
  // breaks left to right. `pad` shifts everything right of a label reaching left of the bar. With
  // `twoRows`, the second, fourth, ... candidate (left to right) goes on row 1.
  type Placed = BarLabel & { l: number; r: number; p: number };
  let twoRows = false;
  const span = (c: Cand, anchor: Anchor, x: number): Placed => {
    const l = anchor === "start" ? x : anchor === "end" ? x - c.w : x - c.w / 2;
    const row = twoRows && cands.indexOf(c) % 2 === 1 ? 1 : 0;
    return { text: c.text, anchor, x, row, l, r: l + c.w, p: c.p };
  };
  const loC = cands.find((c) => c.end === "lo");
  const hiC = cands.find((c) => c.end === "hi");
  const inner = cands.filter((c) => !c.end);
  const midIdx = scale.midpoint != null ? breaks.indexOf(scale.midpoint) : -1;
  const order = midIdx >= 0 ? [...inner.filter((c) => c.p === midIdx + 1), ...inner.filter((c) => c.p !== midIdx + 1)] : inner;
  const layout = (segW: number, keep: (q: Placed) => boolean = () => true): { placed: Placed[]; pad: number; width: number } => {
    const barW = segW * n;
    const placed: Placed[] = [];
    const fits = (s: Placed): boolean =>
      placed.every((q) => q.row !== s.row || s.r + LABEL_GAP <= q.l || q.r + LABEL_GAP <= s.l);
    const add = (s: Placed): void => { if (keep(s) && fits(s)) placed.push(s); };
    if (single) add(span(single, "middle", barW / 2));
    if (loC) add(span(loC, "start", 0));
    if (hiC) {
      const flush = span(hiC, "end", barW);
      add(fits(flush) ? flush : span(hiC, "start", (loC ? loC.w : 0) + LABEL_GAP));
    }
    for (const c of order) add(span(c, "middle", c.p * segW));
    // Left to right by boundary. On one row this is also left to right by extent (no two overlap).
    placed.sort((a, b) => a.p - b.p);
    const pad = Math.ceil(Math.max(0, -Math.min(0, ...placed.map((q) => q.l))));
    return { placed, pad, width: Math.ceil(Math.max(pad + barW + noDataW, ...placed.map((q) => pad + q.r))) };
  };

  // Fit `maxWidth`, labels reaching past the bar's ends included: narrow the segments while that
  // narrows the legend (down to SEG_FLOOR), then leave out any label still outside it.
  const max = opts.maxWidth;
  let startW = Math.min(SEG_MAX, Math.max(SEG_MIN, Math.ceil(need)));
  if (max != null) startW = Math.max(SEG_FLOOR, Math.min(startW, Math.floor((max - noDataW) / n)));
  const fitRows = (rows2: boolean): { fit: ReturnType<typeof layout>; segW: number } => {
    twoRows = rows2;
    let segW = startW;
    let fit = layout(segW);
    while (max != null && fit.width > max && segW > SEG_FLOOR) {
      const next = layout(segW - 1);
      if (next.width >= fit.width) break;
      segW -= 1;
      fit = next;
    }
    if (max != null && fit.width > max) fit = layout(segW, (q) => q.l >= 0 && q.r <= max);
    return { fit, segW };
  };
  // One row, then two when one leaves a label out and two label more.
  let chosen = fitRows(false);
  if (!single && chosen.fit.placed.length < cands.length) {
    const two = fitRows(true);
    if (two.fit.placed.length > chosen.fit.placed.length) chosen = two;
  }
  const { fit, segW } = chosen;
  const { placed, pad } = fit;
  const barW = segW * n;

  // Accessible names: the class's range, then its count.
  const rangeOf = (i: number): string => {
    const st = steps[i]!;
    if (!explicit && st.min != null && st.min === st.max) return f(st.min);
    if (explicit && i === 0) return `Under ${f(breaks[0]!)}`;
    if (explicit && i === n - 1) return `${f(breaks[n - 2]!)} and over`;
    return f(st.from) === f(st.to) ? f(st.from) : `${f(st.from)} to ${f(st.to)}`;
  };
  const segments = steps.map((st, i) => ({ x: pad + i * segW, fill: st.fill, range: rangeOf(i), count: st.count }));
  const labels = placed.map(({ text, anchor, x, row }) => ({ text, anchor, x: pad + x, row }));
  const noData = noDataText
    ? { x: pad + barW + NO_DATA_GAP, labelX: pad + barW + NO_DATA_GAP + BAR_H + GAP, text: noDataText }
    : null;
  const height = LEGEND_H + (labels.some((l) => l.row === 1) ? ROW_STEP : 0);
  return { segments, segW, labels, noData, width: fit.width, height };
}

/** The labels the legend draws under its bar, left to right, without the no-data label (see
 *  `legendModel`). `maxWidth` as the legend is given it, since a narrower bar may label fewer
 *  boundaries. */
export function scaleLegendLabels(
  scale: ColorScale, fmt: ScaleFormatter, opts: { decimals?: number; maxWidth?: number } = {},
): string[] {
  return legendModel(scale, fmt, opts).labels.map((l) => l.text);
}

/** A segment's (or the no-data swatch's) accessible name: `701,400 to 1,703,400: 12 states`. */
const nameOf = (range: string, count: number, noun: { one: string; other: string }): string =>
  `${range}: ${count} ${count === 1 ? noun.one : noun.other}`;

function svgEl(doc: Document, tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** The no-data swatch's one shape at the origin: a BAR_H box in the no-data fill with a dashed
 *  outline, inset by half its stroke so the outline is not clipped. */
function noDataRect(doc: Document, scale: ColorScale): SVGElement {
  return svgEl(doc, "rect", {
    x: 0.5,
    y: 0.5,
    width: BAR_H - 1,
    height: BAR_H - 1,
    rx: 1,
    fill: scale.noData.fill,
    stroke: scale.noData.stroke,
    "stroke-width": 1,
    "stroke-dasharray": NO_DATA_DASH,
  });
}

// ---------------------------------------------------------------------------------------------
// Live (HTML)
// ---------------------------------------------------------------------------------------------

/** The live legend: a `.tbl-legend` row holding one block laid out as the SVG twin is (absolutely
 *  placed, from the same model). Each segment is a focusable `role="img"` with `data-scale-swatch`
 *  and its class index on `data-class`; the no-data swatch has `data-scale-nodata`. */
export function scaleLegendHtml(scale: ColorScale, fmt: ScaleFormatter, opts: ScaleLegendOpts = {}): HTMLElement {
  const doc = opts.doc ?? document;
  const noun = opts.noun ?? { one: "state", other: "states" };
  const legend = doc.createElement("div");
  legend.className = "tbl-legend tbl-scale-legend";
  const model = legendModel(scale, fmt, opts);

  const block = doc.createElement("div");
  block.className = "tbl-scale-legend-bar";
  Object.assign(block.style, {
    position: "relative", width: `${model.width}px`, height: `${model.height}px`,
    fontSize: "12px", lineHeight: "1", color: "var(--tbl-text-body)",
  });
  const box = (el: HTMLElement, x: number, w: number): void => {
    Object.assign(el.style, {
      position: "absolute", left: `${x}px`, top: `${BAR_Y}px`, width: `${w}px`, height: `${BAR_H}px`,
      boxSizing: "border-box", outline: "none",
    });
  };
  const focusable = (el: HTMLElement, name: string): void => {
    el.tabIndex = 0;
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", name);
  };

  model.segments.forEach((seg, i) => {
    const el = doc.createElement("span");
    el.dataset.scaleSwatch = "";
    el.dataset.class = String(i);
    box(el, seg.x, model.segW);
    el.style.background = seg.fill;
    focusable(el, nameOf(seg.range, seg.count, noun));
    block.appendChild(el);
  });
  for (const { text, anchor, x, row } of model.labels) {
    const t = doc.createElement("span");
    t.dataset.scaleLabel = "";
    t.textContent = text;
    Object.assign(t.style, { position: "absolute", top: `${BAR_Y + BAR_H + 3 + row * ROW_STEP}px`, whiteSpace: "nowrap" });
    if (anchor === "end") t.style.right = `${model.width - x}px`;
    else t.style.left = `${x}px`;
    if (anchor === "middle") t.style.transform = "translateX(-50%)";
    block.appendChild(t);
  }
  if (model.noData) {
    const sw = doc.createElement("span");
    sw.dataset.scaleNodata = "";
    box(sw, model.noData.x, BAR_H);
    focusable(sw, nameOf(model.noData.text, opts.noDataCount ?? 0, noun));
    const svg = svgEl(doc, "svg", { width: BAR_H, height: BAR_H, viewBox: `0 0 ${BAR_H} ${BAR_H}`, "aria-hidden": "true" });
    svg.style.display = "block";
    svg.appendChild(noDataRect(doc, scale));
    sw.appendChild(svg);
    block.appendChild(sw);
    const t = doc.createElement("span");
    t.dataset.scaleLabel = "";
    t.textContent = model.noData.text;
    Object.assign(t.style, {
      position: "absolute", left: `${model.noData.labelX}px`, top: `${BAR_Y + BAR_H / 2}px`,
      transform: "translateY(-50%)", whiteSpace: "nowrap",
    });
    block.appendChild(t);
  }
  legend.appendChild(block);
  return legend;
}

/** Ring one item of a live legend: class `cls`'s segment, the no-data swatch (`"nodata"`), or none
 *  (`null`). The ringed item has `is-marked`; every other loses it. */
export function markScaleLegend(legend: HTMLElement, cls: number | "nodata" | null): void {
  const items = legend.querySelectorAll<HTMLElement>("[data-scale-swatch], [data-scale-nodata]");
  for (const el of items) {
    const on = cls === "nodata" ? el.dataset.scaleNodata != null : cls != null && el.dataset.class === String(cls);
    el.classList.toggle("is-marked", on);
    // A 2px ring outside the item, over its neighbours.
    el.style.boxShadow = on ? `0 0 0 2px ${MARK_COLOR}` : "";
    el.style.zIndex = on ? "1" : "";
  }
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
  const model = legendModel(scale, fmt, opts);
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

  model.segments.forEach((seg, i) => {
    root.appendChild(svgEl(doc, "rect", {
      "data-scale-swatch": "", "data-class": i, x: seg.x, y: BAR_Y, width: model.segW, height: BAR_H, fill: seg.fill,
    }));
  });
  for (const { text: str, anchor, x, row } of model.labels) root.appendChild(text(x, LABEL_BASELINE + row * ROW_STEP, str, anchor));
  if (model.noData) {
    const g = svgEl(doc, "g", { "data-scale-nodata": "", transform: `translate(${model.noData.x},${BAR_Y})` });
    g.appendChild(noDataRect(doc, scale));
    root.appendChild(g);
    root.appendChild(text(model.noData.labelX, Math.round(NO_DATA_BASELINE * 100) / 100, model.noData.text));
  }

  root.setAttribute("data-width", String(model.width));
  root.setAttribute("data-height", String(model.height));
  return root;
}
