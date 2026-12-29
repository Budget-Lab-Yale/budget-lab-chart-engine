// Room for the labels that stand past a vertical bar's end or beside a horizontal one: a stack's net totals and a
// waterfall's levels. Here is what is wrong with them as drawn; tick-room.ts lays the chart out again for it.
import { categoryText } from "../spec/section-key";
import { measuredLabelWidth, type PxBox } from "./axes";
import { CAP_EM, DESCENDER_EM } from "./callout-placement";
import type { BarBox, LabelBox, ValueLabelKind } from "./label-ink";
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
