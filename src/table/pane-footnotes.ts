// The footnote lists of a multi-pane table: one per pane, drawn under that pane, and one
// figure-level list drawn after the last pane. The live figure (mountMultiPaneTable) and the PNG
// export (buildMultiPaneExportSvg) both draw from this, so they list the same notes in the same
// places.
import type { TableSpec } from "../spec/table-types";
import { ownValue } from "../spec/own-key";

export type FootnoteEntry = { marker: string; text: string };

/** `perPane`: for each of `paneValues` (the panes drawn, in draw order) whose `footnotes` value is
 *  a map, that map's notes; a pane without one has no entry. `figure`: the plain `"text"` entries,
 *  in spec order. A map keyed by a value that is not a drawn pane is listed nowhere. */
export function paneFootnoteLists(
  spec: TableSpec,
  paneValues: string[],
): { perPane: Map<string, FootnoteEntry[]>; figure: FootnoteEntry[] } {
  const fn = spec.footnotes ?? {};
  const figure: FootnoteEntry[] = [];
  for (const [marker, text] of Object.entries(fn)) if (typeof text === "string") figure.push({ marker, text });
  const perPane = new Map<string, FootnoteEntry[]>();
  for (const v of paneValues) {
    const own = ownValue(fn, v);
    if (own == null || typeof own !== "object") continue;
    const list = Object.entries(own).map(([marker, text]) => ({ marker, text }));
    if (list.length > 0) perPane.set(v, list);
  }
  return { perPane, figure };
}
