// The live mount of horizontal panes (spec/facet-groups.ts horizontalPanes): one card whose body is the
// pane grid while the card is wide enough for the panes (horizontal-panes.ts panesRequiredWidth), and
// the narrow fallback's single chart below that (fallbackSpec). The shell (header and title selectors,
// legend slot, footer, lifecycle) is built once and outlives every swap, so a selector keeps its node
// and state, the legend's pins carry from one body's legend to the other's (LiveLifecycle), and the
// handle drives whichever body is on screen. The PNG export always draws the panes: the footer's Image
// button exports the host's spec.
import { filterRowsBySelections } from "../../spec/title.js";
import {
  blockHoverTarget,
  fallbackSpec,
  resolveHorizontalPaneLayout,
  type FallbackChart,
} from "../horizontal-panes.js";
import { changesRows, createCardShell } from "./card-shell.js";
import { createChartBody, type ChartBody } from "./chart-body.js";
import { createGridBody, type LiveBody } from "./grid-body.js";
import type { ChartHandle, MountOptions, SetHoverOptions } from "../render-live.js";

/** What the card draws: the panes, or below the width they need the fallback, `"grouped"` when
 *  `columns.series` is the facet column and `"blocks"` otherwise (horizontal-panes.ts fallbackSpec). */
type HpaneLayout = "panes" | "grouped" | "blocks";

/** Mount horizontal panes into `container` (mountChart routes them here). `cardHeight` is the
 *  resolved MountOptions.cardHeight. */
export function mountHorizontalPanes(
  container: HTMLElement,
  opts: MountOptions,
  cardHeight: number | undefined,
): ChartHandle {
  // x-<xAxisType>: as every figure card's (render-live.ts mountFigure).
  const shell = createCardShell(container, opts, `figure-card x-${opts.spec.xAxisType}`);
  const { card, life, selections } = shell;
  // What the card draws: the spec and rows applyViewState makes of the host's under the mount's view
  // state (shell.viewOpts). When that pair moves, the grid is rebuilt and the fallback dropped
  // (rebuildForView).
  let drawnOpts = shell.viewOpts();
  let { spec, rows } = drawnOpts;

  let grid = createGridBody(shell, drawnOpts, cardHeight);
  // Built on the first narrow draw, over the panes' rows: a card that is never narrow never renders
  // the fallback. `height` is left to the body, as the grid leaves it to renderFigure. The fallback
  // depends on the selections (the panes they draw scope its lines; a lone pane takes the accent), so
  // a selector change marks it stale and the next narrow draw rebuilds the body if its spec moved.
  // A spec's fallback is always the same kind (its columns decide it), so one body serves.
  let chart: ChartBody | null = null;
  let drawnFb: FallbackChart | null = null;
  let chartKey = "";
  let stale = true;
  const fallbackBody = (kind: "grouped" | "blocks"): ChartBody => {
    if (chart && !stale) return chart;
    stale = false;
    const fb = fallbackSpec(spec, rows, kind, selections);
    const key = JSON.stringify([
      fb.spec.series_order,
      fb.spec.section_order ?? null,
      fb.rowOrder ?? null,
      fb.spec.annotations ?? null,
      fb.spec.xAxisPolicy?.markers ?? null,
    ]);
    if (chart && key === chartKey) return chart;
    // The old body, on screen or not, is replaced: show() detaches it, and its listeners go here.
    chart?.teardown();
    chartKey = key;
    drawnFb = fb;
    // Blocks report a hover as the panes do: each block read back (by lookup) as the pane's facet
    // and section, in onHover and in the tooltip and tooltipHeader hooks alike.
    const blocks = fb.blocks;
    chart = createChartBody(
      shell,
      { ...opts, spec: fb.spec, rows: fb.rows, height: undefined },
      cardHeight,
      {
        paletteSeries: fb.paletteSeries,
        ...(blocks ? { blockOf: (s: string) => blocks.get(s) } : {}),
        ...(fb.paneOf ? { stackPaneOf: fb.paneOf } : {}),
        ...(fb.monoBasisSeries ? { monoBasisSeries: fb.monoBasisSeries } : {}),
      },
    );
    return chart;
  };

  let layout: HpaneLayout | null = null;
  let body: LiveBody | null = null;
  // The width of the last draw: where a reselect draws when the card reports none.
  let lastWidth = card.clientWidth || opts.width || 720;

  /** What a card `width` px wide draws, from what it draws now (the hysteresis). The panes the
   *  threshold counts, and their label column, are those of the rows the selections keep. */
  const layoutAt = (width: number): HpaneLayout =>
    resolveHorizontalPaneLayout(spec, filterRowsBySelections(spec, rows, selections), width, layout ?? undefined);

  /** Swap the body for `next`'s, unless it is on screen. The old body takes its hover and chrome
   *  with it; the next draw runs its detach handles. The commit is invalidated, so the new body draws
   *  even at a width the old one was drawn at. */
  const show = (next: HpaneLayout): LiveBody => {
    const target = next === "panes" ? grid : fallbackBody(next);
    if (target === body) return body;
    body?.detach();
    body = target;
    layout = next;
    life.invalidate();
    body.attach();
    return body;
  };

  const draw = (width: number, phase: "mount" | "resize"): void => {
    lastWidth = width;
    show(layoutAt(width)).draw(width, phase);
  };

  /** When applyViewState no longer returns the pair drawn: the body on screen is taken out, both
   *  bodies are torn down, and a new grid is built (the fallback is built again on its next narrow
   *  draw). The caller draws next, through show(). */
  const rebuildForView = (): void => {
    const next = shell.viewOpts();
    if (next.spec === spec && next.rows === rows) return;
    drawnOpts = next;
    ({ spec, rows } = next);
    body?.detach();
    body = null;
    grid.teardown();
    chart?.teardown();
    chart = null;
    drawnFb = null;
    chartKey = "";
    grid = createGridBody(shell, drawnOpts, cardHeight);
  };

  // A title-selector change, as mountChart's and mountFigure's: forced past the commit, and a change
  // that moves the rows drawn clears the pins (and re-measures the fallback, on screen or not). The
  // rows kept can move the threshold, so the layout is resolved again.
  shell.onSelectorChange = (change) => {
    if (life.disposed) return;
    life.invalidate();
    const refiltered = changesRows(spec, change);
    if (refiltered) {
      chart?.rowsChanged();
      life.clearPins();
    }
    stale = true;
    rebuildForView();
    const width = card.clientWidth || lastWidth;
    lastWidth = width;
    const shown = show(layoutAt(width));
    if (shown === chart) chart.reselect(refiltered, width);
    else shown.draw(width, "reselect");
  };

  // A control row change: a redraw under the new state, reported as a "reselect".
  shell.onViewChange = () => {
    if (life.disposed) return;
    life.invalidate();
    stale = true;
    rebuildForView();
    const width = card.clientWidth || lastWidth;
    lastWidth = width;
    const shown = show(layoutAt(width));
    if (shown === chart) chart.reselect(false, width);
    else shown.draw(width, "reselect");
  };

  draw(lastWidth, "mount");
  shell.observeWidth((w) => { draw(w, "resize"); });

  const clearHover = (): void => { body?.clearHover(); };
  // On the blocks fallback `opts.facet` picks the block: the row in that pane's first block that draws
  // it (none: nothing is drawn). Without it the row is the first block's that has it.
  const setHover = (target: number | string | null, o?: SetHoverOptions): void => {
    if (body && body === chart && drawnFb?.blocks && o?.facet != null && typeof target === "string") {
      const key = blockHoverTarget(drawnFb, selections, target, o.facet);
      if (key == null) {
        body.clearHover();
        return;
      }
      target = key;
    }
    body?.setHover(target, o);
  };
  const teardown = (): void => {
    // As mountChart's: the card stays on the page, so a programmatic hover is taken down first.
    clearHover();
    life.dispose();
    shell.stopObserving();
    grid.teardown();
    chart?.teardown();
    shell.closeTitleSelectors();
  };
  return Object.assign(teardown, { setHover, clearHover });
}
