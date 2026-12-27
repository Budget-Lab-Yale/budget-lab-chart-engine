// `color_scale`: the shared value-to-colour scale (src/engine/color-scale.ts) and its spec rules
// (src/spec/color-scale-spec.ts). Each block backs a sentence of CONFIG-SPEC "Colour scale
// (`color_scale`)".
import { describe, it, expect } from "vitest";
import { buildColorScale, type ColorScale } from "../src/engine/color-scale";
import { READS_AT, seenLightness } from "../src/engine/callout-ink";
import { rampScale } from "../src/engine/palette";
import { validateSpec } from "../src/spec/validate";
import { validateColorScale } from "../src/spec/color-scale-spec";
import { CHART_SPEC_SCHEMA } from "../src/spec/schema";
import { tokens } from "../src/theme/tokens";
import { d3 } from "../src/engine/vendor";
import type { ChartSpec, ColorScaleSpec } from "../src/spec/types";

const tier = (hue: string, t: number): string => (tokens.scales as Record<string, Record<string, string>>)[hue]![String(t)]!;
const GREY_50 = tier("grey", 50);
const range = (lo: number, hi: number): number[] => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);

function luminance(color: string): number {
  const c = d3.rgb(color);
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** Class index of v: the step whose fill it takes (fills are distinct in these scales). */
const classOf = (s: ColorScale, v: number): number => s.steps.findIndex((st) => st.fill === s.color(v)!.fill);

const isHex = (c: string): boolean => /^#[0-9A-Fa-f]{6}$/.test(c);

describe("stepped sequential scale", () => {
  it("quantile over 51 values gives 5 classes of 10-11 values each", () => {
    const values = range(1, 51);
    const s = buildColorScale({}, values);
    expect(s.steps).toHaveLength(5);
    expect(s.breaks).toHaveLength(4);
    const counts = [0, 0, 0, 0, 0];
    for (const v of values) counts[classOf(s, v)]! += 1;
    for (const c of counts) {
      expect(c).toBeGreaterThanOrEqual(10);
      expect(c).toBeLessThanOrEqual(11);
    }
  });

  it("defaults to blue, light to dark, the ramp's tonal tiers", () => {
    const s = buildColorScale({}, range(1, 51));
    expect(s.steps.map((st) => st.fill)).toEqual(rampScale("blue", 5));
    expect(s.steps.map((st) => st.fill)).toEqual([tier("blue", 100), tier("blue", 300), tier("blue", 400), tier("blue", 600), tier("blue", 700)]);
    expect(buildColorScale({ hue: "green", classes: 3 }, range(1, 9)).steps.map((st) => st.fill)).toEqual([tier("green", 100), tier("green", 400), tier("green", 700)]);
    // An alias reads as its hue.
    expect(buildColorScale({ hue: "purple" }, range(1, 51)).steps.map((st) => st.fill)).toEqual(rampScale("violet", 5));
  });

  it("equal gives equal-width breaks across the values' range", () => {
    const s = buildColorScale({ breaks: "equal" }, [0, 3, 100, 50]);
    expect(s.breaks).toEqual([20, 40, 60, 80]);
    expect(s.domain).toEqual([0, 100]);
  });

  it("classes sets the class count", () => {
    expect(buildColorScale({ classes: 7 }, range(1, 70)).steps).toHaveLength(7);
    expect(buildColorScale({ classes: 3, breaks: "equal" }, [0, 30]).breaks).toEqual([10, 20]);
  });

  it("explicit breaks [0, 10, 20] give 4 classes, each from its break inclusive to the next exclusive", () => {
    const s = buildColorScale({ breaks: [0, 10, 20] }, [-5, 5, 15, 25]);
    expect(s.breaks).toEqual([0, 10, 20]);
    expect(s.steps).toHaveLength(4);
    expect(s.steps.map((st) => st.fill)).toEqual(rampScale("blue", 4));
    expect(classOf(s, -5)).toBe(0);
    expect(classOf(s, 0)).toBe(1);
    expect(classOf(s, 9.99)).toBe(1);
    expect(classOf(s, 10)).toBe(2);
    expect(classOf(s, 20)).toBe(3);
    expect(s.steps.map((st) => [st.from, st.to])).toEqual([[-5, 0], [0, 10], [10, 20], [20, 25]]);
  });

  it("explicit breaks keep every class even when the values leave some empty", () => {
    const s = buildColorScale({ breaks: [0, 10, 20] }, [12, 13]);
    expect(s.steps).toHaveLength(4);
    expect(s.steps.map((st) => [st.from, st.to])).toEqual([[0, 0], [0, 10], [10, 20], [20, 20]]);
  });
});

describe("diverging scale", () => {
  const values = range(-10, 10);

  it("below the midpoint takes hues[0], above takes hues[1], the middle of an odd count is neutral grey", () => {
    const s = buildColorScale({ type: "diverging" }, values);
    expect(s.midpoint).toBe(0);
    expect(s.steps).toHaveLength(5);
    const amber = rampScale("amber", 7);
    const blue = rampScale("blue", 7);
    expect(amber).toContain(s.color(-9)!.fill);
    expect(blue).toContain(s.color(9)!.fill);
    expect(s.color(0)!.fill).toBe(GREY_50);
    expect(s.steps[2]!.fill).toBe(GREY_50);
    // Darkest farthest from the midpoint, on both sides.
    expect(s.steps.map((st) => st.fill)).toEqual([...rampScale("amber", 2).reverse(), GREY_50, ...rampScale("blue", 2)]);
  });

  it("breaks are symmetric about the midpoint", () => {
    const s = buildColorScale({ type: "diverging", hues: ["red", "green"], midpoint: 1, breaks: "equal", classes: 7 }, [-6, 1, 3]);
    // Widest distance from the midpoint is 7; the 7 classes split [-6, 8] into equal widths of 2.
    expect(s.domain).toEqual([-6, 8]);
    expect(s.breaks).toEqual([-4, -2, 0, 2, 4, 6]);
    expect(s.steps.map((st) => st.fill)).toEqual([...rampScale("red", 3).reverse(), GREY_50, ...rampScale("green", 3)]);
    expect(s.color(-6)!.fill).toBe(tier("red", 700));
    expect(s.color(1)!.fill).toBe(GREY_50);
  });

  it("quantile splits the values by their distance from the midpoint", () => {
    const s = buildColorScale({ type: "diverging" }, values);
    // 21 distances 0,1,1,...,10,10: the nearest fifth (|v| < 2) is grey, the next two fifths (|v| < 6) light.
    expect(s.breaks).toEqual([-6, -2, 2, 6]);
  });

  it("an even count has no grey class: the midpoint is a break", () => {
    const s = buildColorScale({ type: "diverging", classes: 4, breaks: "equal" }, values);
    expect(s.breaks).toEqual([-5, 0, 5]);
    expect(s.steps.map((st) => st.fill)).not.toContain(GREY_50);
    expect(rampScale("amber", 7)).toContain(s.color(-1)!.fill);
    expect(rampScale("blue", 7)).toContain(s.color(1)!.fill);
  });
});

describe("diverging neutral class", () => {
  const AMBER = rampScale("amber", 7);
  const BLUE = rampScale("blue", 7);

  it("explicit breaks: the class with the midpoint strictly inside is neutral; none when the midpoint is a break", () => {
    const a = buildColorScale({ type: "diverging", breaks: [-5, 5, 10] }, [-8, 0, 12]);
    expect(a.steps.map((st) => st.fill)).toEqual([tier("amber", 400), GREY_50, tier("blue", 100), tier("blue", 700)]);
    expect(a.color(0)!.fill).toBe(GREY_50);
    const b = buildColorScale({ type: "diverging", breaks: [0, 5, 10, 20] }, [-8, 0, 12]);
    expect(b.steps.map((st) => st.fill)).not.toContain(GREY_50);
    // A value on a break belongs to the class above: 0 opens the lowest hues[1] class.
    expect(b.color(0)!.fill).toBe(b.steps[1]!.fill);
    expect(BLUE).toContain(b.color(0)!.fill);
    expect(b.steps[0]!.fill).toBe(tier("amber", 400));
  });

  it("odd count: many values at the midpoint still draw neutral, values off it do not", () => {
    // 51 states, 11 exactly 0, the rest +-2..+-40.
    const values = [...(Array(11).fill(0) as number[]), ...range(1, 20).flatMap((i) => [2 * i, -2 * i])];
    expect(values).toHaveLength(51);
    const s = buildColorScale({ type: "diverging" }, values);
    expect(s.breaks).toEqual([-20, -1, 1, 20]);
    expect(s.color(0)!.fill).toBe(GREY_50);
    expect(s.color(2)!.fill).toBe(tier("blue", 100));
    expect(s.color(-2)!.fill).toBe(tier("amber", 100));
    expect(s.color(40)!.fill).toBe(tier("blue", 700));
  });

  it("odd count: an outer break that collapses into the neutral class is dropped", () => {
    const values = [...(Array(40).fill(0) as number[]), 3, -3, 5, -5, 7, -7, 9, -9, 11, -11, 13];
    const s = buildColorScale({ type: "diverging" }, values);
    // Distance quantiles at 1/5 and 3/5 are both 0: neutral reaches half way to 3.
    expect(s.breaks).toEqual([-1.5, 1.5]);
    expect(s.color(0)!.fill).toBe(GREY_50);
    expect(s.color(3)!.fill).toBe(tier("blue", 400));
    expect(s.color(-13)!.fill).toBe(tier("amber", 400));
  });

  it("every value at the midpoint: one neutral class, odd or even count, either mode", () => {
    for (const cfg of [{}, { classes: 4 }, { breaks: "equal" as const }, { classes: 6, breaks: "equal" as const }]) {
      const s = buildColorScale({ type: "diverging", midpoint: 2, ...cfg }, Array(51).fill(2) as number[]);
      expect(s.breaks).toEqual([]);
      expect(s.steps.map((st) => st.fill)).toEqual([GREY_50]);
      expect(s.color(2)!.fill).toBe(GREY_50);
      expect(buildColorScale({ type: "diverging", ...cfg }, []).steps.map((st) => st.fill)).toEqual([GREY_50]);
    }
  });

  it("even count: the midpoint is a break and a value on it takes the lightest hues[1] shade", () => {
    const s = buildColorScale({ type: "diverging", classes: 4 }, [...(Array(11).fill(0) as number[]), ...range(1, 20).flatMap((i) => [2 * i, -2 * i])]);
    expect(s.breaks).toContain(0);
    expect(s.steps.map((st) => st.fill)).not.toContain(GREY_50);
    expect(s.color(0)!.fill).toBe(tier("blue", 100));
    expect(AMBER).toContain(s.color(-2)!.fill);
  });
});

describe("class index and counts (the legend's linked hover reads them)", () => {
  it("classOf(v) is the index of the step whose fill v takes; -1 for a non-finite value", () => {
    const values = [3, 8, 8, 13, 21, 34, 55, 89, 144, 233, -4, 0];
    for (const cfg of [{}, { breaks: "equal" as const }, { breaks: [0, 50, 100] }, { type: "diverging" as const }, { type: "diverging" as const, classes: 4 as const }]) {
      const s = buildColorScale(cfg, values);
      for (const v of [...values, -1000, 1000]) expect(s.classOf(v)).toBe(classOf(s, v));
      expect(s.classOf(Number.NaN)).toBe(-1);
      expect(s.classOf(Infinity)).toBe(-1);
    }
  });

  it("each step counts the values that fall in it", () => {
    const values = [1, 2, 2, 3, 40, 41, 99, Number.NaN];
    const s = buildColorScale({ breaks: [10, 50] }, values);
    expect(s.steps.map((st) => st.count)).toEqual([4, 2, 1]);
    // An empty class counts 0.
    expect(buildColorScale({ breaks: [0, 10, 20] }, [5, 6]).steps.map((st) => st.count)).toEqual([0, 2, 0, 0]);
  });
});

describe("ink and no-data", () => {
  const HUES = ["blue", "amber", "violet", "green", "red", "rose", "russet", "grey"] as const;

  it("every fill's ink is white or the heading colour, whichever differs more in lightness", () => {
    const vs = range(0, 100);
    const scales: ColorScale[] = [];
    for (const hue of HUES) {
      for (const classes of [3, 4, 5, 6, 7]) scales.push(buildColorScale({ hue, classes }, vs));
    }
    for (const a of HUES.filter((h) => h !== "grey")) {
      for (const b of HUES.filter((h) => h !== "grey" && h !== a)) {
        for (const classes of [3, 4, 5, 6, 7]) scales.push(buildColorScale({ type: "diverging", hues: [a, b], classes }, range(-50, 50)));
      }
    }
    const pairs = new Map<string, string>();
    for (const s of scales) for (const { fill, ink } of s.steps) pairs.set(fill, ink);
    const bad: string[] = [];
    for (const [fill, ink] of pairs) {
      const gap = (c: string): number => Math.abs(seenLightness(c)! - seenLightness(fill)!);
      const other = ink === "#1A1A2E" ? "#FFFFFF" : "#1A1A2E";
      if (!isHex(fill) || !["#1A1A2E", "#FFFFFF"].includes(ink) || gap(ink) < READS_AT || gap(ink) < gap(other)) bad.push(`${ink} on ${fill}`);
    }
    expect(bad).toEqual([]);
    // Every tier of the seven hues (and grey) that a scale draws, and the diverging neutral.
    expect(pairs.size).toBeGreaterThanOrEqual(50);
    // A tier 300, where black has the higher WCAG ratio.
    expect(pairs.get(tokens.scales.blue["300"])).toBe("#FFFFFF");
  });

  it("no data: a pale fill, a dashed-outline grey #767676 at 3:1 on white, legible ink", () => {
    const { noData } = buildColorScale({}, [1, 2]);
    expect(noData.fill).toBe("#F6F7F9");
    expect(noData.stroke).toBe("#767676");
    expect(contrast(noData.stroke, "#FFFFFF")).toBeGreaterThanOrEqual(3);
    expect(contrast(noData.fill, noData.ink)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("degenerate values (Review Focus 2)", () => {
  const sane = (s: ColorScale): void => {
    expect(new Set(s.breaks).size).toBe(s.breaks.length);
    for (let i = 1; i < s.breaks.length; i++) expect(s.breaks[i]!).toBeGreaterThan(s.breaks[i - 1]!);
    for (const st of s.steps) {
      expect(isHex(st.fill)).toBe(true);
      expect(Number.isFinite(st.from) && Number.isFinite(st.to)).toBe(true);
      expect(st.to).toBeGreaterThanOrEqual(st.from);
    }
    expect(s.domain.every(Number.isFinite)).toBe(true);
  };
  const cfgs: ColorScaleSpec[] = [
    {}, { breaks: "equal" },
    { type: "diverging" }, { type: "diverging", breaks: "equal" }, { type: "diverging", classes: 4 },
  ];

  it("all values equal: one class used, no duplicate breaks, no NaN", () => {
    for (const cfg of cfgs) {
      for (const v of [7, 0]) {
        const values = Array(20).fill(v) as number[];
        const s = buildColorScale(cfg, values);
        sane(s);
        expect(isHex(s.color(v)!.fill)).toBe(true);
        expect(new Set(values.map((x) => classOf(s, x))).size).toBe(1);
      }
    }
    const one = buildColorScale({}, Array(20).fill(7) as number[]);
    expect(one.steps).toHaveLength(1);
    expect(one.color(7)!.fill).toBe(tier("blue", 400));
    // Diverging: the coinciding breaks merge on both sides alike.
    const div = buildColorScale({ type: "diverging" }, Array(20).fill(7) as number[]);
    expect(div.breaks).toEqual([-7, 7]);
    expect(div.steps.map((st) => st.fill)).toEqual([tier("amber", 400), GREY_50, tier("blue", 400)]);
  });

  it("one value", () => {
    for (const cfg of cfgs) {
      const s = buildColorScale(cfg, [3]);
      sane(s);
      expect(isHex(s.color(3)!.fill)).toBe(true);
    }
  });

  it("no values", () => {
    for (const cfg of cfgs) sane(buildColorScale(cfg, []));
    sane(buildColorScale({ breaks: [1, 2] }, []));
  });

  it("3 distinct values with 5 classes: each its own class, no empty classes", () => {
    const values = [1, 1, 2, 3, 3, 3];
    const s = buildColorScale({}, values);
    sane(s);
    expect(s.steps).toHaveLength(3);
    expect(new Set(values.map((v) => classOf(s, v)))).toEqual(new Set([0, 1, 2]));
    expect(s.steps.map((st) => st.fill)).toEqual(rampScale("blue", 3));
  });

  it("quantile with no more distinct values than classes: each distinct value its own class", () => {
    for (const values of [[1, 2, 10], [1, 2, 3, 3, 3, 3, 3, 3, 3, 3], [1, 1, 1, 1, 2, 3]]) {
      const s = buildColorScale({}, values);
      sane(s);
      const distinct = [...new Set(values)];
      expect(s.steps).toHaveLength(distinct.length);
      expect(s.breaks).toEqual(distinct.slice(1));
      expect(distinct.map((v) => classOf(s, v))).toEqual(distinct.map((_, i) => i));
    }
  });

  it("quantile with more distinct values than classes: heavy ties merge breaks", () => {
    const s = buildColorScale({}, [...(Array(10).fill(1) as number[]), 2, 3, 4, 5, 6, 7]);
    sane(s);
    expect(s.breaks).toEqual([4]);
    expect(s.steps).toHaveLength(2);
  });

  it("equal keeps every class of the split, even empty ones", () => {
    const s = buildColorScale({ breaks: "equal" }, [1, 2, 10]);
    sane(s);
    expect(s.steps).toHaveLength(5);
    [2.8, 4.6, 6.4, 8.2].forEach((b, i) => expect(s.breaks[i]).toBeCloseTo(b, 10));
    expect(buildColorScale({ breaks: "equal" }, [4, 4, 4]).steps.map((st) => st.fill)).toEqual([tier("blue", 400)]);
  });

  it("all negative on sequential: lightest the most negative", () => {
    const s = buildColorScale({}, range(-60, -10));
    sane(s);
    expect(s.color(-60)!.fill).toBe(tier("blue", 100));
    expect(s.color(-10)!.fill).toBe(tier("blue", 700));
  });

  it("NaN and infinities colour as null; the scale ignores them", () => {
    const s = buildColorScale({}, [1, 2, Number.NaN, Infinity, 3]);
    sane(s);
    expect(s.domain).toEqual([1, 3]);
    expect(s.breaks).toEqual(buildColorScale({}, [1, 2, 3]).breaks);
    expect(s.color(Number.NaN)).toBeNull();
    expect(s.color(Infinity)).toBeNull();
    expect(s.color(-Infinity)).toBeNull();
  });
});

describe("validation", () => {
  const MAP: ChartSpec = { chartType: "statemap", title: "T", xAxisType: "categorical", data: "d.csv" };
  const errs = (patch: Record<string, unknown>): string => validateSpec({ ...MAP, ...patch }).errors.join("\n");
  const top = (cs: Record<string, unknown>): string => errs({ color_scale: cs });

  it("a well-formed scale passes, wherever it is", () => {
    expect(validateSpec(MAP).errors).toEqual([]);
    expect(top({})).toBe("");
    expect(top({ type: "sequential", hue: "green", classes: 7, breaks: "equal" })).toBe("");
    expect(top({ type: "diverging", hues: ["red", "blue"], midpoint: 2, classes: 6 })).toBe("");
    expect(top({ breaks: [0, 10, 20], classes: 4 })).toBe("");
    expect(errs({ map: { color_scale: { breaks: [1, 2] } } })).toBe("");
  });

  it("classes outside 3-7 is rejected", () => {
    expect(top({ classes: 2 })).not.toBe("");
    expect(top({ classes: 8 })).not.toBe("");
  });

  it("explicit breaks must be strictly ascending, 2-6 of them, and agree with classes", () => {
    expect(top({ breaks: [3, 1] })).toMatch(/color_scale\.breaks must be in ascending order/);
    expect(top({ breaks: [1, 1, 2] })).toMatch(/color_scale\.breaks must be in ascending order/);
    expect(top({ breaks: [1] })).toMatch(/color_scale\.breaks: 1 break makes 2 classes/);
    expect(top({ breaks: [1, 2, 3, 4, 5, 6, 7] })).toMatch(/color_scale\.breaks: 7 breaks make 8 classes/);
    expect(top({ breaks: [1, 2, 3], classes: 5 })).toMatch(/color_scale\.classes is 5, but 3 breaks make 4 classes/);
  });

  it("classes: continuous is rejected: every scale is stepped", () => {
    expect(top({ classes: "continuous" })).not.toBe("");
    expect(errs({ map: { color_scale: { classes: "continuous" } } })).not.toBe("");
    expect(top({ classes: "continuous", breaks: "equal" })).not.toBe("");
    expect(CHART_SPEC_SCHEMA.properties.color_scale.properties.classes).toEqual({ type: "integer", minimum: 3, maximum: 7 });
  });

  it("each type's own fields only", () => {
    expect(top({ hues: ["amber", "blue"] })).toMatch(/color_scale\.hues applies to type: diverging/);
    expect(top({ type: "sequential", midpoint: 0 })).toMatch(/color_scale\.midpoint applies to type: diverging/);
    expect(top({ midpoint: 0 })).toMatch(/color_scale\.midpoint applies to type: diverging/);
    expect(top({ type: "diverging", hue: "blue" })).toMatch(/color_scale\.hue applies to type: sequential/);
  });

  it("diverging hues must be two different hues, neither grey", () => {
    expect(top({ type: "diverging", hues: ["blue", "blue"] })).toMatch(/color_scale\.hues must be two different hues/);
    expect(top({ type: "diverging", hues: ["violet", "purple"] })).toMatch(/color_scale\.hues must be two different hues/);
    expect(top({ type: "diverging", hues: ["grey", "blue"] })).toMatch(/color_scale\.hues cannot be grey/);
    expect(top({ type: "diverging", hues: ["amber", "gray"] })).toMatch(/color_scale\.hues cannot be grey/);
  });

  it("an unknown hue is rejected", () => {
    expect(top({ hue: "teal" })).not.toBe("");
    expect(top({ type: "diverging", hues: ["teal", "blue"] })).not.toBe("");
  });

  it("the cross-field check's hue list is the series_ramp list", () => {
    const rampHues: readonly string[] = CHART_SPEC_SCHEMA.properties.series_ramp.enum;
    for (const hue of rampHues) expect(top({ hue })).toBe("");
    expect(new Set([...Object.keys(tokens.scales), ...Object.keys(tokens.aliases)])).toEqual(new Set(rampHues));
    // Called directly (as a menu patch merge may), an unknown hue is caught here too.
    expect(validateColorScale({ ...MAP, color_scale: { hue: "teal" as never } }).join("\n")).toMatch(/color_scale\.hue: "teal" is not a hue with a tonal scale/);
  });

  it("checks map.color_scale and a menu option's patch.color_scale too, naming where", () => {
    expect(errs({ map: { color_scale: { breaks: [3, 1] } } })).toMatch(/^map\.color_scale\.breaks must be in ascending order/);
    const menu = (cs: Record<string, unknown>): Record<string, unknown> => ({
      controls: [{ kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A" }, { id: "b", label: "B", patch: { color_scale: cs } }] }],
    });
    expect(errs(menu({ hues: ["amber", "blue"] }))).toMatch(/^controls\[0\]\.options\[1\]\.patch\.color_scale\.hues applies to type: diverging/);
    expect(errs(menu({ type: "diverging", hues: ["red", "blue"] }))).toBe("");
  });
});
