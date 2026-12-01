// `series_groups` membership: the one place that decides which group a series belongs to. Read by
// the colour map (members take the group colour and no palette position), the line and point mark
// builders (members draw first) and the legend builder (members collapse into one row).
import type { ChartSpec } from "./types";
import { ownValue } from "./own-key";

/** A group's legend-row key. Validation rejects any DATA series key matching `GROUP_KEY_PATTERN`
 *  when `series_groups` is set (validateChartData), so a group row's key cannot equal a series row's. */
export const groupKey = (index: number): string => `group:${index}`;
export const GROUP_KEY_PATTERN = /^group:\d+$/;

/** Series → group index, for the members among `seriesNames` (in `seriesNames` order). An explicit
 *  list claims its members first; the `rest` group then takes every remaining series with no
 *  `series_colors` entry. Membership depends on the spec and the series' own key only, never on
 *  which other series are present, so every pane of a figure agrees with the figure legend. */
export function resolveSeriesGroups(spec: ChartSpec, seriesNames: readonly string[]): Map<string, number> {
  const groups = spec.series_groups;
  const out = new Map<string, number>();
  if (!groups?.length) return out;
  const listed = new Map<string, number>();
  groups.forEach((g, i) => {
    if (Array.isArray(g.series)) for (const s of g.series) if (!listed.has(s)) listed.set(s, i);
  });
  const rest = groups.findIndex((g) => g.series === "rest");
  for (const s of seriesNames) {
    const at = listed.get(s);
    if (at !== undefined) out.set(s, at);
    else if (rest >= 0 && ownValue(spec.series_colors, s) === undefined) out.set(s, rest);
  }
  return out;
}
