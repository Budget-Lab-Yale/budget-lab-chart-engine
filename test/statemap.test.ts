// @vitest-environment jsdom
// chartType: statemap, tile layout: validation, the tiles (keys, fills, no data), the live card
// (legend, year selector, hover, keyboard, events and hooks), the PNG export, and the CONFIG-SPEC
// sentences the map backs.
import { describe, it, expect, afterEach } from "vitest";
import { validateSpec, validateChart } from "../src/spec/validate";
import { renderChart, renderFigure } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { renderStatemap, statemapModel, SM_GEOM, NO_DATA_DASH } from "../src/engine/marks/statemap";
import { statemapNeighbour } from "../src/engine/statemap-hover";
import { buildColorScale } from "../src/engine/color-scale";
import { scaleLegendLabels } from "../src/engine/scale-legend";
import { US_STATES } from "../src/engine/us-states";
import { STATEMAP_NOT_A_PANE } from "../src/engine/pane";
import { formatValue } from "../src/engine/live/hover-options";
import type { ChartSpec } from "../src/spec/types";
import type { HoverCtx, TooltipHookCtx } from "../src/spec/hooks";
import { NO_DATA_DASH as LEGEND_DASH } from "../src/engine/scale-legend";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

// Data Book-shaped: "Returns filed by state", two filing years, one row per state and year, with
// Maryland and DC filed together in 2022 (Maryland's cell carries both, DC's is blank with a note).
const value2022 = (i: number): number => 250_000 + i * 97_331;
const value2023 = (i: number): number => 260_000 + ((i * 7919) % 51) * 211_009;
const RETURNS: TidyRow[] = US_STATES.flatMap((s, i) => [
  {
    year: "2022", state: s.name,
    value: s.abbr === "DC" ? "" : String(value2022(i)),
    note: s.abbr === "DC" ? "Combined with Maryland in 2022." : s.abbr === "MD" ? "Includes the District of Columbia." : "",
  },
  { year: "2023", state: s.name, value: String(value2023(i)), note: "" },
]) as unknown as TidyRow[];

const MAP: ChartSpec = {
  chartType: "statemap",
  title: "Returns filed by state, {year}",
  title_selectors: { year: { column: "year", options: [{ id: "2022" }, { id: "2023" }], default: "2023" } },
  subtitle: "Number of individual income tax returns",
  source: "IRS Statistics of Income, Data Book Table 5",
  note: "Returns filed during the fiscal year.",
  data: "returns.csv",
  map: { columns: { state: "state", value: "value", note: "note" } },
} as unknown as ChartSpec;

/** One year's rows. */
const year = (y: string): TidyRow[] => RETURNS.filter((r) => r.year === y);
const states = (svg: SVGSVGElement) => [...svg.querySelectorAll<SVGGElement>("g.statemap-state")];
const tileOf = (svg: SVGSVGElement, abbr: string) =>
  svg.querySelector<SVGRectElement>(`g.statemap-state[data-state="${abbr}"] rect.statemap-tile`)!;
const fills = (svg: SVGSVGElement): Record<string, string> =>
  Object.fromEntries(states(svg).map((g) => [g.getAttribute("data-state"), g.querySelector("rect")!.getAttribute("fill")]));

/** A one-year spec with no selector. */
const PLAIN: ChartSpec = { ...MAP, title: "Returns filed by state", title_selectors: undefined } as ChartSpec;

function mount(spec: ChartSpec, rows: TidyRow[], extra: Record<string, unknown> = {}): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mountChart(host, { spec, rows, width: 720, ...extra });
  return host;
}
const liveSvg = (host: HTMLElement) => host.querySelector<SVGSVGElement>(".figure-canvas svg.tbl-statemap")!;
const legendLabels = (host: HTMLElement) =>
  [...host.querySelectorAll(".figure-legend-slot [data-scale-label]")].map((e) => e.textContent);
const tip = () => document.body.querySelector<HTMLElement>(".tbl-tooltip");
const cardShown = () => tip()?.style.opacity === "1";
const enter = (g: Element) => g.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
const leave = (g: Element) => g.dispatchEvent(new PointerEvent("pointerleave", { clientX: 10, clientY: 10, bubbles: true }));

describe("statemap validation", () => {
  it("a statemap and its data validate with no xAxisType, and the data needs no x column", () => {
    expect(validateChart(MAP, RETURNS)).toEqual({ valid: true, errors: [] });
  });

  it("map, color_scale and a menu option's patch.color_scale are errors on any other chart type", () => {
    const line = { chartType: "line", title: "T", xAxisType: "numeric", data: "d.csv" } as ChartSpec;
    expect(validateSpec({ ...line, map: { layout: "tiles" } }).errors).toEqual([`the map block is only valid on chartType "statemap"`]);
    expect(validateSpec({ ...line, color_scale: { hue: "green" } }).errors).toEqual([`color_scale is only valid on chartType "statemap"`]);
    const menu = { kind: "menu", id: "m", label: "M", options: [{ id: "a", label: "A" }, { id: "b", label: "B", patch: { color_scale: { hue: "green" } } }] };
    expect(validateSpec({ ...line, controls: [menu] } as ChartSpec).errors)
      .toContain(`controls[0].options[1].patch.color_scale is only valid on chartType "statemap"`);
    // On a statemap all three are accepted.
    expect(validateSpec({ ...PLAIN, color_scale: { hue: "green" }, controls: [menu] } as ChartSpec).errors).toEqual([]);
  });

  it("a statemap rejects every field it does not read, and every chrome key but tooltip and logo", () => {
    expect(validateSpec({ ...PLAIN, series_order: ["a"], annotations: { yAxis: [{ y: 1 }] }, chrome: { tooltip: false, logo: false, valuePills: false } } as ChartSpec).errors)
      .toEqual(expect.arrayContaining([
        `series_order is not supported on chartType "statemap"`,
        `annotations is not supported on chartType "statemap"`,
        `chrome.valuePills is not supported on chartType "statemap"`,
      ]));
    const read = {
      ...PLAIN, xAxisType: "categorical", tags: ["x"], legend: false, color_scale: {}, value_prefix: "$", value_suffix: "",
      thousands_separator: true, tooltip_decimals: 0, tooltip_value_words: true, tooltip_text_column: "c", chrome: { tooltip: true, logo: true },
    } as ChartSpec;
    expect(validateSpec(read).errors).toEqual([]);
  });

  it("the statemap gate reports first and alone: x_ticks on a statemap names the field, not an x-axis rule", () => {
    expect(validateSpec({ ...PLAIN, x_ticks: [2000, 2010] } as ChartSpec)).toEqual({
      valid: false, errors: [`x_ticks is not supported on chartType "statemap"`],
    });
  });

  it("a statemap takes menu controls only, and value_format.decimals only", () => {
    const controls = [
      { kind: "menu", id: "units", label: "Units", options: [{ id: "a", label: "A" }] },
      { kind: "series", id: "picks", label: "Series", default: ["A"] },
      { kind: "range", id: "years", label: "Years" },
    ];
    expect(validateSpec({ ...PLAIN, controls } as ChartSpec).errors).toEqual([
      `controls[1]: a "series" control is not supported on chartType "statemap" (only "menu")`,
      `controls[2]: a "range" control is not supported on chartType "statemap" (only "menu")`,
    ]);
    expect(validateSpec({ ...PLAIN, value_format: { decimals: 1 } } as ChartSpec).errors).toEqual([]);
    expect(validateSpec({ ...PLAIN, value_format: { decimals: 1, prefix: "$", suffix: "%" } } as ChartSpec).errors).toEqual([
      `value_format.prefix is not supported on chartType "statemap": use value_prefix`,
      `value_format.suffix is not supported on chartType "statemap": use value_suffix`,
    ]);
  });

  it("a menu option's patch.value_format.prefix / .suffix is rejected on a statemap; .decimals is accepted", () => {
    const menu = (patch: unknown) =>
      ({ ...PLAIN, controls: [{ kind: "menu", id: "units", label: "Units", options: [{ id: "a", label: "A" }, { id: "b", label: "B", patch }] }] }) as ChartSpec;
    expect(validateSpec(menu({ value_format: { decimals: 1 } })).errors).toEqual([]);
    expect(validateSpec(menu({ value_format: { decimals: 1, prefix: "$", suffix: "%" } })).errors).toEqual([
      `controls[0].options[1].patch.value_format.prefix is not supported on chartType "statemap": use value_prefix`,
      `controls[0].options[1].patch.value_format.suffix is not supported on chartType "statemap": use value_suffix`,
    ]);
  });

  it("map.labels: at most 3, and a label's state must name a state", () => {
    const labels = (l: unknown[]) => validateSpec({ ...PLAIN, map: { labels: l } } as ChartSpec).errors;
    expect(labels([{ pick: "highest" }, { pick: "lowest" }, { pick: "highest" }, { pick: "lowest" }]).join("\n")).toMatch(/must NOT have more than 3 items/);
    expect(labels([{ state: "dc", text: "Capital" }, { state: "06", text: "CA" }, { state: "New York", text: "NY" }])).toEqual([]);
    expect(labels([{ pick: "highest" }, { state: "Puerto Rico", text: "PR" }])).toEqual([
      `map.labels[1].state "Puerto Rico" matches no state — name one of the 50 states or DC by its name, abbreviation or FIPS code`,
    ]);
  });

  it("the state, value and note columns must exist", () => {
    const rows = [{ state: "CA", amount: "1" }] as unknown as TidyRow[];
    const errors = validateChart({ ...PLAIN, map: { columns: { note: "footnote" } } } as ChartSpec, rows).errors;
    expect(errors).toEqual([
      `config/data mismatch: map.columns.value is "value" but no such column exists (columns: ["amount","state"])`,
      `config/data mismatch: map.columns.note is "footnote" but no such column exists (columns: ["amount","state"])`,
    ]);
    expect(validateChart({ ...PLAIN, map: { columns: { value: "amount" } } } as ChartSpec, rows).errors).toEqual([]);
  });

  it("tooltip_text_column must exist on a statemap too", () => {
    expect(validateChart({ ...MAP, tooltip_text_column: "cell" } as ChartSpec, RETURNS).errors).toEqual([
      `config/data mismatch: tooltip_text_column is "cell" but no such column exists (columns: ["note","state","value","year"])`,
    ]);
  });

  it("two rows naming one state in what one selection draws are an error; one per year is not", () => {
    expect(validateChart(MAP, RETURNS).valid).toBe(true);
    const dup = [...RETURNS, { year: "2023", state: "dc", value: "5", note: "" }] as unknown as TidyRow[];
    expect(validateChart(MAP, dup).errors).toEqual([
      `rows 18 and 103 both name District of Columbia ("District of Columbia", "dc") under year "2023" — a map draws one row per state`,
    ]);
    // Without a selector every row is drawn at once.
    expect(validateChart(PLAIN, RETURNS).errors[0]).toMatch(/^rows 1 and 2 both name Alabama/);
  });

  it("a menu with a column checks duplicates per option, by its column_value or id", () => {
    const rows = RETURNS.filter((r) => r.year === "2023").flatMap((r) => [
      { ...r, units: "count" }, { ...r, units: "share", value: "1" },
    ]) as unknown as TidyRow[];
    const menu = { kind: "menu", id: "show", label: "Show", column: "units", options: [{ id: "count", label: "Count" }, { id: "pct", label: "Share", column_value: "share" }] };
    expect(validateChart({ ...PLAIN, controls: [menu] } as ChartSpec, rows).errors).toEqual([]);
    // Without the menu every state has two rows.
    expect(validateChart(PLAIN, rows).errors[0]).toMatch(/^rows 1 and 2 both name Alabama/);
    const dup = [...rows, { year: "2023", state: "TX", value: "9", note: "", units: "share" }] as unknown as TidyRow[];
    expect(validateChart({ ...PLAIN, controls: [menu] } as ChartSpec, dup).errors).toEqual([
      `rows 88 and 103 both name Texas ("Texas", "TX") under show "share" — a map draws one row per state`,
    ]);
  });

  it("a filtering selector's options must match the data", () => {
    const spec = { ...MAP, title_selectors: { year: { column: "year", options: [{ id: "2022" }, { id: "2021" }] } } } as ChartSpec;
    expect(validateChart(spec, RETURNS).errors).toEqual([
      `title_selectors.year: option "2021" matches no row — no "year" cell equals it (exact match, case- and whitespace-sensitive)`,
    ]);
  });
});

describe("statemap tiles", () => {
  it("51 states, one tile and abbreviation each, 40px tiles 2px apart at full width", () => {
    const svg = renderStatemap(PLAIN, year("2023"), { width: 720, medium: "html" });
    expect(states(svg)).toHaveLength(51);
    expect(new Set(states(svg).map((g) => g.getAttribute("data-state")))).toEqual(new Set(US_STATES.map((s) => s.abbr)));
    const wa = tileOf(svg, "WA");
    const id = tileOf(svg, "ID");
    expect(Number(wa.getAttribute("width"))).toBe(SM_GEOM.tile);
    expect(Number(id.getAttribute("x")) - Number(wa.getAttribute("x"))).toBe(SM_GEOM.tile + SM_GEOM.gap);
    expect(svg.querySelector('g[data-state="CA"] text')!.textContent).toBe("CA");
  });

  it("a chart wider than the grid centres it; a state key may be a FIPS code without its zero or \"Washington, D.C.\"", () => {
    const svg = renderStatemap(PLAIN, [{ state: "6", value: "1" }, { state: "Washington, D.C.", value: "2" }] as unknown as TidyRow[], { width: 720, medium: "html" });
    expect(Number(tileOf(svg, "CA").getAttribute("x"))).toBe((720 - 502) / 2 + 42);
    expect(tileOf(svg, "CA").getAttribute("stroke")).toBeNull();
    expect(tileOf(svg, "DC").getAttribute("stroke")).toBeNull();
  });

  it("a narrow chart scales the grid down to its width", () => {
    const svg = renderStatemap(PLAIN, year("2023"), { width: 251, medium: "html" });
    expect(Number(tileOf(svg, "WA").getAttribute("width"))).toBe(20);
    expect(Number(svg.getAttribute("height"))).toBe(167);
  });

  it("each state is a focusable img with its aria-label live, and plain in the export's medium", () => {
    const live = renderStatemap({ ...PLAIN, value_prefix: "$", tooltip_value_words: true } as ChartSpec,
      [{ state: "California", value: "1200000000" }] as unknown as TidyRow[], { width: 720, medium: "html" });
    const ca = live.querySelector('g[data-state="CA"]')!;
    expect(ca.getAttribute("tabindex")).toBe("0");
    expect(ca.getAttribute("role")).toBe("img");
    expect(ca.getAttribute("aria-label")).toBe("California: $1.2 billion");
    const out = renderStatemap(PLAIN, year("2023"), { width: 720, medium: "svg" });
    expect(out.querySelector("[tabindex],[role]")).toBeNull();
  });

  it("Review Focus 1: DC from each key form; Puerto Rico and United States draw nothing and set no break", () => {
    const base = year("2023").filter((r) => r.state !== "District of Columbia");
    const dcValue = "777777";
    const expected = buildColorScale({}, [...base.map((r) => Number(r.value)), 777777]);
    for (const key of ["District of Columbia", "DC", "dc", "11"]) {
      const rows = [
        ...base,
        { state: key, value: dcValue },
        { state: "Puerto Rico", value: "999999999" },
        { state: "United States", value: "1" },
      ] as unknown as TidyRow[];
      const model = statemapModel(PLAIN, rows);
      expect(model.scale.breaks, key).toEqual(expected.breaks);
      const svg = renderStatemap(PLAIN, rows, { width: 720, medium: "html" });
      expect(states(svg), key).toHaveLength(51);
      expect(tileOf(svg, "DC").getAttribute("fill"), key).toBe(expected.color(777777)!.fill);
      expect(svg.querySelector('g[data-state="DC"]')!.getAttribute("aria-label"), key).toBe("District of Columbia: 777777.00");
      expect(svg.querySelector('[data-state="PR"], [data-state="US"]')).toBeNull();
    }
  });

  it("fills follow the quantile scale over the values drawn (CONFIG-SPEC: the scale is used by chartType: statemap)", () => {
    const rows = year("2023");
    const scale = buildColorScale({}, rows.map((r) => Number(r.value)));
    expect(scale.breaks).toHaveLength(4);
    const svg = renderStatemap(PLAIN, rows, { width: 720, medium: "html" });
    const byName = new Map(US_STATES.map((s) => [s.name, s.abbr]));
    for (const r of rows) {
      const abbr = byName.get(r.state as string)!;
      const t = tileOf(svg, abbr);
      expect(t.getAttribute("fill"), abbr).toBe(scale.color(Number(r.value))!.fill);
      expect(svg.querySelector(`g[data-state="${abbr}"] text`)!.getAttribute("fill"), abbr).toBe(scale.color(Number(r.value))!.ink);
      expect(t.getAttribute("stroke")).toBeNull();
    }
    // Five classes, each a fifth of the states (10 or 11).
    const counts = new Map<string, number>();
    for (const f of Object.values(fills(svg))) counts.set(f, (counts.get(f) ?? 0) + 1);
    expect([...counts.values()].sort()).toEqual([10, 10, 10, 10, 11]);
  });

  it("map.color_scale wins over the top-level color_scale", () => {
    const rows = year("2023");
    const values = rows.map((r) => Number(r.value));
    const top = renderStatemap({ ...PLAIN, color_scale: { hue: "green", classes: 3 } } as ChartSpec, rows, { width: 720, medium: "html" });
    const both = renderStatemap({ ...PLAIN, color_scale: { hue: "green", classes: 3 }, map: { color_scale: { hue: "red", classes: 4 } } } as ChartSpec, rows, { width: 720, medium: "html" });
    const green = buildColorScale({ hue: "green", classes: 3 }, values);
    const red = buildColorScale({ hue: "red", classes: 4 }, values);
    expect(tileOf(top, "TX").getAttribute("fill")).toBe(green.color(Number(rows.find((r) => r.state === "Texas")!.value))!.fill);
    expect(tileOf(both, "TX").getAttribute("fill")).toBe(red.color(Number(rows.find((r) => r.state === "Texas")!.value))!.fill);
  });

  it("no row, a blank value and a non-numeric value draw the no-data style, dashed (CONFIG-SPEC: No value)", () => {
    const rows = [
      ...year("2023").filter((r) => !["Texas", "Ohio", "Utah"].includes(r.state as string)),
      { year: "2023", state: "Texas", value: "", note: "" },
      { year: "2023", state: "Ohio", value: "(D)", note: "Not shown to avoid disclosure." },
    ] as unknown as TidyRow[];
    const svg = renderStatemap(PLAIN, rows, { width: 720, medium: "html" });
    expect(NO_DATA_DASH).toBe(LEGEND_DASH);
    for (const abbr of ["TX", "OH", "UT"]) {
      const t = tileOf(svg, abbr);
      expect(t.getAttribute("fill"), abbr).toBe("#F6F7F9");
      expect(t.getAttribute("stroke"), abbr).toBe("#767676");
      expect(t.getAttribute("stroke-dasharray"), abbr).toBe(NO_DATA_DASH);
    }
    // Not counted toward the breaks.
    const drawn = rows.map((r) => Number(r.value)).filter((v) => Number.isFinite(v) && v !== 0);
    expect(statemapModel(PLAIN, rows).scale.breaks).toEqual(buildColorScale({}, drawn).breaks);
    expect(svg.querySelector('g[data-state="OH"]')!.getAttribute("aria-label")).toBe("Ohio: No data. Not shown to avoid disclosure.");
  });

  it("renderChart and renderFigure refuse a statemap with a pointed message", () => {
    expect(() => renderChart(PLAIN, year("2023"))).toThrow(STATEMAP_NOT_A_PANE);
    expect(() => renderFigure(PLAIN, year("2023"))).toThrow(STATEMAP_NOT_A_PANE);
    // It names the exported entry points (CONFIG-SPEC: mount with mountChart, export with
    // buildExportSvg), not the unexported renderStatemap.
    expect(STATEMAP_NOT_A_PANE).toBe(
      'chartType "statemap" is not drawn by renderChart or renderFigure: mount it with mountChart, and export it with buildExportSvg',
    );
  });
});

describe("statemap live card", () => {
  it("draws the card chrome, the map and its legend; a year with a no-data state adds the no-data swatch", () => {
    const host = mount(MAP, RETURNS);
    const card = host.querySelector(".figure-card")!;
    expect(card.classList.contains("chart-statemap")).toBe(true);
    expect(card.className).not.toMatch(/x-undefined/);
    expect(card.querySelector(".figure-subtitle")!.textContent).toBe(MAP.subtitle);
    expect(card.querySelector(".figure-meta")!.textContent).toContain("IRS Statistics of Income");
    expect(states(liveSvg(host))).toHaveLength(51);
    // 2023 (the default) has a value for every state: five swatches, no no-data swatch.
    expect(host.querySelectorAll(".figure-legend-slot [data-scale-swatch]")).toHaveLength(5);
    expect(host.querySelector(".figure-legend-slot [data-scale-nodata]")).toBeNull();
    const model = statemapModel(MAP, year("2023"));
    expect(legendLabels(host)).toEqual(scaleLegendLabels(model.scale, model.legendFormat));
  });

  it("legend numbers are whole, with the affixes, and grouped under thousands_separator", () => {
    const host = mount({ ...MAP, value_prefix: "$", thousands_separator: true } as ChartSpec, RETURNS);
    const labels = legendLabels(host);
    expect(labels).toHaveLength(5);
    for (const l of labels) expect(l).toMatch(/^(Under \$[\d,]+|\$[\d,]+ – \$[\d,]+|\$[\d,]+ and over)$/);
    expect(labels.join(" ")).toContain(",");
  });

  it("value_format.decimals sets the legend's places, live and in the export", () => {
    const spec = { ...MAP, value_format: { decimals: 1 } } as ChartSpec;
    const host = mount(spec, RETURNS);
    const labels = legendLabels(host);
    for (const l of labels) expect(l).toMatch(/^(Under \d+\.\d|\d+\.\d – \d+\.\d|\d+\.\d and over)$/);
    const model = statemapModel(spec, year("2023"));
    expect(labels).toEqual(scaleLegendLabels(model.scale, model.legendFormat, { decimals: 1 }));
    expect([...buildExportSvg(spec, RETURNS).querySelectorAll("g.tbl-scale-legend > text")].map((t) => t.textContent)).toEqual(labels);
  });

  it("legend: false draws no legend, live or in the export", () => {
    const spec = { ...MAP, legend: false } as ChartSpec;
    const host = mount(spec, RETURNS, { selections: { year: "2022" } });
    expect(host.querySelector(".figure-legend-slot")!.children).toHaveLength(0);
    expect(buildExportSvg(spec, RETURNS, { selections: { year: "2022" } }).querySelector("g.tbl-scale-legend")).toBeNull();
  });

  it("MountOptions.height and cardHeight do not size the map: its height follows its width", () => {
    const host = mount(MAP, RETURNS, { height: 900 });
    expect(liveSvg(host).getAttribute("height")).toBe("334");
    const fitted = mount(MAP, RETURNS, { cardHeight: 300 });
    expect(liveSvg(fitted).getAttribute("height")).toBe("334");
  });

  it("the card has the Data and Image buttons", () => {
    const host = mount(MAP, RETURNS);
    expect(host.querySelectorAll(".figure-downloads button")).toHaveLength(2);
  });

  it("the year selector redraws the map and the legend from that year's rows (breaks move)", () => {
    const host = mount(MAP, RETURNS);
    const before = legendLabels(host);
    const fills2023 = fills(liveSvg(host));
    host.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="2022"]')!.click();
    const after = legendLabels(host);
    expect(after).not.toEqual(before);
    const model = statemapModel(MAP, year("2022"));
    expect(after).toEqual([...scaleLegendLabels(model.scale, model.legendFormat), "No data"]);
    expect(fills(liveSvg(host))).not.toEqual(fills2023);
    expect(tileOf(liveSvg(host), "DC").getAttribute("stroke-dasharray")).toBe(NO_DATA_DASH);
  });

  it("hover card: the state's name, its value with affixes in words, its note; leaving hides it", () => {
    const spec = { ...MAP, value_prefix: "$", tooltip_value_words: true } as ChartSpec;
    const rows = RETURNS.map((r) => (r.state === "California" && r.year === "2023" ? { ...r, value: "641732000000", note: "Largest state." } : r)) as TidyRow[];
    const host = mount(spec, rows);
    const ca = liveSvg(host).querySelector('g[data-state="CA"]')!;
    enter(ca);
    expect(cardShown()).toBe(true);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("California");
    expect(tip()!.querySelector(".tbl-tooltip-value")!.textContent).toBe("$641.7 billion");
    expect(tip()!.querySelector(".tbl-tooltip-note")!.textContent).toBe("Largest state.");
    expect(liveSvg(host).querySelector("rect.statemap-ring")).not.toBeNull();
    leave(ca);
    expect(cardShown()).toBe(false);
    expect(liveSvg(host).querySelector("rect.statemap-ring")).toBeNull();
  });

  it("hover values and tile labels group thousands under thousands_separator", () => {
    const host = mount({ ...MAP, value_prefix: "$", thousands_separator: true, tooltip_decimals: 0 } as ChartSpec, RETURNS);
    const tx = US_STATES.findIndex((s) => s.abbr === "TX");
    const want = `$${value2023(tx).toLocaleString("en-US")}`;
    expect(want).toContain(",");
    const g = liveSvg(host).querySelector('g[data-state="TX"]')!;
    expect(g.getAttribute("aria-label")).toBe(`Texas: ${want}`);
    enter(g);
    expect(tip()!.querySelector(".tbl-tooltip-value")!.textContent).toBe(want);
  });

  it("the map's label is the title as shown, and follows the year selector", () => {
    const host = mount(MAP, RETURNS);
    expect(liveSvg(host).getAttribute("aria-label")).toBe("Returns filed by state, 2023");
    host.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="2022"]')!.click();
    expect(liveSvg(host).getAttribute("aria-label")).toBe("Returns filed by state, 2022");
    expect(buildExportSvg(MAP, RETURNS, { selections: { year: "2022" } }).querySelector("svg.tbl-statemap")!.getAttribute("aria-label"))
      .toBe("Returns filed by state, 2022");
  });

  it("hover on a no-data state shows No data and its note", () => {
    const host = mount(MAP, RETURNS, { selections: { year: "2022" } });
    enter(liveSvg(host).querySelector('g[data-state="DC"]')!);
    expect(tip()!.querySelector(".tbl-tooltip-value")!.textContent).toBe("No data");
    expect(tip()!.querySelector(".tbl-tooltip-note")!.textContent).toBe("Combined with Maryland in 2022.");
  });

  it("tooltip_text_column's cell replaces the value line; a blank cell keeps the value", () => {
    const rows = RETURNS.map((r) => ({ ...r, cell: r.state === "Texas" ? "15.1 million returns" : "" })) as unknown as TidyRow[];
    const host = mount({ ...MAP, tooltip_text_column: "cell", tooltip_decimals: 0 } as ChartSpec, rows);
    enter(liveSvg(host).querySelector('g[data-state="TX"]')!);
    expect(tip()!.querySelector(".tbl-tooltip-value")!.textContent).toBe("15.1 million returns");
    expect(liveSvg(host).querySelector('g[data-state="TX"]')!.getAttribute("aria-label")).toBe("Texas: 15.1 million returns");
    enter(liveSvg(host).querySelector('g[data-state="OH"]')!);
    const oh = US_STATES.findIndex((s) => s.abbr === "OH");
    expect(tip()!.querySelector(".tbl-tooltip-value")!.textContent).toBe(formatValue(value2023(oh), { prefix: "", suffix: "" }, 0));
  });

  it("a state with no value shows No data, whatever its tooltip_text_column cell", () => {
    const rows = [{ state: "Ohio", value: "", cell: "Withheld" }] as unknown as TidyRow[];
    const svg = renderStatemap({ ...PLAIN, tooltip_text_column: "cell" } as ChartSpec, rows, { width: 720, medium: "html" });
    expect(svg.querySelector('g[data-state="OH"]')!.getAttribute("aria-label")).toBe("Ohio: No data");
  });

  it("chrome.tooltip: false draws no card, and onHover still reports", () => {
    const seen: Array<HoverCtx | null> = [];
    const host = mount({ ...MAP, chrome: { tooltip: false } } as ChartSpec, RETURNS, { onHover: (c: HoverCtx | null) => seen.push(c) });
    const g = liveSvg(host).querySelector('g[data-state="NY"]')!;
    enter(g);
    expect(cardShown()).toBe(false);
    const ny = US_STATES.findIndex((s) => s.abbr === "NY");
    expect(seen).toEqual([{ kind: "statemap", state: "NY", value: value2023(ny) }]);
    leave(g);
    expect(seen.at(-1)).toBeNull();
  });

  it("hooks.tooltip and hooks.tooltipHeader run on the card", () => {
    const ctxs: TooltipHookCtx[] = [];
    const host = mount(MAP, RETURNS, {
      selections: { year: "2022" },
      hooks: {
        tooltipHeader: (c: { rendered: string }) => `${c.rendered} (FY)`,
        tooltip: (c: TooltipHookCtx) => { ctxs.push(c); return `<i>${c.rendered.length > 0 ? "mine" : ""}</i>`; },
      },
    });
    enter(liveSvg(host).querySelector('g[data-state="AL"]')!);
    expect(tip()!.innerHTML).toBe("<i>mine</i>");
    expect(ctxs[0]).toMatchObject({ kind: "statemap", category: "AL", series: [""], values: { "": value2022(0) } });
    expect(ctxs[0]!.rendered).toContain("Alabama (FY)");
    enter(liveSvg(host).querySelector('g[data-state="DC"]')!);
    expect(ctxs[1]).toMatchObject({ kind: "statemap", category: "DC", series: [], values: {} });
  });

  it("arrow keys move focus between neighbouring tiles, and focus shows the card", () => {
    const host = mount(MAP, RETURNS);
    const svg = liveSvg(host);
    const wa = svg.querySelector<SVGGElement>('g[data-state="WA"]')!;
    wa.focus();
    expect(document.activeElement).toBe(wa);
    expect(cardShown()).toBe(true);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("Washington");
    wa.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement?.getAttribute("data-state")).toBe("ID");
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("Idaho");
    (document.activeElement as SVGGElement).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement?.getAttribute("data-state")).toBe("NV");
    (document.activeElement as SVGGElement).blur();
    expect(cardShown()).toBe(false);
  });

  it("pointer and keyboard focus: the pointed state wins, and leaving it shows the focused one again", () => {
    const seen: Array<HoverCtx | null> = [];
    const host = mount(MAP, RETURNS, { onHover: (c: HoverCtx | null) => seen.push(c) });
    const svg = liveSvg(host);
    const wa = svg.querySelector<SVGGElement>('g[data-state="WA"]')!;
    const or = svg.querySelector<SVGGElement>('g[data-state="OR"]')!;
    const ringAt = () => svg.querySelectorAll("rect.statemap-ring").length === 1
      ? Number(svg.querySelector("rect.statemap-ring")!.getAttribute("x")) - 1 : null;
    wa.focus(); // Tab: no pointer press
    enter(or);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("Oregon");
    expect(ringAt()).toBe(Number(tileOf(svg, "OR").getAttribute("x")));
    leave(or);
    expect(cardShown()).toBe(true);
    expect(tip()!.querySelector(".tbl-tooltip-head")!.textContent).toBe("Washington");
    expect(ringAt()).toBe(Number(tileOf(svg, "WA").getAttribute("x")));
    expect(seen.map((c) => c?.kind === "statemap" ? c.state : null)).toEqual(["WA", "OR", "WA"]);
    wa.blur();
    expect(cardShown()).toBe(false);
    expect(seen.at(-1)).toBeNull();
  });

  it("a clicked state does not keep the card once the pointer leaves", () => {
    const seen: Array<HoverCtx | null> = [];
    const host = mount(MAP, RETURNS, { onHover: (c: HoverCtx | null) => seen.push(c) });
    const svg = liveSvg(host);
    const ca = svg.querySelector<SVGGElement>('g[data-state="CA"]')!;
    enter(ca);
    ca.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    ca.focus();
    ca.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(document.activeElement).toBe(ca);
    leave(ca);
    expect(cardShown()).toBe(false);
    expect(svg.querySelector("rect.statemap-ring")).toBeNull();
    expect(seen.at(-1)).toBeNull();
    // An arrow key from the clicked state is keyboard focus: its neighbour holds the card.
    ca.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement?.getAttribute("data-state")).toBe("UT");
    expect(cardShown()).toBe(true);
    expect(seen.at(-1)).toMatchObject({ kind: "statemap", state: "UT" });
  });

  it("neighbours: the nearest tile that way, preferring the same row or column", () => {
    const model = statemapModel(PLAIN, year("2023"));
    const at = (abbr: string) => model.states.find((s) => s.abbr === abbr)!;
    const step = (abbr: string, key: string) => statemapNeighbour(model.states, at(abbr), key)?.abbr ?? null;
    expect(step("WA", "ArrowRight")).toBe("ID");
    expect(step("ID", "ArrowLeft")).toBe("WA");
    expect(step("AK", "ArrowDown")).toBe("WA");
    expect(step("ME", "ArrowDown")).toBe("NH");
    expect(step("ME", "ArrowRight")).toBeNull();
    expect(step("TX", "ArrowUp")).toBe("OK");
  });

  it("onRender reports the map with no plot geometry", async () => {
    const ctxs: Array<{ phase: string; plot: unknown; svg: SVGSVGElement }> = [];
    const host = mount(MAP, RETURNS, { onRender: (c: { phase: string; plot: unknown; svg: SVGSVGElement }) => ctxs.push(c) });
    await Promise.resolve();
    expect(ctxs).toHaveLength(1);
    expect(ctxs[0]).toMatchObject({ phase: "mount", plot: null, xToPx: null, yToPx: null });
    expect(ctxs[0]!.svg).toBe(liveSvg(host));
    host.querySelector<HTMLLIElement>('ul.inline-select-popover li[data-id="2022"]')!.click();
    expect(ctxs.at(-1)).toMatchObject({ phase: "reselect" });
  });
});

describe("statemap PNG export", () => {
  const swatchLabels = (svg: SVGSVGElement) =>
    [...svg.querySelectorAll("g.tbl-scale-legend > text")].map((t) => t.textContent);

  it("draws the title, legend, 51 tiles, note and source from the spec", () => {
    const out = buildExportSvg(MAP, RETURNS);
    const map = out.querySelector<SVGSVGElement>("svg.tbl-statemap")!;
    expect(states(map)).toHaveLength(51);
    const text = out.textContent!;
    expect(text).toContain("Returns filed by state, 2023");
    expect(text).toContain("Returns filed during the fiscal year.");
    expect(text).toContain("IRS Statistics of Income");
    // The legend: one tbl-icon swatch per class, as live.
    const legend = out.querySelector("g.tbl-scale-legend")!;
    expect(legend.querySelectorAll("g.tbl-icon[data-scale-swatch]")).toHaveLength(5);
    expect(legend.querySelector("[data-scale-nodata]")).toBeNull();
    const model = statemapModel(MAP, year("2023"));
    expect(swatchLabels(out)).toEqual(scaleLegendLabels(model.scale, model.legendFormat));
    expect(fills(map)).toEqual(fills(renderStatemap(MAP, year("2023"), { width: 720, medium: "svg" })));
    // Full-size tiles, centred in the frame.
    expect(Number(tileOf(map, "WA").getAttribute("width"))).toBe(40);
    expect(Number(map.getAttribute("x")) + Number(tileOf(map, "AK").getAttribute("x"))).toBe((1000 - 502) / 2);
    // The frame is as tall as its content.
    const h = Number(out.getAttribute("height"));
    expect(h).toBeLessThan(750);
    expect(h).toBeGreaterThan(Number(map.getAttribute("y")) + Number(map.getAttribute("height")));
  });

  it("a frame narrower than the grid scales the map to it", () => {
    const out = buildExportSvg(MAP, RETURNS, { frame: { width: 400, height: 300 } });
    const map = out.querySelector<SVGSVGElement>("svg.tbl-statemap")!;
    expect(Number(map.getAttribute("width"))).toBe(320);
    expect(Number(tileOf(map, "WA").getAttribute("width"))).toBeLessThan(40);
    expect(states(map)).toHaveLength(51);
  });

  it("the selections pick the year drawn, its no-data swatch and its breaks, as live", () => {
    const y22 = buildExportSvg(MAP, RETURNS, { selections: { year: "2022" } });
    const y23 = buildExportSvg(MAP, RETURNS, { selections: { year: "2023" } });
    expect(swatchLabels(y22)).not.toEqual(swatchLabels(y23));
    expect(y22.querySelector("g.tbl-scale-legend [data-scale-nodata]")).not.toBeNull();
    const map22 = y22.querySelector<SVGSVGElement>("svg.tbl-statemap")!;
    expect(tileOf(map22, "DC").getAttribute("stroke-dasharray")).toBe(NO_DATA_DASH);
    expect(y22.textContent).toContain("Returns filed by state, 2022");
    const host = mount(MAP, RETURNS, { selections: { year: "2022" } });
    expect(fills(map22)).toEqual(fills(liveSvg(host)));
    expect(swatchLabels(y22)).toEqual(legendLabels(host));
  });
});
