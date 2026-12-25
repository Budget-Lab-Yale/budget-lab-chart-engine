// @vitest-environment jsdom
// A horizontal timeline's title or description word wider than `timeline.label_width` breaks at that
// width (print's rule: latex-templates tblchart_timeline.lua break_word / wrap_breaking); and a
// vertical label pushed no further than its marker's radius draws no leader.
import { describe, it, expect } from "vitest";
import { breakWord, layoutTimeline, LINE_STYLE, TL_GEOM, type LayoutEvent, type TimelineLayoutInput } from "../src/engine/timeline-layout";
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

describe("vertical leaders", () => {
  // Two events `days` apart on a long axis: the second label is pushed by (stack height - distance).
  const pushAndStem = (days: number): { push: number; stem: Array<[number, number]> | undefined } => {
    const d = new Date(Date.UTC(2020, 0, 1) + days * 864e5).toISOString().slice(0, 10);
    // Dates and titles too wide for the left share, so no label swaps sides.
    const t = "Unswappablyunswappablyunswappablyunswappablyunswappably";
    const evs = [ev("2020-01-01", t), ev(d, t), ev("2020-12-31", t)];
    const l = layoutTimeline(input(evs, { orientation: "vertical" }));
    const y = l.markers.find((m) => m.id === evs[1]!.id)!.cy;
    const box = l.labels.find((b) => b.id === evs[1]!.id)!.box;
    return { push: box.y0 + LINE_STYLE.date.lineH / 2 - y, stem: l.stems.find((s) => s.id === evs[1]!.id)?.points };
  };

  it("a push within the marker's radius draws none; a longer one does", () => {
    const seen = { none: 0, small: 0, drawn: 0 };
    for (let days = 1; days <= 60; days++) {
      const { push, stem } = pushAndStem(days);
      if (push < TL_GEOM.dotR) {
        expect(stem).toBeUndefined();
        seen[push > 0.5 ? "small" : "none"]++;
      } else {
        const ys = stem!.map((p) => p[1]);
        expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(TL_GEOM.dotR);
        seen.drawn++;
      }
    }
    expect(Math.min(seen.none, seen.small, seen.drawn)).toBeGreaterThan(0);
  });
});
