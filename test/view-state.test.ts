// @vitest-environment jsdom
//
// One view state for every control (src/spec/view-state.ts): the live mount holds it, redraws through
// applyViewState on every setState, and hands it to the PNG export, which applies it the same way.
// The control row (`figure-controls`) sits between the subtitle and the plot, on screen only.
//
// applyToggles is wrapped so a test can make it hide the bands of an unchecked group (the real one
// is an identity stub until the Toggles lane): that is what lets these tests fail if the state never
// reaches the live draw or the export. Unless `h.hide` is set it runs the real applyToggles.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import type { ControlRowCtx } from "../src/engine/live/control-row";
import type { ViewState } from "../src/spec/view-state";

const h = vi.hoisted(() => ({
  ctx: null as ControlRowCtx | null,
  hide: false,
  dropRent: false,
  lastExport: null as SVGSVGElement | null,
}));

vi.mock("../src/spec/annotation-toggles", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/spec/annotation-toggles")>();
  return {
    ...m,
    applyToggles: vi.fn((spec: ChartSpec, state: ViewState) =>
      h.hide && state.toggles?.rec === false
        ? { ...spec, annotations: { ...spec.annotations, bands: [] } }
        : m.applyToggles(spec, state)),
  };
});
// The same for applyControls, which can move rows: `h.dropRent` drops the "Rent" rows once a
// control `m` is set to "x".
vi.mock("../src/spec/controls", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/spec/controls")>();
  return {
    ...m,
    applyControls: vi.fn((spec: ChartSpec, rows: TidyRow[], state: ViewState) =>
      h.dropRent && state.controls?.m === "x"
        ? { spec, rows: rows.filter((r) => (r as unknown as { c: string }).c !== "Rent") }
        : m.applyControls(spec, rows, state)),
  };
});
vi.mock("../src/engine/live/toggles-ui", () => ({
  mountTogglesUi: vi.fn((_row: HTMLElement, ctx: ControlRowCtx) => { h.ctx = ctx; }),
}));
vi.mock("../src/embed/export-png", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/embed/export-png")>();
  return {
    ...m,
    // jsdom cannot rasterise: build the export SVG the real exportChartPng would, and keep it.
    exportChartPng: vi.fn(async (spec: ChartSpec, rows: TidyRow[], opts: Parameters<typeof m.buildExportSvg>[2]) => {
      h.lastExport = m.buildExportSvg(spec, rows, opts);
    }),
  };
});

import { applyViewState, defaultViewState } from "../src/spec/view-state";
import { applyToggles } from "../src/spec/annotation-toggles";
import { mountTogglesUi } from "../src/engine/live/toggles-ui";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { mountChart, type RenderCtx } from "../src/engine/render-live";
import { LINE_SPEC, LINE_ROWS } from "./helpers/card-chrome-fixtures";

const ROWS: TidyRow[] = LINE_ROWS;
const TOGGLED: ChartSpec = {
  ...LINE_SPEC,
  annotation_toggles: [{ id: "rec", label: "Recessions" }],
  annotations: { bands: [{ start: "2020-03-01", end: "2020-06-01", label: "Downturn", toggle: "rec" }] },
};
const PANES = {
  chartType: "bar", orientation: "horizontal", title: "Prices", subtitle: "Percent", xAxisType: "categorical",
  data: "d.csv", columns: { x: "c", facet: "p", value: "v" },
  annotation_toggles: [{ id: "rec", label: "Recessions" }],
} as unknown as ChartSpec;
const PANE_ROWS = [
  { c: "Food", p: "2024", v: "3" }, { c: "Rent", p: "2024", v: "5" },
  { c: "Food", p: "2025", v: "4" }, { c: "Rent", p: "2025", v: "2" },
] as unknown as TidyRow[];
const SM = {
  ...LINE_SPEC,
  columns: { facet: "series" },
  small_multiples: { columns: 2 },
  controls: [{ kind: "menu", id: "m", label: "Measure", options: [{ id: "a", label: "A" }] }],
} as unknown as ChartSpec;

function host(): HTMLElement {
  const c = document.createElement("div");
  document.body.appendChild(c);
  return c;
}
/** True when `a` comes before `b` in document order. */
function before(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}
const imageButton = (c: HTMLElement) =>
  c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!;

beforeEach(() => {
  document.body.innerHTML = "";
  h.ctx = null;
  h.hide = false;
  h.dropRent = false;
  h.lastExport = null;
  vi.mocked(applyToggles).mockClear();
  vi.mocked(mountTogglesUi).mockClear();
  vi.mocked(exportChartPng).mockClear();
});

describe("applyViewState", () => {
  it("applyViewState is identity for a spec with no controls or toggles", () => {
    const spec = { ...LINE_SPEC };
    const rows = ROWS.map((r) => ({ ...r }));
    const out = applyViewState(spec, rows, defaultViewState(spec));
    expect(out.spec).toEqual(LINE_SPEC);
    expect(out.rows).toEqual(ROWS);
  });
});

describe("control row", () => {
  it("no control row without controls or toggles", () => {
    const c = host();
    mountChart(c, { spec: LINE_SPEC, rows: ROWS, width: 700, height: 400 });
    expect(c.querySelector(".figure-controls")).toBeNull();
    expect(mountTogglesUi).not.toHaveBeenCalled();
  });

  it("a spec with annotation_toggles gets a control row between subtitle and plot", () => {
    const c = host();
    mountChart(c, { spec: TOGGLED, rows: ROWS, width: 700, height: 400 });
    const rows = c.querySelectorAll(".figure-controls");
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.tagName).toBe("DIV");
    expect(before(c.querySelector(".figure-subtitle")!, row)).toBe(true);
    expect(before(row, c.querySelector(".figure-legend-slot")!)).toBe(true);
    expect(before(row, c.querySelector(".figure-canvas-scroll svg")!)).toBe(true);
    // The row is handed to the toggles UI with the mount's state and the host's spec.
    expect(mountTogglesUi).toHaveBeenCalledTimes(1);
    expect(vi.mocked(mountTogglesUi).mock.calls[0]![0]).toBe(row);
    expect(h.ctx!.spec.annotation_toggles).toEqual(TOGGLED.annotation_toggles);
    expect(h.ctx!.state.toggles).toEqual({ rec: true });
    expect(h.ctx!.doc).toBe(document);
  });

  it("a small-multiples figure with controls, and horizontal panes with toggles, get the row too", () => {
    const sm = host();
    mountChart(sm, { spec: SM, rows: ROWS, width: 700, height: 400 });
    const smRow = sm.querySelector(".figure-controls")!;
    expect(smRow).not.toBeNull();
    expect(before(smRow, sm.querySelector(".figure-legend-slot")!)).toBe(true);
    expect(before(smRow, sm.querySelector(".figure-pane svg")!)).toBe(true);

    const hp = host();
    mountChart(hp, { spec: PANES, rows: PANE_ROWS, width: 900 });
    const hpRow = hp.querySelector(".figure-controls")!;
    expect(hpRow).not.toBeNull();
    expect(before(hp.querySelector(".figure-subtitle")!, hpRow)).toBe(true);
    expect(before(hpRow, hp.querySelector(".figure-pane svg, .figure-canvas svg")!)).toBe(true);
  });

  it("the export draws no control row", () => {
    const svg = buildExportSvg(TOGGLED, ROWS).outerHTML;
    expect(svg).not.toContain("figure-controls");
    expect(svg).not.toContain("Recessions");
  });
});

describe("one view state, live and export", () => {
  it("setState redraws through applyViewState and fires onRender with phase reselect", () => {
    h.hide = true;
    const phases: RenderCtx["phase"][] = [];
    const c = host();
    mountChart(c, { spec: TOGGLED, rows: ROWS, width: 700, height: 400, onRender: (r) => phases.push(r.phase) });
    expect(c.querySelector(".figure-canvas")!.innerHTML).toContain("Downturn");
    vi.mocked(applyToggles).mockClear();

    h.ctx!.setState({ toggles: { rec: false } });
    expect(h.ctx!.state.toggles).toEqual({ rec: false });
    expect(vi.mocked(applyToggles).mock.calls[0]![1]).toBe(h.ctx!.state);
    expect(c.querySelector(".figure-canvas")!.innerHTML).not.toContain("Downturn");
    expect(phases).toContain("reselect");

    // Checked again, the band is drawn again.
    h.ctx!.setState({ toggles: { rec: true } });
    expect(c.querySelector(".figure-canvas")!.innerHTML).toContain("Downturn");
  });

  it("a small-multiples figure redraws under the new state", () => {
    h.hide = true;
    const spec = {
      ...SM,
      annotation_toggles: TOGGLED.annotation_toggles,
      annotations: TOGGLED.annotations,
    } as ChartSpec;
    const phases: RenderCtx["phase"][] = [];
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400, onRender: (r) => phases.push(r.phase) });
    const grid = () => c.querySelector(".figure-grid")!.innerHTML;
    expect(grid()).toContain("Downturn");
    phases.length = 0;
    h.ctx!.setState({ toggles: { rec: false } });
    expect(grid()).not.toContain("Downturn");
    expect(phases.length).toBeGreaterThan(0);
    expect(new Set(phases)).toEqual(new Set(["reselect"]));
    expect(c.querySelectorAll(".figure-grid")).toHaveLength(1);
  });

  it("horizontal panes redraw under the new state, wide and narrow", () => {
    h.dropRent = true;
    const drawn = (c: HTMLElement) =>
      [...c.querySelectorAll(".figure-pane svg, .figure-canvas svg")].map((s) => s.textContent).join(" ");
    for (const [width, drawnAs] of [[900, ".figure-pane svg"], [200, ".figure-canvas svg"]] as const) {
      const c = host();
      mountChart(c, { spec: PANES, rows: PANE_ROWS, width });
      expect(c.querySelector(drawnAs)).not.toBeNull();
      expect(drawn(c)).toContain("Rent");
      h.ctx!.setState({ controls: { m: "x" } });
      expect(drawn(c)).not.toContain("Rent");
      expect(drawn(c)).toContain("Food");
      expect(c.querySelector(drawnAs)).not.toBeNull();
    }
  });

  it("export receives the live view state", async () => {
    h.hide = true;
    const c = host();
    mountChart(c, { spec: TOGGLED, rows: ROWS, width: 700, height: 400 });
    h.ctx!.setState({ toggles: { rec: false } });
    vi.mocked(applyToggles).mockClear();

    imageButton(c).click();
    await Promise.resolve();
    expect(exportChartPng).toHaveBeenCalledTimes(1);
    const [spec, rows, opts] = vi.mocked(exportChartPng).mock.calls[0]!;
    // The host's spec and rows, and the mount's one state.
    expect(spec).toBe(TOGGLED);
    expect(rows).toBe(ROWS);
    expect(opts!.view).toBe(h.ctx!.state);
    // buildExportSvg ran applyToggles with that state, and drew what the screen draws.
    expect(vi.mocked(applyToggles).mock.calls.at(-1)![1].toggles).toEqual({ rec: false });
    expect(h.lastExport!.outerHTML).not.toContain("Downturn");
    expect(buildExportSvg(TOGGLED, ROWS).outerHTML).toContain("Downturn");
  });

  it("a title-selector change writes into the view state's selections", () => {
    const spec = {
      ...TOGGLED,
      title: "By {dim}",
      title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] } },
    } as ChartSpec;
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400 });
    expect(h.ctx!.state.selections).toEqual({ dim: "a" });
    c.querySelector<HTMLButtonElement>(".inline-select")!.click();
    c.querySelectorAll<HTMLLIElement>(".inline-select-popover li")[1]!.click();
    expect(h.ctx!.state.selections).toEqual({ dim: "b" });
  });

  it("a title-selector redraw draws under the view state too", () => {
    h.hide = true;
    const spec = {
      ...TOGGLED,
      title: "By {dim}",
      title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] } },
    } as ChartSpec;
    const phases: RenderCtx["phase"][] = [];
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400, onRender: (r) => phases.push(r.phase) });
    h.ctx!.setState({ toggles: { rec: false } });
    phases.length = 0;
    c.querySelector<HTMLButtonElement>(".inline-select")!.click();
    c.querySelectorAll<HTMLLIElement>(".inline-select-popover li")[1]!.click();
    expect(phases).toEqual(["reselect"]);
    expect(c.querySelector(".figure-canvas")!.innerHTML).not.toContain("Downturn");
  });
});

describe("buildExportSvg selections and view", () => {
  const SEL = {
    ...LINE_SPEC,
    title: "By {dim}",
    title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] } },
  } as ChartSpec;

  it("selections passed to buildExportSvg still resolve title tokens", () => {
    expect(buildExportSvg(SEL, ROWS).outerHTML).toContain("By Alpha");
    expect(buildExportSvg(SEL, ROWS, { selections: { dim: "b" } }).outerHTML).toContain("By Beta");
    expect(buildExportSvg(SEL, ROWS, { view: { selections: { dim: "b" } } }).outerHTML).toContain("By Beta");
    // Both given: `selections` is merged over `view.selections`.
    expect(buildExportSvg(SEL, ROWS, { view: { selections: { dim: "a" } }, selections: { dim: "b" } }).outerHTML)
      .toContain("By Beta");
    // ...and the export is the same bytes whichever way they arrive.
    expect(buildExportSvg(SEL, ROWS, { view: { selections: { dim: "b" } } }).outerHTML)
      .toBe(buildExportSvg(SEL, ROWS, { selections: { dim: "b" } }).outerHTML);
  });

  it("buildExportSvg applies the view state", () => {
    h.hide = true;
    expect(buildExportSvg(TOGGLED, ROWS, { view: { toggles: { rec: false } } }).outerHTML).not.toContain("Downturn");
    expect(buildExportSvg(TOGGLED, ROWS, { view: { toggles: { rec: true } } }).outerHTML).toContain("Downturn");
  });
});
