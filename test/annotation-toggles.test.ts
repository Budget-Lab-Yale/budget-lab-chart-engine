// @vitest-environment jsdom
//
// `annotation_toggles`: switch groups that show or hide the bands, xAxis lines and point callouts
// whose `toggle` names them, and add a group's `note` sentence while it is checked. applyToggles
// (src/spec/annotation-toggles.ts) is the pure part, run by applyViewState for the live card and the
// PNG export alike; the chips are src/engine/live/toggles-ui.ts.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { applyToggles, validateAnnotationToggles } from "../src/spec/annotation-toggles";
import { defaultViewState } from "../src/spec/view-state";
import { validateSpec } from "../src/spec/validate";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart, type MountOptions } from "../src/engine/render-live";

// Data Book shaped: individual income tax receipts by year, two series.
const ROWS: TidyRow[] = ["2000", "2002", "2004", "2006", "2008", "2010", "2012"].flatMap((year, i) => [
  { year, series: "Receipts", value: String(1000 + 60 * i) },
  { year, series: "Refunds", value: String(200 + 15 * i) },
]) as unknown as TidyRow[];

const SPEC = {
  chartType: "line",
  title: "Individual income tax receipts",
  subtitle: "Billions of dollars",
  source: "IRS Data Book",
  note: "Fiscal years.",
  xAxisType: "numeric",
  data: "d.csv",
  columns: { x: "year", value: "value", series: "series" },
  annotations: {
    xAxis: [
      { x: "2001", label: "EGTRRA", toggle: "laws" },
      { x: "2003", label: "JGTRRA key", legend: true, toggle: "laws" },
      { x: "2010", label: "Census year" },
    ],
    bands: [
      { start: "2007", end: "2009", label: "Great Recession", legend: true, toggle: "rec" },
      { start: "2001", end: "2002", label: "Dot-com", toggle: "rec" },
    ],
    points: [{ x: "2006", y: 1180, label: "Peak refunds", toggle: "laws" }],
  },
  annotation_toggles: [
    { id: "laws", label: "Changes in law", note: "Lines mark changes in law." },
    { id: "rec", label: "Recessions", default: false, note: "Shading marks recessions." },
  ],
} as unknown as ChartSpec;

/** The same chart as written in the legacy axis-policy fields. */
const LEGACY = {
  ...SPEC,
  annotations: undefined,
  xAxisPolicy: {
    markers: [{ x: "2001", label: "EGTRRA", toggle: "laws" }, { x: "2010", label: "Census year" }],
    bands: [{ start: "2007", end: "2009", label: "Great Recession", toggle: "rec" }],
  },
} as unknown as ChartSpec;

const host = (): HTMLElement => {
  const c = document.createElement("div");
  document.body.appendChild(c);
  return c;
};
const mount = (spec: ChartSpec, extra: Partial<MountOptions> = {}): HTMLElement => {
  const c = host();
  mountChart(c, { spec, rows: ROWS, width: 800, height: 400, ...extra });
  return c;
};
const plot = (c: HTMLElement): string => c.querySelector(".figure-canvas svg")!.textContent ?? "";
const legend = (c: HTMLElement): string => c.querySelector(".figure-legend-slot")!.textContent ?? "";
const note = (c: HTMLElement): string => c.querySelector(".figure-note")?.textContent ?? "";
const boxes = (c: HTMLElement): HTMLButtonElement[] => [...c.querySelectorAll<HTMLButtonElement>(".tbl-toggle")];
const box = (c: HTMLElement, label: string): HTMLButtonElement => boxes(c).find((b) => b.textContent === label)!;
const keyed = (c: HTMLElement): string[] =>
  [...c.querySelectorAll(".figure-canvas svg [data-annotation]")].map((g) => g.getAttribute("data-annotation")!.replace("__annotation:", ""));

beforeEach(() => { document.body.innerHTML = ""; });

describe("applyToggles", () => {
  it("returns the spec itself when there are no toggles", () => {
    const plain = { ...SPEC, annotation_toggles: undefined } as ChartSpec;
    expect(applyToggles(plain, defaultViewState(plain))).toBe(plain);
    expect(applyToggles(plain, {})).toBe(plain);
  });

  it("returns the spec itself when every group is checked and none carries a note", () => {
    const quiet = { ...SPEC, annotation_toggles: [{ id: "laws", label: "L" }, { id: "rec", label: "R" }] } as ChartSpec;
    expect(applyToggles(quiet, defaultViewState(quiet))).toBe(quiet);
  });

  it("drops every band, xAxis line and point an unchecked group names, and keeps the rest", () => {
    const out = applyToggles(SPEC, { toggles: { laws: false, rec: false } });
    expect(out.annotations!.xAxis!.map((m) => m.label)).toEqual(["Census year"]);
    expect(out.annotations!.bands).toEqual([]);
    expect(out.annotations!.points).toEqual([]);
    // The host's spec is not touched.
    expect(SPEC.annotations!.xAxis).toHaveLength(3);
    expect(SPEC.annotations!.bands).toHaveLength(2);
  });

  it("a group missing from the state takes its default", () => {
    // rec defaults to false: its bands go; laws defaults to true: its line and point stay.
    const out = applyToggles(SPEC, { toggles: {} });
    expect(out.annotations!.bands).toEqual([]);
    expect(out.annotations!.xAxis).toHaveLength(3);
    expect(out.annotations!.points).toHaveLength(1);
    expect(applyToggles(SPEC, {}).annotations!.bands).toEqual([]);
  });

  it("appends each checked group's note as a sentence after the note, in group order", () => {
    expect(applyToggles(SPEC, { toggles: { laws: true, rec: true } }).note)
      .toBe("Fiscal years. Lines mark changes in law. Shading marks recessions.");
    expect(applyToggles(SPEC, { toggles: { laws: true, rec: false } }).note).toBe("Fiscal years. Lines mark changes in law.");
    expect(applyToggles(SPEC, { toggles: { laws: false, rec: false } }).note).toBe("Fiscal years.");
    // No note of its own: the sentence is the note.
    const bare = { ...SPEC, note: undefined } as ChartSpec;
    expect(applyToggles(bare, { toggles: { laws: true, rec: false } }).note).toBe("Lines mark changes in law.");
    expect(applyToggles(bare, { toggles: { laws: false, rec: false } }).note).toBeUndefined();
  });

  it("handles the legacy xAxisPolicy.markers and xAxisPolicy.bands", () => {
    const out = applyToggles(LEGACY, { toggles: { laws: false, rec: false } });
    expect(out.xAxisPolicy!.markers!.map((m) => m.label)).toEqual(["Census year"]);
    expect(out.xAxisPolicy!.bands).toEqual([]);
    const on = applyToggles(LEGACY, { toggles: { laws: true, rec: true } });
    expect(on.xAxisPolicy!.markers).toHaveLength(2);
    expect(on.xAxisPolicy!.bands).toHaveLength(1);
  });

  it("does not read the title-selector selections", () => {
    const state = { toggles: { laws: false } } as Record<string, unknown>;
    Object.defineProperty(state, "selections", { get: () => { throw new Error("read selections"); } });
    expect(() => applyToggles(SPEC, state)).not.toThrow();
  });
});

describe("validateAnnotationToggles", () => {
  const errs = (patch: Record<string, unknown>): string[] => validateAnnotationToggles({ ...SPEC, ...patch } as ChartSpec);

  it("passes a coherent spec, and one without toggles", () => {
    expect(errs({})).toEqual([]);
    expect(validateAnnotationToggles(LEGACY)).toEqual([]);
    expect(validateSpec(SPEC).errors).toEqual([]);
    const plain = { ...SPEC, annotation_toggles: undefined, annotations: { bands: [{ start: "2001", end: "2002" }] } };
    expect(validateAnnotationToggles(plain as ChartSpec)).toEqual([]);
  });

  it("rejects a duplicate group id", () => {
    const e = errs({ annotation_toggles: [...SPEC.annotation_toggles!, { id: "laws", label: "Again" }] });
    expect(e).toEqual(['annotation_toggles[2].id "laws" repeats annotation_toggles[0].id — each group needs its own id']);
  });

  it("rejects an annotation whose toggle names no group, in every location", () => {
    expect(errs({ annotations: { ...SPEC.annotations, points: [{ x: "2006", y: 1, label: "P", toggle: "lwas" }] } }))
      .toEqual(['annotations.points[0].toggle "lwas" names no annotation_toggles group (have: "laws", "rec")']);
    const legacy = { ...LEGACY, xAxisPolicy: { ...LEGACY.xAxisPolicy, bands: [...LEGACY.xAxisPolicy!.bands!, { start: "1", end: "2", toggle: "x" }] } };
    expect(validateAnnotationToggles(legacy as ChartSpec))
      .toEqual(['xAxisPolicy.bands[1].toggle "x" names no annotation_toggles group (have: "laws", "rec")']);
    // Without any groups at all.
    const none = { ...SPEC, annotation_toggles: undefined } as ChartSpec;
    expect(validateAnnotationToggles(none)[0]).toBe('annotations.xAxis[0].toggle "laws" names no annotation_toggles group — add one to annotation_toggles');
    expect(validateAnnotationToggles(none)).toHaveLength(5);
  });

  it("rejects a group no annotation names", () => {
    expect(errs({ annotation_toggles: [...SPEC.annotation_toggles!, { id: "wars", label: "Wars" }] }))
      .toEqual(['annotation_toggles[2] "wars" is named by no bands, xAxis or points entry — tag one with toggle: wars, or remove the group']);
  });

  it("rejects annotation_toggles on a chart with no annotations", () => {
    expect(errs({ annotations: undefined }))
      .toEqual(["annotation_toggles needs annotations to show or hide — this chart has no bands, xAxis or points entries"]);
    expect(errs({ annotations: { yAxis: [{ y: 1 }] } }))
      .toEqual(["annotation_toggles needs annotations to show or hide — this chart has no bands, xAxis or points entries"]);
    expect(errs({ annotations: undefined, annotation_toggles: [] }))
      .toEqual(["annotation_toggles needs annotations to show or hide — this chart has no bands, xAxis or points entries"]);
    expect(errs({ annotations: { bands: [{ start: "2001", end: "2002" }] }, annotation_toggles: [] })).toEqual([]);
  });

  it("a yAxis line takes no toggle (schema)", () => {
    const spec = { ...SPEC, annotations: { ...SPEC.annotations, yAxis: [{ y: 1000, toggle: "laws" }] } };
    expect(validateSpec(spec).errors.join("\n")).toMatch(/annotations\/yAxis\/0.*toggle/);
  });

  it("ignores xAxisPolicy entries an annotations list overrides (they are never drawn)", () => {
    const shadowed = { ...SPEC, xAxisPolicy: { bands: [{ start: "1", end: "2", toggle: "nope" }], markers: [{ x: "1", toggle: "nope" }] } };
    expect(validateAnnotationToggles(shadowed as ChartSpec)).toEqual([]);
    // A group named only by an overridden legacy entry names nothing drawn.
    const onlyShadowed = {
      ...SPEC,
      annotations: { xAxis: [{ x: "2001", label: "EGTRRA", toggle: "laws" }], bands: [] },
      xAxisPolicy: { bands: [{ start: "2007", end: "2009", toggle: "rec" }] },
    };
    expect(validateAnnotationToggles(onlyShadowed as ChartSpec))
      .toEqual(['annotation_toggles[1] "rec" is named by no bands, xAxis or points entry — tag one with toggle: rec, or remove the group']);
    // With no annotations list for it, the legacy list is the drawn one and is checked.
    const legacyOnly = { ...SPEC, annotations: { xAxis: SPEC.annotations!.xAxis }, xAxisPolicy: { bands: [{ start: "1", end: "2", toggle: "nope" }] } };
    expect(validateAnnotationToggles(legacyOnly as ChartSpec)).toEqual([
      'xAxisPolicy.bands[0].toggle "nope" names no annotation_toggles group (have: "laws", "rec")',
      'annotation_toggles[1] "rec" is named by no bands, xAxis or points entry — tag one with toggle: rec, or remove the group',
    ]);
  });

  it("reaches validateSpec", () => {
    expect(validateSpec({ ...SPEC, annotation_toggles: [{ id: "laws", label: "L" }] }).errors.join("\n"))
      .toMatch(/toggle "rec" names no annotation_toggles group/);
  });
});

describe("the live checkboxes", () => {
  it("one switch per group, in group order, with the group's label and its checked state", () => {
    const c = mount(SPEC);
    const row = c.querySelector(".figure-controls")!;
    const bs = boxes(c);
    expect(bs.map((b) => b.textContent)).toEqual(["Changes in law", "Recessions"]);
    expect(bs.every((b) => row.contains(b))).toBe(true);
    expect(bs.map((b) => b.getAttribute("role"))).toEqual(["switch", "switch"]);
    expect(bs.map((b) => b.tagName)).toEqual(["BUTTON", "BUTTON"]);
    expect(bs.map((b) => b.type)).toEqual(["button", "button"]);
    // default: false starts unchecked; an unset default starts checked.
    expect(bs.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false"]);
  });

  it("a default-false group starts unchecked: its bands are absent from the plot and the legend", () => {
    const c = mount(SPEC);
    expect(plot(c)).not.toContain("Dot-com");
    expect(legend(c)).not.toContain("Great Recession");
    expect(keyed(c)).not.toContain("Great Recession");
    expect(note(c)).toBe("Fiscal years. Lines mark changes in law.");
  });

  it("unchecking a group removes its band, xAxis line and point from the plot and the legend", () => {
    const c = mount(SPEC);
    box(c, "Recessions").click();
    expect(box(c, "Recessions").getAttribute("aria-checked")).toBe("true");
    expect(plot(c)).toContain("Dot-com");
    // On screen the chip stands for the group's legend rows (test/annotation-toggle-chips.test.ts).
    expect(legend(c)).not.toContain("Great Recession");
    expect(keyed(c)).toContain("Great Recession");
    expect(plot(c)).toContain("EGTRRA");
    expect(plot(c)).toContain("Peak refunds");
    expect(legend(c)).not.toContain("JGTRRA key");

    box(c, "Changes in law").click();
    expect(box(c, "Changes in law").getAttribute("aria-checked")).toBe("false");
    expect(plot(c)).not.toContain("EGTRRA");
    expect(plot(c)).not.toContain("Peak refunds");
    expect(legend(c)).not.toContain("JGTRRA key");
    expect(keyed(c)).not.toContain("JGTRRA key");
    // An untagged line stays; the other group's band stays.
    expect(plot(c)).toContain("Census year");
    expect(plot(c)).toContain("Dot-com");

    box(c, "Recessions").click();
    expect(plot(c)).not.toContain("Dot-com");
    expect(legend(c)).not.toContain("Great Recession");
  });

  it("a checked group's note sentence is in the live note and the export's note", () => {
    const c = mount(SPEC);
    box(c, "Recessions").click();
    expect(note(c)).toBe("Fiscal years. Lines mark changes in law. Shading marks recessions.");
    const svg = buildExportSvg(SPEC, ROWS, { view: { toggles: { rec: true } } });
    expect(svg.textContent).toContain("Shading marks recessions.");
    expect(svg.textContent).toContain("Lines mark changes in law.");
    box(c, "Changes in law").click();
    expect(note(c)).toBe("Fiscal years. Shading marks recessions.");
    const off = buildExportSvg(SPEC, ROWS, { view: { toggles: { laws: false } } });
    expect(off.textContent).not.toContain("Lines mark changes in law.");
  });

  it("the export draws what the checkboxes leave: no band after unchecking", () => {
    const on = buildExportSvg(SPEC, ROWS, { view: { toggles: { rec: true } } });
    expect(on.textContent).toContain("Dot-com");
    expect(on.textContent).toContain("Great Recession");
    const off = buildExportSvg(SPEC, ROWS, { view: { toggles: { rec: false, laws: false } } });
    expect(off.textContent).not.toContain("Dot-com");
    expect(off.textContent).not.toContain("Great Recession");
    expect(off.textContent).not.toContain("EGTRRA");
    expect(off.textContent).not.toContain("Peak refunds");
    // The checkboxes themselves are screen only.
    expect(on.textContent).not.toContain("Changes in law");
    expect(on.textContent).not.toContain("Recessions");
    // No view: the defaults, as the card first draws (rec unchecked).
    expect(buildExportSvg(SPEC, ROWS).textContent).not.toContain("Dot-com");
    expect(buildExportSvg(SPEC, ROWS).textContent).toContain("EGTRRA");
  });

  it("the legacy axis-policy fields toggle live too", () => {
    const c = mount(LEGACY);
    expect(plot(c)).toContain("EGTRRA");
    box(c, "Changes in law").click();
    expect(plot(c)).not.toContain("EGTRRA");
    expect(plot(c)).toContain("Census year");
    // The legacy xAxisPolicy.bands entry: rec starts unchecked, so the band is absent until checked.
    expect(plot(c)).not.toContain("Great Recession");
    box(c, "Recessions").click();
    expect(plot(c)).toContain("Great Recession");
    expect(buildExportSvg(LEGACY, ROWS, { view: { toggles: { rec: true } } }).textContent).toContain("Great Recession");
    box(c, "Recessions").click();
    expect(plot(c)).not.toContain("Great Recession");
    expect(buildExportSvg(LEGACY, ROWS, { view: { toggles: { rec: false } } }).textContent).not.toContain("Great Recession");
  });

  it("after teardown a click changes nothing", () => {
    const c = host();
    const teardown = mountChart(c, { spec: SPEC, rows: ROWS, width: 800, height: 400 });
    teardown();
    box(c, "Changes in law").click();
    expect(box(c, "Changes in law").getAttribute("aria-checked")).toBe("true");
    expect(plot(c)).toContain("EGTRRA");
  });

  it("a checkbox change reports onRender with phase reselect", () => {
    const phases: string[] = [];
    const c = mount(SPEC, { onRender: (r) => phases.push(r.phase) });
    phases.length = 0;
    box(c, "Recessions").click();
    expect(phases).toEqual(["reselect"]);
  });
});

describe("toggling survives a redraw", () => {
  class FakeResizeObserver {
    static instances: FakeResizeObserver[] = [];
    cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
      FakeResizeObserver.instances.push(this);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  afterEach(() => {
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    FakeResizeObserver.instances = [];
  });

  it("a resize keeps the unchecked group hidden and its checkbox unchecked", async () => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    const phases: string[] = [];
    const c = mount(SPEC, { onRender: (r) => phases.push(r.phase) });
    box(c, "Changes in law").click();
    expect(plot(c)).not.toContain("EGTRRA");
    const card = c.querySelector<HTMLElement>(".figure-card")!;
    Object.defineProperty(card, "clientWidth", { value: 520, configurable: true });
    for (const inst of FakeResizeObserver.instances) inst.cb([], inst as unknown as ResizeObserver);
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    expect(phases).toContain("resize");
    expect(c.querySelector(".figure-canvas svg")!.getAttribute("width")).toBe("520");
    expect(plot(c)).not.toContain("EGTRRA");
    expect(plot(c)).toContain("Census year");
    expect(box(c, "Changes in law").getAttribute("aria-checked")).toBe("false");
  });

  it("a title-selector change keeps the unchecked group hidden and its checkbox unchecked", () => {
    const spec = {
      ...SPEC,
      title: "Individual income tax {measure}",
      title_selectors: {
        measure: { column: "series", options: [{ id: "Receipts", label: "receipts" }, { id: "Refunds", label: "refunds" }] },
      },
    } as unknown as ChartSpec;
    const c = mount(spec);
    box(c, "Changes in law").click();
    box(c, "Recessions").click();
    expect(plot(c)).not.toContain("EGTRRA");
    expect(plot(c)).toContain("Dot-com");
    c.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    c.querySelector<HTMLLIElement>('li[data-id="Refunds"]')!.click();
    expect(c.querySelector(".figure-title")!.textContent).toContain("refunds");
    expect(plot(c)).not.toContain("EGTRRA");
    expect(plot(c)).not.toContain("Peak refunds");
    expect(plot(c)).toContain("Dot-com");
    expect(box(c, "Changes in law").getAttribute("aria-checked")).toBe("false");
    expect(box(c, "Recessions").getAttribute("aria-checked")).toBe("true");
    expect(note(c)).toBe("Fiscal years. Shading marks recessions.");
  });
});

describe("an id that is an Object.prototype member", () => {
  // Built as a YAML or JSON loader builds it: "__proto__" an own key, not a prototype set.
  const PROTO = JSON.parse(JSON.stringify({
    ...SPEC,
    annotations: {
      bands: [{ start: "2007", end: "2009", label: "Great Recession", toggle: "__proto__" }],
      xAxis: [{ x: "2001", label: "EGTRRA", toggle: "constructor" }],
    },
    annotation_toggles: [
      { id: "__proto__", label: "Recessions", default: false },
      { id: "constructor", label: "Changes in law" },
    ],
  })) as ChartSpec;

  it("defaultViewState holds own keys, and applyToggles reads only own keys", () => {
    const d = defaultViewState(PROTO);
    expect(Object.hasOwn(d.toggles!, "__proto__")).toBe(true);
    expect(Object.keys(d.toggles!)).toEqual(["__proto__", "constructor"]);
    expect(validateAnnotationToggles(PROTO)).toEqual([]);
    const drawn = applyToggles(PROTO, d);
    expect(drawn.annotations!.bands).toEqual([]);
    expect(drawn.annotations!.xAxis).toHaveLength(1);
    // A state without the keys takes the defaults, not the inherited members.
    expect(applyToggles(PROTO, { toggles: {} }).annotations!.bands).toEqual([]);
    expect(applyToggles(PROTO, {}).annotations!.xAxis).toHaveLength(1);
    expect(applyToggles(PROTO, { toggles: { constructor: false } }).annotations!.xAxis).toEqual([]);
  });

  it("the live checkboxes and the export follow them", () => {
    const c = mount(PROTO);
    expect(box(c, "Recessions").getAttribute("aria-checked")).toBe("false");
    expect(box(c, "Changes in law").getAttribute("aria-checked")).toBe("true");
    expect(plot(c)).not.toContain("Great Recession");
    expect(plot(c)).toContain("EGTRRA");
    box(c, "Recessions").click();
    expect(box(c, "Recessions").getAttribute("aria-checked")).toBe("true");
    expect(plot(c)).toContain("Great Recession");
    box(c, "Recessions").click();
    expect(box(c, "Recessions").getAttribute("aria-checked")).toBe("false");
    expect(plot(c)).not.toContain("Great Recession");
    box(c, "Changes in law").click();
    expect(plot(c)).not.toContain("EGTRRA");
    expect(buildExportSvg(PROTO, ROWS).textContent).not.toContain("Great Recession");
    expect(buildExportSvg(PROTO, ROWS).textContent).toContain("EGTRRA");
  });
});

describe("unchecking refits the axes to what is left drawn", () => {
  // A callout above the data widens the value axis; on a date axis, a line before the data and a
  // band after it widen the x axis.
  const WIDE = {
    ...SPEC,
    xAxisType: "temporal",
    annotations: {
      xAxis: [{ x: "1990", label: "TRA 1986 phase-in", toggle: "laws" }],
      points: [{ x: "2006", y: 5000, label: "Projected", toggle: "laws" }],
      bands: [{ start: "2014", end: "2016", label: "Projection", toggle: "rec" }],
    },
  } as unknown as ChartSpec;
  const year = (d: unknown): number => (d as Date).getUTCFullYear();
  const domains = (svg: SVGSVGElement) => {
    const s = svg as unknown as { scale(n: string): { domain: unknown[] } };
    const x = s.scale("x").domain;
    return { x: [year(x[0]), year(x[x.length - 1])], y: s.scale("y").domain as number[] };
  };

  it("live", () => {
    const c = mount(WIDE);
    const svg = () => c.querySelector<SVGSVGElement>(".figure-canvas svg")!;
    // rec starts unchecked: the band past the data does not widen x.
    let d = domains(svg());
    expect(d.x[0]).toBeLessThanOrEqual(1990);
    expect(d.x[1]).toBe(2012);
    expect(d.y[1]).toBeGreaterThanOrEqual(5000);
    box(c, "Recessions").click();
    d = domains(svg());
    expect(d.x[1]).toBeGreaterThanOrEqual(2016);
    box(c, "Changes in law").click();
    d = domains(svg());
    expect(d.x[0]).toBeGreaterThanOrEqual(2000);
    expect(d.y[1]).toBeLessThan(2000);
    box(c, "Recessions").click();
    expect(domains(svg()).x).toEqual([2000, 2012]);
    box(c, "Changes in law").click();
    d = domains(svg());
    expect(d.x[0]).toBeLessThanOrEqual(1990);
    expect(d.y[1]).toBeGreaterThanOrEqual(5000);
  });

  it("PNG", () => {
    const exported = (toggles: Record<string, boolean>) =>
      domains(buildExportSvg(WIDE, ROWS, { view: { toggles } }).querySelector<SVGSVGElement>("svg.tblchart")!);
    const on = exported({ laws: true, rec: true });
    expect(on.x[0]).toBeLessThanOrEqual(1990);
    expect(on.x[1]).toBeGreaterThanOrEqual(2016);
    expect(on.y[1]).toBeGreaterThanOrEqual(5000);
    const off = exported({ laws: false, rec: false });
    expect(off.x).toEqual([2000, 2012]);
    expect(off.y[1]).toBeLessThan(2000);
  });
});
