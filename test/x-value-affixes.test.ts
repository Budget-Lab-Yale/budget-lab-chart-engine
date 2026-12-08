// @vitest-environment jsdom
//
// `x_value_prefix` / `x_value_suffix`: affixes for a NUMERIC x-axis (AILMT puts percentages on one).
// They go through the single numeric-x formatter pair (`formatNumericX` / `formatNumericTick`,
// util.ts), so every surface that prints a numeric x agrees: the axis ticks, the line crosshair's
// header, the scatter hover card's x row and the `{x}` row token of a point callout. Every render
// check runs live and on the PNG export's re-render (`buildExportSvg`), which renders from the spec
// rather than serialising the live DOM. Absent, nothing changes (the goldens hold that).
import { describe, it, expect, beforeEach } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { formatNumericTick, formatNumericX, resolveXValueAffixes } from "../src/engine/util";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const OPTS = { width: 720, height: 400, document } as const;

const SCATTER = {
  chartType: "scatter",
  title: "T",
  xAxisType: "numeric",
  columns: { x: "x", value: "y" },
  data: "d.csv",
} as unknown as ChartSpec;
const LINE = { ...SCATTER, chartType: "line" } as unknown as ChartSpec;

const rowsAt = (xs: number[], facet?: string): TidyRow[] =>
  xs.map((x, i) => ({ x: String(x), y: String(i + 1), ...(facet ? { f: facet } : {}) })) as unknown as TidyRow[];
const DATA = rowsAt([0, 20, 40, 60]);

const with_ = (spec: ChartSpec, extra: Record<string, unknown>): ChartSpec =>
  ({ ...spec, ...extra }) as unknown as ChartSpec;
const PCT = with_(SCATTER, { x_value_suffix: "%" });

const xTickTexts = (root: Element): string[] =>
  Array.from(root.querySelectorAll('[aria-label="x-axis tick label"] text')).map((t) => (t.textContent ?? "").trim());
const texts = (root: Element): string[] => Array.from(root.querySelectorAll("text")).map((t) => t.textContent ?? "");

beforeEach(() => {
  document.body.innerHTML = "";
});

function mount(spec: ChartSpec, rows: TidyRow[]): SVGSVGElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  mountChart(container, { spec, rows, width: 720, height: 400 } as never);
  return container.querySelector<SVGSVGElement>(".figure-canvas svg")!;
}

describe("resolveXValueAffixes and the numeric-x formatter pair", () => {
  it("reads both fields, each side defaulting to an empty string", () => {
    expect(resolveXValueAffixes({ x_value_prefix: "$", x_value_suffix: "%" })).toEqual({ prefix: "$", suffix: "%" });
    expect(resolveXValueAffixes({})).toEqual({ prefix: "", suffix: "" });
    // The y affixes are a different pair and do not leak onto x.
    expect(resolveXValueAffixes({ value_prefix: "$", value_suffix: "%" } as never)).toEqual({ prefix: "", suffix: "" });
  });

  it("keeps the grouping and puts a prefix after the minus sign", () => {
    expect(formatNumericX(1500, { prefix: "$", suffix: "" })).toBe("$1,500");
    expect(formatNumericTick(1500, { prefix: "$", suffix: "" })).toBe("$1,500");
    expect(formatNumericX(-5, { prefix: "$", suffix: "" })).toBe("-$5");
    expect(formatNumericTick(20, { prefix: "", suffix: "%" })).toBe("20%");
    expect(formatNumericX(0, { prefix: "", suffix: "%" })).toBe("0%");
    expect(formatNumericX(2.345678, { prefix: "", suffix: " pp" })).toBe("2.35 pp");
  });

  it("without affixes the formatters are unchanged", () => {
    expect(formatNumericX(1500)).toBe("1,500");
    expect(formatNumericTick(20)).toBe("20");
    expect(formatNumericX(1500, { prefix: "", suffix: "" })).toBe("1,500");
  });
});

describe("CONFIG-SPEC Value units: x_value_suffix on the numeric x-axis ticks, live and export", () => {
  it('x_value_suffix "%" puts "20%" on the ticks, live and in the PNG export', () => {
    const live = xTickTexts(renderChart(PCT, DATA, OPTS).svg);
    expect(live).toContain("20%");
    for (const t of live) expect(t).toMatch(/%$/);
    const png = xTickTexts(buildExportSvg(PCT, DATA));
    expect(png).toContain("20%");
    for (const t of png) expect(t).toMatch(/%$/);
  });

  it("control: without it the same tick reads 20", () => {
    expect(xTickTexts(renderChart(SCATTER, DATA, OPTS).svg)).toContain("20");
    expect(xTickTexts(buildExportSvg(SCATTER, DATA))).toContain("20");
  });

  it('x_value_prefix "$" keeps the thousands separator: a tick at 1500 reads "$1,500"', () => {
    const spec = with_(SCATTER, { x_value_prefix: "$", x_ticks: [0, 1500, 3000] });
    const rows = rowsAt([0, 1500, 3000]);
    expect(xTickTexts(renderChart(spec, rows, OPTS).svg)).toEqual(["$0", "$1,500", "$3,000"]);
    expect(xTickTexts(buildExportSvg(spec, rows))).toEqual(["$0", "$1,500", "$3,000"]);
  });

  it('a prefix sits after the minus sign on a negative tick: "-$1,500", live and export', () => {
    const spec = with_(SCATTER, { x_value_prefix: "$", x_ticks: [-1500, 0, 1500] });
    const rows = rowsAt([-1500, 0, 1500]);
    expect(xTickTexts(renderChart(spec, rows, OPTS).svg)).toEqual(["-$1,500", "$0", "$1,500"]);
    expect(xTickTexts(buildExportSvg(spec, rows))).toEqual(["-$1,500", "$0", "$1,500"]);
  });

  it("value_prefix / value_suffix never reach the x-axis ticks", () => {
    const spec = with_(SCATTER, { value_prefix: "$", value_suffix: "%" });
    const ticks = xTickTexts(renderChart(spec, DATA, OPTS).svg);
    expect(ticks).toContain("20");
    for (const t of ticks) expect(t).not.toMatch(/[$%]/);
  });

  it("a line chart's ticks take them too", () => {
    expect(xTickTexts(renderChart(with_(LINE, { x_value_suffix: "%" }), DATA, OPTS).svg)).toContain("20%");
  });

  it("every small-multiples pane takes them, live and export", () => {
    const spec = with_(SCATTER, {
      columns: { x: "x", value: "y", facet: "f" },
      small_multiples: { mode: "shared", columns: 2 },
      x_value_suffix: "%",
    });
    const rows = [...rowsAt([0, 20, 40, 60], "P"), ...rowsAt([0, 30, 60], "Q")];
    const fig = renderFigure(spec, rows, { gridWidth: 720, gridGap: 16, height: 300 });
    expect(fig.panes).toHaveLength(2);
    for (const p of fig.panes) {
      const ticks = xTickTexts(p.svg as SVGSVGElement);
      expect(ticks.length).toBeGreaterThan(0);
      for (const t of ticks) expect(t).toMatch(/%$/);
    }
    const png = xTickTexts(buildExportSvg(spec, rows));
    expect(png.length).toBeGreaterThan(0);
    for (const t of png) expect(t).toMatch(/%$/);
  });
});

describe("CONFIG-SPEC Value units: x_value_suffix in the crosshair header and the scatter card's x row", () => {
  it('the line crosshair header formatter reads "20%"', () => {
    const r = renderChart(with_(LINE, { x_value_suffix: "%" }), DATA, OPTS);
    expect(r.tooltipXFormat!(r.tooltipXParse!("20"))).toBe("20%");
    const area = renderChart(with_(LINE, { chartType: "area", x_value_suffix: "%" }), DATA, OPTS);
    expect(area.tooltipXFormat!(area.tooltipXParse!("20"))).toBe("20%");
    // Control.
    const plain = renderChart(LINE, DATA, OPTS);
    expect(plain.tooltipXFormat!(plain.tooltipXParse!("20"))).toBe("20");
  });

  it('a mounted line chart\'s crosshair header shows "20%" on hover', () => {
    const svg = mount(with_(LINE, { x_value_suffix: "%" }), DATA);
    const vb = svg.viewBox.baseVal;
    Object.defineProperty(svg, "getBoundingClientRect", {
      value: () => ({ width: vb.width, height: vb.height, top: 0, left: 0, right: vb.width, bottom: vb.height, x: 0, y: 0 }),
      configurable: true,
    });
    const ml = +(svg.dataset.marginLeft ?? "") || 0;
    const mr = +(svg.dataset.marginRight ?? "") || 8;
    const px = ml + (20 / 60) * (vb.width - ml - mr);
    svg
      .querySelector(".tbl-crosshair-hit")!
      .dispatchEvent(new PointerEvent("pointermove", { clientX: px, clientY: vb.height / 2, bubbles: true }));
    expect(document.body.querySelector(".tbl-tooltip .tbl-tooltip-head")!.textContent).toBe("20%");
  });

  it('the scatter hover card\'s x row reads "20%"', () => {
    const svg = mount(PCT, rowsAt([20]));
    svg
      .querySelector('g[aria-label="dot"] circle')!
      .dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
    // The card's rows are x then y, so the first value cell is the formatted x.
    const cells = document.body.querySelectorAll(".tbl-tooltip .tbl-tooltip-row .tbl-tooltip-value");
    expect(cells[0]!.textContent).toBe("20%");
    // The y row is untouched: x affixes are not value affixes.
    expect(cells[1]!.textContent).not.toMatch(/%/);
  });
});

describe("CONFIG-SPEC Value units: the small-multiples hover x reading takes the x affixes", () => {
  // On a multi-pane line or area figure the coordinated cursor is on by default, and the hovered
  // pane's only x reading is the echo drawn at its axis (the primary crosshair builds no card).
  const FACETED = with_(LINE, {
    columns: { x: "x", value: "y", facet: "f" },
    small_multiples: { mode: "shared", columns: 2 },
  });
  const paneRows = (xs: number[]) => [...rowsAt(xs, "P"), ...rowsAt(xs, "Q")];

  /** Mount, hover pane 0 at data x `x` over the drawn domain [xMin, xMax], return its x echo text. */
  function echoAt(spec: ChartSpec, rows: TidyRow[], x: number, xMin: number, xMax: number): string[] {
    const container = document.createElement("div");
    document.body.appendChild(container);
    mountChart(container, { spec, rows, width: 838, height: 420 } as never);
    const pane0 = container.querySelector<SVGSVGElement>(".figure-pane svg")!;
    const vb = pane0.viewBox.baseVal;
    Object.defineProperty(pane0, "getBoundingClientRect", {
      value: () => ({ width: vb.width, height: vb.height, top: 0, left: 0, right: vb.width, bottom: vb.height, x: 0, y: 0 }),
      configurable: true,
    });
    // jsdom lays out no text, and the echo sits on the x-axis tick rows it finds by measuring the
    // labels below the plot: give them a box there (dom-contract.test.ts' mockAxisLabelLayout).
    for (const t of Array.from(pane0.querySelectorAll("text"))) {
      if (t.closest(".tbl-y-tick-label")) continue;
      Object.defineProperty(t, "getBoundingClientRect", {
        value: () => ({ width: 24, height: 12, top: 1000, bottom: 1012, left: 100, right: 124, x: 100, y: 1000 }),
        configurable: true,
      });
    }
    const ml = +(pane0.dataset.marginLeft ?? "") || 0;
    const mr = +(pane0.dataset.marginRight ?? "") || 8;
    const px = ml + ((x - xMin) / (xMax - xMin)) * (vb.width - ml - mr);
    pane0
      .querySelector(".tbl-crosshair-hit")!
      .dispatchEvent(new PointerEvent("pointermove", { clientX: px, clientY: vb.height / 2, bubbles: true }));
    return Array.from(pane0.querySelectorAll(".tbl-coord-axis-label-text")).map((t) => t.textContent ?? "");
  }

  it('x_value_suffix "%": the hovered pane x reading is "20%" on a line and an area figure', () => {
    for (const chartType of ["line", "area"]) {
      const spec = with_(FACETED, { chartType, x_value_suffix: "%" });
      expect(echoAt(spec, paneRows([0, 20, 40, 60]), 20, 0, 60)).toEqual(["20%"]);
    }
  });

  it('x_value_prefix "$" keeps the grouping: "$1,500"', () => {
    const spec = with_(FACETED, { x_value_prefix: "$" });
    expect(echoAt(spec, paneRows([0, 1500, 3000]), 1500, 0, 3000)).toEqual(["$1,500"]);
  });

  it("control: without affixes the reading is unchanged (the plain number, ungrouped)", () => {
    expect(echoAt(FACETED, paneRows([0, 1500, 3000]), 1500, 0, 3000)).toEqual(["1500"]);
    expect(echoAt(FACETED, paneRows([0, 20, 40, 60]), 20, 0, 60)).toEqual(["20"]);
  });
});

describe("CONFIG-SPEC Annotations row tokens: {x} carries x_value_suffix, live and export", () => {
  const spec = with_(PCT, { annotations: { points: [{ x: "20", y: 2, label: "at {x}" }] } });

  it('"at {x}" renders "at 20%"', () => {
    expect(texts(renderChart(spec, DATA, OPTS).svg)).toContain("at 20%");
    expect(texts(buildExportSvg(spec, DATA))).toContain("at 20%");
  });

  it("control: without the suffix it renders at 20", () => {
    const plain = with_(SCATTER, { annotations: { points: [{ x: "20", y: 2, label: "at {x}" }] } });
    expect(texts(renderChart(plain, DATA, OPTS).svg)).toContain("at 20");
  });
});

describe("CONFIG-SPEC Value units: an annotations.xAxis label's {value} does not take the x affixes", () => {
  it("keeps the raw x without value_format, and value_format's own affixes with it", () => {
    const marker = (extra: Record<string, unknown>) =>
      with_(PCT, { annotations: { xAxis: [{ x: "20", label: "m={value}", ...extra }] } });
    expect(texts(renderChart(marker({}), DATA, OPTS).svg)).toContain("m=20");
    expect(texts(buildExportSvg(marker({}), DATA))).toContain("m=20");
    const formatted = marker({ value_format: { decimals: 0, suffix: " pts" } });
    expect(texts(renderChart(formatted, DATA, OPTS).svg)).toContain("m=20 pts");
  });
});

describe("CONFIG-SPEC Value units: x_value_prefix / x_value_suffix validation", () => {
  for (const field of ["x_value_prefix", "x_value_suffix"] as const) {
    for (const xAxisType of ["temporal", "quarterly", "categorical"]) {
      it(`${field} on a ${xAxisType} x-axis is an error naming numeric`, () => {
        const res = validateSpec({ ...LINE, xAxisType, [field]: "%" });
        expect(res.valid).toBe(false);
        expect(res.errors.join("\n")).toMatch(new RegExp(`${field} .*numeric`));
      });
    }
    it(`${field} on a histogram is an error naming histogram.bin_label`, () => {
      const res = validateSpec({ ...LINE, chartType: "histogram", [field]: "%" });
      expect(res.valid).toBe(false);
      expect(res.errors.join("\n")).toMatch(new RegExp(`${field} .*histogram.*bin_label`));
    });
    it(`${field} must be a string`, () => {
      expect(validateSpec({ ...LINE, [field]: 5 }).valid).toBe(false);
    });
  }

  it("accepts them on numeric line, area and scatter charts", () => {
    for (const chartType of ["line", "area", "scatter"]) {
      expect(validateSpec({ ...LINE, chartType, x_value_prefix: "$", x_value_suffix: "%" })).toEqual({
        valid: true,
        errors: [],
      });
    }
  });
});
