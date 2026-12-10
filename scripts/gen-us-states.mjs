#!/usr/bin/env node
/**
 * gen-us-states.mjs — write src/engine/assets/us-states-outline.ts: an SVG path and a label anchor
 * for each of the 50 states and DC, for the statemap's "outline" layout.
 *
 * Source: us-atlas@3 `states-albers-10m.json` (US Census Bureau cartographic boundary files, 2017
 * edition, 1:10m, redistributed by us-atlas under the ISC licence), already projected to Albers USA
 * (Alaska and Hawaii inset) in a 975x610 frame, so the engine ships no projection code.
 *
 * Simplification runs per topology arc, before arcs are joined into rings, so two states that share
 * a border get the same points along it and no sliver opens between them: coordinates round to 1
 * decimal, then Douglas-Peucker with a TOLERANCE (0.6 px) tolerance drops points (an arc's two ends
 * are always kept). Rounding alone left the module at 106 KB, over the 60 KB budget; 0.6 px brings
 * it to about 51 KB. A ring left with under three distinct points (an island smaller than the
 * tolerance) is dropped, and so is a ring not wholly inside the frame: us-atlas projects Alaska's
 * westernmost Aleutian islands to x < 0 (down to -57.7), where the 975x610 viewBox would clip them
 * anyway (small islands, a few px across; the module header gives the count).
 * The arithmetic runs on integer tenths of a pixel and Math.sqrt, both exact or correctly rounded,
 * so the output is byte-stable across machines (`--check`).
 * Centroids are d3 geoPath(null).centroid of the unsimplified state, rounded to 1 decimal.
 *
 * Usage:
 *   npm run gen-us-states                         write the module
 *   node scripts/gen-us-states.mjs --check [file] exit 1 if the file (default: the committed module)
 *                                                 differs from what this script would write
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { feature } from "topojson-client";
import { geoPath } from "../src/engine/vendor/d3-7.9.0.esm.min.js";
import { US_STATES } from "../src/engine/us-states.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_PATH = resolve(ROOT, "src/engine/assets/us-states-outline.ts");
const require = createRequire(import.meta.url);
const TOPO_PATH = require.resolve("us-atlas/states-albers-10m.json");
const ATLAS_VERSION = JSON.parse(readFileSync(require.resolve("us-atlas/package.json"), "utf8")).version;
/** Douglas-Peucker tolerance, in tenths of a pixel (0.6 px). */
const TOLERANCE = 6;
const WIDTH = 975;
const HEIGHT = 610;

const round1 = (v) => Math.round(v * 10) / 10;
const tenths = (v) => Math.round(v * 10);

/** Delta-decoded, transformed arcs: absolute coordinates in the 975x610 frame. */
function decodeArcs(topo) {
  const { scale: [sx, sy], translate: [tx, ty] } = topo.transform;
  return topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => {
      x += dx; y += dy;
      return [x * sx + tx, y * sy + ty];
    });
  });
}

/** Arc in integer tenths of a pixel, consecutive duplicates dropped, then Douglas-Peucker. */
function simplifyArc(points) {
  const q = [];
  for (const [x, y] of points) {
    const p = [tenths(x), tenths(y)];
    const last = q[q.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) q.push(p);
  }
  if (q.length < 3) return q;
  const keep = new Array(q.length).fill(false);
  keep[0] = keep[q.length - 1] = true;
  const stack = [[0, q.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = q[a];
    const [bx, by] = q[b];
    const len = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2);
    let far = -1;
    let farDist = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = q[i];
      // Distance to the chord; to the end point where the chord is a point (a closed arc).
      const d = len === 0 ? Math.sqrt((px - ax) ** 2 + (py - ay) ** 2)
        : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > farDist) { farDist = d; far = i; }
    }
    if (farDist > TOLERANCE) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  return q.filter((_, i) => keep[i]);
}

const inFrame = ([x, y]) => x >= 0 && x <= WIDTH * 10 && y >= 0 && y <= HEIGHT * 10;

/** Ring in tenths -> "Mx,yLx,y...Z", consecutive duplicates removed; null if under three distinct
 *  points, "off" if any point falls outside the frame. */
function ringPath(ring) {
  if (!ring.every(inFrame)) return "off";
  const pts = [];
  for (const p of ring) {
    const last = pts[pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  const first = pts[0];
  const end = pts[pts.length - 1];
  if (pts.length > 1 && first[0] === end[0] && first[1] === end[1]) pts.pop();
  if (pts.length < 3) return null;
  return "M" + pts.map(([x, y]) => `${x / 10},${y / 10}`).join("L") + "Z";
}

function geometryPath(geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  const rings = [];
  let dropped = 0;
  let offFrame = 0;
  for (const poly of polys) {
    for (const ring of poly) {
      const d = ringPath(ring);
      if (d === "off") offFrame++;
      else if (d) rings.push(d);
      else dropped++;
    }
  }
  return { d: rings.join(""), dropped, offFrame };
}

function build() {
  const topo = JSON.parse(readFileSync(TOPO_PATH, "utf8"));
  const byFips = new Map(US_STATES.map((s) => [s.fips, s]));
  const abs = decodeArcs(topo);
  const simplified = { type: "Topology", arcs: abs.map(simplifyArc), objects: topo.objects };
  const unsimplified = { type: "Topology", arcs: abs, objects: topo.objects };
  const pathOf = geoPath(null);

  const paths = {};
  const centroids = {};
  let dropped = 0;
  let offFrame = 0;
  for (const g of topo.objects.states.geometries) {
    const s = byFips.get(g.id);
    if (!s) throw new Error(`us-atlas state ${g.id} (${g.properties?.name}) is not in US_STATES`);
    if (s.name !== g.properties?.name) throw new Error(`FIPS ${g.id}: us-atlas "${g.properties?.name}" vs US_STATES "${s.name}"`);
    const r = geometryPath(feature(simplified, g).geometry);
    if (!r.d) throw new Error(`${s.abbr}: no ring survives simplification`);
    paths[s.abbr] = r.d;
    dropped += r.dropped;
    offFrame += r.offFrame;
    const [cx, cy] = pathOf.centroid(feature(unsimplified, g));
    centroids[s.abbr] = [round1(cx), round1(cy)];
  }
  const missing = US_STATES.filter((s) => !(s.abbr in paths)).map((s) => s.abbr);
  if (missing.length) throw new Error(`us-atlas has no outline for ${missing.join(", ")}`);

  const abbrs = Object.keys(paths).sort();
  const lines = [
    "// GENERATED by scripts/gen-us-states.mjs -- do not edit by hand. Regenerate: npm run gen-us-states",
    `// Source: US Census Bureau cartographic boundary files (2017, 1:10m) via us-atlas@${ATLAS_VERSION}`,
    "// states-albers-10m.json (ISC licence, Copyright 2013-2019 Michael Bostock), pre-projected to",
    `// Albers USA (Alaska and Hawaii inset) in a ${WIDTH}x${HEIGHT} frame. Arcs rounded to 1 decimal and`,
    `// simplified (Douglas-Peucker, ${TOLERANCE / 10} px); ${dropped} ring(s) left under three points dropped, and`,
    `// ${offFrame} ring(s) not wholly inside the frame (Alaska's westernmost Aleutians, x < 0).`,
    "",
    `export const OUTLINE_VIEWBOX: { readonly width: ${WIDTH}; readonly height: ${HEIGHT} } = { width: ${WIDTH}, height: ${HEIGHT} };`,
    "",
    "/** State abbreviation -> SVG path `d`, in OUTLINE_VIEWBOX coordinates. */",
    "export const STATE_PATHS: Readonly<Record<string, string>> = {",
    ...abbrs.map((a) => `  ${a}: "${paths[a]}",`),
    "};",
    "",
    "/** State abbreviation -> label anchor [x, y]: the unsimplified outline's area centroid. */",
    "export const STATE_CENTROIDS: Readonly<Record<string, [number, number]>> = {",
    ...abbrs.map((a) => `  ${a}: [${centroids[a][0]}, ${centroids[a][1]}],`),
    "};",
    "",
  ];
  return lines.join("\n");
}

const args = process.argv.slice(2);
const out = build();
if (args[0] === "--check") {
  const target = args[1] ? resolve(args[1]) : OUT_PATH;
  let current = "";
  try { current = readFileSync(target, "utf8"); } catch { /* missing file: differs */ }
  if (current !== out) {
    console.error(`${target} differs from the generator's output; run npm run gen-us-states`);
    process.exit(1);
  }
  console.log(`${target} is up to date`);
} else {
  writeFileSync(OUT_PATH, out);
  console.log(`wrote ${OUT_PATH} (${Buffer.byteLength(out)} bytes)`);
}
