// @vitest-environment jsdom
//
// The explorer controls' menus as editable comboboxes (live/combobox.ts): a `controls` menu in the
// row, a menu placed in the title, and each end of a range are a text field (`role="combobox"`) over a
// listbox. Typing filters; Enter or leaving the field commits an exact match or the one option left,
// and reverts anything else; Escape reverts; the arrows move the active option. Only a committed value
// reaches the view state and the PNG export. Focus and layout are in controls-combobox.browser.test.ts.
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...m, exportChartPng: vi.fn(async () => {}) };
});

import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { exportChartPng } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";

afterEach(() => {
  document.body.replaceChildren();
});

/** Rows 1990-2020 for two measures and two series. */
const ROWS: TidyRow[] = ["level", "share"].flatMap((measure) =>
  ["Individual", "Corporate"].flatMap((series, s) =>
    Array.from({ length: 31 }, (_, i) => ({
      time: String(1990 + i),
      measure,
      series,
      value: String(measure === "level" ? 100 + i + s : 1 + i / 10 + s),
    })),
  ),
) as unknown as TidyRow[];

const SPEC = {
  chartType: "line",
  title: "Revenue, {basis}",
  xAxisType: "temporal",
  data: "d.csv",
  columns: { x: "time", value: "value", series: "series" },
  controls: [
    {
      kind: "menu",
      id: "measure",
      label: "Measure",
      column: "measure",
      options: [
        { id: "level", label: "Dollars" },
        { id: "share", label: "Percent of GDP" },
      ],
    },
    { kind: "menu", id: "basis", label: "Basis", placement: "title", options: [{ id: "fy", label: "fiscal year" }, { id: "cy", label: "calendar year" }] },
    { kind: "range", id: "years", label: "Years" },
    { kind: "series", id: "lines", label: "Series", default: ["Individual", "Corporate"], presets: [{ label: "Individual only", series: ["Individual"] }] },
  ],
} as unknown as ChartSpec;

function mount(spec: ChartSpec = SPEC): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  mountChart(host, { spec, rows: ROWS, width: 700, height: 400 });
  return host;
}

/** The combobox field of the control `id` (`from`/`to` for the range's ends). */
function field(host: HTMLElement, which: "measure" | "basis" | "from" | "to"): HTMLInputElement {
  const all = (sel: string) => [...host.querySelectorAll<HTMLInputElement>(sel)];
  if (which === "from" || which === "to") {
    const [from, to] = all('.figure-controls [data-control="years"] input[role=combobox]');
    return (which === "from" ? from : to)!;
  }
  return host.querySelector<HTMLInputElement>(`[data-control="${which}"] input[role=combobox]`)!;
}
const listOf = (input: HTMLInputElement): HTMLElement => document.getElementById(input.getAttribute("aria-controls")!)!;
const shownLabels = (input: HTMLInputElement): string[] =>
  [...listOf(input).querySelectorAll<HTMLElement>("li[role=option]")].filter((li) => !li.hidden).map((li) => li.textContent!);
const key = (input: HTMLInputElement, k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  input.dispatchEvent(e);
  return e;
};
function type(input: HTMLInputElement, text: string): void {
  input.focus();
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
/** The view the Download image button hands the export (awaited: the button waits out its export). */
async function downloadedView(host: HTMLElement) {
  vi.mocked(exportChartPng).mockClear();
  host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
  const view = structuredClone(vi.mocked(exportChartPng).mock.calls[0]![2]!.view!);
  await new Promise((r) => setTimeout(r, 0));
  return view;
}

describe("every control menu is a combobox over a listbox", () => {
  it("row menu, range ends and title menu: role combobox, aria-expanded, aria-controls naming a listbox of options, a name", () => {
    const host = mount();
    const cases: Array<[Parameters<typeof field>[1], string, string]> = [
      ["measure", "Measure", "Dollars"],
      ["basis", "Basis", "fiscal year"],
      ["from", "Years from", "1990"],
      ["to", "Years to", "2020"],
    ];
    for (const [which, name, value] of cases) {
      const input = field(host, which);
      expect(input, which).not.toBeNull();
      expect(input.type).toBe("text");
      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(input.getAttribute("aria-autocomplete")).toBe("list");
      expect(input.getAttribute("aria-label")).toBe(name);
      expect(input.value).toBe(value);
      const list = listOf(input);
      expect(list.getAttribute("role")).toBe("listbox");
      expect(list.hidden).toBe(true);
      const opts = [...list.querySelectorAll("li")];
      expect(opts.length).toBeGreaterThan(1);
      for (const li of opts) {
        expect(li.getAttribute("role")).toBe("option");
        expect(li.id).not.toBe("");
      }
      // The chosen option is marked is-active; aria-selected waits for an active option.
      expect(list.querySelector("li.is-active")!.textContent).toBe(value);
      expect(list.querySelector('li[aria-selected="true"]')).toBeNull();
    }
    // The title menu sits in the title.
    expect(host.querySelector(".figure-title")!.contains(field(host, "basis"))).toBe(true);
  });

  it("a title selector (title_selectors) keeps its button widget", () => {
    const spec = {
      ...SPEC,
      title: "Revenue, {basis}, {dim}",
      title_selectors: { dim: { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] } },
    } as unknown as ChartSpec;
    const host = mount(spec);
    const sel = [...host.querySelectorAll<HTMLElement>(".figure-title .inline-select-wrap")].find((w) => !w.dataset.control)!;
    expect(sel.querySelector("button.inline-select")).not.toBeNull();
    expect(sel.querySelector("input")).toBeNull();
    expect(sel.querySelector(".inline-select-caret")!.textContent).toBe("▾");
  });

  it("the dropdown indicator of every control menu is the chevron, not a glyph", () => {
    const host = mount();
    const widgets = [
      ...host.querySelectorAll<HTMLElement>(".figure-controls .inline-select, .figure-title [data-control] .inline-select"),
    ];
    // Measure, Basis (title), From, To, the series button, Presets.
    expect(widgets.length).toBe(6);
    for (const w of widgets) {
      expect(w.querySelector("svg.control-chevron"), w.className).not.toBeNull();
      expect(w.textContent).not.toContain("▾");
    }
  });
});

describe("opening and the active option", () => {
  it("a click opens the list with every option; ArrowDown from closed opens it on the value", () => {
    const host = mount();
    const input = field(host, "measure");
    input.click();
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(listOf(input).hidden).toBe(false);
    expect(shownLabels(input)).toEqual(["Dollars", "Percent of GDP"]);
    key(input, "Escape");
    expect(input.getAttribute("aria-expanded")).toBe("false");

    key(input, "ArrowDown");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    const active = document.getElementById(input.getAttribute("aria-activedescendant")!)!;
    expect(active.textContent).toBe("Dollars");
    expect(active.classList.contains("is-current")).toBe(true);
  });

  it("Alt+ArrowDown opens without an active option; Alt+ArrowUp closes", () => {
    const host = mount();
    const input = field(host, "from");
    key(input, "ArrowDown", { altKey: true });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    key(input, "ArrowUp", { altKey: true });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.value).toBe("1990");
  });

  it("ArrowDown and ArrowUp move the active option, wrapping, and show its label; Enter commits it", async () => {
    const host = mount();
    const input = field(host, "measure");
    input.focus();
    key(input, "ArrowDown");
    key(input, "ArrowDown");
    const active = () => document.getElementById(input.getAttribute("aria-activedescendant")!)!.textContent;
    expect(active()).toBe("Percent of GDP");
    expect(input.value).toBe("Percent of GDP");
    key(input, "ArrowDown");
    expect(active()).toBe("Dollars");
    key(input, "ArrowUp");
    expect(active()).toBe("Percent of GDP");
    key(input, "Enter");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "share" });
  });
});

describe("typing filters and commits", () => {
  it("typing narrows the list case-insensitively by substring: 20 keeps the years holding 20", () => {
    const host = mount();
    const input = field(host, "from");
    type(input, "20");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(shownLabels(input)).toEqual(Array.from({ length: 21 }, (_, i) => String(2000 + i)));
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    const m = field(host, "measure");
    type(m, "GDP");
    expect(shownLabels(m)).toEqual(["Percent of GDP"]);
    type(m, "zzz");
    expect(m.getAttribute("aria-expanded")).toBe("false");
  });

  it("Enter commits an exact match: the view state, the export and the title follow", async () => {
    const host = mount();
    const input = field(host, "from");
    type(input, "2005");
    key(input, "Enter");
    expect(input.value).toBe("2005");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect((await downloadedView(host)).controls).toMatchObject({ years: ["2005", "2020"] });
    const basis = field(host, "basis");
    type(basis, "CALENDAR YEAR");
    key(basis, "Enter");
    expect(field(host, "basis").value).toBe("calendar year");
    expect((await downloadedView(host)).controls).toMatchObject({ basis: "cy" });
  });

  it("Enter commits the single option left by the filter", async () => {
    const host = mount();
    const input = field(host, "measure");
    type(input, "perc");
    key(input, "Enter");
    expect(input.value).toBe("Percent of GDP");
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "share" });
  });

  it("Enter with several or no matches reverts to the value before, and sets nothing", async () => {
    const host = mount();
    const onRender = vi.fn();
    const input = field(host, "from");
    // After the mount's own (deferred) render report.
    await new Promise((r) => setTimeout(r, 0));
    host.addEventListener("tbl-render", onRender);
    type(input, "20");
    key(input, "Enter");
    expect(input.value).toBe("1990");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    type(input, "1850");
    key(input, "Enter");
    expect(input.value).toBe("1990");
    expect((await downloadedView(host)).controls?.years).toBeUndefined();
    expect(onRender).not.toHaveBeenCalled();
  });

  it("leaving the field commits an exact or single match, and reverts anything else", async () => {
    const host = mount();
    const m = field(host, "measure");
    type(m, "dollars ");
    m.blur();
    expect(m.value).toBe("Dollars");
    type(m, "percent");
    m.blur();
    expect(m.value).toBe("Percent of GDP");
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "share" });
    type(m, "x");
    m.blur();
    expect(m.value).toBe("Percent of GDP");
    expect(m.getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape reverts and closes, and goes no further while it has something to undo", () => {
    const host = mount();
    const input = field(host, "to");
    type(input, "201");
    const outer = vi.fn();
    host.addEventListener("keydown", outer);
    const e = key(input, "Escape");
    expect(e.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
    expect(input.value).toBe("2020");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    // Nothing to undo: Escape passes on.
    key(input, "Escape");
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it("a click on an option commits it and keeps the focus in the field", async () => {
    const host = mount();
    const input = field(host, "measure");
    input.click();
    listOf(input).querySelector<HTMLElement>('li[data-id="share"]')!.click();
    expect(input.value).toBe("Percent of GDP");
    expect(document.activeElement).toBe(input);
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "share" });
  });
});

describe("the range's rules stay", () => {
  it("From past To moves To to it; To lists the years from From on; the fields stay the same elements", async () => {
    const host = mount();
    const from = field(host, "from");
    const to = field(host, "to");
    type(to, "2010");
    key(to, "Enter");
    type(from, "2015");
    key(from, "Enter");
    expect(field(host, "from")).toBe(from);
    expect(field(host, "to")).toBe(to);
    expect(from.value).toBe("2015");
    expect(to.value).toBe("2015");
    expect((await downloadedView(host)).controls).toMatchObject({ years: ["2015", "2015"] });
    to.click();
    expect(shownLabels(to)).toEqual(["2015", "2016", "2017", "2018", "2019", "2020"]);
    // A year before From is not in To's list: it reverts.
    type(to, "2001");
    key(to, "Enter");
    expect(to.value).toBe("2015");
  });

  it("a menu pick that changes the years offered updates both ends in place", () => {
    const rows = ROWS.filter((r) => !(r.measure === "share" && Number(r.time) < 2000));
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: SPEC, rows, width: 700, height: 400 });
    const from = field(host, "from");
    const m = field(host, "measure");
    type(m, "Percent of GDP");
    key(m, "Enter");
    expect(field(host, "from")).toBe(from);
    from.click();
    expect(shownLabels(from)[0]).toBe("2000");
  });
});

describe("a menu in the title", () => {
  it("a committed pick rewrites the subtitle it patches in place, keeping the field and its focus; a revert changes nothing", () => {
    const spec = {
      ...SPEC,
      controls: [
        {
          kind: "menu",
          id: "basis",
          label: "Basis",
          placement: "title",
          options: [
            { id: "fy", label: "fiscal year" },
            { id: "cy", label: "calendar year", patch: { subtitle: "Calendar-year basis" } },
          ],
        },
      ],
    } as unknown as ChartSpec;
    const host = mount(spec);
    const input = field(host, "basis");
    type(input, "fiscal");
    key(input, "Enter");
    expect(field(host, "basis")).toBe(input);
    // "cal" would match both ("fiscal"): revert.
    type(input, "cal");
    key(input, "Enter");
    expect(input.value).toBe("fiscal year");
    expect(host.querySelector(".figure-subtitle")).toBeNull();
    type(input, "calendar");
    key(input, "Enter");
    expect(host.querySelector(".figure-subtitle")!.textContent).toBe("Calendar-year basis");
    // Only the subtitle changed: the header, and the field in it, are the same elements.
    expect(field(host, "basis")).toBe(input);
    expect(input.value).toBe("calendar year");
    expect(document.activeElement).toBe(input);
    type(input, "fiscal year");
    key(input, "Enter");
    expect(host.querySelector(".figure-subtitle")).toBeNull();
    expect(field(host, "basis")).toBe(input);
  });

  it("a menu placed in the title sizes its field to the text shown; a row menu to its widest option", () => {
    const host = mount();
    const sizers = (input: HTMLInputElement) =>
      [...input.parentElement!.querySelectorAll(".combo-sizer")].map((s) => s.textContent);
    const basis = field(host, "basis");
    expect(sizers(basis)).toEqual(["fiscal year"]);
    type(basis, "cal");
    expect(sizers(basis)).toEqual(["cal"]);
    key(basis, "Escape");
    expect(sizers(basis)).toEqual(["fiscal year"]);
    basis.focus();
    key(basis, "ArrowDown");
    key(basis, "ArrowDown");
    expect(sizers(basis)).toEqual(["calendar year"]);
    expect(sizers(field(host, "measure"))).toEqual(["Dollars", "Percent of GDP"]);
  });
});

describe("options are told apart by id, not label", () => {
  const DUP = {
    ...SPEC,
    controls: [
      {
        kind: "menu",
        id: "measure",
        label: "Measure",
        default: "b",
        options: [
          { id: "a", label: "Total", column_value: "level" },
          { id: "b", label: "Total", column_value: "share" },
          { id: "c", label: "total", column_value: "level" },
          { id: "d", label: "Other", column_value: "share" },
        ],
        column: "measure",
      },
    ],
  } as unknown as ChartSpec;

  it("focus and blur on a later option among equal labels keeps it, and draws nothing new", async () => {
    const host = mount(DUP);
    await new Promise((r) => setTimeout(r, 0));
    const onRender = vi.fn();
    host.addEventListener("tbl-render", onRender);
    const input = field(host, "measure");
    input.focus();
    input.blur();
    input.click();
    input.blur();
    expect(onRender).not.toHaveBeenCalled();
    expect((await downloadedView(host)).controls?.measure).toBe("b");
    expect(listOf(input).querySelector("li.is-active")!.getAttribute("data-id")).toBe("b");
  });

  it("a click on, or arrows to, the later of two equal or case-equal labels commits that option", async () => {
    const host = mount(DUP);
    const input = field(host, "measure");
    input.click();
    listOf(input).querySelector<HTMLElement>('li[data-id="c"]')!.click();
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "c" });
    input.click();
    listOf(input).querySelector<HTMLElement>('li[data-id="a"]')!.click();
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "a" });
    // From a: ArrowDown opens on a, then b; Enter commits b, not the first "Total".
    input.focus();
    key(input, "ArrowDown");
    key(input, "ArrowDown");
    expect(document.getElementById(input.getAttribute("aria-activedescendant")!)!.dataset.id).toBe("b");
    key(input, "Enter");
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "b" });
    // Arrows to c, then leaving the field commits c.
    key(input, "ArrowDown");
    key(input, "ArrowDown");
    input.blur();
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "c" });
  });

  it("typing a label several options share keeps the current one, else takes the first", async () => {
    const host = mount(DUP);
    const input = field(host, "measure");
    type(input, "TOTAL");
    key(input, "Enter");
    expect((await downloadedView(host)).controls?.measure).toBe("b");
    type(input, "other");
    key(input, "Enter");
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "d" });
    type(input, "total");
    key(input, "Enter");
    expect((await downloadedView(host)).controls).toMatchObject({ measure: "a" });
  });
});

describe("aria-selected follows the active option (APG list autocomplete)", () => {
  it("only the option aria-activedescendant names is aria-selected; none while no option is active", () => {
    const host = mount();
    const input = field(host, "measure");
    const selected = () =>
      [...listOf(input).querySelectorAll<HTMLElement>('li[aria-selected="true"]')].map((li) => li.dataset.id);
    input.click();
    expect(selected()).toEqual([]);
    key(input, "ArrowDown");
    expect(selected()).toEqual(["level"]);
    key(input, "ArrowDown");
    expect(selected()).toEqual(["share"]);
    expect(document.getElementById(input.getAttribute("aria-activedescendant")!)!.dataset.id).toBe("share");
    // The committed option is still the one marked is-active.
    expect(listOf(input).querySelector("li.is-active")!.getAttribute("data-id")).toBe("level");
    key(input, "Escape");
    expect(selected()).toEqual([]);
  });
});

describe("a press opens the list as it focuses the field; keyboard focus does not", () => {
  it("a press whose mouseup never arrives (released outside the window) leaves later keyboard focus closed", () => {
    const host = mount();
    const input = field(host, "measure");
    const other = field(host, "from");
    // The press focuses the field and opens the list; no mouseup follows.
    input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    input.focus();
    expect(input.getAttribute("aria-expanded")).toBe("true");
    // The focus leaves (Tab, or the window losing focus) and comes back by keyboard.
    other.focus();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(listOf(input).hidden).toBe(true);
  });
});
