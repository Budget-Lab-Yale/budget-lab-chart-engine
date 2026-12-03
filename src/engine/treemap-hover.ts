// Treemap hover (spec §6), live only: the hovered tile gets a 2px navy outline drawn above its
// neighbours, every other tile dims to 0.85, and the shared tooltip card names the tile with the
// built-in rows `treemap.tooltip_values` selects, the `treemap.tooltip` rows and the
// `treemap.tooltip_note` cell. Leaving the tile restores the static render exactly,
// so a later redraw (or the PNG export, which re-renders from the spec) never sees hover state. The
// card lives outside the svg, so the caller hides it through the returned function on every redraw
// and on unmount (the old tile's pointerleave never fires once its svg is gone).
import { tokens } from "../theme/tokens";
import { escapeHtml } from "./util";
import { getSharedTooltip, tooltipOwnership, listen, LABEL_VALUE_GAP, type HoverDetach } from "./crosshair";
import { formatTreemapShare, formatTreemapValue, resolveTreemapConfig } from "../spec/treemap";
import type { TreemapTileInfo } from "./marks/treemap";
import type { ChartSpec } from "../spec/types";
import type { TreemapHoverCtx } from "../spec/hooks";
import type { CardHooks } from "./crosshair/card";

/** The screen-only card hooks (spec/hooks.ts); a treemap has no panes, so no `facet`. */
type TreemapCardHooks = Pick<CardHooks, "tooltipHook" | "tooltipHeader">;

const SVG_NS = "http://www.w3.org/2000/svg";
const DIM_OPACITY = "0.85";
const r2 = (v: number): number => Math.round(v * 100) / 100;

function rowHtml(label: string, value: string): string {
  return `<div class="tbl-tooltip-row"><span><span class="tbl-tooltip-label">${escapeHtml(label)}:</span>${LABEL_VALUE_GAP}<span class="tbl-tooltip-value">${escapeHtml(value)}</span></span></div>`;
}

/** The card's HTML for one tile, in order:
 *  - the header `Name · Group`, or `Name` alone on flat data or with `tooltip_group: false`
 *    (`hooks.tooltipHeader`'s text, escaped, in its place where it returns one);
 *  - the built-in Value and Share rows `treemap.tooltip_values` selects, labelled by `value_label`
 *    and `share_label`;
 *  - each configured `treemap.tooltip` row whose cell is not blank (a row with a `format` formats a
 *    numeric cell with it; every other cell, e.g. a Year, prints verbatim);
 *  - the `treemap.tooltip_note` cell below a divider, unless blank. */
function cardHtml(t: TreemapTileInfo, spec: ChartSpec, hooks: TreemapCardHooks = {}): string {
  const cfg = resolveTreemapConfig(spec);
  const valueFmt = spec.tooltip_decimals != null ? { ...spec.value_format, decimals: spec.tooltip_decimals } : spec.value_format;
  // Tile name first, then its group (Ruling 48); `tooltip_group: false` drops the group. The tile's
  // aria-label keeps its own group-first order.
  const head = t.groupLabel !== null && cfg.tooltipGroup ? `${t.name} · ${t.groupLabel}` : t.name;
  const hooked = hooks.tooltipHeader?.({
    kind: "treemap", rendered: head, category: t.name, ...(t.group !== null ? { series: t.group } : {}),
  });
  let html = `<div class="tbl-tooltip-head">${escapeHtml(hooked ?? head)}</div>`;
  const values = cfg.tooltipValues;
  if (values === "both" || values === "value") html += rowHtml(cfg.valueLabel, formatTreemapValue(t.value, valueFmt));
  if (values === "both" || values === "share") html += rowHtml(cfg.shareLabel, formatTreemapShare(t.share, cfg.shareDecimals));
  for (const row of cfg.tooltip) {
    const cell = t.row[row.column];
    const text = cell == null ? "" : String(cell);
    if (text.trim() === "") continue;
    const n = Number(text);
    html += rowHtml(row.label ?? row.column, row.format && Number.isFinite(n) ? formatTreemapValue(n, row.format) : text);
  }
  // treemap.tooltip_note: the cell closes the card, below a divider (.tbl-tooltip-note, styles.ts);
  // a blank cell adds nothing, divider included.
  if (cfg.tooltipNote !== null) {
    const cell = t.row[cfg.tooltipNote];
    const note = cell == null ? "" : String(cell);
    if (note.trim() !== "") html += `<div class="tbl-tooltip-note">${escapeHtml(note)}</div>`;
  }
  if (!hooks.tooltipHook) return html;
  // The tile's group stands where a series would (`columns.series` is the group column); flat data
  // has one implicit group, "", as a single-series chart has one implicit series.
  const group = t.group ?? "";
  const byGroup: Record<string, number> = {};
  Object.defineProperty(byGroup, group, { value: t.value, enumerable: true, writable: true, configurable: true });
  return hooks.tooltipHook({ kind: "treemap", category: t.name, series: [group], values: byGroup, rendered: html }) ?? html;
}

/** Wire hover on every `rect.tbl-treemap-tile`, paired by index with `tiles` (renderTreemap's
 *  `treemapTiles`, same DOM order). Listeners sit on the tile's `<g>`, so moving onto its label
 *  does not count as leaving the tile. Returns its HoverDetach (crosshair.ts): removes the tile
 *  listeners, clears this chart's hover state and hides the card if this chart is the one showing it
 *  (the card is shared, so another chart's is left alone). */
export function attachTreemapHover(
  svg: SVGSVGElement,
  opts: {
    tiles: TreemapTileInfo[];
    spec: ChartSpec;
    showTooltip: boolean;
    tooltipContainer?: HTMLElement;
    /** Fires with the tile's path and value when the pointer enters it (once per entry), and with
     *  `null` when it leaves or the detach ends the hover. Ahead of the `showTooltip` gate. */
    onHover?: (ctx: TreemapHoverCtx | null) => void;
  } & TreemapCardHooks,
): HoverDetach {
  const doc = svg.ownerDocument;
  const rects = Array.from(svg.querySelectorAll<SVGRectElement>("rect.tbl-treemap-tile"));
  if (!rects.length) return () => {};
  const tip = opts.showTooltip ? getSharedTooltip(doc, opts.tooltipContainer) : null;
  const card = tooltipOwnership(tip);
  const unlisteners: Array<() => void> = [];
  const targets = rects.map((r) => (r.parentElement ?? r) as unknown as SVGElement);
  const baseOpacity = targets.map((g) => g.getAttribute("opacity"));
  let outline: SVGRectElement | null = null;
  let active = false;
  let detached = false; // set by the detach; a host callback mid-show may run it

  const clear = (): void => {
    outline?.remove();
    outline = null;
    targets.forEach((g, j) => {
      const o = baseOpacity[j];
      if (o == null) g.removeAttribute("opacity");
      else g.setAttribute("opacity", o);
    });
  };

  const hide = (): void => {
    clear();
    card.release();
    if (active) {
      active = false;
      opts.onHover?.(null);
    }
  };

  const place = (evt: PointerEvent): void => {
    if (!tip) return;
    const offset = 14;
    const win = doc.defaultView!;
    let left = evt.clientX + offset;
    let top = evt.clientY + offset;
    if (left + tip.offsetWidth + 4 > win.innerWidth) left = evt.clientX - tip.offsetWidth - offset;
    if (top + tip.offsetHeight + 4 > win.innerHeight) top = evt.clientY - tip.offsetHeight - offset;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${Math.max(4, top)}px`;
  };

  rects.forEach((rect, i) => {
    const t = opts.tiles[i];
    if (!t) return;
    const target = targets[i]!;
    const show = (evt: PointerEvent): void => {
      clear();
      targets.forEach((g, j) => { if (j !== i) g.setAttribute("opacity", DIM_OPACITY); });
      // A separate element appended last, so the stroke is not covered by later tiles;
      // inset 1px so the whole 2px stroke shows on a tile at the svg edge too.
      const o = doc.createElementNS(SVG_NS, "rect");
      const at = (a: string): number => Number(rect.getAttribute(a) ?? 0);
      o.setAttribute("x", String(r2(at("x") + 1)));
      o.setAttribute("y", String(r2(at("y") + 1)));
      o.setAttribute("width", String(r2(Math.max(0, at("width") - 2))));
      o.setAttribute("height", String(r2(Math.max(0, at("height") - 2))));
      o.setAttribute("class", "tbl-treemap-hover-outline");
      o.setAttribute("fill", "none");
      o.setAttribute("stroke", tokens.structural.text_heading);
      o.setAttribute("stroke-width", "2");
      o.setAttribute("pointer-events", "none");
      o.setAttribute("aria-hidden", "true");
      svg.append(o);
      outline = o;
      active = true;
      if (opts.onHover) {
        opts.onHover({ kind: "treemap", path: t.group !== null ? [t.group, t.name] : [t.name], value: t.value });
        if (detached) return; // the host tore the chart down from inside onHover
      }
      if (!tip) return;
      const html = cardHtml(t, opts.spec, opts);
      if (detached) return; // a card hook tore the chart down
      tip.innerHTML = html;
      card.show();
      place(evt);
    };
    unlisteners.push(listen(target, {
      pointerenter: show as EventListener,
      pointermove: place as EventListener,
      pointerleave: hide,
    }));
  });
  return () => {
    detached = true;
    for (const off of unlisteners) off();
    hide();
  };
}
