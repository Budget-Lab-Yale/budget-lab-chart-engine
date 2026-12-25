// @vitest-environment jsdom
// A horizontal timeline's title or description word wider than `timeline.label_width` breaks at that
// width (print's rule: latex-templates tblchart_timeline.lua break_word / wrap_breaking).
import { describe, it, expect } from "vitest";
import { breakWord, layoutTimeline, LINE_STYLE, type LayoutEvent, type TimelineLayoutInput } from "../src/engine/timeline-layout";
import { parseDate } from "../src/spec/parse-time";
import { timelineTextWidth } from "../src/engine/timeline-text";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const w = (s: string): number => timelineTextWidth(s, LINE_STYLE.title.size, 500);
const LONG = "Supercalifragilisticexpialidociouslylongword";
let id = 0;
const ev = (start: string, title: string, o: Partial<LayoutEvent> = {}): LayoutEvent => ({
  id: id++, start: parseDate(start), end: null, ongoing: false, category: "", dateText: start.slice(0, 4),
  title, description: null, projected: false, ...o,
});
const input = (events: LayoutEvent[], o: Partial<TimelineLayoutInput> = {}): TimelineLayoutInput => ({
  events, width: 728, orientation: "horizontal", spacing: "proportional", lanes: null, axis: false,
  labelWidth: 150, maxRows: 2, ...o,
});
const linesOf = (e: LayoutEvent, o: Partial<TimelineLayoutInput> = {}, role = "title"): string[] =>
  layoutTimeline(input([ev("2000-01-01", "Start"), e, ev("2020-01-01", "End")], o))
    .labels.find((l) => l.id === e.id)!.lines.filter((l) => l.role === role).map((l) => l.text);

describe("breakWord", () => {
  it("adds a hyphen between letters, as late as fits", () => {
    // Print's own pieces at 150px (its review deck, T4).
    expect(breakWord(LONG, 150, w)).toEqual(["Supercalifragilisticexpialid-", "ociouslylongword"]);
  });

  it("prefers the last hyphen or slash the word has, adding none", () => {
    expect(breakWord("Intergovernmental-Infrastructure-Implementation", 150, w)).toEqual(
      ["Intergovernmental-", "Infrastructure-", "Implementation"]);
    expect(breakWord("Reconciliation/Appropriations/Authorization", 190, w)).toEqual(
      ["Reconciliation/Appropriations/", "Authorization"]);
  });

  it("adds no hyphen beside a digit or in CJK", () => {
    for (const s of ["123456789012345678901234567890", "日本語のテキストとても長い文章です日本語のテキスト"]) {
      const p = breakWord(s, 150, w);
      expect(p.length).toBeGreaterThan(1);
      expect(p.join("")).toBe(s);
    }
  });

  it("at every width: pieces fit, give the word back, and the last keeps three characters", () => {
    for (let px = 60; px <= 400; px += 1) {
      const p = breakWord(LONG, px, w);
      for (const x of p) expect(w(x)).toBeLessThanOrEqual(px);
      expect(p.map((x, i) => (i < p.length - 1 ? x.replace(/-$/, "") : x)).join("")).toBe(LONG);
      expect(p[p.length - 1]!.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("leaves a word that fits whole, and never cuts inside a grapheme", () => {
    expect(breakWord("Short", 150, w)).toEqual(["Short"]);
    expect(breakWord("🧑‍💻".repeat(6), 60, w).every((x) => x.length % "🧑‍💻".length === 0)).toBe(true);
  });
});

describe("horizontal labels", () => {
  it("no title or description line is wider than label_width; the words after it follow its last piece", () => {
    const e = ev("2010-01-01", `The ${LONG} and more`, { description: LONG });
    expect(linesOf(e)).toEqual(["The", "Supercalifragilisticexpialid-", "ociouslylongword and more"]);
    for (const s of linesOf(e, {}, "description")) expect(timelineTextWidth(s, LINE_STYLE.description.size, 500)).toBeLessThanOrEqual(150);
    const l = layoutTimeline(input([ev("2000-01-01", "a"), ev("2010-01-01", LONG), ev("2020-01-01", "b")]));
    for (const b of l.labels) expect(b.box.x1 - b.box.x0).toBeLessThanOrEqual(150);
  });

  it("keeps an author's line break", () => {
    expect(linesOf(ev("2010-01-01", `${LONG}\nand more`))).toEqual(["Supercalifragilisticexpialid-", "ociouslylongword", "and more"]);
  });

  it("a date never breaks at label_width", () => {
    const e = ev("2010-01-01", "x", { dateText: "Septemberish" });
    expect(linesOf(e, { labelWidth: 60 }, "date")).toEqual(["Septemberish"]);
  });

  it("vertical is unchanged: a word that fits its column stays whole", () => {
    expect(linesOf(ev("2010-01-01", LONG), { orientation: "vertical" })).toEqual([LONG]);
  });

  it("draws the pieces on screen and in the PNG export", () => {
    const spec = { chartType: "timeline", xAxisType: "temporal", title: "t", data: "d.csv" } as unknown as ChartSpec;
    const rows = [{ time: "2000", label: "A" }, { time: "2010", label: LONG }, { time: "2020", label: "B" }] as unknown as TidyRow[];
    for (const svg of [renderChart(spec, rows, { width: 728, height: 400, document }).svg, buildExportSvg(spec, rows)]) {
      expect(svg.textContent).toContain("Supercalifragilisticexpialid-");
    }
  });
});
