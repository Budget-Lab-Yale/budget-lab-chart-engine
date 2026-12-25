// The dots a chart draws, for callouts: what a leader stops at and a label keeps off. Each mark builder
// lists its own, from the rows it hands its dot marks, so the list cannot name a dot that is not drawn or
// miss one that is.
import type { PreparedRow } from "./index";

export interface DrawnDot {
  x: Date | number | string;
  y: number;
  /** The row it stands for: drawn in that row's own symbol, at the chart's marker radius. */
  row?: PreparedRow;
  /** A plain circle of this radius (px) instead, its stroke included. */
  r?: number;
}

/** The dots of the rows a dot mark was given, on x field `xField`; `r` as in DrawnDot. */
export const dotsAt = (rows: readonly PreparedRow[], xField: string, r?: number): DrawnDot[] =>
  rows.flatMap((row) => {
    const x = (row as unknown as Record<string, unknown>)[xField] as DrawnDot["x"] | null | undefined;
    return x == null || !Number.isFinite(row._y) ? [] : [{ x, y: row._y as number, row, ...(r != null ? { r } : {}) }];
  });
