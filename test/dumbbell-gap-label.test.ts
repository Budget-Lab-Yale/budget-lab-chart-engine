// A dumbbell's gap label stays clear of the dots and attached to its own row or column
// (src/engine/marks/dumbbell-gap.ts): the placement rule case by case, in pixels.
import { describe, expect, it } from "vitest";
import { gapLabelBoxes, gapLabelChart, placeColumnGapLabels, placeRowGapLabel } from "../src/engine/marks/dumbbell-gap";
import type { PreparedRow } from "../src/engine/marks/index";
import type { ChartSpec } from "../src/spec/types";

describe("a horizontal row's gap label", () => {
  // reach 5.5, width 30. On a stem: 30 + 2 x (1.5 halo + 6 stem) between the dots' edges, so 56px of gap.
  const row = (a: number, b: number, others: number[] = [], frame: [number, number] = [0, 500]) =>
    placeRowGapLabel({ a, b, dots: [a, b, ...others], reach: 5.5, width: 30, frame });

  it("sits on the stem, centred, from 56px of gap up", () => {
    expect(row(100, 156)).toEqual({ centre: 128, onRow: true });
    expect(row(156, 100)).toEqual({ centre: 128, onRow: true }); // the pair in either order
  });
  it("sits right of the row's last dot when the gap is narrower", () => {
    expect(row(100, 155.9)).toEqual({ centre: 155.9 + 5.5 + 5 + 15, onRow: true });
  });
  it("sits past the third dot, not over it", () => {
    expect(row(100, 120, [140])).toEqual({ centre: 140 + 25.5, onRow: true });
  });
  it("leaves the stem when a third dot lies between the pair, however wide the stretch", () => {
    expect(row(100, 300, [150])).toEqual({ centre: 325.5, onRow: true });
  });
  it("stays on the pair's own stretch when the third dot is outside it", () => {
    expect(row(100, 200, [300])).toEqual({ centre: 150, onRow: true });
  });
  it("goes left of the first dot when the right side runs out of frame", () => {
    expect(row(460, 480)).toEqual({ centre: 460 - 25.5, onRow: true });
  });
  it("takes the widest free stretch when neither side has room, the leftmost of equals", () => {
    expect(row(10, 490, [200])).toEqual({ centre: 345, onRow: true });
    expect(row(10, 490, [250])).toEqual({ centre: 130, onRow: true });
  });
  it("goes above the row, inside the frame, only when nothing on the row holds it", () => {
    expect(row(10, 50, [], [0, 60])).toEqual({ centre: 30, onRow: false });
    expect(row(2, 6, [], [0, 40])).toEqual({ centre: 15, onRow: false });
  });
  it("never sits past the frame when the dots do (a clipped row)", () => {
    expect(row(400, 900)).toEqual({ centre: 400 - 25.5, onRow: true });
    expect(row(700, 900)).toEqual({ centre: 485, onRow: false });
  });
});

describe("a vertical chart's gap labels", () => {
  const frame = { reach: 5, em: 10, stemHalf: 0.75, frame: { x0: 0, x1: 300, y0: 0, y1: 200 } };
  const place = (cols: Array<{ x: number; dots: number[] }>, width = 30) =>
    placeColumnGapLabels(cols.map((c) => ({ ...c, mid: (c.dots[0]! + c.dots[1]!) / 2, width })), { ...frame, columns: cols });

  it("sits right of the stem at the pair's midpoint", () => {
    expect(place([{ x: 50, dots: [80, 120] }])).toEqual([{ x: 75, y: 100 }]);
  });
  it("sits left of it at the frame's right edge", () => {
    expect(place([{ x: 280, dots: [80, 120] }])).toEqual([{ x: 255, y: 100 }]);
  });
  it("goes above its column when a neighbour's stem and dots block both sides", () => {
    const cols = [{ x: 50, dots: [40, 160] }, { x: 85, dots: [80, 120] }, { x: 120, dots: [40, 160] }];
    // Column 1 has the frame's room on its left; column 2 has a stem 35px away on each side.
    expect(place(cols)[0]).toEqual({ x: 25, y: 100 });
    expect(place(cols)[1]).toEqual({ x: 85, y: 80 - 11.5 });
  });
  it("goes below when above is off the frame", () => {
    const cols = [{ x: 50, dots: [2, 160] }, { x: 85, dots: [8, 30] }, { x: 120, dots: [2, 160] }];
    expect(place(cols)[1]).toEqual({ x: 85, y: 30 + 11.5 });
  });
  it("keeps its first spot when nothing is free", () => {
    const cols = [{ x: 100, dots: [2, 198] }, { x: 122, dots: [2, 198] }, { x: 144, dots: [2, 198] }];
    expect(place(cols, 40)[1]).toEqual({ x: 152, y: 100 });
  });
  it("keeps clear of a label already placed", () => {
    // The second column's right side is off the frame, and its left holds the first column's label.
    const at = place([{ x: 230, dots: [80, 120] }, { x: 285, dots: [80, 120] }]);
    expect(at[0]).toEqual({ x: 255, y: 100 });
    expect(at[1]).toEqual({ x: 285, y: 80 - 11.5 });
  });
});

describe("gapLabelBoxes: where each label is, for whatever must keep clear of it", () => {
  const rows = [["G", "A", 10], ["G", "B", 11], ["H", "A", 2], ["H", "B", 18], ["I", "A", 4]].map(([_xc, series, _y]) => ({ _xc, series, _y })) as unknown as PreparedRow[];
  const chart = (spec: object) =>
    gapLabelChart(rows, { chartType: "dumbbell", ...spec } as unknown as ChartSpec, ["A", "B"], ["G", "H", "I"], (r) => r._xc as string);
  const at = { value: (v: number) => 100 + 20 * v, centre: (c: string) => ({ G: 30, H: 60, I: 90 })[c]!, frame: { x0: 100, x1: 500, y0: 0, y1: 120 }, marginRight: 16 };

  it("horizontal: a box per labelled row, beside a narrow gap and on a wide one", () => {
    const [g, h, ...rest] = gapLabelBoxes(chart({ gap_annotation: true })!, at);
    expect(rest).toEqual([]); // "I" has one dot, so no label
    expect(g).toMatchObject({ cat: "G", y: 30, h: 10.5, onRow: true });
    expect(g!.x - g!.w / 2).toBeCloseTo(100 + 20 * 11 + 5.5 + 5, 6);
    expect(h).toMatchObject({ cat: "H", x: 300, y: 60, onRow: true });
  });
  it("a label lifted above its row says so, and its box is there", () => {
    const [g] = gapLabelBoxes(chart({ gap_annotation: true })!, { ...at, value: (v) => 100 + v, frame: { ...at.frame, x1: 122 } });
    expect(g).toMatchObject({ y: 20, onRow: false });
  });
  it("vertical: the value axis is y", () => {
    const boxes = gapLabelBoxes(chart({ gap_annotation: true, orientation: "vertical" })!, { value: (v) => 200 - 10 * v, centre: (c) => ({ G: 100, H: 200, I: 300 })[c]!, frame: { x0: 0, x1: 400, y0: 0, y1: 200 }, marginRight: 16 });
    expect(boxes.map((b) => [b.cat, b.y])).toEqual([["G", 95], ["H", 100]]);
    expect(boxes[0]!.x - boxes[0]!.w / 2).toBeCloseTo(100 + 5.5 + 5, 6);
  });
  it("null without gap_annotation", () => expect(chart({})).toBeNull());
});
