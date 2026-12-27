// A category scale as the render draws it, for px geometry worked out before the render.
import { Plot } from "./vendor";

export interface DrawnBand {
  apply: (v: unknown) => number | undefined;
  bandwidth?: number;
  step?: number;
  paddingInner?: number;
}

/** Plot rounds a band or point scale to whole px when flooring its step loses at most this many px in
 *  all (its autoScaleRound), but only when it draws: `Plot.scale` alone never does. */
const ROUND_LOSS_MAX = 30;

/** The band (or `type: "point"`) scale Plot draws for these options over `range`: its step and offset
 *  whole px where Plot rounds them. `round` in the options wins, as it does in Plot. */
export function drawnBand(opts: Record<string, unknown>, range: readonly [number, number]): DrawnBand {
  const at = (extra: Record<string, unknown>): DrawnBand => Plot.scale({ x: { type: "band", ...opts, ...extra, range } }) as DrawnBand;
  const plain = at({});
  if (opts.round !== undefined) return plain;
  const step = plain.step ?? 0;
  // A point scale's categories stand a step apart, with no inner padding to its name: 1.
  const steps = ((opts.domain as unknown[] | undefined)?.length ?? 0) - (plain.paddingInner ?? 1);
  return (step - Math.floor(step)) * steps <= ROUND_LOSS_MAX ? at({ round: true }) : plain;
}
