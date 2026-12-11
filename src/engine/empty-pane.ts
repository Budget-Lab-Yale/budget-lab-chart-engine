// A series picker with no picks (spec/controls.ts applyControls, emptyPickerMessage): the pane keeps
// the axes and frame its rows (the `default` picks') would draw, draws none of their marks, keys and
// hovers nothing, and shows a message centred in the plot. Built in the render, so the live card and
// the PNG export (which both render the spec applyViewState returns) draw the same thing.
import type { ChartSpec } from "../spec/types";
import type { TidyRow } from "../data/index";
import { resolveColumns } from "../spec/columns";
import { withoutEmptyPicker } from "../spec/controls";
import type { PaneResult, RenderOptions } from "./pane";
import { TBL } from "./theme";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The class of the message's `<text>`. */
export const EMPTY_MESSAGE_CLASS = "figure-empty-message";

/** The pane of `spec` (marked empty) over `rows`: a probe render of the rows fixes the value axis,
 *  then the rows are drawn with every value blank on that axis, so the x-axis, the value axis and
 *  the frame are the probe's and no mark is drawn. `render` is renderPane (passed in: pane.ts
 *  imports this module). The result names no series and holds no rows, so the legend keys none and
 *  the hover finds none. */
export function renderEmptyPane(
  spec: ChartSpec,
  rows: TidyRow[],
  opts: RenderOptions,
  classNameSuffix: string | undefined,
  message: string,
  render: (spec: ChartSpec, rows: TidyRow[], opts: RenderOptions, classNameSuffix?: string) => PaneResult,
): PaneResult {
  const plain = withoutEmptyPicker(spec);
  const probe = render(plain, rows, { ...opts, hooks: undefined }, classNameSuffix);
  const cols = resolveColumns(plain, rows);
  // Every cell a mark reads its value from: the value column, confidence-band bounds, and the
  // columns `overlays` fit.
  const valueCols = new Set<string>([
    cols.value,
    ...(plain.confidence_bands ?? []).flatMap((b) => [b.lower, b.upper]),
    ...(plain.overlays ?? []).map((o) => o.column).filter((c): c is string => !!c),
  ]);
  const blank = rows.map((r) => {
    const out = { ...r };
    for (const c of valueCols) if (Object.hasOwn(out, c)) out[c] = "";
    return out;
  });
  // No labels: a stack would print a 0 net over every blank category, a bar its value label.
  const quiet: ChartSpec = {
    ...plain,
    ...(plain.valueLabels ? { valueLabels: { ...plain.valueLabels, show: false } } : {}),
    ...(plain.chartType === "stacked" ? { barStack: { ...plain.barStack, netDisplay: "none" as const } } : {}),
  };
  const pane = render(quiet, blank, { ...opts, yDomain: opts.yDomain ?? probe.yDomain }, classNameSuffix);
  // A blank value still leaves some marks behind (a bar of height 0): no series mark stays.
  for (const el of Array.from(pane.svg.querySelectorAll("[data-series]"))) el.remove();
  drawMessage(pane.svg, message);
  return { ...pane, seriesNames: [], dataInScope: [], overlayTooltips: [] };
}

/** `message` as a `<text>` at the centre of the plot frame (the x and y scales' ranges), else of the
 *  SVG. Presentation attributes, not CSS, so the PNG export rasterises it as the page shows it. */
function drawMessage(svg: SVGSVGElement, message: string): void {
  const doc = svg.ownerDocument;
  const scaled = svg as unknown as { scale?: (name: string) => { range?: number[] } | undefined };
  const mid = (name: string, size: number): number => {
    const range = scaled.scale?.(name)?.range;
    return range && range.length >= 2 ? (range[0]! + range[range.length - 1]!) / 2 : size / 2;
  };
  const width = Number(svg.getAttribute("width")) || 0;
  const height = Number(svg.getAttribute("height")) || 0;
  const text = doc.createElementNS(SVG_NS, "text");
  text.setAttribute("class", EMPTY_MESSAGE_CLASS);
  text.setAttribute("x", String(mid("x", width)));
  text.setAttribute("y", String(mid("y", height)));
  text.setAttribute("dy", "0.35em");
  text.setAttribute("text-anchor", "middle");
  text.setAttribute("font-family", TBL.font);
  text.setAttribute("font-size", "14");
  text.setAttribute("fill", TBL.color.muted);
  text.textContent = message;
  svg.appendChild(text);
}
