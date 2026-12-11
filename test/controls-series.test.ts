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
import { rowsToCsv } from "../src/data/csv-browser";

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
const selectAll = (host: HTMLElement): void => host.querySelector<HTMLButtonElement>(".figure-series-all")!.click();
const clearPicks = (host: HTMLElement): void => host.querySelector<HTMLButtonElement>(".figure-series-clear")!.click();
const presetsButton = (host: HTMLElement): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>(".figure-series-presets .inline-select");
const presetItems = (host: HTMLElement): HTMLElement[] =>
  Array.from(host.querySelectorAll<HTMLElement>(".figure-series-presets .inline-select-popover li"));
const presetItem = (host: HTMLElement, label: string): HTMLElement => presetItems(host).find((li) => li.textContent === label)!;
/** Every line path drawn, in paint order (bottom first). */
const linePaths = (root: Element): Element[] => Array.from(root.querySelectorAll('g[aria-label="line"] path[data-series]'));
const emptyMessage = (root: Element): string | null => root.querySelector(".figure-empty-message")?.textContent ?? null;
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

  it("unchecking the last box leaves zero picks; an empty pick draws nothing, a pick naming no series offered the default", () => {
    const { host } = mount({ ...SPEC, controls: [{ ...SPEC.controls![0]!, default: ["Alabama"] }] } as ChartSpec);
    expect(box(host, "Alabama").checked).toBe(true);
    expect(box(host, "Alabama").disabled).toBe(false);
    toggle(host, "Alabama");
    expect(box(host, "Alabama").checked).toBe(false);
    expect(strokes(canvas(host))).toEqual({});
    expect(button(host).textContent).toContain("Series: 0 of 10");
    expect(downloadedView(host).controls!.states).toEqual([]);

    const empty = applyControls(SPEC, ROWS, { controls: { states: [] } });
    expect(empty.spec.title).toBe("Returns filed, 0 of 10");
    expect(resolveSeriesPicker(SPEC, ROWS, { controls: { states: [] } })!.picks).toEqual([]);
    // A pick and a default naming no series in the rows draw the first series.
    const none = { ...SPEC, controls: [{ ...SPEC.controls![0]!, default: ["Guam"] }] } as ChartSpec;
    expect(new Set(applyControls(none, ROWS, { controls: { states: ["Guam"] } }).rows.map((r) => r.series))).toEqual(new Set(["Alabama"]));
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
    // Without `max`, every series picked is drawn.
    expect(new Set(applyControls(spec, rows, { controls: { s: many } }).rows.map((r) => r.series)).size).toBe(13);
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

  it("accepts the picker; `max` is a whole number of at least 1, with no upper bound", () => {
    expect(valid(SPEC).errors).toEqual([]);
    expect(valid(ctl({ max: 0 })).valid).toBe(false);
    expect(valid(ctl({ max: 2.5 })).valid).toBe(false);
    expect(valid(ctl({ max: 8 })).valid).toBe(true);
    expect(valid(ctl({ max: 20 })).errors).toEqual([]);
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

describe("series picker: Select all, Clear, presets menu, no cap (round 2)", () => {
  const FIFTEEN = [...STATES, "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa"];
  const rowsOf = (series: string[]): TidyRow[] =>
    series.flatMap((s, i) => YEARS.map((time, t) => ({ time, series: s, value: String(10 * (i + 1) + t) }))) as unknown as TidyRow[];
  const ROWS15 = rowsOf(FIFTEEN);
  const UNCAPPED = { ...SPEC, controls: [{ ...SPEC.controls![0]!, max: undefined }] } as unknown as ChartSpec;
  const GREY = hex("grey");

  it("the panel's toolbar: Select all, Clear and a Presets menu; no preset buttons, no Reset", () => {
    const { host } = mount(SPEC);
    const actions = host.querySelector(".figure-series-actions")!;
    expect(actions.querySelector(".figure-series-all")!.textContent).toBe("Select all");
    expect(actions.querySelector(".figure-series-clear")!.textContent).toBe("Clear");
    expect(presetsButton(host)!.textContent).toContain("Presets");
    expect(presetItems(host).map((li) => li.textContent)).toEqual(["Default", "South", "Territories"]);
    expect(host.querySelector(".figure-series-preset")).toBeNull();
    expect(host.querySelector(".figure-series-reset")).toBeNull();
    // No presets: no menu, Select all and Clear still there.
    const { host: bare } = mount(UNCAPPED.controls ? ({ ...UNCAPPED, controls: [{ ...UNCAPPED.controls[0]!, presets: undefined }] } as ChartSpec) : UNCAPPED);
    expect(presetsButton(bare)).toBeNull();
    expect(bare.querySelector(".figure-series-all")).not.toBeNull();
    expect(bare.querySelector(".figure-series-clear")).not.toBeNull();
  });

  it("Select all on 15 series draws 15 lines: 8 in distinct palette colours, 7 grey beneath them; the export matches", () => {
    expect(SERIES_PICK_SLOTS).toEqual(["blue", "amber", "violet", "green", "red", "rose", "russet", "blue-light"]);
    const { host } = mount(UNCAPPED, ROWS15);
    selectAll(host);
    expect(button(host).textContent).toContain("Series: 15 of 15");
    const live = strokes(canvas(host));
    expect(Object.keys(live)).toHaveLength(15);
    // The 3 default picks keep their colours; the rest take the free slots in the order offered.
    expect(live.Alabama).toBe(hex("blue"));
    expect(live.Alaska).toBe(hex("amber"));
    expect(live.Arizona).toBe(hex("violet"));
    const coloured = FIFTEEN.slice(0, 8);
    const grey = FIFTEEN.slice(8);
    expect(new Set(coloured.map((s) => live[s]))).toHaveProperty("size", 8);
    expect(coloured.every((s) => live[s] !== GREY)).toBe(true);
    expect(grey.every((s) => live[s] === GREY)).toBe(true);
    // Grey paints first, beneath every coloured line; the legend keeps the order offered.
    expect(new Set(linePaths(canvas(host)).slice(0, 7).map((p) => p.getAttribute("data-series")))).toEqual(new Set(grey));
    const legend = Array.from(host.querySelectorAll(".tbl-legend-item[data-series]")).map((e) => e.getAttribute("data-series"));
    expect(legend).toEqual(FIFTEEN);
    const view = downloadedView(host);
    expect(view.controls!.states).toEqual(FIFTEEN);
    const exported = buildExportSvg(UNCAPPED, ROWS15, { view });
    expect(strokes(exported)).toEqual(live);
    expect(new Set(linePaths(exported).slice(0, 7).map((p) => p.getAttribute("data-series")))).toEqual(new Set(grey));
  });

  it("a colour freed goes to the first grey series in pick order", () => {
    const { host } = mount(UNCAPPED, ROWS15);
    selectAll(host);
    toggle(host, "Alaska");
    const after = strokes(canvas(host));
    expect(after.Florida).toBe(hex("amber"));
    expect(Object.values(after).filter((c) => c === GREY)).toHaveLength(6);
    expect(after.Alabama).toBe(hex("blue"));
    expect(strokes(buildExportSvg(UNCAPPED, ROWS15, { view: downloadedView(host) }))).toEqual(after);
  });

  it("grey picks paint beneath the coloured ones on scatter and dot-plot charts, live order of the rows kept", () => {
    const view = { controls: { states: FIFTEEN } };
    const grey = new Set(FIFTEEN.slice(8));
    for (const [chartType, xAxisType] of [["scatter", "numeric"], ["dotplot", "categorical"]] as const) {
      const rows = (chartType === "scatter"
        ? FIFTEEN.flatMap((s, i) => ["1", "2", "3"].map((time, t) => ({ time, series: s, value: String(10 * (i + 1) + t) })))
        : ROWS15) as unknown as TidyRow[];
      const spec = { ...UNCAPPED, chartType, xAxisType } as unknown as ChartSpec;
      const svg = buildExportSvg(spec, rows, { view });
      const marks = Array.from(svg.querySelectorAll('g[aria-label="dot"] [data-series]')).map((m) => m.getAttribute("data-series")!);
      expect(marks.length, chartType).toBeGreaterThan(15);
      const lastGrey = Math.max(...marks.map((s, i) => (grey.has(s) ? i : -1)));
      const firstColoured = marks.findIndex((s) => !grey.has(s));
      expect(lastGrey, chartType).toBeLessThan(firstColoured);
      const fills = Array.from(svg.querySelectorAll('g[aria-label="dot"] [data-series]')).slice(0, 3).map((m) => (m.getAttribute("fill") ?? "").toLowerCase());
      expect(fills.every((f) => f === GREY), chartType).toBe(true);
    }
  });

  it("grey picks leave the order of a categorical axis as the rows give it (line, bar, dot plot)", () => {
    const CATS = ["Under 10k", "10k-50k", "50k-100k", "100k-200k", "200k+"];
    const names = Array.from({ length: 9 }, (_, i) => `S${i}`);
    // The 9th series, the only grey one once 8 are coloured, has only the two top categories.
    const rows = names.flatMap((series, i) =>
      (i === 8 ? CATS.slice(3) : CATS).map((time, t) => ({ time, series, value: String(10 * (i + 1) + t) })),
    ) as unknown as TidyRow[];
    const xDomain = (svg: Element): unknown => {
      const p = plotSvgs(svg)[0]!;
      const fx = (p as unknown as { scale: (n: string) => { domain: unknown[] } | undefined }).scale("fx");
      return (fx ?? p.scale("x")!).domain;
    };
    for (const chartType of ["line", "bar", "dotplot"]) {
      const spec = { ...UNCAPPED, chartType, xAxisType: "categorical", controls: [{ kind: "series", id: "s", label: "Series", default: ["S0"] }] } as unknown as ChartSpec;
      expect(xDomain(buildExportSvg(spec, rows, { view: { controls: { s: names } } })), chartType).toEqual(CATS);
      expect(xDomain(buildExportSvg(spec, rows, { view: { controls: { s: names.slice(0, 8) } } })), chartType).toEqual(CATS);
    }
  });

  it("max: 3 caps Select all at the first 3 series offered", () => {
    const capped = { ...SPEC, controls: [{ ...SPEC.controls![0]!, max: 3, default: ["Georgia"], presets: undefined }] } as unknown as ChartSpec;
    const { host } = mount(capped);
    selectAll(host);
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Alaska", "Arizona"]);
    expect(button(host).textContent).toContain("Series: 3 of 10");
    expect(host.querySelector(".figure-series-cap")!.textContent).toBe("Up to 3 series");
  });

  it("Clear draws no series: the axes of the default picks, the frame and a centred message; the export matches", () => {
    const { host } = mount(SPEC);
    const firstY = yDomain(plotSvgs(canvas(host))[0]!);
    clearPicks(host);
    expect(linePaths(canvas(host))).toHaveLength(0);
    expect(emptyMessage(canvas(host))).toBe("Pick series to show");
    expect(yDomain(plotSvgs(canvas(host))[0]!)).toEqual(firstY);
    expect(host.querySelector(".figure-title")!.textContent).toBe("Returns filed, 0 of 10");
    expect(button(host).textContent).toContain("Series: 0 of 10");
    expect(host.querySelectorAll(".tbl-legend-item[data-series]")).toHaveLength(0);
    for (const s of STATES) expect(box(host, s).checked).toBe(false);
    const view = downloadedView(host);
    expect(view.controls!.states).toEqual([]);
    const exported = buildExportSvg(SPEC, ROWS, { view });
    expect(linePaths(exported)).toHaveLength(0);
    expect(emptyMessage(exported)).toBe("Pick series to show");
    expect(yDomain(plotSvgs(exported)[0]!)).toEqual(firstY);
    expect(exported.textContent).toContain("Returns filed, 0 of 10");
    // The message sits at the centre of the plot frame.
    const svg = plotSvgs(exported)[0]!;
    const msg = svg.querySelector(".figure-empty-message")!;
    const [x0, x1] = (svg.scale("x") as unknown as { range: number[] }).range;
    const [y0, y1] = (svg.scale("y") as unknown as { range: number[] }).range;
    expect(Number(msg.getAttribute("x"))).toBeCloseTo((x0! + x1!) / 2, 5);
    expect(Number(msg.getAttribute("y"))).toBeCloseTo((y0! + y1!) / 2, 5);
    // A pick after Clear takes the first palette colour.
    toggle(host, "Georgia");
    expect(strokes(canvas(host))).toEqual({ Georgia: hex("blue") });
    expect(emptyMessage(canvas(host))).toBeNull();
  });

  it("Clear on a bar chart draws no bars and keeps the default picks' axis", () => {
    const bars = { ...SPEC, chartType: "bar", xAxisType: "categorical" } as unknown as ChartSpec;
    const empty = buildExportSvg(bars, ROWS, { view: { controls: { states: [] } } });
    const full = buildExportSvg(bars, ROWS);
    expect(full.querySelectorAll("rect[data-series]").length).toBeGreaterThan(0);
    expect(empty.querySelectorAll("rect[data-series]")).toHaveLength(0);
    expect(emptyMessage(empty)).toBe("Pick series to show");
    expect(yDomain(plotSvgs(empty)[0]!)).toEqual(yDomain(plotSvgs(full)[0]!));
  });

  it("the Presets menu lists Default then the presets; a preset applies, Default restores the first draw", () => {
    const { host } = mount(SPEC);
    const first = strokes(canvas(host));
    expect(presetItem(host, "Default").classList.contains("is-active")).toBe(true);
    presetsButton(host)!.click();
    presetItem(host, "South").click();
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Arkansas", "Georgia"]);
    // Alabama keeps its colour; the new picks take the first free slots.
    expect(strokes(canvas(host))).toEqual({ Alabama: hex("blue"), Arkansas: hex("amber"), Georgia: hex("violet") });
    expect(presetItem(host, "South").classList.contains("is-active")).toBe(true);
    expect(presetItem(host, "South").getAttribute("aria-checked")).toBe("true");
    expect(presetItem(host, "Default").classList.contains("is-active")).toBe(false);
    // A preset naming only series the data lacks is disabled and does nothing.
    expect(presetItem(host, "Territories").getAttribute("aria-disabled")).toBe("true");
    presetItem(host, "Territories").click();
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Arkansas", "Georgia"]);
    toggle(host, "Alaska");
    expect(presetItem(host, "South").classList.contains("is-active")).toBe(false);
    toggle(host, "Alabama");
    presetItem(host, "Default").click();
    expect(strokes(canvas(host))).toEqual(first);
    expect(button(host).textContent).toContain("Series: 3 of 10");
    expect(strokes(buildExportSvg(SPEC, ROWS, { view: downloadedView(host) }))).toEqual(strokes(buildExportSvg(SPEC, ROWS)));
  });

  it("the Presets menu opens from its button, moves with the arrow keys, and Escape closes only the menu", () => {
    const { host } = mount(SPEC);
    button(host).click();
    const pb = presetsButton(host)!;
    const popover = host.querySelector<HTMLElement>(".figure-series-presets .inline-select-popover")!;
    expect(popover.hidden).toBe(true);
    pb.click();
    expect(popover.hidden).toBe(false);
    expect(pb.getAttribute("aria-expanded")).toBe("true");
    presetItem(host, "Default").focus();
    presetItem(host, "Default").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(presetItem(host, "South"));
    presetItem(host, "South").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(popover.hidden).toBe(true);
    expect(panel(host).hidden).toBe(false);
    expect(document.activeElement).toBe(pb);
    pb.click();
    expect(document.activeElement).toBe(presetItem(host, "Default"));
    presetItem(host, "South").focus();
    presetItem(host, "South").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(popover.hidden).toBe(true);
    expect(Object.keys(strokes(canvas(host))).sort()).toEqual(["Alabama", "Arkansas", "Georgia"]);
  });

  it("no cap by default: no box is ever disabled, and no cap line shows", () => {
    const { host } = mount(UNCAPPED, ROWS15);
    selectAll(host);
    expect(Array.from(host.querySelectorAll<HTMLInputElement>(".figure-series-option input")).some((b) => b.disabled)).toBe(false);
    expect(host.querySelector(".figure-series-cap")!.textContent).toBe("");
    expect(resolveSeriesPicker(UNCAPPED, ROWS15, { controls: { states: FIFTEEN } })!.picks).toEqual(FIFTEEN);
  });

  it("Clear on a stacked chart, vertical and horizontal, prints no net or value labels, live and in the export", () => {
    // A stack with a negative series (net dots) and one all-positive (net text), each with value labels.
    const neg = ROWS.map((r) => (r.series === "Alaska" ? { ...r, value: String(-Number(r.value)) } : r)) as unknown as TidyRow[];
    for (const orientation of [undefined, "horizontal"]) {
      for (const rows of [ROWS, neg]) {
        const spec = {
          ...SPEC, chartType: "stacked", xAxisType: "categorical", valueLabels: { show: true },
          ...(orientation ? { orientation } : {}),
        } as unknown as ChartSpec;
        const label = `${orientation ?? "vertical"} ${rows === neg ? "negative" : "positive"}`;
        const full = buildExportSvg(spec, rows);
        const empty = buildExportSvg(spec, rows, { view: { controls: { states: [] } } });
        expect(full.querySelectorAll("[data-series]").length, label).toBeGreaterThan(0);
        // The plot's texts must be those of the same chart drawn with no labels on the same value
        // axis: its axes' alone, no net or value label (a blank stack nets to 0, which a net text
        // would print, the negative stack included).
        const plotTexts = (root: Element): string[] =>
          Array.from(plotSvgs(root)[0]!.querySelectorAll("text"))
            .filter((x) => !x.classList.contains("figure-empty-message"))
            .map((x) => x.textContent ?? "");
        const p = plotSvgs(full)[0]!;
        const [lo, hi] = (orientation ? p.scale("x")! : p.scale("y")!).domain as number[];
        const unlabelled = { ...spec, valueLabels: { show: false }, barStack: { netDisplay: "none" }, yAxisPolicy: { min: lo, max: hi } } as unknown as ChartSpec;
        const axes = plotTexts(buildExportSvg(unlabelled, rows));
        if (rows === ROWS) expect(plotTexts(full).length, label).toBeGreaterThan(axes.length);
        expect(plotTexts(empty), label).toEqual(axes);
        expect(emptyMessage(empty), label).toBe("Pick series to show");
        const { host } = mount(spec, rows);
        clearPicks(host);
        // Live, the plot svg holds no tick labels of the value axis: none of its texts is a number.
        expect(plotTexts(canvas(host)).filter((x) => /^-?\d/.test(x) && !axes.includes(x)), label).toEqual([]);
        expect(plotTexts(canvas(host)).filter((x) => x === "0").length, label).toBeLessThanOrEqual(axes.filter((x) => x === "0").length);
        expect(host.querySelectorAll(".tbl-legend-item"), label).toHaveLength(0);
      }
    }
  });

  it("Download data after Clear serves the header line alone", async () => {
    const { host } = mount(SPEC);
    clearPicks(host);
    const blobs: Blob[] = [];
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = ((b: Blob) => { blobs.push(b); return "blob:x"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    try {
      host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
      toggle(host, "Georgia");
      host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    }
    const [cleared, picked] = await Promise.all(blobs.map((b) => b.text()));
    expect(cleared).toBe("time,series,value\n");
    expect(picked).toBe(rowsToCsv(ROWS.filter((r) => r.series === "Georgia")));
  });

  it("the header line after Clear quotes a column name holding a line break, a comma or a quote", async () => {
    const rows = ROWS.map((r) => ({ ...r, "long\nname": "x", 'a,"b': "y" })) as unknown as TidyRow[];
    const { host } = mount(SPEC, rows);
    clearPicks(host);
    const blobs: Blob[] = [];
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = ((b: Blob) => { blobs.push(b); return "blob:x"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    try {
      host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    }
    const cleared = await blobs[0]!.text();
    expect(cleared).toBe('time,series,value,"long\nname","a,""b"\n');
    // The same header rowsToCsv writes above the data lines.
    expect(rowsToCsv(rows).startsWith(cleared)).toBe(true);
  });

  it("Clear on a small-multiples figure: every pane draws its message and no line, and the legend keys no series", () => {
    const rows = ROWS.flatMap((r) => ["North", "South"].map((panel) => ({ ...r, panel }))) as unknown as TidyRow[];
    const sm = { ...SPEC, columns: { facet: "panel" }, small_multiples: { facet: "panel" } } as unknown as ChartSpec;
    const full = buildExportSvg(sm, rows);
    expect(linePaths(full).length).toBeGreaterThan(0);
    expect(full.textContent).toContain("Alaska");
    const empty = buildExportSvg(sm, rows, { view: { controls: { states: [] } } });
    expect(linePaths(empty)).toHaveLength(0);
    expect(plotSvgs(empty).map(yDomain)).toEqual(plotSvgs(full).map(yDomain));
    expect(empty.querySelectorAll(".figure-empty-message")).toHaveLength(2);
    expect(empty.textContent).not.toContain("Alaska");
  });

  it("with picks hidden by a menu, unchecking the last box drawn leaves no picks at all", () => {
    const rows = [
      ...ROWS.map((r) => ({ ...r, measure: "returns" })),
      ...ROWS.filter((r) => r.series !== "Alaska").map((r) => ({ ...r, measure: "income" })),
    ] as unknown as TidyRow[];
    const spec = {
      ...SPEC,
      controls: [
        { kind: "menu", id: "measure", label: "Measure", column: "measure", options: [{ id: "returns", label: "Returns" }, { id: "income", label: "Income" }] },
        { ...SPEC.controls![0]!, default: ["Alabama", "Alaska"] },
      ],
    } as unknown as ChartSpec;
    const { host } = mount(spec, rows);
    const menu = host.querySelector<HTMLElement>('.figure-control[data-control="measure"] .inline-select-wrap')!;
    menu.querySelector<HTMLButtonElement>(".inline-select")!.click();
    menu.querySelector<HTMLElement>('li[data-id="income"]')!.click();
    expect(Object.keys(strokes(canvas(host)))).toEqual(["Alabama"]);
    toggle(host, "Alabama");
    expect(downloadedView(host).controls!.states).toEqual([]);
    expect(strokes(canvas(host))).toEqual({});
    expect(emptyMessage(canvas(host))).toBe("Pick series to show");
  });

  it("a series picker is refused on a timeline or a treemap, which have no empty plot to draw", () => {
    for (const chartType of ["timeline", "treemap"]) {
      expect(validateControls({ ...SPEC, chartType } as ChartSpec)).toContain(
        `controls[0]: a "series" control is not supported on chartType "${chartType}"`,
      );
    }
    expect(validateControls(SPEC)).toEqual([]);
  });

  it("a spec without a picker draws no empty message, and applyControls leaves it as it was", () => {
    const plain = { chartType: "line", title: "T", xAxisType: "temporal", data: "d.csv" } as unknown as ChartSpec;
    expect(emptyMessage(buildExportSvg(plain, ROWS))).toBeNull();
    const out = applyControls(plain, ROWS, { controls: { states: [] } });
    expect(out.spec).toBe(plain);
    expect(out.rows).toBe(ROWS);
  });
});
