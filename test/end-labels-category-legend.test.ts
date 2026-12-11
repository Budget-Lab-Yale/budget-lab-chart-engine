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
import { END_LABEL_CLASS, END_LABEL_MIN_GAP, spreadLabels } from "../src/engine/marks/line";
import { resolveColor } from "../src/engine/palette";
import { TBL_MARGIN_RIGHT } from "../src/engine/theme";
import { edgeLabelWidth } from "../src/engine/annotation-paint";
import { validateSpec } from "../src/spec/validate";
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

  it("is ignored on other chart types, and absent or false is byte-identical", () => {
    const off = renderChart({ ...LINE, end_labels: undefined } as ChartSpec, FOUR, W).svg.outerHTML;
    expect(renderChart({ ...LINE, end_labels: false } as ChartSpec, FOUR, W).svg.outerHTML).toBe(off);
    const bar = spec({ chartType: "bar", xAxisType: "categorical", columns: { x: "time", series: "series", value: "value" } });
    const barOff = renderChart(bar, FOUR, W);
    const barOn = renderChart({ ...bar, end_labels: true } as ChartSpec, FOUR, W);
    expect(barOn.svg.outerHTML).toBe(barOff.svg.outerHTML);
    expect(barOn.legendItems).toEqual(barOff.legendItems);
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
    expect(rows.every((i) => i.markerShape === "rect" && i.nonInteractive)).toBe(true);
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
    // Plain rows: no button, nothing to hover or pin.
    expect(items.every((b) => b.tagName === "SPAN" && !b.hasAttribute("data-series"))).toBe(true);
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
    expect(renderChart(BAR, CAT_ROWS, W).svg.outerHTML).toBe(off.svg.outerHTML);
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

describe("where the fields validate", () => {
  const base = { title: "t", data: "d.csv" };
  it("both are accepted on a line and a bar chart", () => {
    for (const chartType of ["line", "bar"]) {
      const res = validateSpec({ ...base, chartType, xAxisType: "categorical", end_labels: true, category_legend: true });
      expect(res.errors).toEqual([]);
    }
  });
  it("both are validation errors on a timeline and a treemap", () => {
    for (const field of ["end_labels", "category_legend"]) {
      expect(validateSpec({ ...base, chartType: "timeline", xAxisType: "temporal", [field]: true }).valid).toBe(false);
      expect(validateSpec({ ...base, chartType: "treemap", xAxisType: "categorical", [field]: true }).valid).toBe(false);
    }
  });
});
