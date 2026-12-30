// How one point callout's text is set: its size, and whether it has the white halo. Everything that measures or
// draws a callout reads both from here, so its room, clearance and leader are those of the text as printed.
import { CALLOUT_HALO_RIM, CALLOUT_ROW_H } from "./callout-placement";
import { TBL } from "./theme";
import type { PointCallout } from "../spec/types";

export interface CalloutFace {
  /** Font size, px. */
  size: number;
  /** Px its halo paints past the glyphs on each side: 0 with `halo: false`. */
  rim: number;
  /** The height (px) of one of its lines, as its leader measures them: the size plus 2. */
  row: number;
}

export const HOUSE_FACE: CalloutFace = { size: TBL.size.annotation, rim: CALLOUT_HALO_RIM, row: CALLOUT_ROW_H };

export function faceOf(p: Pick<PointCallout, "fontSize" | "halo">): CalloutFace {
  // Validation refuses a size that is not a positive number, but not every spec drawn has been through it.
  const size = Number.isFinite(p.fontSize) && p.fontSize! > 0 ? p.fontSize! : HOUSE_FACE.size;
  if (size === HOUSE_FACE.size && p.halo !== false) return HOUSE_FACE;
  return { size, rim: p.halo === false ? 0 : HOUSE_FACE.rim, row: size + HOUSE_FACE.row - HOUSE_FACE.size };
}
