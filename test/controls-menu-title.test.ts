// @vitest-environment jsdom
//
// A `menu` control with `placement: "title"` (CONFIG-SPEC "Explorer controls", **Menu**): the live card
// draws it in the title at its `{<id>}` token, as an editable combobox, instead of in
// the control row. It keeps the menu's semantics (column filter, `patch`, value-axis refit), and the
// PNG export prints the chosen option's label in the title.
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...m, exportChartPng: vi.fn(async () => {}) };
});

import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { validateControls } from "../src/spec/controls";
import { validateSpec } from "../src/spec/validate";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";

afterEach(() => {
  document.body.replaceChildren();
});

/** Rows tagged by measure: `level` 100-130, `share` 1-3, 2020-2022; `level` also has 2019. */
const ROWS: TidyRow[] = [
  { time: "2019", measure: "level", value: "90" },
  ...["2020", "2021", "2022"].flatMap((time, i) => [
    { time, measure: "level", value: String(100 + 15 * i) },
    { time, measure: "share", value: String(1 + i) },
  ]),
] as unknown as TidyRow[];

const MENU = {
  kind: "menu",
  id: "measure",
  label: "Measure",
  column: "measure",
  placement: "title",
  options: [
    { id: "level", label: "Dollars" },
    { id: "pct", label: "Percent of GDP", column_value: "share", patch: { value_suffix: "%", subtitle: "Percent of GDP", note: "Share note." } },
  ],
};

const SPEC = {
  chartType: "line",
  title: "Revenue, {measure}",
  subtitle: "Billions of dollars",
  note: "Base note.",
  xAxisType: "temporal",
  data: "d.csv",
  controls: [MENU],
} as unknown as ChartSpec;

type Scaled = Element & { scale: (n: string) => { domain: unknown[] } | undefined };
const plotSvg = (root: Element): Scaled =>
  Array.from(root.querySelectorAll("svg")).find(
    (s) => typeof (s as unknown as Scaled).scale === "function" && (s as unknown as Scaled).scale("y") != null,
  ) as unknown as Scaled;
const yTicks = (root: Element): string[] =>
  Array.from(root.querySelectorAll("g.tbl-y-tick-label text")).map((t) => t.textContent ?? "");

function mount(spec: ChartSpec): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  mountChart(host, { spec, rows: ROWS, width: 700, height: 400 });
  return host;
}
const titleMenu = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('.figure-title .inline-select-wrap[data-control="measure"]');
function pick(w: HTMLElement, id: string): void {
  w.querySelector<HTMLButtonElement>(".inline-select")!.click();
  w.querySelector<HTMLElement>(`li[data-id="${id}"]`)!.click();
}
/** The title as read: its text with each menu's field read as its value (a selector as its label). */
const titleText = (host: HTMLElement): string => {
  const h = host.querySelector(".figure-title")!.cloneNode(true) as HTMLElement;
  const live = [...host.querySelectorAll<HTMLInputElement>(".figure-title input[role=combobox]")];
  h.querySelectorAll("input[role=combobox]").forEach((n, i) => n.closest(".inline-select-wrap")!.replaceWith(live[i]!.value));
  h.querySelectorAll(".inline-select-caret, .inline-select-popover").forEach((n) => n.remove());
  return h.textContent ?? "";
};
const valueOf = (w: HTMLElement): string => w.querySelector<HTMLInputElement>("input[role=combobox]")!.value;

describe("menu placement: title", () => {
  it("draws the menu in the title at its token, as a combobox in the title's type, and not in the control row", () => {
    const host = mount(SPEC);
    const w = titleMenu(host);
    expect(w).not.toBeNull();
    expect(valueOf(w!)).toBe("Dollars");
    expect(titleText(host)).toBe("Revenue, Dollars");
    // The only control is in the title, so there is no control row at all.
    expect(host.querySelector(".figure-controls")).toBeNull();
    // The options' labels, in order; the listbox is named by the menu's label.
    expect([...w!.querySelectorAll("li[role=option]")].map((li) => li.textContent)).toEqual(["Dollars", "Percent of GDP"]);
    expect(w!.querySelector("ul")!.getAttribute("aria-label")).toBe("Measure");
  });

  it("a pick applies the patch, filters the rows and refits the value axis, as the row menu does", () => {
    const host = mount(SPEC);
    expect(yTicks(host).some((t) => t.endsWith("%"))).toBe(false);
    expect((plotSvg(host.querySelector(".figure-canvas")!).scale("y")!.domain as number[])[1]).toBeGreaterThanOrEqual(130);
    pick(titleMenu(host)!, "pct");
    expect(host.querySelector(".figure-subtitle")!.textContent).toBe("Percent of GDP");
    expect(host.querySelector(".figure-note")!.textContent).toContain("Share note.");
    expect(yTicks(host).every((t) => t.endsWith("%"))).toBe(true);
    const liveY = plotSvg(host.querySelector(".figure-canvas")!).scale("y")!.domain as number[];
    expect(liveY[1]).toBeLessThan(10);
    // The widget is still in the title (the header was rebuilt for the new subtitle), showing the
    // pick, and keeps the focus.
    const w = titleMenu(host)!;
    expect(valueOf(w)).toBe("Percent of GDP");
    expect(titleText(host)).toBe("Revenue, Percent of GDP");
    expect(document.activeElement).toBe(w.querySelector("input[role=combobox]"));
    // Same as the row menu draws it.
    const row = mount({ ...SPEC, controls: [{ ...MENU, placement: "row" }] } as unknown as ChartSpec);
    pick(row.querySelector<HTMLElement>(".figure-controls .inline-select-wrap")!, "pct");
    expect(plotSvg(row.querySelector(".figure-canvas")!).scale("y")!.domain).toEqual(liveY);
  });

  it("Download image hands the export the pick, and the PNG title prints the option's label", () => {
    const host = mount(SPEC);
    pick(titleMenu(host)!, "pct");
    vi.mocked(exportChartPng).mockClear();
    host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
    const view = vi.mocked(exportChartPng).mock.calls[0]![2]!.view!;
    expect(view.controls).toMatchObject({ measure: "pct" });
    const svg = buildExportSvg(SPEC, ROWS, { view });
    expect(svg.textContent).toContain("Revenue, Percent of GDP");
    expect(svg.textContent).not.toContain("{measure}");
    expect(yTicks(svg).every((t) => t.endsWith("%"))).toBe(true);
    expect(buildExportSvg(SPEC, ROWS).textContent).toContain("Revenue, Dollars");
  });

  it("a title menu pick redraws the row's range, whose years follow the rows the menu leaves", () => {
    const spec = {
      ...SPEC,
      title: "Revenue, {measure}, {years}",
      controls: [MENU, { kind: "range", id: "years", label: "Years" }],
    } as unknown as ChartSpec;
    const host = mount(spec);
    /** The range's From menu's years. */
    const fromYears = (): string[] =>
      [...host.querySelector(".figure-controls .inline-select-wrap")!.querySelectorAll<HTMLElement>("li[role=option]")].map((li) => li.dataset.id!);
    // The row holds the range only; the menu is in the title.
    expect(host.querySelectorAll('.figure-controls [data-control="measure"]').length).toBe(0);
    expect(fromYears()).toEqual(["2019", "2020", "2021", "2022"]);
    expect(titleText(host)).toBe("Revenue, Dollars, 2019-2022");
    pick(titleMenu(host)!, "pct");
    expect(fromYears()).toEqual(["2020", "2021", "2022"]);
    expect(titleText(host)).toBe("Revenue, Percent of GDP, 2020-2022");
  });

  it("with a title selector too, each token gets its own widget", () => {
    const spec = {
      ...SPEC,
      title: "Revenue, {measure} ({unit})",
      title_selectors: { unit: { options: [{ id: "nom", label: "nominal" }, { id: "real", label: "real" }] } },
    } as unknown as ChartSpec;
    const host = mount(spec);
    expect(host.querySelectorAll(".figure-title .inline-select-wrap").length).toBe(2);
    expect(titleText(host)).toBe("Revenue, Dollars (nominal)");
    pick(titleMenu(host)!, "pct");
    expect(titleText(host)).toBe("Revenue, Percent of GDP (nominal)");
  });

  it("a menu whose token the title holds twice: a pick in one widget shows in both", () => {
    const spec = {
      ...SPEC,
      title: "{measure}: revenue, {measure}",
      controls: [{ ...MENU, options: [{ id: "level", label: "Dollars" }, { id: "pct", label: "Percent of GDP", column_value: "share" }] }],
    } as unknown as ChartSpec;
    const host = mount(spec);
    const ws = [...host.querySelectorAll<HTMLElement>('.figure-title [data-control="measure"]')];
    expect(ws.length).toBe(2);
    pick(ws[0]!, "pct");
    const labels = [...host.querySelectorAll<HTMLElement>('.figure-title [data-control="measure"]')].map(valueOf);
    expect(labels).toEqual(["Percent of GDP", "Percent of GDP"]);
    expect([...host.querySelectorAll('.figure-title [data-control="measure"] li.is-active')].map((li) => li.textContent)).toEqual(["Percent of GDP", "Percent of GDP"]);
  });

  it("a pick reports onRender once, with phase reselect", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const phases: string[] = [];
    mountChart(host, { spec: SPEC, rows: ROWS, width: 700, height: 400, onRender: (r) => phases.push(r.phase) });
    phases.length = 0;
    pick(titleMenu(host)!, "pct");
    expect(phases).toEqual(["reselect"]);
  });

  it("after teardown a pick changes nothing", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const teardown = mountChart(host, { spec: SPEC, rows: ROWS, width: 700, height: 400 });
    teardown();
    pick(titleMenu(host)!, "pct");
    expect(host.querySelector(".figure-subtitle")!.textContent).toBe("Billions of dollars");
  });

  it("placement row (the default) draws the menu in the row and prints its label in the title", () => {
    for (const placement of ["row", undefined]) {
      const host = mount({ ...SPEC, controls: [{ ...MENU, placement }] } as unknown as ChartSpec);
      expect(host.querySelector(".figure-title .inline-select-wrap")).toBeNull();
      expect(host.querySelector('.figure-controls [data-control="measure"] .inline-select-wrap')).not.toBeNull();
      expect(host.querySelector(".figure-title")!.textContent).toBe("Revenue, Dollars");
      document.body.replaceChildren();
    }
  });
});

describe("menu placement: validation", () => {
  it("placement title needs a {<id>} token in the title", () => {
    const noToken = { ...SPEC, title: "Revenue" } as unknown as ChartSpec;
    expect(validateControls(noToken)).toEqual([
      'controls[0].placement "title" needs a {measure} token in title, where the menu is drawn',
    ]);
    const noTitle = { ...SPEC, title: undefined } as unknown as ChartSpec;
    expect(validateControls(noTitle).join("\n")).toMatch(/needs a \{measure\} token in title/);
    expect(validateSpec(noToken).errors.join("\n")).toMatch(/controls\[0\]\.placement "title" needs a \{measure\} token/);
    expect(validateControls(SPEC)).toEqual([]);
    // Row placement needs no token.
    expect(validateControls({ ...noToken, controls: [{ ...MENU, placement: "row" }] } as unknown as ChartSpec)).toEqual([]);
  });

  it("the schema accepts row and title only", () => {
    expect(validateSpec(SPEC).errors).toEqual([]);
    expect(validateSpec({ ...SPEC, controls: [{ ...MENU, placement: "row" }] } as unknown as ChartSpec).errors).toEqual([]);
    expect(validateSpec({ ...SPEC, controls: [{ ...MENU, placement: "side" }] } as unknown as ChartSpec).errors.join("\n")).toMatch(/placement/);
  });
});
