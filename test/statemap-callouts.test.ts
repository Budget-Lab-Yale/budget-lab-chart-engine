// @vitest-environment jsdom
// `map.labels` callouts as drawn, in the gallery's two cases, at a card's width and a phone's, on both
// layouts: leaders never meet and never cross a callout's text, and the PNG export places the callouts
// as the screen does and cuts its frame to them. Where they go is statemap-callouts-rule.test.ts's.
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
const svgAt = (spec: ChartSpec, width: number, rows = ROWS) => renderStatemap(spec, rows, { width, medium: "html" });

describe("statemap callouts around the map (the gallery's tiles-labels and outline-labels)", () => {
  const CASES = [[TILES, 770], [TILES, 430], [OUTLINE, 770], [OUTLINE, 430]] as const;

  it("no two leaders meet, no leader crosses a callout's text, every callout lies inside the svg", () => {
    for (const [spec, width] of CASES) {
      const m = measure(svgAt(spec, width));
      const at = `${spec.map!.layout ?? "tiles"} ${width}px`;
      expect(m.callouts, at).toHaveLength(3);
      for (const [i, a] of m.callouts.entries()) {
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
      for (const [p, q] of offLeaders) {
        // Its own state's leader may meet it at the state.
        if (Math.hypot(q[0] - c.to[0], q[1] - c.to[1]) < 0.5) continue;
        expect(meet(c.from, c.to, p, q), `${c.abbr} meets an offshore leader`).toBe(false);
      }
    }
    // DC's callout ends 3px past its offshore label, with no dot (the label's leader runs on).
    const dc = m.callouts.find((c) => c.abbr === "DC")!;
    const dcBox = proxies.find((p) => p.abbr === "DC")!.box;
    expect(dc.to[0]).toBeCloseTo(dcBox.x1 + 1, 1);
    expect(dc.to[1]).toBeCloseTo((dcBox.y0 + dcBox.y1) / 2, 1);
    expect(svg.querySelector('g.statemap-callout[data-state="DC"] circle')).toBeNull();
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
  it("on a narrow labelled outline, a state mid-column in the Atlantic is reached without crossing the labels around it", () => {
    for (const width of [460, 480, 520]) {
      for (const abbr of ["RI", "DE", "MA", "MD", "CT", "NJ", "DC", "NH", "VT"]) {
        const svg = svgAt(one(OUTLINE, abbr, "A small state"), width);
        expect(svg.querySelectorAll("rect.statemap-proxy").length, `${width}px is labelled`).toBe(9);
        const m = clearOfOffshore(svg, `${width} ${abbr}`);
        expect(m.callouts).toHaveLength(1);
      }
    }
  });

  it("where the Atlantic labels leave no arrangement free of collisions, the outline drops them and its callouts are placed on that", () => {
    const spec = withLabels(OUTLINE, [
      { state: "MA", text: "Texas" }, { state: "RI", text: "Most: California, 19,539,000 returns" }, { state: "NJ", text: "Fewest: Vermont, 315,250" },
    ]);
    const svg = svgAt(spec, 445);
    expect(svg.querySelectorAll("rect.statemap-proxy")).toHaveLength(0);
    expect(svg.querySelectorAll(":scope > text")).toHaveLength(0);
    const m = measure(svg);
    // Just under 45% of the 975px frame.
    expect(m.map.x1 - m.map.x0).toBeLessThan(0.45 * 975);
    expect(m.map.x1 - m.map.x0).toBeGreaterThan(0.4 * 975);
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

// Round 3: Sylva's note on the gallery, "png of state map has a lot of whitespace".
describe("statemap: the PNG frame hugs the map", () => {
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
