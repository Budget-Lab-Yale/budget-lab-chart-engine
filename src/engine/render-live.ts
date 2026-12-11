// Live-render layer: mounts a fully interactive chart card into a container element and
// wires the pure engine (renderChart) to the DOM-only live primitives (legend, crosshair,
// source line). A mount is a card shell (live/card-shell.ts: header, title selectors, legend slot,
// footer, lifecycle) around one body: a single chart re-rendered at the card's width
// (live/chart-body.ts) or a small-multiples pane grid (live/grid-body.ts).
import type { ChartSpec } from "../spec/types.js";
import type { HoverCtx, RenderHooks } from "../spec/hooks.js";
import type { TidyRow } from "../data/index.js";
import { normalizeSpec } from "./util.js";
import type { ScreenChrome } from "./source-line.js";
import type { DownloadRows } from "./live/downloads.js";
import type { PlotRect, ToPx } from "./live/plot-geometry.js";
import { resolveCardHeight } from "./live/card-height.js";
import { changesRows, createCardShell } from "./live/card-shell.js";
import { createChartBody } from "./live/chart-body.js";
import { createGridBody } from "./live/grid-body.js";
import { mountHorizontalPanes } from "./live/hpanes-controller.js";
import { createStatemapBody } from "./live/statemap-body.js";
import { horizontalPanes } from "../spec/facet-groups.js";

// Moved to live/hover-options.ts with the rest of the hover option building; re-exported so
// existing importers keep working.
export { formatValue } from "./live/hover-options.js";
// Moved to live/title-select.ts; re-exported so existing importers keep working.
export { buildFigureHeader, type TitleSelectorWiring } from "./live/title-select.js";
export type { PlotRect, ToPx } from "./live/plot-geometry.js";
// Moved to live/card-height.ts and live/chart-body.ts; re-exported so existing importers keep working.
export { CARD_HEIGHT_MIN_PLOT } from "./live/card-height.js";
export { computeChartHeight } from "./live/chart-body.js";

/** `MountOptions.onRender`'s context (and the `tbl-render` event's detail). Live only: the PNG
 *  export re-renders and has `hooks.afterRender` instead.
 *
 *  `plot` is the plot area in the svg's own coordinates, and `xToPx` / `yToPx` map a data value to
 *  an svg coordinate on the drawn scales, for a host placing its own overlay on the chart. A
 *  continuous axis takes a number (epoch ms on a date axis) or, on the x-axis, a string in the
 *  axis' own format; a category axis takes the category (the raw value `onHover` reports) and
 *  returns the centre of its band, the first section's row where a category repeats across
 *  sections. Coordinates are those of the finished svg, section gaps included. A value outside the
 *  axis domain (past a pinned `xAxisPolicy` bound included), a category not drawn or a string that
 *  does not parse returns null. A timeline, treemap or state map has no plot scales: all three are null.
 *  Read once, from the svg this context reports: the converters keep returning that svg's
 *  coordinates after a redraw replaces it or the teardown runs.
 *
 *  `facet` is the pane's facet value on a small-multiples figure, which reports once per pane; a
 *  single chart's context has no `facet` key. */
export interface RenderCtx {
  svg: SVGSVGElement;
  phase: "mount" | "resize" | "reselect" | "restack";
  facet?: string;
  plot: PlotRect | null;
  xToPx: ToPx | null;
  yToPx: ToPx | null;
}

export interface MountOptions {
  spec: ChartSpec;
  rows: TidyRow[];
  /** Initial render width (used before the container is measured). */
  width?: number;
  height?: number;
  /** Eyebrow line above the title (e.g. "Figure 1"). A property of the article/embed context,
   *  not the chart itself — supplied at mount time. Passing a value shows it; omitting hides it. */
  eyebrow?: string;
  /** Override the Data/Image download filename slug. Normally derived from the URL (the chart's
   *  folder); pass this when several charts share one page (e.g. a gallery) so each still gets its
   *  own name instead of all resolving to the shared page's slug. */
  downloadName?: string;
  /** Fires when the user changes an inline title selector (see spec.title_selectors), with the
   *  selector key and the newly-active option id. A bubbling `tbl-title-select` CustomEvent
   *  (same detail shape) also dispatches from the card root, for standalone bundles with no
   *  host callback wired up. No-op when the spec has no title_selectors. */
  onSelect?: (change: { id: string; value: string }) => void;
  /** Initial active option id per title-selector key (host re-mount state restore). Precedence:
   *  `selections[key]` > `title_selectors[key].default` > that selector's first option. */
  selections?: Record<string, string>;
  /** Programmatic render hooks (see spec/hooks.ts). Passed to every renderChart/renderFigure call
   *  in the mount + resize paths, and to the Image download's export — so a static hook's output
   *  cannot diverge between the screen and the downloaded PNG. */
  hooks?: RenderHooks;
  /** Fires with what the hover resolved — a `HoverCtx` (spec/hooks.ts) whose `kind` names the hover
   *  that produced it — on every chart type that hovers (every one but a timeline), standalone or a
   *  small-multiples pane, and with `null` when the hover ends — on pointer-leave, and when a redraw
   *  or teardown ends the hovered chart's wiring under a still pointer — so a consumer drawing its
   *  own hover card knows when to clear it. Values come straight from each card's own resolver
   *  (crosshair/card.ts) — never re-derived here — and fire even when `chrome.tooltip: false`
   *  suppresses the engine's own card, or the pane is a coordinated small-multiples pane with no
   *  card of its own: the engine still hit-tests and this reports what it resolved either way. A
   *  bubbling `tbl-hover` CustomEvent (same detail) also dispatches from the card root. */
  onHover?: (ctx: HoverCtx | null) => void;
  /** Fires after every (re-)render of the chart body: once at mount, once after each width-driven
   *  resize redraw, once after a title-selector change forces a redraw (for its color accent, and
   *  for a selector with `column` the rows it keeps), once after a change in the control row
   *  (`controls`, `annotation_toggles`) redraws under the new view state (also `phase: "reselect"`),
   *  and once after an area chart's legend-driven click-to-restack forces its own redraw
   *  (`phase: "restack"` — pinning/unpinning a series moves it to the bottom of the stack and
   *  re-renders; guarded by `suppressRestack` so the focus hand-back inside that redraw does not
   *  re-enter this branch and double-fire; a reselect that drops a pinned series restacks too, so
   *  it fires "reselect" then "restack"; a selector with `column` moving to another option clears
   *  the pins and the restack order before its one "reselect" draw). A small-multiples figure
   *  fires once PER PANE (each call's `svg` is that pane's own), rather than once for the figure —
   *  there is no single wrapping SVG to report (horizontal panes a narrow card draws as one chart
   *  fire once, for it, with no `facet`: live/hpanes-controller.ts); small multiples has no restack feature, so
   *  `"restack"` never reaches that path. A bubbling `tbl-render` CustomEvent (same detail) also dispatches from the card
   *  root. The context carries the reported svg's plot geometry too: see `RenderCtx`. */
  onRender?: (ctx: RenderCtx) => void;
  /** Fires whenever the legend's active highlight set changes — a pin (click), a hover, focus/
   *  blur, or the reset button — with the full active series set. A bubbling `tbl-legend-select`
   *  CustomEvent (same detail) also dispatches from the card root. Distinct from `onSelect`,
   *  which is the title-selector callback — this is the legend's own pin/dim gesture. No-op on a
   *  chart with no legend. Pins are carried across the mount's own redraws, except when a selector
   *  with `column` moves to another option, which clears them; a redraw whose legend no longer has
   *  a pinned row drops it and fires this once with what remains. */
  onLegendSelect?: (ctx: { active: string[] }) => void;
  /** Reparent the floating hover-tooltip card into this element instead of the default
   *  `container.ownerDocument.body`. Opt-in, not the default: the card is positioned
   *  `position: fixed` at the cursor's viewport coordinates, and a container with
   *  `overflow: hidden` or a CSS `transform` on it (or an ancestor) would clip it or throw off
   *  that positioning — `document.body` is the one place that never does either. Pass this only
   *  when the target element is known to have neither. Threaded down to every crosshair/hover
   *  attach call (see crosshair.ts's `getSharedTooltip`, keyed per-parent so two mounts with
   *  different containers never share one tooltip element). Must be a STABLE element across the
   *  mount's lifetime — a fresh element passed in on every re-render leaves the previous one's
   *  empty `.tbl-tooltip` div behind, since `getSharedTooltip` keys its cache by this reference. */
  tooltipContainer?: HTMLElement;
  /** Leave parts of the live card out: `{ logo, source, note, downloads, data, image }`, each shown
   *  unless set to `false` (`data` / `image`: one download button each). The spec's `chrome.logo:
   *  false` also hides the logo. For a host page that draws its own chrome around the card.
   *  Live-only — the PNG export re-renders from the spec and still draws the logo, note and source. */
  screenChrome?: ScreenChrome;
  /** What the Data button serves in place of the rows drawn (the mounted rows under the view state,
   *  spec/view-state.ts applyViewState): rows, or a function called on each click that returns rows
   *  or a CSV string (served verbatim). The Image button is unaffected. */
  downloadRows?: DownloadRows;
  /** Live only: the height in px the whole card (header, legend, chart, footer) should come to.
   *  After each draw, and whenever the card's size changes at the width drawn, the card's content
   *  is measured and, if it is more than 1px off, the chart is redrawn once taller or shorter (a
   *  figure: every pane alike), so a title that wraps takes its space from the plot. The plot area
   *  is never drawn shorter than CARD_HEIGHT_MIN_PLOT: past that the card exceeds the target.
   *  Beside a right legend taller than the chart, the chart is drawn no shorter than the legend.
   *  Wins over the spec's `min_plot_height`. Ignored by `timeline`, `treemap` and `statemap`, which size
   *  to their content. Must be a finite number above 0, and throws at mount alongside `height`. The PNG export
   *  keeps its own frame. */
  cardHeight?: number;
}

/** `ChartHandle.setHover`'s options. */
export interface SetHoverOptions {
  /** Show the floating card too, where a pointer hover there would show one (not under
   *  `chrome.tooltip: false`, nor on a hover that draws pills instead). Default false. */
  card?: boolean;
  /** Small multiples: drive only the pane with this facet value. A value no pane has draws nothing.
   *  Horizontal panes a narrow card draws as grouped bars ignore it; drawn as blocks, it picks the
   *  first block of that pane that has the row (live/hpanes-controller.ts).
   *  A chart without panes ignores it. */
  facet?: string;
}

/** What `mountChart` returns: the teardown, called as before, carrying two methods that draw the
 *  chart's hover from outside, for a cursor kept in step across separate charts.
 *
 *  `setHover(target)` draws the crosshair, guide or band highlight where the pointer at `target`
 *  would: a number or an x string on a continuous axis (snapped to the nearest data x, as the pointer
 *  snaps), a category on a categorical one (the raw value, or the text `onHover` reports for it). It
 *  never fires `onHover` or `tbl-hover`, so `onHover` → `setHover` between two charts cannot loop,
 *  and shows no card unless `opts.card`. A target that resolves nothing (outside the axis domain,
 *  past a pinned x bound, a category not drawn, a value that does not parse) clears any earlier one
 *  and draws nothing. `null` is `clearHover()`. On a chart with no crosshair or band hover (timeline,
 *  scatter, treemap, statemap) both are no-ops, as they are once the teardown has run. A redraw (a resize, a
 *  reselect, a restack) clears it without `onHover`, as it ends a pointer hover; the next `setHover`
 *  drives the new svg. The pointer still hovers as before, and takes over from it.
 *
 *  A small-multiples figure: every pane is driven, each as its coordinated cursor draws it for a
 *  pointer on a sibling pane, or with its own crosshair when the figure does not coordinate.
 *  `opts.facet` drives one pane only, as the pointer on that pane would draw it there. The card
 *  shows only with `opts.facet`: one card cannot sit on every pane. */
export type ChartHandle = (() => void) & {
  setHover(target: number | string | null, opts?: SetHoverOptions): void;
  clearHover(): void;
};

/**
 * Mount a fully interactive chart card into `container`. Returns a teardown() that
 * disconnects the resize/scroll observers, carrying `setHover` / `clearHover` (see ChartHandle).
 *
 * Card structure (see live/chart-body.ts for the body's two legend variants):
 *   div.figure-card
 *     div.figure-header            eyebrow + (title | logo) + subtitle
 *     div.figure-controls          controls + annotation toggles (live/control-row.ts), when the spec has any
 *     div.figure-legend-slot       (top-legend lives here)
 *     <body>                       live/chart-body.ts, or a figure's live/grid-body.ts
 *     div.figure-meta              note + source + Data/Image download buttons
 */
export function mountChart(container: HTMLElement, opts: MountOptions): ChartHandle {
  const unique = normalizeSpec(opts.spec);
  if (unique !== opts.spec) opts = { ...opts, spec: unique };
  const cardHeight = resolveCardHeight(opts);
  // A state map has no x axis (no `xAxisType`) and draws its own body (live/statemap-body.ts).
  if (opts.spec.chartType === "statemap") return mountStatemap(container, opts);
  // Horizontal panes draw their pane grid while the card is wide enough for it, and one chart in its
  // place below that (live/hpanes-controller.ts).
  if (horizontalPanes(opts.spec)) return mountHorizontalPanes(container, opts, cardHeight);
  // Small-multiples figures take a separate mount path (a responsive per-pane grid) so the
  // heavily-tuned single-chart body stays untouched.
  if (opts.spec.small_multiples) return mountFigure(container, opts, cardHeight);

  const { spec } = opts;
  // x-<xAxisType>: keys axis-shape-dependent CSS (e.g. the x-axis-title breathing-room fix,
  // styles.ts) to the axis type rather than the chart type — see .x-numeric there for why.
  const shell = createCardShell(container, opts, `figure-card chart-${spec.chartType} x-${spec.xAxisType}`);
  const { card, life } = shell;
  // The body draws the spec and rows applyViewState makes of the host's under the mount's view
  // state (shell.viewOpts). A resize or a restack draws under the state it was built for; a change of
  // the state, or a title-selector change after which applyViewState returns another pair, builds a
  // new body in its place (as the horizontal-panes controller swaps its bodies).
  let drawnOpts = shell.viewOpts();
  let body = createChartBody(shell, drawnOpts, cardHeight);
  body.attach();

  const initialCardWidth = card.clientWidth || opts.width || 720;
  let lastWidth = initialCardWidth;
  body.draw(initialCardWidth, "mount");

  /** Replace the body when applyViewState no longer returns the pair it draws; true when it did. The
   *  new body is attached, not drawn, and the commit invalidated so it draws at the same width. */
  const swapForView = (): boolean => {
    const next = shell.viewOpts();
    if (next.spec === drawnOpts.spec && next.rows === drawnOpts.rows) return false;
    body.detach();
    body.teardown();
    drawnOpts = next;
    body = createChartBody(shell, next, cardHeight);
    life.invalidate();
    body.attach();
    return true;
  };

  // A title-selector change forces draw() past its same-width/same-legendPos early return,
  // mirroring the area click-to-restack pattern (`life.invalidate()` then a fresh draw at the
  // current width/legendPos). A change that moves the rows drawn (changesRows) measures the height
  // and legend position again, and clears the pins (with an area chart's restack order), since a
  // pinned series may be gone.
  shell.onSelectorChange = (change) => {
    if (life.disposed) return;
    life.invalidate();
    const refiltered = changesRows(spec, change);
    if (swapForView()) {
      if (refiltered) life.clearPins();
      body.draw(card.clientWidth || lastWidth, "reselect");
      return;
    }
    if (refiltered) {
      body.rowsChanged();
      life.clearPins();
    }
    body.reselect(refiltered);
  };

  // A control row change: a redraw under the new state, reported as a "reselect". On an area chart
  // it is treated as a selector with `column` moving to another option: the pins and the restack
  // order are cleared before the one draw (a pinned series may be gone, and the stack with it).
  shell.onViewChange = () => {
    if (life.disposed) return;
    life.invalidate();
    const area = spec.chartType === "area";
    if (swapForView()) {
      if (area) life.clearPins();
      body.draw(card.clientWidth || lastWidth, "reselect");
      return;
    }
    if (area) {
      body.rowsChanged();
      life.clearPins();
    }
    body.reselect(area);
  };

  // Re-render on width change. For right-legend, observe the OUTER card (stable width set by
  // layout column, unaffected by inner SVG widening → no feedback loop). For top-legend,
  // canvasScroll is equivalent, but we observe card uniformly so the legendPos computation
  // always has access to the full outer width.
  shell.observeWidth((w) => {
    lastWidth = w;
    body.draw(w, "resize");
  });

  const teardown = (): void => {
    // Teardown leaves the card on the page: take a programmatic hover down first, as the detach
    // takes the pointer's.
    body.clearHover();
    life.dispose();
    shell.stopObserving();
    body.teardown();
    shell.closeTitleSelectors();
  };
  return Object.assign(teardown, {
    setHover: (target: number | string | null, o?: SetHoverOptions) => { body.setHover(target, o); },
    clearHover: () => { body.clearHover(); },
  });
}

/** Mount a state map: the card shell around the map's body (live/statemap-body.ts). A selector or
 *  control change redraws it at the same width (phase "reselect"), with a new body when the view
 *  state moves the spec or rows drawn. `cardHeight` does not apply: the map's height follows its
 *  width. */
function mountStatemap(container: HTMLElement, opts: MountOptions): ChartHandle {
  const shell = createCardShell(container, opts, "figure-card chart-statemap");
  const { card, life } = shell;
  let drawnOpts = shell.viewOpts();
  let body = createStatemapBody(shell, drawnOpts);
  body.attach();
  let lastWidth = card.clientWidth || opts.width || 720;
  body.draw(lastWidth, "mount");

  const redraw = (): void => {
    if (life.disposed) return;
    life.invalidate();
    const next = shell.viewOpts();
    if (next.spec !== drawnOpts.spec || next.rows !== drawnOpts.rows) {
      body.detach();
      body.teardown();
      drawnOpts = next;
      body = createStatemapBody(shell, next);
      body.attach();
    }
    body.draw(card.clientWidth || lastWidth, "reselect");
  };
  shell.onSelectorChange = redraw;
  shell.onViewChange = redraw;
  shell.observeWidth((w) => {
    lastWidth = w;
    body.draw(w, "resize");
  });

  const teardown = (): void => {
    life.dispose();
    shell.stopObserving();
    body.teardown();
    shell.closeTitleSelectors();
  };
  return Object.assign(teardown, { setHover: () => {}, clearHover: () => {} });
}

/** Mount a small-multiples figure: the card shell around a pane grid (live/grid-body.ts). */
function mountFigure(container: HTMLElement, opts: MountOptions, cardHeight: number | undefined): ChartHandle {
  const { spec } = opts;
  // x-<xAxisType>: same axis-keyed class as mountChart's card — see the comment there. A faceted
  // scatter never carried the chart-type class this replaces, so this is a fix, not just a rename.
  const shell = createCardShell(container, opts, `figure-card x-${spec.xAxisType}`);
  const { card, life } = shell;
  // As mountChart's: the grid draws shell.viewOpts(), and is rebuilt when that pair moves.
  let drawnOpts = shell.viewOpts();
  let body = createGridBody(shell, drawnOpts, cardHeight);
  body.attach();

  const initialWidth = card.clientWidth || opts.width || 720;
  const swapForView = (): void => {
    const next = shell.viewOpts();
    if (next.spec === drawnOpts.spec && next.rows === drawnOpts.rows) return;
    body.detach();
    body.teardown();
    drawnOpts = next;
    body = createGridBody(shell, next, cardHeight);
    body.attach();
  };
  // On a selection change, re-render the grid so the accent tracks the active option. Reset the
  // width-keyed guard (sig is width-only) so the same-width re-render isn't skipped. A change that
  // moves the rows drawn clears the pins too, as mountChart's.
  shell.onSelectorChange = (change) => {
    if (life.disposed) return;
    life.invalidate();
    if (changesRows(spec, change)) life.clearPins();
    swapForView();
    body.draw(card.clientWidth || initialWidth, "reselect");
  };
  // A control row change: a redraw under the new state, reported as a "reselect".
  shell.onViewChange = () => {
    if (life.disposed) return;
    life.invalidate();
    swapForView();
    body.draw(card.clientWidth || initialWidth, "reselect");
  };
  body.draw(initialWidth, "mount");
  shell.observeWidth((w) => { body.draw(w, "resize"); });

  const teardown = (): void => {
    // As mountChart's: the panes stay on the page, so a programmatic hover is taken down first.
    body.clearHover();
    life.dispose();
    shell.stopObserving();
    body.teardown();
    shell.closeTitleSelectors();
  };
  return Object.assign(teardown, {
    setHover: (target: number | string | null, o?: SetHoverOptions) => { body.setHover(target, o); },
    clearHover: () => { body.clearHover(); },
  });
}
