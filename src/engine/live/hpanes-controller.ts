// The live mount of horizontal panes (spec/facet-groups.ts horizontalPanes): one card whose body is the
// pane grid while the card is wide enough for the panes (horizontal-panes.ts panesRequiredWidth), and
// the narrow fallback's single chart below that (fallbackSpec). The shell (header and title selectors,
// legend slot, footer, lifecycle) is built once and outlives every swap, so a selector keeps its node
// and state, the legend's pins carry from one body's legend to the other's (LiveLifecycle), and the
// handle drives whichever body is on screen. The PNG export always draws the panes: the footer's Image
// button exports the host's spec.
import { filterRowsBySelections } from "../../spec/title.js";
import { fallbackSpec, resolveHorizontalPaneLayout } from "../horizontal-panes.js";
import { changesRows, createCardShell } from "./card-shell.js";
import { createChartBody, type ChartBody } from "./chart-body.js";
import { createGridBody, type LiveBody } from "./grid-body.js";
import type { ChartHandle, MountOptions, SetHoverOptions } from "../render-live.js";

/** What the card draws. A `"blocks"` layout (`columns.series` is not the facet column) draws the
 *  panes: its fallback is not drawn yet. */
type HpaneLayout = "panes" | "grouped";

/** Mount horizontal panes into `container` (mountChart routes them here). `cardHeight` is the
 *  resolved MountOptions.cardHeight. */
export function mountHorizontalPanes(
  container: HTMLElement,
  opts: MountOptions,
  cardHeight: number | undefined,
): ChartHandle {
  const { spec, rows } = opts;
  // x-<xAxisType>: as every figure card's (render-live.ts mountFigure).
  const shell = createCardShell(container, opts, `figure-card x-${spec.xAxisType}`);
  const { card, life, selections } = shell;

  const grid = createGridBody(shell, opts, cardHeight);
  // Built on the first narrow draw, over the panes' rows: a card that is never narrow never renders
  // the fallback. `height` is left to the body, as the grid leaves it to renderFigure.
  let chart: ChartBody | null = null;
  const fallbackBody = (): ChartBody => {
    if (!chart) {
      const fb = fallbackSpec(spec, rows, "grouped");
      chart = createChartBody(
        shell,
        { ...opts, spec: fb.spec, rows: fb.rows, height: undefined },
        cardHeight,
        { paletteSeries: fb.paletteSeries },
      );
    }
    return chart;
  };

  let layout: HpaneLayout | null = null;
  let body: LiveBody | null = null;
  // The width of the last draw: where a reselect draws when the card reports none.
  let lastWidth = card.clientWidth || opts.width || 720;

  /** What a card `width` px wide draws, from what it draws now (the hysteresis). The panes the
   *  threshold counts, and their label column, are those of the rows the selections keep. */
  const layoutAt = (width: number): HpaneLayout =>
    resolveHorizontalPaneLayout(spec, filterRowsBySelections(spec, rows, selections), width, layout ?? undefined) === "grouped"
      ? "grouped"
      : "panes";

  /** Swap the body for `next`'s, unless it is on screen. The old body takes its hover and chrome
   *  with it; the next draw runs its detach handles. The commit is invalidated, so the new body draws
   *  even at a width the old one was drawn at. */
  const show = (next: HpaneLayout): LiveBody => {
    if (body && next === layout) return body;
    body?.detach();
    body = next === "grouped" ? fallbackBody() : grid;
    layout = next;
    life.invalidate();
    body.attach();
    return body;
  };

  const draw = (width: number, phase: "mount" | "resize"): void => {
    lastWidth = width;
    show(layoutAt(width)).draw(width, phase);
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
    const width = card.clientWidth || lastWidth;
    lastWidth = width;
    const shown = show(layoutAt(width));
    if (shown === chart) chart.reselect(refiltered, width);
    else shown.draw(width, "reselect");
  };

  draw(lastWidth, "mount");
  shell.observeWidth((w) => { draw(w, "resize"); });

  const clearHover = (): void => { body?.clearHover(); };
  const setHover = (target: number | string | null, o?: SetHoverOptions): void => { body?.setHover(target, o); };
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
