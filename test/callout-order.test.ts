// @vitest-environment jsdom
//
// Callout placement that depends on nothing but the chart: the same under any sort algorithm, on the
// category positions Plot really draws, and never a label far from its point with nothing joining them.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { computeChartHeight } from "../src/engine/live/chart-body";
import { crowdColumns, crowdOrder } from "../src/engine/callout-crowd";
import { boxAt, calloutSpots, insideBarSpot, placeCallouts, type CalloutItem } from "../src/engine/callout-placement";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { boxesMeet, boxMeetsDisk, chartOf, circles, labelBox, leaders } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";

const realGetContext = HTMLCanvasElement.prototype.getContext;
const realSort = Array.prototype.sort;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
afterEach(() => {
  Array.prototype.sort = realSort;
});

type Spec = Record<string, unknown>;
type Cmp = (a: unknown, b: unknown) => number;
const rowsOf = (keys: string[], ...rs: Array<Array<string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i])]))) as unknown as TidyRow[];
const both = (spec: Spec, rows: TidyRow[], width = 728): Array<[string, Element]> => {
  const s = spec as unknown as ChartSpec;
  return [
    ["live", chartOf(renderChart(s, rows, { document, width, height: computeChartHeight(s, rows) }).svg)],
    ["export", chartOf(buildExportSvg(s, rows))],
  ];
};
const random = (seed: number) => (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

// Sorts that are none of an engine's: each is right for a total order, and each treats ties and
// inconsistent answers its own way.
const byText: Cmp = (a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const insertion = (a: unknown[], cmp: Cmp): void => {
  for (let i = 1; i < a.length; i++) for (let j = i; j > 0 && cmp(a[j - 1], a[j]) > 0; j--) [a[j - 1], a[j]] = [a[j], a[j - 1]];
};
/** Selection from the end: not stable. */
const selection = (a: unknown[], cmp: Cmp): void => {
  for (let n = a.length - 1; n > 0; n--) {
    let top = 0;
    for (let i = 1; i <= n; i++) if (cmp(a[i], a[top]) > 0) top = i;
    [a[top], a[n]] = [a[n], a[top]];
  }
};
/** Merge sort, the later run first on a tie: not stable. */
const merge = (a: unknown[], cmp: Cmp): void => {
  if (a.length < 2) return;
  const [l, r] = [a.slice(0, a.length >> 1), a.slice(a.length >> 1)];
  merge(l, cmp);
  merge(r, cmp);
  for (let i = 0; i < a.length; i++) a[i] = !l.length || (r.length && cmp(r[0], l[0]) <= 0) ? r.shift() : l.shift();
};
/** Shuffles first, so whatever order the list came in is gone. */
const shuffled = (seed: number) => (a: unknown[], cmp: Cmp): void => {
  const rnd = random(seed);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  merge(a, cmp);
};
const SORTS: Array<[string, (a: unknown[], cmp: Cmp) => void]> = [["insertion", insertion], ["selection", selection], ["merge", merge], ["shuffled", shuffled(7)], ["shuffled again", shuffled(99)]];
const under = <T>(sort: (a: unknown[], cmp: Cmp) => void, run: () => T): T => {
  Array.prototype.sort = function (this: unknown[], cmp?: Cmp) {
    sort(this, cmp ?? byText);
    return this;
  } as typeof Array.prototype.sort;
  try {
    return run();
  } finally {
    Array.prototype.sort = realSort;
  }
};

const item = (x: number, y: number, w = 40): CalloutItem => ({ x, y, w, up: 5, down: 5, rows: 1, spots: [], clear: 6.6, marked: false, pinned: false });
const AROUND = { frame: { x0: 0, x1: 700, y0: 0, y1: 400 }, lines: [], texts: [], dots: [] };

describe("the order a crowd is taken in", () => {
  it("by x, points no more than 1px from the one before them together, those by y, then list order", () => {
    // 100, 100.8, 101.6 are one group: each is within 1px of the one before it, the first and last are not.
    const c = [item(101.6, 10), item(100, 30), item(100.8, 20), item(103, 5), item(100.8, 20)];
    expect(crowdOrder(c, 1)).toEqual([0, 2, 4, 1, 3]);
    expect(crowdOrder(c, -1)).toEqual([1, 2, 4, 0, 3]);
    // Exactly 1px is still the same group, a hair more is not.
    expect(crowdOrder([item(11, 1), item(10, 2)], 1)).toEqual([0, 1]);
    expect(crowdOrder([item(11.001, 1), item(10, 2)], 1)).toEqual([1, 0]);
  });

  it("is the same whatever sorts it, for crowds of chained points and ties", () => {
    const rnd = random(5);
    for (let t = 0; t < 200; t++) {
      const c = Array.from({ length: 5 + Math.floor(rnd() * 90) }, () => item(300 + Math.round(rnd() * 40) * 0.6, 150 + Math.round(rnd() * 12) * 5));
      for (const up of [1, -1] as const) {
        const want = crowdOrder(c, up);
        for (const [name, sort] of SORTS) expect(under(sort, () => crowdOrder(c, up)), `${t} ${name}`).toEqual(want);
      }
    }
  });

  it("64 points a tenth of a px apart: the same columns under a run-merging sort and any other", () => {
    // From the print port: V8's sort merges runs from 64 elements up, and the old comparator showed it.
    const c = Array.from({ length: 64 }, (_, i): CalloutItem => ({ ...item(300 + ((17 * i) % 31) / 10, 450, 20), up: 4.29, down: 5.83, marked: true }));
    // Every point is within 1px of the next, so they are one group, and level: list order.
    for (const up of [1, -1] as const) for (const [name, sort] of [["the engine's own", null] as const, ...SORTS]) {
      expect(sort ? under(sort, () => crowdOrder(c, up)) : crowdOrder(c, up), name).toEqual(c.map((_, i) => i));
    }
    const around = { ...AROUND, frame: { x0: 0, x1: 728, y0: 0, y1: 1000 } };
    const want = crowdColumns(c, around);
    expect(want).not.toBeNull();
    for (const [name, sort] of SORTS) expect(under(sort, () => crowdColumns(c, around)), name).toEqual(want);
  });

  it("the review crowds, in their own list order and in shuffled ones", () => {
    // Eleven on three years, seven tall ones on one point, six down one x (callout-crowd-and-bars.test.ts), in px.
    const crowds = [
      Array.from({ length: 11 }, (_, i) => item(312 + (i % 3) * 33.4, 200 - i * 2.5)),
      Array.from({ length: 7 }, () => ({ ...item(350, 190), up: 26, down: 27, rows: 4 })),
      [18, 17, 16, 15, 14, 13].map((y) => item(140, 380 - y * 15)),
    ];
    for (const crowd of crowds) {
      const mixed = [3, 17, 40].map((seed) => {
        const copy = [...crowd];
        shuffled(seed)(copy, () => 0);
        return copy;
      });
      for (const c of [crowd, ...mixed]) {
        const want = crowdColumns(c, AROUND);
        expect(want).not.toBeNull();
        for (const [name, sort] of SORTS) expect(under(sort, () => crowdColumns(c, AROUND)), name).toEqual(want);
      }
    }
  });

  it("the columns are the same whatever sorts them", () => {
    const rnd = random(11);
    for (let t = 0; t < 12; t++) {
      const c = Array.from({ length: 5 + (t % 8) }, () => item(330 + Math.round(rnd() * 8) * 0.7, 180 + Math.round(rnd() * 6) * 5));
      const want = crowdColumns(c, AROUND);
      expect(want).not.toBeNull();
      for (const [name, sort] of SORTS) expect(under(sort, () => crowdColumns(c, AROUND)), `${t} ${name}`).toEqual(want);
    }
  });

  it("net dots in a bar's way: the same place whatever sorts them, equal near sides included", () => {
    const f = { left: 0, right: 200, top: 0, bottom: 200, domain: [0, 100] as [number, number] };
    const own = { x0: 0, x1: 100, lo: 0, hi: 100 };
    const at = (px: number, r: number): { across: number; value: number; r: number } => ({ across: 50, value: 100 - (px + r + 2) / 2, r });
    const dots = [at(20, 9), at(20, 3), at(8, 4), at(20, 6), at(60, 2)];
    const place = (d: typeof dots): unknown => insideBarSpot({ cx: 50, y: 100, w: 40, h: 12 }, own, [0, 100], f, false, 0, d);
    const want = place(dots);
    expect(want).not.toBeNull();
    for (const [name, sort] of SORTS) for (const d of [dots, [...dots].reverse()]) expect(under(sort, () => place(d)), name).toEqual(want);
  });
});

describe("a category's place is where Plot draws it", () => {
  // Thirty categories: Plot rounds the band's step down to whole px, up to 15px from the unrounded place.
  const cats = Array.from({ length: 30 }, (_, i) => String(i + 1));
  const V = (c: string, s: string): number => (s === "A" ? 5 + (Number(c) % 4) : 14 + (Number(c) % 5));
  const rows = rowsOf(["c", "s", "v"], ...cats.flatMap((c) => ["A", "B"].map((s) => [c, s, V(c, s)])));
  const chart = (chartType: string, points: Spec[], extra: Spec = {}): Spec => ({
    chartType, title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v" }, annotations: { points }, ...extra,
  });

  it("vertical dumbbell: a label held in at the frame's edge is held from where its dot is", () => {
    const long = "A long label that has to be held inside the plot";
    for (const [where, el] of both(chart("dumbbell", [{ x: "30", series: "B", label: long, position: "above" }], { orientation: "vertical" }), rows)) {
      const b = labelBox(el, long);
      const svgWidth = Number((el.closest("svg") ?? el).getAttribute("width"));
      // Its right edge is on the frame's (16px margin), less the halo.
      expect(Math.abs(b.x1 - (svgWidth - 16 - 1.5)), where).toBeLessThan(1);
    }
  });

  it("a line on many categories: the leader ends at the marker on the line, 6.6px short, at either end", () => {
    const one = rowsOf(["c", "s", "v"], ...cats.map((c) => [c, "A", V(c, "A")]));
    const points = ["2", "29"].map((x) => ({ x, series: "A", label: `N${x}`, dx: 0, dy: 60, connector: true }));
    for (const [where, el] of both(chart("line", points), one)) {
      const marks = [...el.querySelectorAll('g[aria-label="callout marker"] circle')].map((c) => {
        const [x, y] = translateOf(c);
        return { x: Number(c.getAttribute("cx")) + x, y: Number(c.getAttribute("cy")) + y };
      });
      expect(marks, where).toHaveLength(2);
      const vertices = [...el.querySelectorAll('g[aria-label="line"] path')].flatMap((p) => {
        const n = (p.getAttribute("d") ?? "").match(/-?[\d.]+/g)!.map(Number);
        const [x, y] = translateOf(p);
        return n.flatMap((v, i) => (i % 2 ? [] : [{ x: v + x, y: n[i + 1]! + y }]));
      });
      for (const m of marks) expect(Math.min(...vertices.map((v) => Math.hypot(v.x - m.x, v.y - m.y))), where).toBeLessThan(0.6);
      for (const l of leaders(el)) expect(Math.min(...marks.map((m) => Math.abs(Math.hypot(m.x - l.x1, m.y - l.y1) - 6.6))), where).toBeLessThan(0.1);
    }
  });

  it("vertical dumbbell: a label covers no neighbour's dot, at any category", () => {
    const covered: string[] = [];
    for (const c of cats) {
      const s = chart("dumbbell", [{ x: c, series: "B", label: "Note 1" }], { orientation: "vertical" }) as unknown as ChartSpec;
      const el = chartOf(renderChart(s, rows, { document, width: 728, height: computeChartHeight(s, rows) }).svg);
      const b = labelBox(el, "Note 1");
      if (circles(el).some((d) => boxMeetsDisk(b, d))) covered.push(c);
    }
    expect(covered).toEqual([]);
  });

  it("a marker label too wide for either side is held at the svg's edge from its drawn category, on grouped bars too", () => {
    const label = "Reauthorization".repeat(8);
    const one = rows.filter((r) => (r as unknown as Record<string, string>).s === "A");
    for (const [kind, data] of [["grouped", rows], ["single", one]] as const) {
      const spec = { ...chart("bar", []), annotations: { xAxis: [{ x: "10", label }] } };
      for (const [where, el] of both(spec, data)) {
        const width = Number((el.closest("svg") ?? el).getAttribute("width"));
        const gap = width - labelBox(el, label).x1;
        // 3px of room, by a width estimated a little wider than this one.
        expect(Math.abs(gap - 2.5), `${kind} ${where}`).toBeLessThan(0.1);
      }
    }
  });
});

describe("a label moved away from its point is joined to it", () => {
  const lineRows = rowsOf(["m", "v"], ...Array.from({ length: 21 }, (_, i) => [2000 + i, 10 + i / 2]));
  const line = (points: Spec[]): Spec => ({ chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "m", value: "v" }, annotations: { points } });
  const small = (el: Element): Array<{ x: number; y: number }> =>
    [...el.querySelectorAll('g[aria-label="callout point"] circle')].map((c) => {
      const [x, y] = translateOf(c);
      return { x: Number(c.getAttribute("cx")) + x, y: Number(c.getAttribute("cy")) + y };
    });
  // Under the line's right end: the label runs left from its point, and the line through it, close by.
  const near = { x: "2020", y: 17, label: "Under the right end of the line stands a rather long label that it runs through" };

  it("with `connector` omitted, a point on no mark: a leader, ending in the small dot at the point", () => {
    for (const [where, el] of both(line([near]), lineRows)) {
      expect(leaders(el), where).toHaveLength(1);
      expect(small(el), where).toHaveLength(1);
      const [l, d] = [leaders(el)[0]!, small(el)[0]!];
      expect(Math.hypot(l.x1 - d.x, l.y1 - d.y), where).toBeLessThan(0.6);
    }
  });

  it("`connector: false` still draws neither", () => {
    for (const [where, el] of both(line([{ ...near, connector: false }]), lineRows)) {
      expect(leaders(el), where).toHaveLength(0);
      expect(small(el), where).toHaveLength(0);
    }
  });

  it("a `position` callout that has to move off open space has none, and one on a marker has", () => {
    const pair = ["Here one", "Here two"].map((label) => ({ x: "2020", y: 17, label, position: "right" }));
    for (const [where, el] of both(line(pair), lineRows)) {
      expect(boxesMeet(labelBox(el, "Here one"), labelBox(el, "Here two")), where).toBe(false);
      expect(leaders(el), where).toHaveLength(0);
    }
    const dots = { ...line(pair.map((p) => ({ ...p, y: 20 }))), chartType: "scatter" };
    for (const [where, el] of both(dots, lineRows)) expect(leaders(el), where).toHaveLength(1);
  });

  it("one that stays put, or only moves to touch its point, has none", () => {
    const free = { x: "2004", y: 17, label: "Free text" };
    for (const [where, el] of both(line([free, { ...free, label: "Second here" }]), lineRows)) {
      expect(leaders(el), where).toHaveLength(0);
      expect(small(el), where).toHaveLength(0);
      expect(boxesMeet(labelBox(el, "Free text"), labelBox(el, "Second here")), where).toBe(false);
    }
  });
});

describe("many callouts: the work is bounded", () => {
  // Page-high, where each search took from 17 seconds to over a minute before the bounds.
  const tall = { ...AROUND, frame: { x0: 0, x1: 728, y0: 0, y1: 1000 } };
  const pile = (n: number): CalloutItem[] => {
    const rnd = random(n);
    return Array.from({ length: n }, () => item(320 + rnd() * 90, 455 + rnd() * 90, 60));
  };
  const sides = (c: CalloutItem[], frame = tall.frame): [number, number] => {
    const s = crowdColumns(c, { ...tall, frame })!;
    return [s.filter((q) => q.anchor === "end").length, s.filter((q) => q.anchor === "start").length];
  };

  it("a crowd past 12: the even split, the odd one to the left, or one column where a side has no room", () => {
    expect(sides(pile(13))).toEqual([7, 6]);
    expect(sides(pile(40))).toEqual([20, 20]);
    expect(sides(pile(80))).toEqual([40, 40]);
    expect(sides(pile(13), { x0: 250, x1: 728, y0: 0, y1: 1000 })).toEqual([0, 13]);
    expect(sides(pile(13), { x0: 0, x1: 480, y0: 0, y1: 1000 })).toEqual([13, 0]);
    // Labels taller together than the frame: no columns, placed one by one.
    expect(crowdColumns(pile(13), { ...tall, frame: { x0: 0, x1: 728, y0: 400, y1: 480 } })).toBeNull();
  }, 60_000); // a limit for a loaded machine: nothing here checks speed

  const placed = (n: number): { items: CalloutItem[]; at: number[] } => {
    const items = pile(n).map((c) => ({ ...c, spots: calloutSpots(c, { home: { dx: 0, dy: -12, anchor: "middle", leader: false, soft: 0 }, leader: true, sideways: false, frame: tall.frame }) }));
    return { items, at: placeCallouts(items, { lines: [], bars: [], texts: [], dots: [] }) };
  };

  it("one by one: a pass in list order from 21 callouts, over each one's first 200 spots", () => {
    const { items, at } = placed(60);
    expect(Math.max(...at)).toBeLessThan(200);
    expect(at.some((k) => k > 0)).toBe(true);
    // The first has nothing in its way but the points, and the labels end up far less piled up than they began.
    const met = (k: (i: number) => number): number => {
      const boxes = items.map((c, i) => boxAt(c, c.spots[k(i)]!));
      return boxes.reduce((n, a, i) => n + boxes.slice(i + 1).filter((b) => boxesMeet(a, b)).length, 0);
    };
    expect(met((i) => at[i]!)).toBeLessThan(met(() => 0) / 4);
  });

  it("labels already set, a crowd's, do not use up the 20 that are searched for in full", () => {
    // Two on one point beside 30 fixed labels far off: placed as the two are alone.
    const two = placed(60).items.slice(0, 2).map((c) => ({ ...c, x: 200, y: 200 }));
    const fixed = pile(30).map((c): CalloutItem => ({ ...c, x: 600, y: 900, pinned: true, spots: [{ dx: 0, dy: 0, anchor: "middle", leader: false, soft: 0 }] }));
    const none = { lines: [], bars: [], texts: [], dots: [] };
    expect(placeCallouts([...two, ...fixed], none).slice(0, 2)).toEqual(placeCallouts(two, none));
  });

  it("past 100 every label keeps its first spot, and no crowd is set in columns", () => {
    expect(placed(101).at).toEqual(new Array(101).fill(0));
    expect(placed(100).at.some((k) => k > 0)).toBe(true);
    const rows = rowsOf(["m", "v"], ...Array.from({ length: 21 }, (_, i) => [2000 + i, 10 + i / 2]));
    const spec = (n: number): Spec => ({
      chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "m", value: "v" },
      annotations: { points: Array.from({ length: n }, (_, i) => ({ x: "2010", y: 19, label: `L${i}` })) },
    });
    for (const [where, el] of both(spec(101), rows)) {
      expect(leaders(el), where).toHaveLength(0);
      expect(labelBox(el, "L99").y0, where).toBe(labelBox(el, "L10").y0);
    }
  });
});
