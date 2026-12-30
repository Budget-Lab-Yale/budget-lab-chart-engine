// The live single-chart body: the canvas a chart is re-rendered into at the card's width, with its
// legend (top slot or right column), sticky y-axis overlay, x-axis title, hover and click-to-pin.
// mountChart draws one for its whole life; the horizontal-panes controller draws one in place of the
// panes on a narrow card (live/hpanes-controller.ts). Moved from mountChart in render-live.ts.
//
// Scaling is copied from the tracker's createChartController: the chart is RE-RENDERED at the
// container's width (the x-axis compresses; height stays fixed) down to a minimum width, below which a
// horizontal scroll wrapper takes over and a sticky y-axis overlay keeps the value labels pinned at
// the left. No viewBox/CSS scaling.
import type { ChartSpec } from "../../spec/types.js";
import type { TidyRow } from "../../data/index.js";
import {
  LEGEND_COLUMN_WIDTH,
  LEGEND_GAP,
  LEGEND_RIGHT_MIN_CARD_WIDTH,
  MIN_CHART_WIDTH,
  legendInRightColumn,
  resolveLegendPosition,
} from "../legend-layout.js";
import { filterRowsBySelections, hasRowFilter } from "../../spec/title.js";
import { renderChart } from "../index.js";
import {
  resolveTimelineOrientation, timelineFontRequest, timelineHeight, timelineLayoutKey, timelineLegendRowCount,
} from "../marks/timeline.js";
import { TL_GEOM } from "../timeline-layout.js";
import { treemapHeight } from "../marks/treemap.js";
import { TM_GEOM } from "../treemap-layout.js";
import { normalizeSpec } from "../util.js";
import { createWarnOnce } from "./warn-once.js";
import { FIXED_CHART_HEIGHT, horizontalBarChartHeight, figurePaneHeight, growsWithRows } from "../figure.js";
import { horizontalPanes } from "../../spec/facet-groups.js";
import { colorWarnings } from "../../spec/color-off-page.js";
import { renderLegend } from "../legend.js";
import { CROSSHAIR_HIT_SELECTOR } from "../hover-classes.js";
import { resolveAccentColor } from "../palette.js";
import { resolveTooltipIcons } from "../icon.js";
import type { HighlightPillsHandle, HoverDrive } from "../crosshair.js";
import { type OverlayEl, appendXAxisTitle, attachYAxisOverlay } from "./axis-chrome.js";
import { rugStripTop, resolveRugAnnotationAtPoint, wireClickToPin } from "./hit-test.js";
import { createRestackController } from "./area-restack.js";
import { createLegendSlots } from "./legend-layout-dom.js";
import { recolourToggleChips, screenLegendItems } from "./toggles-ui.js";
import { attachPlanPills, attachPrimaryHover, attachSecondaryHover, buildHoverPlan, type CursorDriver } from "./hover-options.js";
import { cardFitHeight } from "./card-height.js";
import type { CardShell } from "./card-shell.js";
import type { LiveBody } from "./grid-body.js";
import type { MountOptions, SetHoverOptions } from "../render-live.js";
import type { BlockOf } from "../crosshair/card.js";

// MIN_CHART_WIDTH (legend-layout.ts): below it the chart stops shrinking and the scroll wrapper
// takes over. Height is held constant as the width changes (FIXED_CHART_HEIGHT).

/** Compute the live-mount height for a chart. Horizontal bars scale with the number of category
 *  band slots (grouped → nSeries bars per category; stacked/single → one), plus the fixed section
 *  gaps and taller rows for wrapped labels — via the shared engine helper `horizontalBarChartHeight`,
 *  so the single-chart and faceted-figure heights agree. Horizontal panes take one pane's height
 *  (figurePaneHeight → horizontalPanesHeight): they sit side by side. Vertical / non-bar charts return the
 *  fixed default; a horizontal chart with few rows is shorter than it. A row-sized height includes
 *  the spec's `min_plot_height`; the fixed default does not, since its plot's bottom margin follows
 *  the width drawn: renderPane raises it there (`heightFromModel`). */
export function computeChartHeight(spec: ChartSpec, rows: TidyRow[]): number {
  spec = normalizeSpec(spec);
  // Horizontal panes: the height every pane takes side by side (figure.ts horizontalPanesHeight).
  if (horizontalPanes(spec)) return figurePaneHeight(spec, rows);
  // Timeline height is content-derived (label rows, or the stacked vertical column); renderChart
  // computes it again at the real width, so this is only the pre-draw estimate.
  if (spec.chartType === "timeline") return timelineHeight(spec, rows, 720);
  // Treemap: the same pre-draw estimate; its height follows its width (spec §6).
  if (spec.chartType === "treemap") return treemapHeight(720);
  // Horizontal bar/stacked AND horizontal dumbbell grow their height with the category-row count
  // (one row per category — dumbbell is never grouped, so horizontalBarChartHeight sizes it the
  // same as a single-series horizontal bar, section gaps included).
  if (!growsWithRows(spec)) {
    // Waterfall carries long (often rotated) step labels under the plot — give it more room.
    return spec.chartType === "waterfall" ? 460 : FIXED_CHART_HEIGHT;
  }
  return horizontalBarChartHeight(spec, rows);
}

// Fixed width of the right-side legend column. Chosen to fit typical series labels at 12px
// Figtree; the exact value is tunable in the visual pass. The chart area is computed as
// (outerContainerWidth − LEGEND_COLUMN_WIDTH − LEGEND_GAP) so the ResizeObserver observes
// the OUTER card (stable), not the canvas box (which would shrink as the legend takes space →
// feedback loop).

// When the card is too narrow to fit both the chart floor and the legend column, fall back to
// the top legend so the chart remains usable: LEGEND_RIGHT_MIN_CARD_WIDTH (legend-layout.ts, shared
// with a framed PNG export).

/** The single-chart body. `draw` and `reselect` are its two kinds of redraw. */
export interface ChartBody extends LiveBody {
  /** A title-selector change that moved the rows drawn (render-live.ts changesRows): measure the
   *  height (unless `cardHeight` fits it) and the legend's rows again, and drop an area chart's
   *  restack order. Runs whether or not the body is on screen, so a body swapped in later draws the
   *  rows the selections keep. */
  rowsChanged(): void;
  /** The redraw for a title-selector change (`refiltered`: it moved the rows drawn), at `width`, or
   *  else at the card's width (the last drawn, the first). The legend position is measured again on
   *  a refilter, and otherwise kept. */
  reselect(refiltered: boolean, width?: number): void;
}

/**
 * The single-chart body of a live card (see the module comment). Its DOM:
 *
 * Top-legend variant — default for line/bar and stacked with <5 series (the legend in the shell's
 * `.figure-legend-slot`, above the body):
 *     div.figure-canvas-scroll     horizontal scroll wrapper (+ sticky y-axis overlay)
 *       div.figure-canvas          ← the re-rendered SVG goes here
 *
 * Right-legend variant — stacked ≥5 series or explicit legendPosition:"right", with legend rows to
 * show:
 *     div.figure-body--legend-right  (flex row: canvas-side left, legend-column right)
 *       div.figure-canvas-scroll
 *         div.figure-canvas
 *       div.figure-legend-slot--right
 *         div.tbl-legend.tbl-legend--vertical
 *
 * No-feedback-loop width computation for right-legend:
 *   The ResizeObserver watches the OUTER card element (whose width is set by the layout
 *   column — stable). The chart width is computed as:
 *     cardWidth − LEGEND_COLUMN_WIDTH − LEGEND_GAP
 *   This means the legend column taking space does NOT narrow the observed element, so
 *   there is no resize feedback loop. (Same discipline as the existing canvasScroll
 *   observer for the SVG-widening case.)
 *
 * `opts.spec` / `opts.rows` are what the body draws (the horizontal-panes controller hands it the
 * fallback's); `paletteSeries` is passed to every render (RenderOptions.paletteSeries). `blockOf`
 * goes to the hover (live/hover-options.ts HoverInputs.blockOf): the "blocks" fallback's hover
 * reports each block's pane and section, as the panes do.
 */
export function createChartBody(
  shell: CardShell,
  opts: MountOptions,
  cardHeight: number | undefined,
  { paletteSeries, blockOf, stackPaneOf, monoBasis }: { paletteSeries?: string[]; blockOf?: BlockOf; stackPaneOf?: (section: string) => string; monoBasis?: { monoBasisRows: TidyRow[]; monoBasisSeries: string[] } } = {},
): ChartBody {
  const { spec, rows, width: initialWidth } = opts;
  const { doc, card, life, hoverNotifier, selections, legendSlot } = shell;
  // See MountOptions.tooltipContainer for why body is the default rather than `container` itself.
  const tooltipContainer = opts.tooltipContainer ?? doc.body;
  const palette = { ...(paletteSeries ? { paletteSeries } : {}), ...(stackPaneOf ? { stackPaneOf } : {}), ...monoBasis };

  // A selector with `column` filters the rows drawn (spec/title.ts filterRowsBySelections). Every
  // render is handed the live `selections`; a row-sized chart's height and the legend position are
  // measured from the rows drawn, as the PNG export measures them (buildExportSvg's `drawnRows`).
  // `rows` itself when no selector filters.
  const filters = hasRowFilter(spec);
  const drawnRows = (): TidyRow[] => filterRowsBySelections(spec, rows, selections);
  // Explicit height (callers / golden path) wins; otherwise horizontal bars grow taller with the
  // bar/row count and everything else uses the fixed default. Re-measured on a filtering reselect.
  // A timeline's estimate reads every row, as its export frame does (timelineExportFrame).
  const measureHeight = (): number =>
    opts.height ?? computeChartHeight(spec, growsWithRows(spec) ? drawnRows() : rows);
  let height = measureHeight();
  // The engine chose the height, not the host (RenderOptions.heightFromModel). Not under
  // `cardHeight`, which fits the height to the card and wins over `min_plot_height`.
  const heightFromModel = opts.height == null && cardHeight == null;
  // `cardHeight`: inside the one redraw a fit allows per draw, which therefore does not fit again.
  let refitting = false;
  /** The height to redraw `svg` at for `cardHeight`, or null when none is needed (or possible). */
  const cardRefit = (svg: SVGSVGElement): number | null => {
    if (cardHeight == null) return null;
    const next = cardFitHeight(card, [svg], height, cardHeight, { column: canvasScroll });
    return typeof next === "number" ? next : null;
  };

  // The accent for the live `selections` (palette.resolveAccentColor): a single-series chart driven
  // by a colored title selector adopts the active option's resolved color as its line color, so it
  // matches the selector's tinted label. renderChart only applies it when the chart resolves to
  // exactly one series (engine/index.ts) — a multi-series chart's palette/series_colors stay
  // untouched. draw() recomputes it on every call, so a selection change picks it up on the very
  // next redraw.
  const currentAccent = (): string | undefined => resolveAccentColor(spec, selections);

  // Scroll wrapper isolates horizontal overflow to the chart region; the canvas holds the
  // native-px SVG (which overflows below MIN_CHART_WIDTH).
  const canvasScroll = doc.createElement("div");
  canvasScroll.className = "figure-canvas-scroll";
  const canvas = doc.createElement("div");
  canvas.className = "figure-canvas";
  canvasScroll.appendChild(canvas);

  // --- chart controller: re-render at the container width on resize ---
  // The chart width of the last successful draw is `life`'s commit key. The hover attachments of the
  // current draw (treemap's included) are `life`'s detach handles: the card sits outside the svg,
  // so a redraw or unmount under a still pointer would otherwise strand it (Ruling 21; B2). The svg
  // CURRENTLY in the canvas is `life`'s svg 0, re-read (not captured) by the deferred "mount"
  // onRender dispatch below — see it for why. None between a failed render and the next successful
  // one: draw()'s catch replaces the canvas with a .figure-error and there is no live svg to report.
  //
  // The card width the last successful draw was given: where a redraw falls back to when the card
  // reports no width of its own (no layout, or a hidden tab). Not the commit key, which is the CHART
  // width — beside a right legend, the legend column narrower.
  let lastOuterWidth = 0;
  let currentOverlay: OverlayEl | null = null;
  let xTitleAdded = false;
  // Track the current effective legendPosition so we can rebuild layout on first call.
  let currentLegendPos: "top" | "right" | null = null;
  // ChartHandle.setHover: the current draw's primary hover drive (none on a chart whose hover a host
  // cannot drive, and between a failed draw and the next good one).
  let hoverDrive: HoverDrive | null = null;
  const commitKey = (target: number): string => `chart:${target}`;

  // Area click-to-restack (live/area-restack.ts). Non-area charts never touch any of this.
  const restack = createRestackController({
    life,
    canvas,
    getOnLegendSelect: () => opts.onLegendSelect,
  });

  // The top legend slot and the right-legend column (live/legend-layout-dom.ts).
  const legendDom = createLegendSlots(doc, card, canvasScroll, legendSlot);

  /** The width the chart is drawn at on a card `outerWidth` wide with the legend at `legendPos`. */
  const chartTarget = (outerWidth: number, legendPos: "top" | "right"): number => {
    // For right-legend, the chart width is computed from the OUTER card width (stable),
    // not from canvasScroll (which would shrink as the legend takes space → feedback loop).
    const chartAvail = legendPos === "right"
      ? outerWidth - LEGEND_COLUMN_WIDTH - LEGEND_GAP
      : outerWidth;
    // A timeline goes vertical instead of scrolling, so it renders at the real width down to a phone;
    // a treemap re-lays itself out at any width, down to its own 280px floor.
    const minW = spec.chartType === "timeline" ? TL_GEOM.minLiveWidth
      : spec.chartType === "treemap" ? TM_GEOM.minLiveWidth
      : MIN_CHART_WIDTH;
    return Math.max(minW, Math.round(chartAvail));
  };

  // A timeline makes room for an end label at the width the page's font gives it (timelineRealWidth),
  // so a draw made before the web font arrived is checked again once it has, and redrawn if the
  // layout differs. Once per mount. Never asks `fonts.check`: Chromium answers true for a face whose
  // stylesheet it has not applied yet, and for one still loading. The key is taken before the draw,
  // since measuring is itself what starts the load.
  let fontWait: { key: string } | "settled" | null = null;
  const redrawTimelineWithFont = (width: number, orientation: "horizontal" | "vertical"): void => {
    const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
    if (fontWait === "settled" || typeof fonts?.load !== "function") return;
    const wait = { key: timelineLayoutKey(spec, rows, width, orientation) };
    fontWait = wait;
    void (async () => {
      await null; // the draw itself, whose text the page's stylesheet is applied for
      const { fonts: faces, text } = timelineFontRequest(spec, rows);
      // By text: a page may load only the subsets it needs.
      await Promise.allSettled(faces.map((f) => fonts.load(f, text)));
      await fonts.ready;
      // A later draw has its own wait.
      if (life.disposed || fontWait !== wait) return;
      fontWait = "settled";
      if (timelineLayoutKey(spec, rows, width, orientation) === wait.key) return;
      life.invalidate();
      draw(card.clientWidth || lastOuterWidth, currentLegendPos ?? "top", "resize");
    })();
  };

  const draw = (
    outerWidth: number,
    legendPos: "top" | "right",
    renderPhase?: "mount" | "resize" | "reselect" | "restack",
  ): void => {
    const target = chartTarget(outerWidth, legendPos);
    if (life.isCommitted(commitKey(target)) && legendPos === currentLegendPos) {
      // Drawn at this width already. Under `cardHeight` the card is measured anyway: its chrome can
      // change at an unchanged width (a web font arriving, a title wrapping where the chart's width
      // is held at its floor, a card first laid out after it was drawn). A fitted card measures
      // within 1px and asks for nothing, so the observer's report of the fit's own height change
      // draws nothing: no feedback loop.
      const shown = cardHeight != null ? canvas.querySelector<SVGSVGElement>(":scope > svg") : null;
      const next = shown ? cardRefit(shown) : null;
      if (next == null) return;
      height = next;
    }
    life.runDetaches();
    // The detach can end a hover, and a consumer may unmount from that onHover(null) / tbl-hover,
    // synchronously. Drawing on would wire fresh hover onto a disposed mount.
    if (life.disposed) return;
    // The detach took a programmatic hover down with the old svg, silently.
    hoverDrive = null;

    // Fresh on every draw() so a selection change picks it up immediately.
    const accentColor = currentAccent();

    // Spec §5.4: re-resolved on every width-driven redraw, on the width actually drawn (`target` —
    // beside a right legend that is the chart column, not the card).
    const timelineOrientation =
      spec.chartType === "timeline" ? resolveTimelineOrientation(spec, rows, target) : undefined;

    let built;
    try {
      if (timelineOrientation) redrawTimelineWithFont(target, timelineOrientation);
      built = renderChart(spec, rows, {
        width: target,
        height,
        tickPlates: true,
        ...(heightFromModel ? { heightFromModel: true } : {}),
        hooks: opts.hooks,
        ...(timelineOrientation ? { timelineOrientation } : {}),
        ...(restack.order ? { stackOrder: restack.order } : {}),
        ...(accentColor ? { accentColor } : {}),
        ...(filters ? { selections } : {}),
        ...palette,
      });
    } catch (e) {
      // Skipped when a hook (tickLabel, valueLabel, afterRender) tore the mount down. The commit is
      // invalidated, not merely left uncommitted: a resize back to the last GOOD width must not be
      // skipped as unchanged while the error is on screen. Any next width retries.
      life.failDraw(canvas, e, () => {
        // The last good draw's y-axis labels and legend describe a chart that is gone; left up, the
        // labels float over the message and the legend still pins against a detached svg. Its pins
        // are kept (life.legend) so a recovered draw carries them.
        currentOverlay?._ro?.disconnect();
        currentOverlay?.remove();
        currentOverlay = null;
        legendSlot.replaceChildren();
        legendDom.dropRightColumn();
      });
      return;
    }
    // renderChart runs the user's hooks (tickLabel, valueLabel, afterRender) synchronously; one may
    // have torn the mount down. Stop before touching the card again. Same after renderLegend below
    // (legendKey).
    if (life.disposed) return;
    life.commit(commitKey(target));
    lastOuterWidth = outerWidth;
    const {
      svg, seriesKeyRows, seriesLabels, seriesOrder, colors, valueAffixes,
      xAxisTitle, dataInScope, tooltipXParse, tooltipXFormat, legendVisualOrder, netMode,
      shapeLegendItems, colorLegendTitle, shapeLegendTitle, overlayTooltips, segmentLabelsDropped,
      symbolScale, shapeIsSeries, pointOrder,
    } = built;
    // Less the rows the annotation_toggles chips stand for on screen (the PNG keeps them).
    const legendItems = screenLegendItems(spec, built.legendItems);
    recolourToggleChips(card, colors);
    // Legend-highlight value pills: attached after the crosshair below, but the legend's
    // onHighlight closure (set when the legend is created) calls through this holder, so the
    // pill renderer just needs to exist by the time the user interacts.
    // ONE resolved icon per series, shared by every tooltip this chart attaches. Handing the attach
    // functions loose channels instead is what let a legend and a tooltip disagree. The fallback
    // covers a series the legend suppressed, so EVERY series resolves — which is what lets the
    // channels go away entirely rather than survive as a path only a lone series could reach.
    const seriesIcons = resolveTooltipIcons({ legendItems, keyRows: seriesKeyRows });
    restack.setSeries(seriesOrder);
    let pillDriver: HighlightPillsHandle | null = null;
    const onHighlight = (active: Set<string>): void => {
      pillDriver?.setActive(active);
      // teardown() leaves the legend on the page; a disposed mount restacks and reports nothing.
      if (life.disposed) return;
      // Area click-to-restack: pinned series move to the BOTTOM of the stack (in click order) so a
      // user can read them against zero; unpinning restores the default order. Driven off PINS
      // (not hover), so this only fires on an actual selection change. Re-renders the whole chart
      // via draw(), which carries the pins onto the freshly built legend.
      if (spec.chartType === "area") {
        restack.update(active, svg, () => {
          draw(card.clientWidth || lastOuterWidth, currentLegendPos ?? legendPos, "restack");
        });
        // A consumer may have torn the mount down from the restack draw's onRender.
        if (life.disposed) return;
      }
      // onLegendSelect: reports the active/dimmed set however it changed — a pin click, a hover,
      // focus/blur, or the reset button (legend.ts's applyHighlight runs onHighlight for all of
      // them; see its own comment). High-frequency: a bare mouse hover fires this, not only a
      // click, so a consumer wiring this up will likely want to debounce.
      life.notify("tbl-legend-select", { active: [...active] }, opts.onLegendSelect);
    };
    // Native px — no makeResponsive/viewBox: the SVG keeps its exact pixel width so it
    // overflows into the scroll wrapper below the floor instead of being CSS-scaled down.
    canvas.replaceChildren(svg);
    life.setSvgs([svg]);
    warnOnce([...(built.labelWarnings ?? []), ...colorWarnings(spec)]);
    shell.reporter.register(svg, { chartType: spec.chartType, ...(tooltipXParse ? { xParse: tooltipXParse } : {}) });

    if (spec.chartType === "timeline") {
      // A timeline's title follows its ticks, which a resize can remove (a narrow vertical render
      // omits them) or bring back, so it is rebuilt on every draw rather than added once.
      canvasScroll.querySelector(":scope > .figure-x-axis-title")?.remove();
      appendXAxisTitle(canvasScroll, xAxisTitle);
    } else if (!xTitleAdded) { appendXAxisTitle(canvasScroll, xAxisTitle); xTitleAdded = true; }

    // --- Legend layout (live/legend-layout-dom.ts) ---
    // Read before the old legend leaves the DOM: focus falls to <body> once it does.
    const carried = life.carryLegend();
    const shapeOpts = {
      shapeItems: shapeLegendItems ?? undefined,
      colorTitle: colorLegendTitle,
      shapeTitle: shapeLegendTitle,
      state: life.legendStartState(carried),
    };
    const legendHandle = legendDom.place({
      legendPos,
      currentLegendPos,
      legendItems,
      shapeLegendItems,
      legendVisualOrder,
      render: (slot, items) => renderLegend(slot, items, {
        svg,
        onHighlight,
        hooks: opts.hooks,
        ...shapeOpts,
        abandoned: life.isDisposed,
      }),
      isDisposed: life.isDisposed,
    });
    if (life.disposed) return; // legendKey tore the mount down

    // Expose the freshly built legend handle for the area-restack re-render path (onHighlight).
    const dropped = life.adoptLegend(legendHandle, carried);

    currentLegendPos = legendPos;

    // --- Hover: one plan per chart family, shared with every figure pane (live/hover-options.ts).
    // A band chart in pills hover mode drives its own coordinated cursor: `attachBandCrosshair` runs
    // hit-test-only (emitOnly), and the locally captured drivers below play the role the figure bus
    // plays for panes, minus the bus — full-band hover (horizontal: into the left label gutter;
    // vertical: stopping at the baseline), a one-row highlight that never covers a section gap, a
    // bolded hovered label (horizontal) / frosted category pill (vertical), and a bar-end value
    // pill. Attach order mirrors wireFigureSvg (crosshair → highlightPills → secondary cursor) so
    // `.tbl-coord` paints above the bars. The legend's onHighlight above calls through `pillDriver`,
    // so the pill renderer just needs to exist by the time the user interacts.
    let secondaryDriver: CursorDriver | null = null;
    const hover = buildHoverPlan("standalone", {
      spec,
      dataInScope,
      colors,
      seriesLabels,
      seriesOrder,
      valueAffixes,
      icons: seriesIcons,
      tooltipContainer,
      hooks: opts.hooks,
      tooltipXParse,
      tooltipXFormat,
      overlayTooltips,
      symbolScale,
      shapeIsSeries,
      pointOrder,
      netMode,
      segmentLabelsDropped: segmentLabelsDropped ?? false,
      treemapTiles: built.treemapTiles,
      onHover: hoverNotifier,
      ...(blockOf ? { blockOf } : {}),
      onResolve: (cat) => {
        pillDriver?.setSuppressedCategory(cat as string | null);
        secondaryDriver?.(cat, true);
      },
    });
    if (hover.primary) {
      const detach = attachPrimaryHover(svg, hover.primary);
      life.addDetach(detach);
      hoverDrive = detach.drive ?? null;
    }
    pillDriver = attachPlanPills(svg, hover);
    if (hover.secondary) secondaryDriver = attachSecondaryHover(svg, hover.secondary);

    currentOverlay?._ro?.disconnect();
    currentOverlay?.remove();
    currentOverlay = spec.chartType === "timeline" || spec.chartType === "treemap" ? null : attachYAxisOverlay(canvasScroll, svg);

    // --- Reciprocal annotation highlight: hovering a rug block lights up its legend row and every
    // other chart element carrying the same key (its bands, its fills, its other blocks), and dims
    // the rest — the mirror image of hovering the legend row. Clicking pins it, so the highlight can
    // be held and works on touch. Wired on the SVG (events bubble up from the crosshair overlay), so
    // there is no z-order fight with that overlay.
    // Gated on the strip EXISTING, not merely on there being a legend: `resolveRugAnnotationAtPoint`
    // can only match inside `g.tbl-rug`, so without a strip these handlers could only ever return
    // null — while still paying a `document.elementsFromPoint` hit test (and the forced style/layout
    // it implies) on every pointermove of every interactive chart in the archive.
    const stripTop = rugStripTop(svg);
    if (legendHandle && stripTop != null) {
      const handle = legendHandle;
      // The crosshair's hit rect covers the WHOLE svg, so without this the strip would serve a value
      // tooltip ("Oct 2008: 0.73") on top of the annotation highlight — two answers to one hover.
      // Stop every hit area at the top of the strip so the crosshair hides as the pointer enters it.
      svg
        .querySelectorAll<SVGRectElement>(CROSSHAIR_HIT_SELECTOR)
        .forEach((el) => el.setAttribute("height", String(stripTop)));
      svg.addEventListener("pointermove", (evt) => {
        handle.hoverAnnotation(resolveRugAnnotationAtPoint(svg, evt as MouseEvent));
      });
      svg.addEventListener("pointerleave", () => { handle.hoverAnnotation(null); });
      svg.addEventListener("click", (evt) => {
        const key = resolveRugAnnotationAtPoint(svg, evt as MouseEvent);
        if (key) handle.toggleAnnotation(key);
      });
    }

    // --- Two-way selection: clicking a bar/segment/line PINS that series via the legend
    // handle (single source of truth). Only wire when an interactive legend exists; a
    // single-series no-legend chart has nothing to select. The crosshair attaches a
    // TRANSPARENT full-SVG hit rect on top of the marks (pointer-events:all), so a plain
    // click lands on that overlay, not the bar — hit-test THROUGH it with
    // elementsFromPoint and find the first [data-series] mark beneath the cursor.
    // Point charts (scatter / dotplot) take no click (`clickToPin: null`) — just markers + legend
    // (the color legend still drives hover-dim, which is independent of the crosshair).
    if (legendHandle && hover.clickToPin) {
      card.classList.add("is-selectable");
      wireClickToPin(svg, legendHandle, hover.clickToPin);
    } else {
      card.classList.remove("is-selectable");
    }

    // The carried state reached the new legend without its onHighlight: dim the marks added since
    // it was built (the hit paths above), and tell this draw's pill driver.
    const carriedActive = life.reapplyCarried(carried, legendHandle, (active) => pillDriver?.setActive(active));

    // onRender: at each of the four real re-render occasions this mount forces past draw()'s
    // same-width/same-legendPos guard above — mount/resize/reselect, and the area click-to-restack
    // redraw a few lines up ("restack"). The restack call passes its phase explicitly and is
    // guarded by its own try/finally there, so this fires exactly once per user-visible restack
    // (the carried pins and the focus hand-back never reach a NEW draw()).
    //
    // The "mount" call is deferred (the reporter's LiveLifecycle.deferMountRender): this IS the
    // mount's own initial draw, still executing inside mountChart's body — everything after it (the
    // selector wiring, the ResizeObserver, and the RETURN of the teardown closure) is still to come.
    // A function cannot both let an exception propagate to its caller AND return a value to that same
    // caller, so a throwing onRender here — unlike resize/reselect, which have no follow-up code in
    // the closure that called draw(), and restack, which has its own try/finally below — would
    // otherwise make mountChart() itself throw: the caller would never receive the teardown, and the
    // ResizeObserver would never attach (chart rendered but left un-tearable-down and
    // non-resizable). Queuing the notify lets mountChart() finish and return normally first; the
    // throw still surfaces (uncaught, on its own microtask) rather than being swallowed — it just
    // arrives slightly later than the other three phases.
    //
    // Guarded on `life.disposed`: a caller that tears the mount down before this microtask runs (a
    // synchronous mount-then-teardown — React StrictMode's dev double-invoke does exactly this) must
    // not have onRender fire afterward for a chart already disposed of — a logical contract state,
    // not DOM detachment; teardown never removes the card from its container. Checked INSIDE the
    // microtask (not before scheduling it) since `disposed` is only known at the time this callback
    // actually runs.
    //
    // The svg is RE-READ from `life`'s svg 0 inside the microtask rather than captured with this
    // closure. Deferring means a synchronous re-render can land first — a host that changes a title
    // selector immediately after mountChart() returns reaches the reselect, whose draw() runs
    // `canvas.replaceChildren(newSvg)` and notifies "reselect" synchronously — and the svg this
    // closure was created with is by then DETACHED. Handing a consumer that node makes every DOM
    // mutation its mount handler performs invisible: a silent no-op in the one callback that exists
    // so a consumer can decorate the chart it just mounted.
    //
    // RE-TARGET rather than skip: "mount" means "the first notification for this mounted chart", and
    // a consumer's one-time decoration must land SOMEWHERE or it never happens at all for the life of
    // the chart. (Whether the label is exactly right in that sequence is a smaller complaint than
    // never firing; a consumer that decorates on more than one phase is already handed the same fresh
    // svg twice per redraw and has to be idempotent regardless.) Identity is read as `life`'s svg 0,
    // the reference draw() assigns beside its own replaceChildren: `svg.parentNode === canvas` would
    // answer the same question here but not in a figure, where each pane's svg lives in its own cell
    // wrapper, and a draw counter would need threading and keeping in step to say no more than the
    // live reference does. Deliberately NOT `svg.isConnected`: a mount into a detached container
    // reports false on a perfectly current svg (most of the test suite mounts exactly that way).
    const fireRender = (): void => {
      if (renderPhase) shell.reporter.fire(renderPhase, [svg]);
    };

    // `cardHeight`: measured now that the legend, axis titles and overlay are in place. A draw the
    // card does not fit is redrawn once, below, and reports no onRender of its own: the host sees one
    // per occasion, with the svg that stays.
    const refit = refitting ? null : cardRefit(svg);

    // The drop is reported after onRender, which must be handed THIS draw's svg: on an area chart a
    // dropped pin changes the stack order, and onHighlight restacks with a draw of its own.
    life.finishRedraw(
      refit == null ? fireRender : () => {},
      dropped ? () => onHighlight(carriedActive) : null,
      // life.legend, not legendHandle: that restack may have replaced the legend again.
      () => { if (carried?.focus) life.legend?.focus(carried.focus); },
    );
    if (refit == null || life.disposed) return;
    height = refit;
    life.invalidate();
    refitting = true;
    try {
      draw(outerWidth, legendPos, renderPhase);
    } finally {
      refitting = false;
    }
  };

  // Initial draw: we don't know the series count yet, so render first to get legendItems,
  // then resolve legendPosition from the result. Use initialWidth or a fallback for the
  // very first render (before the ResizeObserver fires).
  const initialCardWidth = card.clientWidth || initialWidth || 720;
  // Quick pre-render to detect series count (width doesn't matter for position resolution). Its
  // SVG is discarded (never mounted), so `afterRender` is stripped from the hooks passed here —
  // else a real mount would fire a mutating, possibly side-effecting hook twice: once uselessly
  // on this throwaway probe, once more on the real draw() below. Every other hook is a pure
  // formatter, unaffected by running against output nobody sees.
  // Re-run on a filtering reselect, whose legend rows can differ (the selections, as draw() passes
  // them).
  let prelimLegendItems: NonNullable<ReturnType<typeof renderChart>["legendItems"]> = [];
  let prelimShapeRows = 0;
  const warnOnce = createWarnOnce();
  const probeLegend = (): void => {
    prelimLegendItems = [];
    prelimShapeRows = 0;
    try {
      const prelimHooks = opts.hooks?.afterRender ? { ...opts.hooks, afterRender: undefined } : opts.hooks;
      // The accent too, as draw() passes it: without it a single series is painted its base colour,
      // which under a texture can be one the engine cannot read (validation accepts it wherever the
      // accent is always painted over it), and the throw would leave the legend placed with no rows.
      const prelimAccent = currentAccent();
      const prelim = renderChart(spec, rows, {
        width: initialCardWidth,
        height,
        tickPlates: true,
        ...(heightFromModel ? { heightFromModel: true } : {}),
        hooks: prelimHooks,
        ...(prelimAccent ? { accentColor: prelimAccent } : {}),
        ...(filters ? { selections } : {}),
        ...palette,
      });
      prelimLegendItems = screenLegendItems(spec, prelim.legendItems) ?? [];
      prelimShapeRows = prelim.shapeLegendItems?.length ?? 0;
    } catch {
      // Ignore — draw() will surface the error.
    }
  };
  probeLegend();
  // The spec's legend position on a card `cardW` wide, by the export's rule (legendInRightColumn):
  // "right" only for a legend with rows to show. A legend with none — a single series,
  // `series_legend: false` with no other rows, a treemap's flat data — reserves no column, so the
  // plot takes the card's full width, as in the PNG. Legend rows do not depend on the chart's width
  // (pinned per row source in test/right-legend-no-rows.test.ts), so the probe's rows hold at
  // every width — except a timeline's: a resize can switch its
  // orientation, and with it whether drawn lanes replace the rows, so it is asked at the width the
  // column would leave.
  const specPos = (cardW: number): "top" | "right" => {
    if (spec.chartType !== "timeline") {
      return legendInRightColumn(spec, prelimLegendItems, prelimShapeRows, drawnRows()) ? "right" : "top";
    }
    // A timeline's position never depends on its row count (only a stacked chart's does), so this
    // check is cheap and skips the orientation layout for every timeline that is not "right".
    if (resolveLegendPosition(spec, 0, rows) !== "right") return "top";
    const orientation = resolveTimelineOrientation(spec, rows, chartTarget(cardW, "right"));
    return timelineLegendRowCount(spec, rows, orientation) > 0 ? "right" : "top";
  };
  // Fall back to top if the card is too narrow for the right-legend column.
  const posAt = (cardW: number): "top" | "right" => {
    const pos = specPos(cardW);
    if (pos === "right" && cardW < LEGEND_RIGHT_MIN_CARD_WIDTH) {
      return "top";
    }
    return pos;
  };
  const resolvedPos = (): "top" | "right" => posAt(card.clientWidth || initialWidth || 720);

  // Single persistent scrollLeft → translateX for the sticky y-axis overlay.
  let scrollRaf: number | null = null;
  const onScroll = (): void => {
    if (scrollRaf !== null) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      if (currentOverlay) currentOverlay.style.transform = `translateX(${canvasScroll.scrollLeft}px)`;
    });
  };
  canvasScroll.addEventListener("scroll", onScroll);

  // ChartHandle. `emit`: the drive tells the coordinated cursor too, which on a band chart in pills
  // hover mode is what draws the highlight (the plan's `onResolve` above). The drive keeps its own
  // drawn state, so a clear with nothing drawn does nothing.
  const clearHover = (): void => {
    hoverDrive?.clear({ emit: true });
  };
  const setHover = (target: number | string | null, o: SetHoverOptions = {}): void => {
    if (life.disposed) return;
    clearHover();
    if (target == null) return;
    hoverDrive?.show(target, { card: o.card === true, emit: true });
  };

  return {
    attach: () => { shell.insertBody(canvasScroll); },
    detach: () => {
      clearHover();
      hoverDrive = null;
      currentOverlay?._ro?.disconnect();
      currentOverlay?.remove();
      currentOverlay = null;
      legendDom.dropRightColumn();
      canvasScroll.remove();
      currentLegendPos = null;
    },
    // The first draw is at the card's width when it has one (the initial card width), as is a
    // width-driven redraw, with the legend where that width puts it.
    draw: (width, phase) => { draw(width, posAt(width), phase); },
    rowsChanged: () => {
      // Under `cardHeight` the fitted height stays: the card, not the rows, sets it.
      if (cardHeight == null) height = measureHeight();
      probeLegend();
      restack.reset();
    },
    reselect: (refiltered, width) => {
      const pos = (): "top" | "right" => (width != null ? posAt(width) : resolvedPos());
      draw(width ?? (card.clientWidth || lastOuterWidth || initialCardWidth), refiltered ? pos() : currentLegendPos ?? pos(), "reselect");
    },
    setHover,
    clearHover,
    teardown: () => {
      if (scrollRaf !== null) cancelAnimationFrame(scrollRaf);
      canvasScroll.removeEventListener("scroll", onScroll);
      currentOverlay?._ro?.disconnect();
    },
  };
}
