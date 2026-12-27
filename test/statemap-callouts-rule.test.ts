// @vitest-environment jsdom
// Where a state map's callouts go (src/engine/marks/statemap-callouts.ts), and Hawaii's abbreviation.
// The rule is print's too: fixtures/statemap-callouts-print.txt is what print's own search
// (latex-templates, lua/tblchart_statemap_tuck.lua at f7b7d94, run under texlua with the web's 502px
// cap on the tile map) gives for the same inputs. The clearances are checked with this file's own
// geometry.
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { renderStatemap, layoutCallouts, statemapModel, SM_GEOM, SM_OUTLINE, type CalloutLayout, type StatemapLabel, type StatemapLayout } from "../src/engine/marks/statemap";
import { abbrCentre } from "../src/engine/marks/statemap-callouts";
import { attachStatemapHover } from "../src/engine/statemap-hover";

import { buildExportSvg } from "../src/embed/export-png";
import { MARGIN } from "../src/embed/figure-chrome";
import { STATE_TILES } from "../src/engine/assets/us-states-tiles";
import { STATE_CENTROIDS, STATE_PATHS } from "../src/engine/assets/us-states-outline";
import { US_STATES } from "../src/engine/us-states";
import { measuredLabelWidth } from "../src/engine/axes";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => document.body.replaceChildren());

const NAME: Record<string, string> = Object.fromEntries(US_STATES.map((s) => [s.abbr, s.name]));
const TEXT: Record<string, (a: string, i: number) => string> = {
  short: (a) => NAME[a]!,
  value: (a, i) => `${i === 0 ? "Highest: " : ""}${NAME[a]}, 12.3%`,
  long: (a) => `The state of ${NAME[a]} has seen its returns grow faster than the country as a whole, year after year`,
};
const OFFSHORE = ["VT", "NH", "MA", "RI", "CT", "NJ", "DE", "MD", "DC"];
const lay = (layout: StatemapLayout, width: number, kind: string, set: string[]): CalloutLayout =>
  layoutCallouts(set.map((abbr, i) => ({ state: { abbr }, text: TEXT[kind]!(abbr, i) })) as unknown as StatemapLabel[], layout, width);

type Pt = readonly [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }
const RINGS: Record<string, Pt[][]> = Object.fromEntries(Object.entries(STATE_PATHS).map(([a, d]) =>
  [a, d.split("M").filter(Boolean).map((r) => r.replace("Z", "").split("L").map((p) => p.split(",").map(Number) as unknown as Pt))]));
const inRings = (rings: Pt[][], x: number, y: number): boolean => {
  let odd = false;
  for (const r of rings) {
    r.forEach(([ax, ay], i) => {
      const [bx, by] = r[(i + 1) % r.length]!;
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) odd = !odd;
    });
  }
  return odd;
};
const tile = (a: string, f: CalloutLayout["frame"]): Box => {
  const t = STATE_TILES[a]!;
  const x = f.left + t.col * 42 * f.k;
  const y = f.top + t.row * 42 * f.k;
  return { x0: x, y0: y, x1: x + SM_GEOM.tile * f.k, y1: y + SM_GEOM.tile * f.k };
};
const gapBetween = (a: Box, b: Box): number => Math.max(b.x0 - a.x1, a.x0 - b.x1, b.y0 - a.y1, a.y0 - b.y1);
const samples = (p: Pt, q: Pt): Pt[] => Array.from({ length: 401 }, (_, i) => [p[0] + ((q[0] - p[0]) * i) / 400, p[1] + ((q[1] - p[1]) * i) / 400] as const);

describe("state map callouts: the same places as print", () => {
  const lines = readFileSync("test/fixtures/statemap-callouts-print.txt", "utf8").split(/\r?\n/).filter(Boolean);
  it("the fixture has every state alone at two widths, and sets of two and three, on both layouts, and reaches every pass of the search", () => {
    expect(lines.length).toBeGreaterThan(300);
    expect([...new Set(lines.map((line) => line.split("|")[1]))].sort()).toEqual(["clear", "margins", "relaxed"]);
  });
  // In parts, every line in one of them, so that no test runs near its timeout on a loaded machine.
  const PARTS = 8;
  it.each(Array.from({ length: PARTS }, (_, i) => i + 1))(`every line of it is placed as print places it (part %i of ${PARTS})`, (part) => {
    const mine = lines.filter((_, i) => i % PARTS === part - 1);
    expect(mine.length).toBeGreaterThan(300 / PARTS);
    for (const line of mine) {
      const [job, placed, k, left, top, height, ...rest] = line.split("|");
      const [layout, width, kind, set] = job!.split(" ") as [StatemapLayout, string, string, string];
      const l = lay(layout, Number(width), kind, set.split(","));
      expect(l.placed, job).toBe(placed);
      [l.frame.k, l.frame.left, l.frame.top, l.height].forEach((v, i) => expect(Math.abs(v - Number([k, left, top, height][i])), job).toBeLessThan(0.001));
      if (rest[0]!.startsWith("HI ") && rest.length > l.callouts.length) {
        const [dx, dy] = rest.shift()!.split(" ").slice(1).map(Number);
        const [x, y] = abbrCentre("HI", l.frame);
        expect(x - l.frame.left - STATE_CENTROIDS.HI![0] * l.frame.k, job).toBeCloseTo(dx!, 3);
        expect(y - l.frame.top - STATE_CENTROIDS.HI![1] * l.frame.k, job).toBeCloseTo(dy!, 3);
      }
      expect(rest).toHaveLength(l.callouts.length);
      rest.forEach((r, i) => {
        const c = l.callouts[i]!;
        const [abbr, side, dot, n, ...px] = r.split(" ");
        expect([c.label.state.abbr, c.side, String(c.dot), String(c.lines.length)], job).toEqual([abbr, side, dot, n]);
        [c.box.x0, c.box.y0, c.box.x1, c.box.y1, ...c.from, ...c.to].forEach((v, j) => expect(Math.abs(v - Number(px[j])), `${job} ${j}`).toBeLessThan(0.001));
      });
    }
  }, 60_000);
});

describe("state map callouts: near their states (E1)", () => {
  it("Illinois' callout sits in the empty cells above it, not over the map", () => {
    const l = lay("tiles", 720, "value", ["IL"]);
    const c = l.callouts[0]!;
    expect(l.frame.top).toBe(0);
    expect(l.height).toBe(334);
    expect(c.box.y0).toBeGreaterThan(tile("AK", l.frame).y1);
    expect(c.box.y1).toBeLessThan(tile("IL", l.frame).y0);
    expect(Math.hypot(c.to[0] - c.from[0], c.to[1] - c.from[1])).toBeLessThan(60);
  });

  it("a text is 6px clear of every tile and state; its leader starts 3px off it and ends on its own state", () => {
    for (const layout of ["tiles", "outline"] as const) {
      for (const width of [375, 720]) {
        for (const abbr of Object.keys(STATE_TILES)) {
          const l = lay(layout, width, "value", [abbr]);
          const at = `${layout} ${width} ${abbr}`;
          expect(l.placed, at).toBe("clear");
          const c = l.callouts[0]!;
          const { frame: f } = l;
          expect(c.box.x0, at).toBeGreaterThanOrEqual(-1e-6);
          expect(c.box.x1, at).toBeLessThanOrEqual(width + 1e-6);
          expect(c.box.y0, at).toBeGreaterThanOrEqual(-1e-6);
          expect(c.box.y1, at).toBeLessThanOrEqual(l.height + 1e-6);
          if (layout === "tiles") {
            expect(Object.keys(STATE_TILES).filter((a) => gapBetween(c.box, tile(a, f)) < 6 - 1e-6), at).toEqual([]);
          } else {
            const near = Object.keys(RINGS).filter((a) => RINGS[a]!.some((r) => r.some((p) => {
              const [x, y] = [f.left + p[0] * f.k, f.top + p[1] * f.k];
              return gapBetween(c.box, { x0: x, y0: y, x1: x, y1: y }) < 6 - 1e-6;
            })));
            expect(near, at).toEqual([]);
          }
          const off = c.side === "left" ? c.from[0] - c.box.x1 : c.side === "right" ? c.box.x0 - c.from[0] : c.side === "top" ? c.from[1] - c.box.y1 : c.box.y0 - c.from[1];
          expect(off, at).toBeCloseTo(3, 6);
          const [dx, dy] = [Math.abs(c.to[0] - c.from[0]), Math.abs(c.to[1] - c.from[1])];
          expect(c.side === "left" || c.side === "right" ? dy <= dx + 1e-6 : dx <= dy + 1e-6, `${at} leans at most 45 degrees`).toBe(true);
          if (c.dot && layout === "tiles") {
            const t = tile(abbr, f);
            expect(c.to[0] > t.x0 && c.to[0] < t.x1 && c.to[1] > t.y0 && c.to[1] < t.y1, at).toBe(true);
          } else if (c.dot) {
            const p: Pt = [(c.to[0] - f.left) / f.k, (c.to[1] - f.top) / f.k];
            expect(inRings(RINGS[abbr]!, p[0], p[1]), `${at} ends on its own shape`).toBe(true);
          } else expect(OFFSHORE, at).toContain(abbr);
        }
      }
    }
  });

  it("a text above or below makes the chart taller by exactly what it overhangs the map", () => {
    let grew = 0;
    for (const abbr of Object.keys(STATE_TILES)) {
      const l = lay("tiles", 430, "long", [abbr]);
      const c = l.callouts[0]!;
      const over = Math.max(0, c.box.y1 - l.map.y1);
      expect(l.map.y0).toBeCloseTo(l.frame.top, 6);
      if (l.frame.top > 0) expect(c.box.y0).toBeCloseTo(0, 6);
      expect(l.height).toBe(Math.ceil(l.map.y1 + over));
      if (l.height > Math.ceil(l.map.y1 - l.map.y0)) grew++;
    }
    expect(grew).toBeGreaterThan(5);
  });

  it("several callouts keep off each other: 6px between texts, 3px from a text to a leader, leaders apart", () => {
    const sets = [["IL", "SC"], ["KY", "MO", "NC"], ["CT", "NJ", "NH"], ["HI", "AK"], ["CO", "KS", "DE"], ["MA", "RI", "CT"], ["CA", "WA", "OR"]];
    for (const layout of ["tiles", "outline"] as const) {
      for (const width of [430, 720]) {
        for (const set of sets) {
          const l = lay(layout, width, "value", set);
          const at = `${layout} ${width} ${set}`;
          expect(l.placed, at).not.toBe("margins");
          l.callouts.forEach((a, i) => l.callouts.forEach((b, j) => {
            if (i === j) return;
            expect(gapBetween(a.box, b.box), at).toBeGreaterThanOrEqual(6 - 1e-6);
            for (const [x, y] of samples(a.from, a.to)) {
              expect(gapBetween({ x0: x, y0: y, x1: x, y1: y }, b.box), at).toBeGreaterThanOrEqual(3 - 1e-6);
              if (b.dot) expect(Math.hypot(x - b.to[0], y - b.to[1]), at).toBeGreaterThanOrEqual(3.5 - 1e-6);
            }
          }));
        }
      }
    }
  });
});

describe("state map callouts: the leader reaches the state (E2)", () => {
  it("it stops at the offshore label only for a text to the label's right; otherwise it runs to the state", () => {
    const seen = { label: 0, state: 0 };
    for (const width of [480, 560, 720, 975]) {
      for (const kind of ["short", "value", "long"]) {
        for (const abbr of OFFSHORE) {
          const l = lay("outline", width, kind, [abbr]);
          const c = l.callouts[0]!;
          const f = l.frame;
          const at = `${width} ${kind} ${abbr}`;
          const p: Pt = [f.left + STATE_CENTROIDS[abbr]![0] * f.k, f.top + STATE_CENTROIDS[abbr]![1] * f.k];
          const d = Math.hypot(c.to[0] - p[0], c.to[1] - p[1]);
          if (d <= SM_OUTLINE.dcRadius + 1e-6) {
            seen.state++;
            expect(c.dot, at).toBe(abbr !== "DC");
          } else {
            seen.label++;
            expect([c.side, c.dot], at).toEqual(["right", false]);
            expect(c.from[0], at).toBeGreaterThan(c.to[0]);
            expect(Math.abs(c.from[1] - c.to[1]), at).toBeLessThanOrEqual(c.from[0] - c.to[0] + 1e-6);
          }
        }
      }
    }
    expect(seen.label).toBeGreaterThan(20);
    expect(seen.state).toBeGreaterThan(3);
  });
});

describe("state map callouts: the search is bounded", () => {
  const three = (layout: StatemapLayout, width: number, set: string[], text: string): CalloutLayout =>
    layoutCallouts(set.map((abbr) => ({ state: { abbr }, text })) as unknown as StatemapLabel[], layout, width);
  it("very tall texts do not stall it (they took 4s and more without the bound)", () => {
    three("outline", 700, ["IL"], "Illinois"); // builds the land raster
    const from = performance.now();
    const l = three("outline", 720, ["KY", "MO", "NC"], "A\n".repeat(100));
    expect(performance.now() - from).toBeLessThan(2000);
    expect(l.callouts.map((c) => c.lines.length)).toEqual([100, 100, 100]);
  });

  it("a callout tries at most SM_PLACE.tries boxes a frame: where none of those fit, the margins take over", () => {
    // Without the bound a place turns up in the relaxed pass, after seconds.
    const text = `${"some words that wrap ".repeat(4)}\n`.repeat(14);
    expect(three("tiles", 1300, ["IL", "SC", "GA"], text).placed).toBe("margins");
  });
});

describe("Hawaii on the outline (E3)", () => {
  const spec = (labels: unknown[] = []): ChartSpec =>
    ({ chartType: "statemap", title: "t", data: "d.csv", map: { layout: "outline", labels } }) as unknown as ChartSpec;
  const rows = US_STATES.map((s, i) => ({ state: s.name, value: String(i) })) as unknown as TidyRow[];
  /** How near the islands' edges come to the abbreviation as drawn, px. */
  const room = (svg: Element): number => {
    const t = [...svg.querySelectorAll('text[data-state="HI"]')].find((e) => e.textContent === "HI")!;
    const [x, base] = [Number(t.getAttribute("x")), Number(t.getAttribute("y"))];
    const hw = measuredLabelWidth("HI", 10) / 2;
    const box = { x0: x - hw, x1: x + hw, y0: base - 7, y1: base };
    const d = svg.querySelector('g.statemap-state[data-state="HI"] path')!.getAttribute("d")!;
    let least = Infinity;
    for (const ring of d.split("M").filter(Boolean)) {
      const pts = ring.replace("Z", "").split("L").map((p) => p.split(",").map(Number) as unknown as Pt);
      pts.forEach((p, i) => { for (const [sx, sy] of samples(p, pts[(i + 1) % pts.length]!)) least = Math.min(least, gapBetween(box, { x0: sx, y0: sy, x1: sx, y1: sy })); });
    }
    return least;
  };

  it("its abbreviation is 1px clear of every island at every size that draws it, live and exported", () => {
    for (let width = 439; width <= 975; width += 67) {
      expect(room(renderStatemap(spec(), rows, { width, medium: "html", document })), `${width}`).toBeGreaterThanOrEqual(1 - 0.02);
    }
    const exp = buildExportSvg(spec(), rows, { frame: { width: 480 + 2 * MARGIN, height: 600 } });
    expect(room(exp.querySelector("svg.tbl-statemap")!)).toBeGreaterThanOrEqual(1 - 0.02);
  });

  it("it stays on its centroid where that is clear, and moves at most 5px where it is not", () => {
    const move = (k: number) => {
      const [x, y] = abbrCentre("HI", { k, left: 0, top: 0 });
      return Math.hypot(x - STATE_CENTROIDS.HI![0] * k, y - STATE_CENTROIDS.HI![1] * k);
    };
    expect(move(1)).toBeCloseTo(0, 9);
    expect(move(0.45)).toBeGreaterThan(0.4);
    for (let k = 0.45; k <= 1; k += 0.01) expect(move(k), k.toFixed(2)).toBeLessThanOrEqual(5);
  });

  it("in the fallback margins its callout ends by its abbreviation instead, as in print (CONFIG-SPEC map.labels)", () => {
    const text = "A state has rising returns ".repeat(5);
    const l = layoutCallouts(["HI", "MA", "RI"].map((abbr) => ({ state: { abbr }, text })) as unknown as StatemapLabel[], "outline", 480);
    expect(l.placed).toBe("margins");
    const c = l.callouts.find((x) => x.label.state.abbr === "HI")!;
    const y = l.frame.top + STATE_CENTROIDS.HI![1] * l.frame.k;
    expect(c.to[0]).toBeCloseTo(l.frame.left + STATE_CENTROIDS.HI![0] * l.frame.k, 6);
    expect(Math.abs(c.to[1] - y)).toBeCloseTo(SM_OUTLINE.fontSize / 2 + 4, 6);
  });

  it("a callout on it ends on the Big Island from every side", () => {
    const big = RINGS.HI!.reduce((a, b) => (extent(b) > extent(a) ? b : a));
    for (const width of [375, 480, 720, 975]) {
      for (const kind of ["short", "long"]) {
        const l = lay("outline", width, kind, ["HI"]);
        const c = l.callouts[0]!;
        expect(c.dot).toBe(true);
        expect(inRings([big], (c.to[0] - l.frame.left) / l.frame.k, (c.to[1] - l.frame.top) / l.frame.k), `${width} ${kind}`).toBe(true);
      }
    }
  });
});
const extent = (r: Pt[]): number => (Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0]))) * (Math.max(...r.map((p) => p[1])) - Math.min(...r.map((p) => p[1])));

describe("hover with a callout that narrows and lowers the map", () => {
  it("rings each state where it is drawn", () => {
    const rows = US_STATES.map((s, i) => ({ state: s.name, value: String(i) })) as unknown as TidyRow[];
    const spec = { chartType: "statemap", title: "t", data: "d.csv", map: { labels: [{ state: "ME", text: TEXT.long!("ME", 0) }, { state: "AK", text: TEXT.long!("AK", 1) }] } } as unknown as ChartSpec;
    const svg = renderStatemap(spec, rows, { width: 520, medium: "html", document });
    document.body.append(svg);
    const plain = renderStatemap({ ...spec, map: {} } as ChartSpec, rows, { width: 520, medium: "html", document });
    const at = (s: Element, a: string) => ["x", "y"].map((n) => Number(s.querySelector(`g[data-state="${a}"] rect.statemap-tile`)!.getAttribute(n)));
    expect(at(svg, "KS")).not.toEqual(at(plain, "KS"));
    const detach = attachStatemapHover(svg, { states: statemapModel(spec, rows).states, showTooltip: false });
    for (const a of ["KS", "ME", "AK", "HI"]) {
      svg.querySelector(`g.statemap-state[data-state="${a}"]`)!.dispatchEvent(new Event("pointerenter"));
      const ring = svg.querySelector(".statemap-ring")!;
      const [x, y] = at(svg, a);
      expect([Number(ring.getAttribute("x")), Number(ring.getAttribute("y"))]).toEqual([expect.closeTo(x! + 1, 2), expect.closeTo(y! + 1, 2)]);
    }
    detach();
  });
});
