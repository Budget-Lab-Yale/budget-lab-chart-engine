// The ink of a value label (a stack's segment labels and net totals, a waterfall's levels) that runs onto
// colours it was not picked for: another bar, or the page beside its own. The print port has the same rule and
// warns in the same words (latex-templates lua/tblchart_bar.lua `label_ink`, `label_warning`): change both.
import { categoryText } from "../spec/section-key";
import { measuredLabelWidth, type PxBox } from "./axes";
import { CARD, READS_AT, fillsUnder, inkOver, scoreOver, type PaintedBox } from "./callout-ink";
import { CAP_EM, DESCENDER_EM } from "./callout-placement";
import { parseCssColor } from "./palette";

export type ValueLabelKind = "segment" | "net" | "level";

/** A value label as its builder draws it, for assemblePlot to ink once the px geometry is final. */
export interface ValueLabel {
  kind: ValueLabelKind;
  cat: string;
  /** Its place on the value axis, and its px offsets from there: across, and down to its first baseline. */
  value: number;
  dx: number;
  baseline: number;
  text: string;
  /** Its text before the engine broke it into lines, which warnings name. */
  whole?: string;
  size: number;
  /** Its weight's width over measuredLabelWidth's medium. */
  bold: number;
  anchor: "start" | "middle" | "end";
  /** The ink it has unless another reads better. */
  ink: string;
  setInk: (ink: string) => void;
  /** A darker shade of `ink`, tried where `ink` does not read and before any other. */
  shade?: string;
  /** Leaves the label out. A label that has this has to fit the segment it stands on. */
  drop?: () => void;
  /** Leaves a net total or level out: one past the chart's edge (label-room.ts `labelsPastEdge`). */
  omit?: () => void;
  /** A segment label that is not on its own series' segment: the category's rows are out of series order. */
  outOfOrder?: boolean;
}

/** A bar or stack segment as a builder draws it, in drawing order: its ends on the value axis, low to high,
 *  and the colours painted in it. */
export interface ValueBar {
  cat: string;
  lo: number;
  hi: number;
  fills: string[];
}

/** What a mark builder reports for its value labels' ink. */
export interface ValueLabelLayer {
  labels: ValueLabel[];
  bars: ValueBar[];
  /** The value axis' ends, where the bars are cut at them. */
  clip?: [number, number];
  /** A mark that paints its labels one ink until one of them takes another, and the mark that then does. */
  uniform?: { mark: unknown; inked: () => unknown };
}

/** A value label whose ink does not read on everything under it. */
export interface ValueLabelNote {
  kind: ValueLabelKind;
  text: string;
  category: string;
  pane?: string;
  fills: string[];
  ink: string;
  score: number;
  outOfOrder: boolean;
}

/** The px of a category's bar, and of a value along the axis it runs on. */
export interface LabelGeometry {
  horizontal: boolean;
  /** The px across the value axis that a category's bar covers. */
  across: (cat: string) => [number, number] | null;
  along: (v: number) => number;
  /** `barStack.segmentGap`, and the least a segment keeps (assemble-plot.ts applySegmentGap). */
  gap?: { px: number; floor: number };
}

/** Characters whose ink goes below the baseline. */
const DESCENDS = /[gjpqyQ,;()[\]{}|@$_]/;

/** A label's ink: each line from its cap height to its baseline, and a box below it for each character that
 *  goes lower. A blank line has none. */
function glyphBoxes(l: ValueLabel, x: number, y: number): PxBox[] {
  const wide = (s: string): number => measuredLabelWidth(s, l.size) * l.bold;
  return l.text.split("\n").flatMap((line, i): PxBox[] => {
    if (!line.trim()) return [];
    const w = wide(line);
    const x0 = x + l.dx - (l.anchor === "middle" ? w / 2 : l.anchor === "end" ? w : 0);
    const base = y + l.baseline + i * l.size;
    const chars = [...line];
    return [
      { x0, x1: x0 + w, y0: base - CAP_EM * l.size, y1: base },
      ...chars.flatMap((ch, k): PxBox[] => {
        if (!DESCENDS.test(ch)) return [];
        const from = x0 + wide(chars.slice(0, k).join(""));
        return [{ x0: from, x1: from + wide(ch), y0: base, y1: base + DESCENDER_EM * l.size }];
      }),
    ];
  });
}

/** A value label as laid out: the px its lines cover, from the first one's cap height to the last one's descender. */
export interface LabelBox {
  kind: ValueLabelKind;
  cat: string;
  value: number;
  text: string;
  /** As ValueLabel.whole, or `text`. */
  whole: string;
  box: PxBox;
}

/** A bar or segment as painted. */
export type BarBox = PaintedBox & { cat: string };

/** Where each label that is drawn stands. */
export function labelBoxes(labels: ValueLabel[], geo: LabelGeometry): LabelBox[] {
  return labels.flatMap((l): LabelBox[] => {
    const at = geo.across(l.cat);
    const v = geo.along(l.value);
    const lines = l.text.split("\n");
    const w = Math.max(...lines.map((s) => measuredLabelWidth(s, l.size))) * l.bold;
    if (!at || !Number.isFinite(v) || !l.text.trim()) return [];
    const mid = (at[0] + at[1]) / 2;
    const x = (geo.horizontal ? v : mid) + l.dx - (l.anchor === "middle" ? w / 2 : l.anchor === "end" ? w : 0);
    const y = (geo.horizontal ? mid : v) + l.baseline;
    return [{ kind: l.kind, cat: l.cat, value: l.value, text: l.text, whole: l.whole ?? l.text, box: { x0: x, x1: x + w, y0: y - CAP_EM * l.size, y1: y + (lines.length - 1 + DESCENDER_EM) * l.size } }];
  });
}

/** `color` as #RRGGBB, or as written where it is not a colour that has one. */
function hexOf(color: string): string {
  const c = parseCssColor(color);
  const hex = (v: number): string => Math.round(v).toString(16).padStart(2, "0");
  return c && c.opacity >= 1 ? `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`.toUpperCase() : color;
}

/** The px a label may stick out of its segment and still fit it, for the widths being estimates. */
const FIT_SLACK_PX = 0.5;

/** Leave out each segment label that does not fit its segment, give the others the ink that reads best on every
 *  colour under it, and report those on which none reads. A label's own ink stays where it reads on them all, or no
 *  other does better. */
export function inkValueLabels({ labels, bars, clip }: ValueLabelLayer, geo: LabelGeometry, pane?: string): { changed: boolean; dropped: boolean; notes: ValueLabelNote[]; kept: ValueLabel[]; painted: BarBox[] } {
  const ends = clip ? [geo.along(clip[0]), geo.along(clip[1])].sort((a, b) => a - b) : null;
  const cut = (v: number): number => (ends ? Math.min(Math.max(v, ends[0]!), ends[1]!) : v);
  type Drawn = { from: number; to: number; wasTo: number; bar: ValueBar };
  const byCat = new Map<string, Drawn[]>();
  const drawn = bars.map((bar): Drawn => {
    const [a, b] = [geo.along(bar.lo), geo.along(bar.hi)];
    const d = { from: Math.min(a, b), to: Math.max(a, b), wasTo: Math.max(a, b), bar };
    byCat.set(bar.cat, [...(byCat.get(bar.cat) ?? []), d]);
    return d;
  });
  if (geo.gap) {
    for (const stack of byCat.values()) {
      for (const d of [...stack].sort((a, b) => a.from - b.from).slice(0, -1)) {
        if (d.to > d.from) d.to = d.from + Math.max(geo.gap.floor, d.to - d.from - geo.gap.px);
      }
    }
  }
  const boxOf = ({ from, to, bar }: Drawn): PaintedBox | null => {
    const at = geo.across(bar.cat);
    const [v0, v1] = [cut(from), cut(to)];
    if (!at || !(v1 > v0)) return null;
    return { ...(geo.horizontal ? { x0: v0, x1: v1, y0: at[0], y1: at[1] } : { x0: at[0], x1: at[1], y0: v0, y1: v1 }), fills: bar.fills };
  };
  const painted = drawn.flatMap((d): BarBox[] => { const box = boxOf(d); return box ? [{ ...box, cat: d.bar.cat }] : []; });
  let changed = false;
  let dropped = false;
  const notes: ValueLabelNote[] = [];
  const out = new Set<ValueLabel>();
  for (const l of labels) {
    const at = geo.across(l.cat);
    let v = geo.along(l.value);
    if (!at || !Number.isFinite(v)) continue;
    // The segment it stands on, whose middle the gap moves it to.
    const on = l.kind === "segment" ? byCat.get(l.cat)?.find((d) => v > d.from && v < d.wasTo) : undefined;
    if (on && geo.gap) v += (cut(on.to) - cut(on.wasTo)) / 2;
    const mid = (at[0] + at[1]) / 2;
    const boxes = glyphBoxes(l, geo.horizontal ? v : mid, geo.horizontal ? mid : v);
    if (!boxes.length) continue;
    if (l.drop) {
      const seg = on && boxOf(on);
      const fits = seg && boxes.every((b) =>
        b.x0 >= seg.x0 - FIT_SLACK_PX && b.x1 <= seg.x1 + FIT_SLACK_PX && b.y0 >= seg.y0 - FIT_SLACK_PX && b.y1 <= seg.y1 + FIT_SLACK_PX);
      if (!fits) {
        l.drop();
        out.add(l);
        dropped = true;
        continue;
      }
    }
    const under = new Set(boxes.flatMap((b) => fillsUnder(b, painted) ?? [CARD]).map(hexOf));
    const fills = [...under].filter((c) => c !== CARD).concat(under.has(CARD) ? [CARD] : []);
    const own = scoreOver(l.ink, fills);
    if (own === null || own >= READS_AT) continue;
    const shaded = l.shade ? (scoreOver(l.shade, fills) ?? 0) : 0;
    const first = shaded > own ? { ink: l.shade!, score: shaded } : { ink: l.ink, score: own };
    const best = first.score >= READS_AT ? first : inkOver(fills);
    const { ink, score } = best.score > first.score ? best : first;
    if (ink !== l.ink) {
      l.setInk(ink);
      changed = true;
    }
    if (score < READS_AT) {
      notes.push({ kind: l.kind, text: l.whole ?? l.text, category: categoryText(l.cat), ...(pane != null ? { pane } : {}), fills, ink, score, outOfOrder: l.outOfOrder === true });
    }
  }
  return { changed, dropped, notes, kept: labels.filter((l) => !out.has(l)), painted };
}

const KINDS: ReadonlyArray<{ kind: ValueLabelKind; one: string; off: string }> = [
  { kind: "segment", one: "segment label", off: "turn valueLabels.show off" },
  { kind: "net", one: "net total", off: "set barStack.netDisplay to none" },
  { kind: "level", one: "level label", off: "turn valueLabels.show off" },
];

/** One warning for each kind of label in `notes`, word for word as print's (`label_warning`). */
export function valueLabelWarnings(notes: ValueLabelNote[], horizontal: boolean): string[] {
  return KINDS.flatMap(({ kind, one, off }) => {
    const of = notes.filter((n) => n.kind === kind);
    if (!of.length) return [];
    const linesOf = (n: ValueLabelNote): number => n.text.split("\n").length;
    const named = of.map((n) =>
      `${JSON.stringify(n.text)} of category ${JSON.stringify(n.category)}${n.pane != null ? `, pane ${JSON.stringify(n.pane)}` : ""} ` +
      `(${linesOf(n) > 1 ? `its ${linesOf(n)} lines ` : ""}over ${n.fills.join(", ")}; drawn in ${n.ink}, which reaches ${Math.floor(n.score)}` +
      `${n.outOfOrder ? "; the category's rows are out of series order" : ""})`);
    const inOrder = of.filter((n) => !n.outOfOrder);
    const several = inOrder.some((n) => linesOf(n) > 1);
    const single = inOrder.some((n) => linesOf(n) === 1);
    const fixes = [
      ...(inOrder.length < of.length ? ["order the category's rows by series (or set barStack.stackOrder to the rows' order)"] : []),
      ...(several ? ["take the line breaks out of the value prefix and suffix"] : []),
      ...(single ? ["show fewer decimals (valueLabels.decimals)"] : []),
      ...(several || single ? ["shorten the value prefix or suffix"] : []),
      ...(single && !horizontal ? ["draw fewer categories"] : []),
      `or ${off}`,
    ];
    return [
      `${of.length} ${one}${of.length === 1 ? " lies" : "s lie"} over colours on which no text colour reads ` +
      `(a lightness difference of ${READS_AT} on every one): ${named.join(", ")}. To fix it, ${fixes.join(", ")}`,
    ];
  });
}
