// @vitest-environment jsdom
//
// Task 8 (issue #30): every addressable hover-chrome element carries a class, and
// `MountOptions.tooltipContainer` lets a consumer reparent the floating tooltip card.
//
// Two concrete problems from issue #30's workaround table:
//   1. The coordinated-cursor's value-pill capsule and its x-axis "band echo" box are both
//      unclassed <rect>s sharing the SAME presentation attributes (rx="3", fill, etc.) — so a
//      consumer stylesheet can only tell them apart via `rect[rx="3"]`.
//   2. The floating tooltip is hard-appended to `document.body`, so no selector scoped under a
//      figure's own container can reach it.
//
// This file asserts the fix WITHOUT depending on `rx` (or any other presentation attribute) to
// select either rect, and asserts the fix changes NOTHING visually: the rects' presentation
// attributes must still match crosshair.ts's addCoordPill/addCoordAxisLabel exactly.
import { describe, it, expect, beforeEach } from "vitest";
import { mountChart } from "../src/engine/render-live";
import { attachSecondaryLineCursor } from "../src/engine/crosshair";
import { CHART_CSS } from "../src/embed/styles";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

beforeEach(() => {
  // The floating tooltip is module-level shared state (crosshair.ts's getSharedTooltip) keyed by
  // its parent element. A stale element left over from a prior test (still a child of
  // document.body) would make `parent.contains(existing)` true and get silently reused, so clear
  // document.body between tests.
  document.body.innerHTML = "";
});

/** Map every text element's (mocked) layout so `makeAxisRows`/`findAxisLabelBox` in crosshair.ts
 *  — which read real `getBoundingClientRect()` geometry, unavailable in jsdom — treat every
 *  non-y-tick text label as sitting on one row well below the plot (a real x-axis category
 *  label's actual position doesn't matter here; only "below the plot, non-zero width" does). */
function mockAxisLabelLayout(svg: SVGSVGElement): void {
  const vb = svg.viewBox.baseVal;
  Object.defineProperty(svg, "getBoundingClientRect", {
    value: () => ({
      width: vb.width, height: vb.height, top: 0, left: 0,
      right: vb.width, bottom: vb.height, x: 0, y: 0,
    }),
    configurable: true,
  });
  for (const t of Array.from(svg.querySelectorAll("text"))) {
    if (t.closest(".tbl-y-tick-label")) continue;
    Object.defineProperty(t, "getBoundingClientRect", {
      value: () => ({ width: 24, height: 12, top: 1000, bottom: 1012, left: 100, right: 124, x: 100, y: 1000 }),
      configurable: true,
    });
  }
}

// A cumulative (all-positive, netDisplay: "text") 2-series stack: no net dot forces the tooltip,
// so hovering drives the COORDINATED-CURSOR pills (task 17), not the floating tooltip card —
// the path that draws the coord-pill capsule and (on the active pane) the axis-label echo box.
const STACK_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "dom-contract stacked",
  xAxisType: "categorical",
  series_order: ["Up", "Down"],
  barStack: { netDisplay: "text" },
  data: "inline",
};
const STACK_ROWS: TidyRow[] = [
  { time: "A", series: "Up", value: "6" },
  { time: "A", series: "Down", value: "4" },
  { time: "B", series: "Up", value: "5" },
  { time: "B", series: "Down", value: "2" },
];

/** Mount STACK_SPEC and hover the first bar, returning its (now-active) chart SVG. */
function mountAndHoverStack(container: HTMLElement, opts: Partial<Parameters<typeof mountChart>[1]> = {}): SVGSVGElement {
  mountChart(container, { spec: STACK_SPEC, rows: STACK_ROWS, width: 600, height: 360, ...opts });
  const svg = container.querySelector<SVGSVGElement>(".figure-canvas svg")!;
  mockAxisLabelLayout(svg);
  document.body.appendChild(container);
  const rect = svg.querySelector<SVGRectElement>('g[aria-label="bar"] rect')!;
  const cx = parseFloat(rect.getAttribute("x") ?? "0") + parseFloat(rect.getAttribute("width") ?? "0") / 2;
  const hit = svg.querySelector(".tbl-band-crosshair-hit")!;
  hit.dispatchEvent(new PointerEvent("pointermove", { clientX: cx, clientY: 20, bubbles: true }));
  return svg;
}

// The exact presentation attributes set at crosshair.ts's addCoordPill (~:1976-1983) and
// addCoordAxisLabel (~:2150-2157) — both rects use the SAME frosted-glass styling. Naming the
// rects with a class must not touch any of these.
const FROSTED_RECT_ATTRS = {
  rx: "3",
  fill: "#ffffff",
  "fill-opacity": "0.82",
  stroke: "#c8cdd7",
  "stroke-opacity": "0.7",
};

describe("hover-chrome elements each carry a class (issue #30)", () => {
  it("the coord-pill capsule carries tbl-coord-pill, not tbl-coord-axis-label", () => {
    const container = document.createElement("div");
    const svg = mountAndHoverStack(container);

    const pills = svg.querySelectorAll<SVGRectElement>("g.tbl-coord rect.tbl-coord-pill");
    expect(pills.length).toBeGreaterThan(0); // one per hovered-category segment (Up + Down)
    for (const pill of Array.from(pills)) {
      expect(pill.classList.contains("tbl-coord-axis-label")).toBe(false);
      for (const [attr, val] of Object.entries(FROSTED_RECT_ATTRS)) {
        expect(pill.getAttribute(attr)).toBe(val);
      }
    }
  });

  it("each pill's VALUE TEXT carries tbl-coord-pill-text", () => {
    const container = document.createElement("div");
    const svg = mountAndHoverStack(container);

    const pillTexts = svg.querySelectorAll<SVGTextElement>("g.tbl-coord text.tbl-coord-pill-text");
    expect(pillTexts.length).toBeGreaterThan(0); // one per hovered-category segment (Up + Down)
    for (const t of Array.from(pillTexts)) {
      expect(t.classList.contains("tbl-coord-axis-label-text")).toBe(false);
      expect(t.textContent).not.toBe("");
    }
  });

  it("the axis-label echo box carries tbl-coord-axis-label, not tbl-coord-pill, and is a DIFFERENT element from the pills", () => {
    const container = document.createElement("div");
    const svg = mountAndHoverStack(container);

    const axisLabels = svg.querySelectorAll<SVGRectElement>("g.tbl-coord rect.tbl-coord-axis-label");
    expect(axisLabels.length).toBe(1); // one echo box for the hovered category's x value
    const axisLabel = axisLabels[0]!;
    expect(axisLabel.classList.contains("tbl-coord-pill")).toBe(false);
    for (const [attr, val] of Object.entries(FROSTED_RECT_ATTRS)) {
      expect(axisLabel.getAttribute(attr)).toBe(val);
    }

    const pill = svg.querySelector<SVGRectElement>("g.tbl-coord rect.tbl-coord-pill")!;
    expect(pill).not.toBeNull();
    expect(axisLabel).not.toBe(pill);
  });

  it("the axis-label echo box's CATEGORY TEXT carries tbl-coord-axis-label-text", () => {
    const container = document.createElement("div");
    const svg = mountAndHoverStack(container);

    const axisLabelTexts = svg.querySelectorAll<SVGTextElement>("g.tbl-coord text.tbl-coord-axis-label-text");
    expect(axisLabelTexts.length).toBe(1); // one echo box for the hovered category's x value
    const t = axisLabelTexts[0]!;
    expect(t.classList.contains("tbl-coord-pill-text")).toBe(false);
    expect(t.textContent).not.toBe("");
  });

  it("no rule in CHART_CSS selects either rect by its rx attribute (the workaround this task removes)", () => {
    expect(CHART_CSS).not.toMatch(/\[\s*rx\s*=/);
  });
});

describe("tooltipContainer (issue #30)", () => {
  // The plain (non-categorical) crosshair path shows the floating tooltip unconditionally at
  // attach time — getSharedTooltip runs once per attach/redraw, independent of any hover — so
  // mounting alone is enough to observe where the card was parented.
  const LINE_SPEC: ChartSpec = {
    chartType: "line",
    title: "dom-contract line",
    xAxisType: "temporal",
    data: "inline",
  };
  const LINE_ROWS: TidyRow[] = [
    { time: "2020-01-01", series: "A", value: "1" },
    { time: "2020-02-01", series: "A", value: "2" },
    { time: "2020-03-01", series: "A", value: "3" },
  ];

  it("defaults to document.body when tooltipContainer is not passed", () => {
    const container = document.createElement("div");
    mountChart(container, { spec: LINE_SPEC, rows: LINE_ROWS });
    expect(document.body.querySelector(".tbl-tooltip")).not.toBeNull();
    expect(container.querySelector(".tbl-tooltip")).toBeNull();
  });

  it("parents the tooltip into the given element when tooltipContainer is passed", () => {
    const container = document.createElement("div");
    const custom = document.createElement("div");
    mountChart(container, { spec: LINE_SPEC, rows: LINE_ROWS, tooltipContainer: custom });
    expect(custom.querySelector(".tbl-tooltip")).not.toBeNull();
    expect(document.body.querySelector(".tbl-tooltip")).toBeNull();
  });

  it("two mounts with the SAME default (no tooltipContainer) still share ONE tooltip element in document.body", () => {
    const c1 = document.createElement("div");
    const c2 = document.createElement("div");
    mountChart(c1, { spec: LINE_SPEC, rows: LINE_ROWS });
    mountChart(c2, { spec: LINE_SPEC, rows: LINE_ROWS });
    expect(document.body.querySelectorAll(".tbl-tooltip").length).toBe(1);
  });

  it("two mounts with DIFFERENT tooltipContainer values get their OWN element, not one shared/fought-over node", () => {
    const c1 = document.createElement("div");
    const c2 = document.createElement("div");
    const wrapA = document.createElement("div");
    const wrapB = document.createElement("div");
    mountChart(c1, { spec: LINE_SPEC, rows: LINE_ROWS, tooltipContainer: wrapA });
    mountChart(c2, { spec: LINE_SPEC, rows: LINE_ROWS, tooltipContainer: wrapB });

    const tipA = wrapA.querySelector(".tbl-tooltip");
    const tipB = wrapB.querySelector(".tbl-tooltip");
    expect(tipA).not.toBeNull();
    expect(tipB).not.toBeNull();
    expect(tipA).not.toBe(tipB);
    expect(wrapA.querySelectorAll(".tbl-tooltip").length).toBe(1);
    expect(wrapB.querySelectorAll(".tbl-tooltip").length).toBe(1);
    // Neither leaked to document.body (the historical shared parent).
    expect(document.body.querySelector(".tbl-tooltip")).toBeNull();
  });
});

// Audit follow-through: the two rects the brief names are not the only unclassed elements in the
// coordinated-cursor chrome. These are the others found and classed (see task-8-report.md for the
// full audit, including what was left alone and why).
describe("other coordinated-cursor elements found in the audit (issue #30)", () => {
  it("the coordinated band-cursor's shaded region carries tbl-coord-region", () => {
    const container = document.createElement("div");
    const svg = mountAndHoverStack(container);
    expect(svg.querySelector("g.tbl-coord rect.tbl-coord-region")).not.toBeNull();
  });

  it("the coordinated line-cursor's guide and highlight ring carry tbl-coord-guide / tbl-coord-dot", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg") as SVGSVGElement;
    svg.setAttribute("width", "600");
    svg.setAttribute("height", "400");
    // A real Plot-rendered SVG carries a working `.scale()`; this synthetic one needs it stubbed
    // so the coordinated dot (gated on a resolved y-scale) renders too, not just the guide.
    (svg as unknown as { scale: (axis: string) => { domain: number[]; range: number[] } | undefined }).scale =
      (axis) => (axis === "y" ? { domain: [0, 10], range: [370, 18] } : undefined);
    document.body.appendChild(svg);

    const drive = attachSecondaryLineCursor(svg, {
      rows: [
        { time: "2020-01-01", series: "A", value: 3 },
        { time: "2021-01-01", series: "A", value: 5 },
      ],
      xField: "time",
      yField: "value",
      seriesField: "series",
      xParse: (v) => +new Date(String(v)),
      colors: new Map([["A", "#f00"]]),
    });
    drive(+new Date("2021-01-01"));

    const coord = svg.querySelector("g.tbl-coord")!;
    expect(coord.querySelector("line.tbl-coord-guide")).not.toBeNull();
    expect(coord.querySelector("circle.tbl-coord-dot")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Documented DOM contract for host tools (1.22, F8). The classes below are the ones State of
// Tariffs, the AI Labor Market Tracker and BLSMM style or query inside a mounted chart or table
// (found by grepping their JS/CSS). CONFIG-SPEC `#### Classes` lists them with the chart types that
// carry each; every sentence there is one of these assertions.
// ---------------------------------------------------------------------------------------------
import { mountTable } from "../src/table/mount";
import type { TableSpec } from "../src/spec/table-types";
import { mountHover, hoverPlotAt, cardShown } from "./helpers/hover-harness";
import { LINE_SPEC, LINE_ROWS, TABLE_SPEC, TABLE_ROWS, PANE_SPEC, PANE_ROWS } from "./helpers/card-chrome-fixtures";

function host(): HTMLElement {
  const c = document.createElement("div");
  document.body.appendChild(c);
  return c;
}
function mountLine(extra: Partial<Parameters<typeof mountChart>[1]> = {}, spec: Partial<ChartSpec> = {}): HTMLElement {
  const c = host();
  mountChart(c, { spec: { ...LINE_SPEC, ...spec } as ChartSpec, rows: LINE_ROWS, width: 700, height: 400, ...extra });
  return c;
}
/** An element of kind `tag` (lower-case) carrying `cls`, under `root`. */
function el(root: ParentNode, tag: string, cls: string): Element | null {
  return root.querySelector(`${tag}.${cls}`);
}

const CAT_ROWS: TidyRow[] = [
  { time: "A", series: "S1", value: "3" }, { time: "B", series: "S1", value: "5" },
  { time: "A", series: "S2", value: "4" }, { time: "B", series: "S2", value: "2" },
];
const BAR_SPEC = { chartType: "bar", title: "T", xAxisType: "categorical", data: "inline" } as ChartSpec;

describe("DOM contract: card chrome", () => {
  it("figure-card is the card root div; figure-title is an h3, figure-subtitle a p, figure-logo a div", () => {
    const c = mountLine();
    const card = el(c, "div", "figure-card")!;
    expect(card).not.toBeNull();
    expect(el(card, "h3", "figure-title")!.textContent).toBe("Test Chart Title");
    expect(el(card, "p", "figure-subtitle")!.textContent).toBe("Percent");
    expect(el(card, "div", "figure-logo")!.querySelector("svg")).not.toBeNull();
  });
  it("figure-titlebar is a div holding the title and the logo", () => {
    const c = mountLine();
    const bar = el(c, "div", "figure-titlebar")!;
    expect(bar.querySelector("h3.figure-title")).not.toBeNull();
    expect(bar.querySelector("div.figure-logo")).not.toBeNull();
  });
  it("figure-meta (div) holds figure-meta-text (div), figure-note (p), figure-source (p) with figure-source-prefix (span), and figure-downloads (div) with figure-download-btn buttons", () => {
    const c = mountLine();
    const meta = el(c, "div", "figure-meta")!;
    const text = el(meta, "div", "figure-meta-text")!;
    expect(el(text, "p", "figure-note")!.textContent).toBe("Test note.");
    const src = el(text, "p", "figure-source")!;
    expect(el(src, "span", "figure-source-prefix")!.textContent).toBe("Source: ");
    const dl = el(meta, "div", "figure-downloads")!;
    expect(dl.querySelectorAll("button.figure-download-btn").length).toBe(2);
  });
  it("a table card carries the same figure-card, figure-title, figure-subtitle, figure-logo, figure-meta, figure-note, figure-source, figure-downloads and figure-download-btn", () => {
    const c = host();
    mountTable(c, { spec: TABLE_SPEC, rows: TABLE_ROWS, width: 700 } as never);
    expect(el(c, "div", "figure-card")).not.toBeNull();
    expect(el(c, "h3", "figure-title")).not.toBeNull();
    expect(el(c, "p", "figure-subtitle")).not.toBeNull();
    expect(el(c, "div", "figure-logo")).not.toBeNull();
    expect(el(c, "div", "figure-meta")).not.toBeNull();
    expect(el(c, "p", "figure-note")).not.toBeNull();
    expect(el(c, "p", "figure-source")).not.toBeNull();
    expect(el(c, "div", "figure-downloads")!.querySelector("button.figure-download-btn")).not.toBeNull();
  });
  it("MountOptions.screenChrome removes figure-logo, figure-note, figure-source and figure-downloads, leaving title and subtitle", () => {
    const c = mountLine({ screenChrome: { logo: false, note: false, source: false, downloads: false } });
    for (const k of ["figure-logo", "figure-note", "figure-source", "figure-downloads", "figure-download-btn"]) {
      expect(c.querySelector(`.${k}`), k).toBeNull();
    }
    expect(el(c, "h3", "figure-title")).not.toBeNull();
    expect(el(c, "p", "figure-subtitle")).not.toBeNull();
  });
  it("a chart spec's chrome.logo: false removes figure-logo", () => {
    expect(el(mountLine({}, { chrome: { logo: false } }), "div", "figure-logo")).toBeNull();
  });
  it("on a chart, screenChrome data and image both false remove figure-downloads", () => {
    const c = mountLine({ screenChrome: { data: false, image: false } });
    expect(c.querySelector(".figure-downloads")).toBeNull();
    expect(c.querySelector(".figure-download-btn")).toBeNull();
  });
});

describe("DOM contract: figure-canvas, figure-canvas-scroll, figure-legend-slot, figure-x-axis-title, figure-y-axis-title", () => {
  it("a standalone chart: div.figure-legend-slot, div.figure-canvas-scroll holding div.figure-canvas holding the svg, and the axis titles as divs", () => {
    const c = mountLine({}, { x_axis_title: "X title", y_axis_title: "Y title" });
    expect(el(c, "div", "figure-legend-slot")).not.toBeNull();
    const scroll = el(c, "div", "figure-canvas-scroll")!;
    expect(el(scroll, "div", "figure-canvas")!.querySelector("svg")).not.toBeNull();
    expect(el(c, "div", "figure-y-axis-title")!.textContent).toBe("Y title");
    expect(el(c, "div", "figure-x-axis-title")!.textContent).toBe("X title");
  });
  it("a table: div.figure-canvas-scroll holds the table", () => {
    const c = host();
    mountTable(c, { spec: TABLE_SPEC, rows: TABLE_ROWS, width: 700 } as never);
    expect(el(c, "div", "figure-canvas-scroll")!.querySelector("table.tbl-table")).not.toBeNull();
  });
});

describe("DOM contract: svg.tblchart", () => {
  it("the plot svg of a line chart and of a bar chart carries tblchart", () => {
    expect(el(mountLine(), "svg", "tblchart")).not.toBeNull();
    const b = host();
    mountChart(b, { spec: BAR_SPEC, rows: CAT_ROWS, width: 600, height: 360 });
    expect(el(b, "svg", "tblchart")).not.toBeNull();
  });
});

describe("DOM contract: figure-y-axis-overlay and g.tbl-y-tick-label", () => {
  it("a standalone line chart draws y tick labels in g.tbl-y-tick-label and mirrors them in div.figure-y-axis-overlay", () => {
    const c = mountLine();
    expect(c.querySelector("svg g.tbl-y-tick-label text")).not.toBeNull();
    const ov = el(c, "div", "figure-y-axis-overlay")!;
    expect(ov.closest(".figure-canvas-scroll")).not.toBeNull();
    expect(ov.querySelectorAll("span").length).toBeGreaterThan(0);
  });
});

describe("DOM contract: figure-error", () => {
  it("a draw that throws leaves a div.figure-error holding the message as text", () => {
    const c = mountLine({ hooks: { afterRender: () => { throw new Error("boom"); } } });
    expect(el(c, "div", "figure-error")!.textContent).toBe("boom");
  });
});

describe("DOM contract: tbl-legend, tbl-legend-item, tbl-legend-swatch, tbl-legend-reset, tbl-dimmed", () => {
  it("a multi-series chart legend is a div.tbl-legend of button.tbl-legend-item, each with span.tbl-legend-swatch", () => {
    const c = mountLine();
    const legend = el(c, "div", "tbl-legend")!;
    const items = legend.querySelectorAll("button.tbl-legend-item");
    expect(items.length).toBe(2);
    expect(items[0]!.querySelector("span.tbl-legend-swatch")).not.toBeNull();
  });
  it("a right legend also carries tbl-legend--vertical", () => {
    const c = mountLine({}, { legendPosition: "right" });
    expect(el(c, "div", "tbl-legend--vertical")).not.toBeNull();
  });
  it("pinning a legend item adds tbl-dimmed to the other series marks and shows button.tbl-legend-reset", () => {
    const c = mountLine();
    const items = c.querySelectorAll<HTMLElement>("button.tbl-legend-item");
    expect(c.querySelector("svg .tbl-dimmed")).toBeNull();
    expect(el(c, "button", "tbl-legend-reset")!.hasAttribute("hidden")).toBe(true);
    items[0]!.click();
    const dimmed = c.querySelectorAll("svg [data-series].tbl-dimmed");
    expect(dimmed.length).toBeGreaterThan(0);
    for (const d of Array.from(dimmed)) expect(d.getAttribute("data-series")).toBe("B");
    expect(el(c, "button", "tbl-legend-reset")!.hasAttribute("hidden")).toBe(false);
  });
});

describe("DOM contract: tbl-tooltip, tbl-tooltip-head, tbl-tooltip-row, tbl-tooltip-swatch, tbl-tooltip-label, tbl-tooltip-value", () => {
  it("a shown tooltip is a div.tbl-tooltip child of document.body, with a head div and rows of swatch, label and value", () => {
    const m = mountHover(LINE_SPEC, LINE_ROWS, false, { noHooks: true });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(cardShown()).toBe(true);
    const tip = document.body.querySelector<HTMLElement>("div.tbl-tooltip")!;
    expect(tip.parentElement).toBe(document.body);
    expect(tip.querySelector("div.tbl-tooltip-head")).not.toBeNull();
    const row = tip.querySelector("div.tbl-tooltip-row")!;
    expect(row.querySelector(".tbl-tooltip-swatch")).not.toBeNull();
    expect(row.querySelector(".tbl-tooltip-label")).not.toBeNull();
    expect(row.querySelector(".tbl-tooltip-value")).not.toBeNull();
  });
});

describe("DOM contract: tbl-crosshair and tbl-crosshair-hit", () => {
  it("a temporal line chart draws line.tbl-crosshair and a rect.tbl-crosshair-hit", () => {
    const svg = mountLine().querySelector("svg.tblchart")!;
    expect(el(svg, "line", "tbl-crosshair")).not.toBeNull();
    expect(el(svg, "rect", "tbl-crosshair-hit")).not.toBeNull();
  });
});

describe("DOM contract: tbl-catline-guide", () => {
  it("a categorical-x line chart draws line.tbl-catline-guide with its rect.tbl-catline-hit", () => {
    const c = host();
    mountChart(c, { spec: { chartType: "line", title: "T", xAxisType: "categorical", data: "inline" } as ChartSpec, rows: CAT_ROWS, width: 600, height: 360 });
    const svg = c.querySelector("svg.tblchart")!;
    expect(el(svg, "line", "tbl-catline-guide")).not.toBeNull();
    expect(el(svg, "rect", "tbl-catline-hit")).not.toBeNull();
  });
});

describe("DOM contract: inline-select*", () => {
  it("a {token} title becomes button.inline-select (label span, caret span) in .inline-select-wrap, with ul.inline-select-popover of li options", () => {
    const c = host();
    mountChart(c, {
      spec: {
        chartType: "line", title: "By {dim}", xAxisType: "temporal", data: "inline",
        title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }], default: "a" } },
      } as ChartSpec,
      rows: LINE_ROWS, width: 700, height: 400,
    });
    const title = el(c, "h3", "figure-title")!;
    const wrap = title.querySelector(".inline-select-wrap")!;
    expect(wrap).not.toBeNull();
    const btn = wrap.querySelector("button.inline-select")!;
    expect(btn.querySelector(".inline-select-label")!.textContent).toBe("Alpha");
    expect(btn.querySelector(".inline-select-caret")).not.toBeNull();
    const lis = wrap.querySelectorAll("ul.inline-select-popover li");
    expect(lis.length).toBe(2);
    expect(lis[0]!.classList.contains("is-active")).toBe(true);
  });
});

describe("DOM contract: combo*", () => {
  const COMBO_SPEC = {
    chartType: "line", title: "By {basis}", xAxisType: "temporal", data: "inline",
    controls: [
      { kind: "menu", id: "basis", label: "Basis", placement: "title", options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] },
      { kind: "menu", id: "m", label: "Measure", options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] },
      { kind: "range", id: "years", label: "Years" },
    ],
  } as unknown as ChartSpec;
  /** The combobox parts under `wrap`, as the contract names them. */
  function parts(wrap: Element) {
    expect(wrap.tagName).toBe("SPAN");
    expect(wrap.classList.contains("combo") && wrap.classList.contains("inline-select-wrap")).toBe(true);
    const box = wrap.querySelector(":scope > span.combo-box.inline-select")!;
    expect(box).not.toBeNull();
    const input = box.querySelector("input.combo-input")!;
    expect(input.getAttribute("role")).toBe("combobox");
    expect(box.querySelector("button.combo-toggle")).not.toBeNull();
    const list = wrap.querySelector(":scope > ul.combo-list.inline-select-popover")!;
    expect(list.getAttribute("role")).toBe("listbox");
    const lis = [...list.querySelectorAll("li")];
    expect(lis.every((li) => li.getAttribute("role") === "option")).toBe(true);
    // No title-selector parts.
    expect(wrap.querySelector(".inline-select-label, .inline-select-caret")).toBeNull();
    return { input: input as HTMLInputElement, lis };
  }
  it("a menu placed in the title is span.combo.inline-select-wrap[data-control] > span.combo-box > input.combo-input[role=combobox] + button.combo-toggle, then ul.combo-list[role=listbox]", () => {
    const c = host();
    mountChart(c, { spec: COMBO_SPEC, rows: LINE_ROWS, width: 700, height: 400 });
    const title = el(c, "h3", "figure-title")!;
    const wrap = title.querySelector(".combo")!;
    expect((wrap as HTMLElement).dataset.control).toBe("basis");
    const { input, lis } = parts(wrap);
    expect(input.value).toBe("Alpha");
    expect(lis.map((li) => li.classList.contains("is-active"))).toEqual([true, false]);
  });
  it("a row menu and each end of a range carry the same parts, in figure-controls", () => {
    const c = host();
    mountChart(c, { spec: COMBO_SPEC, rows: LINE_ROWS, width: 700, height: 400 });
    const row = el(c, "div", "figure-controls")!;
    const wraps = [...row.querySelectorAll(".combo")];
    expect(wraps).toHaveLength(3);
    for (const w of wraps) parts(w);
  });
});

describe("DOM contract: annotation toggles", () => {
  it("figure-controls holds div.tbl-toggles of button.tbl-toggle[role=switch][aria-checked], each with span.tbl-toggle-swatch and span.tbl-toggle-label", () => {
    const c = mountLine({}, {
      annotations: { bands: [{ start: "2020-03-01", end: "2020-06-01", label: "Downturn", toggle: "rec" }] },
      annotation_toggles: [{ id: "rec", label: "Recessions", default: false }],
    });
    const row = el(c, "div", "figure-controls")!;
    const wrap = el(row, "div", "tbl-toggles")!;
    const btn = el(wrap, "button", "tbl-toggle")!;
    expect(btn.getAttribute("role")).toBe("switch");
    expect(btn.getAttribute("aria-checked")).toBe("false");
    expect(el(btn, "span", "tbl-toggle-swatch")).not.toBeNull();
    expect(el(btn, "span", "tbl-toggle-label")!.textContent).toBe("Recessions");
    (btn as HTMLButtonElement).click();
    expect(btn.getAttribute("aria-checked")).toBe("true");
  });
  it("a chart without annotation_toggles has none of them", () => {
    const c = mountLine();
    for (const k of ["figure-controls", "tbl-toggles", "tbl-toggle", "tbl-toggle-swatch", "tbl-toggle-label"]) {
      expect(c.querySelector(`.${k}`), k).toBeNull();
    }
  });
});

describe("DOM contract: table classes", () => {
  const SPEC = {
    ...TABLE_SPEC,
    sticky: { firstColumn: true },
    header_max_lines: 2,
    emphasis_rows: ["Revenue"],
    stub_header: "Line",
    header: ["group", "metric"],
  } as TableSpec;
  const ROWS = TABLE_ROWS.map((r) => ({ ...r, group: "Year" }));
  function table(): HTMLElement {
    const c = host();
    mountTable(c, { spec: SPEC, rows: ROWS, width: 700 } as never);
    return c;
  }
  it("tbl-table is the table; tbl-table--sticky-first sits on it when sticky.firstColumn is set, and only then", () => {
    const t = table().querySelector("table.tbl-table--sticky-first")!;
    expect(t).not.toBeNull();
    expect(t.classList.contains("tbl-table")).toBe(true);
    const plain = host();
    mountTable(plain, { spec: TABLE_SPEC, rows: TABLE_ROWS, width: 700 } as never);
    expect(plain.querySelector("table.tbl-table")).not.toBeNull();
    expect(plain.querySelector(".tbl-table--sticky-first")).toBeNull();
  });
  it("th.tbl-table-stub-header is the corner cell; th.tbl-table-stub is each row label", () => {
    const c = table();
    expect(el(c, "th", "tbl-table-stub-header")).not.toBeNull();
    expect(el(c, "th", "tbl-table-stub")!.textContent).toContain("Revenue");
  });
  it("a multi-column banner is th.is-spanner holding .tbl-table-spanner; leaf headers hold .tbl-table-header-clamp when header_max_lines is set", () => {
    const c = table();
    expect(el(c, "th", "is-spanner")!.querySelector(".tbl-table-spanner")).not.toBeNull();
    expect(c.querySelector(".tbl-table-header-clamp")).not.toBeNull();
  });
  it("emphasis_rows put is-emphasis on the stub th and on that row td cells", () => {
    const c = table();
    const th = Array.from(c.querySelectorAll("th.tbl-table-stub")).find((t) => t.textContent!.includes("Revenue"))!;
    expect(th.classList.contains("is-emphasis")).toBe(true);
    expect(el(c, "td", "is-emphasis")).not.toBeNull();
  });
  it("a paned table carries the same classes in each pane", () => {
    const c = host();
    mountTable(c, { spec: PANE_SPEC, rows: PANE_ROWS, width: 700 } as never);
    const tables = Array.from(c.querySelectorAll("table.tbl-table"));
    expect(tables.length).toBeGreaterThan(1);
    for (const tb of tables) expect(tb.querySelector("th.tbl-table-stub")).not.toBeNull();
  });

  // A row tree (stub_depth): Total a top-level parent, Business a nested parent, Sole a leaf
  // styled bold-italic by row_styles (Business italic), Income a top-level heading, Wages a leaf under it.
  const TREE_SPEC = {
    ...TABLE_SPEC, stub_depth: "depth", stub_role: "role", row_styles: { Sole: "bold-italic", Business: "italic" },
  } as TableSpec;
  const TREE_ROWS = ([
    ["Total", "0", "", "10"], ["Business", "1", "", "4"], ["Sole", "2", "", "4"],
    ["Income", "0", "heading", ""], ["Wages", "1", "", "6"],
  ] as const).map(([row, depth, role, value]) => ({ row, depth, role, metric: "2024", value }) as unknown as TidyRow);
  function tree(): Map<string, HTMLTableRowElement> {
    const c = host();
    mountTable(c, { spec: TREE_SPEC, rows: TREE_ROWS, width: 700 } as never);
    return new Map(Array.from(c.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row]"), (tr) => [tr.getAttribute("data-row")!, tr]));
  }
  it("stub_depth puts tbl-tree-top-parent on a depth-0 parent's tr and tbl-tree-parent on a nested parent's", () => {
    const trs = tree();
    expect(trs.get("Total")!.classList.contains("tbl-tree-top-parent")).toBe(true);
    expect(trs.get("Business")!.classList.contains("tbl-tree-parent")).toBe(true);
    expect(trs.get("Business")!.classList.contains("tbl-tree-top-parent")).toBe(false);
    expect(trs.get("Sole")!.className).toBe("");
  });
  it("stub_role heading puts tbl-tree-heading on the tr, beside its parent class", () => {
    const trs = tree();
    expect(Array.from(trs.get("Income")!.classList)).toEqual(["tbl-tree-top-parent", "tbl-tree-heading"]);
    expect(trs.get("Total")!.classList.contains("tbl-tree-heading")).toBe(false);
  });
  it("row_styles put is-style-bold and is-style-italic on the row-label th and every td of the row", () => {
    const sole = tree().get("Sole")!;
    for (const cell of [sole.querySelector("th.tbl-table-stub")!, ...Array.from(sole.querySelectorAll("td"))]) {
      expect(cell.classList.contains("is-style-bold")).toBe(true);
      expect(cell.classList.contains("is-style-italic")).toBe(true);
    }
    const business = tree().get("Business")!;
    expect(business.querySelector("th.tbl-table-stub")!.classList.contains("is-style-italic")).toBe(true);
    expect(business.querySelector("td")!.classList.contains("is-style-italic")).toBe(true);
    expect(business.querySelector(".is-style-bold")).toBeNull();
    expect(tree().get("Wages")!.querySelector(".is-style-bold, .is-style-italic")).toBeNull();
  });

  // Two panes: budget with a subtitle, dist without; one footnote list for the table.
  function panes(): HTMLElement {
    const c = host();
    const spec = {
      ...PANE_SPEC, pane_subtitles: { budget: "Billions of dollars" },
      footnotes: { a: "Budget note.", z: "Figure note." },
    } as TableSpec;
    mountTable(c, { spec, rows: PANE_ROWS, width: 700 } as never);
    return c;
  }
  it("pane_subtitles put div.tbl-table-pane-subtitle in that pane only", () => {
    const [budget, dist] = Array.from(panes().querySelectorAll(".tbl-pane"));
    expect(el(budget!, "div", "tbl-table-pane-subtitle")!.textContent).toBe("Billions of dollars");
    expect(el(dist!, "div", "tbl-table-pane-subtitle")).toBeNull();
  });
  it("a multi-pane table has one div.tbl-table-footnotes, after the last pane and in none", () => {
    const c = panes();
    const lists = Array.from(c.querySelectorAll(".tbl-table-footnotes"));
    expect(lists.length).toBe(1);
    expect(lists[0]!.closest(".tbl-pane")).toBeNull();
    expect(lists[0]!.textContent).toContain("Budget note.");
    expect(lists[0]!.textContent).toContain("Figure note.");
    expect(c.querySelector(".tbl-pane-footnotes")).toBeNull();
  });
  it("tbl-table-footnotes is a div with one div per note, carrying the id its markers link to", () => {
    const c = panes();
    for (const list of Array.from(c.querySelectorAll(".tbl-table-footnotes"))) {
      expect(list.tagName).toBe("DIV");
      for (const line of Array.from(list.children)) {
        expect(line.tagName).toBe("DIV");
        expect(line.id).toMatch(/-note-/);
      }
    }
  });
  it("tbl-pane-title is a div per titled pane, or with headingLevel the heading one level below the title", () => {
    const c = panes();
    expect(Array.from(c.querySelectorAll(".tbl-pane-title")).map((e) => e.tagName)).toEqual(["DIV", "DIV"]);
    const h = host();
    mountTable(h, { spec: PANE_SPEC, rows: PANE_ROWS, headingLevel: 2 });
    expect(el(h, "h2", "figure-title")).not.toBeNull();
    expect(Array.from(h.querySelectorAll(".tbl-pane-title")).map((e) => e.tagName)).toEqual(["H3", "H3"]);
  });
  it("tbl-visually-hidden is the caption first in each table", () => {
    const c = panes();
    for (const tb of Array.from(c.querySelectorAll("table.tbl-table"))) {
      expect(tb.firstElementChild!.tagName).toBe("CAPTION");
      expect(tb.firstElementChild!.className).toBe("tbl-visually-hidden");
    }
  });
});

describe("DOM contract: conditions on the documented classes", () => {
  const FOOTER_SPEC = {
    title: "Collapsible", data: "inline", stub: ["country", { label: "scenario" }], header: ["metric"],
    value: "value", collapsible: { control: "footer" },
  } as TableSpec;
  const FOOTER_ROWS: TidyRow[] = [
    { country: "China", scenario: "base", metric: "rate", value: "10" },
    { country: "Canada", scenario: "base", metric: "rate", value: "6" },
  ];
  it("a collapsible.control footer table keeps div.figure-downloads with a figure-download-btn Collapse-all under screenChrome downloads:false", () => {
    const c = host();
    mountTable(c, { spec: FOOTER_SPEC, rows: FOOTER_ROWS, width: 700, screenChrome: { downloads: false } } as never);
    const dl = el(c, "div", "figure-downloads")!;
    const btns = dl.querySelectorAll(".figure-download-btn");
    expect(btns.length).toBe(1);
    expect(btns[0]!.textContent!.toLowerCase()).not.toContain("data");
    expect(btns[0]!.textContent!.toLowerCase()).not.toContain("image");
  });
  it("figure-meta and figure-meta-text are absent when note, source and downloads are all hidden", () => {
    const c = mountLine({ screenChrome: { note: false, source: false, downloads: false } });
    expect(c.querySelector(".figure-meta")).toBeNull();
    expect(c.querySelector(".figure-meta-text")).toBeNull();
  });
  it("figure-subtitle is absent without a subtitle", () => {
    const c = mountLine({}, { subtitle: undefined });
    expect(c.querySelector(".figure-subtitle")).toBeNull();
    expect(c.querySelector("h3.figure-title")).not.toBeNull();
  });
  it("with legendPosition right, figure-legend-slot stays but is empty and the legend is in figure-legend-slot--right", () => {
    const c = mountLine({}, { legendPosition: "right" });
    const slot = el(c, "div", "figure-legend-slot")!;
    expect(slot.children.length).toBe(0);
    expect(slot.querySelector(".tbl-legend")).toBeNull();
    expect(el(c, "div", "figure-legend-slot--right")!.querySelector("div.tbl-legend")).not.toBeNull();
  });
  it("tbl-legend-swatch is absent from a row whose hooks.legendKey returns markup", () => {
    const c = mountLine({ hooks: { legendKey: () => "<b>K</b>" } });
    expect(c.querySelectorAll("button.tbl-legend-item").length).toBe(2);
    expect(c.querySelector(".tbl-legend-swatch")).toBeNull();
  });
  it("hooks.tooltip returning markup replaces the card: none of the tbl-tooltip-* parts remain", () => {
    const m = mountHover(LINE_SPEC, LINE_ROWS, false, { hooks: { tooltip: () => "<i>custom</i>" } });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(cardShown()).toBe(true);
    const tip = document.body.querySelector<HTMLElement>("div.tbl-tooltip")!;
    expect(tip.textContent).toBe("custom");
    for (const k of ["head", "row", "swatch", "label", "value"]) expect(tip.querySelector(`.tbl-tooltip-${k}`), k).toBeNull();
  });
  it("tbl-tooltip-label is absent for an unnamed single series", () => {
    const rows = LINE_ROWS.filter((r) => r.series === "A").map((r) => ({ ...r, series: "" }));
    const m = mountHover(LINE_SPEC, rows, false, { noHooks: true });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(cardShown()).toBe(true);
    const tip = document.body.querySelector<HTMLElement>("div.tbl-tooltip")!;
    expect(tip.querySelector(".tbl-tooltip-row .tbl-tooltip-value")).not.toBeNull();
    expect(tip.querySelector(".tbl-tooltip-label")).toBeNull();
  });
  it("spanner_rules false leaves a banner th without is-spanner and tbl-table-spanner", () => {
    const c = host();
    const spec = { ...TABLE_SPEC, header: ["group", "metric"], spanner_rules: false } as TableSpec;
    mountTable(c, { spec, rows: TABLE_ROWS.map((r) => ({ ...r, group: "Year" })), width: 700 } as never);
    expect(c.querySelector(".is-spanner")).toBeNull();
    expect(c.querySelector(".tbl-table-spanner")).toBeNull();
  });
  it("tbl-y-tick-label is one g wrapping every y tick label text", () => {
    const c = mountLine();
    expect(c.querySelectorAll("svg g.tbl-y-tick-label").length).toBe(1);
    expect(c.querySelectorAll("svg g.tbl-y-tick-label text").length).toBeGreaterThan(1);
  });
  it("a pinned legend item gets is-pinned; button.tbl-legend-reset holds span.tbl-legend-reset-icon", () => {
    const c = mountLine();
    const items = c.querySelectorAll<HTMLElement>("button.tbl-legend-item");
    expect(items[0]!.classList.contains("is-pinned")).toBe(false);
    items[0]!.click();
    expect(items[0]!.classList.contains("is-pinned")).toBe(true);
    expect(items[1]!.classList.contains("is-pinned")).toBe(false);
    expect(c.querySelector("button.tbl-legend-reset > span.tbl-legend-reset-icon")).not.toBeNull();
  });
});
