// @vitest-environment jsdom
// A colour only the page can work out (`var()`, `url()`) draws on the live chart and is lost in the PNG and in print:
// `validate` and the console say so. test/color-png.browser.test.ts holds the list to what the PNG paints.
import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { colorWarnings } from "../src/spec/color-fields";
import { needsPageColor } from "../src/spec/color-ref";
import { validateChart } from "../src/spec/validate";
import { runValidate } from "../src/cli/index";
import { mountChart } from "../src/engine/render-live";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { NEEDS_PAGE, RESOLVES } from "./helpers/page-colors";

const BAR = { chartType: "bar", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" } };
const ROWS = [{ c: "A", v: "3" }, { c: "B", v: "5" }] as unknown as TidyRow[];
const spec = (extra: Record<string, unknown>): ChartSpec => ({ ...BAR, ...extra }) as unknown as ChartSpec;

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe("needsPageColor", () => {
  it.each(NEEDS_PAGE)("%s is lost without the page", (c) => expect(needsPageColor(c)).toBe(true));
  it.each(RESOLVES)("%s is not", (c) => expect(needsPageColor(c)).toBe(false));
  it("a palette name, a missing value and a value validation rejects are not its to report", () => {
    for (const c of ["blue-500", "amber", "banana", ""]) expect(needsPageColor(c), c).toBe(false);
  });
});

describe("colorWarnings", () => {
  it("one for each value, naming the field and the value", () => {
    const got = colorWarnings(spec({
      bar_color: "var(--brand)",
      series_colors: { a: "url(#g)", b: "#123456" },
      annotations: { yAxis: [{ y: 4, label: "x" }, { y: 4, label: "x", color: "var(--brand)" }], points: [{ x: "A", y: 3, label: "p", color: "rgb(var(--r) 0 0)" }] },
      title_selectors: { s: { options: [{ id: "o", label: "O", color: "var(--o)" }] } },
    }));
    expect(got.map((w) => w.slice(0, w.indexOf(" cannot")))).toEqual([
      'series_colors["a"]: "url(#g)"', 'bar_color: "var(--brand)"', 'annotations.yAxis[1].color: "var(--brand)"',
      'annotations.points[0].color: "rgb(var(--r) 0 0)"', 'title_selectors.s.options[0].color: "var(--o)"',
    ]);
    for (const w of got) expect(w).toContain("cannot be resolved in the PNG export or in print");
  });

  it("none for a chart without one", () => {
    expect(colorWarnings(spec({ bar_color: "blue", connector: { color: "oklch(0.5 0.1 20)" } }))).toEqual([]);
  });

  it("the spec stays valid, and `tbl-chart validate` prints the warning", async () => {
    expect(validateChart(spec({ bar_color: "var(--brand)" }), ROWS).errors).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), "tbl-color-"));
    writeFileSync(join(dir, "d.csv"), "c,v\nA,3\nB,5\n");
    writeFileSync(join(dir, "chart.yaml"), 'chartType: bar\ntitle: t\nxAxisType: categorical\ndata: d.csv\ncolumns: { x: c, value: v }\nbar_color: "var(--brand)"\n');
    const r = await runValidate(join(dir, "chart.yaml"));
    expect(r.exitCode).toBe(0);
    expect(r.message.match(/warning: bar_color: "var\(--brand\)" cannot be resolved/g)).toHaveLength(1);
  });

  it("the live chart prints it in the console once for each mount, on a single chart and in panes", () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const count = (): number => said.mock.calls.filter(([m]) => String(m).startsWith('bar_color: "var(--brand)"')).length;
    const host = document.body.appendChild(document.createElement("div"));
    mountChart(host, { spec: spec({ bar_color: "var(--brand)" }), rows: ROWS, width: 700 });
    expect(count()).toBe(1);
    const panes = document.body.appendChild(document.createElement("div"));
    mountChart(panes, {
      spec: spec({ bar_color: "var(--brand)", columns: { x: "c", value: "v", facet: "f" }, small_multiples: { columns: 2 } }),
      rows: ["P", "Q"].flatMap((f) => ROWS.map((r) => ({ ...r, f }))) as unknown as TidyRow[], width: 700,
    });
    expect(count()).toBe(2);
  });
});
