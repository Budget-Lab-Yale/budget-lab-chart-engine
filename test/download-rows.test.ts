// @vitest-environment jsdom
//
// MountOptions.downloadRows: what the live card's Data button serves. An array or a function
// returning rows is serialised as the mount's own rows are; a function returning a string is served
// as the CSV verbatim. Absent, the button serves the mounted rows. The Image button is unaffected.
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("../src/embed/export-png", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/embed/export-png")>();
  return { ...mod, exportChartPng: vi.fn(async () => {}) };
});

import { mountChart, type MountOptions } from "../src/engine/render-live";
import { exportChartPng } from "../src/embed/export-png";
import { rowsToCsv } from "../src/data/csv-browser";
import { LINE_SPEC, LINE_ROWS, SM_SPEC, SM_ROWS } from "./helpers/card-chrome-fixtures";
import type { TidyRow } from "../src/data/index";

const HOST_ROWS: TidyRow[] = [
  { year: "2024", region: "North", amount: "1.5" },
  { year: "2025", region: "South, East", amount: "2" },
];

afterEach(() => {
  document.body.innerHTML = "";
  vi.mocked(exportChartPng).mockClear();
});

function mount(extra: Partial<MountOptions> = {}, sm = false): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  mountChart(host, sm
    ? { spec: SM_SPEC, rows: SM_ROWS, width: 640, ...extra }
    : { spec: LINE_SPEC, rows: LINE_ROWS, width: 640, ...extra });
  return host;
}

/** Click Data and return the text of every Blob it hands the download sink. */
async function clickData(host: HTMLElement): Promise<string[]> {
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
  return Promise.all(blobs.map((b) => b.text()));
}

describe("CONFIG-SPEC Customisation: downloadRows", () => {
  it("absent: the Data button serves the mounted rows", async () => {
    expect(await clickData(mount())).toEqual([rowsToCsv(LINE_ROWS)]);
  });

  it("an array: the Data button serves those rows", async () => {
    const csv = await clickData(mount({ downloadRows: HOST_ROWS }));
    expect(csv).toEqual([rowsToCsv(HOST_ROWS)]);
    expect(csv[0]).toContain('"South, East"');
    expect(csv[0]).not.toContain("2020-01-01");
  });

  it("a function returning rows: those rows", async () => {
    expect(await clickData(mount({ downloadRows: () => HOST_ROWS }))).toEqual([rowsToCsv(HOST_ROWS)]);
  });

  it("a function returning a string: that exact string", async () => {
    const raw = "a;b\r\n1;2\n# not a csv the engine would write";
    expect(await clickData(mount({ downloadRows: () => raw }))).toEqual([raw]);
  });

  it("a function is called on each click, not at mount", async () => {
    let n = 0;
    const fn = vi.fn(() => `call ${++n}`);
    const host = mount({ downloadRows: fn });
    expect(fn).not.toHaveBeenCalled();
    expect(await clickData(host)).toEqual(["call 1"]);
    expect(await clickData(host)).toEqual(["call 2"]);
  });

  it("a function that throws: the button reports Failed and nothing is downloaded", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const host = mount({ downloadRows: () => { throw new Error("boom"); } });
    expect(await clickData(host)).toEqual([]);
    expect(host.querySelector('.figure-download-btn[aria-label="Download data (CSV)"] span')!.textContent)
      .toBe("Failed");
    err.mockRestore();
  });

  it("a small-multiples figure: the same", async () => {
    expect(await clickData(mount({ downloadRows: HOST_ROWS }, true))).toEqual([rowsToCsv(HOST_ROWS)]);
    expect(await clickData(mount({}, true))).toEqual([rowsToCsv(SM_ROWS)]);
  });

  it("the Image button still exports the mounted rows", async () => {
    const host = mount({ downloadRows: HOST_ROWS });
    host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download image (PNG)"]')!.click();
    await Promise.resolve();
    expect(vi.mocked(exportChartPng)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(exportChartPng).mock.calls[0]![1]).toBe(LINE_ROWS);
  });
});
