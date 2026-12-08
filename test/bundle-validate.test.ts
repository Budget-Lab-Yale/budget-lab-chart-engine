// The browser validators (`BudgetLabValidate.validateChart` / `validateTableSpec` /
// `validateTableData`), run from the built IIFE (.tmp/standalone-validate.js, the same entry
// scripts/build.mjs ships as dist/embed/validate.js) executed as a <script> in jsdom, as a page would.
// A source-level import would not catch the bundle failing to export them, or the precompiled
// validator failing to resolve its ajv runtime helpers once bundled.
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { parse as parseYaml } from "yaml";
import { BUNDLE_PATH, VALIDATE_BUNDLE_PATH } from "./setup/global-build";
import { validateChart } from "../src/spec/validate";
import { loadData } from "../src/data/load";
import { runValidate } from "../src/cli/index";
import type { TidyRow } from "../src/data/index";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface Result { valid: boolean; errors: string[] }
interface BundleApi {
  validateChart(spec: unknown, rows?: TidyRow[]): Result;
  validateTableSpec(spec: unknown): Result;
  validateTableData(spec: unknown, rows: TidyRow[]): Result;
}

/** A jsdom page that has run each bundle, in order, as a <script> element (no eval in the repo). */
function pageWith(...bundles: string[]): Record<string, unknown> {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "dangerously", pretendToBeVisual: true });
  for (const path of bundles) {
    const script = dom.window.document.createElement("script");
    script.textContent = readFileSync(path, "utf8");
    dom.window.document.body.appendChild(script);
  }
  return dom.window as unknown as Record<string, unknown>;
}

let api: BundleApi;
beforeAll(() => {
  api = pageWith(VALIDATE_BUNDLE_PATH).BudgetLabValidate as BundleApi;
});

/** The result as plain data: the bundle's arrays belong to the jsdom realm. */
const plain = (r: Result): Result => JSON.parse(JSON.stringify(r)) as Result;

describe("the validate bundle and the live bundle are separate", () => {
  const VALIDATORS = ["validateChart", "validateTableSpec", "validateTableData"];

  it("live.js exposes no validator on BudgetLabChart", () => {
    const chart = pageWith(BUNDLE_PATH).BudgetLabChart as Record<string, unknown>;
    expect(typeof chart.mountChart).toBe("function");
    for (const name of VALIDATORS) expect(chart[name], name).toBeUndefined();
  });

  it("validate.js exposes exactly the three validators, on BudgetLabValidate only", () => {
    const win = pageWith(VALIDATE_BUNDLE_PATH);
    expect(Object.keys(win.BudgetLabValidate as object).sort()).toEqual([...VALIDATORS].sort());
    expect(win.BudgetLabChart).toBeUndefined();
  });

  it.each([
    ["validate.js before live.js", [VALIDATE_BUNDLE_PATH, BUNDLE_PATH]],
    ["validate.js after live.js", [BUNDLE_PATH, VALIDATE_BUNDLE_PATH]],
  ])("%s leaves both globals intact", (_label, order) => {
    const win = pageWith(...order);
    const chart = win.BudgetLabChart as Record<string, unknown>;
    const validate = win.BudgetLabValidate as BundleApi;
    expect(typeof chart.mountChart).toBe("function");
    expect(typeof chart.mountTable).toBe("function");
    expect(typeof chart.buildExportSvg).toBe("function");
    for (const name of VALIDATORS) expect(typeof (validate as unknown as Record<string, unknown>)[name], name).toBe("function");
    expect(validate.validateChart(null).valid).toBe(false);
  });
});

describe("BudgetLabValidate validators on the validate bundle", () => {
  it("exports validateChart, validateTableSpec and validateTableData", () => {
    expect(typeof api.validateChart).toBe("function");
    expect(typeof api.validateTableSpec).toBe("function");
    expect(typeof api.validateTableData).toBe("function");
  });

  it("validateChart({chartType: 'line'}) returns the same errors as the node validateChart", () => {
    const spec = { chartType: "line" };
    const node = validateChart(spec);
    expect(node.valid).toBe(false);
    expect(node.errors.length).toBeGreaterThan(0);
    expect(plain(api.validateChart(spec))).toEqual(node);
  });

  it("a valid fixture returns no errors, with and without its rows", async () => {
    const dir = join(ROOT, "test/fixtures/sample-chart");
    const spec = parseYaml(readFileSync(join(dir, "chart.yaml"), "utf8"));
    const rows = await loadData("data.csv", { baseDir: dir });
    expect(plain(api.validateChart(spec))).toEqual({ valid: true, errors: [] });
    expect(plain(api.validateChart(spec, rows))).toEqual({ valid: true, errors: [] });
  });

  it("validateChart(null) returns errors and does not throw", () => {
    const r = plain(api.validateChart(null));
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual(validateChart(null).errors);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it.each([[undefined], [5], ["line"], [[]], [{ stub: 3 }]])(
    "a malformed spec (%j) gets errors back, chart or table, rather than a throw",
    (spec) => {
      for (const r of [api.validateChart(spec), api.validateTableSpec(spec), api.validateChart(spec, [])]) {
        expect(r.valid).toBe(false);
        expect(r.errors.length).toBeGreaterThan(0);
      }
    },
  );

  it("validateTableData can throw on a spec validateTableSpec rejected", () => {
    const spec = { title: "T", data: "data.csv" };
    expect(api.validateTableSpec(spec).valid).toBe(false);
    expect(() => api.validateTableData(spec, [{ a: "1" }] as unknown as TidyRow[])).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------
// CONFIG-SPEC Customisation › validateChart: "returns the same errors as the CLI"
// ---------------------------------------------------------------------------------------------

/** Writes spec + CSV to a fresh folder, runs `tbl-chart validate` on it, and returns the CLI's error
 *  lines without their spec-path prefix, along with the spec and the rows the CLI's loader reads. */
async function cli(spec: Record<string, unknown>, csv: string) {
  const dir = mkdtempSync(join(tmpdir(), "tbl-bundle-validate-"));
  const specPath = join(dir, "chart.yaml");
  writeFileSync(specPath, JSON.stringify(spec)); // JSON is YAML
  writeFileSync(join(dir, "data.csv"), csv);
  const res = await runValidate(specPath);
  expect(res.exitCode).toBe(1);
  const prefix = `${resolve(specPath)}: `;
  const lines = res.message.split("\n");
  for (const l of lines) expect(l.startsWith(prefix)).toBe(true);
  const rows = await loadData("data.csv", { baseDir: dir });
  return { errors: lines.map((l) => l.slice(prefix.length)), rows };
}

const LINE = { chartType: "line", title: "T", xAxisType: "temporal", series_order: ["A", "B"], data: "data.csv" };
const LINE_CSV = "time,series,value\n2024-01-01,A,1\n2024-01-01,B,2\n";
const TABLE = { title: "T", data: "data.csv", stub: ["row"], header: ["col"], value: "v" };
const TABLE_CSV = "row,col,v\nr1,c1,1\n";

describe("CONFIG-SPEC Customisation: validateChart returns the same errors as the CLI", () => {
  it("structural errors on a chart spec", async () => {
    const spec = { ...LINE, series_order: ["A", "A"], bogus: 1, chartType: "pie" };
    const { errors, rows } = await cli(spec, LINE_CSV);
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(plain(api.validateChart(spec, rows)).errors).toEqual(errors);
  });

  it("data errors on a structurally valid chart spec", async () => {
    const spec = { ...LINE, series_order: ["A", "Z"] };
    const { errors, rows } = await cli(spec, "time,series,value\n2024-01-01,A,1\nnot-a-date,A,x\n");
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(plain(api.validateChart(spec, rows)).errors).toEqual(errors);
  });

  it("cross-field errors on a schema-valid chart spec", async () => {
    const spec = { ...LINE, chartType: "scatter", series_order: undefined };
    const { errors, rows } = await cli(spec, LINE_CSV);
    expect(errors.some((e) => e.includes('requires xAxisType "numeric"'))).toBe(true);
    expect(plain(api.validateChart(spec, rows)).errors).toEqual(errors);
  });

  it("none of the CLI's warnings: a spec the CLI passes with a warning is valid with no errors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tbl-bundle-validate-"));
    const specPath = join(dir, "chart.yaml");
    const spec = { ...LINE, yAxisPolicy: { min: 100 } };
    writeFileSync(specPath, JSON.stringify(spec));
    writeFileSync(join(dir, "data.csv"), LINE_CSV);
    const res = await runValidate(specPath);
    expect(res.exitCode).toBe(0);
    expect(res.message).toContain("warning: yAxisPolicy.min (100) is above every value");
    const rows = await loadData("data.csv", { baseDir: dir });
    expect(plain(api.validateChart(spec, rows))).toEqual({ valid: true, errors: [] });
  });

  it("structural errors on a table spec (validateTableSpec)", async () => {
    const spec = { ...TABLE, bogus: 1, title: "" };
    const { errors } = await cli(spec, TABLE_CSV);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(plain(api.validateTableSpec(spec)).errors).toEqual(errors);
  });

  it("data errors on a valid table spec (validateTableData)", async () => {
    const spec = { ...TABLE, value: "missing" };
    const { errors, rows } = await cli(spec, TABLE_CSV);
    expect(plain(api.validateTableSpec(spec))).toEqual({ valid: true, errors: [] });
    expect(errors.length).toBeGreaterThan(0);
    expect(plain(api.validateTableData(spec, rows)).errors).toEqual(errors);
  });
});
