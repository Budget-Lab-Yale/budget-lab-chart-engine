// A live card's control row: the explorer `controls` and the `annotation_toggles` checkboxes, between
// the subtitle and the plot. Screen only: the PNG export draws no controls, only what they select
// (buildExportSvg applies the same ViewState). Each kind of control draws itself into the row
// (controls-ui.ts, toggles-ui.ts) and reports a change through `setState`.
import type { ChartSpec } from "../../spec/types.js";
import type { ViewState } from "../../spec/view-state.js";
import type { TidyRow } from "../../data/index.js";
import { mountControlsUi } from "./controls-ui.js";
import { mountTogglesUi } from "./toggles-ui.js";

/** What a control row's widgets are handed. */
export interface ControlRowCtx {
  /** The host's spec, before the view state is applied. */
  spec: ChartSpec;
  /** The host's rows, before the view state is applied. */
  rows: TidyRow[];
  /** The mount's one view state. Read it; change it only through `setState`. */
  state: ViewState;
  /** Merge `patch` into `state` and redraw the card under it, reporting onRender with phase
   *  "reselect". `controls`, `toggles` and `selections` merge id by id (`selections` into the title
   *  selectors' object, whose widgets keep their own labels); `seriesColors` replaces the whole map.
   *  Called while the row is being built, it only updates `state`, and the card first draws under
   *  it. A no-op once the mount is torn down. */
  setState(patch: Partial<ViewState>): void;
  doc: Document;
  /** Register a callback run once when the mount is torn down (a widget's listeners and timers). */
  onDispose(fn: () => void): void;
}

/** Append the control row to `card` and draw its widgets: the controls, then the toggles. Returns the
 *  row, or null (and appends nothing) when the spec has neither `controls` nor `annotation_toggles`. */
export function buildControlRow(card: HTMLElement, ctx: ControlRowCtx): HTMLElement | null {
  const { spec, doc } = ctx;
  if (!spec.controls?.length && !spec.annotation_toggles?.length) return null;
  const row = doc.createElement("div");
  row.className = "figure-controls";
  card.appendChild(row);
  mountControlsUi(row, ctx);
  mountTogglesUi(row, ctx);
  return row;
}
