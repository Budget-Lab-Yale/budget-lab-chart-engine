// Room for the labels that stand past a vertical bar's end or beside a horizontal one: a stack's net totals and a
// waterfall's levels. Here is what is wrong with them as drawn; tick-room.ts lays the chart out again for it.
import { categoryText } from "../spec/section-key";
import { measuredLabelWidth, nameMeets, type NameBox, type PxBox } from "./axes";
import { CAP_EM, DESCENDER_EM } from "./callout-placement";
import { labelBoxes, type BarBox, type LabelBox, type LabelGeometry, type ValueLabel, type ValueLabelKind } from "./label-ink";
import { CAT_LABEL_TOP, LEVEL_AIR } from "./marks/outer-label";
import { TBL } from "./theme";

/** The least px between two labels that stand side by side. */
export const LABEL_AIR_PX = 6;
/** The least between two once they are broken into lines: about a word space, for words that are wider than their step. */
const WORD_AIR_PX = 3;
/** The least px between a value tick's end and a label level with it. */
const TICK_AIR_PX = 4;
/** The least px between a label and a bar that is not its own, as other labels keep (Sylva's "leave more space"). A value
 *  label has no halo to count. */
const BAR_AIR_PX = 4;
/** The least px between a label and what is above or below it. */
export const LINE_AIR_PX = 1;
/** A value tick's last baseline, px above its gridline (axes.ts). */
const TICK_BASELINE_PX = 6 - 0.32 * TBL.size.axis;

/** How a chart's net totals and levels are drawn where their usual form does not work. */
export type LabelPlan =
  /** Each broken into lines no wider than its band step. `lines` is the most any of them takes, for the top margin
   *  of a chart whose value axis cannot run on. */
  | { kind: "wrap"; lines: number }
  | { kind: "out" };

type Fault = "crowded" | "bar" | "cut" | "tick" | "end";

/** What a chart or pane says of its net totals and levels as laid out. */
export interface LabelRoom {
  kind: ValueLabelKind;
  count: number;
  faults: Array<{ why: Fault; text: string; cat: string }>;
  /** Those past the plot's foot, on the category names: the axis runs on for them unless the author pinned its end, and
   *  then they are drawn there. */
  onNames: Array<{ text: string; cat: string; pane?: string }>;
  /** The px its plot has to move right for every label to clear the ticks level with it. */
  tickShort: number;
  /** The most lines a label has. */
  lines: number;
}

export interface LabelScene {
  horizontal: boolean;
  width: number;
  frame: { x0: number; x1: number; y0: number; y1: number };
  domain: [number, number];
  /** The ticks it draws, as printed, and what a tick's end is past its text. */
  ticks: Array<{ value: number; text: string }>;
  plate: number;
  /** The labels are broken to their step. */
  wrapped: boolean;
  bars: BarBox[];
  /** The pane's facet value, in a figure. */
  pane?: string;
}

/** A net total or level that does not fit inside the chart at an end of the value axis its author pinned. */
export interface PastEdge {
  label: ValueLabel;
  end: "min" | "max";
}

/** Those of `labels` that cross the edge of a `width` by `height` svg at a pinned end of the value axis, which would be
 *  cut there on the page and lie on the title or legend in the PNG. One whose value is on the axis is here only where it
 *  crosses the top in the lines it was given: the other ways it may not fit are `labelRoomOf`'s. */
export function labelsPastEdge(
  labels: ValueLabel[],
  geo: LabelGeometry,
  s: { width: number; height: number; domain: [number, number]; pinned: { min?: number; max?: number } },
): PastEdge[] {
  const [from, to] = s.domain;
  return labels.flatMap((label): PastEdge[] => {
    // 0 at the axis' `min` end and 1 at its `max` end, on a reversed axis too.
    const share = (label.value - from) / (to - from);
    const end = share < 0 ? "min" : "max";
    if (label.kind === "segment" || s.pinned[end] == null) return [];
    const box = labelBoxes([label], geo)[0]?.box;
    if (!box) return [];
    const onAxis = share >= 0 && share <= 1;
    const sideways = box.x0 < 0 || box.x1 > s.width;
    const past = onAxis
      ? !geo.horizontal && box.y0 < 0 && (label.whole ?? label.text) === label.text
      : sideways || (!geo.horizontal && (box.y0 < 0 || box.y1 > s.height));
    return past ? [{ label, end }] : [];
  });
}

const oneLabel = (l: ValueLabel, pane?: string): string =>
  `${l.kind === "net" ? "net total" : "level label"} ${JSON.stringify(l.whole ?? l.text)} of category ${JSON.stringify(categoryText(l.cat))}` +
  `${pane != null ? ` in pane ${JSON.stringify(pane)}` : ""}`;

/** The warning for one of them. */
export function pastEdgeWarning({ label, end }: PastEdge, bound: number, pane?: string): string {
  return (
    `${oneLabel(label, pane)} does not fit inside the chart at the pinned end of the value axis (yAxisPolicy.${end}: ${bound}): it is not drawn`
  );
}

/** A category name and its origin in the svg's px. */
export interface PlacedName {
  name: NameBox;
  x: number;
  y: number;
}

/** Those of `labels` past the axis' `min` end that stand on a category name. They are drawn, as a pinned axis is drawn as
 *  set. `namesOf` is called only where one is past it. */
export function labelsOnNames(labels: ValueLabel[], geo: LabelGeometry, domain: [number, number], namesOf: () => PlacedName[]): ValueLabel[] {
  const [from, to] = domain;
  const past = labels.filter((l) => l.kind !== "segment" && (l.value - from) / (to - from) < 0);
  if (!past.length) return [];
  const names = namesOf();
  return past.filter((l) => {
    const box = labelBoxes([l], geo)[0]?.box;
    return box != null && names.some(({ name, x, y }) => nameMeets(name, { x0: box.x0 - x, x1: box.x1 - x, y0: box.y0 - y, y1: box.y1 - y }, LINE_AIR_PX));
  });
}

/** The warning for one of them. */
export const pastOnNameWarning = (label: ValueLabel, bound: number, pane?: string): string =>
  `${oneLabel(label, pane)} lies on the category names, past the pinned end of the value axis (yAxisPolicy.min: ${bound})`;

export function labelRoomOf(labels: LabelBox[], s: LabelScene): LabelRoom | null {
  const [lo, hi] = [Math.min(...s.domain), Math.max(...s.domain)];
  // One past an axis end the author pinned stands past it whatever is done here.
  const own = labels.filter((l) => l.kind !== "segment" && l.value >= lo && l.value <= hi);
  if (!own.length) return null;
  const faults: LabelRoom["faults"] = [];
  const say = (why: Fault, l: LabelBox): void => {
    if (!faults.some((f) => f.why === why && f.cat === l.cat)) faults.push({ why, text: l.whole, cat: categoryText(l.cat) });
  };
  const level = (a: PxBox, b: PxBox): boolean => a.y0 < b.y1 + LINE_AIR_PX && b.y0 < a.y1 + LINE_AIR_PX;
  const air = s.wrapped ? WORD_AIR_PX : LABEL_AIR_PX;
  for (const a of own) {
    for (const b of labels) {
      if (a.cat === b.cat || !level(a.box, b.box)) continue;
      if (a.box.x0 < b.box.x1 + air && b.box.x0 < a.box.x1 + air) { say("crowded", a); break; }
    }
  }
  // The rows of a horizontal chart are spaced for its totals, so beside those only an overlap counts.
  const above = s.horizontal ? 0 : BAR_AIR_PX;
  for (const { box, ...l } of own) {
    const hits = (b: BarBox): boolean =>
      b.cat !== l.cat && box.x0 < b.x1 + BAR_AIR_PX && b.x0 < box.x1 + BAR_AIR_PX && box.y0 < b.y1 + above && b.y0 < box.y1 + above;
    if (s.bars.some(hits)) say("bar", { ...l, box });
  }
  const ticks = s.horizontal ? [] : s.ticks.map((t): PxBox => {
    const lines = t.text.split("\n");
    const base = s.frame.y1 - ((t.value - s.domain[0]) / (s.domain[1] - s.domain[0])) * (s.frame.y1 - s.frame.y0) - TICK_BASELINE_PX;
    return {
      x0: 0,
      x1: Math.max(...lines.map((l) => measuredLabelWidth(l, TBL.size.axis))) + s.plate,
      y0: base - (lines.length - 1 + CAP_EM) * TBL.size.axis,
      y1: base + DESCENDER_EM * TBL.size.axis,
    };
  });
  const onNames: LabelRoom["onNames"] = [];
  let tickShort = 0;
  for (const l of own) {
    // A horizontal chart's category names stand left of its plot.
    if (l.box.x0 < (s.horizontal ? s.frame.x0 : 0) || l.box.x1 > s.width) say("cut", l);
    const [broken, low] = [l.text !== l.whole, !s.horizontal && l.box.y1 > s.frame.y1 + LINE_AIR_PX];
    if (broken && (l.box.y0 < 0 || low)) say("end", l);
    else if (low && l.box.y1 > s.frame.y1 + CAT_LABEL_TOP - 2 * LEVEL_AIR) onNames.push({ text: l.whole, cat: categoryText(l.cat), pane: s.pane });
    for (const t of ticks) {
      if (!level(l.box, t) || l.box.x0 >= t.x1 + TICK_AIR_PX) continue;
      say("tick", l);
      tickShort = Math.max(tickShort, t.x1 + TICK_AIR_PX - l.box.x0);
    }
  }
  return { kind: own[0]!.kind, count: own.length, faults, onNames, tickShort, lines: Math.max(...own.map((l) => l.text.split("\n").length)) };
}

const WHY: Record<Fault, string> = {
  crowded: "run into each other",
  bar: "lie on or against the bars beside them",
  cut: "do not fit inside the chart",
  tick: "lie on the value ticks",
  end: "run past the end of the value axis",
};

const named = (of: Array<{ text: string; cat: string; pane?: string }>): string => {
  const names = [...new Set(of.map((f) => `${JSON.stringify(f.text)} of category ${JSON.stringify(f.cat)}${f.pane != null ? `, pane ${JSON.stringify(f.pane)}` : ""}`))];
  return `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
};
const NOUN = (r: LabelRoom): string => (r.kind === "net" ? "net totals" : "level labels");
const OFF = (r: LabelRoom): string => (r.kind === "net" ? "set barStack.netDisplay to none" : "turn valueLabels.show off");

/** The warning for labels drawn on the category names, under an axis end the author pinned. */
export function onNamesWarning(rooms: LabelRoom[]): string | null {
  const of = rooms.filter((r) => r.onNames.length);
  if (!of.length) return null;
  return (
    `the value axis ends too close to the bars for these ${NOUN(of[0]!)}, which lie on the category names: ${named(of.flatMap((r) => r.onNames))}. ` +
    `To fix it, leave that end of the axis to the chart or move it further out (yAxisPolicy), or ${OFF(of[0]!)}`
  );
}

/** The warning for net totals or levels that no layout had room for: left out, or `kept` because the author asked
 *  for them by name. */
export function labelRoomWarning(rooms: LabelRoom[], horizontal: boolean, kept: boolean): string {
  const of = rooms.filter((r) => r.faults.length);
  const faults = of.flatMap((r) => r.faults);
  const why = (Object.keys(WHY) as Fault[]).filter((w) => faults.some((f) => f.why === w)).map((w) => WHY[w]);
  return (
    `the ${NOUN(of[0]!)} ${why.join(" and ")}${horizontal ? "" : ", even broken into lines"} (${named(faults)}), so ` +
    (kept ? `they are drawn that way because barStack.netDisplay is "text"` : "the chart leaves all of them out") +
    `. To fix it, show fewer decimals (valueLabels.decimals), shorten the value prefix or suffix, ${horizontal ? "" : "draw fewer categories, "}or ` +
    OFF(of[0]!)
  );
}
