// @vitest-environment jsdom
// `map.labels` callouts placed around the map: the two gallery cases Sylva flagged (callouts in a
// row below the map, their leaders running across it), at a card's width and a phone's, on both
// layouts. Leaders never meet, never cross a callout's text, and every callout sits outside the
// map; the PNG export places them as the screen does.
import { describe, it, expect, afterEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { renderStatemap, SM_CALLOUT, SM_OUTLINE } from "../src/engine/marks/statemap";
import { STATE_TILES } from "../src/engine/assets/us-states-tiles";
import { STATE_CENTROIDS, OUTLINE_VIEWBOX } from "../src/engine/assets/us-states-outline";
import { SM_GRID_H, layoutCallouts, type StatemapLabel } from "../src/engine/marks/statemap";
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

describe("statemap callouts: rows, offshore labels and dots (fix round 1)", () => {
  const one = (spec: ChartSpec, abbr: string, text: string) => withLabels(spec, [{ state: abbr, text }]);
  /** The map's offshore labels' boxes and leaders, as drawn. */
  const offshore = (svg: SVGSVGElement) => ({
    boxes: [...svg.querySelectorAll("rect.statemap-proxy")].map((r) => {
      const x = Number(r.getAttribute("x"));
      const y = Number(r.getAttribute("y"));
      return { abbr: r.getAttribute("data-state")!, box: { x0: x, y0: y, x1: x + Number(r.getAttribute("width")), y1: y + Number(r.getAttribute("height")) } };
    }),
    leaders: [...svg.querySelectorAll(":scope > line")].map((l) => {
      const n = (a: string) => Number(l.getAttribute(a));
      return [[n("x1"), n("y1")], [n("x2"), n("y2")]] as [Pt, Pt];
    }),
  });
  /** No callout leader through an offshore label or across an offshore leader (its own state's
   *  leader aside, which it may meet at the state). */
  const clearOfOffshore = (svg: SVGSVGElement, at: string) => {
    const m = measure(svg);
    const off = offshore(svg);
    for (const c of m.callouts) {
      for (const b of off.boxes) expect(through(c.from, c.to, b.box), `${at}: ${c.abbr} through ${b.abbr}`).toBe(false);
      for (const [p, q] of off.leaders) {
        // An offshore leader ending at this callout's own end point is its own state's.
        if (Math.hypot(q[0] - c.to[0], q[1] - c.to[1]) < 0.5) continue;
        expect(meet(c.from, c.to, p, q), `${at}: ${c.abbr} meets an offshore leader`).toBe(false);
      }
    }
    return m;
  };
  const dist = (c: Pt, p: Pt, q: Pt) => {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const t = Math.max(0, Math.min(1, ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(c[0] - p[0] - t * dx, c[1] - p[1] - t * dy);
  };
  /** The row nearer a state: above where its tile's centre (or centroid) is in the map's upper half. */
  const nearer = (layout: "tiles" | "outline", abbr: string) =>
    (layout === "outline" ? STATE_CENTROIDS[abbr]![1] / OUTLINE_VIEWBOX.height : (STATE_TILES[abbr]!.row * 42 + 20) / SM_GRID_H) < 0.5 ? "above" : "below";

  it("a callout in a row is in the row nearer its state: Massachusetts above the tiles at 430px", () => {
    const m = measure(svgAt(withLabels(TILES, [{ state: "AK", text: "Alaska" }, { state: "MA", text: "Massachusetts" }]), 430));
    const ma = m.callouts.find((c) => c.abbr === "MA")!;
    expect(ma.box.y1).toBeLessThanOrEqual(m.map.y0);
    // Its leader is short: down from the row to the tile in the grid's third row.
    expect(ma.to[1] - ma.from[1]).toBeLessThan(130);
  });

  it("a lone callout placed in a row, at any width, is in the row nearer its state (with nothing to collide with)", () => {
    // layoutCallouts is the placement the screen and the PNG both draw (see the export test above).
    // The Atlantic states, whose leaders can meet the offshore labels, are covered below.
    const atlantic = ["VT", "NH", "MA", "RI", "CT", "NJ", "DE", "MD", "DC"];
    let rows = 0;
    for (const layout of ["tiles", "outline"] as const) {
      for (const width of [360, 430, 520, 620, 770]) {
        for (const abbr of Object.keys(STATE_TILES).filter((a) => layout === "tiles" || !atlantic.includes(a))) {
          const labels = [{ state: { abbr }, text: "Most: California, 19,539,000 returns" }] as unknown as StatemapLabel[];
          for (const c of layoutCallouts(labels, layout, width).callouts) {
            if (c.side === "top" || c.side === "bottom") {
              rows++;
              expect(c.side === "top" ? "above" : "below", `${layout} ${width} ${c.label.state.abbr}`).toBe(nearer(layout, c.label.state.abbr));
            }
          }
        }
      }
    }
    expect(rows).toBeGreaterThan(100);
  });

  it("in rows on a labelled outline, a state mid-column in the Atlantic is reached without crossing the labels around it", () => {
    for (const width of [460, 480, 520]) {
      for (const abbr of ["RI", "DE", "MA", "MD", "CT", "NJ", "DC", "NH", "VT"]) {
        const svg = svgAt(one(OUTLINE, abbr, "A small state"), width);
        expect(svg.querySelectorAll("rect.statemap-proxy").length, `${width}px is labelled`).toBe(9);
        const m = clearOfOffshore(svg, `${width} ${abbr}`);
        expect(m.callouts).toHaveLength(1);
      }
    }
    // Rhode Island at 480px sits under VT, NH and MA and over CT, and the leaders of those labels
    // close off its state from above and below: its leader runs straight down from the row above
    // to a point just right of the column of labels, level with its own label, with no dot.
    const svg = svgAt(one(OUTLINE, "RI", "Rhode Island"), 480);
    const ri = measure(svg).callouts[0]!;
    const off = offshore(svg).boxes;
    const riBox = off.find((b) => b.abbr === "RI")!.box;
    expect(ri.anchor).toBe("middle");
    expect(ri.box.y1).toBeLessThanOrEqual(measure(svg).map.y0);
    expect(ri.from[0]).toBeCloseTo(ri.to[0], 1);
    expect(ri.to[1]).toBeCloseTo((riBox.y0 + riBox.y1) / 2, 1);
    for (const b of off) expect(ri.to[0]).toBeGreaterThan(b.box.x1);
    expect(ri.to[0]).toBeLessThan(480);
    expect(svg.querySelector('g.statemap-callout[data-state="RI"] circle')).toBeNull();
    // The map narrows only by the few px that point needs inside the chart.
    const plain = measure(svgAt({ ...OUTLINE, map: { ...OUTLINE.map, labels: [] } } as ChartSpec, 480)).map;
    const w = (b: Box) => b.x1 - b.x0;
    expect(w(measure(svg).map)).toBeLessThan(w(plain));
    expect(w(measure(svg).map)).toBeGreaterThan(w(plain) * 0.95);
    // Delaware, under New Jersey and over MD and DC, is reached at the state itself, with a dot.
    const de = svgAt(one(OUTLINE, "DE", "Delaware"), 480);
    expect(de.querySelector('g.statemap-callout[data-state="DE"] circle')).not.toBeNull();
  });

  it("where the Atlantic labels leave no arrangement free of collisions, the outline drops them and its callouts go in rows", () => {
    const spec = withLabels(OUTLINE, [
      { state: "MA", text: "Texas" }, { state: "RI", text: "Most: California, 19,539,000 returns" }, { state: "CT", text: "Fewest: Vermont, 315,250" },
    ]);
    const svg = svgAt(spec, 520);
    expect(svg.querySelectorAll("rect.statemap-proxy")).toHaveLength(0);
    expect(svg.querySelectorAll(":scope > text")).toHaveLength(0);
    const m = measure(svg);
    // Just under 45% of the 975px frame.
    expect(m.map.x1 - m.map.x0).toBeLessThan(0.45 * 975);
    expect(m.map.x1 - m.map.x0).toBeGreaterThan(0.4 * 975);
    for (const c of m.callouts) expect(c.anchor).toBe("middle");
    for (const [i, a] of m.callouts.entries()) {
      for (const [j, b] of m.callouts.entries()) {
        if (j > i) expect(meet(a.from, a.to, b.from, b.to), `${a.abbr}/${b.abbr}`).toBe(false);
        expect(through(a.from, a.to, b.box)).toBe(false);
      }
    }
  });

  it("several Atlantic states at once: no leader crosses another, an offshore label, or an offshore leader", () => {
    const sets = [["CT", "MD"], ["CT", "DC"], ["MD", "DC"], ["DC", "MD", "VA"], ["NJ", "DE", "MD"], ["MA", "RI", "CT"], ["VT", "NH", "ME"]];
    for (const width of [480, 520, 620]) {
      for (const set of sets) {
        const svg = svgAt(withLabels(OUTLINE, set.map((state) => ({ state, text: `${state} state` }))), width);
        const at = `${width} ${set.join(",")}`;
        const m = clearOfOffshore(svg, at);
        for (const [i, a] of m.callouts.entries()) {
          for (const [j, b] of m.callouts.entries()) {
            if (j > i) expect(meet(a.from, a.to, b.from, b.to), `${at} ${a.abbr}/${b.abbr}`).toBe(false);
            expect(through(a.from, a.to, b.box), `${at} ${a.abbr} through ${b.abbr}`).toBe(false);
          }
        }
      }
    }
  });

  it("no leader passes within a pixel of another callout's end dot", () => {
    const cases: Array<[ChartSpec, number, string[]]> = [
      [OUTLINE, 360, ["NH", "MA"]], [OUTLINE, 360, ["RI", "MA"]], [OUTLINE, 360, ["DC", "FL", "MD"]], [OUTLINE, 360, ["NY", "DC", "MN"]],
      [TILES, 520, ["MI", "OH", "WI"]], [TILES, 520, ["AL", "SC", "WV"]], [TILES, 430, ["NC", "AL", "NV"]], [TILES, 360, ["UT", "GA", "SC"]],
    ];
    for (const [spec, width, set] of cases) {
      const svg = svgAt(withLabels(spec, set.map((state, i) => ({ state, text: ["Texas", "Most: California, 19,539,000 returns", "Fewest: Vermont, 315,250"][i]! }))), width);
      const dots = [...svg.querySelectorAll("g.statemap-callout")].flatMap((g) => {
        const c = g.querySelector("circle");
        return c ? [{ abbr: g.getAttribute("data-state")!, at: [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))] as Pt }] : [];
      });
      for (const c of measure(svg).callouts) {
        for (const d of dots) {
          if (d.abbr === c.abbr) continue;
          expect(dist(d.at, c.from, c.to), `${spec.map!.layout ?? "tiles"} ${width} ${c.abbr} by ${d.abbr}'s dot`).toBeGreaterThanOrEqual(SM_CALLOUT.dotRadius + 1 - 0.01);
        }
      }
    }
  });
});

// Round 3: Sylva's notes on the gallery. "The California label should be allowed to the left of
// California, not above (as on png, which looks good)", and "png of state map has a lot of whitespace".
describe("statemap round 3: west-coast callouts left of the map; the PNG frame hugs the map", () => {
  const sideOf = (m: ReturnType<typeof measure>, abbr: string) => {
    const c = m.callouts.find((x) => x.abbr === abbr)!;
    return c.box.x1 <= m.map.x0 ? "left" : c.box.x0 >= m.map.x1 ? "right" : c.box.y1 <= m.map.y0 ? "above" : "below";
  };
  /** Nothing collides: leaders apart, none through text or an offshore label or across an offshore
   *  leader (its own state's aside), every callout inside the svg. */
  const clean = (svg: SVGSVGElement, at: string) => {
    const m = measure(svg);
    const boxes = [...svg.querySelectorAll("rect.statemap-proxy")].map((r) => {
      const x = Number(r.getAttribute("x"));
      const y = Number(r.getAttribute("y"));
      return { x0: x, y0: y, x1: x + Number(r.getAttribute("width")), y1: y + Number(r.getAttribute("height")) };
    });
    const offLeaders = [...svg.querySelectorAll(":scope > line")].map((l) => {
      const n = (a: string) => Number(l.getAttribute(a));
      return [[n("x1"), n("y1")], [n("x2"), n("y2")]] as [Pt, Pt];
    });
    for (const [i, a] of m.callouts.entries()) {
      expect(a.box.x0, at).toBeGreaterThanOrEqual(-0.5);
      expect(a.box.x1, at).toBeLessThanOrEqual(m.W + 0.5);
      for (const b of boxes) expect(through(a.from, a.to, b), `${at}: ${a.abbr} through an offshore label`).toBe(false);
      for (const [p, q] of offLeaders) {
        if (Math.hypot(q[0] - a.to[0], q[1] - a.to[1]) < 0.5) continue;
        expect(meet(a.from, a.to, p, q), `${at}: ${a.abbr} meets an offshore leader`).toBe(false);
      }
      for (const [j, b] of m.callouts.entries()) {
        if (j > i) expect(meet(a.from, a.to, b.from, b.to), `${at}: ${a.abbr}/${b.abbr} leaders`).toBe(false);
        if (j !== i) expect(through(a.from, a.to, b.box), `${at}: ${a.abbr} through ${b.abbr}`).toBe(false);
      }
    }
    return m;
  };

  it("on the outline, California's callout is left of the map at every card width that leaves the map readable beside it, as in the PNG", () => {
    // 568-728px: the svg of the gallery's 600-760px cards (a card is 32px wider than its map's svg).
    // Vermont and DC go in rows where the right margin would shrink the map below 45% as well.
    for (const width of [568, 608, 640, 668, 700, 728, 770, 920]) {
      const m = clean(svgAt(OUTLINE, width), `outline ${width}`);
      expect(sideOf(m, "CA"), `outline ${width}`).toBe("left");
      expect(m.map.x1 - m.map.x0, `outline ${width}`).toBeGreaterThanOrEqual(SM_OUTLINE.minLabelScale * 975 - 0.5);
    }
    // Narrower, a left margin would drop the map under 45%: California's callout goes above it.
    for (const width of [398, 468, 540]) expect(sideOf(clean(svgAt(OUTLINE, width), `outline ${width}`), "CA"), `${width}`).toBe("above");
  });

  it("a callout for Washington, Oregon, California or Alaska takes the left margin wherever it leaves the map readable", () => {
    const text = "Most: California, 19,539,000 returns";
    for (const [layout, spec, widths] of [["tiles", TILES, [520, 620, 770, 1000]], ["outline", OUTLINE, [620, 770, 1000]]] as const) {
      for (const width of widths) {
        for (const abbr of ["WA", "OR", "CA", "AK"]) {
          const m = clean(svgAt(withLabels(spec, [{ state: abbr, text }]), width), `${layout} ${width} ${abbr}`);
          expect(sideOf(m, abbr), `${layout} ${width} ${abbr}`).toBe("left");
        }
        // All three of the coast at once stack down the left margin.
        const coast = clean(svgAt(withLabels(spec, ["WA", "OR", "CA"].map((state) => ({ state, text: state }))), width), `${layout} ${width} coast`);
        for (const abbr of ["WA", "OR", "CA"]) expect(sideOf(coast, abbr), `${layout} ${width} coast ${abbr}`).toBe("left");
      }
    }
  });

  it("a lone callout for one of them is left of the map at exactly the widths where that margin leaves the map readable", () => {
    let left = 0;
    let rows = 0;
    for (const layout of ["tiles", "outline"] as const) {
      const natW = layout === "outline" ? OUTLINE_VIEWBOX.width : 502;
      const readable = layout === "outline" ? SM_OUTLINE.minLabelScale : SM_CALLOUT.minTile / 40;
      for (const [abbr, name] of [["WA", "Washington"], ["OR", "Oregon"], ["CA", "California"], ["AK", "Alaska"]]) {
        // One word: the callout never wraps, so its margin is its text's width and the pad.
        const gutter = measuredLabelWidth(name!, SM_CALLOUT.fontSize) * 1.04 + SM_CALLOUT.pad;
        for (let width = 300; width <= 1000; width += 5) {
          const k = Math.min(1, (width - gutter) / natW);
          if (Math.abs(k - readable) < 0.002) continue;
          const labels = [{ state: { abbr }, text: name }] as unknown as StatemapLabel[];
          const side = layoutCallouts(labels, layout, width).callouts[0]!.side;
          expect(side, `${layout} ${width} ${abbr}`).toBe(k >= readable ? "left" : side === "top" ? "top" : "bottom");
          if (k >= readable) left++;
          else rows++;
        }
      }
    }
    expect(left).toBeGreaterThan(500);
    expect(rows).toBeGreaterThan(100);
  });

  /** The export's map svg, its frame width, and the map's and callouts' extent across, in frame px. */
  const exported = (spec: ChartSpec, opts: Parameters<typeof buildExportSvg>[2] = {}, rows = ROWS) => {
    const root = buildExportSvg(spec, rows, opts);
    const svg = root.querySelector<SVGSVGElement>("svg.tbl-statemap")!;
    const [vx, , vw] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    expect(vw).toBe(Number(svg.getAttribute("width")));
    const at = (x: number) => Number(svg.getAttribute("x")) + x - vx!;
    const m = measure(svg);
    const tiles = [...svg.querySelectorAll("rect.statemap-tile")].map((r) => [Number(r.getAttribute("x")), Number(r.getAttribute("x")) + Number(r.getAttribute("width"))]);
    const xs = [...tiles.flat(), m.map.x0, m.map.x1, ...m.callouts.flatMap((c) => [c.box.x0, c.box.x1])];
    const legend = root.querySelector("g.tbl-scale-legend");
    return {
      root, svg, m, width: Number(root.getAttribute("width")),
      x0: at(Math.min(...xs)), x1: at(Math.max(...xs)), legendW: legend ? Number(legend.getAttribute("data-width")) : 0,
    };
  };
  const PLAIN = withLabels(TILES, []);

  it("the PNG frame is as wide as the map, its callouts and its legend need, plus the margins; the map is centred in it", () => {
    // The tile grid at full size, 502px: no 200px of white either side of it in a 1000px frame. (In
    // thousands, so that the legend is narrower than the grid.)
    const thousands = (ROWS as unknown as Array<Record<string, string>>).map((r) => ({ ...r, returns: String(Math.round(Number(r.returns) / 1000)) })) as unknown as TidyRow[];
    const plain = exported(PLAIN, {}, thousands);
    expect(plain.legendW).toBeLessThan(502);
    expect(plain.width).toBe(502 + 2 * MARGIN);
    expect(plain.x0).toBeCloseTo(MARGIN, 1);
    expect(plain.x1).toBeCloseTo(plain.width - MARGIN, 1);
    // With callouts: the layout of the 1000px frame's 920px map, its empty sides cut away.
    const labelled = exported(TILES);
    expect(labelled.width).toBeLessThan(1000);
    expect(labelled.width).toBe(Math.ceil(Math.max(labelled.legendW, labelled.x1 - labelled.x0)) + 2 * MARGIN);
    expect((labelled.x0 + labelled.x1) / 2).toBeCloseTo(labelled.width / 2, 0);
    const wide = measure(svgAt(TILES, 1000 - 2 * MARGIN));
    expect(labelled.m.callouts).toEqual(wide.callouts);
    // The title, legend, note and source are laid out in the narrower frame.
    expect(labelled.root.querySelector("image")!.getAttribute("x")).toBe(String(labelled.width - MARGIN - 150));
    // A legend wider than the map widens the frame to it (the full returns, in seven-digit numbers,
    // and a no-data swatch), the map centred in it.
    const wideLegend = exported(PLAIN);
    expect(wideLegend.legendW).toBeGreaterThan(502);
    expect(wideLegend.width).toBe(Math.ceil(wideLegend.legendW) + 2 * MARGIN);
    expect((wideLegend.x0 + wideLegend.x1) / 2).toBeCloseTo(wideLegend.width / 2, 0);
    // An outline (with or without callouts) fills the 920px map width already: the frame stays 1000px.
    expect(exported(OUTLINE).width).toBe(1000);
    expect(exported(withLabels(OUTLINE, [])).width).toBe(1000);
  });

  it("a caller-given export frame keeps its width", () => {
    for (const width of [1000, 1280, 640]) {
      const e = exported(TILES, { frame: { width, height: 750 } });
      expect(e.width).toBe(width);
      expect(Number(e.svg.getAttribute("width"))).toBe(width - 2 * MARGIN);
      expect(e.svg.getAttribute("viewBox")!.startsWith("0 0 ")).toBe(true);
    }
  });

  it("with an afterRender hook the frame keeps its 1000px width, so what the hook draws near the right edge stays in the PNG", () => {
    let seen = 0;
    const hooks = {
      afterRender: (svg: SVGSVGElement) => {
        seen = Number(svg.getAttribute("width"));
        const r = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect");
        r.setAttribute("class", "hook-mark");
        r.setAttribute("x", String(seen - 10));
        r.setAttribute("y", "0");
        r.setAttribute("width", "10");
        r.setAttribute("height", "10");
        svg.append(r);
      },
    };
    for (const spec of [PLAIN, TILES]) {
      // Without the hook the frame hugs the map; with it, the map's svg is the 920px the hook saw.
      expect(exported(spec).width).toBeLessThan(1000);
      const e = exported(spec, { hooks });
      expect(seen).toBe(1000 - 2 * MARGIN);
      expect(e.width).toBe(1000);
      expect(Number(e.svg.getAttribute("width"))).toBe(seen);
      expect(e.svg.getAttribute("viewBox")!.startsWith("0 0 ")).toBe(true);
      // The hook's mark, 10px in from the svg's right edge, is inside the viewBox the PNG shows.
      const [vx, , vw] = e.svg.getAttribute("viewBox")!.split(" ").map(Number);
      const mark = e.svg.querySelector("rect.hook-mark")!;
      expect(Number(mark.getAttribute("x")) + 10).toBeLessThanOrEqual(vx! + vw!);
    }
  });
});
