// @vitest-environment jsdom
//
// Explorer `controls`, kind `series` (the series picker), and `series_notes` (CONFIG-SPEC "Explorer
// controls (`controls`)"). The picker keeps the picked series' rows, colours each new pick with the
// first palette slot no drawn series holds, and keeps that colour while the series is drawn; the
// colour map is part of the view state, so the PNG export draws the same colours. Each behaviour is
// checked on the live card and in the export (buildExportSvg).
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...m, exportChartPng: vi.fn(async () => {}) };
});

import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import type { ViewState } from "../src/spec/view-state";
import {
  applyControls,
  resolveSeriesPicker,
  seriesPickColors,
  SERIES_PICK_SLOTS,
  validateControls,
} from "../src/spec/controls";
import { applyViewState, defaultViewState } from "../src/spec/view-state";
import { validateSpec, validateChart } from "../src/spec/validate";
import { TBL_COLORS } from "../src/spec/color-ref";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";

afterEach(() => {
  document.body.replaceChildren();
});

const STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California",
  "Colorado", "Connecticut", "Delaware", "Florida", "Georgia",
];
const YEARS = ["2000", "2001", "2002", "2003", "2004", "2005"];
/** 10 states x 6 years; state i's value is 10 * (i + 1) plus the year offset (so Georgia is the
 *  largest, about 105). */
const ROWS: TidyRow[] = STATES.flatMap((series, i) =>
  YEARS.map((time, t) => ({ time, series, value: String(10 * (i + 1) + t) })),
) as unknown as TidyRow[];

const SPEC = {
  chartType: "line",
  title: "Returns filed, {states}",
  subtitle: "Thousands",
  note: "Base note.",
  xAxisType: "temporal",
  data: "d.csv",
  controls: [
    {
      kind: "series",
      id: "states",
      label: "Series",
      max: 8,
      default: ["Alabama", "Alaska", "Arizona"],
      presets: [
        { label: "South", series: ["Alabama", "Arkansas", "Puerto Rico", "Georgia"] },
        { label: "Territories", series: ["Puerto Rico", "Guam"] },
      ],
    },
  ],
} as unknown as ChartSpec;

const hex = (name: string): string => TBL_COLORS[name]!.toLowerCase();

type Scaled = Element & { scale: (n: string) => { domain: unknown[] } | undefined };
const plotSvgs = (root: Element): Scaled[] =>
  Array.from(root.querySelectorAll("svg")).filter(
    (s) => typeof (s as unknown as Scaled).scale === "function" && (s as unknown as Scaled).scale("y") != null,
  ) as unknown as Scaled[];
const yDomain = (svg: Scaled): number[] => svg.scale("y")!.domain as number[];

/** Series -> stroke of each drawn line path, in path order (entries, so `__proto__` is a key). */
function strokes(root: Element): Record<string, string> {
  return Object.fromEntries(
    Array.from(root.querySelectorAll('g[aria-label="line"] path[data-series]')).map((p) => [
      p.getAttribute("data-series")!,
      (p.getAttribute("stroke") ?? "").toLowerCase(),
    ]),
  );
}

function mount(spec: ChartSpec, rows: TidyRow[] = ROWS): { host: HTMLElement; teardown: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const teardown = mountChart(host, { spec, rows, width: 700, height: 400 });
  return { host, teardown };
}
const canvas = (host: HTMLElement): Element => host.querySelector(".figure-canvas")!;
const button = (host: HTMLElement): HTMLButtonElement => host.querySelector<HTMLButtonElement>(".figure-series-button")!;
const panel = (host: HTMLElement): HTMLElement => host.querySelector<HTMLElement>(".figure-series-panel")!;
const box = (host: HTMLElement, series: string): HTMLInputElement => {
  const b = host.querySelector<HTMLInputElement>(`.figure-series-option input[value="${series}"]`);
  expect(b, `checkbox ${series}`).not.toBeNull();
  return b!;
};
/** Click a series' checkbox, as a reader does (a disabled box ignores the click). */
function toggle(host: HTMLElement, series: string): void {
  box(host, series).click();
}
const preset = (host: HTMLElement, label: string): HTMLButtonElement =>
  Array.from(host.querySelectorAll<HTMLButtonElement>(".figure-series-preset")).find((b) => b.textContent === label)!;
const noteText = (host: HTMLElement): string => host.querySelector(".figure-note")?.textContent ?? "";
/** The view the Download image button hands the export. */
function downloadedView(host: HTMLElement): ViewState {
  vi.mocked(exportChartPng).mockClear();
  host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
  return vi.mocked(exportChartPng).mock.calls[0]![2]!.view!;
}

describe("series picker: rows and colours", () => {
  it("draws the default 3 of 10 series in palette slots 1-3, live and in the export", () => {
    const drawn = applyControls(SPEC, ROWS, defaultViewState(SPEC));
    expect(new Set(drawn.rows.map((r) => r.series))).toEqual(new Set(["Alabama", "Alaska", "Arizona"]));
    expect(drawn.spec.series_colors).toEqual({ Alabama: "blue", Alaska: "amber", Arizona: "violet" });
    expect(SERIES_PICK_SLOTS.slice(0, 8)).toEqual(["blue", "amber", "violet", "green", "red", "rose", "russet", "blue-light"]);

    const { host } = mount(SPEC);
    const want = { Alabama: hex("blue"), Alaska: hex("amber"), Arizona: hex("violet") };
    expect(strokes(canvas(host))).toEqual(want);
    expect(button(host).textContent).toContain("Series: 3 of 10");
    // An export with no view draws what the live card first draws.
    expect(strokes(buildExportSvg(SPEC, ROWS))).toEqual(want);
  });

  it("unpicking slot 2 then picking another series gives it slot 2's colour; the others keep theirs; the export matches", () => {
    const { host } = mount(SPEC);
    toggle(host, "Alaska");
    expect(strokes(canvas(host))).toEqual({ Alabama: hex("blue"), Arizona: hex("violet") });
    toggle(host, "Colorado");
    const live = strokes(canvas(host));
    expect(live).toEqual({ Alabama: hex("blue"), Arizona: hex("violet"), Colorado: hex("amber") });
    expect(button(host).textContent).toContain("Series: 3 of 10");
    // Alaska picked again takes the next free slot, not its old one (it was not drawn meanwhile).
    toggle(host, "Alaska");
    expect(strokes(canvas(host)).Alaska).toBe(hex("green"));

    const view = downloadedView(host);
    expect(view.controls!.states).toEqual(["Alabama", "Arizona", "Colorado", "Alaska"]);
    expect(view.seriesColors).toEqual({ Alabama: "blue", Arizona: "violet", Colorado: "amber", Alaska: "green" });
    expect(strokes(buildExportSvg(SPEC, ROWS, { view }))).toEqual(strokes(canvas(host)));
  });

  it("the colour rule: prior colours kept, new picks take the first free slot, author colours and groups kept", () => {
    const series = STATES;
    expect(seriesPickColors(SPEC, series, ["Alabama", "Alaska"], undefined)).toEqual({ Alabama: "blue", Alaska: "amber" });
    expect(seriesPickColors(SPEC, series, ["Alabama", "Colorado"], { Alabama: "violet", Alaska: "blue" })).toEqual({
      Alabama: "violet",
      Colorado: "blue",
    });
    // A prior colour that is not a palette name, or that an earlier pick holds, is not kept.
    expect(seriesPickColors(SPEC, series, ["Alabama", "Alaska"], { Alabama: "#ff0000", Alaska: "blue" })).toEqual({
      Alabama: "amber",
      Alaska: "blue",
    });
    // A series with its own series_colors entry keeps it, gets no entry, and its colour is not reused.
    const authored = { ...SPEC, series_colors: { Alaska: "blue" } } as ChartSpec;
    expect(seriesPickColors(authored, series, ["Alabama", "Alaska", "Arizona"], undefined)).toEqual({
      Alabama: "amber",
      Arizona: "violet",
    });
    const drawn = applyControls(authored, ROWS, defaultViewState(authored));
    expect(drawn.spec.series_colors).toEqual({ Alaska: "blue", Alabama: "amber", Arizona: "violet" });
    expect(strokes(buildExportSvg(authored, ROWS))).toEqual({ Alabama: hex("amber"), Alaska: hex("blue"), Arizona: hex("violet") });
    // A series_groups member keeps its group's colour (here a `rest` group: membership must not change).
    const grouped = { ...SPEC, series_colors: { Alabama: "red" }, series_groups: [{ series: "rest", label: "Other", color: "grey" }] } as unknown as ChartSpec;
    expect(seriesPickColors(grouped, series, ["Alabama", "Alaska"], undefined)).toEqual({});
    const g = strokes(buildExportSvg(grouped, ROWS));
    expect(g.Alabama).toBe(hex("red"));
    expect(g.Alaska).toBe(hex("grey"));
  });

  it("an author colour of a series not picked is held: no pick takes it, and picking that series repaints none", () => {
    const authored = { ...SPEC, series_colors: { Georgia: "amber" } } as ChartSpec;
    const { host } = mount(authored);
    const first = { Alabama: hex("blue"), Alaska: hex("violet"), Arizona: hex("green") };
    expect(strokes(canvas(host))).toEqual(first);
    expect(strokes(buildExportSvg(authored, ROWS))).toEqual(first);
    toggle(host, "Georgia");
    expect(strokes(canvas(host))).toEqual({ ...first, Georgia: hex("amber") });
    toggle(host, "Colorado");
    expect(strokes(canvas(host)).Colorado).toBe(hex("red"));
    expect(new Set(Object.values(strokes(canvas(host)))).size).toBe(5);
  });

  it("a coloured series_groups group with a member offered holds its colour", () => {
    const grouped = {
      ...SPEC,
      series_groups: [{ series: ["Georgia", "Florida"], label: "Southeast", color: "amber" }],
    } as unknown as ChartSpec;
    const { host } = mount(grouped);
    const first = { Alabama: hex("blue"), Alaska: hex("violet"), Arizona: hex("green") };
    expect(strokes(canvas(host))).toEqual(first);
    toggle(host, "Georgia");
    expect(strokes(canvas(host))).toEqual({ ...first, Georgia: hex("amber") });
    expect(strokes(buildExportSvg(grouped, ROWS, { view: downloadedView(host) }))).toEqual(strokes(canvas(host)));
  });

  it("the value axis refits to the picked series, live and in the export", () => {
    const { host } = mount(SPEC);
    const before = yDomain(plotSvgs(canvas(host))[0]!);
    expect(before[1]).toBeLessThan(60);
    toggle(host, "Georgia");
    const after = yDomain(plotSvgs(canvas(host))[0]!);
    expect(after[1]).toBeGreaterThanOrEqual(105);
    const view = downloadedView(host);
    expect(yDomain(plotSvgs(buildExportSvg(SPEC, ROWS, { view }))[0]!)).toEqual(after);
    expect(yDomain(plotSvgs(buildExportSvg(SPEC, ROWS))[0]!)).toEqual(before);
  });

  it("a {<id>} title token prints '<drawn> of <offered>'", () => {
    const { host } = mount(SPEC);
    expect(host.querySelector(".figure-title")!.textContent).toBe("Returns filed, 3 of 10");
    toggle(host, "Georgia");
    expect(host.querySelector(".figure-title")!.textContent).toBe("Returns filed, 4 of 10");
    expect(buildExportSvg(SPEC, ROWS, { view: downloadedView(host) }).textContent).toContain("Returns filed, 4 of 10");
  });
});

describe("series picker: limits", () => {
  it("max: 8 disables the unchecked boxes at 8 and shows the cap; unchecking one enables them again", () => {
    const { host } = mount(SPEC);
    for (const s of ["Arkansas", "California", "Colorado", "Connecticut", "Delaware"]) toggle(host, s);
    expect(button(host).textContent).toContain("Series: 8 of 10");
    expect(box(host, "Florida").disabled).toBe(true);
    expect(box(host, "Georgia").disabled).toBe(true);
    // The cap line is a polite live region, empty until the picks are full.
    expect(host.querySelector<HTMLElement>(".figure-series-cap")!.getAttribute("role")).toBe("status");
    expect(host.querySelector<HTMLElement>(".figure-series-cap")!.getAttribute("aria-live")).toBe("polite");
    expect(host.querySelector<HTMLElement>(".figure-series-cap")!.textContent).toBe("Up to 8 series");
    toggle(host, "Florida");
    expect(Object.keys(strokes(canvas(host)))).toHaveLength(8);
    expect(Object.keys(strokes(canvas(host)))).not.toContain("Florida");
    // The 8 picks hold 8 distinct palette slots.
    expect(new Set(Object.values(strokes(canvas(host)))).size).toBe(8);
    toggle(host, "Delaware");
    expect(box(host, "Florida").disabled).toBe(false);
    expect(host.querySelector<HTMLElement>(".figure-series-cap")!.textContent).toBe("");
    // More than max picked in a view draws the first max.
    const nine = applyControls(SPEC, ROWS, { controls: { states: STATES.slice(0, 9) } });
    expect(new Set(nine.rows.map((r) => r.series)).size).toBe(8);
  });

  it("zero picks is impossible: the last checked box is disabled, and an empty pick draws the default", () => {
    const { host } = mount({ ...SPEC, controls: [{ ...SPEC.controls![0]!, default: ["Alabama"] }] } as ChartSpec);
    expect(box(host, "Alabama").checked).toBe(true);
    expect(box(host, "Alabama").disabled).toBe(true);
    // Even a change event on it (a script, not a reader) keeps it.
    box(host, "Alabama").checked = false;
    box(host, "Alabama").dispatchEvent(new Event("change"));
    expect(box(host, "Alabama").checked).toBe(true);
    expect(Object.keys(strokes(canvas(host)))).toEqual(["Alabama"]);
    // A second pick enables it again.
    toggle(host, "Alaska");
    expect(box(host, "Alabama").disabled).toBe(false);

    expect(new Set(applyControls(SPEC, ROWS, { controls: { states: [] } }).rows.map((r) => r.series))).toEqual(
      new Set(["Alabama", "Alaska", "Arizona"]),
    );
    // A pick and a default naming no series in the rows draw the first series.
    const none = { ...SPEC, controls: [{ ...SPEC.controls![0]!, default: ["Guam"] }] } as ChartSpec;
    expect(new Set(applyControls(none, ROWS, { controls: { states: ["Guam"] } }).rows.map((r) => r.series))).toEqual(new Set(["Alabama"]));
  });

  it("a preset naming an absent series picks the rest; one naming only absent series is disabled", () => {
    const { host } = mount(SPEC);
    preset(host, "South").click();
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Arkansas", "Georgia"]);
    expect(preset(host, "South").getAttribute("aria-pressed")).toBe("true");
    // Alabama keeps its colour; the new picks take the first free slots.
    expect(strokes(canvas(host))).toEqual({ Alabama: hex("blue"), Arkansas: hex("amber"), Georgia: hex("violet") });
    expect(panel(host).hidden).toBe(true); // never opened: the preset buttons work from the panel's DOM
    expect(preset(host, "Territories").disabled).toBe(true);
    preset(host, "Territories").click();
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Arkansas", "Georgia"]);
    // A pick off the preset clears its pressed state.
    toggle(host, "Alaska");
    expect(preset(host, "South").getAttribute("aria-pressed")).toBe("false");
  });

  it("Reset returns to `default` and its colours, as first drawn and as the export draws with no view", () => {
    const { host } = mount(SPEC);
    const first = strokes(canvas(host));
    toggle(host, "Alabama");
    toggle(host, "Georgia");
    toggle(host, "Alabama");
    expect(strokes(canvas(host)).Alabama).toBe(hex("green"));
    host.querySelector<HTMLButtonElement>(".figure-series-reset")!.click();
    expect(strokes(canvas(host))).toEqual(first);
    expect(button(host).textContent).toContain("Series: 3 of 10");
    expect(box(host, "Georgia").checked).toBe(false);
    expect(strokes(buildExportSvg(SPEC, ROWS, { view: downloadedView(host) }))).toEqual(strokes(buildExportSvg(SPEC, ROWS)));
  });
});

describe("series picker: the panel", () => {
  it("opens and closes from its button, on Escape and on a press outside; lists series_labels", () => {
    const labelled = { ...SPEC, series_labels: { Alabama: "Alabama (AL)" } } as ChartSpec;
    const { host } = mount(labelled);
    const b = button(host);
    expect(b.getAttribute("aria-controls")).toBe(panel(host).id);
    expect(b.hasAttribute("aria-haspopup")).toBe(false);
    expect(panel(host).hidden).toBe(true);
    b.click();
    expect(panel(host).hidden).toBe(false);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(box(host, "Alabama").parentElement!.textContent).toBe("Alabama (AL)");
    panel(host).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(panel(host).hidden).toBe(true);
    expect(document.activeElement).toBe(b);
    b.click();
    // A press inside keeps it open; one outside closes it.
    box(host, "Georgia").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(panel(host).hidden).toBe(false);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(panel(host).hidden).toBe(true);
    // The focus leaving the picker closes it; moving within it does not.
    b.click();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    box(host, "Alabama").dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: box(host, "Alaska") }));
    expect(panel(host).hidden).toBe(false);
    box(host, "Alabama").dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
    expect(panel(host).hidden).toBe(true);
  });

  it("more than 12 series get a filter box that hides the series not matching it", () => {
    const many = Array.from({ length: 13 }, (_, i) => `S${i}`);
    const rows = many.flatMap((series, i) => YEARS.map((time) => ({ time, series, value: String(i) }))) as unknown as TidyRow[];
    const spec = { ...SPEC, controls: [{ kind: "series", id: "s", label: "Series", default: ["S0"] }] } as unknown as ChartSpec;
    const { host } = mount(spec, rows);
    expect(button(host).textContent).toContain("Series: 1 of 13");
    const filter = host.querySelector<HTMLInputElement>(".figure-series-filter")!;
    expect(filter).not.toBeNull();
    filter.value = "s1";
    filter.dispatchEvent(new Event("input"));
    const shown = Array.from(host.querySelectorAll<HTMLElement>(".figure-series-option")).filter((r) => !r.hidden).map((r) => r.textContent);
    expect(shown).toEqual(["S1", "S10", "S11", "S12"]);
    // 10 series: no filter box.
    expect(mount(SPEC).host.querySelector(".figure-series-filter")).toBeNull();
    // Without `max`, at most 8 are drawn.
    expect(new Set(applyControls(spec, rows, { controls: { s: many } }).rows.map((r) => r.series)).size).toBe(8);
  });

  it("series_order orders and filters the series offered", () => {
    const spec = { ...SPEC, series_order: ["Georgia", "Alabama", "Alaska", "Guam"] } as unknown as ChartSpec;
    expect(resolveSeriesPicker(spec, ROWS, defaultViewState(spec))!.series).toEqual(["Georgia", "Alabama", "Alaska"]);
    const { host } = mount(spec);
    expect(Array.from(host.querySelectorAll(".figure-series-option")).map((r) => r.textContent)).toEqual(["Georgia", "Alabama", "Alaska"]);
    expect(button(host).textContent).toContain("Series: 2 of 3");
  });

  it("teardown closes the panel and removes its document listener", () => {
    const { host, teardown } = mount(SPEC);
    button(host).click();
    const removed = vi.spyOn(document, "removeEventListener");
    teardown();
    expect(panel(host).hidden).toBe(true);
    expect(removed.mock.calls.some(([type]) => type === "pointerdown")).toBe(true);
    removed.mockRestore();
  });
});

describe("series picker with the other controls and state", () => {
  const MENU_ROWS: TidyRow[] = [
    ...ROWS.map((r) => ({ ...r, measure: "returns" })),
    ...ROWS.filter((r) => r.series !== "Alaska").map((r) => ({ ...r, measure: "income", value: String(Number(r.value) * 100) })),
  ] as unknown as TidyRow[];
  const WITH_MENU = {
    ...SPEC,
    controls: [
      { kind: "menu", id: "measure", label: "Measure", column: "measure", options: [{ id: "returns", label: "Returns" }, { id: "income", label: "Income" }] },
      ...SPEC.controls!,
    ],
  } as unknown as ChartSpec;

  it("offers the series of the rows the menus leave, and follows a menu pick", () => {
    expect(resolveSeriesPicker(WITH_MENU, MENU_ROWS, { controls: { measure: "income" } })!.series).not.toContain("Alaska");
    const drawn = applyControls(WITH_MENU, MENU_ROWS, { controls: { measure: "income", states: ["Alaska", "Arizona"] } });
    expect(new Set(drawn.rows.map((r) => r.series))).toEqual(new Set(["Arizona"]));

    const { host } = mount(WITH_MENU, MENU_ROWS);
    expect(button(host).textContent).toContain("Series: 3 of 10");
    const menu = host.querySelector<HTMLElement>('.figure-control[data-control="measure"] .inline-select-wrap')!;
    menu.querySelector<HTMLButtonElement>(".inline-select")!.click();
    menu.querySelector<HTMLElement>('li[data-id="income"]')!.click();
    expect(button(host).textContent).toContain("Series: 2 of 9");
    expect(host.querySelector('.figure-series-option input[value="Alaska"]')).toBeNull();
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Arizona"]);
    // The colours stay with their series.
    expect(strokes(canvas(host))).toEqual({ Alabama: hex("blue"), Arizona: hex("violet") });
    // A pick while Alaska is hidden keeps Alaska in the state; the menu's return draws it again,
    // in the first free slot (Georgia took its amber while it was not drawn).
    toggle(host, "Georgia");
    expect(strokes(canvas(host))).toEqual({ Alabama: hex("blue"), Arizona: hex("violet"), Georgia: hex("amber") });
    expect(downloadedView(host).controls!.states).toEqual(["Alabama", "Arizona", "Georgia", "Alaska"]);
    menu.querySelector<HTMLButtonElement>(".inline-select")!.click();
    menu.querySelector<HTMLElement>('li[data-id="returns"]')!.click();
    expect(button(host).textContent).toContain("Series: 4 of 10");
    expect(strokes(canvas(host))).toEqual({ Alabama: hex("blue"), Alaska: hex("green"), Arizona: hex("violet"), Georgia: hex("amber") });
    expect(box(host, "Alaska").checked).toBe(true);
  });

  it("offers the series of the rows the range leaves", () => {
    const rows = [...ROWS, { time: "2010", series: "Guam", value: "1" }] as unknown as TidyRow[];
    const spec = { ...SPEC, controls: [...SPEC.controls!, { kind: "range", id: "years", label: "Years", default: [2000, 2005] }] } as unknown as ChartSpec;
    expect(resolveSeriesPicker(spec, rows, defaultViewState(spec))!.series).toEqual(STATES);
    expect(resolveSeriesPicker(spec, rows, { controls: { years: ["2000", "2010"] } })!.series).toEqual([...STATES, "Guam"]);
  });

  it("a toggle and a title-selector change keep the picks and their colours (Review Focus 3)", () => {
    const spec = {
      ...SPEC,
      title: "Returns filed, {basis}",
      title_selectors: { basis: { options: [{ id: "all", label: "All returns" }, { id: "e", label: "E-filed" }] } },
      annotations: { xAxis: [{ x: "2003", label: "Law", toggle: "laws" }] },
      annotation_toggles: [{ id: "laws", label: "Changes in law" }],
    } as unknown as ChartSpec;
    const { host } = mount(spec);
    toggle(host, "Alaska");
    toggle(host, "Georgia");
    const picked = strokes(canvas(host));
    expect(Object.keys(picked).sort()).toEqual(["Alabama", "Arizona", "Georgia"]);
    host.querySelector<HTMLButtonElement>(".tbl-toggle")!.click();
    expect(canvas(host).textContent).not.toContain("Law");
    expect(strokes(canvas(host))).toEqual(picked);
    const sel = host.querySelector<HTMLElement>(".figure-title .inline-select-wrap")!;
    sel.querySelector<HTMLButtonElement>(".inline-select")!.click();
    sel.querySelector<HTMLElement>('li[data-id="e"]')!.click();
    expect(host.querySelector(".figure-title")!.textContent).toContain("E-filed");
    expect(strokes(canvas(host))).toEqual(picked);
    expect(button(host).textContent).toContain("Series: 3 of 10");
  });

  it("does not read state.selections", () => {
    const a = applyControls(SPEC, ROWS, { controls: { states: ["Alabama"] } });
    const b = applyControls(SPEC, ROWS, { controls: { states: ["Alabama"] }, selections: { anything: "x" } });
    expect(b).toEqual(a);
  });

  it("series and control ids `__proto__` and `constructor` are ordinary keys", () => {
    const rows = ["__proto__", "constructor", "plain"].flatMap((series, i) =>
      YEARS.map((time) => ({ time, series, value: String(i + 1) })),
    ) as unknown as TidyRow[];
    const spec = {
      ...SPEC,
      title: "{__proto__}",
      controls: [{ kind: "series", id: "__proto__", label: "Series", default: ["__proto__", "constructor"] }],
      series_notes: JSON.parse('{"__proto__": "Proto note.", "constructor": "Ctor note."}'),
    } as unknown as ChartSpec;
    const defaults = defaultViewState(spec);
    expect(Object.hasOwn(defaults.controls!, "__proto__")).toBe(true);
    const drawn = applyViewState(spec, rows, defaults);
    expect(drawn.spec.title).toBe("2 of 3");
    expect(Object.hasOwn(drawn.spec.series_colors!, "__proto__")).toBe(true);
    expect(drawn.spec.series_colors).toEqual(JSON.parse('{"__proto__": "blue", "constructor": "amber"}'));
    expect(drawn.spec.note).toBe("Base note. Proto note. Ctor note.");
    const { host } = mount(spec, rows);
    toggle(host, "plain");
    expect(strokes(canvas(host))).toEqual(JSON.parse(`{"__proto__": "${hex("blue")}", "constructor": "${hex("amber")}", "plain": "${hex("violet")}"}`));
  });
});

describe("series_notes", () => {
  const NOTED = {
    ...SPEC,
    series_notes: { Georgia: "Georgia's 2003 figure is revised.", Alabama: "Alabama includes Puerto Rico filers." },
  } as unknown as ChartSpec;

  it("a sentence is in the note only while its series is drawn, live and in the export", () => {
    const { host } = mount(NOTED);
    expect(noteText(host)).toBe("Base note. Alabama includes Puerto Rico filers.");
    toggle(host, "Georgia");
    // In series_notes' order, after the note's own text.
    expect(noteText(host)).toBe("Base note. Georgia's 2003 figure is revised. Alabama includes Puerto Rico filers.");
    const view = downloadedView(host);
    expect(buildExportSvg(NOTED, ROWS, { view }).textContent).toContain("Georgia's 2003 figure is revised.");
    toggle(host, "Georgia");
    expect(noteText(host)).not.toContain("Georgia");
    expect(buildExportSvg(NOTED, ROWS).textContent).not.toContain("Georgia's");
    expect(buildExportSvg(NOTED, ROWS).textContent).toContain("Alabama includes Puerto Rico filers.");
  });

  it("a series that series_order leaves out is not drawn, so its sentence is not added", () => {
    const spec = {
      chartType: "line", title: "T", xAxisType: "temporal", data: "d.csv",
      series_order: ["Alabama"], series_notes: { Alabama: "AL.", Alaska: "AK." },
    } as unknown as ChartSpec;
    expect(applyControls(spec, ROWS, {}).spec.note).toBe("AL.");
    expect(buildExportSvg(spec, ROWS).textContent).not.toContain("AK.");
  });

  it("without controls, the sentences of the series in the rows; with no note, they are the note", () => {
    const spec = { chartType: "line", title: "T", xAxisType: "temporal", data: "d.csv", series_notes: { Alaska: "A.", Guam: "G." } } as unknown as ChartSpec;
    expect(applyControls(spec, ROWS, {}).spec.note).toBe("A.");
    // A spec with neither controls nor series_notes is returned as it was.
    const plain = { ...spec, series_notes: undefined } as ChartSpec;
    const out = applyControls(plain, ROWS, {});
    expect(out.spec).toBe(plain);
    expect(out.rows).toBe(ROWS);
  });

  it("follow a menu's patch.note, which replaces the note's own text", () => {
    const spec = {
      ...NOTED,
      controls: [
        { kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A", patch: { note: "Patched note." } }] },
        ...SPEC.controls!,
      ],
    } as unknown as ChartSpec;
    expect(applyControls(spec, ROWS, defaultViewState(spec)).spec.note).toBe("Patched note. Alabama includes Puerto Rico filers.");
  });

  it("count the rows the explorer controls leave, not a title selector's filter", () => {
    const spec = {
      chartType: "line",
      title: "{who}",
      note: "Base note.",
      xAxisType: "temporal",
      data: "d.csv",
      title_selectors: { who: { column: "series", options: [{ id: "Alabama" }, { id: "Alaska" }] } },
      series_notes: { Alaska: "Alaska note." },
    } as unknown as ChartSpec;
    const rows = ROWS.filter((r) => r.series === "Alabama" || r.series === "Alaska");
    expect(buildExportSvg(spec, rows, { selections: { who: "Alabama" } }).textContent).toContain("Alaska note.");
  });

  it("toggle notes follow the series notes", () => {
    const spec = {
      ...NOTED,
      annotations: { xAxis: [{ x: "2003", label: "Law", toggle: "laws" }] },
      annotation_toggles: [{ id: "laws", label: "Changes in law", note: "Law note." }],
    } as unknown as ChartSpec;
    expect(applyViewState(spec, ROWS, defaultViewState(spec)).spec.note).toBe("Base note. Alabama includes Puerto Rico filers. Law note.");
  });
});

describe("series picker validation", () => {
  const valid = (spec: unknown) => validateSpec(spec);
  const ctl = (extra: Record<string, unknown>) =>
    ({ ...SPEC, controls: [{ ...SPEC.controls![0]!, ...extra }] }) as unknown as ChartSpec;

  it("accepts the picker; `max` above 8 or below 1 is a schema error", () => {
    expect(valid(SPEC).errors).toEqual([]);
    expect(valid(ctl({ max: 9 })).valid).toBe(false);
    expect(valid(ctl({ max: 0 })).valid).toBe(false);
    expect(valid(ctl({ max: 8 })).valid).toBe(true);
    const { default: _omit, ...noDefault } = SPEC.controls![0] as unknown as Record<string, unknown>;
    expect(valid({ ...SPEC, controls: [noDefault] }).valid).toBe(false);
  });

  it("a series picker with series_ramp is refused", () => {
    expect(validateControls({ ...SPEC, series_ramp: "blue" } as ChartSpec)).toEqual([
      "controls[0]: a series picker colours its picks from the palette, which series_ramp would replace; remove series_ramp",
    ]);
    expect(valid({ ...SPEC, series_ramp: "blue" }).valid).toBe(false);
  });

  it("an empty default, a default or preset past max, an empty preset, two series controls", () => {
    expect(validateControls(ctl({ default: [] }))).toEqual(["controls[0].default names no series: a series picker draws at least one"]);
    expect(validateControls(ctl({ max: 2 }))).toEqual([
      "controls[0].default names 3 series, more than max (2)",
      "controls[0].presets[0].series names 4 series, more than max (2)",
    ]);
    expect(validateControls(ctl({ presets: [{ label: "None", series: [] }] }))).toEqual(["controls[0].presets[0].series names no series"]);
    const two = { ...SPEC, controls: [SPEC.controls![0]!, { ...SPEC.controls![0]!, id: "other" }] } as unknown as ChartSpec;
    expect(validateControls(two)).toEqual(["controls[1]: a chart takes one series control, and controls[0] is one"]);
    expect(valid(ctl({ default: [] })).valid).toBe(false);
  });

  it("with the data: a preset is an error only when every series in it is absent; default and series_notes keys must exist", () => {
    const errs = validateChart(SPEC, ROWS).errors;
    expect(errs.some((e) => e.includes("presets[0]"))).toBe(false);
    expect(errs).toContain(
      `controls[0].presets[1].series names no series in the data: ["Puerto Rico","Guam"] (data series: ${JSON.stringify([...STATES].sort())})`,
    );
    const withoutTerritories = ctl({ presets: [{ label: "South", series: ["Alabama", "Arkansas", "Puerto Rico", "Georgia"] }] });
    expect(validateChart(withoutTerritories, ROWS).errors).toEqual([]);
    expect(validateChart(ctl({ presets: undefined, default: ["Alabama", "Guam"] }), ROWS).errors).toEqual([
      `controls[0].default names series ["Guam"] not found in the data (data series: ${JSON.stringify([...STATES].sort())})`,
    ]);
    const noted = { ...ctl({ presets: undefined }), series_notes: { Guam: "G." } } as ChartSpec;
    expect(validateChart(noted, ROWS).errors).toEqual([
      `series_notes names series ["Guam"] not found in the data (data series: ${JSON.stringify([...STATES].sort())})`,
    ]);
  });
});
