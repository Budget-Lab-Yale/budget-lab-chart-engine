import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { US_STATES, matchState } from "../src/engine/us-states";
import { STATE_TILES } from "../src/engine/assets/us-states-tiles";
import { OUTLINE_VIEWBOX, STATE_PATHS, STATE_CENTROIDS } from "../src/engine/assets/us-states-outline";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTLINE_FILE = join(ROOT, "src/engine/assets/us-states-outline.ts");
const GEN = join(ROOT, "scripts/gen-us-states.mjs");
const ABBRS = US_STATES.map((s) => s.abbr);

describe("US_STATES", () => {
  it("51 states, unique abbr and fips", () => {
    expect(US_STATES).toHaveLength(51);
    expect(new Set(ABBRS).size).toBe(51);
    expect(new Set(US_STATES.map((s) => s.fips)).size).toBe(51);
    expect(new Set(US_STATES.map((s) => s.name.toLowerCase())).size).toBe(51);
    for (const s of US_STATES) {
      expect(s.abbr).toMatch(/^[A-Z]{2}$/);
      expect(s.fips).toMatch(/^\d{2}$/);
    }
    expect(US_STATES.find((s) => s.abbr === "DC")).toEqual({ name: "District of Columbia", abbr: "DC", fips: "11" });
    expect(US_STATES.find((s) => s.abbr === "CA")?.fips).toBe("06");
  });
});

describe("matchState", () => {
  it("matches DC from every key form (Review Focus 1)", () => {
    for (const k of ["District of Columbia", "DC", "dc", "11", "Washington, D.C.", "district of columbia"]) {
      expect(matchState(k)?.abbr, k).toBe("DC");
    }
  });

  it("returns null for non-state rows", () => {
    for (const k of ["Puerto Rico", "United States", "", "  ", "PR", "72", "0", "00", "99", "Cal", "006", "1.0"]) {
      expect(matchState(k), k).toBeNull();
    }
  });

  it("matches name and abbr case-insensitively, FIPS with or without the leading zero", () => {
    expect(matchState("california")?.abbr).toBe("CA");
    expect(matchState("CALIFORNIA")?.abbr).toBe("CA");
    expect(matchState("ca")?.abbr).toBe("CA");
    expect(matchState("6")?.abbr).toBe("CA");
    expect(matchState("06")?.abbr).toBe("CA");
    expect(matchState(" New York ")?.abbr).toBe("NY");
    expect(matchState("Washington")?.abbr).toBe("WA");
    expect(matchState("53")?.abbr).toBe("WA");
  });

  it("matches every state by its own name, abbr and fips", () => {
    for (const s of US_STATES) {
      expect(matchState(s.name)).toBe(s);
      expect(matchState(s.abbr)).toBe(s);
      expect(matchState(s.fips)).toBe(s);
    }
  });
});

describe("STATE_TILES", () => {
  it("has 51 unique cells within 12x8, one per state", () => {
    const keys = Object.keys(STATE_TILES);
    expect(keys.sort()).toEqual([...ABBRS].sort());
    const cells = new Set<string>();
    for (const { row, col } of Object.values(STATE_TILES)) {
      expect(Number.isInteger(row) && row >= 0 && row < 8).toBe(true);
      expect(Number.isInteger(col) && col >= 0 && col < 12).toBe(true);
      cells.add(`${row},${col}`);
    }
    expect(cells.size).toBe(51);
  });

  it("is the Data Book's grid (irs-databook site_map.R STATE_GRID)", () => {
    expect(STATE_TILES.AK).toEqual({ row: 0, col: 0 });
    expect(STATE_TILES.ME).toEqual({ row: 0, col: 11 });
    expect(STATE_TILES.WA).toEqual({ row: 2, col: 1 });
    expect(STATE_TILES.DC).toEqual({ row: 5, col: 9 });
    expect(STATE_TILES.HI).toEqual({ row: 7, col: 0 });
    expect(STATE_TILES.TX).toEqual({ row: 7, col: 4 });
    expect(STATE_TILES.FL).toEqual({ row: 7, col: 9 });
  });
});

describe("outline asset", () => {
  it("has the 975x610 viewbox", () => {
    expect(OUTLINE_VIEWBOX).toEqual({ width: 975, height: 610 });
  });

  it("has 51 non-empty paths inside the viewbox", () => {
    expect(Object.keys(STATE_PATHS).sort()).toEqual([...ABBRS].sort());
    for (const [abbr, d] of Object.entries(STATE_PATHS)) {
      expect(d, abbr).toMatch(/^M[-\d.,MLZ ]+Z$/);
      const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      expect(nums.length, abbr).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < nums.length; i += 2) {
        expect(nums[i]!, abbr).toBeGreaterThanOrEqual(0);
        expect(nums[i]!, abbr).toBeLessThanOrEqual(OUTLINE_VIEWBOX.width);
        expect(nums[i + 1]!, abbr).toBeGreaterThanOrEqual(0);
        expect(nums[i + 1]!, abbr).toBeLessThanOrEqual(OUTLINE_VIEWBOX.height);
      }
    }
  });

  it("places each centroid inside its state's bounding box", () => {
    expect(Object.keys(STATE_CENTROIDS).sort()).toEqual([...ABBRS].sort());
    for (const [abbr, d] of Object.entries(STATE_PATHS)) {
      const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      const xs = nums.filter((_, i) => i % 2 === 0);
      const ys = nums.filter((_, i) => i % 2 === 1);
      const [cx, cy] = STATE_CENTROIDS[abbr]!;
      expect(cx, abbr).toBeGreaterThanOrEqual(Math.min(...xs));
      expect(cx, abbr).toBeLessThanOrEqual(Math.max(...xs));
      expect(cy, abbr).toBeGreaterThanOrEqual(Math.min(...ys));
      expect(cy, abbr).toBeLessThanOrEqual(Math.max(...ys));
    }
    // Albers USA insets: Alaska bottom left, Hawaii right of it, Maine top right.
    expect(STATE_CENTROIDS.AK![0]).toBeLessThan(250);
    expect(STATE_CENTROIDS.AK![1]).toBeGreaterThan(450);
    expect(STATE_CENTROIDS.ME![0]).toBeGreaterThan(850);
    expect(STATE_CENTROIDS.ME![1]).toBeLessThan(150);
  });

  it("outline asset under 60 KB", () => {
    expect(Buffer.byteLength(readFileSync(OUTLINE_FILE, "utf8"))).toBeLessThan(61440);
  });

  it("generator is deterministic (--check passes on the committed file)", () => {
    expect(() => execFileSync(process.execPath, [GEN, "--check"], { stdio: "pipe" })).not.toThrow();
  });

  it("--check fails on a file that differs from the generator's output", () => {
    const dir = mkdtempSync(join(tmpdir(), "us-states-"));
    try {
      const tampered = join(dir, "us-states-outline.ts");
      writeFileSync(tampered, readFileSync(OUTLINE_FILE, "utf8").replace("M", "M1"));
      const r = spawnSync(process.execPath, [GEN, "--check", tampered], { stdio: "pipe" });
      expect(r.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
