// The values printed on the bars of a vertical grouped bar chart, one callout each. Where a bar is narrower than its
// value, the callout layout moves the value up past its neighbours, away from its bar. Behind the switch below, a chart
// with one such value leaves them all out and says so.
import { resolveAnnotations } from "../spec/annotations";
import type { ChartSpec, PointCallout } from "../spec/types";
import type { RenderOptions } from "./pane";

/** Whether a chart whose bars' values cannot all stand at their own bars leaves them all out. */
export const GROUPED_VALUES: { leaveOut: boolean } = { leaveOut: false };

/** A value that could not stand at its own bar. */
export interface StrayValue {
  text: string;
  cat: string;
  series: string;
  pane?: string;
}

const NUMBER = /^[+\-\u2212(]?\s*[^\s\d]{0,3}\d[\d,]*(\.\d+)?\s*\D{0,2}$/;

/** Whether a callout prints its bar's value where the engine places it, rather than a note or one placed by hand. */
export const isBarValue = (p: PointCallout): boolean =>
  p.series != null && p.dx == null && p.dy == null && p.position == null && (p.label.includes("{value}") || NUMBER.test(p.label.trim()));

const named = (stray: StrayValue[]): string => {
  const names = [...new Set(stray.map((v) => `${JSON.stringify(v.text)} of ${JSON.stringify(v.series)} at x ${JSON.stringify(v.cat)}${v.pane != null ? `, pane ${JSON.stringify(v.pane)}` : ""}`))];
  return `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
};

export const strayValuesWarning = (stray: StrayValue[]): string =>
  `annotations.points: not every value has room at its own bar (${named(stray)}), so the chart leaves out all the values on its bars. ` +
  `To fix it, draw fewer groups or series, show fewer decimals, or set a smaller fontSize`;

/** `render` as asked, or without the bars' values where `strayOf` what it drew names any. A hook may be called once for
 *  each thing it names, so a chart with hooks is laid out first with none, drawing nothing. */
export function withBarValues<T>(spec: ChartSpec, opts: RenderOptions, render: (spec: ChartSpec, opts: RenderOptions) => T, strayOf: (drawn: T) => StrayValue[], warned: (drawn: T, warning: string) => T): T {
  const own: RenderOptions = { ...opts, barValuesSettled: true };
  const points = resolveAnnotations(spec).points;
  if (spec.chartType !== "bar" || spec.orientation === "horizontal" || !points.some(isBarValue)) return render(spec, own);
  const hooked = Object.values(opts.hooks ?? {}).some((h) => h != null);
  // Notes are of the layout that is kept.
  const notes: string[] = [];
  const drawn = render(spec, hooked ? { ...own, hooks: undefined, measureOnly: () => {} } : opts.measureOnly ? { ...own, measureOnly: (w) => notes.push(w) } : own);
  const stray = strayOf(drawn);
  if (!stray.length) {
    if (hooked) return render(spec, own);
    for (const w of notes) opts.measureOnly?.(w);
    return drawn;
  }
  const without = { ...spec, annotations: { ...spec.annotations, points: points.filter((p) => !isBarValue(p)) } };
  return warned(render(without, own), strayValuesWarning(stray));
}
