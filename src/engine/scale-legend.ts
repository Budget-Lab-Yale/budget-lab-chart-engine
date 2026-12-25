// The legend for a `color_scale` (CONFIG-SPEC "Colour scale"): one stepped bar, a segment per class
// in its shade, labelled at the class boundaries beneath it, and an optional dashed "no data"
// swatch on the bar's row after it.
//
// A PAIR, like `legendRowMarkup` / `legendRowMarkupSvg` in icon.ts: `scaleLegendHtml` for the live
// page, `scaleLegendSvg` for the PNG export, which re-renders from the spec and cannot take HTML
// (nodes injected into an SVG land in the XHTML namespace and do not rasterise). Both draw from one
// `legendModel` (every segment's and label's place), so they cannot list or place different things.
// The live twin's segments (and its no-data swatch) are focusable, each named by its class's range
// and count, for the linked hover in statemap-hover.ts; `markScaleLegend` rings one of them and
// reveals its two bounds (screen-only: the SVG twin draws the resting labels).
import type { ColorScale } from "./color-scale";
import { TBL } from "./theme";
import { tokens } from "../theme/tokens";
import { timelineTextWidth } from "./timeline-text";
import { COORD_LABEL_DARK } from "./crosshair/coord-draw";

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
/** The bar's labels' baseline, and the legend's height. */
const FONT_PX = 13;
const FONT_WEIGHT = 500;
const LABEL_BASELINE = BAR_Y + BAR_H + FONT_PX;
const LEGEND_H = LABEL_BASELINE + 4;
/** The no-data swatch: BAR_GAP right of the bar, the bar's height (square), its label GAP right of
 *  it with its baseline centring the cap height on the bar. */
const NO_DATA_GAP = 16;
const GAP = 6;
const NO_DATA_BASELINE = BAR_Y + BAR_H / 2 + 0.35 * FONT_PX;
/** The ring a marked segment takes (the state map's hover ring). */
const MARK_COLOR = tokens.structural.text_heading;
/** A marked segment's revealed bounds, live only: bold dark text (the axis echo's weight and colour,
 *  coord-draw.ts, without its pill) at the live labels' 12px, on the resting labels' row and top.
 *  Two bounds keep LABEL_GAP apart, as resting labels do. */
const REVEAL_FONT_PX = 12;
const REVEAL_WEIGHT = 700;
const REVEAL_TOP = BAR_Y + BAR_H + 3;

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
/** A label under the bar: its text, anchored at `x` px from the legend's left. */
interface BarLabel {
  text: string;
  anchor: Anchor;
  x: number;
}
/** A resting label, with the classes whose revealed bounds cover it (it hides while one is marked). */
interface RestingLabel extends BarLabel {
  hiddenBy: number[];
}
/** A revealed bound: its text, `width` px wide, whose left edge is `left` px from the legend's. */
interface RevealBound {
  text: string;
  left: number;
  width: number;
}

interface LegendModel {
  /** Each class's segment, lowest first: its left edge, its shade, and its accessible-name range. */
  segments: Array<{ x: number; fill: string; range: string; count: number }>;
  segW: number;
  /** The labels drawn under the bar, left to right (some boundaries may go unlabelled). */
  labels: RestingLabel[];
  /** Each class's revealed bounds, lowest class first: its lower and upper boundary values, left
   *  to right (one where the two read the same or a class is open). */
  reveal: RevealBound[][];
  /** The no-data swatch's left edge and its label's, when there is one. */
  noData: { x: number; labelX: number; text: string } | null;
  width: number;
  /** The live block's width: `width`, or wider where a class's two revealed bounds side by side are. */
  liveWidth: number;
  height: number;
}

const textW = (s: string): number => timelineTextWidth(s, FONT_PX, FONT_WEIGHT);
const revealW = (s: string): number => Math.ceil(timelineTextWidth(s, REVEAL_FONT_PX, REVEAL_WEIGHT));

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
 *  Labels never overlap, all on one row. The ends (or a one-class scale's one label) are always
 *  drawn, at every width: the bar's ends under computed breaks, an explicit list's first and last
 *  break; end labels too wide to sit side by side put the high one just right of the low one. Then
 *  a diverging scale's midpoint when it is a break and clears them, then the most other breaks that
 *  clear the labels already placed and each other by LABEL_GAP (earliest right edge first, which
 *  leaves out the fewest). Anything left of the legend's edge shifts the whole legend right. Under
 *  `maxWidth`, the whole legend (labels reaching past the bar's ends included) is fitted by
 *  narrowing the segments, down to SEG_FLOOR; a break label still outside it is left out. The ends
 *  (or the one label) stay even then, so a legend whose two end labels side by side, or whose one
 *  label, are wider than `maxWidth` reaches past it.
 *
 *  Each class's bounds, revealed on screen while its segment is marked (`markScaleLegend`), are
 *  bold text on the label row: the lower bound at its boundary and the upper at its, placed as resting
 *  labels are (ends flush, breaks centred); where the two would come within LABEL_GAP they sit
 *  side by side centred on the segment instead. Kept inside the legend, both edges; a pair wider
 *  than it widens the live block (`liveWidth`; the SVG twin draws no bounds and keeps `width`). A
 *  resting label either bound covers, or comes within LABEL_GAP / 2 of, hides while the class is
 *  marked.
 *
 *  Every number is written at one precision: the base, plus up to three decimals until no two
 *  different numbers shown read the same. */
function legendModel(scale: ColorScale, fmt: ScaleFormatter, opts: ScaleLegendOpts): LegendModel {
  const { breaks, steps } = scale;
  const n = steps.length;
  const explicit = scale.explicitBreaks;
  const lo = steps[0]!.from;
  const hi = steps[n - 1]!.to;
  const noDataText = opts.noData ? opts.noData : "";
  // No value anywhere: a computed scale's one class describes nothing (its bounds are placeholders),
  // so the no-data swatch stands alone. A list of breaks is the author's own and keeps its classes.
  if (!explicit && steps.every((s) => s.count === 0)) {
    const width = noDataText ? Math.ceil(BAR_H + GAP + textW(noDataText)) : 0;
    return {
      segments: [], segW: 0, labels: [], reveal: [],
      noData: noDataText ? { x: 0, labelX: BAR_H + GAP, text: noDataText } : null,
      width, liveWidth: width, height: LEGEND_H,
    };
  }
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
  const noDataW = noDataText ? NO_DATA_GAP + BAR_H + GAP + textW(noDataText) : 0;

  // Place the labels on a bar of `segW` segments: ends, then the midpoint break, then the other
  // breaks. `pad` shifts everything right of a label reaching left of the bar.
  type Placed = BarLabel & { l: number; r: number };
  const span = (c: Cand, anchor: Anchor, x: number): Placed => {
    const l = anchor === "start" ? x : anchor === "end" ? x - c.w : x - c.w / 2;
    return { text: c.text, anchor, x, l, r: l + c.w };
  };
  // The legend's ends, always drawn: the bar's ends under computed breaks; a list's first and last
  // break (its outer classes are open, so those are its outermost labels).
  const inner = cands.filter((c) => !c.end);
  const firstC = explicit ? inner[0] : cands.find((c) => c.end === "lo");
  const lastC = explicit ? (inner.length > 1 ? inner[inner.length - 1] : undefined) : cands.find((c) => c.end === "hi");
  const midIdx = scale.midpoint != null ? breaks.indexOf(scale.midpoint) : -1;
  const midC = midIdx >= 0 ? inner.find((c) => c.p === midIdx + 1) : undefined;
  const mid = midC === firstC || midC === lastC ? undefined : midC;
  const rest = inner.filter((c) => c !== mid && c !== firstC && c !== lastC);
  const layout = (segW: number, keep: (q: Placed) => boolean = () => true): { placed: Placed[]; pad: number; width: number } => {
    const barW = segW * n;
    const placed: Placed[] = [];
    const fits = (s: { l: number; r: number }): boolean => placed.every((q) => s.r + LABEL_GAP <= q.l || q.r + LABEL_GAP <= s.l);
    const add = (s: Placed): void => { if (keep(s) && fits(s)) placed.push(s); };
    // The ends (and a one-class scale's one label) are drawn whatever `keep` says: the bar's ends
    // flush with it, a list's first and last break centred on theirs. A last that would crowd the
    // first runs on just right of it.
    if (single) placed.push(span(single, "middle", barW / 2));
    const first = firstC ? span(firstC, explicit ? "middle" : "start", explicit ? firstC.p * segW : 0) : null;
    if (first) placed.push(first);
    if (lastC) {
      const at = explicit ? span(lastC, "middle", lastC.p * segW) : span(lastC, "end", barW);
      placed.push(fits(at) ? at : span(lastC, "start", (first ? first.r : 0) + LABEL_GAP));
    }
    if (mid) add(span(mid, "middle", mid.p * segW));
    const others = rest.map((c) => span(c, "middle", c.p * segW));
    // Earliest right edge first keeps the most labels that clear each other (interval scheduling):
    // a wide break does not crowd out two narrow neighbours that fit side by side.
    others.sort((a, b) => a.r - b.r);
    for (const s of others) add(s);
    placed.sort((a, b) => a.l - b.l);
    const pad = Math.ceil(Math.max(0, -Math.min(0, ...placed.map((q) => q.l))));
    return { placed, pad, width: Math.ceil(Math.max(pad + barW + noDataW, ...placed.map((q) => pad + q.r))) };
  };

  // Fit `maxWidth`, labels reaching past the bar's ends included: narrow the segments while that
  // narrows the legend (down to SEG_FLOOR), then leave out any break label still outside it.
  const max = opts.maxWidth;
  let segW = Math.min(SEG_MAX, Math.max(SEG_MIN, Math.ceil(need)));
  if (max != null) segW = Math.max(SEG_FLOOR, Math.min(segW, Math.floor((max - noDataW) / n)));
  let fit = layout(segW);
  while (max != null && fit.width > max && segW > SEG_FLOOR) {
    const next = layout(segW - 1);
    if (next.width >= fit.width) break;
    segW -= 1;
    fit = next;
  }
  if (max != null && fit.width > max) fit = layout(segW, (q) => q.l >= 0 && q.r <= max);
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
  const noData = noDataText
    ? { x: pad + barW + NO_DATA_GAP, labelX: pad + barW + NO_DATA_GAP + BAR_H + GAP, text: noDataText }
    : null;
  const width = fit.width;

  // Each class's revealed bounds. Boundary k (0..n) is the low end, a break, or the high end; an
  // explicit list's outer boundaries are open and have none.
  type Bound = { text: string; anchor: Anchor; x: number; end: boolean };
  const boundAt = (k: number): Bound | null => {
    if (k === 0) return explicit ? null : { text: f(lo), anchor: "start", x: 0, end: true };
    if (k === n) return explicit ? null : { text: f(hi), anchor: "end", x: barW, end: true };
    return { text: f(breaks[k - 1]!), anchor: "middle", x: k * segW, end: false };
  };
  const place = (b: Bound): RevealBound => {
    const w = revealW(b.text);
    return { text: b.text, width: w, left: pad + (b.anchor === "start" ? b.x : b.anchor === "end" ? b.x - w : b.x - w / 2) };
  };
  const reveal = steps.map((_, i): RevealBound[] => {
    let pair: Bound[];
    if (single) pair = [{ text: single.text, anchor: "middle", x: barW / 2, end: true }];
    else {
      const [a, b] = [boundAt(i), boundAt(i + 1)];
      // Two bounds that read the same are shown once, at the end where one is an end.
      if (a && b && a.text === b.text) pair = [b.end && !a.end ? b : a];
      else pair = [a, b].filter((q): q is Bound => q != null);
    }
    const shown = pair.map(place);
    if (shown.length === 2 && shown[0]!.left + shown[0]!.width + LABEL_GAP > shown[1]!.left) {
      const [p, q] = shown as [RevealBound, RevealBound];
      p.left = pad + (i + 0.5) * segW - (p.width + LABEL_GAP + q.width) / 2;
      q.left = p.left + p.width + LABEL_GAP;
    }
    // Inside the legend, both edges; a pair wider than the legend starts at its left edge and widens
    // the live block to fit (`liveWidth`).
    const l = Math.min(...shown.map((q) => q.left));
    const r = Math.max(...shown.map((q) => q.left + q.width));
    const room = Math.max(width, r - l);
    const shift = r > room ? room - r : 0;
    const dx = l + shift < 0 ? -l : shift;
    for (const q of shown) q.left = Math.round((q.left + dx) * 100) / 100;
    return shown;
  });

  // A resting label hides while a class whose bounds it covers or crowds is marked.
  const labels = placed.map(({ text, anchor, x, l, r }): RestingLabel => ({
    text, anchor, x: pad + x,
    hiddenBy: reveal.flatMap((shown, i) =>
      shown.some((q) => Math.min(q.left + q.width + LABEL_GAP / 2, pad + r) - Math.max(q.left - LABEL_GAP / 2, pad + l) > 0) ? [i] : []),
  }));
  const liveWidth = Math.ceil(Math.max(width, ...reveal.flat().map((q) => q.left + q.width)));
  return { segments, segW, labels, reveal, noData, width, liveWidth, height: LEGEND_H };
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
    position: "relative", width: `${model.liveWidth}px`, height: `${model.height}px`,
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
  for (const { text, anchor, x, hiddenBy } of model.labels) {
    const t = doc.createElement("span");
    t.dataset.scaleLabel = "";
    if (hiddenBy.length) t.dataset.revealHides = hiddenBy.join(" ");
    t.textContent = text;
    Object.assign(t.style, { position: "absolute", top: `${BAR_Y + BAR_H + 3}px`, whiteSpace: "nowrap" });
    if (anchor === "end") t.style.right = `${model.liveWidth - x}px`;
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
  // Each class's bounds, shown while its segment is marked: not labels (no data-scale-label), out of
  // the accessibility tree (the segment's name already says its range), and never in the pointer's way.
  model.reveal.forEach((shown, i) => {
    for (const p of shown) {
      const el = doc.createElement("span");
      el.dataset.scaleReveal = String(i);
      el.setAttribute("aria-hidden", "true");
      el.textContent = p.text;
      Object.assign(el.style, {
        display: "none", position: "absolute", left: `${p.left}px`, top: `${REVEAL_TOP}px`, width: `${p.width}px`,
        textAlign: "center", whiteSpace: "nowrap", pointerEvents: "none",
        fontSize: `${REVEAL_FONT_PX}px`, fontWeight: String(REVEAL_WEIGHT), color: COORD_LABEL_DARK,
      });
      block.appendChild(el);
    }
  });
  legend.appendChild(block);
  return legend;
}

/** Ring one item of a live legend: class `cls`'s segment, the no-data swatch (`"nodata"`), or none
 *  (`null`). The ringed item has `is-marked`; every other loses it. A ringed segment's two bounds
 *  show (see `legendModel`), and the resting labels they cover hide; the no-data swatch has none.
 *  `null` restores the resting labels. */
export function markScaleLegend(legend: HTMLElement, cls: number | "nodata" | null): void {
  const key = typeof cls === "number" ? String(cls) : null;
  for (const el of legend.querySelectorAll<HTMLElement>("[data-scale-reveal]")) {
    el.style.display = key != null && el.dataset.scaleReveal === key ? "" : "none";
  }
  for (const el of legend.querySelectorAll<HTMLElement>("[data-reveal-hides]")) {
    el.style.visibility = key != null && el.dataset.revealHides!.split(" ").includes(key) ? "hidden" : "";
  }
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
  for (const { text: str, anchor, x } of model.labels) root.appendChild(text(x, LABEL_BASELINE, str, anchor));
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
