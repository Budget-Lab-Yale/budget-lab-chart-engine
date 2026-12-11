// @vitest-environment jsdom
//
// Two opt-in legend replacements (engine 1.23.0, IRS Data Book):
// - `end_labels: true` (line charts): each line named right of its last point in its colour, names
//   nudged apart vertically where their ends sit close, the right margin widened to the longest
//   name, and no series rows in the legend. Live and in the PNG export.
// - `category_legend: true` (where `category_colors` paints): one legend row per `category_colors`
//   entry whose category the chart draws, in category order. Live and in the PNG export.
import { describe, it, expect, beforeEach } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import { END_LABEL_CLASS, END_LABEL_GAP, END_LABEL_MIN_GAP, spreadLabels } from "../src/engine/marks/line";
import { FRAME_LABEL_EDGE_PAD } from "../src/engine/annotation-paint";
import { resolveColor } from "../src/engine/palette";
import { TBL_MARGIN_RIGHT } from "../src/engine/theme";
import { edgeLabelWidth } from "../src/engine/annotation-paint";
import { orderForRightLegend, legendSeriesCount } from "../src/engine/legend-layout";
import { validateSpec, validateChartData } from "../src/spec/validate";
import { bandLabelMode, bandLabelMarginBottom } from "../src/engine/axes";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const W = { document, width: 720, height: 400 } as const;
const asRows = (rs: Array<Record<string, string>>): TidyRow[] => rs as unknown as TidyRow[];
const spec = (s: Record<string, unknown>): ChartSpec => ({ title: "t", data: "d.csv", ...s }) as unknown as ChartSpec;

// Data Book shaped: shares of federal receipts by source (1-1 tax shares), four grey-ish lines.
const YEARS = ["2016", "2017", "2018", "2019", "2020", "2021"];
const SOURCES: Record<string, number[]> = {
  "Individual income taxes": [48, 49, 50, 50, 51, 52],
  "Employment taxes": [34, 34, 35, 36, 37, 35],
  "Business income taxes": [10, 9, 7, 7, 6, 9],
  "Excise taxes": [3, 3, 3, 3, 2, 2],
};
const FOUR = asRows(
  Object.entries(SOURCES).flatMap(([series, vs]) => YEARS.map((time, i) => ({ time, series, value: String(vs[i]) }))),
);
const LINE = spec({
  chartType: "line",
  xAxisType: "temporal",
  columns: { x: "time", series: "series", value: "value" },
  end_labels: true,
});

/** Sum of every `translate(x, y)` from `el` up to (not including) the svg, plus x/y attributes. */
function svgXY(el: Element): [number, number] {
  let x = 0;
  let y = 0;
  for (let n: Element | null = el; n && n.tagName.toLowerCase() !== "svg"; n = n.parentElement) {
    const m = /translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/.exec(n.getAttribute("transform") ?? "");
    if (m) {
      x += Number(m[1]);
      y += Number(m[2]);
    }
    x += Number(n.getAttribute("x") ?? 0) || 0;
    y += Number(n.getAttribute("y") ?? 0) || 0;
    const dy = n.getAttribute("dy");
    if (dy && !dy.endsWith("em")) y += Number(dy) || 0;
  }
  return [x, y];
}

const endLabels = (svg: Element) => [...svg.querySelectorAll(`.${END_LABEL_CLASS} text`)];
const labelInfo = (svg: Element) =>
  endLabels(svg).map((t) => ({
    text: t.textContent,
    fill: t.getAttribute("fill") ?? t.closest("g")!.getAttribute("fill"),
    xy: svgXY(t),
  }));
const lineColours = (svg: Element): Map<string, string> => {
  const m = new Map<string, string>();
  for (const p of svg.querySelectorAll('g[aria-label="line"] path[data-series]')) {
    m.set(p.getAttribute("data-series")!, p.getAttribute("stroke") ?? p.closest("g")!.getAttribute("stroke")!);
  }
  return m;
};
const lastPointPx = (svg: Element, series: string): [number, number] => {
  const p = svg.querySelector(`g[aria-label="line"] path[data-series="${series}"]`)!;
  const pts = [...p.getAttribute("d")!.matchAll(/([-\d.]+),([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as [number, number]);
  const [px, py] = pts[pts.length - 1]!;
  const [gx, gy] = svgXY(p.parentElement!);
  return [px + gx, py + gy];
};

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("end_labels", () => {
  it("names each of 4 lines at its end, in its colour, and draws no series legend rows", () => {
    const r = renderChart(LINE, FOUR, W);
    const labels = labelInfo(r.svg);
    expect(labels.map((l) => l.text).sort()).toEqual(Object.keys(SOURCES).sort());
    const colours = lineColours(r.svg);
    for (const l of labels) expect(l.fill).toBe(colours.get(l.text!));
    expect(r.legendItems).toBeNull();
    // The hover card still keys every series.
    expect(r.seriesKeyRows.map((k) => k.series).sort()).toEqual(Object.keys(SOURCES).sort());
  });

  it("each label starts right of its line's last point, at its height when nothing crowds it", () => {
    const r = renderChart(LINE, FOUR, W);
    for (const l of labelInfo(r.svg)) {
      const [ex, ey] = lastPointPx(r.svg, l.text!);
      expect(l.xy[0]).toBeGreaterThan(ex);
      expect(l.xy[0] - ex).toBeLessThan(10);
      if (l.text === "Individual income taxes") expect(l.xy[1]).toBeCloseTo(ey, 1);
    }
  });

  it("widens the right margin to the longest name, so every name ends inside the svg", () => {
    const off = renderChart({ ...LINE, end_labels: undefined } as ChartSpec, FOUR, W);
    const on = renderChart(LINE, FOUR, W);
    expect(Number(off.svg.dataset.marginRight)).toBe(TBL_MARGIN_RIGHT);
    const mr = Number(on.svg.dataset.marginRight);
    expect(mr).toBeGreaterThan(edgeLabelWidth("Individual income taxes"));
    for (const l of labelInfo(on.svg)) {
      expect(l.xy[0] + edgeLabelWidth(l.text!)).toBeLessThanOrEqual(720);
    }
  });

  it("draws no legend on the live card", () => {
    const c = document.createElement("div");
    document.body.appendChild(c);
    mountChart(c, { spec: LINE, rows: FOUR, width: 800, height: 400 });
    expect(c.querySelectorAll(".tbl-legend-item").length).toBe(0);
    expect(endLabels(c.querySelector(".figure-canvas svg")!).length).toBe(4);
  });

  it("keeps annotation rows opted into the legend", () => {
    const s = spec({
      ...LINE,
      annotations: { bands: [{ start: "2019", end: "2020", label: "Pandemic", legend: true }] },
    });
    const r = renderChart(s, FOUR, W);
    expect(r.legendItems?.map((i) => i.label)).toEqual(["Pandemic"]);
    expect(r.legendItems?.every((i) => i.annotation)).toBe(true);
  });

  it("two lines ending at the same value draw their names at least 12 px apart", () => {
    const rows = asRows(
      YEARS.flatMap((time, i) => [
        { time, series: "Excise taxes", value: String(3 + (i === 5 ? 0 : i % 2)) },
        { time, series: "Estate and gift taxes", value: String(3 - (i === 5 ? 0 : i % 2)) },
      ]),
    );
    const r = renderChart(LINE, rows, W);
    const ys = labelInfo(r.svg).map((l) => l.xy[1]);
    expect(ys.length).toBe(2);
    expect(Math.abs(ys[0]! - ys[1]!)).toBeGreaterThanOrEqual(12);
    expect(Math.abs(ys[0]! - ys[1]!)).toBeCloseTo(END_LABEL_MIN_GAP, 6);
    // Spread evenly about the shared end.
    const [, ey] = lastPointPx(r.svg, "Excise taxes");
    expect((ys[0]! + ys[1]!) / 2).toBeCloseTo(ey, 1);
  });

  it("a series whose last cell is blank is named at its last point with a value", () => {
    const rows = asRows(
      FOUR.map((r) => {
        const o = r as unknown as Record<string, string>;
        return o.series === "Excise taxes" && o.time === "2021" ? { ...o, value: "" } : o;
      }),
    );
    const r = renderChart(LINE, rows, W);
    const excise = labelInfo(r.svg).find((l) => l.text === "Excise taxes")!;
    const [ex] = lastPointPx(r.svg, "Excise taxes");
    const [ix] = lastPointPx(r.svg, "Individual income taxes");
    expect(ex).toBeLessThan(ix);
    expect(excise.xy[0] - ex).toBeGreaterThan(0);
    expect(excise.xy[0] - ex).toBeLessThan(10);
  });

  it("no_hover_series changes nothing about the names", () => {
    const s = spec({ ...LINE, no_hover_series: ["Excise taxes"] });
    expect(labelInfo(renderChart(s, FOUR, W).svg).map((l) => l.text)).toContain("Excise taxes");
    expect(labelInfo(renderChart(s, FOUR, W).svg)).toEqual(labelInfo(renderChart(LINE, FOUR, W).svg));
  });

  it("series_groups members are not named, and their group keeps its legend row", () => {
    const s = spec({ ...LINE, series_groups: [{ label: "Other taxes", series: ["Excise taxes", "Business income taxes"] }] });
    const r = renderChart(s, FOUR, W);
    expect(endLabels(r.svg).map((t) => t.textContent).sort()).toEqual(["Employment taxes", "Individual income taxes"]);
    expect(r.legendItems?.map((i) => i.label)).toEqual(["Other taxes"]);
    expect(r.legendItems?.[0]?.members?.sort()).toEqual(["Business income taxes", "Excise taxes"]);
  });

  it("uses series_labels for the names", () => {
    const s = spec({ ...LINE, series_labels: { "Excise taxes": "Excise" } });
    expect(labelInfo(renderChart(s, FOUR, W).svg).map((l) => l.text)).toContain("Excise");
  });

  it("the PNG export draws the same names, in the same colours and order, with no legend rows", () => {
    const live = renderChart(LINE, FOUR, W);
    const png = buildExportSvg(LINE, FOUR);
    const strip = (ls: ReturnType<typeof labelInfo>) => ls.map((l) => ({ text: l.text, fill: l.fill }));
    expect(labelInfo(png).length).toBe(4);
    expect(strip(labelInfo(png))).toEqual(strip(labelInfo(live.svg)));
    // Top-to-bottom order matches.
    const order = (ls: ReturnType<typeof labelInfo>) => [...ls].sort((a, b) => a.xy[1] - b.xy[1]).map((l) => l.text);
    expect(order(labelInfo(png))).toEqual(order(labelInfo(live.svg)));
    // No legend: none of the series names is drawn outside the plot's end labels.
    const named = [...png.querySelectorAll("text")].filter((t) => t.textContent === "Excise taxes");
    expect(named.length).toBe(1);
  });

  it("small multiples: each pane names its own lines, and every pane takes the same right margin", () => {
    const rows = asRows([
      ...FOUR.map((r) => ({ ...(r as unknown as Record<string, string>), pane: "Receipts" })),
      ...FOUR.filter((r) => (r as unknown as Record<string, string>).series !== "Individual income taxes").map((r) => ({
        ...(r as unknown as Record<string, string>),
        pane: "Other",
      })),
    ]);
    const s = spec({ ...LINE, columns: { x: "time", series: "series", value: "value", facet: "pane" }, small_multiples: { columns: 2 } });
    const f = renderFigure(s, rows, W);
    expect(f.legendItems).toBeNull();
    const [a, b] = f.panes;
    expect(endLabels(a!.svg!).map((t) => t.textContent).sort()).toEqual(Object.keys(SOURCES).sort());
    expect(endLabels(b!.svg!).map((t) => t.textContent)).not.toContain("Individual income taxes");
    expect(endLabels(b!.svg!).length).toBe(3);
    expect(a!.svg!.dataset.marginRight).toBe(b!.svg!.dataset.marginRight);
    expect(Number(a!.svg!.dataset.marginRight)).toBeGreaterThan(TBL_MARGIN_RIGHT);
  });

  it("series_order (the series drawn) decides which lines are named", () => {
    const s = spec({ ...LINE, series_order: ["Excise taxes", "Employment taxes"] });
    expect(endLabels(renderChart(s, FOUR, W).svg).map((t) => t.textContent).sort()).toEqual(["Employment taxes", "Excise taxes"]);
  });

  it("absent or false is byte-identical", () => {
    const off = renderChart({ ...LINE, end_labels: undefined } as ChartSpec, FOUR, W).svg.outerHTML;
    expect(renderChart({ ...LINE, end_labels: false } as ChartSpec, FOUR, W).svg.outerHTML).toBe(off);
  });

  describe("a pinned numeric x frame names a line at its last visible point", () => {
    // Returns filed (millions) by year; the frame stops at 2019.5, between two points.
    const rows = asRows(
      [2015, 2016, 2017, 2018, 2019, 2020, 2021].flatMap((y, i) => [
        { time: String(y), series: "Individual", value: String(140 + i * 2) },
        { time: String(y), series: "Business", value: String(10 + i) },
        // Ends at 2016: entirely left of the `min` case's frame.
        ...(y <= 2016 ? [{ time: String(y), series: "Early", value: String(60 + i) }] : []),
      ]),
    );
    const pinned = (policy: Record<string, number>) =>
      spec({ ...LINE, xAxisType: "numeric", xAxisPolicy: policy, yAxisPolicy: { min: 0, max: 200 } });

    it("xAxisPolicy.max below the last point: the name sits at the line's crossing with the bound", () => {
      const r = renderChart(pinned({ max: 2019.5 }), rows, W);
      const svgW = 720;
      const plotRight = svgW - Number(r.svg.dataset.marginRight);
      const labels = labelInfo(r.svg);
      expect(labels.map((l) => l.text).sort()).toEqual(["Business", "Early", "Individual"]);
      const ind = labels.find((l) => l.text === "Individual")!;
      // At the frame's right edge (+ the 6 px gap), not past the clip at 2021.
      expect(ind.xy[0]).toBeGreaterThan(plotRight);
      expect(ind.xy[0] - plotRight).toBeLessThan(10);
      for (const l of labels) expect(l.xy[0] + edgeLabelWidth(l.text!)).toBeLessThanOrEqual(svgW);
      // Its height is the line's value at 2019.5 (148 + 1 = 149 on a 0-200 axis), not its 2021 value.
      const top = Number(r.svg.dataset.marginTop);
      const plotH = 400 - top - Number(r.svg.dataset.marginBottom);
      // (+ the 0.5 px offset Plot gives every mark group.)
      expect(ind.xy[1]).toBeCloseTo(top + plotH * (1 - 149 / 200) + 0.5, 1);
    });

    it("xAxisPolicy.max past the data: the plot runs past every line's end, so each name sits inside it, the gap past its end", () => {
      const r = renderChart(pinned({ max: 2030 }), rows, W);
      const plotRight = 720 - Number(r.svg.dataset.marginRight);
      const ind = labelInfo(r.svg).find((l) => l.text === "Individual")!;
      const [ex] = lastPointPx(r.svg, "Individual");
      expect(ind.xy[0] - ex).toBeCloseTo(END_LABEL_GAP, 2);
      expect(ind.xy[0]).toBeLessThan(plotRight - 50);
    });

    it("xAxisPolicy.min past a series' end: that series has nothing visible and takes no name", () => {
      const r = renderChart(pinned({ min: 2017 }), rows, W);
      expect(labelInfo(r.svg).map((l) => l.text).sort()).toEqual(["Business", "Individual"]);
    });
  });

  it("the right margin is measured over every option of a filtering title selector", () => {
    const rows = asRows([
      ...FOUR.map((r) => ({ ...(r as unknown as Record<string, string>), view: (r as unknown as Record<string, string>).series === "Individual income taxes" ? "income" : "" })),
    ]);
    const s = spec({
      ...LINE,
      title: "Receipts: {view}",
      title_selectors: { view: { column: "view", options: [{ id: "all", label: "all", all: true }, { id: "income", label: "income" }, { id: "other", label: "other" }] } },
    });
    const margins = ["all", "income", "other"].map((view) => Number(renderChart(s, rows, { ...W, selections: { view } }).svg.dataset.marginRight));
    const other = renderChart(s, rows, { ...W, selections: { view: "other" } });
    expect(endLabels(other.svg).map((t) => t.textContent)).not.toContain("Individual income taxes");
    expect(new Set(margins).size).toBe(1);
    expect(margins[0]).toBeGreaterThan(6 + edgeLabelWidth("Individual income taxes"));
  });

  it("small multiples fit categorical labels to the data width the widened margin leaves", () => {
    const cats = ["Category one", "Category two", "Category six", "Category ten", "Category for", "Category fiv", "Category sev", "Category eig"];
    const rows = asRows(
      ["Receipts", "Refunds"].flatMap((pane) =>
        Object.keys(SOURCES).flatMap((series, k) => cats.map((x, i) => ({ x, series, pane, value: String(10 * k + i) }))),
      ),
    );
    const s = spec({
      chartType: "line",
      xAxisType: "categorical",
      columns: { x: "x", series: "series", value: "value", facet: "pane" },
      small_multiples: { columns: 1 },
      end_labels: true,
    });
    const f = renderFigure(s, rows, W);
    const svg = f.panes[0]!.svg!;
    const width = Number(svg.getAttribute("width") ?? svg.getAttribute("viewBox")!.split(" ")[2]);
    const dataW = width - Number(svg.dataset.marginLeft) - Number(svg.dataset.marginRight);
    const atDefault = dataW + Number(svg.dataset.marginRight) - TBL_MARGIN_RIGHT;
    // The case under test: these labels fit flat only at the default margin.
    expect(bandLabelMode(cats, atDefault)).toBe("single");
    const mode = bandLabelMode(cats, dataW);
    expect(mode).not.toBe("single");
    expect(Number(svg.dataset.marginBottom)).toBe(bandLabelMarginBottom(cats, mode));
  });
});

describe("end_labels: the plot's frame ends at the last x and the names sit in a gutter past it", () => {
  // Lines ending at the zero baseline and on a gridline, so both rules have a name beside them.
  const rows = asRows(
    Object.entries({ "Individual income taxes": [48, 49, 50, 50, 51, 60], "Estate and gift taxes": [3, 3, 3, 3, 2, 0] }).flatMap(
      ([series, vs]) => YEARS.map((time, i) => ({ time, series, value: String(vs[i]) })),
    ),
  );
  const S = spec({ ...LINE, annotations: { yAxis: [{ y: 20, label: "Mark" }] } });
  /** Every `<line>` of every Plot rule group: gridlines, the zero baseline and the y marker. */
  const ruleXs = (svg: Element) =>
    [...svg.querySelectorAll('g[aria-label="rule"] line')].map((l) => [Number(l.getAttribute("x1")), Number(l.getAttribute("x2"))] as const);
  const frameRight = (svg: SVGSVGElement, width: number) => width - Number(svg.dataset.marginRight);

  it("on a temporal or numeric x the last point sits on the frame's right edge; the gutter is the longest name plus the gap", () => {
    const numeric = renderChart(spec({ ...S, xAxisType: "numeric" }), rows, W);
    // (+ Plot's 0.5 px group offset.)
    expect(lastPointPx(numeric.svg, "Estate and gift taxes")[0]).toBeCloseTo(frameRight(numeric.svg, 720) + 0.5, 6);
    const r = renderChart(S, rows, W);
    const right = frameRight(r.svg, 720);
    expect(lastPointPx(r.svg, "Individual income taxes")[0]).toBeCloseTo(right + 0.5, 6);
    expect(Number(r.svg.dataset.marginRight)).toBe(
      Math.ceil(END_LABEL_GAP + edgeLabelWidth("Individual income taxes") + FRAME_LABEL_EDGE_PAD),
    );
  });

  it("gridlines, the zero baseline and a y marker stop at the frame; every name starts the gap past it", () => {
    const r = renderChart(S, rows, W);
    const right = frameRight(r.svg, 720);
    const rules = ruleXs(r.svg);
    // Gridlines (several), the baseline and the marker.
    expect(rules.length).toBeGreaterThan(3);
    for (const [, x2] of rules) expect(x2).toBeLessThanOrEqual(right + 0.5);
    const labels = labelInfo(r.svg);
    expect(labels.length).toBe(2);
    for (const l of labels) {
      expect(l.xy[0]).toBeGreaterThan(right);
      // The gap past the last point (+ Plot's 0.5 px group offset).
      expect(l.xy[0] - right).toBeCloseTo(END_LABEL_GAP + 0.5, 6);
    }
    // Without end_labels the rules still run to the svg's edge (published output unchanged).
    const off = renderChart(spec({ ...S, end_labels: undefined }), rows, W);
    expect(ruleXs(off.svg).every(([, x2]) => x2 === 720)).toBe(true);
  });

  it("the crosshair stops at the frame: a pointer in the gutter shows no guide", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: S, rows, width: 720, height: 400 });
    const svg = host.querySelector<SVGSVGElement>(".figure-canvas svg")!;
    const [, , vw, vh] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number) as [number, number, number, number];
    expect(vw).toBeGreaterThan(0);
    Object.defineProperty(svg, "getBoundingClientRect", {
      value: () => ({ width: vw, height: vh, top: 0, left: 0, right: vw, bottom: vh, x: 0, y: 0 }),
      configurable: true,
    });
    const right = frameRight(svg, vw);
    const hit = svg.querySelector(".tbl-crosshair-hit")!;
    const guide = svg.querySelector(".tbl-crosshair")!;
    const move = (x: number) => hit.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: 100, bubbles: true }));
    move(right - 1);
    expect(guide.getAttribute("opacity")).toBe("1");
    expect(Number(guide.getAttribute("x1"))).toBeCloseTo(right, 6);
    for (const x of [right + 1, right + END_LABEL_GAP, vw - 1]) {
      move(x);
      expect(guide.getAttribute("opacity")).toBe("0");
    }
  });

  it("a line that ends before the last x is named beside its own end, inside the plot", () => {
    // "Early" has values through 2018 only; the other line reaches the last x.
    const early = asRows(
      YEARS.flatMap((time, i) => [
        { time, series: "Late", value: String(40 + i) },
        { time, series: "Early", value: i <= 2 ? String(10 + i) : "" },
      ]),
    );
    const r = renderChart(spec({ ...LINE }), early, W);
    const right = frameRight(r.svg, 720);
    const byName = new Map(labelInfo(r.svg).map((l) => [l.text, l.xy]));
    const [ex] = lastPointPx(r.svg, "Early");
    expect(ex).toBeLessThan(right - 100);
    // (The path's coordinates are rounded to 3 decimals.)
    expect(byName.get("Early")![0] - ex).toBeCloseTo(END_LABEL_GAP, 2);
    expect(byName.get("Early")![0]).toBeLessThan(right);
    expect(byName.get("Late")![0] - right).toBeCloseTo(END_LABEL_GAP + 0.5, 6);
  });

  describe("on a categorical x", () => {
    const CATS = ["Under $50k", "$50k-$100k", "$100k-$200k", "Over $200k"];
    const catRows = asRows(
      CATS.flatMap((time, i) => [
        { time, series: "Reaches the last", value: String(10 + i) },
        // Blank at the last category: its end is the third.
        { time, series: "Stops early", value: i < 3 ? String(30 - i) : "" },
      ]),
    );
    const CAT = spec({ ...LINE, xAxisType: "categorical" });

    it("a line reaching the last category is named the gap past the frame's right edge; one that stops early, beside its end", () => {
      const r = renderChart(CAT, catRows, W);
      const right = frameRight(r.svg, 720);
      const byName = new Map(labelInfo(r.svg).map((l) => [l.text, l.xy]));
      // The last category's point sits inside the frame (band padding), so the name moves out to the gutter.
      expect(lastPointPx(r.svg, "Reaches the last")[0]).toBeLessThan(right);
      expect(byName.get("Reaches the last")![0] - right).toBeCloseTo(END_LABEL_GAP + 0.5, 6);
      const [sx] = lastPointPx(r.svg, "Stops early");
      expect(byName.get("Stops early")![0] - sx).toBeCloseTo(END_LABEL_GAP, 2);
      // The PNG export places them the same way.
      const png = buildExportSvg(CAT, catRows);
      const inner = [...png.querySelectorAll("svg")].find((s) => s.getAttribute("data-margin-right") != null) as SVGSVGElement;
      const [, , vw] = (inner.getAttribute("viewBox") ?? "").split(" ").map(Number) as [number, number, number];
      const pngLast = labelInfo(inner).find((l) => l.text === "Reaches the last")!;
      expect(pngLast.xy[0] - frameRight(inner, vw)).toBeCloseTo(END_LABEL_GAP + 0.5, 6);
    });

    it("hover stops at the frame: a pointer over the names shows no guide (without end_labels it still snaps)", () => {
      const hover = (s: ChartSpec, at: (right: number, vw: number) => number[]) => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        mountChart(host, { spec: s, rows: catRows, width: 720, height: 400 });
        const svg = host.querySelector<SVGSVGElement>(".figure-canvas svg")!;
        const [, , vw, vh] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number) as [number, number, number, number];
        Object.defineProperty(svg, "getBoundingClientRect", {
          value: () => ({ width: vw, height: vh, top: 0, left: 0, right: vw, bottom: vh, x: 0, y: 0 }),
          configurable: true,
        });
        // The axis-label centres are read from laid-out boxes: lay each category label out at its tick.
        for (const t of [...svg.querySelectorAll<SVGTextElement>("text")].filter((el) => CATS.includes(el.textContent ?? ""))) {
          const [x] = svgXY(t);
          Object.defineProperty(t, "getBoundingClientRect", {
            value: () => ({ width: 20, height: 10, left: x - 10, right: x + 10, top: vh - 10, bottom: vh, x: x - 10, y: vh - 10 }),
            configurable: true,
          });
        }
        const hit = svg.querySelector(".tbl-catline-hit")!;
        const guide = svg.querySelector(".tbl-catline-guide")!;
        return at(frameRight(svg, vw), vw).map((x) => {
          hit.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: 100, bubbles: true }));
          return guide.getAttribute("opacity");
        });
      };
      expect(hover(CAT, (right, vw) => [right - 2, right + 2, right + END_LABEL_GAP, vw - 1])).toEqual(["1", "0", "0", "0"]);
      expect(hover(spec({ ...CAT, end_labels: undefined }), (right) => [right + 2])).toEqual(["1"]);
    });
  });

  it("the PNG export draws the same frame, rules and names as the live chart at its width", () => {
    const png = buildExportSvg(S, rows);
    const inner = [...png.querySelectorAll("svg")].find((s) => s.getAttribute("data-margin-right") != null) as SVGSVGElement;
    const [, , vw, vh] = (inner.getAttribute("viewBox") ?? "").split(" ").map(Number) as [number, number, number, number];
    expect(vw).toBeGreaterThan(0);
    const live = renderChart(S, rows, { document, width: vw, height: vh });
    expect(inner.dataset.marginRight).toBe(live.svg.dataset.marginRight);
    expect(ruleXs(inner)).toEqual(ruleXs(live.svg));
    const xs = (svg: Element) => labelInfo(svg).map((l) => [l.text, l.xy[0]]);
    expect(xs(inner)).toEqual(xs(live.svg));
    const right = frameRight(inner, vw);
    for (const [, x2] of ruleXs(inner)) expect(x2).toBeLessThanOrEqual(right + 0.5);
    for (const [, x] of xs(inner)) expect(x as number).toBeGreaterThan(right);
  });
});

describe("spreadLabels", () => {
  it("leaves labels that do not crowd each other where they are", () => {
    expect(spreadLabels([10, 50, 100], END_LABEL_MIN_GAP, 0, 200)).toEqual([10, 50, 100]);
  });
  it("spreads a crowd evenly about its centre, in input order, at least the gap apart", () => {
    const out = spreadLabels([100, 100, 100], 13, 0, 200);
    expect(out).toEqual([87, 100, 113]);
  });
  it("keeps a crowd inside the bounds", () => {
    const out = spreadLabels([199, 200], 13, 0, 200);
    expect(Math.max(...out)).toBeLessThanOrEqual(200);
    expect(Math.abs(out[0]! - out[1]!)).toBeGreaterThanOrEqual(13);
  });
});

describe("end_labels under a series picker", () => {
  // CONFIG-SPEC `end_labels`: under a series picker (or a menu) the right margin follows the series
  // drawn, like the legend; it is not held to every series the picker offers.
  const rows = asRows(
    ["United States", "VT"].flatMap((series, k) => YEARS.map((time, i) => ({ time, series, value: String(10 * k + i) }))),
  );
  const picker = (pick: string) =>
    spec({ ...LINE, controls: [{ kind: "series", id: "s", label: "Series", max: 2, default: [pick] }] });
  const marginRight = (root: Element): number => {
    const svg = [...root.querySelectorAll("svg")].find((s) => s.getAttribute("data-margin-right") != null)!;
    return Number(svg.getAttribute("data-margin-right"));
  };
  const live = (s: ChartSpec): number => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: s, rows, width: 720, height: 400 });
    return marginRight(host);
  };

  it("widens the margin for the series drawn, live and in the PNG export", () => {
    const us = live(picker("United States"));
    const vt = live(picker("VT"));
    expect(us).toBeGreaterThan(vt);
    expect(marginRight(buildExportSvg(picker("United States"), rows))).toBe(us);
    expect(marginRight(buildExportSvg(picker("VT"), rows))).toBe(vt);
  });

  it("follows the series a menu with `column` keeps, live and in the PNG export", () => {
    const menu = (pick: string) =>
      spec({
        ...LINE,
        controls: [{ kind: "menu", id: "m", label: "Area", column: "series", default: pick, options: [{ id: "United States", label: "United States" }, { id: "VT", label: "Vermont" }] }],
      });
    const us = live(menu("United States"));
    const vt = live(menu("VT"));
    expect(us).toBeGreaterThan(vt);
    expect(marginRight(buildExportSvg(menu("United States"), rows))).toBe(us);
    expect(marginRight(buildExportSvg(menu("VT"), rows))).toBe(vt);
  });
});

describe("category_legend", () => {
  // Data Book shaped: returns filed by type, the total column coloured apart.
  const CAT_ROWS = asRows(
    [["Individual", "160"], ["Corporate", "7"], ["Estate", "0.1"], ["Total", "167"]].map(([category, value]) => ({ category: category!, value: value! })),
  );
  const BAR = spec({
    chartType: "bar",
    xAxisType: "categorical",
    columns: { x: "category", value: "value" },
    // "Missing" is listed but not drawn; "Estate" is drawn before "Total".
    category_colors: { Total: "amber", Missing: "red", Estate: "violet" },
    category_legend: true,
  });

  it("one row per category_colors entry the chart draws, in category order, in its colour", () => {
    const r = renderChart(BAR, CAT_ROWS, W);
    const rows = r.legendItems!;
    expect(rows.map((i) => i.label)).toEqual(["Estate", "Total"]);
    expect(rows.map((i) => i.color)).toEqual([resolveColor("violet"), resolveColor("amber")]);
    expect(rows.every((i) => i.markerShape === "rect" && !i.nonInteractive && i.annotation && i.category)).toBe(true);
    // The rows' colours are the bars' own fills.
    const fills = [...r.svg.querySelectorAll('g[aria-label="bar"] rect')].map((el) => el.getAttribute("fill"));
    expect(fills).toContain(rows[0]!.color);
    expect(fills).toContain(rows[1]!.color);
  });

  it("follows x_order", () => {
    const r = renderChart(spec({ ...BAR, x_order: ["Total", "Individual", "Corporate", "Estate"] }), CAT_ROWS, W);
    expect(r.legendItems!.map((i) => i.label)).toEqual(["Total", "Estate"]);
  });

  it("a category whose bar has no value draws no row", () => {
    const rows = asRows(CAT_ROWS.map((r) => {
      const o = r as unknown as Record<string, string>;
      return o.category === "Estate" ? { ...o, value: "" } : o;
    }));
    expect(renderChart(BAR, rows, W).legendItems!.map((i) => i.label)).toEqual(["Total"]);
  });

  it("a waterfall keys its category_colors too, but not a skip step", () => {
    const rows = asRows([
      ...CAT_ROWS.map((r) => ({ ...(r as unknown as Record<string, string>), kind: "" })),
      { category: "Gap", value: "", kind: "skip" },
    ]);
    const wf = spec({
      chartType: "waterfall",
      xAxisType: "categorical",
      columns: { x: "category", value: "value", kind: "kind" },
      category_colors: { Corporate: "violet", Gap: "red" },
      category_legend: true,
    });
    expect(renderChart(wf, rows, W).legendItems!.map((i) => i.label)).toEqual(["Corporate"]);
  });

  it("a waterfall step with a blank delta (a zero-height bar) draws no row; a blank total does", () => {
    const rows = asRows([
      { category: "Start", value: "100", kind: "total" },
      { category: "Corporate", value: "", kind: "" },
      { category: "Estate", value: "-5", kind: "" },
      { category: "End", value: "", kind: "total" },
    ]);
    const wf = spec({
      chartType: "waterfall",
      xAxisType: "categorical",
      columns: { x: "category", value: "value", kind: "kind" },
      category_colors: { Corporate: "violet", Estate: "red", End: "amber" },
      category_legend: true,
    });
    expect(renderChart(wf, rows, W).legendItems!.map((i) => i.label)).toEqual(["Estate", "End"]);
  });

  it("a waterfall without columns.kind keys its category_colors", () => {
    const wf = spec({
      chartType: "waterfall",
      xAxisType: "categorical",
      columns: { x: "category", value: "value" },
      category_colors: { Corporate: "violet" },
      category_legend: true,
    });
    expect(renderChart(wf, CAT_ROWS, W).legendItems!.map((i) => i.label)).toEqual(["Corporate"]);
  });

  it("the live legend and the PNG export draw the rows", () => {
    const c = document.createElement("div");
    document.body.appendChild(c);
    mountChart(c, { spec: BAR, rows: CAT_ROWS, width: 800, height: 400 });
    const items = [...c.querySelectorAll(".tbl-legend-item")];
    expect(items.map((b) => b.textContent)).toEqual(["Estate", "Total"]);
    // Buttons that hover and pin, keyed on data-annotation as the bars they name are.
    expect(items.every((b) => b.tagName === "BUTTON" && !b.hasAttribute("data-series"))).toBe(true);
    expect(items.map((b) => b.getAttribute("data-annotation"))).toEqual(["category:Estate", "category:Total"]);
    const png = buildExportSvg(BAR, CAT_ROWS);
    const texts = [...png.querySelectorAll("text")].map((t) => t.textContent);
    // Each name once on the axis and once in the legend.
    expect(texts.filter((t) => t === "Total").length).toBe(2);
    expect(texts.filter((t) => t === "Estate").length).toBe(2);
    expect(texts.filter((t) => t === "Corporate").length).toBe(1);
  });

  it("legend: false still hides everything; absent or false is byte-identical", () => {
    expect(renderChart(spec({ ...BAR, legend: false }), CAT_ROWS, W).legendItems).toBeNull();
    const off = renderChart(spec({ ...BAR, category_legend: undefined }), CAT_ROWS, W);
    const no = renderChart(spec({ ...BAR, category_legend: false }), CAT_ROWS, W);
    expect(off.legendItems).toBeNull();
    expect(no.legendItems).toBeNull();
    expect(no.svg.outerHTML).toBe(off.svg.outerHTML);
    // On, the plot differs only by the keys its coloured bars carry for the legend's hover.
    const on = renderChart(BAR, CAT_ROWS, W).svg.outerHTML;
    expect(on).not.toBe(off.svg.outerHTML);
    expect(on.replace(/ data-annotation="category:[^"]*"/g, "")).toBe(off.svg.outerHTML);
  });

  it("draws no rows where category_colors paints nothing (a grouped bar)", () => {
    const grouped = asRows(
      CAT_ROWS.flatMap((r) => ["A", "B"].map((series) => ({ ...(r as unknown as Record<string, string>), series }))),
    );
    const s = spec({ ...BAR, columns: { x: "category", series: "series", value: "value" } });
    const r = renderChart(s, grouped, W);
    expect(r.legendItems!.map((i) => i.label)).toEqual(["A", "B"]);
  });
});

describe("category_legend rows hover and pin the bars of their category (live)", () => {
  const ROWS = asRows(
    [["Individual", "160"], ["Corporate", "7"], ["Estate", "3"], ["Partnership", "5"], ["Total", "175"]].map(([category, value]) => ({ category: category!, value: value! })),
  );
  const COLOURS = { Total: "amber", Estate: "violet" };
  const BAR2 = spec({
    chartType: "bar",
    xAxisType: "categorical",
    columns: { x: "category", value: "value" },
    category_colors: COLOURS,
    category_legend: true,
  });
  const mount = (s: ChartSpec, rows: TidyRow[] = ROWS) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: s, rows, width: 800, height: 400 });
    const svg = host.querySelector<SVGSVGElement>(".figure-canvas svg")!;
    const row = (label: string) => [...host.querySelectorAll<HTMLElement>(".tbl-legend-item")].find((b) => b.textContent === label)!;
    const bars = () => [...svg.querySelectorAll<SVGRectElement>('g[aria-label="bar"] rect')];
    /** Fill of each bar left lit (not dimmed). */
    const lit = () => bars().filter((b) => !b.classList.contains("tbl-dimmed")).map((b) => b.getAttribute("fill"));
    const dimmedCount = () => bars().filter((b) => b.classList.contains("tbl-dimmed")).length;
    return { host, svg, row, bars, lit, dimmedCount };
  };
  /** Every bar carrying a category key is painted that category's colour, and every bar painted a
   *  keyed colour carries its key: the tags sit on the right rects whatever the emission order. */
  const expectTagsMatchFills = (svg: Element, colours: Record<string, string>) => {
    const keyOf = new Map(Object.entries(colours).map(([c, tok]) => [resolveColor(tok)!, `category:${c}`]));
    const rects = [...svg.querySelectorAll('g[aria-label="bar"] rect')].filter((r) => r.getAttribute("fill") !== "none");
    let keyed = 0;
    for (const r of rects) {
      const want = keyOf.get(r.getAttribute("fill")!);
      expect(r.getAttribute("data-annotation") ?? undefined).toBe(want);
      if (want) keyed++;
    }
    expect(keyed).toBeGreaterThan(0);
  };

  it("hovering a row lights exactly that category's bars and dims the rest; leaving clears", () => {
    const m = mount(BAR2);
    m.row("Total").dispatchEvent(new PointerEvent("pointerenter"));
    expect(m.lit()).toEqual([resolveColor("amber")]);
    expect(m.dimmedCount()).toBe(4);
    m.row("Total").dispatchEvent(new PointerEvent("pointerleave"));
    expect(m.dimmedCount()).toBe(0);
    m.row("Estate").dispatchEvent(new PointerEvent("pointerenter"));
    expect(m.lit()).toEqual([resolveColor("violet")]);
  });

  it("a legend of one row (only Total coloured) still dims the other bars", () => {
    const m = mount(spec({ ...BAR2, category_colors: { Total: "amber" } }));
    expect([...m.host.querySelectorAll(".tbl-legend-item")].length).toBe(1);
    m.row("Total").dispatchEvent(new PointerEvent("pointerenter"));
    expect(m.lit()).toEqual([resolveColor("amber")]);
    expect(m.dimmedCount()).toBe(4);
  });

  it("click pins (held after the pointer leaves), a second click unpins; pins combine", () => {
    const m = mount(BAR2);
    const total = m.row("Total");
    total.dispatchEvent(new PointerEvent("pointerenter"));
    total.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    total.dispatchEvent(new PointerEvent("pointerleave"));
    expect(total.classList.contains("is-pinned")).toBe(true);
    expect(total.getAttribute("aria-pressed")).toBe("true");
    expect(m.lit()).toEqual([resolveColor("amber")]);
    m.row("Estate").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(m.lit().sort()).toEqual([resolveColor("amber"), resolveColor("violet")].sort());
    m.row("Estate").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    total.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(total.getAttribute("aria-pressed")).toBe("false");
    expect(m.dimmedCount()).toBe(0);
  });

  it("keyboard: focus highlights as hover does, blur clears, and the row is a focusable button", () => {
    const m = mount(BAR2);
    const total = m.row("Total");
    expect(total.tagName).toBe("BUTTON");
    total.dispatchEvent(new FocusEvent("focus"));
    expect(m.lit()).toEqual([resolveColor("amber")]);
    total.dispatchEvent(new FocusEvent("blur"));
    expect(m.dimmedCount()).toBe(0);
  });

  it("the keys land on the right bars: x_order, a blank bar, horizontal, sectioned, waterfall", () => {
    expectTagsMatchFills(mount(spec({ ...BAR2, x_order: ["Total", "Estate", "Individual", "Corporate", "Partnership"] })).svg, COLOURS);
    const blank = asRows(ROWS.map((r) => {
      const o = r as unknown as Record<string, string>;
      return o.category === "Corporate" ? { ...o, value: "" } : o;
    }));
    expectTagsMatchFills(mount(BAR2, blank).svg, COLOURS);
    expectTagsMatchFills(mount(spec({ ...BAR2, orientation: "horizontal" })).svg, COLOURS);
    const sectioned = asRows(ROWS.map((r, i) => ({ ...(r as unknown as Record<string, string>), sec: i < 2 ? "A" : "B" })));
    const sec = mount(spec({ ...BAR2, orientation: "horizontal", columns: { x: "category", value: "value", section: "sec" } }), sectioned);
    expectTagsMatchFills(sec.svg, COLOURS);
    sec.row("Estate").dispatchEvent(new PointerEvent("pointerenter"));
    expect(sec.lit()).toEqual([resolveColor("violet")]);
    const wfRows = asRows([
      { category: "Start", value: "100", kind: "total" },
      { category: "Gap", value: "", kind: "skip" },
      { category: "Estate", value: "-5", kind: "" },
      { category: "Corporate", value: "7", kind: "" },
      { category: "Total", value: "", kind: "total" },
    ]);
    const wf = mount(
      spec({ chartType: "waterfall", xAxisType: "categorical", columns: { x: "category", value: "value", kind: "kind" }, category_colors: COLOURS, category_legend: true }),
      wfRows,
    );
    expectTagsMatchFills(wf.svg, COLOURS);
    wf.row("Total").dispatchEvent(new PointerEvent("pointerenter"));
    expect(wf.lit()).toEqual([resolveColor("amber")]);
  });

  it("a right-hand legend keeps the rows in category order, and they do not count as series rows", () => {
    const s = spec({ ...BAR2, legendPosition: "right" });
    const items = renderChart(s, ROWS, W).legendItems!;
    expect(items.map((i) => i.label)).toEqual(["Estate", "Total"]);
    expect(orderForRightLegend(items).map((i) => i.label)).toEqual(["Estate", "Total"]);
    expect(legendSeriesCount(items)).toBe(0);
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: s, rows: ROWS, width: 900, height: 400 });
    expect([...host.querySelectorAll(".tbl-legend-item")].map((b) => b.textContent)).toEqual(["Estate", "Total"]);
    // The PNG's right column reads the same way, top to bottom.
    const png = buildExportSvg(s, ROWS);
    const ys = (name: string) => [...png.querySelectorAll("text")].filter((t) => t.textContent === name).map((t) => svgXY(t)[1]);
    expect(Math.min(...ys("Estate"))).toBeLessThan(Math.min(...ys("Total")));
  });

  it("no keys without category_legend (the bars carry no data-annotation)", () => {
    const r = renderChart(spec({ ...BAR2, category_legend: undefined }), ROWS, W);
    expect(r.svg.querySelectorAll("[data-annotation]").length).toBe(0);
  });
});

describe("where the fields validate", () => {
  const base = { title: "t", data: "d.csv" };
  it("end_labels is accepted on a line chart and category_legend on a bar or waterfall with category_colors", () => {
    expect(validateSpec({ ...base, chartType: "line", xAxisType: "temporal", end_labels: true }).errors).toEqual([]);
    for (const chartType of ["bar", "waterfall"]) {
      expect(validateSpec({ ...base, chartType, xAxisType: "categorical", category_colors: { Total: "amber" }, category_legend: true }).errors).toEqual([]);
    }
  });
  it("end_labels: true on any other chart type is an error; false is accepted", () => {
    for (const chartType of ["bar", "area", "scatter"]) {
      const res = validateSpec({ ...base, chartType, xAxisType: "numeric", end_labels: true });
      expect(res.errors.join(" ")).toMatch(/end_labels .*"line" only/);
    }
    expect(validateSpec({ ...base, chartType: "bar", xAxisType: "categorical", end_labels: false }).errors).toEqual([]);
  });
  it("category_legend with nothing to key is an error", () => {
    expect(validateSpec({ ...base, chartType: "line", xAxisType: "categorical", category_colors: { A: "amber" }, category_legend: true }).errors.join(" ")).toMatch(/category_legend/);
    expect(validateSpec({ ...base, chartType: "bar", xAxisType: "categorical", category_legend: true }).errors.join(" ")).toMatch(/category_legend .*has none/);
    // A grouped bar ignores category_colors: a data error, as the series count is the data's.
    const grouped = spec({ chartType: "bar", xAxisType: "categorical", columns: { x: "x", series: "s", value: "v" }, category_colors: { a: "amber" }, category_legend: true });
    const rows = asRows([{ x: "a", s: "A", v: "1" }, { x: "a", s: "B", v: "2" }]);
    expect(validateChartData(grouped, rows).errors.join(" ")).toMatch(/category_legend: a bar chart of 2 series/);
    // series_order down to one series: it paints.
    expect(validateChartData(spec({ ...grouped, series_order: ["A"] }), rows).errors.join(" ")).not.toMatch(/category_legend/);
  });
  it("both are validation errors on a timeline and a treemap", () => {
    for (const field of ["end_labels", "category_legend"]) {
      expect(validateSpec({ ...base, chartType: "timeline", xAxisType: "temporal", [field]: true }).valid).toBe(false);
      expect(validateSpec({ ...base, chartType: "treemap", xAxisType: "categorical", [field]: true }).valid).toBe(false);
    }
  });
});
