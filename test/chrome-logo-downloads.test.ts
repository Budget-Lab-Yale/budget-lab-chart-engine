// @vitest-environment jsdom
//
// `chrome.logo: false` in a chart spec leaves the logo off the live card, on every chart mount (a
// single chart, a timeline, a treemap, a small-multiples figure, horizontal panes) and on the page
// `tbl-chart render` writes, as `MountOptions.screenChrome.logo: false` does. The PNG export keeps
// the logo. `screenChrome.data` / `screenChrome.image` remove one download button each.
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});

// A control row whose pick "x" for control `m` rewrites the title, so a setState runs the card's
// header rebuild (card-shell.ts refreshChrome). Every other state draws the spec as given.
const ctl = vi.hoisted(() => ({ ctx: null as ControlRowCtx | null }));
vi.mock("../src/spec/controls", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/spec/controls")>();
  return {
    ...m,
    applyControls: (spec: ChartSpec, rows: TidyRow[], state: ViewState) =>
      state.controls?.m === "x" ? { spec: { ...spec, title: "Picked x" }, rows } : m.applyControls(spec, rows, state),
  };
});
vi.mock("../src/engine/live/toggles-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/engine/live/toggles-ui")>()),
  mountTogglesUi: (_row: HTMLElement, ctx: ControlRowCtx) => { ctl.ctx = ctx; },
}));

import { mountChart, type MountOptions } from "../src/engine/render-live";
import type { ControlRowCtx } from "../src/engine/live/control-row";
import type { ViewState } from "../src/spec/view-state";
import { mountTable } from "../src/table/mount";
import { buildExportSvg, exportChartPng } from "../src/embed/export-png";
import { LOGO_DATA_URL } from "../src/embed/assets";
import { CHART_CSS } from "../src/embed/styles";
import { runRender } from "../src/cli/index";
import { validateChart } from "../src/spec/validate";
import { CARD_FIXTURES, LINE_SPEC, LINE_ROWS, TABLE_SPEC, TABLE_ROWS } from "./helpers/card-chrome-fixtures";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = join(HERE, "fixtures", "card-chrome");
const baseline = (name: string): string => readFileSync(join(FIXTURE_DIR, `${name}.html`), "utf8");
// The IIFE bundle test/setup/global-build.ts writes (not imported: that module loads esbuild).
const BUNDLE_PATH = join(HERE, ".tmp", "standalone-live.js");

afterEach(() => {
  document.body.innerHTML = "";
  vi.mocked(exportChartPng).mockClear();
});

const noLogo = (spec: ChartSpec): ChartSpec => ({ ...spec, chrome: { ...spec.chrome, logo: false } });

const TIMELINE = {
  chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv", columns: { x: "date", label: "title" },
} as unknown as ChartSpec;
const TIMELINE_ROWS = [
  { date: "2026", title: "Policy begins" }, { date: "2030", title: "First cohort born" },
  { date: "2055", title: "Projection ends" },
] as unknown as TidyRow[];
const TREEMAP = {
  chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv", columns: { x: "category", value: "amount" },
} as unknown as ChartSpec;
const TREEMAP_ROWS = [
  { category: "A", amount: "50" }, { category: "B", amount: "30" }, { category: "C", amount: "20" },
] as unknown as TidyRow[];
const SM_SPEC = {
  chartType: "scatter", title: "Scatter figure", source: "S", xAxisType: "numeric",
  columns: { x: "x", value: "y", facet: "f" }, small_multiples: { columns: 2 }, data: "inline",
} as unknown as ChartSpec;
const SM_ROWS = [
  { x: "1", y: "10", f: "P" }, { x: "2", y: "20", f: "P" }, { x: "1", y: "5", f: "Q" }, { x: "2", y: "15", f: "Q" },
] as unknown as TidyRow[];
const HPANES_DIR = join(HERE, "fixtures", "sot-consumer-prices-2026072409");
const HPANES_SPEC = JSON.parse(readFileSync(join(HPANES_DIR, "spec.json"), "utf8")) as ChartSpec;
const HPANES_ROWS = (() => {
  const [head, ...lines] = readFileSync(join(HPANES_DIR, "data.csv"), "utf8").trim().split(/\r?\n/);
  const keys = head!.split(",");
  return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [keys[i], v]))) as TidyRow[];
})();

const MOUNTS: Array<{ name: string; spec: ChartSpec; rows: TidyRow[] }> = [
  { name: "line", spec: LINE_SPEC, rows: LINE_ROWS },
  { name: "timeline", spec: TIMELINE, rows: TIMELINE_ROWS },
  { name: "treemap", spec: TREEMAP, rows: TREEMAP_ROWS },
  { name: "small multiples", spec: SM_SPEC, rows: SM_ROWS },
  { name: "horizontal panes", spec: HPANES_SPEC, rows: HPANES_ROWS },
];

function mount(spec: ChartSpec, rows: TidyRow[], extra: Partial<MountOptions> = {}): HTMLElement {
  const c = document.createElement("div");
  document.body.appendChild(c);
  mountChart(c, { spec, rows, width: 640, ...extra });
  return c;
}

const buttons = (c: HTMLElement): string[] =>
  [...c.querySelectorAll(".figure-downloads .figure-download-btn")].map((b) => b.getAttribute("aria-label")!);

describe("CONFIG-SPEC chrome.logo: false leaves the logo off the live card", () => {
  for (const m of MOUNTS) {
    it(`${m.name}: the spec validates, and the card has a title and no logo`, () => {
      expect(validateChart(noLogo(m.spec), m.rows).errors).toEqual([]);
      const plain = mount(m.spec, m.rows);
      expect(plain.querySelector(".figure-logo")).not.toBeNull();
      const c = mount(noLogo(m.spec), m.rows);
      expect(c.querySelector(".figure-logo")).toBeNull();
      expect(c.querySelector(".figure-title")).not.toBeNull();
    });
  }

  it("chrome.logo: true keeps the logo, and either switch false hides it", () => {
    const yes = { ...LINE_SPEC, chrome: { logo: true } };
    expect(mount(yes, LINE_ROWS).querySelector(".figure-logo")).not.toBeNull();
    expect(mount(yes, LINE_ROWS, { screenChrome: { logo: false } }).querySelector(".figure-logo")).toBeNull();
    expect(mount(noLogo(LINE_SPEC), LINE_ROWS, { screenChrome: { logo: true } }).querySelector(".figure-logo")).toBeNull();
  });

  it("a control-row change that rebuilds the header keeps it off", () => {
    const spec = noLogo({ ...LINE_SPEC, annotation_toggles: [{ id: "rec", label: "Recessions" }] } as ChartSpec);
    const c = mount(spec, LINE_ROWS);
    expect(c.querySelector(".figure-logo")).toBeNull();
    const header = c.querySelector(".figure-header");
    ctl.ctx!.setState({ controls: { m: "x" } });
    expect(c.querySelector(".figure-header")).not.toBe(header);
    expect(c.querySelector(".figure-title")!.textContent).toBe("Picked x");
    expect(c.querySelector(".figure-logo")).toBeNull();
    // ...and the same rebuild without chrome.logo keeps the logo.
    const shown = mount({ ...spec, chrome: undefined }, LINE_ROWS);
    ctl.ctx!.setState({ controls: { m: "x" } });
    expect(shown.querySelector(".figure-title")!.textContent).toBe("Picked x");
    expect(shown.querySelector(".figure-logo")).not.toBeNull();
  });

  it("a title-selector change keeps it off", () => {
    const spec = noLogo({
      ...LINE_SPEC,
      title: "Hires in {u}",
      title_selectors: { u: { options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] } },
    } as ChartSpec);
    const c = mount(spec, LINE_ROWS);
    c.querySelector<HTMLButtonElement>("button.inline-select")!.click();
    c.querySelector<HTMLLIElement>('li[data-id="y"]')!.click();
    expect(c.querySelector(".figure-title")!.textContent).toContain("Y");
    expect(c.querySelector(".figure-logo")).toBeNull();
  });

  for (const m of MOUNTS) {
    it(`${m.name}: the PNG export still draws the logo`, () => {
      const svg = buildExportSvg(noLogo(m.spec), m.rows).outerHTML;
      expect(svg).toContain(LOGO_DATA_URL);
      expect(svg).toBe(buildExportSvg(m.spec, m.rows).outerHTML);
    });
  }

  it("the Image button exports the spec as given, which draws the logo", async () => {
    const c = mount(noLogo(LINE_SPEC), LINE_ROWS);
    c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
    await Promise.resolve();
    const [spec, rows, opts] = vi.mocked(exportChartPng).mock.calls[0]! as Parameters<typeof exportChartPng>;
    expect(buildExportSvg(spec, rows, opts).outerHTML).toContain(LOGO_DATA_URL);
  });

  it("the page `tbl-chart render` writes has no logo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chrome-logo-"));
    try {
      const csv = ["time,series,value", ...LINE_ROWS.map((r) => `${r.time},${r.series},${r.value}`)].join("\n");
      writeFileSync(join(dir, "data.csv"), csv, "utf8");
      const page = async (logo: string): Promise<{ title: boolean; logo: boolean }> => {
        writeFileSync(
          join(dir, "spec.yaml"),
          [
            "chartType: line", "title: Test Chart Title", "xAxisType: temporal", "data:", "  file: data.csv",
            ...(logo ? ["chrome:", `  logo: ${logo}`] : []),
          ].join("\n"),
          "utf8",
        );
        const out = join(dir, `out-${logo || "none"}.html`);
        const r = await runRender(join(dir, "spec.yaml"), {
          outPath: out, liveBundleJs: readFileSync(BUNDLE_PATH, "utf8"), css: CHART_CSS,
        });
        expect(r.exitCode, r.message).toBe(0);
        const dom = new JSDOM(readFileSync(out, "utf8"), {
          runScripts: "dangerously", pretendToBeVisual: true, url: "http://localhost/",
        });
        const doc = dom.window.document;
        const seen = { title: !!doc.querySelector("#chart .figure-title"), logo: !!doc.querySelector("#chart .figure-logo") };
        dom.window.close();
        return seen;
      };
      expect(await page("")).toEqual({ title: true, logo: true });
      expect(await page("false")).toEqual({ title: true, logo: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("CONFIG-SPEC: with the logo hidden the title takes the full width", () => {
  const padRight = (c: HTMLElement): string => {
    const style = document.createElement("style");
    style.textContent = CHART_CSS;
    document.head.appendChild(style);
    try {
      return getComputedStyle(c.querySelector(".figure-title")!).paddingRight;
    } finally {
      style.remove();
    }
  };
  const table = (screenChrome?: MountOptions["screenChrome"]): HTMLElement => {
    const c = document.createElement("div");
    document.body.appendChild(c);
    mountTable(c, { spec: TABLE_SPEC, rows: TABLE_ROWS, screenChrome });
    return c;
  };

  it("a chart: 146px reserved beside the logo, none without it (either switch)", () => {
    expect(padRight(mount(LINE_SPEC, LINE_ROWS))).toBe("146px");
    expect(padRight(mount(noLogo(LINE_SPEC), LINE_ROWS))).toBe("0px");
    expect(padRight(mount(LINE_SPEC, LINE_ROWS, { screenChrome: { logo: false } }))).toBe("0px");
  });

  it("a table with screenChrome.logo: false too", () => {
    expect(padRight(table())).toBe("146px");
    expect(padRight(table({ logo: false }))).toBe("0px");
  });
});

describe("CONFIG-SPEC screenChrome: data and image", () => {
  for (const m of MOUNTS) {
    it(`${m.name}: data:false keeps Image only, image:false keeps Data only`, () => {
      expect(buttons(mount(m.spec, m.rows))).toEqual(["Download data (CSV)", "Download image (PNG)"]);
      expect(buttons(mount(m.spec, m.rows, { screenChrome: { data: false } }))).toEqual(["Download image (PNG)"]);
      expect(buttons(mount(m.spec, m.rows, { screenChrome: { image: false } }))).toEqual(["Download data (CSV)"]);
    });
  }

  it("both false is downloads:false: no buttons and no .figure-downloads", () => {
    const both = mount(LINE_SPEC, LINE_ROWS, { screenChrome: { data: false, image: false } });
    const off = mount(LINE_SPEC, LINE_ROWS, { screenChrome: { downloads: false } });
    expect(both.querySelector(".figure-downloads")).toBeNull();
    expect(both.innerHTML).toBe(off.innerHTML);
  });

  it("downloads:false still removes both, whatever data and image say", () => {
    const c = mount(LINE_SPEC, LINE_ROWS, { screenChrome: { downloads: false, data: true, image: true } });
    expect(c.querySelector(".figure-downloads")).toBeNull();
  });

  it("the one button left still works: Image exports as without the option, Data serves the CSV", async () => {
    const click = async (c: HTMLElement): Promise<unknown[]> => {
      c.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
      await Promise.resolve();
      const calls = vi.mocked(exportChartPng).mock.calls;
      return calls[calls.length - 1]!;
    };
    const plain = await click(mount(LINE_SPEC, LINE_ROWS));
    expect(await click(mount(LINE_SPEC, LINE_ROWS, { screenChrome: { data: false } }))).toEqual(plain);
    expect(exportChartPng).toHaveBeenCalledTimes(2);

    const served = vi.fn(() => "a,b\n1,2\n");
    (URL as unknown as { createObjectURL: unknown }).createObjectURL ??= () => "blob:x";
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL ??= () => {};
    const data = mount(LINE_SPEC, LINE_ROWS, { screenChrome: { image: false }, downloadRows: served });
    data.querySelector<HTMLButtonElement>(".figure-download-btn")!.click();
    expect(served).toHaveBeenCalledTimes(1);
  });

  it("mountTable ignores data and image: a table keeps both buttons", () => {
    const c = document.createElement("div");
    mountTable(c, { spec: TABLE_SPEC, rows: TABLE_ROWS, screenChrome: { data: false, image: false } });
    expect(buttons(c)).toEqual(["Download data (CSV)", "Download image (PNG)"]);
  });
});

describe("without the new fields the card is byte-identical", () => {
  for (const f of CARD_FIXTURES.filter((x) => x.kind === "chart")) {
    it(`${f.name}: data/image true and chrome.logo true change nothing`, () => {
      expect(f.mount({ screenChrome: { data: true, image: true } }).innerHTML + "\n").toBe(baseline(f.name));
    });
  }

  it("line: chrome.logo: true is the card without it", () => {
    const c = document.createElement("div");
    mountChart(c, { spec: { ...LINE_SPEC, chrome: { logo: true } }, rows: LINE_ROWS, width: 640, eyebrow: "Figure 1" });
    expect(c.innerHTML + "\n").toBe(baseline("line"));
  });
});
