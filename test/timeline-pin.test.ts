// @vitest-environment jsdom
// `xAxisPolicy.min` / `max` on a timeline: dates, exact, with everything past them left out.
import { describe, it, expect } from "vitest";
import { validateSpec, validateChartData } from "../src/spec/validate";
import { pinTimeline, prepareTimeline, renderTimeline, timelineWarnings } from "../src/engine/marks/timeline";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const TL = { chartType: "timeline", xAxisType: "temporal", title: "t", data: "d.csv", columns: { end: "end" } };
const errs = (o: Record<string, unknown>): string => validateSpec({ ...TL, ...o }).errors.join("\n");
const pinned = (xAxisPolicy: Record<string, unknown>, o: Record<string, unknown> = {}): ChartSpec => ({ ...TL, xAxisPolicy, ...o }) as unknown as ChartSpec;
const row = (time: string, label: string, end = ""): TidyRow => ({ time, end, label }) as unknown as TidyRow;
const ROWS = [row("2001", "First"), row("2005", "Span", "2015"), row("2010", "Middle"), row("2020", "Last")];
const iso = (d: number | Date): string => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const pin = (policy: Record<string, unknown>, rows = ROWS) => {
  const spec = pinned(policy);
  const p = pinTimeline(spec, prepareTimeline(spec, rows).events);
  return { domain: p.domain?.map(iso), kept: p.events.map((e) => e.title), dropped: p.dropped.map((d) => `${d.event.title}:${d.bound}`), events: p.events };
};

describe("validation", () => {
  it("takes a year or a date, as a number or text, at either end or both", () => {
    for (const p of [{ min: 1995 }, { max: "2025" }, { min: "1995-06-30", max: 2025 }, {}]) {
      expect(validateSpec(pinned(p))).toEqual({ valid: true, errors: [] });
    }
  });
  it("refuses what is no date", () => {
    expect(errs({ xAxisPolicy: { min: "2023-02-29" } })).toContain("xAxisPolicy.min: ");
    expect(errs({ xAxisPolicy: { max: 2020.5 } })).toContain("xAxisPolicy.max: ");
    expect(errs({ xAxisPolicy: { max: true } })).toBe("/xAxisPolicy/max: must be a year or a date (YYYY-MM-DD)");
  });
  it("refuses a reversed or empty axis, comparing dates and not text", () => {
    expect(errs({ xAxisPolicy: { min: 2020, max: "2010" } })).toBe('xAxisPolicy.min (2020) is greater than xAxisPolicy.max ("2010") — the x-axis cannot be reversed');
    expect(errs({ xAxisPolicy: { min: 2020, max: "2020-01-01" } })).toBe("xAxisPolicy.min equals xAxisPolicy.max (2020) — the x-axis would have no width");
  });
  it("refuses either bound with even spacing", () => {
    for (const k of ["min", "max"]) {
      expect(errs({ xAxisPolicy: { [k]: 2000 }, timeline: { spacing: "even" } })).toContain(`xAxisPolicy.${k} cannot be used with timeline.spacing "even"`);
    }
  });
  it.each([["tickCount", 4], ["anchorAtZero", true], ["markers", [{ x: "2010", label: "m" }]], ["bands", [{ start: "2010", end: "2012" }]]])("refuses %s", (k, v) => {
    expect(errs({ xAxisPolicy: { [k]: v } })).toContain(`xAxisPolicy.${k} is not supported on chartType "timeline"`);
  });
  it("stays number-only on every other chart type, with the message it had", () => {
    for (const chartType of ["line", "area", "scatter", "bar", "histogram"]) {
      const r = validateSpec({ chartType, xAxisType: "numeric", title: "t", data: "d.csv", xAxisPolicy: { min: "5" } });
      expect(r).toEqual({ valid: false, errors: ["/xAxisPolicy/min: must be number"] });
    }
    expect(validateSpec({ chartType: "line", xAxisType: "numeric", title: "t", data: "d.csv", xAxisPolicy: { min: 5 } }).valid).toBe(true);
  });
  it("a pinned axis with no event on it is a data error; one event is enough", () => {
    expect(validateChartData(pinned({ min: 2030 }), ROWS).errors).toEqual(["no event lies on the axis xAxisPolicy pins (every one is before its min or after its max)"]);
    expect(validateChartData(pinned({ min: 2020 }), ROWS)).toEqual({ valid: true, errors: [] });
  });
});

describe("pinTimeline", () => {
  it("is exact, and an open end is the events' own first or last date", () => {
    expect(pin({ min: 1995, max: "2030-06-30" }).domain).toEqual(["1995-01-01", "2030-06-30"]);
    expect(pin({ min: 1995 }).domain).toEqual(["1995-01-01", "2020-01-01"]);
    expect(pin({ max: 2030 }).domain).toEqual(["2001-01-01", "2030-01-01"]);
    expect(pin({}).domain).toBeUndefined();
  });
  it("keeps an event on a bound, drops one past it, cuts a span across it", () => {
    const r = pin({ min: 2010, max: 2012 });
    expect(r.kept).toEqual(["Span", "Middle"]);
    expect(r.dropped).toEqual(["First:min", "Last:max"]);
    const span = r.events[0]!;
    expect([iso(span.start), iso(span.end!)]).toEqual(["2010-01-01", "2012-01-01"]);
    expect(span.dateText).toBe("2005 – 2015");
  });
  it("keeps an ongoing event that began before min", () => {
    expect(pin({ min: 2030 }, [row("2001", "Open", "ongoing"), row("2020", "Last")]).kept).toEqual(["Open"]);
  });
  it("a lone bound past every date still runs forwards, one tick step on", () => {
    // d3.tickStep over 2001–2030, five ticks: 2e11 ms.
    const step = 2e11;
    const at = (y: number): number => +new Date(y, 0, 1);
    expect(pin({ min: 2030 }, [row("2001", "Open", "ongoing")]).domain).toEqual([iso(at(2030)), iso(at(2030) + step)]);
    expect(pin({ max: 2001 }).domain).toEqual([iso(at(2001) - 1e11), "2001-01-01"]);
    expect(pin({ min: 2010 }, [row("2010", "Only")]).domain).toEqual(["2010-01-01", "2011-01-01"]);
  });
});

describe("drawn", () => {
  const draw = (spec: ChartSpec, rows = ROWS): SVGSVGElement => renderTimeline(spec, rows, { width: 728, document }).svg as SVGSVGElement;
  const cx = (svg: Element): number[] => [...svg.querySelectorAll(".tbl-timeline-marker")].map((m) => Number(m.getAttribute("cx")));

  it("places the events by the pinned dates, live and in the export", () => {
    const rows = [row("2001", "First"), row("2010", "Middle"), row("2020", "Last")];
    const spec = pinned({ min: 1981, max: 2040 });
    const live = draw(spec, rows);
    const centres = cx(live);
    // The two pinned dates sit a dot's radius inside the frame, and the events in proportion.
    const at = (y: number): number => +new Date(y, 0, 1);
    const share = (y: number): number => (at(y) - at(1981)) / (at(2040) - at(1981));
    [2001, 2010, 2020].forEach((y, i) => expect(centres[i]).toBeCloseTo(4.5 + share(y) * (728 - 9), 1));
    const own = cx(draw(pinned({}), rows));
    expect(centres[2]! - centres[0]!).toBeLessThan((own[2]! - own[0]!) / 2);
    const ex = cx(buildExportSvg(spec, rows));
    expect(ex[2]! - ex[0]!).toBeLessThan((cx(buildExportSvg(pinned({}), rows))[2]! - cx(buildExportSvg(pinned({}), rows))[0]!) / 2);
  });
  it("leaves out events past a bound, live and in the export", () => {
    const spec = pinned({ min: 2004, max: 2012 });
    for (const svg of [draw(spec), buildExportSvg(spec, ROWS)]) {
      const text = [...svg.querySelectorAll(".tbl-timeline-label")].map((l) => l.textContent).join("|");
      expect(text).toContain("Middle");
      expect(text).toContain("2005 – 2015");
      expect(text).not.toMatch(/First|Last/);
    }
  });
  it("an ongoing event runs to the axis's end", () => {
    const bar = (max: number): number => {
      const g = draw(pinned({ max }), [row("2001", "Open", "ongoing"), row("2020", "Last")]).querySelector(".tbl-timeline-span")!;
      const r = g.matches("rect") ? g : g.querySelector("rect")!;
      return Number(r.getAttribute("x")) + Number(r.getAttribute("width"));
    };
    expect(bar(2060)).toBeGreaterThan(690);
  });
  it("an empty xAxisPolicy draws what none does", () => {
    const { xAxisPolicy: _none, ...bare } = pinned({}) as unknown as Record<string, unknown>;
    expect(draw(pinned({})).outerHTML).toBe(draw(bare as unknown as ChartSpec).outerHTML);
  });
  it("draws an empty axis, not an error, when nothing lies on it", () => {
    expect(cx(draw(pinned({ min: 2030 })))).toEqual([]);
  });
});

it("warns of each event it leaves out, in print's words, and counts the drawn ones", () => {
  expect(timelineWarnings(pinned({ min: 2004, max: 2012 }), ROWS, 920)).toEqual([
    'timeline event "First" (2001) lies before xAxisPolicy.min and is not drawn',
    'timeline event "Last" (2020) lies after xAxisPolicy.max and is not drawn',
  ]);
  const many = Array.from({ length: 21 }, (_, i) => row(String(1980 + i), `E${i}`));
  const over = (p: Record<string, unknown>): boolean => timelineWarnings(pinned(p, { orientation: "vertical" }), many, 920).some((w) => w.includes("hard to read"));
  expect([over({}), over({ min: 1981 })]).toEqual([true, false]);
});
