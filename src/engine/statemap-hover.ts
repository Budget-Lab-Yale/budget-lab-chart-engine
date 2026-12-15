// State map hover and keyboard, live only. Pointing at a state, or focusing it from the keyboard (Tab,
// or an arrow key from a focused neighbour), draws a 2px navy ring around its shape (a tile, an
// outline, DC's circle) and shows the shared tooltip card. The pointer wins while it is on a state;
// when it leaves, the keyboard-focused state (if any) shows again. The card holds the state's name, its value line ("No data", else the
// value with its affixes, rounded as every hover value is: `tooltip_decimals`, `tooltip_units`,
// `tooltip_significant_digits`), and its note below a divider. With neither pointer nor keyboard focus on a
// state the static render is restored exactly, so a redraw (or the PNG export, which re-renders from
// the spec) never sees hover state. The card lives outside the svg, so the returned detach hides it
// on every redraw and on unmount.
//
// Linked to the colour-scale legend (scale-legend.ts), when the map has one: pointing at or focusing
// a legend segment gives that class's states `statemap-class-hit` and dims every other state
// (`tbl-dimmed`, the house hover-to-dim at 0.15 opacity), and the no-data swatch does the same for
// the states with no value; the state the map shows rings its own segment (or the no-data swatch).
// Leaving restores both.
import { escapeHtml } from "./util";
import { getSharedTooltip, tooltipOwnership, listen, type HoverDetach } from "./crosshair";
import {
  STATEMAP_CALLOUT_CLASS, STATEMAP_DOT_CLASS, STATEMAP_PATH_CLASS, STATEMAP_PROXY_CLASS, STATEMAP_RING, STATEMAP_STATE_CLASS, STATEMAP_TILE_CLASS,
  type StatemapLayout, type StatemapStateInfo,
} from "./marks/statemap";
import type { StatemapHoverCtx } from "../spec/hooks";
import type { CardHooks } from "./crosshair/card";
import type { ColorScale } from "./color-scale";
import { markScaleLegend } from "./scale-legend";

const SVG_NS = "http://www.w3.org/2000/svg";
/** A state in the hovered legend class. */
export const STATEMAP_CLASS_HIT = "statemap-class-hit";
/** Every other state while a legend class is hovered (styles.ts: opacity 0.15). */
export const STATEMAP_DIMMED = "tbl-dimmed";
const r2 = (v: number): number => Math.round(v * 100) / 100;

/** A map has no panes, so no `facet`. */
type StatemapCardHooks = Pick<CardHooks, "tooltipHook" | "tooltipHeader">;

/** The card's HTML for one state: the header (its name, or `hooks.tooltipHeader`'s text, escaped),
 *  the value line, and the note below a divider (none when blank). `hooks.tooltip` may replace it:
 *  its ctx names the state by abbreviation (`category`) and carries its value under `""`, as a
 *  single-series chart's, or none for a state with no data. */
export function statemapCardHtml(s: StatemapStateInfo, hooks: StatemapCardHooks = {}): string {
  const hooked = hooks.tooltipHeader?.({ kind: "statemap", rendered: s.name, category: s.abbr });
  let html = `<div class="tbl-tooltip-head">${escapeHtml(hooked ?? s.name)}</div>`;
  html += `<div class="tbl-tooltip-row"><span><span class="tbl-tooltip-value">${escapeHtml(s.valueText)}</span></span></div>`;
  if (s.note) html += `<div class="tbl-tooltip-note">${escapeHtml(s.note)}</div>`;
  if (!hooks.tooltipHook) return html;
  const values: Record<string, number> = s.value != null ? { "": s.value } : {};
  return hooks.tooltipHook({ kind: "statemap", category: s.abbr, series: s.value != null ? [""] : [], values, rendered: html }) ?? html;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0],
};

/** What a step to the side costs, in steps ahead, when an arrow key picks a neighbour: 2 between
 *  tiles, so Down from Alaska reaches Washington rather than Hawaii; 3 between outline centroids,
 *  so Left from Kansas reaches Colorado rather than Nebraska, whose centroid is nearer but well
 *  to the north. */
export const SIDE_STEP_COST: Readonly<Record<StatemapLayout, number>> = { tiles: 2, outline: 3 };

/** The state an arrow key moves to from `from`: the nearest state in that direction, measured from
 *  each state's `at` (its tile's column and row, or its outline centroid), preferring one in the
 *  same row (left/right) or column (up/down) by `sideCost` (SIDE_STEP_COST). Null at the map's
 *  edge. */
export function statemapNeighbour(
  states: readonly StatemapStateInfo[], from: StatemapStateInfo, key: string, sideCost: number = SIDE_STEP_COST.tiles,
): StatemapStateInfo | null {
  const dir = ARROWS[key];
  if (!dir) return null;
  const [dr, dc] = dir;
  let best: StatemapStateInfo | null = null;
  let bestScore = Infinity;
  let bestAcross = Infinity;
  for (const s of states) {
    const [x, y] = s.at;
    const along = dr !== 0 ? (y - from.at[1]) * dr : (x - from.at[0]) * dc;
    if (along <= 0) continue;
    const across = Math.abs(dr !== 0 ? x - from.at[0] : y - from.at[1]);
    const score = along + sideCost * across;
    if (score < bestScore || (score === bestScore && across < bestAcross)) {
      best = s;
      bestScore = score;
      bestAcross = across;
    }
  }
  return best;
}

/** Wire hover, focus and arrow keys on every `g.statemap-state`, paired by `data-state` with
 *  `states` (statemapModel's). Returns its HoverDetach (crosshair.ts): removes the listeners, takes
 *  the ring down, and hides the card if this map is the one showing it. */
export function attachStatemapHover(
  svg: SVGSVGElement,
  opts: {
    states: readonly StatemapStateInfo[];
    /** The layout drawn (statemapModel's), for the arrow keys' side-step cost. Default `tiles`. */
    layout?: StatemapLayout;
    showTooltip: boolean;
    tooltipContainer?: HTMLElement;
    /** Fires with each state the map shows (see the pointer/focus rule below), and with `null` when
     *  it shows none any more or the detach ends it. Ahead of the `showTooltip` gate. */
    onHover?: (ctx: StatemapHoverCtx | null) => void;
    /** The scale the map is filled by and its live legend (scaleLegendHtml), for the linked hover.
     *  Either absent: no linking. */
    scale?: ColorScale;
    legend?: HTMLElement;
  } & StatemapCardHooks,
): HoverDetach {
  const doc = svg.ownerDocument;
  const groups = Array.from(svg.querySelectorAll<SVGGElement>(`g.${STATEMAP_STATE_CLASS}`));
  if (!groups.length) return () => {};
  const byAbbr = new Map(opts.states.map((s) => [s.abbr, s]));
  const groupOf = new Map(groups.map((g) => [g.getAttribute("data-state") ?? "", g]));
  const tip = opts.showTooltip ? getSharedTooltip(doc, opts.tooltipContainer) : null;
  const card = tooltipOwnership(tip);
  const unlisteners: Array<() => void> = [];
  let ring: SVGElement | null = null;
  let active: string | null = null;
  let detached = false; // set by the detach; a host callback mid-show may run it
  // What the map shows: the state under the pointer, else the state with keyboard focus. Focus a
  // pointer press gave (a click) is not keyboard focus: the press sets `pressing` until it ends, so
  // the focus it causes is not recorded, and the card goes with the pointer.
  let pointed: StatemapStateInfo | null = null;
  let keyFocus: StatemapStateInfo | null = null;
  let pressing = false;

  // The linked legend: the class a legend item points at (pointer first, then keyboard focus), and
  // the class of the state the map shows.
  type Cls = number | "nodata";
  const legend = opts.scale ? opts.legend : undefined;
  const classOfState = (s: StatemapStateInfo): Cls => {
    const i = s.value == null ? -1 : opts.scale!.classOf(s.value);
    return i < 0 ? "nodata" : i;
  };
  let segPointed: Cls | null = null;
  let segFocus: Cls | null = null;
  let shownCls: Cls | null = null;
  // Every drawn piece of a state (its group, and on the outline its abbreviation, offshore label,
  // leader and no-data dash), not a `map.labels` callout.
  const statePieces = Array.from(svg.querySelectorAll<SVGElement>(`[data-state]:not(.${STATEMAP_CALLOUT_CLASS})`));
  const paintLegend = (): void => {
    if (!legend) return;
    const seg = segPointed ?? segFocus;
    for (const el of statePieces) {
      const s = byAbbr.get(el.getAttribute("data-state") ?? "");
      const hit = seg != null && s != null && classOfState(s) === seg;
      el.classList.toggle(STATEMAP_DIMMED, seg != null && !hit);
      if (el.classList.contains(STATEMAP_STATE_CLASS)) el.classList.toggle(STATEMAP_CLASS_HIT, hit);
    }
    markScaleLegend(legend, seg ?? shownCls);
  };

  const clear = (): void => {
    ring?.remove();
    ring = null;
  };
  const hide = (): void => {
    clear();
    if (shownCls != null) {
      shownCls = null;
      paintLegend();
    }
    card.release();
    if (active !== null) {
      active = null;
      opts.onHover?.(null);
    }
  };
  const placeAt = (x: number, y: number, avoid?: DOMRect): void => {
    if (!tip) return;
    const offset = 14;
    const win = doc.defaultView!;
    let left = x + offset;
    let top = y + offset;
    if (left + tip.offsetWidth + 4 > win.innerWidth) left = (avoid ? avoid.left : x) - tip.offsetWidth - offset;
    if (top + tip.offsetHeight + 4 > win.innerHeight) top = (avoid ? avoid.top : y) - tip.offsetHeight - offset;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${Math.max(4, top)}px`;
  };

  /** Ring the state and show its card; `at` places the card (the pointer, or the tile's corner). */
  const show = (s: StatemapStateInfo, g: SVGGElement, at: () => void): void => {
    clear();
    const tile = g.querySelector<SVGRectElement>(`rect.${STATEMAP_TILE_CLASS}`);
    const path = tile ? null : g.querySelector<SVGPathElement>(`path.${STATEMAP_PATH_CLASS}`);
    const dot = tile || path ? null : g.querySelector<SVGCircleElement>(`circle.${STATEMAP_DOT_CLASS}`);
    // Appended last so no neighbour covers it.
    let o: SVGElement | null = null;
    if (tile) {
      // Inset 1px so the whole 2px stroke sits on the tile.
      const num = (a: string): number => Number(tile.getAttribute(a) ?? 0);
      o = doc.createElementNS(SVG_NS, "rect");
      o.setAttribute("x", String(r2(num("x") + 1)));
      o.setAttribute("y", String(r2(num("y") + 1)));
      o.setAttribute("width", String(r2(Math.max(0, num("width") - 2))));
      o.setAttribute("height", String(r2(Math.max(0, num("height") - 2))));
      o.setAttribute("rx", tile.getAttribute("rx") ?? "0");
    } else if (path) {
      // On the state's own outline: the stroke straddles the border it shares with its neighbours.
      o = doc.createElementNS(SVG_NS, "path");
      o.setAttribute("d", path.getAttribute("d") ?? "");
      o.setAttribute("stroke-linejoin", "round");
    } else if (dot) {
      // Just outside DC's circle, so the circle's fill still shows.
      o = doc.createElementNS(SVG_NS, "circle");
      o.setAttribute("cx", dot.getAttribute("cx") ?? "0");
      o.setAttribute("cy", dot.getAttribute("cy") ?? "0");
      o.setAttribute("r", String(r2(Number(dot.getAttribute("r") ?? 0) + 1)));
    }
    if (o) {
      o.setAttribute("class", "statemap-ring");
      o.setAttribute("fill", "none");
      o.setAttribute("stroke", STATEMAP_RING);
      o.setAttribute("stroke-width", "2");
      o.setAttribute("pointer-events", "none");
      o.setAttribute("aria-hidden", "true");
      svg.append(o);
      ring = o;
    }
    if (legend && shownCls !== classOfState(s)) {
      shownCls = classOfState(s);
      paintLegend();
    }
    if (active !== s.abbr) {
      active = s.abbr;
      if (opts.onHover) {
        opts.onHover({ kind: "statemap", state: s.abbr, value: s.value });
        if (detached) return; // the host tore the chart down from inside onHover
      }
    }
    if (!tip) return;
    const html = statemapCardHtml(s, opts);
    if (detached) return; // a card hook tore the chart down
    tip.innerHTML = html;
    card.show();
    at();
  };

  const atTile = (g: SVGGElement) => (): void => {
    const box = g.getBoundingClientRect();
    placeAt(box.right, box.bottom, box);
  };
  /** Show what the pointer and keyboard focus leave: the pointed state, at `at` (the pointer), else
   *  the keyboard-focused one, at its tile; nothing when neither. */
  const update = (at?: () => void): void => {
    const s = pointed ?? keyFocus;
    if (!s) {
      hide();
      return;
    }
    const g = groupOf.get(s.abbr)!;
    // The pointed state keeps its card where the pointer put it unless the pointer moved it.
    show(s, g, at ?? (s === pointed ? () => {} : atTile(g)));
  };

  // A press ends wherever the pointer is released, on the map or off it.
  const released = (): void => { pressing = false; };
  unlisteners.push(listen(doc, { pointerup: released, pointercancel: released }));

  /** The pointer handlers of state `s`, on its group and on each of its proxies. */
  const pointerHandlers = (s: StatemapStateInfo): Record<string, EventListener> => ({
    pointerenter: ((evt: PointerEvent) => {
      pointed = s;
      update(() => placeAt(evt.clientX, evt.clientY));
    }) as EventListener,
    pointermove: ((evt: PointerEvent) => { if (pointed === s) placeAt(evt.clientX, evt.clientY); }) as EventListener,
    pointerleave: () => {
      if (pointed !== s) return;
      pointed = null;
      update();
    },
    pointerdown: () => { pressing = true; },
  });
  // A proxy (DC's circle as painted on top, an offshore label's box) points at its state.
  for (const p of svg.querySelectorAll<SVGElement>(`.${STATEMAP_PROXY_CLASS}[data-state]`)) {
    const s = byAbbr.get(p.getAttribute("data-state") ?? "");
    if (s && groupOf.has(s.abbr)) unlisteners.push(listen(p, pointerHandlers(s)));
  }

  for (const g of groups) {
    const s = byAbbr.get(g.getAttribute("data-state") ?? "");
    if (!s) continue;
    // The ring marks focus; the browser's own outline would draw around the group's bounding box.
    g.style.outline = "none";
    unlisteners.push(listen(g, {
      ...pointerHandlers(s),
      focus: () => {
        keyFocus = pressing ? null : s;
        pressing = false;
        update();
      },
      blur: () => {
        if (keyFocus === s) keyFocus = null;
        update();
      },
      keydown: ((evt: KeyboardEvent) => {
        const next = statemapNeighbour(opts.states, s, evt.key, SIDE_STEP_COST[opts.layout ?? "tiles"]);
        if (!ARROWS[evt.key]) return;
        // An arrow never scrolls the page from a state, even at the grid's edge.
        evt.preventDefault();
        if (next) groupOf.get(next.abbr)?.focus();
      }) as EventListener,
    }));
  }
  if (legend) {
    for (const el of legend.querySelectorAll<HTMLElement>("[data-scale-swatch], [data-scale-nodata]")) {
      const cls: Cls = el.dataset.scaleNodata != null ? "nodata" : Number(el.dataset.class);
      unlisteners.push(listen(el, {
        pointerenter: () => { segPointed = cls; paintLegend(); },
        pointerleave: () => { if (segPointed === cls) segPointed = null; paintLegend(); },
        // As on a state: focus a click gives is not keyboard focus, so the class goes with the pointer.
        pointerdown: () => { pressing = true; },
        focus: () => {
          segFocus = pressing ? null : cls;
          pressing = false;
          paintLegend();
        },
        blur: () => { if (segFocus === cls) segFocus = null; paintLegend(); },
      }));
    }
  }

  return () => {
    detached = true;
    for (const off of unlisteners) off();
    hide();
    segPointed = null;
    segFocus = null;
    paintLegend();
  };
}
