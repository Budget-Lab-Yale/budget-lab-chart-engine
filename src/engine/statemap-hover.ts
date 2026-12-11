// State map hover and keyboard, live only. Pointing at a state, or focusing it from the keyboard (Tab,
// or an arrow key from a focused neighbour), draws a 2px navy ring around its tile and shows the
// shared tooltip card. The pointer wins while it is on a state; when it leaves, the keyboard-focused
// state (if any) shows again. The card holds the state's name, its value line ("No data", else the
// `tooltip_text_column` cell, else the value with its affixes, in words under
// `tooltip_value_words`), and its note below a divider. With neither pointer nor keyboard focus on a
// state the static render is restored exactly, so a redraw (or the PNG export, which re-renders from
// the spec) never sees hover state. The card lives outside the svg, so the returned detach hides it
// on every redraw and on unmount.
import { escapeHtml } from "./util";
import { getSharedTooltip, tooltipOwnership, listen, type HoverDetach } from "./crosshair";
import { STATEMAP_RING, STATEMAP_STATE_CLASS, STATEMAP_TILE_CLASS, type StatemapStateInfo } from "./marks/statemap";
import type { StatemapHoverCtx } from "../spec/hooks";
import type { CardHooks } from "./crosshair/card";

const SVG_NS = "http://www.w3.org/2000/svg";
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

/** The state an arrow key moves to from `from`: the nearest tile in that direction, preferring one
 *  in the same row (left/right) or column (up/down). A step to the side costs two steps ahead, so
 *  Down from Alaska reaches Washington rather than Hawaii. Null at the grid's edge. */
export function statemapNeighbour(states: readonly StatemapStateInfo[], from: StatemapStateInfo, key: string): StatemapStateInfo | null {
  const dir = ARROWS[key];
  if (!dir) return null;
  const [dr, dc] = dir;
  let best: StatemapStateInfo | null = null;
  let bestScore = Infinity;
  let bestAcross = Infinity;
  for (const s of states) {
    const along = dr !== 0 ? (s.row - from.row) * dr : (s.col - from.col) * dc;
    if (along <= 0) continue;
    const across = Math.abs(dr !== 0 ? s.col - from.col : s.row - from.row);
    const score = along + 2 * across;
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
    showTooltip: boolean;
    tooltipContainer?: HTMLElement;
    /** Fires with each state the map shows (see the pointer/focus rule below), and with `null` when
     *  it shows none any more or the detach ends it. Ahead of the `showTooltip` gate. */
    onHover?: (ctx: StatemapHoverCtx | null) => void;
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
  let ring: SVGRectElement | null = null;
  let active: string | null = null;
  let detached = false; // set by the detach; a host callback mid-show may run it
  // What the map shows: the state under the pointer, else the state with keyboard focus. Focus a
  // pointer press gave (a click) is not keyboard focus: the press sets `pressing` until it ends, so
  // the focus it causes is not recorded, and the card goes with the pointer.
  let pointed: StatemapStateInfo | null = null;
  let keyFocus: StatemapStateInfo | null = null;
  let pressing = false;

  const clear = (): void => {
    ring?.remove();
    ring = null;
  };
  const hide = (): void => {
    clear();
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
    if (tile) {
      // Appended last so no neighbour covers it; inset 1px so the whole 2px stroke sits on the tile.
      const num = (a: string): number => Number(tile.getAttribute(a) ?? 0);
      const o = doc.createElementNS(SVG_NS, "rect");
      o.setAttribute("x", String(r2(num("x") + 1)));
      o.setAttribute("y", String(r2(num("y") + 1)));
      o.setAttribute("width", String(r2(Math.max(0, num("width") - 2))));
      o.setAttribute("height", String(r2(Math.max(0, num("height") - 2))));
      o.setAttribute("rx", tile.getAttribute("rx") ?? "0");
      o.setAttribute("class", "statemap-ring");
      o.setAttribute("fill", "none");
      o.setAttribute("stroke", STATEMAP_RING);
      o.setAttribute("stroke-width", "2");
      o.setAttribute("pointer-events", "none");
      o.setAttribute("aria-hidden", "true");
      svg.append(o);
      ring = o;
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

  for (const g of groups) {
    const s = byAbbr.get(g.getAttribute("data-state") ?? "");
    if (!s) continue;
    // The ring marks focus; the browser's own outline would draw around the group's bounding box.
    g.style.outline = "none";
    unlisteners.push(listen(g, {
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
        const next = statemapNeighbour(opts.states, s, evt.key);
        if (!ARROWS[evt.key]) return;
        // An arrow never scrolls the page from a state, even at the grid's edge.
        evt.preventDefault();
        if (next) groupOf.get(next.abbr)?.focus();
      }) as EventListener,
    }));
  }
  return () => {
    detached = true;
    for (const off of unlisteners) off();
    hide();
  };
}
