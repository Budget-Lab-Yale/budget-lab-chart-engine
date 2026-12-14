// The live card's shell: everything a mount keeps for its whole life whatever body it draws, shared by
// mountChart, mountFigure and the horizontal-panes controller (render-live.ts, live/hpanes-controller.ts).
// It holds the card, its lifecycle, the header with its title selectors (built once, never rebuilt by a
// redraw), the legend slot, the y-axis title, the note/source/download footer, the width observer and
// the onRender reporting, and the mount's one view state with the control row that changes it. A body
// (live/chart-body.ts, live/grid-body.ts) draws between the y-axis title and the footer. Moved from
// render-live.ts.
import type { ChartSpec } from "../../spec/types.js";
import type { HoverCtx } from "../../spec/hooks.js";
import { ownValue } from "../../spec/own-key.js";
import { resolveSelections } from "../../spec/title.js";
import { applyViewState, defaultViewState, type ViewState } from "../../spec/view-state.js";
import { liveControlTitle, titleMenus } from "../../spec/controls.js";
import { renderSourceLine } from "../source-line.js";
import { LiveLifecycle } from "./lifecycle.js";
import { buildFigureHeader, setHeaderSubtitle, type SelectorChange } from "./title-select.js";
import { buildDownloadActions } from "./downloads.js";
import { buildControlRow, type ControlRow } from "./control-row.js";
import { titleMenuWiring } from "./controls-ui.js";
import { emptyPickerMessage } from "../../spec/controls.js";
import { csvHeaderLine } from "../../data/csv-browser.js";
import { appendAxisTitleEl } from "./axis-chrome.js";
import { readPlotGeometry } from "./plot-geometry.js";
import type { MountOptions, RenderCtx } from "../render-live.js";

/** Reports `onRender` (and `tbl-render`) for a mount's committed draws. */
export interface RenderReporter {
  /** What `svg`'s RenderCtx carries beside its geometry: its pane's facet value (a figure pane only),
   *  its x parser, and the chart type it was drawn as. */
  register(svg: SVGSVGElement, info: { facet?: string; xParse?: (v: string) => number; chartType: ChartSpec["chartType"] }): void;
  /** onRender for one committed draw: once per svg it put on screen, by index (an undefined slot is
   *  skipped). A "mount" call is deferred and re-targeted (LiveLifecycle.deferMountRender); the others
   *  notify at once, and stop if a consumer tore the mount down from an earlier svg's call. */
  fire(phase: RenderCtx["phase"], svgs: ReadonlyArray<SVGSVGElement | undefined>): void;
}

function createRenderReporter(
  life: LiveLifecycle<string>,
  getOnRender: () => MountOptions["onRender"],
  chartType: ChartSpec["chartType"],
): RenderReporter {
  // Read back for the svg each call reports, which for the deferred "mount" call can be a later
  // draw's (see mountChart's dispatch comment in chart-body.ts).
  const infoOf = new WeakMap<SVGSVGElement, { facet?: string; xParse?: (v: string) => number; chartType: ChartSpec["chartType"] }>();
  const extra = (s: SVGSVGElement) => {
    const info = infoOf.get(s);
    return {
      ...(info?.facet != null ? { facet: info.facet } : {}),
      ...readPlotGeometry(s, info?.chartType ?? chartType, info?.xParse),
    };
  };
  return {
    register: (svg, info) => { infoOf.set(svg, info); },
    fire: (phase, svgs) => {
      svgs.forEach((svg, i) => {
        if (!svg) return;
        if (phase === "mount") {
          life.deferMountRender(i, getOnRender, extra);
        } else if (!life.disposed) { // a consumer may tear down from an earlier svg's onRender
          life.notify("tbl-render", { svg, phase, ...extra(svg) }, getOnRender());
        }
      });
      // A synchronous redraw can land before those microtasks run and put MORE svgs on screen (the
      // horizontal-panes controller swapping one chart for its panes): queued after them, this gives
      // each slot past this draw's its own deferred "mount" too, so every svg on screen then is
      // reported once. A redraw with the same number of svgs or fewer queues nothing more.
      if (phase === "mount") {
        const scheduled = svgs.length;
        queueMicrotask(() => {
          for (let i = scheduled; i < life.svgCount; i++) life.deferMountRender(i, getOnRender, extra);
        });
      }
    },
  };
}

/** The Data/Image buttons below a chart or figure card, less any MountOptions.screenChrome turns off
 *  (`data`, `image`), or undefined when it turns off both (`downloads`, or `data` and `image`).
 *  Built from the host's spec and rows with the live `view`, so the Image button exports what the
 *  card draws (buildExportSvg applies the view itself), whatever body the live card shows. The Data button serves `downloadRows` when given, else the rows `drawnRows` returns. */
function buildCardActions(
  doc: Document,
  opts: MountOptions,
  view: ViewState,
  drawnRows: () => MountOptions["rows"] | string,
): HTMLElement | undefined {
  const { spec, rows, screenChrome: show = {} } = opts;
  return show.downloads === false || (show.data === false && show.image === false)
    ? undefined
    : buildDownloadActions(doc, spec, rows, opts.downloadName, view, opts.hooks, opts.downloadRows ?? drawnRows, show);
}

/** The note + source line below a chart or figure card, holding `actions`, from `shown` (the spec
 *  drawn), less any part MountOptions.screenChrome turns off: its `.figure-meta`, not yet in the
 *  card, or null when it has nothing to draw. */
function buildCardFooter(
  doc: Document,
  opts: MountOptions,
  shown: ChartSpec,
  actions: HTMLElement | undefined,
): HTMLElement | null {
  const show = opts.screenChrome ?? {};
  const holder = doc.createElement("div");
  renderSourceLine(holder, {
    note: show.note === false ? undefined : shown.note,
    source: show.source === false ? undefined : shown.source,
    actions,
  });
  return holder.firstElementChild as HTMLElement | null;
}

/** A key for what applyViewState reads from `view`: the controls, the toggles and the series colours,
 *  each map in key order. Not the title-selector `selections`, which the body and the header apply
 *  (filterRowsBySelections, the accent, the title's widgets), so a selector change keeps the body
 *  and its legend pins. */
function viewKey(view: ViewState): string {
  const sorted = (m: Record<string, unknown> | undefined): unknown =>
    m ? Object.keys(m).sort().map((k) => [k, m[k]]) : null;
  return JSON.stringify([sorted(view.controls), sorted(view.toggles), sorted(view.seriesColors)]);
}

/** JSON of `m` with its keys in order, for comparing two series-colour maps. */
function mapKey(m: Record<string, string> | undefined): string {
  return JSON.stringify(m ? Object.keys(m).sort().map((k) => [k, m[k]]) : null);
}

/** True when a title-selector change moves the rows drawn: the selector filters (`column`) and its
 *  value actually changed. A selector without `column`, or the active option picked again, leaves
 *  the rows (and the legend pins) as they were. */
export function changesRows(spec: ChartSpec, change: SelectorChange): boolean {
  return change.changed && ownValue(spec.title_selectors, change.id)?.column != null;
}

/** A mounted card's shell (see the module comment). */
export interface CardShell {
  doc: Document;
  card: HTMLElement;
  /** Commit key: a string naming the body and what it was drawn at. */
  life: LiveLifecycle<string>;
  /** onHover: the host callback then the bubbling `tbl-hover` event, from whatever a hover resolved. */
  hoverNotifier: (ctx: HoverCtx | null) => void;
  /** The mount's ONE selections object, mutated in place by the header's selectors. */
  selections: Record<string, string>;
  /** The mount's ONE view state: `selections` is the object above, and the control row's widgets
   *  change the rest through their `setState`. The Image button exports it (`view`). */
  view: ViewState;
  /** `opts` with the spec and rows applyViewState draws under `view`: `opts` itself when it leaves
   *  both as given. The same object for as long as the controls, toggles and series colours are
   *  unchanged (viewKey), so a body built from it is replaced only when they move. */
  viewOpts(): MountOptions;
  /** Called after a control row's `setState` updated `view` (not after a title-selector change,
   *  which is `onSelectorChange`), once the header and footer show the new spec's text. Assigned by
   *  the mount: it redraws with phase "reselect". */
  onViewChange: (() => void) | undefined;
  legendSlot: HTMLElement;
  reporter: RenderReporter;
  /** Called on a title-selector change, after the header has updated `selections`. Assigned by the
   *  mount once its body can redraw. */
  onSelectorChange: ((change: SelectorChange) => void) | undefined;
  /** Put a body node in its place: after the header, legend slot and y-axis title, before the footer. */
  insertBody(node: Node): void;
  /** Redraw on a change of the card's width (ResizeObserver, one per animation frame; none without
   *  one, as in jsdom). A hidden card (width 0) waits for its first non-zero width. */
  observeWidth(onWidth: (width: number) => void): void;
  /** The teardown's last steps: stop observing the width (and run the control row's `onDispose`
   *  callbacks), then close the title selectors. */
  stopObserving(): void;
  closeTitleSelectors(): void;
}

/** Build the card shell for `opts` and append it to `container`. `className` is the card's class. */
export function createCardShell(container: HTMLElement, opts: MountOptions, className: string): CardShell {
  const { spec } = opts;
  const doc = container.ownerDocument;
  const card = doc.createElement("div");
  card.className = className;

  // onHover: forwarded into every primary hover a body wires as its own notifier — see
  // BandCrosshairOptions.onHover. Fires the host callback then the bubbling `tbl-hover` event,
  // from whatever the hover already resolved (never re-derived here).
  // Its disposed flag is set by the returned teardown and checked by the deferred "mount" onRender
  // dispatch — a synchronous mount-then-teardown (React StrictMode's dev double-invoke, or any
  // fast unmount) would otherwise fire onRender for a chart that has already been disposed.
  // "Disposed" is a logical contract state, not DOM detachment: teardown disconnects observers and
  // listeners but never removes the card from its container, so the svg the consumer would be
  // handed is still sitting exactly where it was mounted — the problem is that its owner considers
  // it torn down.
  const life = new LiveLifecycle<string>(card);
  const hoverNotifier = life.hoverNotifier(opts.onHover);
  const reporter = createRenderReporter(life, () => opts.onRender, spec.chartType);

  // Inline title selectors: the mount owns ONE selections object for its whole life. The
  // header's widget change handler mutates it in place, so the PNG download (below) and any
  // later reads see the live state; the header itself is never rebuilt by a redraw, so the control +
  // its state survive the engine's own re-renders. Only a control row change that moves the title or
  // subtitle text rebuilds it (refreshChrome), and its selectors read this same object.
  const selections = resolveSelections(spec, opts.selections);
  const view: ViewState = { ...defaultViewState(spec), selections };
  // viewOpts' last result and the viewKey it was computed for.
  let applied: { key: string; opts: MountOptions } | undefined;
  const shell: CardShell = {
    doc,
    card,
    life,
    hoverNotifier,
    selections,
    view,
    viewOpts: () => {
      const key = viewKey(view);
      if (applied?.key === key) return applied.opts;
      const drawn = applyViewState(opts.spec, opts.rows, view);
      const next = drawn.spec === opts.spec && drawn.rows === opts.rows ? opts : { ...opts, spec: drawn.spec, rows: drawn.rows };
      applied = { key, opts: next };
      return next;
    },
    onViewChange: undefined,
    legendSlot: doc.createElement("div"),
    reporter,
    onSelectorChange: undefined,
    insertBody: () => {},
    observeWidth: () => {},
    stopObserving: () => {},
    closeTitleSelectors: () => {},
  };

  // The header's title and subtitle, and the footer's note and source, are those of the spec drawn
  // (applyViewState's, `shown`), as the PNG export prints them: a control can patch them, or put its
  // pick in the title. A control row change that moves them rebuilds that part (refreshChrome).
  let shown = shell.viewOpts().spec;
  // Until the footer is in the card, a setState only updates `view`; the card catches up below.
  let ready = false;

  // Menus placed in the title (`placement: "title"`): the header draws each at its `{id}` token, so
  // its title is the one with those tokens left in (liveControlTitle), not the drawn spec's, where
  // they print the pick. A pick sets the state as a row menu's does, then redraws the row's range
  // and series picker (control row's afterMenuPick).
  const hasTitleMenus = titleMenus(spec).length > 0;
  const headerTitle = (s: ChartSpec): string | undefined =>
    hasTitleMenus ? liveControlTitle(spec, opts.rows, view) : s.title;
  let controlRow: ControlRow | undefined;
  const pickTitleMenu = (id: string, option: string): void => {
    setState({ controls: { [id]: option } });
    controlRow?.afterMenuPick();
  };
  // Where the focus is going as it leaves a header control (a focusout's relatedTarget), until it
  // lands: a combobox commits as the focus leaves it, and a rebuild of the header then must hand the
  // focus to the new header's counterpart of where it was going (refreshChrome).
  let focusLeavingTo: Element | null = null;

  // Header: eyebrow above a title row (title left, logo baseline-aligned top-right); subtitle
  // below (live/title-select.ts). Appended to the card; returns the header element. No logo when
  // MountOptions.screenChrome.logo or the spec's chrome.logo is false (live only: the export keeps it).
  const buildHeader = (s: ChartSpec): Element => {
    const menus = hasTitleMenus ? titleMenuWiring(spec, view, pickTitleMenu) : undefined;
    shell.closeTitleSelectors = buildFigureHeader(
      card, doc, hasTitleMenus ? { ...s, title: headerTitle(s) } : s, opts.eyebrow,
      s.title_selectors || menus
        ? {
            selectors: s.title_selectors ?? {},
            selections,
            onSelect: opts.onSelect,
            seriesColors: s.series_colors,
            afterChange: (change) => shell.onSelectorChange?.(change),
            isDisposed: life.isDisposed,
            ...(menus ? { menus } : {}),
          }
        : undefined,
      opts.screenChrome?.logo !== false && s.chrome?.logo !== false,
    );
    const built = card.lastElementChild!;
    if (menus) {
      built.addEventListener("focusout", (e) => { focusLeavingTo = (e as FocusEvent).relatedTarget as Element | null; }, true);
      built.addEventListener("focusin", () => { focusLeavingTo = null; }, true);
    }
    return built;
  };
  let header = buildHeader(shown);
  let shownTitle = headerTitle(shown);

  // The footer: the note, the source and the download buttons, built once and moved into each
  // rebuilt footer. A body goes before the footer (null when it has none: at the card's end). Built
  // after the control row, whose widgets may set the state as they are drawn.
  // With no series picked (spec/controls.ts emptyPickerMessage) the rows drawn set only the axes:
  // the Data button then serves the header line alone.
  const actions = buildCardActions(doc, opts, view, () => {
    const drawn = shell.viewOpts();
    return emptyPickerMessage(drawn.spec) ? csvHeaderLine(drawn.rows) : drawn.rows;
  });
  let footer: HTMLElement | null = null;

  /** The control row's `setState` (control-row.ts ControlRowCtx), which a title menu's pick calls too. */
  function setState(patch: Partial<ViewState>): void {
    if (life.disposed) return;
    if (patch.selections) Object.assign(selections, patch.selections);
    if (patch.controls) view.controls = { ...view.controls, ...patch.controls };
    if (patch.toggles) view.toggles = { ...view.toggles, ...patch.toggles };
    if (patch.seriesColors) view.seriesColors = patch.seriesColors;
    if (!ready) return;
    refreshChrome();
    shell.onViewChange?.();
  }

  /** Bring the header and, once it is built, the footer to the spec drawn under the new state. A
   *  change of the title or of the series colours its selector labels take rebuilds the header; a
   *  change of the subtitle alone rewrites the subtitle in place, leaving the title's widgets (and a
   *  focus or press in one) alone. A rebuild gives the focus, if it was in the old header or going
   *  to it, to the control at the same place in the new one. */
  const refreshChrome = (): void => {
    const next = shell.viewOpts().spec;
    const nextTitle = headerTitle(next);
    if (nextTitle !== shownTitle || mapKey(next.series_colors) !== mapKey(shown.series_colors)) {
      const old = header;
      const controls = (h: Element): HTMLElement[] => [...h.querySelectorAll<HTMLElement>("input, button")];
      const target = focusLeavingTo && old.contains(focusLeavingTo) ? focusLeavingTo : doc.activeElement;
      const at = target && old.contains(target) ? controls(old).indexOf(target as HTMLElement) : -1;
      focusLeavingTo = null;
      shell.closeTitleSelectors();
      header = buildHeader(next);
      card.replaceChild(header, old);
      if (at >= 0) controls(header)[at]?.focus();
    } else if (next.subtitle !== shown.subtitle) {
      setHeaderSubtitle(header, doc, next.subtitle);
    }
    shownTitle = nextTitle;
    if (ready && (next.note !== shown.note || next.source !== shown.source)) {
      const old = footer;
      footer = buildCardFooter(doc, opts, next, actions);
      if (old && footer) card.replaceChild(footer, old);
      else if (old) old.remove();
      else if (footer) card.appendChild(footer);
    }
    shown = next;
  };

  // The control row, after the subtitle and before the legend and plot (control-row.ts). A patch's
  // `selections`, `controls` and `toggles` merge per id; its `seriesColors` replaces the map whole.
  // `selections` merge into the one selections object, so the header's selectors and the export keep
  // reading it; the selector widgets' own labels are theirs to change.
  const controlDisposers: Array<() => void> = [];
  controlRow = buildControlRow(card, {
    spec,
    rows: opts.rows,
    state: view,
    doc,
    onDispose: (fn) => { controlDisposers.push(fn); },
    setState,
  });
  // A widget may have set the state while the row was drawn: the header follows it now, the footer
  // is built from it below.
  refreshChrome();

  // Legend slot above the body (a single chart's top legend, a figure's legend).
  shell.legendSlot.className = "figure-legend-slot";
  card.appendChild(shell.legendSlot);

  // Y-axis title: a horizontal caption just above the plot (left-aligned). Coexists with the units
  // subtitle.
  appendAxisTitleEl(card, doc, "figure-y-axis-title", spec.y_axis_title ?? null);

  footer = buildCardFooter(doc, opts, shown, actions);
  if (footer) card.appendChild(footer);
  ready = true;
  shell.insertBody = (node) => { card.insertBefore(node, footer); };

  container.appendChild(card);

  let resizeRaf: number | null = null;
  let ro: ResizeObserver | undefined;
  shell.observeWidth = (onWidth) => {
    // Guard for environments without ResizeObserver (e.g. jsdom): the initial draw still ran.
    if (typeof ResizeObserver === "undefined") return;
    ro = new ResizeObserver(() => {
      if (resizeRaf !== null) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        // A hidden card (a collapsed tab) reports 0: drawing then would render at the minimum width
        // and move a right legend to the top, only to undo both when shown. The observer fires
        // again on the first non-zero width.
        const w = card.clientWidth;
        if (w) onWidth(w);
      });
    });
    ro.observe(card);
  };
  shell.stopObserving = () => {
    ro?.disconnect();
    if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
    for (const fn of controlDisposers.splice(0)) fn();
  };
  return shell;
}
