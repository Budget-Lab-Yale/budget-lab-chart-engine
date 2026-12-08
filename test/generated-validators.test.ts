// The precompiled (Ajv standalone) validators in src/spec/generated/ replace runtime `ajv.compile`
// in src/spec/validate.ts and src/spec/table-validate.ts, so the browser bundle can validate without
// `new Function` (AGENTS.md: no eval in shipped code). Two ways they can go wrong silently:
//
//   1. Stale: a schema edit without `npm run gen:validators` leaves the committed validator checking
//      the OLD schema. Nothing else fails — the TS type and the docs gates read schema.ts directly.
//   2. Divergent: the generator configures Ajv differently from how the runtime compile did, so the
//      same spec yields different errors (or a different verdict) than before the switch.
//
// The runtime Ajv compile lives here, test-only, as the reference the precompiled code must match.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import type { ErrorObject } from "ajv";
import { parse as parseYaml } from "yaml";
import { CHART_SPEC_SCHEMA } from "../src/spec/schema";
import { TABLE_SPEC_SCHEMA } from "../src/spec/table-schema";
import { formatAjvError } from "../src/spec/validate";
import precompiledChart from "../src/spec/generated/chart-spec-validator.js";
import precompiledTable from "../src/spec/generated/table-spec-validator.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("generated validators", () => {
  it("generated validators are up to date", () => {
    // The generator bundles schema.ts with esbuild, which cannot run inside vitest's realm, so it
    // runs in a real Node child and prints what it WOULD write instead of writing it.
    const out = execFileSync(process.execPath, [join(ROOT, "scripts/gen-validators.mjs"), "--print"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = JSON.parse(out) as Record<string, string>;
    const names = Object.keys(files).sort();
    expect(names).toEqual([
      "src/spec/generated/chart-spec-validator.d.ts",
      "src/spec/generated/chart-spec-validator.js",
      "src/spec/generated/table-spec-validator.d.ts",
      "src/spec/generated/table-spec-validator.js",
    ]);
    for (const name of names) {
      const committed = readFileSync(join(ROOT, name), "utf8");
      // Byte for byte, so a CRLF checkout that slipped past .gitattributes fails too.
      expect(committed === files[name], `${name} is stale: run \`npm run gen:validators\``).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Precompiled vs runtime
// ---------------------------------------------------------------------------------------------

/** Every chart spec fixture under test/fixtures/** (the chart.yaml files). */
function fixtureSpecs(): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.ya?ml$/.test(e.name)) out.push([p.slice(ROOT.length + 1), parseYaml(readFileSync(p, "utf8"))]);
    }
  };
  walk(join(ROOT, "test/fixtures"));
  return out;
}

const BASE = { chartType: "line", title: "T", xAxisType: "temporal", series_order: ["A", "B"], data: "data.csv" };
const omit = (key: string) => Object.fromEntries(Object.entries(BASE).filter(([k]) => k !== key));

/** Invalid specs, one per kind of structural failure the schema can report (plus a pile-up). Each is
 *  asserted invalid below, so a mutant that stops failing is caught rather than silently agreeing. */
const MUTANTS: Array<[string, unknown]> = [
  ["unknown top-level property", { ...BASE, xAxisTpye: "temporal" }],
  ["chartType enum", { ...BASE, chartType: "pie" }],
  ["missing required title", omit("title")],
  ["missing required data", omit("data")],
  ["wrong type title", { ...BASE, title: 5 }],
  ["empty title (minLength)", { ...BASE, title: "" }],
  ["duplicate series_order (uniqueItems)", { ...BASE, series_order: ["A", "B", "A"] }],
  ["yAxisPolicy.max above the bound", { ...BASE, yAxisPolicy: { max: 1e301 } }],
  ["yAxisPolicy.min below the bound", { ...BASE, yAxisPolicy: { min: -1e301 } }],
  ["autoWiden step 0 (exclusiveMinimum)", { ...BASE, yAxisPolicy: { autoWiden: { step: 0 } } }],
  ["tooltip_decimals non-integer", { ...BASE, tooltip_decimals: 1.5 }],
  ["tooltip_decimals above maximum", { ...BASE, tooltip_decimals: 11 }],
  ["title_selectors key pattern", { ...BASE, title_selectors: { "bad key": { options: [{ id: "a", label: "A" }] } } }],
  ["title_selectors empty options (minItems)", { ...BASE, title_selectors: { k: { options: [] } } }],
  ["nested unknown property", { ...BASE, annotations: { xAxis: [{ x: "2020-01-01", bogus: 1 }] } }],
  ["data of the wrong type (anyOf)", { ...BASE, data: 5 }],
  ["remote data missing format", { ...BASE, data: { url: "https://example.org/d.csv" } }],
  ["remote data format enum", { ...BASE, data: { url: "https://example.org/d.csv", format: "xml" } }],
  ["gap_annotation half an object", { ...BASE, gap_annotation: { series_a: "A" } }],
  ["null spec", null],
  ["array spec", []],
  ["string spec", "line"],
  ["many errors at once", { chartType: "pie", title: 3, xAxisType: "time", series_order: ["A", "A"], extra: true }],
];

const TABLE_BASE = { title: "T", data: "d.csv", stub: ["row"], header: ["col"], value: "v" };
const TABLE_MUTANTS: Array<[string, unknown]> = [
  ["valid", TABLE_BASE],
  ["unknown property", { ...TABLE_BASE, bogus: 1 }],
  ["missing required value", { title: "T", data: "d.csv", stub: ["row"], header: ["col"] }],
  ["empty title", { ...TABLE_BASE, title: "" }],
  ["stub entry of the wrong shape", { ...TABLE_BASE, stub: [{ nope: 1 }] }],
  ["null spec", null],
];

type Validator = ((data: unknown) => boolean) & { errors?: ErrorObject[] | null };

function runtimeValidator(schema: object): Validator {
  return new Ajv({ allErrors: true }).compile(schema) as Validator;
}

/** Verdict and errors as plain data, so the two validators' results compare structurally. */
function run(v: Validator, spec: unknown) {
  const valid = v(spec);
  return { valid, errors: JSON.parse(JSON.stringify(v.errors ?? null)) as ErrorObject[] | null };
}

describe("precompiled and runtime Ajv agree", () => {
  const runtimeChart = runtimeValidator(CHART_SPEC_SCHEMA);
  const runtimeTable = runtimeValidator(TABLE_SPEC_SCHEMA);
  const fixtures = fixtureSpecs();

  it("finds the spec fixtures (guards the walk)", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(5);
  });

  it.each(fixtures)("chart fixture %s: both accept it", (_name, spec) => {
    expect(run(runtimeChart, spec)).toEqual({ valid: true, errors: null });
    expect(run(precompiledChart as Validator, spec)).toEqual({ valid: true, errors: null });
  });

  it.each(MUTANTS)("chart mutant (%s): same errors, same formatted messages", (_name, spec) => {
    const runtime = run(runtimeChart, spec);
    const pre = run(precompiledChart as Validator, spec);
    expect(runtime.valid).toBe(false);
    expect(runtime.errors!.length).toBeGreaterThan(0);
    expect(pre).toEqual(runtime);
    expect(pre.errors!.map((e) => formatAjvError(e, spec))).toEqual(runtime.errors!.map((e) => formatAjvError(e, spec)));
  });

  it("has at least 20 chart mutants", () => {
    expect(MUTANTS.length).toBeGreaterThanOrEqual(20);
  });

  it.each(TABLE_MUTANTS)("table spec (%s): same verdict and errors", (name, spec) => {
    const runtime = run(runtimeTable, spec);
    expect(runtime.valid).toBe(name === "valid");
    expect(run(precompiledTable as Validator, spec)).toEqual(runtime);
  });
});
