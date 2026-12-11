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
  dropLast: false,
  patchText: false,
  fresh: false,
  tint: false,
  setOnMount: null as Partial<ViewState> | null,
  lastExport: null as SVGSVGElement | null,
}));

vi.mock("../src/spec/annotation-toggles", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/spec/annotation-toggles")>();
  return {
    ...m,
    applyToggles: vi.fn((spec: ChartSpec, state: ViewState) => {
      // `h.fresh`: a new object on every call, as a real apply function returns.
      if (h.fresh) return { ...spec };
      let s = spec;
      // `h.hide`: every band whose toggle group is unchecked is dropped.
      const bands = spec.annotations?.bands;
      if (h.hide && bands) {
        const kept = bands.filter((b) => !(b.toggle && state.toggles?.[b.toggle] === false));
        if (kept.length !== bands.length) s = { ...s, annotations: { ...s.annotations, bands: kept } };
      }
      // `h.patchText`: unchecking `rec` adds a note sentence.
      if (h.patchText && state.toggles?.rec === false) s = { ...s, note: `${s.note ?? ""} Bands hidden.`.trim() };
      return s === spec ? m.applyToggles(spec, state) : s;
    }),
  };
});
// The same for applyControls, which can move rows: `h.dropRent` drops the "Rent" rows once a
// control `m` is set to "x".
vi.mock("../src/spec/controls", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/spec/controls")>();
  return {
    ...m,
    applyControls: vi.fn((spec: ChartSpec, rows: TidyRow[], state: ViewState) => {
      // `h.patchText`: the title token `{m}` prints the pick ("all" by default), and pick "x" patches
      // the subtitle, as Task 7's applyControls will.
      // `h.tint`: pick "x" gives the series "Alpha" a colour, which tints the title selector's label.
      if (h.tint && state.controls?.m === "x") return { spec: { ...spec, series_colors: { Alpha: "blue" } }, rows };
      if (h.patchText) {
        const m = (state.controls?.m as string | undefined) ?? "all";
        return {
          spec: { ...spec, title: spec.title?.replace("{m}", m), ...(m === "x" ? { subtitle: "Percent of GDP" } : {}) },
          rows,
        };
      }
      if (h.dropLast && state.controls?.m === "x") return { spec, rows: rows.slice(0, -1) };
      return h.dropRent && state.controls?.m === "x"
        ? { spec, rows: rows.filter((r) => (r as unknown as { c: string }).c !== "Rent") }
        : m.applyControls(spec, rows, state);
    }),
  };
});
vi.mock("../src/engine/live/toggles-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/engine/live/toggles-ui")>()),
  mountTogglesUi: vi.fn((_row: HTMLElement, ctx: ControlRowCtx) => {
    h.ctx = ctx;
    // A widget that sets the state as it is drawn.
    if (h.setOnMount) ctx.setState(h.setOnMount);
  }),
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
import { applyControls } from "../src/spec/controls";
import { mountTogglesUi } from "../src/engine/live/toggles-ui";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { mountChart, type RenderCtx } from "../src/engine/render-live";
import { LINE_SPEC, LINE_ROWS } from "./helpers/card-chrome-fixtures";
import { rowsToCsv } from "../src/data/csv-browser";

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
  h.dropLast = false;
  h.patchText = false;
  h.fresh = false;
  h.tint = false;
  h.setOnMount = null;
  h.lastExport = null;
  vi.mocked(applyToggles).mockClear();
  vi.mocked(applyControls).mockClear();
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

describe("follow-up: the card's text, the Data button and area pins follow the view state", () => {
  /** An element's text, each title selector read as its active label (not its caret and options). */
  const text = (c: HTMLElement, cls: string): string | null => {
    const el = c.querySelector(`.${cls}`);
    if (!el) return null;
    const copy = el.cloneNode(true) as Element;
    copy.querySelectorAll(".inline-select-wrap").forEach((w) =>
      w.replaceWith(w.querySelector(".inline-select-label")!.textContent ?? ""));
    return copy.textContent;
  };
  const exportText = (spec: ChartSpec, state: ViewState): string => buildExportSvg(spec, ROWS, { view: state }).textContent ?? "";

  it("the live title, subtitle, note and source are those buildExportSvg prints for the same state", () => {
    h.patchText = true;
    const spec = {
      ...TOGGLED,
      title: "By {dim}, {m}",
      title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] } },
    } as ChartSpec;
    const phases: RenderCtx["phase"][] = [];
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400, onRender: (r) => phases.push(r.phase) });
    // At mount: the default state's title.
    expect(text(c, "figure-title")).toBe("By Alpha, all");
    expect(text(c, "figure-subtitle")).toBe("Percent");
    expect(text(c, "figure-note")).toBe("Test note.");

    h.ctx!.setState({ controls: { m: "x" }, toggles: { rec: false } });
    const state = h.ctx!.state;
    expect(text(c, "figure-title")).toBe("By Alpha, x");
    expect(text(c, "figure-subtitle")).toBe("Percent of GDP");
    expect(text(c, "figure-note")).toBe("Test note. Bands hidden.");
    expect(text(c, "figure-source")).toBe("Source: Test Source");
    const printed = exportText(spec, state);
    for (const cls of ["figure-subtitle", "figure-note"]) expect(printed).toContain(text(c, cls));
    expect(printed).toContain("By Alpha, x");
    expect(printed).toContain("Test Source");

    // One header and one footer, in their places: header first, footer after the plot.
    expect(c.querySelectorAll(".figure-header")).toHaveLength(1);
    expect(c.querySelectorAll(".figure-meta")).toHaveLength(1);
    const card = c.querySelector(".figure-card")!;
    expect(card.firstElementChild!.classList.contains("figure-header")).toBe(true);
    expect(card.lastElementChild!.classList.contains("figure-meta")).toBe(true);
    expect(before(c.querySelector(".figure-header")!, c.querySelector(".figure-controls")!)).toBe(true);
    // The download buttons moved into the rebuilt footer.
    expect(c.querySelectorAll(".figure-meta .figure-download-btn")).toHaveLength(2);

    // The rebuilt title's selector still drives the chart, and the title keeps the control's pick.
    phases.length = 0;
    c.querySelector<HTMLButtonElement>(".inline-select")!.click();
    c.querySelectorAll<HTMLLIElement>(".inline-select-popover li")[1]!.click();
    expect(h.ctx!.state.selections).toEqual({ dim: "b" });
    expect(text(c, "figure-title")).toBe("By Beta, x");
    expect(phases).toEqual(["reselect"]);
  });

  it("a footer the state adds goes after the plot; one it empties is removed", () => {
    h.patchText = true;
    const spec = { ...TOGGLED, note: undefined, source: undefined } as ChartSpec;
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400, screenChrome: { downloads: false } });
    expect(c.querySelector(".figure-meta")).toBeNull();
    h.ctx!.setState({ toggles: { rec: false } });
    expect(text(c, "figure-note")).toBe("Bands hidden.");
    const card = c.querySelector(".figure-card")!;
    expect(card.lastElementChild!.classList.contains("figure-meta")).toBe(true);
    expect(before(c.querySelector(".figure-canvas-scroll")!, c.querySelector(".figure-meta")!)).toBe(true);
    h.ctx!.setState({ toggles: { rec: true } });
    expect(c.querySelector(".figure-meta")).toBeNull();
  });

  /** Click Data and return the CSV it serves. */
  async function clickData(c: HTMLElement): Promise<string> {
    const blobs: Blob[] = [];
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = ((b: Blob) => { blobs.push(b); return "blob:x"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    try {
      c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    }
    expect(blobs).toHaveLength(1);
    return blobs[0]!.text();
  }

  it("the Data button serves the rows drawn under the state; downloadRows still wins", async () => {
    h.dropRent = true;
    const c = host();
    mountChart(c, { spec: PANES, rows: PANE_ROWS, width: 900 });
    expect(await clickData(c)).toBe(rowsToCsv(PANE_ROWS));
    h.ctx!.setState({ controls: { m: "x" } });
    const kept = PANE_ROWS.filter((r) => (r as unknown as { c: string }).c !== "Rent");
    expect(await clickData(c)).toBe(rowsToCsv(kept));

    const given = host();
    mountChart(given, { spec: PANES, rows: PANE_ROWS, width: 900, downloadRows: PANE_ROWS });
    h.ctx!.setState({ controls: { m: "x" } });
    expect(await clickData(given)).toBe(rowsToCsv(PANE_ROWS));
  });

  describe("area: a control change clears the pins and the restack order before its one draw", () => {
    const AREA = { ...LINE_SPEC, chartType: "area", annotation_toggles: TOGGLED.annotation_toggles } as ChartSpec;
    const legendItem = (c: HTMLElement, s: string): HTMLElement | undefined =>
      [...c.querySelectorAll<HTMLElement>(".tbl-legend-item")].find((b) => b.getAttribute("data-series") === s);
    const bottom = (c: HTMLElement): string | null | undefined =>
      c.querySelector('g[aria-label="area"] path[data-series]')?.getAttribute("data-series");

    for (const [name, moveRows] of [["rows move", true], ["rows stay", false]] as const) {
      it(name, () => {
        h.dropLast = moveRows;
        const seen: string[][] = [];
        const phases: RenderCtx["phase"][] = [];
        const c = host();
        mountChart(c, {
          spec: AREA, rows: ROWS, width: 700, height: 400,
          onLegendSelect: (s) => seen.push(s.active), onRender: (r) => phases.push(r.phase),
        });
        const first = bottom(c);
        legendItem(c, "B")!.click();
        expect(bottom(c)).toBe("B");
        expect(first).not.toBe("B");
        const before = seen.length;
        phases.length = 0;
        h.ctx!.setState({ controls: { m: "x" } });
        expect(legendItem(c, "B")!.getAttribute("aria-pressed")).toBe("false");
        expect(bottom(c)).toBe(first);
        expect(seen.slice(before)).toEqual([[]]);
        expect(phases).toEqual(["reselect"]);
      });
    }

    it("a line chart keeps its pin", () => {
      h.dropLast = true;
      const c = host();
      mountChart(c, { spec: TOGGLED, rows: ROWS, width: 700, height: 400 });
      legendItem(c, "B")!.click();
      h.ctx!.setState({ controls: { m: "x" } });
      expect(legendItem(c, "B")!.getAttribute("aria-pressed")).toBe("true");
    });
  });
});

describe("fix round 1", () => {
  const legendItem = (c: HTMLElement, s: string): HTMLElement | undefined =>
    [...c.querySelectorAll<HTMLElement>(".tbl-legend-item")].find((b) => b.getAttribute("data-series") === s);
  const bottom = (c: HTMLElement): string | null | undefined =>
    c.querySelector('g[aria-label="area"] path[data-series]')?.getAttribute("data-series");
  const canvas = (c: HTMLElement): string => c.querySelector(".figure-canvas")!.innerHTML;
  // Two toggle groups (rec off by default) and two menus.
  const TWO = {
    ...LINE_SPEC,
    annotation_toggles: [{ id: "rec", label: "Recessions", default: false }, { id: "law", label: "Changes in law" }],
    annotations: {
      bands: [
        { start: "2020-03-01", end: "2020-06-01", label: "Downturn", toggle: "rec" },
        { start: "2020-08-01", end: "2020-10-01", label: "Lawband", toggle: "law" },
      ],
    },
    controls: [
      { kind: "menu", id: "m", label: "M", default: "b", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
      { kind: "menu", id: "n", label: "N", options: [{ id: "p", label: "P" }, { id: "q", label: "Q" }] },
    ],
  } as unknown as ChartSpec;

  it("a new applied object on every call: a title-selector change keeps the body, the area pin and the stack order", () => {
    h.fresh = true;
    const spec = {
      ...LINE_SPEC,
      chartType: "area",
      title: "Rates, {u}",
      title_selectors: { u: { options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] } },
      annotation_toggles: TOGGLED.annotation_toggles,
    } as unknown as ChartSpec;
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400 });
    const scroll = c.querySelector(".figure-canvas-scroll");
    legendItem(c, "B")!.click();
    expect(bottom(c)).toBe("B");
    vi.mocked(applyToggles).mockClear();
    c.querySelector<HTMLButtonElement>(".inline-select")!.click();
    c.querySelectorAll<HTMLLIElement>(".inline-select-popover li")[1]!.click();
    expect(c.querySelector(".figure-canvas-scroll")).toBe(scroll);
    expect(legendItem(c, "B")!.getAttribute("aria-pressed")).toBe("true");
    expect(bottom(c)).toBe("B");
    expect(applyToggles).not.toHaveBeenCalled();
    // A change of the state itself still applies it again and builds a new body.
    h.ctx!.setState({ toggles: { rec: false } });
    expect(applyToggles).toHaveBeenCalled();
    expect(c.querySelector(".figure-canvas-scroll")).not.toBe(scroll);
  });

  it("buildExportSvg with no view draws the live card's default state; a partial view keeps the other defaults", () => {
    h.hide = true;
    const c = host();
    mountChart(c, { spec: TWO, rows: ROWS, width: 700, height: 400 });
    expect(canvas(c)).not.toContain("Downturn");
    expect(canvas(c)).toContain("Lawband");
    const out = (view?: ViewState): string => buildExportSvg(TWO, ROWS, view ? { view } : {}).outerHTML;
    expect(out()).not.toContain("Downturn");
    expect(out()).toContain("Lawband");
    expect(vi.mocked(applyControls).mock.calls.at(-1)![2].controls).toEqual({ m: "b", n: "p" });
    // Partial: `law` off, `rec` keeps its default (off); `n` picked, `m` keeps its default.
    const partial = out({ toggles: { law: false }, controls: { n: "q" } });
    expect(partial).not.toContain("Downturn");
    expect(partial).not.toContain("Lawband");
    expect(vi.mocked(applyControls).mock.calls.at(-1)![2].controls).toEqual({ m: "b", n: "q" });
    expect(vi.mocked(applyToggles).mock.calls.at(-1)![1].toggles).toEqual({ rec: false, law: false });
    expect(out({ toggles: { rec: true } })).toContain("Downturn");
  });

  it("setState merges controls and toggles id by id; seriesColors replaces the whole map", () => {
    const c = host();
    mountChart(c, { spec: TWO, rows: ROWS, width: 700, height: 400 });
    const ctx = h.ctx!;
    expect(ctx.state.toggles).toEqual({ rec: false, law: true });
    expect(ctx.state.controls).toEqual({ m: "b", n: "p" });
    ctx.setState({ toggles: { rec: true } });
    ctx.setState({ controls: { n: "q" } });
    expect(ctx.state.toggles).toEqual({ rec: true, law: true });
    expect(ctx.state.controls).toEqual({ m: "b", n: "q" });
    ctx.setState({ toggles: { law: false }, controls: { m: "a" } });
    expect(ctx.state.toggles).toEqual({ rec: true, law: false });
    expect(ctx.state.controls).toEqual({ m: "a", n: "q" });
    ctx.setState({ seriesColors: { A: "blue" } });
    ctx.setState({ seriesColors: { B: "red" } });
    expect(ctx.state.seriesColors).toEqual({ B: "red" });
  });

  it("a widget that sets the state while the row is drawn: the card first draws under it", () => {
    h.hide = true;
    h.patchText = true;
    h.setOnMount = { toggles: { rec: false } };
    const c = host();
    expect(() => mountChart(c, { spec: TOGGLED, rows: ROWS, width: 700, height: 400 })).not.toThrow();
    expect(h.ctx!.state.toggles).toEqual({ rec: false });
    expect(c.querySelector(".figure-note")!.textContent).toBe("Test note. Bands hidden.");
    expect(canvas(c)).not.toContain("Downturn");
    const card = c.querySelector(".figure-card")!;
    expect(card.lastElementChild!.classList.contains("figure-meta")).toBe(true);
    expect(c.querySelectorAll(".figure-meta")).toHaveLength(1);
    expect(buildExportSvg(TOGGLED, ROWS, { view: h.ctx!.state }).textContent).toContain("Test note. Bands hidden.");
  });

  it("a change of series_colors rebuilds the header, so the title selector's label takes the new tint", () => {
    h.tint = true;
    const spec = {
      ...TOGGLED,
      title: "By {dim}",
      title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] } },
    } as ChartSpec;
    const c = host();
    mountChart(c, { spec, rows: ROWS, width: 700, height: 400 });
    const label = (): HTMLElement => c.querySelector<HTMLElement>(".inline-select-label")!;
    expect(label().style.color).toBe("");
    h.ctx!.setState({ controls: { m: "x" } });
    expect(label().style.color).not.toBe("");
    expect(c.querySelectorAll(".figure-header")).toHaveLength(1);
  });
});
