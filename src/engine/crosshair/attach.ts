// The pieces every hover attach function shares: its detach handle, its listener wiring, the hit
// rect it listens on, the card placement, and the default value format.
import type { CROSSHAIR_HIT_CLASSES } from "../hover-classes";

/** What every hover attach returns (treemap-hover's too): undo the attachment. It removes the
 *  attachment's listeners, hides the shared card only if this attachment is the one showing it, and
 *  ends a hover in progress (`onResolve(null)`, and `onHover(null)` where wired) so a consumer
 *  learns the hover is over. The card lives outside the svg, so a redraw or unmount under a still
 *  pointer would otherwise strand it: the hit rect's pointerleave never fires once its svg is gone.
 *  render-live calls every handle before each redraw and on teardown. */
export type HoverDetach = () => void;

export const NO_DETACH: HoverDetach = () => {};

/** Add each listener to `target`; returns the function that removes them again. */
export function listen(target: EventTarget, listeners: Record<string, EventListener>): () => void {
  for (const [type, fn] of Object.entries(listeners)) target.addEventListener(type, fn);
  return () => {
    for (const [type, fn] of Object.entries(listeners)) target.removeEventListener(type, fn);
  };
}

/** The detach of a pointer-tracking hover attach (crosshair, band, histogram, categorical line):
 *  `stop` its listeners (and mark it detached, where it keeps that flag), then end a hover in
 *  progress (`hide(true)` releases the card and reports the end) or, with none, take down a
 *  programmatic one silently (`endDriven`) and release the card. */
export function pointerHoverDetach(
  stop: () => void,
  isActive: () => boolean,
  hide: (detaching: boolean) => void,
  card: { release: () => void },
  endDriven?: () => void,
): HoverDetach {
  return () => {
    stop();
    if (isActive()) hide(true);
    else {
      endDriven?.();
      card.release();
    }
  };
}

/** A hover drawn from outside (render-live's `ChartHandle.setHover`) rather than by the pointer. It
 *  never reports to the host: no `onHover`, and no card hook runs unless `card` asks for the card. */
export interface HoverDrive {
  /** The key `target` resolves to on this frame — the snapped x, the category, or the centre of the
   *  histogram bin holding it (`[x0, x1)`, the last bin closed) — or null where it resolves nothing:
   *  outside the axis domain or every bin, past a pinned x bound, a category not drawn, a value that
   *  does not parse. */
  resolve(target: number | string): number | string | null;
  /** Draw the hover at `target` as the pointer there would, without `onHover`. `card`: show the card
   *  too, where the pointer would show one. `emit`: send the key to `onResolve` (the coordinated
   *  cursor). Returns the key, or null when `target` resolves nothing and nothing was drawn. */
  show(target: number | string, o: { card: boolean; emit: boolean }): number | string | null;
  /** Take down what `show` drew (the card only if this hover owns it); `emit` sends `onResolve(null)`. */
  clear(o: { emit: boolean }): void;
}

/** A primary hover's detach handle, carrying its `HoverDrive` when the hover is one a host can drive
 *  (crosshair, band, categorical line, histogram). Point and treemap hovers carry none. */
export type DrivableDetach = HoverDetach & { drive?: HoverDrive };

export function withDrive(detach: HoverDetach, drive: HoverDrive): DrivableDetach {
  return Object.assign(detach, { drive });
}

/** A host's x target as this frame's data x, or null: a number as given, a string through the axis'
 *  own parser. The temporal and quarterly parsers throw on a malformed value; to a host that is a
 *  target resolving nothing, so it reads as null rather than reaching the caller. */
export function targetX(target: number | string, xParse: (v: string) => number): number | null {
  if (typeof target === "number") return Number.isFinite(target) ? target : null;
  if (target.trim() === "") return null;
  try {
    const x = xParse(target);
    return Number.isFinite(x) ? x : null;
  } catch {
    return null;
  }
}

/** Where a programmatic hover places the card: the viewport point of `(x, y)` in the svg's own
 *  coordinates, scaled as the pointer's position is read the other way. */
export function svgPointToClient(svgEl: SVGSVGElement, x: number, y: number, W: number, H: number): CardAnchor {
  const rect = svgEl.getBoundingClientRect();
  const sx = W && rect.width ? rect.width / W : 1;
  const sy = H && rect.height ? rect.height / H : 1;
  return { clientX: rect.left + x * sx, clientY: rect.top + y * sy };
}

/** The point the card is placed beside: a pointer event, or a programmatic hover's anchor. */
export type CardAnchor = { clientX: number; clientY: number };

/** Position the floating card beside the pointer: `offset` (14px) below and right of it, flipped to
 *  the pointer's other side on an axis where it would cross the viewport's `vw` × `vh`, then kept at
 *  least 4px inside the viewport's top-left. Reads the card's size, so call it after the card's
 *  content is set and it is shown. */
export function placeCard(tip: HTMLElement, evt: CardAnchor, vw: number, vh: number): void {
  const offset = 14;
  let left = evt.clientX + offset;
  let top = evt.clientY + offset;
  if (left + tip.offsetWidth + 4 > vw) left = evt.clientX - tip.offsetWidth - offset;
  if (top + tip.offsetHeight + 4 > vh) top = evt.clientY - tip.offsetHeight - offset;
  tip.style.left = `${Math.max(4, left)}px`;
  tip.style.top = `${Math.max(4, top)}px`;
}

/** The value format when the caller passes no `yFormat`: at most two decimals, in the HOST locale —
 *  hover text is DOM that is never rasterised; see util.ts on why that differs from rendered text. */
export const defaultYFormat = (v: number): string =>
  `${(+v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** Append the transparent full-SVG rect a pointer-tracking attach listens on. Its class is typed to
 *  hover-classes.ts's list, and test/hover-classes-sync.test.ts checks the other direction. The
 *  caller sets `pointer-events` just before it adds the listeners. */
export function appendHitRect(
  svgEl: SVGSVGElement,
  cls: (typeof CROSSHAIR_HIT_CLASSES)[number],
  W: number,
  H: number,
  cursor: "crosshair" | "default",
): SVGRectElement {
  const hit = svgEl.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect");
  hit.classList.add(cls);
  hit.setAttribute("x", "0");
  hit.setAttribute("y", "0");
  hit.setAttribute("width", String(W));
  hit.setAttribute("height", String(H));
  hit.setAttribute("fill", "transparent");
  hit.style.cursor = cursor;
  svgEl.appendChild(hit);
  return hit;
}
