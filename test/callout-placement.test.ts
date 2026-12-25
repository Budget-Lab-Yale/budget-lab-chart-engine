// The callout placement rule on its own (src/engine/callout-placement.ts): plain px in, a spot per
// label out. callout-dodge.test.ts covers the same rule through rendered charts.
import { describe, it, expect } from "vitest";
import { LineIndex, segsMeet, calloutSpots, leaderLabelInset, placeCallouts, CALLOUT_HALO_RIM, type CalloutItem, type CalloutObstacles, type CalloutSpot, type SpotOpts } from "../src/engine/callout-placement";
import { boxesMeet, segMeetsBox, type Box, type Seg } from "./helpers/callout-geometry";

const FRAME = { x0: 0, x1: 600, y0: 0, y1: 300 };
const NONE: CalloutObstacles = { lines: [], bars: [], texts: [], dots: [] };
const HOME: CalloutSpot = { dx: 0, dy: -12, anchor: "middle", leader: false, soft: 0 };
const item = (x: number, y: number, o: Partial<CalloutItem> = {}, s: Partial<SpotOpts> = {}): CalloutItem => {
  const base = { x, y, w: 50, up: 4.3, down: 5.8, rows: 1, clear: 6.6, marked: false, pinned: false, ...o };
  return { ...base, spots: o.spots ?? calloutSpots(base, { home: HOME, leader: true, sideways: false, frame: FRAME, ...s }) };
};
const boxOf = (c: CalloutItem, s: CalloutSpot): Box => {
  const x0 = c.x + s.dx - (s.anchor === "start" ? 0 : s.anchor === "end" ? c.w : c.w / 2);
  return { x0, x1: x0 + c.w, y0: c.y + s.dy - c.up, y1: c.y + s.dy + c.down };
};
const shaftOf = (c: CalloutItem, s: CalloutSpot): Seg | null => {
  if (!s.leader) return null;
  const len = Math.hypot(s.dx, s.dy);
  const from = (len - leaderLabelInset(s.dx, s.dy, s.anchor, c.w + 2 * CALLOUT_HALO_RIM, c.rows, 13)) / len;
  const to = c.clear / len;
  return { x0: c.x + s.dx * from, y0: c.y + s.dy * from, x1: c.x + s.dx * to, y1: c.y + s.dy * to };
};
const place = (items: CalloutItem[], o: CalloutObstacles = NONE): CalloutSpot[] => placeCallouts(items, o).map((k, i) => items[i]!.spots[k]!);

describe("LineIndex", () => {
  it("`meets` answers what testing every segment would, for noisy, flat, vertical and far-off lines", () => {
    let s = 11;
    const rnd = (): number => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    let hits = 0;
    for (let n = 0; n < 60; n++) {
      const step = [0, 0.3, 2, 9, 40][n % 5]!;
      let [x, y] = [rnd() * 100 - (n % 7 === 0 ? 400 : 0), 100];
      const line = Array.from({ length: 200 }, () => [(x += step * rnd()), (y += (rnd() - 0.5) * (n % 3 === 0 ? 0 : 20))] as [number, number]);
      const segs = line.slice(1).map((p, i) => [...line[i]!, ...p] as [number, number, number, number]);
      const index = new LineIndex(segs);
      for (let k = 0; k < 60; k++) {
        const on = line[Math.floor(rnd() * 200)]!;
        const [ax, ay] = k % 4 === 0 ? on : [on[0] + (rnd() - 0.5) * 200, on[1] + (rnd() - 0.5) * 200];
        const shaft: [number, number, number, number] = [ax, ay, k % 5 === 0 ? ax : ax + (rnd() - 0.5) * 160, k % 6 === 0 ? ay : ay + (rnd() - 0.5) * 160];
        const want = segs.some((g) => segsMeet(shaft, g));
        if (want) hits++;
        expect(index.meets(shaft)).toBe(want);
      }
    }
    expect(hits).toBeGreaterThan(500);
    expect(hits).toBeLessThan(3000);
  });

  it("answers as a test of every segment does, for short, long, vertical, touching and far-off segments", () => {
    // A fixed pseudo-random sequence.
    let n = 7;
    const rnd = (): number => (n = (n * 16807) % 2147483647) / 2147483647;
    let hits = 0;
    for (let round = 0; round < 60; round++) {
      const segs = Array.from({ length: 40 }, (_, i): [number, number, number, number] => {
        const x = Math.round(rnd() * 160) * 4;
        const y = Math.round(rnd() * 300);
        const w = [0, 0.3, 4, 90, 1e6][i % 5]!;
        return [x, y, x + (rnd() < 0.5 ? -w : w), y + Math.round(rnd() * 20) - 10];
      });
      const index = new LineIndex(segs);
      for (let q = 0; q < 40; q++) {
        const x0 = Math.round(rnd() * 160) * 4;
        const y0 = Math.round(rnd() * 300);
        const box = { x0, x1: x0 + Math.round(rnd() * 20), y0, y1: y0 + Math.round(rnd() * 12) };
        const touches = (s: [number, number, number, number]): boolean =>
          Math.min(s[0], s[2]) <= box.x1 && Math.max(s[0], s[2]) >= box.x0 && Math.min(s[1], s[3]) <= box.y1 && Math.max(s[1], s[3]) >= box.y0;
        const all = segs.some(touches);
        if (all) hits++;
        expect(index.some(box, touches)).toBe(all);
      }
    }
    expect(hits).toBeGreaterThan(200);
    expect(hits).toBeLessThan(2200);
  });

  it("looks only at the segments near the box", () => {
    const segs = Array.from({ length: 6000 }, (_, i): [number, number, number, number] => [i / 10, 100, (i + 1) / 10, 100]);
    let tested = 0;
    new LineIndex(segs).some({ x0: 300, x1: 360, y0: 90, y1: 110 }, () => (tested++, false));
    expect(tested).toBeGreaterThan(599);
    expect(tested).toBeLessThan(720);
    tested = 0;
    new LineIndex(segs).some({ x0: 300, x1: 360, y0: 20, y1: 40 }, () => (tested++, false));
    expect(tested).toBe(0);
  });
});

describe("placeCallouts", () => {
  it("leaves labels that are clear at their first spot", () => {
    expect(placeCallouts([item(100, 100), item(200, 100), item(100, 200)], NONE)).toEqual([0, 0, 0]);
  });

  it("two on one point: the first keeps its spot, the second goes below, both without a leader", () => {
    const [a, b] = place([item(100, 100), item(100, 100)]);
    expect([a, b].filter((s) => s!.dy < 0)).toHaveLength(1);
    expect([a, b].filter((s) => s!.leader)).toHaveLength(0);
    expect(placeCallouts([item(100, 100), item(100, 100)], NONE)).toEqual(placeCallouts([item(100, 100), item(100, 100)], NONE));
  });

  it("a label is moved off a data line, a bar and another marker", () => {
    const c = item(100, 100);
    const [atHome] = [boxOf(c, HOME)];
    const cases: Array<[string, CalloutObstacles]> = [
      ["line", { ...NONE, lines: [[[[0, 88], [600, 88]]]] }],
      ["bar", { ...NONE, bars: [{ x0: 90, x1: 110, y0: 80, y1: 95 }] }],
      ["marker", { ...NONE, dots: [{ x: 110, y: 88, r: 4 }] }],
    ];
    for (const [name, o] of cases) {
      const [s] = place([item(100, 100)], o);
      expect(s, name).not.toEqual(HOME);
      expect(boxOf(c, s!), name).not.toEqual(atHome);
      for (const b of o.bars) expect(boxesMeet(boxOf(c, s!), b)).toBe(false);
    }
  });

  it("other printed text counts as a label: nothing overlaps it and no leader runs through it", () => {
    const c = item(100, 100);
    // Everything near the point is taken, but for the right-hand way out.
    const texts = [{ x0: 40, x1: 125, y0: 60, y1: 95 }, { x0: 40, x1: 125, y0: 105, y1: 140 }];
    const [s] = place([c], { ...NONE, texts });
    for (const b of texts) {
      expect(boxesMeet(boxOf(c, s!), b)).toBe(false);
      const shaft = shaftOf(c, s!);
      if (shaft) expect(segMeetsBox(shaft, { x0: b.x0 + 25, x1: b.x1 - 25, y0: b.y0, y1: b.y1 })).toBe(false);
    }
  });

  it("a pinned label never moves, whatever it covers, and the others go round it", () => {
    const pinned = item(100, 100, { spots: [HOME], pinned: true });
    const free = item(100, 100);
    const [p, f] = place([pinned, free], { ...NONE, lines: [[[[0, 88], [600, 88]]]] });
    expect(p).toEqual(HOME);
    expect(boxesMeet(boxOf(pinned, p!), boxOf(free, f!))).toBe(false);
  });

  it("where nothing is clear it gives up the data line first and keeps labels apart", () => {
    // Lines every 6px across a small frame: every spot covers one.
    const frame = { x0: 0, x1: 600, y0: 60, y1: 140 };
    const lines: CalloutObstacles["lines"] = Array.from({ length: 14 }, (_, i) => [[[0, 60 + 6 * i], [600, 60 + 6 * i]]]);
    const items = [item(100, 100, {}, { frame }), item(100, 100, {}, { frame })];
    const [a, b] = place(items, { ...NONE, lines });
    expect(boxesMeet(boxOf(items[0]!, a!), boxOf(items[1]!, b!))).toBe(false);
  });

  it("a frame with room for one label keeps every label drawn, overlapping", () => {
    const frame = { x0: 80, x1: 140, y0: 80, y1: 100 };
    const items = [0, 1, 2].map(() => item(110, 100, { spots: [HOME] }));
    expect(calloutSpots(items[0]!, { home: HOME, leader: true, sideways: false, frame }).length).toBeGreaterThan(0);
    expect(place(items)).toHaveLength(3);
  });

  it("random crowds: no labels meet and no leader runs through a label (seeded)", () => {
    let seed = 7;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let run = 0; run < 60; run++) {
      const line: Array<[number, number]> = Array.from({ length: 11 }, (_, i) => [i * 60, 90 + rnd() * 120]);
      const cx = 100 + rnd() * 400;
      const items = Array.from({ length: 6 }, () => {
        const x = cx + (rnd() - 0.5) * 120;
        const i = Math.min(9, Math.floor(x / 60));
        const y = line[i]![1] + ((line[i + 1]![1] - line[i]![1]) * (x - 60 * i)) / 60;
        return item(x, y, { w: 30 + rnd() * 60 }, { home: null });
      });
      const at = place(items, { ...NONE, lines: [[line]] });
      items.forEach((a, i) =>
        items.forEach((b, j) => {
          if (i < j) expect(boxesMeet(boxOf(a, at[i]!), boxOf(b, at[j]!)), `run ${run}: labels ${i} and ${j}`).toBe(false);
          const s = shaftOf(a, at[i]!);
          expect(s, `run ${run}: label ${i} has a leader`).not.toBeNull();
          expect(segMeetsBox(s!, boxOf(b, at[j]!)), `run ${run}: leader ${i} through label ${j}`).toBe(false);
        }),
      );
    }
  });
});

describe("calloutSpots", () => {
  const base = { x: 100, y: 100, w: 50, up: 4.3, down: 5.8, rows: 1, clear: 6.6, marked: false, pinned: false };
  it("home first, then beside the marker, then further out with a leader in 4px steps", () => {
    const spots = calloutSpots(base, { home: HOME, leader: true, sideways: false, frame: FRAME });
    expect(spots[0]).toBe(HOME);
    expect(spots.slice(1, 7).every((s) => !s.leader)).toBe(true);
    expect(spots.slice(7).every((s) => s.leader)).toBe(true);
    // Half a row, 2px of air, a 4px shaft, and the point's own clearance.
    expect(spots[7]).toMatchObject({ dx: 0, dy: -(6.5 + 2 + 4 + 6.6), anchor: "middle" });
    expect(spots[13]!.dy - spots[7]!.dy).toBeCloseTo(-4, 9);
  });
  it("without a home (a point on a line) every spot has a leader", () => {
    expect(calloutSpots(base, { home: null, leader: true, sideways: false, frame: FRAME }).every((s) => s.leader)).toBe(true);
  });
  it("sideways: beside the point first, right before left", () => {
    const spots = calloutSpots(base, { home: null, leader: true, sideways: true, frame: FRAME });
    expect(spots.slice(0, 2)).toMatchObject([{ dx: 6.6, dy: 0, anchor: "start" }, { dx: -6.6, dy: 0, anchor: "end" }]);
  });
  it("every spot is inside the frame, halo included", () => {
    for (const [x, y] of [[2, 2], [598, 298], [300, 5]] as const) {
      const c = { ...base, x, y };
      for (const s of calloutSpots(c, { home: null, leader: true, sideways: false, beside: true, frame: FRAME })) {
        const b = boxOf({ ...c, spots: [] }, s);
        expect(b.x0 >= 1.499 && b.x1 <= 598.501 && b.y0 >= 1.499 && b.y1 <= 298.501, `${x},${y} ${JSON.stringify(s)}`).toBe(true);
      }
    }
  });
});
