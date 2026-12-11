// @vitest-environment jsdom
// `map.labels` callouts placed around the map: the two gallery cases Sylva flagged (callouts in a
// row below the map, their leaders running across it), at a card's width and a phone's, on both
// layouts. Leaders never meet, never cross a callout's text, and every callout sits outside the
// map; the PNG export places them as the screen does.
import { describe, it, expect, afterEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { renderStatemap, SM_CALLOUT, SM_OUTLINE } from "../src/engine/marks/statemap";
import { measuredLabelWidth } from "../src/engine/axes";
import { MARGIN } from "../src/embed/figure-chrome";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

// The gallery's FY2023 returns (cases/task-9b/returns.csv): California highest, Vermont lowest,
// Wyoming withheld.
const RETURNS: Record<string, string> = {
  Alabama: "2473500", Alaska: "356970", Arizona: "3648200", Arkansas: "1540700", California: "19539000",
  Colorado: "2861500", Connecticut: "1760400", Delaware: "493000", "District of Columbia": "337960", Florida: "11322600",
  Georgia: "5335000", Hawaii: "684600", Idaho: "966280", Illinois: "6212500", Indiana: "3456900", Iowa: "1552000",
  Kansas: "1418100", Kentucky: "2218500", Louisiana: "2286200", Maine: "701400", Maryland: "3007000",
  Massachusetts: "3423000", Michigan: "4930000", Minnesota: "2832900", Mississippi: "1452900", Missouri: "3007000",
  Montana: "537900", Nebraska: "986000", Nevada: "1590400", "New Hampshire": "701400", "New Jersey": "4510500",
  "New Mexico": "1026900", "New York": "9662800", "North Carolina": "5367600", "North Dakota": "390780", Ohio: "5723000",
  Oklahoma: "1980450", Oregon: "2070600", Pennsylvania: "6461000", "Rhode Island": "551100", "South Carolina": "2619000",
  "South Dakota": "449880", Tennessee: "3500300", Texas: "15158500", Utah: "1703400", Vermont: "315250",
  Virginia: "4254300", Washington: "3845400", "West Virginia": "879690", Wisconsin: "2955900", Wyoming: "(D)",
};
const ROWS = Object.entries(RETURNS).map(([state, returns]) => ({ state, returns })) as unknown as TidyRow[];
const BASE = {
  chartType: "statemap",
  title: "Individual income tax returns filed, by state, FY2023",
  subtitle: "Number of returns",
  source: "IRS Data Book, Table 5 (illustrative values)",
  data: "returns.csv",
  thousands_separator: true,
  tooltip_decimals: 0,
};
// cases/task-9b/tiles-labels and outline-labels.
const TILES = {
  ...BASE,
  map: {
    columns: { state: "state", value: "returns" },
    labels: [
      { pick: "highest", text: "Most: {state}, {value} returns" },
      { pick: "lowest", text: "Fewest: {state}, {value} returns" },
      { state: "Maine", text: "{state}, {value}" },
    ],
  },
} as unknown as ChartSpec;
const OUTLINE = {
  ...BASE,
  map: {
    layout: "outline",
    columns: { state: "state", value: "returns" },
    labels: [{ pick: "highest" }, { pick: "lowest" }, { state: "DC", text: "{state}: {value}" }],
  },
} as unknown as ChartSpec;
const withLabels = (spec: ChartSpec, labels: unknown[]): ChartSpec => ({ ...spec, map: { ...spec.map, labels } }) as ChartSpec;

type Pt = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }
interface Callout { abbr: string; anchor: string; box: Box; from: Pt; to: Pt }

/** Each callout as drawn (its text box from the tspans, as the engine measures text) and the map's
 *  extent: every tile, every outline path and DC's circle. */
function measure(svg: SVGSVGElement): { map: Box; W: number; H: number; callouts: Callout[] } {
  const pts: Pt[] = [];
  for (const r of svg.querySelectorAll("rect.statemap-tile")) {
    const x = Number(r.getAttribute("x"));
    const y = Number(r.getAttribute("y"));
    pts.push([x, y], [x + Number(r.getAttribute("width")), y + Number(r.getAttribute("height"))]);
  }
  for (const p of svg.querySelectorAll("path.statemap-path")) {
    for (const m of p.getAttribute("d")!.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) pts.push([Number(m[1]), Number(m[2])]);
  }
  for (const c of svg.querySelectorAll("circle.statemap-dot")) pts.push([Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]);
  const map = {
    x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])),
    x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])),
  };
  const callouts = [...svg.querySelectorAll("g.statemap-callout")].map((g): Callout => {
    const t = g.querySelector("text")!;
    const spans = [...t.querySelectorAll("tspan")];
    const x = Number(spans[0]!.getAttribute("x"));
    const w = Math.max(...spans.map((s) => measuredLabelWidth(s.textContent!, SM_CALLOUT.fontSize) * 1.04));
    const anchor = t.getAttribute("text-anchor")!;
    const ys = spans.map((s) => Number(s.getAttribute("y")));
    const line = g.querySelector("line")!;
    const n = (a: string) => Number(line.getAttribute(a));
    const x0 = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x;
    return {
      abbr: g.getAttribute("data-state")!, anchor,
      box: {
        x0, x1: x0 + w,
        y0: ys[0]! - SM_CALLOUT.lineHeight / 2 - 0.35 * SM_CALLOUT.fontSize,
        y1: ys.at(-1)! + SM_CALLOUT.lineHeight / 2 - 0.35 * SM_CALLOUT.fontSize,
      },
      from: [n("x1"), n("y1")], to: [n("x2"), n("y2")],
    };
  });
  return { map, W: Number(svg.getAttribute("width")), H: Number(svg.getAttribute("height")), callouts };
}

const orient = (o: Pt, a: Pt, b: Pt): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Whether two segments cross or touch. */
function meet(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  const d = [orient(r, s, p), orient(r, s, q), orient(p, q, r), orient(p, q, s)];
  if (d[0]! * d[1]! < 0 && d[2]! * d[3]! < 0) return true;
  const within = (a: Pt, b: Pt, c: Pt) =>
    c[0] >= Math.min(a[0], b[0]) && c[0] <= Math.max(a[0], b[0]) && c[1] >= Math.min(a[1], b[1]) && c[1] <= Math.max(a[1], b[1]);
  return (d[0] === 0 && within(r, s, p)) || (d[1] === 0 && within(r, s, q)) || (d[2] === 0 && within(p, q, r)) || (d[3] === 0 && within(p, q, s));
}
/** Whether a segment passes through a box (its interior, shrunk by 0.5px). */
function through(p: Pt, q: Pt, b: Box): boolean {
  const s = { x0: b.x0 + 0.5, y0: b.y0 + 0.5, x1: b.x1 - 0.5, y1: b.y1 - 0.5 };
  for (let i = 0; i <= 200; i++) {
    const x = p[0] + ((q[0] - p[0]) * i) / 200;
    const y = p[1] + ((q[1] - p[1]) * i) / 200;
    if (x > s.x0 && x < s.x1 && y > s.y0 && y < s.y1) return true;
  }
  return false;
}
const outside = (b: Box, m: Box): boolean => b.x1 <= m.x0 || b.x0 >= m.x1 || b.y1 <= m.y0 || b.y0 >= m.y1;
const svgAt = (spec: ChartSpec, width: number, rows = ROWS) => renderStatemap(spec, rows, { width, medium: "html" });

describe("statemap callouts around the map (the gallery's tiles-labels and outline-labels)", () => {
  const CASES = [[TILES, 770], [TILES, 430], [OUTLINE, 770], [OUTLINE, 430]] as const;

  it("no two leaders meet, no leader crosses a callout's text, every callout lies outside the map and inside the svg", () => {
    for (const [spec, width] of CASES) {
      const m = measure(svgAt(spec, width));
      const at = `${spec.map!.layout ?? "tiles"} ${width}px`;
      expect(m.callouts, at).toHaveLength(3);
      for (const [i, a] of m.callouts.entries()) {
        expect(outside(a.box, m.map), `${at} ${a.abbr} outside the map`).toBe(true);
        expect(a.box.x0, at).toBeGreaterThanOrEqual(-0.5);
        expect(a.box.x1, at).toBeLessThanOrEqual(m.W + 0.5);
        expect(a.box.y0, at).toBeGreaterThanOrEqual(-0.5);
        expect(a.box.y1, at).toBeLessThanOrEqual(m.H + 0.5);
        // The leader ends on the map (or, for a state labelled in the Atlantic, at that label, which
        // can lie east of every state's outline).
        expect(a.to[0] > m.map.x0 && a.to[0] < m.map.x1 + 40 && a.to[1] > m.map.y0 && a.to[1] < m.map.y1, `${at} ${a.abbr} ends on the map`).toBe(true);
        for (const [j, b] of m.callouts.entries()) {
          expect(through(a.from, a.to, b.box), `${at} ${a.abbr} leader through ${b.abbr} text`).toBe(false);
          if (j > i) expect(meet(a.from, a.to, b.from, b.to), `${at} ${a.abbr} / ${b.abbr} leaders`).toBe(false);
        }
      }
    }
  });

  it("at 770px California's callout is left of the map and Maine's right of it; each takes the margin nearest its state", () => {
    const side = (spec: ChartSpec) => {
      const m = measure(svgAt(spec, 770));
      return Object.fromEntries(m.callouts.map((c) => [c.abbr,
        c.box.x1 <= m.map.x0 ? "left" : c.box.x0 >= m.map.x1 ? "right" : c.box.y1 <= m.map.y0 ? "above" : "below"]));
    };
    // Vermont's tile is in the grid's second row, under an empty cell: its leader runs up through
    // that cell rather than across New Hampshire's tile to the right.
    expect(side(TILES)).toEqual({ CA: "left", VT: "above", ME: "right" });
    // On the outline Vermont and DC are labelled in the Atlantic, at the map's right edge.
    expect(side(OUTLINE)).toEqual({ CA: "left", VT: "right", DC: "right" });
  });

  it("beside the map, a callout alone at its state's height has a level leader, a short one", () => {
    const m = measure(svgAt(TILES, 770));
    const ca = m.callouts.find((c) => c.abbr === "CA")!;
    expect(ca.from[1]).toBeCloseTo(ca.to[1], 1);
    // From the margin to the tile's abbreviation: CA is the grid's second column.
    expect(ca.to[0] - ca.from[0]).toBeLessThan(80);
  });

  it("at 430px the callouts sit in rows above and below the full-width map, each on the side nearer its state, in its states' order", () => {
    for (const spec of [TILES, OUTLINE]) {
      const svg = svgAt(spec, 430);
      const m = measure(svg);
      // The map is as wide as without callouts.
      const plain = measure(svgAt({ ...spec, map: { ...spec.map, labels: [] } } as ChartSpec, 430)).map;
      expect(m.map.x1 - m.map.x0).toBeCloseTo(plain.x1 - plain.x0, 1);
      for (const c of m.callouts) {
        expect(c.anchor).toBe("middle");
        const above = c.box.y1 <= m.map.y0;
        expect(above || c.box.y0 >= m.map.y1).toBe(true);
        // The nearer of the two: a state in the map's top half is labelled above it.
        const half = (m.map.y0 + m.map.y1) / 2;
        expect(above, `${c.abbr}`).toBe(c.to[1] < half);
      }
      // Left to right in their states' order, in each row.
      for (const row of [m.callouts.filter((c) => c.box.y1 <= m.map.y0), m.callouts.filter((c) => c.box.y0 >= m.map.y1)]) {
        const order = (key: (c: Callout) => number) => [...row].sort((a, b) => key(a) - key(b)).map((c) => c.abbr);
        expect(order((c) => c.box.x0)).toEqual(order((c) => c.to[0]));
      }
    }
  });

  it("a row above moves the map down by the row and its pad; the svg grows by it", () => {
    const m = measure(svgAt(TILES, 430));
    const above = m.callouts.filter((c) => c.box.y1 <= m.map.y0);
    expect(above.length).toBeGreaterThan(0);
    const rowH = Math.max(...above.map((c) => c.box.y1 - c.box.y0));
    expect(m.map.y0).toBeCloseTo(rowH + SM_CALLOUT.pad, 0);
  });

  it("a state nearest the map's bottom, between the side margins, is labelled below it", () => {
    for (const spec of [TILES, OUTLINE]) {
      const m = measure(svgAt(withLabels(spec, [{ state: "TX", text: "Texas" }, { state: "ND", text: "North Dakota" }]), 1000));
      const tx = m.callouts.find((c) => c.abbr === "TX")!;
      const nd = m.callouts.find((c) => c.abbr === "ND")!;
      expect(tx.box.y0).toBeGreaterThanOrEqual(m.map.y1);
      expect(nd.box.y1).toBeLessThanOrEqual(m.map.y0);
    }
  });

  it("the map stays centred where the margins allow, and moves only as far as its callouts need", () => {
    // One short callout on the left: at 1000px the full-size tile grid is centred.
    const one = measure(svgAt(withLabels(TILES, [{ state: "CA", text: "Most" }]), 1000));
    expect((one.map.x0 + one.map.x1) / 2).toBeCloseTo(500, 0);
    // A callout wider than the margin a centred map leaves pushes the map over just far enough.
    const long = measure(svgAt(withLabels(TILES, [{ state: "CA", text: "The most returns filed in any state" }]), 770));
    const ca = long.callouts[0]!;
    expect(long.map.x0 - ca.box.x1).toBeCloseTo(SM_CALLOUT.pad, 0);
    expect(long.map.x0).toBeGreaterThan((770 - 502) / 2 + 1);
    expect(long.map.x1 - long.map.x0).toBeCloseTo(502, 0);
    // In general, centred as far as the margins' callouts let it be: its left edge the centred one,
    // pushed right past the left margin's callouts or left past the right margin's. (The tile grid's
    // extent is its frame's: Alaska's tile is in its first column and Maine's in its last.)
    for (const width of [770, 620]) {
      const m = measure(svgAt(TILES, width));
      const gutter = (side: "end" | "start") => Math.max(0, ...m.callouts.filter((c) => c.anchor === side).map((c) => c.box.x1 - c.box.x0 + SM_CALLOUT.pad));
      const mapW = m.map.x1 - m.map.x0;
      const want = Math.min(Math.max((width - mapW) / 2, gutter("end")), width - gutter("start") - mapW);
      expect(m.map.x0).toBeCloseTo(want, 0);
    }
  });

  it("on the outline, a callout for a state labelled in the Atlantic ends at that label, and no callout's leader crosses an offshore label or leader", () => {
    const svg = svgAt(OUTLINE, 770);
    const m = measure(svg);
    const proxies = [...svg.querySelectorAll("rect.statemap-proxy")].map((r) => {
      const x = Number(r.getAttribute("x"));
      const y = Number(r.getAttribute("y"));
      return { abbr: r.getAttribute("data-state")!, box: { x0: x, y0: y, x1: x + Number(r.getAttribute("width")), y1: y + Number(r.getAttribute("height")) } };
    });
    expect(proxies.length).toBe(9);
    const offLeaders = [...svg.querySelectorAll(":scope > line")].map((l) => {
      const n = (a: string) => Number(l.getAttribute(a));
      return [[n("x1"), n("y1")], [n("x2"), n("y2")]] as [Pt, Pt];
    });
    for (const c of m.callouts) {
      for (const p of proxies) expect(through(c.from, c.to, p.box), `${c.abbr} through ${p.abbr}`).toBe(false);
      for (const [p, q] of offLeaders) expect(meet(c.from, c.to, p, q), `${c.abbr} meets an offshore leader`).toBe(false);
    }
    // Vermont's callout ends 3px past its offshore label, with no dot (the label's leader runs on).
    const vt = m.callouts.find((c) => c.abbr === "VT")!;
    const vtBox = proxies.find((p) => p.abbr === "VT")!.box;
    expect(vt.to[0]).toBeCloseTo(vtBox.x1 + 1, 1);
    expect(vt.to[1]).toBeCloseTo((vtBox.y0 + vtBox.y1) / 2, 1);
    expect(svg.querySelector('g.statemap-callout[data-state="VT"] circle')).toBeNull();
    expect(SM_OUTLINE.minLabelScale).toBe(0.45);
  });

  it("a margin whose leader would cross the offshore labels is passed over for one that does not", () => {
    // New York's nearest margin is the right, but a level leader from it at New York's height runs
    // through the column of offshore labels (Rhode Island's sits at that height).
    const svg = svgAt(withLabels(OUTLINE, [{ state: "NY", text: "New York" }]), 1000);
    const m = measure(svg);
    const ny = m.callouts[0]!;
    expect(ny.box.x0 >= m.map.x1).toBe(false);
    const proxies = [...svg.querySelectorAll("rect.statemap-proxy")].map((r) => {
      const x = Number(r.getAttribute("x"));
      const y = Number(r.getAttribute("y"));
      return { x0: x, y0: y, x1: x + Number(r.getAttribute("width")), y1: y + Number(r.getAttribute("height")) };
    });
    for (const b of proxies) expect(through(ny.from, ny.to, b)).toBe(false);
  });

  it("on an outline too small for abbreviations, DC's leader stops at the edge of its circle, with no dot", () => {
    const svg = svgAt(OUTLINE, 430);
    const c = svg.querySelector('g.statemap-callout[data-state="DC"]')!;
    expect(c.querySelector("circle")).toBeNull();
    const dot = svg.querySelector("circle.statemap-dot")!;
    const line = c.querySelector("line")!;
    const d = Math.hypot(Number(line.getAttribute("x2")) - Number(dot.getAttribute("cx")), Number(line.getAttribute("y2")) - Number(dot.getAttribute("cy")));
    expect(d).toBeCloseTo(SM_OUTLINE.dcRadius, 1);
  });

  it("callouts in a side margin stack in their states' order down it; a row's each wrap to an equal share of the width", () => {
    const m = measure(svgAt(withLabels(TILES, [{ state: "CA", text: "California" }, { state: "WA", text: "Washington" }, { state: "OR", text: "Oregon" }]), 770));
    expect(m.callouts.every((c) => c.anchor === "end")).toBe(true);
    expect([...m.callouts].sort((a, b) => a.box.y0 - b.box.y0).map((c) => c.abbr)).toEqual(["WA", "OR", "CA"]);
    const narrow = measure(svgAt(TILES, 430));
    for (const row of [narrow.callouts.filter((c) => c.box.y1 <= narrow.map.y0), narrow.callouts.filter((c) => c.box.y0 >= narrow.map.y1)]) {
      const share = (430 - SM_CALLOUT.rowGap * (row.length - 1)) / row.length;
      for (const c of row) expect(c.box.x1 - c.box.x0).toBeLessThanOrEqual(share + 0.01);
    }
  });

  it("the PNG export places the callouts exactly where the screen does at the same width", () => {
    for (const [spec, width] of CASES) {
      const host = document.createElement("div");
      document.body.append(host);
      mountChart(host, { spec, rows: ROWS, width });
      const live = host.querySelector<SVGSVGElement>(".figure-canvas svg.tbl-statemap")!;
      const w = Number(live.getAttribute("width"));
      const exp = buildExportSvg(spec, ROWS, { frame: { width: w + 2 * MARGIN, height: 900 } }).querySelector<SVGSVGElement>("svg.tbl-statemap")!;
      expect(Number(exp.getAttribute("width"))).toBe(w);
      const html = (s: SVGSVGElement) => [...s.querySelectorAll("g.statemap-callout")].map((g) => g.outerHTML);
      expect(html(exp)).toHaveLength(3);
      expect(html(exp)).toEqual(html(live));
      expect(exp.getAttribute("height")).toBe(live.getAttribute("height"));
      host.remove();
    }
  });
});
