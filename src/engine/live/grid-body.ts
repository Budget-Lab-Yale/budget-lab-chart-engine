// The live pane-grid body: a small-multiples figure's responsive `.figure-grid` of per-pane svgs, with
// the figure-level x-axis title below it, every pane's hover and the coordinated cursor between them.
// mountFigure draws one for its whole life; the horizontal-panes controller draws one while the card
// is wide enough for its panes (live/hpanes-controller.ts). Moved from mountFigure in render-live.ts.
import type { TidyRow } from "../../data/index.js";
import type { HoverCtx } from "../../spec/hooks.js";
import { resolveColumns } from "../../spec/columns.js";
import { paneSpec } from "../../spec/pane-formats.js";
import { rowsInSectionOrder } from "../../spec/section-key.js";
import { filterRowsBySelections, hasRowFilter } from "../../spec/title.js";
import { horizontalPanes } from "../../spec/facet-groups.js";
import { colorWarnings } from "../../spec/color-off-page.js";
import type { FigureRenderResult } from "../figure.js";
import { renderFigure, figurePaneHeight } from "../figure.js";
import { HPANE_GAP } from "../horizontal-panes.js";
import { renderLegend } from "../legend.js";
import type { LegendHandle } from "../legend.js";
import { recolourToggleChips, screenLegendItems } from "./toggles-ui.js";
import { resolveAccentColor } from "../palette.js";
import { resolveTooltipIcons } from "../icon.js";
import type { DrivableDetach, HighlightPillsHandle, HoverDrive } from "../crosshair.js";
import { CLICK_TO_PIN_SVGS, wireClickToPin } from "./hit-test.js";
import {
  attachPlanPills,
  attachPrimaryHover,
  attachSecondaryHover,
  buildHoverPlan,
  type CursorDriver,
  type HoverInputs,
} from "./hover-options.js";
import { isBlankTitle } from "../title-lines.js";
import { cardFitHeight } from "./card-height.js";
import { createWarnOnce } from "./warn-once.js";
import { valueLabelWarnings } from "../label-ink.js";
import type { CardShell } from "./card-shell.js";
import type { MountOptions, SetHoverOptions } from "../render-live.js";

/** A live card's body: what a mount draws between its shell's header and footer. */
export interface LiveBody {
  /** Put the body's nodes in the card (CardShell.insertBody). */
  attach(): void;
  /** Take the body out of the card, its programmatic hover and live-only chrome with it, for another
   *  body to take its place. The detach handles of its last draw stay with the lifecycle, which the
   *  next draw runs. */
  detach(): void;
  /** Draw at card width `width`; skipped when it is drawn there already (LiveLifecycle.isCommitted). */
  draw(width: number, phase: "mount" | "resize" | "reselect"): void;
  /** ChartHandle.setHover / clearHover for this body. */
  setHover(target: number | string | null, o?: SetHoverOptions): void;
  clearHover(): void;
  /** The body's part of the teardown, after the lifecycle is disposed. */
  teardown(): void;
}

// --- Small-multiples figure body -------------------------------------------------------------
// Below this pane width the grid reflows to fewer columns (3→2→1). Used by both modes.
const PANE_MIN_WIDTH = 240;
// Must match the column-gap in `.figure-grid` CSS so the per-pane width math lines up.
const GRID_GAP = 16;

/** Gives a blank pane title (none, or only spaces, tabs and line breaks, which draw as nothing) the height of
 *  the tallest title in its row, so the row's plots start level, as the PNG export's do. A row of blank titles
 *  takes no room. Vertical panes only: horizontal ones are bottom-aligned, so already level. */
function levelBlankTitles(titles: HTMLElement[], columns: number): void {
  // Fractional, and unscaled where the page scales the card.
  const height = (el: HTMLElement): number => parseFloat(getComputedStyle(el).height) || 0;
  const blank = (el: HTMLElement): boolean => isBlankTitle(el.textContent);
  for (let r = 0; r < titles.length; r += columns) {
    const row = titles.slice(r, r + columns);
    const blanks = row.filter(blank);
    if (!blanks.length || blanks.length === row.length) continue;
    const tallest = Math.max(...row.map(height));
    for (const el of blanks) {
      el.textContent = "\u00a0";
      if (tallest > height(el)) el.style.minHeight = `${tallest}px`;
    }
  }
}

/** Gives every pane of a row with a subtitle in it the same height above its plot, the tallest pane's, so the row's
 *  plots start level, as the PNG export's do. */
function levelSubtitledPanes(titles: HTMLElement[], columns: number): void {
  const size = (el: HTMLElement, of: "height" | "marginBottom"): number => parseFloat(getComputedStyle(el)[of]) || 0;
  for (let r = 0; r < titles.length; r += columns) {
    const heads = titles.slice(r, r + columns).map((title) => {
      const next = title.nextElementSibling;
      return next?.classList.contains("figure-pane-subtitle") ? [title, next as HTMLElement] : [title];
    });
    if (heads.every((h) => h.length === 1)) continue;
    const heights = heads.map((h) => h.reduce((s, el) => s + size(el, "height") + size(el, "marginBottom"), 0));
    const tallest = Math.max(...heights);
    heads.forEach((h, i) => {
      const last = h[h.length - 1]!;
      const short = tallest - heights[i]!;
      if (short > 0) last.style.marginBottom = `${size(last, "marginBottom") + short}px`;
    });
  }
}

/** Wire the hover + two-way selection onto one figure pane's mini-SVG (both modes draw one per
 *  pane), from the same per-family plan the single-chart body builds (live/hover-options.ts; the
 *  pane differences are listed there). Attach order: primary crosshair → click-to-pin (gated on
 *  `handle`: nothing to pin without an interactive legend) → legend-highlight pills → coordinated
 *  cursor. When `inputs.onResolve` is set (coordinated cursor), the primary emits its resolved key
 *  and the secondary-cursor driver is returned for the figure-level bus. */
function wireFigureSvg(
  svg: SVGSVGElement,
  handle: LegendHandle | null,
  inputs: HoverInputs,
  sinks: {
    /** Legend-highlight pills: the pane's value-pill handle is registered here so the figure-level
     *  legend can fire every pane's pills on highlight, and the coordinated cursor can suppress the
     *  hovered category's pills. */
    onPillDriver?: (handle: HighlightPillsHandle) => void;
    /** Receives this pane's hover detach handle (crosshair.ts `HoverDetach`, with the pane's `drive`
     *  where it has one); the body runs every pane's before each redraw and on teardown, as the
     *  single-chart body does its own. */
    onHoverDetach: (detach: DrivableDetach) => void;
  },
): CursorDriver | undefined {
  const hover = buildHoverPlan("pane", inputs);
  if (hover.primary) sinks.onHoverDetach(attachPrimaryHover(svg, hover.primary));
  if (handle && hover.clickToPin) wireClickToPin(svg, handle, hover.clickToPin);
  const pills = attachPlanPills(svg, hover);
  if (pills) sinks.onPillDriver?.(pills);
  return hover.secondary ? attachSecondaryHover(svg, hover.secondary) : undefined;
}

/** One small-multiples pane as `ChartHandle.setHover` drives it: its facet value, its primary
 *  hover's drive, its coordinated cursor and its legend-highlight pills. */
interface FigureHoverPane {
  facet: string;
  drive: HoverDrive | null;
  cursor: CursorDriver | null;
  pills: HighlightPillsHandle | null;
}

/**
 * The pane-grid body of a small-multiples figure. BOTH modes render into a responsive `.figure-grid`
 * of independent per-pane mini-chart SVGs (each its own y-scale or, in shared mode, a forced common
 * y-scale), reflowing columns by width. The top legend's highlight root is the GRID so dimming/pinning
 * spans every pane; each pane gets its own crosshair + click-to-select, dispatched per pane by
 * xAxisType (band for categorical, line for continuous).
 *
 * Shared vs. per-pane is now ENTIRELY a renderFigure concern: shared mode forces one y-domain
 * across panes and hides the y-tick labels on non-leftmost columns; the live wiring here is
 * identical for both. Both modes support line, bar, and stacked panes. A coordinated cursor
 * (on by default, `coordinated_cursor: false` to disable) echoes a secondary cursor on sibling
 * panes at the hovered x.
 *
 * Horizontal panes (spec/facet-groups.ts horizontalPanes) take the same grid, held at one row with
 * HPANE_GAP between panes (no reflow), at the height renderFigure sizes to their rows, with each
 * title at its pane's plot edge (FigurePane.titleDx). Their hover keys rows on the figure's row
 * order (FigurePane.rowOrder), so the bus's category key names the same row in every pane.
 */
export function createGridBody(shell: CardShell, opts: MountOptions, cardHeight: number | undefined): LiveBody {
  const { spec, rows } = opts;
  const sm = spec.small_multiples!;
  const { doc, card, life, hoverNotifier, selections, legendSlot } = shell;
  // See MountOptions.tooltipContainer for why body is the default rather than `container` itself.
  const tooltipContainer = opts.tooltipContainer ?? doc.body;
  // A filtering selector (`column`): every pane draws the rows the live `selections` keep, and a
  // reselect redraws the grid with them (as the single-chart body's).
  const filters = hasRowFilter(spec);

  // Body: BOTH modes use the responsive `.figure-grid` of independent per-pane mini-SVGs.
  // (Shared mode is no longer a single faceted SVG — it is the same per-pane composition with
  // one shared y-domain + y-labels only on the left column, all handled inside renderFigure.)
  // Variable-width figures never reflow to extra rows — they keep their columns and scroll
  // horizontally when narrow, so their grid lives inside a horizontal-scroll wrapper.
  const variableWidths = sm.pane_widths != null && sm.pane_widths !== "equal";
  const noStack = variableWidths;
  const grid = doc.createElement("div");
  // Horizontal panes: one row whatever the width (the narrow fallback, live/hpanes-controller.ts, not
  // a reflow, answers a narrow card), with HPANE_GAP between panes, the gap renderFigure leaves
  // between their px columns.
  const hpanes = horizontalPanes(spec);
  grid.className = hpanes ? "figure-grid figure-grid--hpanes" : "figure-grid";
  let gridHost: HTMLElement = grid;
  if (noStack) {
    gridHost = doc.createElement("div");
    gridHost.className = "figure-grid-scroll";
    gridHost.appendChild(grid);
  }

  // Figure-level x-axis title: one centered caption below the whole grid.
  let xTitle: HTMLElement | null = null;
  if (spec.x_axis_title) {
    xTitle = doc.createElement("div");
    xTitle.className = "figure-x-axis-title";
    xTitle.textContent = spec.x_axis_title;
  }

  // Distinct in-scope facet values (respecting pane_order) → the pane count. Used to clamp the
  // column count BEFORE computing paneW, so the per-pane render width matches the grid cell
  // width even when there are fewer panes than the reflow/config would allow.
  // Counted over the rows renderFigure draws: a pane holding only rows of a section section_order
  // leaves out is never rendered, and neither is one the active selection empties, so neither may
  // take a grid column.
  const figCols = resolveColumns(spec, rows);
  const facetCol = figCols.facet;
  const sectionCol = figCols.section;
  const sectionRows = rowsInSectionOrder(rows, spec.section_order, sectionCol ? (r: TidyRow) => r[sectionCol] as string : null);
  const paneCount = (): number => {
    const distinct = new Set<string>();
    for (const r of filterRowsBySelections(spec, sectionRows, selections)) {
      const v = facetCol ? r[facetCol] : undefined;
      if (typeof v === "string" && v !== "") distinct.add(v);
    }
    const n = sm.pane_order && sm.pane_order.length
      ? sm.pane_order.filter((v) => distinct.has(v)).length
      : distinct.size;
    return Math.max(1, n);
  };

  // Draw the responsive grid of independent per-pane mini-SVGs. Used by BOTH modes: renderFigure
  // returns a uniform panes[] grid (shared mode forces one y-domain + hides non-left y-labels
  // internally), so the live wiring is identical — each pane gets its own crosshair + selection,
  // and the legend's highlight root is the grid so dimming/pinning spans every pane.
  const isShared = (sm.mode ?? "shared") === "shared";

  // Point-chart panes (dot plots / scatters) carry only markers, so they read fine much narrower
  // than line/bar panes — use a smaller reflow floor so a configured column count (e.g. 3) still
  // fits at common widths instead of collapsing to 2.
  const isPointFigure = spec.chartType === "dotplot" || spec.chartType === "scatter";
  // Waterfall panes carry long step labels (often rotated) under the plot, so give them a wider
  // reflow floor (fewer, roomier columns) than a plain bar pane.
  const isWaterfallFig = spec.chartType === "waterfall";
  const paneMinWidth = isPointFigure ? 160 : isWaterfallFig ? 320 : PANE_MIN_WIDTH;
  // Categorical (band) figures whose hover is the shade + bar-end pill (like the standalone bar
  // chart), not the floating tooltip. Used to give a lone pane that treatment (see `coordinated`).
  const isCategoricalBarFig = spec.chartType === "bar" || spec.chartType === "stacked";
  // Dot-plot AND bar/stacked panes render ~33% taller (320); waterfall panes taller still (420) to
  // clear rotated step labels; line/scatter keep the default (240). Single source of truth shared
  // with the PNG export (export-png.ts) so the two paths can't drift. (A horizontal dumbbell is never a
  // figure: `columns.facet` is rejected on it, spec/facet-groups.ts.) It is the engine's height
  // (`heightFromModel` below), so each pane raises it to its `min_plot_height`.
  // `cardHeight` fits it to the card instead, every pane alike, and wins over `min_plot_height`.
  // Horizontal panes size to their rows: renderFigure picks the height of the rows each draw keeps
  // (a filtering selector changes them), so it is left unset until `cardHeight` fits one (`drawnHeight`).
  let figHeight: number | undefined = hpanes ? undefined : figurePaneHeight(spec);
  // The pane height the last successful draw used.
  let drawnHeight = figHeight ?? 0;
  const heightFromModel = cardHeight == null;
  // As the single-chart body's: the one redraw a fit allows.
  let refitting = false;
  const warnOnce = createWarnOnce();
  // The rows of panes the last successful draw laid out.
  let paneRows = 1;
  /** The pane height to redraw at for `cardHeight`, or null when none is needed (or possible). */
  const cardRefit = (svgs: SVGSVGElement[]): number | null => {
    if (cardHeight == null) return null;
    const next = cardFitHeight(card, svgs, drawnHeight, cardHeight, { stacked: paneRows });
    return typeof next === "number" ? next : null;
  };
  const shownPanes = (): SVGSVGElement[] => [...grid.querySelectorAll<SVGSVGElement>(":scope > .figure-pane > svg")];
  // ChartHandle.setHover: the current draw's panes (none between a failed draw and the next good
  // one), a count of the draws that replaced them, and whether a programmatic hover is drawn.
  let hoverPanes: FigureHoverPane[] = [];
  let hoverDraw = 0;
  let driven = false;
  /** The pointer has resolved on a pane, so the figure's hover is the pointer's from here: forget the
   *  programmatic one and take down the panes' own hovers it drew. The bus that called this redraws
   *  every cursor and the pills' suppression itself, so a later clearHover() leaves them alone. */
  const yieldToPointer = (): void => {
    if (!driven) return;
    driven = false;
    for (const p of hoverPanes) p.drive?.clear({ emit: false });
  };

  const drawGrid = (outerWidth: number, renderPhase?: "mount" | "resize" | "reselect"): void => {
    const baseCols = sm.columns && sm.columns > 0 ? sm.columns : 0; // 0 → reflow-driven
    // Reflow: how many columns fit at >= paneMinWidth each, capped by config and pane count
    // (so renderFigure won't re-clamp and leave paneW mismatched against the grid cells).
    // NO-STACK figures (variable widths) never reduce columns for width — they keep the configured
    // columns (else a single row) and scroll horizontally instead.
    const fitCols = Math.max(1, Math.floor((outerWidth + GRID_GAP) / (paneMinWidth + GRID_GAP)));
    const cols = hpanes
      ? paneCount()
      : noStack
        ? Math.max(1, Math.min(baseCols || paneCount(), paneCount()))
        : Math.max(1, Math.min(baseCols || fitCols, fitCols, paneCount()));
    // No-stack: keep panes at a readable minimum and let the row overflow into the scroll wrapper.
    const naturalW = cols * paneMinWidth + (cols - 1) * GRID_GAP;
    const gridW = noStack ? Math.max(outerWidth, naturalW) : outerWidth;
    // Pass the TOTAL inner grid width + gap whenever renderFigure sizes explicit per-column widths
    // — SHARED mode (unequal labeled/label-less columns), or variable pane_widths in either mode.
    // Otherwise (equal per-pane) pass one shared pane width for 1fr columns.
    const useGridWidth = isShared || variableWidths;
    const paneW = Math.max(paneMinWidth, Math.floor((gridW - GRID_GAP * (cols - 1)) / cols));
    const sig = useGridWidth ? `grid:s:${cols}:${gridW}` : `grid:p:${cols}:${paneW}`;
    if (life.isCommitted(sig)) {
      // As the single-chart body's draw(): under `cardHeight`, measured again at the grid already drawn.
      const shown = cardHeight != null ? shownPanes() : [];
      const next = shown.length ? cardRefit(shown) : null;
      if (next == null) return;
      figHeight = next;
    }
    life.runDetaches();
    // As the single-chart body's draw(): a consumer may unmount from the onHover(null) the detach
    // just sent.
    if (life.disposed) return;
    // As the single-chart body's draw(): the old panes' programmatic hover went with them.
    hoverPanes = [];
    hoverDraw++;
    driven = false;
    // Inline-selector accent (parity with the single-chart body's draw()): recolor every pane's bars
    // to the active option's color. renderFigure forwards accentColor to each pane's renderChart,
    // which applies it to single/no-series bars (category_colors still overrides; multi-series
    // unchanged). Gated on a resolvable colored option → figures without one pass nothing and stay
    // byte-identical.
    const accentColor = resolveAccentColor(spec, selections);
    let fig: FigureRenderResult;
    try {
      fig = hpanes
        ? renderFigure(spec, rows, {
            // No `columns`: horizontal panes are one row (renderFigure ignores a reflow for them).
            gridWidth: gridW,
            gridGap: HPANE_GAP,
            ...(figHeight != null ? { height: figHeight } : {}),
            ...(heightFromModel ? { heightFromModel: true } : {}),
            hooks: opts.hooks,
            ...(accentColor ? { accentColor } : {}),
            ...(filters ? { selections } : {}),
          })
        : useGridWidth
        ? renderFigure(spec, rows, {
            gridWidth: gridW,
            gridGap: GRID_GAP,
            height: figHeight,
            ...(heightFromModel ? { heightFromModel: true } : {}),
            columns: cols,
            hooks: opts.hooks,
            ...(accentColor ? { accentColor } : {}),
            ...(filters ? { selections } : {}),
          })
        : renderFigure(spec, rows, {
            width: paneW,
            height: figHeight,
            ...(heightFromModel ? { heightFromModel: true } : {}),
            columns: cols,
            hooks: opts.hooks,
            ...(accentColor ? { accentColor } : {}),
            ...(filters ? { selections } : {}),
          });
    } catch (e) {
      // Skipped when a hook in a pane's render tore the mount down. Invalidated, as the single-chart
      // body's draw(): the failed width and the last good one both retry.
      // As the single-chart body's draw(): the legend goes with the panes it pinned; its pins are kept.
      life.failDraw(grid, e, () => legendSlot.replaceChildren());
      return;
    }
    // renderFigure runs the user's hooks synchronously for every pane; one may have torn the mount
    // down. Stop before touching the card again (as the single-chart body's draw(); also after
    // renderLegend).
    if (life.disposed) return;
    life.commit(sig); // commit only after a successful render
    drawnHeight = figHeight ?? fig.paneHeights?.[0] ?? drawnHeight;
    // Explicit per-column px widths (shared mode, or variable pane_widths in either mode): the
    // panes were rendered at those widths, so the grid template must match. Else equal 1fr columns.
    if (fig.columnWidths && fig.columnWidths.length) {
      grid.style.gridTemplateColumns = fig.columnWidths.map((w) => `${w}px`).join(" ");
    } else {
      grid.style.gridTemplateColumns = "";
    }
    grid.style.setProperty("--figure-cols", String(fig.columns));
    grid.replaceChildren();
    warnOnce([...valueLabelWarnings(fig.panes.flatMap((p) => p.labelNotes ?? []), hpanes), ...(fig.labelWarnings ?? []), ...colorWarnings(spec)]);
    const titles: HTMLElement[] = [];
    for (const pane of fig.panes) {
      const cell = doc.createElement("div");
      cell.className = "figure-pane";
      const title = doc.createElement("div");
      title.className = "figure-pane-title";
      // Horizontal panes: section-header type, starting at the pane's plot edge (its svg sits at the
      // cell's left edge, so the plot starts `titleDx` into the cell).
      if (pane.titleDx != null) {
        title.classList.add("figure-pane-title--hpane");
        title.style.paddingLeft = `${pane.titleDx}px`;
      }
      title.textContent = pane.title;
      titles.push(title);
      cell.appendChild(title);
      if (pane.subtitle != null) {
        const subtitle = doc.createElement("div");
        subtitle.className = "figure-pane-subtitle";
        subtitle.textContent = pane.subtitle;
        cell.appendChild(subtitle);
      }
      if (pane.svg) cell.appendChild(pane.svg);
      grid.appendChild(cell);
    }
    if (!hpanes) levelBlankTitles(titles, fig.columns);
    levelSubtitledPanes(titles, fig.columns);
    life.setSvgs(fig.panes.map((p) => (p.svg as SVGSVGElement | undefined) ?? undefined));
    for (const p of fig.panes) {
      if (p.svg) {
        shell.reporter.register(p.svg as SVGSVGElement, {
          facet: p.value,
          chartType: spec.chartType,
          ...(p.tooltipXParse ? { xParse: p.tooltipXParse } : {}),
        });
      }
    }
    // Read before the old legend leaves the DOM: focus falls to <body> once it does.
    const carried = life.carryLegend();
    const legendState = life.legendStartState(carried);
    legendSlot.replaceChildren();
    // Highlight root = the grid, so legend hover/pin dims [data-series] across EVERY pane SVG.
    // Each pane registers its value-pill driver here; the legend fires them all on highlight.
    const pillDrivers: HighlightPillsHandle[] = [];
    const hasFigShape = !!(fig.shapeLegendItems && fig.shapeLegendItems.length);
    const onHighlight = (active: Set<string>): void => {
      for (const d of pillDrivers) d.setActive(active);
      if (life.disposed) return;
      // onLegendSelect: same "however it changed" note as the single-chart body's identical
      // dispatch — fires on hover/focus/blur too, not only a pin click; high-frequency,
      // debounce-worthy.
      life.notify("tbl-legend-select", { active: [...active] }, opts.onLegendSelect);
    };
    // Less the rows the annotation_toggles chips stand for on screen (the PNG keeps them).
    const figLegendItems = screenLegendItems(spec, fig.legendItems);
    recolourToggleChips(card, fig.colors);
    const handle = figLegendItems || hasFigShape
      ? renderLegend(legendSlot, figLegendItems ?? [], {
          svg: grid,
          onHighlight,
          hooks: opts.hooks,
          shapeItems: fig.shapeLegendItems ?? undefined,
          colorTitle: fig.colorLegendTitle,
          shapeTitle: fig.shapeLegendTitle,
          state: legendState,
          abandoned: life.isDisposed,
        })
      : null;
    if (life.disposed) return; // legendKey tore the mount down
    const dropped = life.adoptLegend(handle, carried);
    // Attach each pane's crosshair ALWAYS (single-series bar panes have no legend but still
    // need tooltips); selection click is gated on `handle` inside wireFigureSvg, and
    // `.is-selectable` is set below from the panes that were actually wired.

    // Coordinated cursor: hovering one pane echoes a secondary cursor on every OTHER pane at the
    // same x. Default on for multi-pane figures; `coordinated_cursor: false` disables. The bus
    // collects each pane's secondary-cursor driver; a pane's primary crosshair emits its resolved
    // x-key, which drives the others (and clears the source's own secondary).
    // Multi-pane figures coordinate cursors across panes. A SINGLE-pane bar/stacked figure (a
    // small_multiples chart whose facet resolves to one value) has nothing to coordinate, but it
    // should still get the in-place shade + bar-end value pill instead of falling back to the
    // legacy floating tooltip — i.e. behave like the standalone bar chart. So enable the same
    // path for a lone bar/stacked pane. Line/area figures keep the tooltip when standalone-like.
    const coordinated =
      sm.coordinated_cursor !== false && (fig.panes.length > 1 || isCategoricalBarFig);
    const drivers: Array<(key: unknown, active?: boolean) => void> = [];
    // Render EVERY pane at the hovered x: the source (hovered) pane gets active styling (heavier
    // labels + the x-axis value above); the rest get passive styling. null clears all.
    const emit = (sourceIdx: number, key: unknown): void => {
      yieldToPointer();
      for (let i = 0; i < drivers.length; i++) drivers[i]!(key, i === sourceIdx);
      // Hovering a category surfaces its per-category value pills (coordinated cursor) on every
      // pane; suppress that same category in the series-highlight pills so they don't double up.
      // A non-category key (line figures: a numeric x) or null clears the suppression.
      const cat = typeof key === "string" ? key : null;
      for (const d of pillDrivers) d.setSuppressedCategory(cat);
    };

    const panesForHover: FigureHoverPane[] = [];
    fig.panes.forEach((pane, idx) => {
      if (!pane.svg) { drivers.push(() => {}); return; }
      let drive: HoverDrive | null = null;
      let pills: HighlightPillsHandle | null = null;
      const driver = wireFigureSvg(pane.svg, handle, {
        spec: paneSpec(spec, pane.value),
        tooltipContainer,
        dataInScope: pane.dataInScope ?? [],
        colors: pane.colors ?? new Map(),
        seriesLabels: fig.seriesLabels,
        seriesOrder: pane.seriesOrder ?? [],
        valueAffixes: pane.valueAffixes ?? fig.valueAffixes,
        tooltipXParse: pane.tooltipXParse,
        tooltipXFormat: pane.tooltipXFormat,
        ...(pane.rowOrder ? { rowOrder: pane.rowOrder } : {}),
        ...(pane.rowSectionOf ? { rowSectionOf: pane.rowSectionOf } : {}),
        overlayTooltips: pane.overlayTooltips,
        symbolScale: pane.symbolScale,
        shapeIsSeries: pane.shapeIsSeries,
        pointOrder: pane.pointOrder,
        netMode: pane.netMode,
        symbolSeries: fig.seriesOrder,
        // One shared key for the whole figure, so every pane's tooltip agrees with it. The
        // fallback is per-PANE: per-pane mode resolves each pane's colours independently, and a
        // single-series figure has no legend rows to read at all.
        icons: resolveTooltipIcons({
          legendItems: fig.legendItems,
          keyRows: pane.seriesKeyRows,
        }),
        hooks: opts.hooks,
        facet: pane.value,
        // The pointer resolving on any pane takes the figure's hover from a programmatic one, on a
        // figure that does not coordinate too (where no bus `emit` runs).
        onHover: (c: HoverCtx | null) => {
          if (c) yieldToPointer();
          hoverNotifier(c);
        },
        ...(coordinated ? { onResolve: (key: unknown) => emit(idx, key) } : {}),
      }, {
        onPillDriver: (d) => { pillDrivers.push(d); pills = d; },
        onHoverDetach: (d) => { life.addDetach(d); drive = d.drive ?? null; },
      });
      drivers.push(driver ?? (() => {}));
      panesForHover.push({ facet: pane.value, drive, cursor: driver ?? null, pills });
    });
    hoverPanes = panesForHover;
    // Not `handle != null`: dot-plot and scatter panes get no click wiring (nor do their standalone
    // charts), so a legend alone would advertise a click that does nothing.
    card.classList.toggle(
      "is-selectable",
      fig.panes.some((pane) => pane.svg != null && CLICK_TO_PIN_SVGS.has(pane.svg)),
    );

    // As the single-chart body's draw(): the carried state reached the legend without its onHighlight.
    const carriedActive = life.reapplyCarried(carried, handle, (active) => {
      for (const d of pillDrivers) d.setActive(active);
    });

    // onRender: once PER PANE (there is no single wrapping SVG for a figure to report) at the
    // three real re-render occasions — mirrors the single-chart body's dispatch, gated the same way,
    // INCLUDING the "mount" deferral (mountFigure's own initial draw has the identical
    // ResizeObserver/teardown-construction-after-it shape mountChart's does — see that dispatch's
    // comment in chart-body.ts). Fired here, at the true end of drawGrid — after the legend is
    // (re)built and every pane's crosshair/coordinated-cursor DOM is wired — so every phase
    // (mount/resize/reselect) sees the SAME finished DOM shape the single-chart body's end-of-draw()
    // dispatch sees. Firing earlier (right after the pane SVGs were appended, before
    // legendSlot.replaceChildren()) meant a synchronous resize/reselect saw the PREVIOUS render's
    // legend, and any DOM a consumer applied here was wiped a few lines later. Each pane's svg is
    // re-read by index for the deferred "mount" call (LiveLifecycle.deferMountRender).
    const fireRender = (): void => {
      if (renderPhase) shell.reporter.fire(renderPhase, fig.panes.map((p) => (p.svg as SVGSVGElement | undefined) ?? undefined));
    };

    // As the single-chart body's draw(): a grid the card does not fit is redrawn once, without an
    // onRender.
    const paneSvgs = fig.panes.flatMap((p) => (p.svg ? [p.svg as SVGSVGElement] : []));
    paneRows = Math.ceil(fig.panes.length / fig.columns);
    const refit = refitting ? null : cardRefit(paneSvgs);
    life.finishRedraw(
      refit == null ? fireRender : () => {},
      dropped ? () => onHighlight(carriedActive) : null,
      () => { if (carried?.focus) handle?.focus(carried.focus); },
    );
    if (refit == null || life.disposed) return;
    figHeight = refit;
    life.invalidate();
    refitting = true;
    try {
      drawGrid(outerWidth, renderPhase);
    } finally {
      refitting = false;
    }
  };

  // ChartHandle (see there). A pane with a coordinated cursor is drawn by it, passive, as for a
  // pointer on a sibling pane, at the key the first pane that resolves the target gives (the
  // pointer's own pane sends its one key to every cursor the same way). Under `facet` the one pane
  // is drawn as the pointer on it would: its own hover (a card, where it has one), then its cursor,
  // active. A pane with no cursor draws its own hover.
  const clearHover = (): void => {
    if (!driven) return;
    driven = false;
    for (const p of hoverPanes) {
      p.drive?.clear({ emit: false });
      p.cursor?.(null);
      p.pills?.setSuppressedCategory(null);
    }
  };
  const setHover = (target: number | string | null, o: SetHoverOptions = {}): void => {
    if (life.disposed) return;
    clearHover();
    if (target == null) return;
    const one = o.facet != null;
    const panes = one ? hoverPanes.filter((p) => p.facet === o.facet) : hoverPanes;
    let key: number | string | null = null;
    for (const p of panes) {
      key = p.drive?.resolve(target) ?? null;
      if (key != null) break;
    }
    if (key == null) return;
    // Before drawing: a card hook that throws part way still leaves what was drawn to clear.
    driven = true;
    const showCard = one && o.card === true;
    // A card hook runs inside show() and can tear the mount down, or redraw it (a title-selector
    // change): either way `panes` are gone, and what they drew was taken down with them.
    const draw = hoverDraw;
    const stale = (): boolean => life.disposed || draw !== hoverDraw;
    for (const p of panes) {
      if (!p.cursor) {
        p.drive?.show(target, { card: showCard, emit: false });
        if (stale()) return;
        continue;
      }
      if (one) p.drive?.show(target, { card: showCard, emit: false });
      if (stale()) return;
      p.cursor(key, one);
      // As the figure bus: the cursor's own category pill stands in for that category's legend pill.
      p.pills?.setSuppressedCategory(typeof key === "string" ? key : null);
    }
  };

  return {
    attach: () => {
      shell.insertBody(gridHost);
      if (xTitle) shell.insertBody(xTitle);
    },
    detach: () => {
      clearHover();
      // The panes leave with the grid: a setHover until the next grid draw drives nothing, and one
      // a card hook started on them is stale.
      hoverPanes = [];
      hoverDraw++;
      gridHost.remove();
      xTitle?.remove();
    },
    draw: (width, phase) => { drawGrid(width, phase); },
    setHover,
    clearHover,
    teardown: () => {},
  };
}
