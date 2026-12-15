// The live body of a state map (`chartType: statemap`): the map re-drawn at the card's width, its
// colour-scale legend in the shell's legend slot, and its hover and keyboard wiring, the legend's
// linked hover included (statemap-hover.ts). The card shell (live/card-shell.ts) supplies the
// header, title selectors, control row, footer and downloads, as for every chart. A map has no axes, plot scales or series
// legend, so none of the single-chart body's machinery (live/chart-body.ts) applies.
import { filterRowsBySelections } from "../../spec/title.js";
import { drawStatemap, NO_DATA_LABEL } from "../marks/statemap.js";
import { attachStatemapHover } from "../statemap-hover.js";
import { scaleLegendHtml } from "../scale-legend.js";
import type { CardShell } from "./card-shell.js";
import type { LiveBody } from "./grid-body.js";
import type { MountOptions } from "../render-live.js";

/** The map's body. Its draw is skipped at a width it is drawn at already: a selector or control
 *  change invalidates the commit first (render-live.ts mountStatemap). */
export function createStatemapBody(shell: CardShell, opts: MountOptions): LiveBody {
  const { spec, rows } = opts;
  const { doc, life, hoverNotifier, selections, legendSlot } = shell;
  const tooltipContainer = opts.tooltipContainer ?? doc.body;

  const canvasScroll = doc.createElement("div");
  canvasScroll.className = "figure-canvas-scroll";
  const canvas = doc.createElement("div");
  canvas.className = "figure-canvas";
  canvasScroll.appendChild(canvas);

  const draw = (width: number, phase: "mount" | "resize" | "reselect"): void => {
    const key = `statemap:${width}`;
    if (life.isCommitted(key)) return;
    life.runDetaches();
    // A detach can end a hover, and a consumer may unmount from that onHover(null).
    if (life.disposed) return;
    let built;
    try {
      // The title selectors with `column` keep the rows of the year (or view) shown; the scale's
      // breaks come from those rows alone.
      built = drawStatemap(spec, filterRowsBySelections(spec, rows, selections), {
        width, medium: "html", hooks: opts.hooks, document: doc, selections,
      });
    } catch (e) {
      life.failDraw(canvas, e, () => legendSlot.replaceChildren());
      return;
    }
    // afterRender may have torn the mount down.
    if (life.disposed) return;
    life.commit(key);
    const { svg, model } = built;
    canvas.replaceChildren(svg);
    life.setSvgs([svg]);
    shell.reporter.register(svg, { chartType: spec.chartType });
    let legend: HTMLElement | undefined;
    if (spec.legend === false) legendSlot.replaceChildren();
    else {
      legend = scaleLegendHtml(model.scale, model.legendFormat, {
        doc, decimals: model.legendDecimals, maxWidth: width,
        ...(model.hasNoData ? { noData: NO_DATA_LABEL, noDataCount: model.states.filter((s) => s.noData).length } : {}),
      });
      legendSlot.replaceChildren(legend);
    }
    life.addDetach(attachStatemapHover(svg, {
      states: model.states,
      layout: model.layout,
      scale: model.scale,
      legend,
      showTooltip: spec.chrome?.tooltip !== false,
      tooltipContainer,
      onHover: hoverNotifier,
      tooltipHook: opts.hooks?.tooltip,
      tooltipHeader: opts.hooks?.tooltipHeader,
    }));
    life.finishRedraw(() => shell.reporter.fire(phase, [svg]), null, () => {});
  };

  return {
    attach: () => { shell.insertBody(canvasScroll); },
    detach: () => {
      canvasScroll.remove();
      legendSlot.replaceChildren();
    },
    draw,
    // A map has no cursor a host can drive (ChartHandle.setHover): both are no-ops, as on a treemap.
    setHover: () => {},
    clearHover: () => {},
    teardown: () => {},
  };
}
