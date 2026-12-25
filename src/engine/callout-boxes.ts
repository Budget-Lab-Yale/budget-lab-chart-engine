// Where a chart's callouts are drawn (svg px, halo included), kept beside its svg for the live hover:
// a value pill keeps off them (crosshair/coord-draw.ts). A WeakMap and not an attribute, so nothing
// about the drawn svg changes.
import type { PxBox } from "./axes";

const boxes = new WeakMap<Element, PxBox[]>();
export const setCalloutBoxes = (svg: Element, list: PxBox[]): void => {
  if (list.length) boxes.set(svg, list);
};
export const calloutBoxesOf = (svg: Element): PxBox[] => boxes.get(svg) ?? [];
