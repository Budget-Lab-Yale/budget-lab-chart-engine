// MountOptions.cardHeight (live only): measure the card and work out the chart height that brings it to
// the target. Shared by every live body (live/chart-body.ts, live/grid-body.ts). Moved from
// render-live.ts.
import type { MountOptions } from "../render-live.js";

/** MountOptions.cardHeight never draws a plot area (the chart less its top and bottom margins)
 *  shorter than this, in px: a target that leaves less makes the card taller than the target. */
export const CARD_HEIGHT_MIN_PLOT = 120;

/** The height of the card's content: from its top to the bottom of its lowest in-flow child, with
 *  that child's bottom margin and the card's bottom padding and border. Not the card's own box,
 *  which a host's layout can stretch past its content (a grid row with `align-items: stretch`):
 *  measured that way, a stretched card reads as too tall however short its chart is drawn, and
 *  every fit would shrink the plot again. 0 when the card has no layout. */
function cardContentHeight(card: HTMLElement): number {
  const box = card.getBoundingClientRect();
  const view = card.ownerDocument.defaultView;
  if (!box.height || !view) return 0;
  const px = (v: string): number => parseFloat(v) || 0;
  let bottom = -Infinity;
  for (const child of Array.from(card.children)) {
    const r = child.getBoundingClientRect();
    if (!r.width && !r.height) continue; // display: none
    const style = view.getComputedStyle(child);
    if (style.position === "absolute" || style.position === "fixed") continue;
    bottom = Math.max(bottom, r.bottom + px(style.marginBottom));
  }
  if (bottom === -Infinity) return 0;
  const own = view.getComputedStyle(card);
  // Never more than the box: a bottom margin that collapses through the card lies outside it.
  return Math.min(box.height, bottom - box.top + px(own.paddingBottom) + px(own.borderBottomWidth));
}

/** MountOptions.cardHeight: the chart height to redraw at so the card's content comes to `target`
 *  px, given it was drawn at `height` and shows `svgs`. Measured, not computed: the header, legend
 *  and footer heights depend on wrapping the engine cannot see. `layout` says how the card answers
 *  a change to the chart's height:
 *  - `stacked`: that many svgs stand one above another (a figure's rows of panes), so the card moves
 *    that many times the change to each;
 *  - `column`: the single chart's column (`.figure-canvas-scroll`). Beside a right legend it shares a
 *    row with the legend column, as tall as the taller of the two, so the chart moves the card only
 *    above the legend's height. The chart fills the room the target leaves, and is never drawn
 *    shorter than the legend: a target the legend alone exceeds is out of reach, and a shorter
 *    chart would leave the card as tall.
 *  "unmeasured" when the card or a chart has no layout (detached, or hidden); null when the card is
 *  within 1px of the target with every plot at least CARD_HEIGHT_MIN_PLOT, or the change rounds to
 *  nothing (a target out of reach, measured again, asks for nothing). */
export function cardFitHeight(
  card: HTMLElement,
  svgs: SVGSVGElement[],
  height: number,
  target: number,
  layout: { stacked: number } | { column: HTMLElement },
): number | null | "unmeasured" {
  const content = cardContentHeight(card);
  if (!content || !svgs.length) return "unmeasured";
  let plot = Infinity;
  for (const svg of svgs) {
    const svgH = svg.getBoundingClientRect().height;
    if (!svgH) return "unmeasured";
    plot = Math.min(plot, svgH - (Number(svg.dataset.marginTop) || 0) - (Number(svg.dataset.marginBottom) || 0));
  }
  if (Math.abs(target - content) <= 1 && plot >= CARD_HEIGHT_MIN_PLOT) return null;
  let change: number;
  if ("stacked" in layout) {
    change = (target - content) / layout.stacked;
  } else {
    const columnH = layout.column.getBoundingClientRect().height;
    const row = layout.column.parentElement;
    const beside = row && row !== card
      ? row.querySelector<HTMLElement>(":scope > .figure-legend-slot--right")?.getBoundingClientRect().height ?? 0
      : 0;
    // The card less the row the chart sits in: what stays whatever height the chart is drawn.
    const fixed = content - Math.max(columnH, beside);
    change = Math.max(target - fixed, beside) - columnH;
  }
  const next = Math.round(Math.max(height + change, height + CARD_HEIGHT_MIN_PLOT - plot));
  return next === height ? null : next;
}

/** `opts.cardHeight`, or undefined for a chart type that sizes to its content. Throws when it is not
 *  a finite number above 0, or when the host also passed `height`. */
export function resolveCardHeight(opts: MountOptions): number | undefined {
  const { cardHeight } = opts;
  if (cardHeight == null) return undefined;
  if (typeof cardHeight !== "number" || !Number.isFinite(cardHeight) || cardHeight <= 0) {
    throw new Error(`mountChart: cardHeight must be a finite number greater than 0, not ${String(cardHeight)}`);
  }
  if (opts.height != null) {
    throw new Error("mountChart: height and cardHeight cannot both be set; pass one or the other");
  }
  const type = opts.spec.chartType;
  return type === "timeline" || type === "treemap" ? undefined : cardHeight;
}
