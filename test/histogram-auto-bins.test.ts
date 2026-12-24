// The automatic bin count is the same in every JavaScript engine: src/engine/histogram-bin.ts takes
// n^(-1/3) from + - * / alone (IEEE 754 rounds those one way everywhere) and Sturges' log2 from
// doubling, never from Math.pow, Math.cbrt or Math.log2, whose last bit is the implementation's.
import { afterEach, describe, expect, it, vi } from "vitest";
import { binWidthFactor, computeThresholds } from "../src/engine/histogram-bin";

afterEach(() => void vi.restoreAllMocks());

const bits = (x: number): string => {
  const v = new DataView(new ArrayBuffer(8));
  v.setFloat64(0, x);
  return v.getBigUint64(0).toString(16);
};
const up = (x: number): number => {
  const v = new DataView(new ArrayBuffer(8));
  v.setFloat64(0, x);
  v.setBigUint64(0, v.getBigUint64(0) + 1n);
  return v.getFloat64(0);
};
const down = (x: number): number => {
  const v = new DataView(new ArrayBuffer(8));
  v.setFloat64(0, x);
  v.setBigUint64(0, v.getBigUint64(0) - 1n);
  return v.getFloat64(0);
};
const binCount = (values: number[]): number => computeThresholds(values, {}).length - 1;

/** `n` values with range `range` and an IQR of 1: 0, then 1s, 1.5s and 2s, then `range`. */
const withRange = (n: number, range: number): number[] => {
  const quarter = Math.ceil(n / 4);
  return [0, ...Array(quarter).fill(1), ...Array(n - 2 - 2 * quarter).fill(1.5), ...Array(quarter).fill(2), range];
};

describe("automatic bin count is independent of the JavaScript engine", () => {
  it.each([["up", up], ["down", down]] as const)("does not move when Math.pow, cbrt, log2, log and exp are one bit %s", (_, nudge) => {
    // Ranges on the edge of a whole number of bins, where one bit of the power changes the count.
    const n = 486;
    const sets = [9, 13, 17, 21, 25].map((k) => withRange(n, k * 2 * binWidthFactor(n)));
    const sturges = [...Array(63).fill(4), 9]; // IQR 0, n = 64: log2 one bit up would give 8, not 7
    const before = [...sets, sturges].map(binCount);
    for (const f of ["pow", "cbrt", "log2", "log", "exp"] as const) {
      const real = Math[f] as (...a: number[]) => number;
      vi.spyOn(Math, f).mockImplementation((...a: number[]) => nudge(real(...a)));
    }
    expect([...sets, sturges].map(binCount)).toEqual(before);
    expect(before[5]).toBe(7);
  });

  it("is the exactly rounded n^fl(-1/3)", () => {
    // Computed in 45-digit decimal arithmetic. V8's Math.pow is one bit off at 1465 and 2894.
    const EXACT: Record<number, string> = {
      1: "3ff0000000000000",
      2: "3fe965fea53d6e3d",
      8: "3fe0000000000000",
      27: "3fd5555555555556",
      97: "3fcbdbb19eca748d",
      486: "3fc047c701807469",
      1000: "3fb999999999999b",
      1465: "3fb68a54b93d5bd3",
      1721: "3fb55cba50f0c6ef",
      2894: "3fb1f6d3c14dbde3",
      99519: "3f9618ce3bc6e597",
      1000000: "3f847ae147ae147c",
    };
    for (const [n, want] of Object.entries(EXACT)) expect(bits(binWidthFactor(Number(n))), `n = ${n}`).toBe(want);
  });

  it("stays within one ulp of Math.pow(n, -1/3), so ordinary counts are the ones it gave", () => {
    for (let n = 1; n <= 20000; n++) {
      const ours = binWidthFactor(n), theirs = Math.pow(n, -1 / 3);
      if (ours !== theirs) expect(ours === up(theirs) || up(ours) === theirs, `n = ${n}`).toBe(true);
    }
  });

  it("Sturges: ceil(log2 n) + 1 when the IQR is 0", () => {
    for (const [n, want] of [[5, 4], [8, 4], [9, 5], [1024, 11], [1025, 12]] as const) {
      const values = [...Array(n - 1).fill(4), 9];
      expect(binCount(values), `n = ${n}`).toBe(want);
    }
  });
});
