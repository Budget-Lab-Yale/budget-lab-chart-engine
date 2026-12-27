// `tbl-chart freeze`: the frozen copy the LaTeX print port reads in place of a URL. The file names,
// the sidecar's keys and the warning texts are a contract with that port.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, runFreeze, runRender, runValidate } from "../src/cli/index";
import { frozenCsv } from "../src/cli/freeze";
import { loadData, parseCsv } from "../src/data/load";
import type { DataSource } from "../src/spec/types";

/** A strict RFC 4180 reader sharing no code with the engine's: no trimming, no blank-row skipping, no
 *  line-end conversion. LF is accepted as the record separator. */
function rfc4180(text: string): string[][] {
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\n|$)/y;
  const out: string[][] = [];
  let record: string[] = [];
  while (field.lastIndex < text.length) {
    const at = field.lastIndex;
    const m = field.exec(text);
    if (!m) throw new Error(`not RFC 4180 at ${at}`);
    record.push(m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]!);
    if (m[3] !== ",") {
      out.push(record);
      record = [];
    }
  }
  return out;
}

let served: { status: number; body: string };
let hits = 0;
let server: http.Server;
let base: string;
let dir: string;

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    hits++;
    res.writeHead(served.status).end(served.body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "freeze-"));
  hits = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string): string => join(dir, name);
const text = (name: string): string => readFileSync(file(name), "utf8");
const MAP = "map: { timeField: yr, seriesField: who, valueField: amt }";
const RECORDS = [
  { note: 'He said "hi", twice', yr: "2020-01-01", who: "Trade, etc.", amt: 1.5 },
  { note: "two\nlines", yr: "2021-01-01", who: "Trade, etc.", amt: null, extra: true },
];

function write(data: string, name = "chart.yaml"): string {
  writeFileSync(file(name), `chartType: line\ntitle: t\nxAxisType: temporal\ndata: ${data}\n`);
  return file(name);
}
const serve = (body: unknown, status = 200): void => {
  served = { status, body: typeof body === "string" ? body : JSON.stringify(body) };
};
const jsonSpec = (): string => write(`{ url: "${base}/d.json", format: json, ${MAP} }`);

/** The frozen file, read by both readers, holds `rows`; an absent field reads as empty. */
function expectReadsBack(csv: string, rows: Array<Record<string, string>>): void {
  const [header, ...records] = rfc4180(csv);
  const filled = rows.map((r) => Object.fromEntries(header!.map((c) => [c, r[c] ?? ""])));
  expect(new Set(header)).toEqual(new Set(rows.flatMap((r) => Object.keys(r))));
  expect(records.map((r) => Object.fromEntries(header!.map((c, i) => [c, r[i]])))).toEqual(filled);
  expect(records.every((r) => r.length === header!.length)).toBe(true);
  expect(parseCsv(csv)).toEqual(filled);
}

describe("tbl-chart freeze", () => {
  it("writes a mapped JSON source's rows, and a sidecar describing them", async () => {
    serve(RECORDS);
    const spec = jsonSpec();
    const before = Date.now();
    expect(await runFreeze(spec)).toMatchObject({ exitCode: 0 });

    expect(text("data.frozen.csv")).toBe(
      "time,series,value,note,extra\n" +
        '2020-01-01,"Trade, etc.",1.5,"He said ""hi"", twice",\n' +
        '2021-01-01,"Trade, etc.",,"two\nlines",true\n',
    );
    const source: DataSource = {
      url: `${base}/d.json`,
      format: "json",
      map: { timeField: "yr", seriesField: "who", valueField: "amt" },
    };
    expectReadsBack(text("data.frozen.csv"), await loadData(source));

    const sidecar = JSON.parse(text("data.frozen.json"));
    expect(Object.keys(sidecar)).toEqual(["url", "fetched_at", "sha256", "rows", "engine"]);
    expect(sidecar.url).toBe(`${base}/d.json`);
    expect(sidecar.fetched_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(Date.parse(sidecar.fetched_at)).toBeGreaterThanOrEqual(before);
    expect(sidecar.sha256).toBe(createHash("sha256").update(readFileSync(file("data.frozen.csv"))).digest("hex"));
    expect(sidecar.rows).toBe(2);
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(sidecar.engine).toMatch(/^\S+ \(([0-9a-f]{40}|unknown)\)$/);
    expect(sidecar.engine.startsWith(`${version} (`)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(["chart.yaml", "data.frozen.csv", "data.frozen.json"]);
  });

  it("writes a CSV source without its byte-order mark or CRLF, map not applied", async () => {
    serve('\uFEFFseries,time,value,note\r\na,2020-01-01,1,"x\r\ny"\r\n');
    const spec = write(`{ url: "${base}/d.csv", format: csv, ${MAP} }`);
    expect((await runFreeze(spec)).exitCode).toBe(0);
    expect(text("data.frozen.csv")).toBe('time,series,value,note\n2020-01-01,a,1,"x\ny"\n');
  });

  it("has nothing to freeze for a local file, in every form that validates", async () => {
    writeFileSync(file("d.csv"), "time,value\n2020-01-01,1\n");
    for (const data of ["d.csv", "{ file: d.csv }"]) {
      for (const check of [false, true]) {
        const r = await runFreeze(write(data), { check });
        expect(r.exitCode).toBe(0);
        expect(r.message).toContain("nothing to freeze");
      }
    }
    expect(readdirSync(dir).sort()).toEqual(["chart.yaml", "d.csv"]);
  });

  it("refuses local JSON and a local map, which the engine does not accept", async () => {
    for (const data of ["{ file: d.json, format: json }", `{ file: d.csv, ${MAP} }`]) {
      expect((await runFreeze(write(data))).exitCode).toBe(1);
    }
  });

  it("leaves an existing copy untouched when the fetch or the data is refused", async () => {
    serve(RECORDS);
    const spec = jsonSpec();
    await runFreeze(spec);
    const csv = text("data.frozen.csv");
    const sidecar = text("data.frozen.json");
    for (const [body, status, message] of [
      ["gone", 404, /data load failed: loadData: HTTP 404/],
      [{ a: 1 }, 200, /is not an array/],
      ["<html>", 200, /data load failed/],
      [[{ yr: "2020-01-01", who: "a", amt: "n/a" }], 200, /n\/a/],
      [[], 200, /./],
      [[{ yr: "2020-01-01", who: "a", amt: 1, " pad ": "x" }], 200, /do not read back/],
    ] as const) {
      serve(body, status);
      const r = await runFreeze(spec);
      expect(r.exitCode).toBe(1);
      expect(r.message).toMatch(message);
      expect(text("data.frozen.csv")).toBe(csv);
      expect(text("data.frozen.json")).toBe(sidecar);
    }
    expect(readdirSync(dir)).toHaveLength(3);
  });

  it("leaves an existing copy untouched when the second file cannot be written", async () => {
    serve(RECORDS);
    const spec = jsonSpec();
    await runFreeze(spec);
    const csv = text("data.frozen.csv");
    mkdirSync(file(`data.frozen.json.${process.pid}.tmp`));
    serve([{ yr: "2022-01-01", who: "b", amt: 9 }]);
    const r = await runFreeze(spec).catch((e: Error) => ({ exitCode: 1, message: e.message }));
    expect(r.exitCode).toBe(1);
    expect(text("data.frozen.csv")).toBe(csv);
  });
});

describe("tbl-chart freeze --check, and validate's warning", () => {
  const WARNING = (problem: string): string =>
    `warning: print needs a frozen copy of data.url, and ${problem}; run \`tbl-chart freeze chart.yaml\` (the web chart does not use it)`;

  it("agree on a missing, current, edited, mismatched and unreadable copy", async () => {
    serve(RECORDS);
    const spec = jsonSpec();
    const expectProblem = async (problem: string): Promise<void> => {
      hits = 0;
      const files = readdirSync(dir);
      const check = await runFreeze(spec, { check: true });
      expect(check).toMatchObject({ exitCode: 1 });
      expect(check.message).toContain(`frozen copy missing or stale: ${problem}`);
      expect(hits).toBe(0);
      expect(readdirSync(dir)).toEqual(files);
      const v = await runValidate(spec);
      expect(v.exitCode).toBe(0);
      expect(v.message).toContain(WARNING(problem));
    };

    await expectProblem("there is no data.frozen.csv");
    await runFreeze(spec);
    hits = 0;
    const ok = await runFreeze(spec, { check: true });
    expect(ok.exitCode).toBe(0);
    expect(ok.message).toContain("cannot be checked without fetching");
    expect(hits).toBe(0);
    expect((await runValidate(spec)).message).not.toContain("warning");

    const csv = text("data.frozen.csv");
    const sidecar = text("data.frozen.json");
    writeFileSync(file("data.frozen.csv"), csv.replace(/\n/g, "\r\n"));
    await expectProblem("data.frozen.csv does not match the sha256 in data.frozen.json");
    writeFileSync(file("data.frozen.csv"), csv);
    writeFileSync(file("data.frozen.json"), sidecar.replace("/d.json", "/old.json"));
    await expectProblem("data.frozen.json is for a different url than the spec's");
    writeFileSync(file("data.frozen.json"), "{");
    await expectProblem("data.frozen.json is not valid JSON");
    rmSync(file("data.frozen.json"));
    await expectProblem("there is no data.frozen.json");
  });

  it("never draws from the copy", async () => {
    serve(RECORDS);
    const spec = jsonSpec();
    const page = async (): Promise<string> => {
      const out = file("o.html");
      expect((await runRender(spec, { outPath: out, liveBundleJs: "x", css: "" })).exitCode).toBe(0);
      return text("o.html");
    };
    const without = await page();
    writeFileSync(file("data.frozen.csv"), "time,series,value\n1999-01-01,wrong,7\n");
    writeFileSync(file("data.frozen.json"), "{}");
    expect(await page()).toBe(without);
  });

  it("warns that map is ignored on CSV, and only there", async () => {
    const text = 'warning: data.map is ignored when data.format is "csv"';
    serve("time,value\n2020-01-01,1\n");
    expect((await runValidate(write(`{ url: "${base}/d", format: csv, ${MAP} }`))).message).toContain(text);
    expect((await runValidate(write(`{ url: "${base}/d", format: csv }`))).message).not.toContain(text);
    serve(RECORDS);
    expect((await runValidate(jsonSpec())).message).not.toContain(text);
  });

  it("the command line passes --check through and returns the exit code", async () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      serve(RECORDS);
      const spec = jsonSpec();
      expect(await main(["node", "tbl-chart", "freeze"])).toBe(1);
      expect(await main(["node", "tbl-chart", "freeze", spec, "--check"])).toBe(1);
      expect(await main(["node", "tbl-chart", "freeze", spec])).toBe(0);
      expect(await main(["node", "tbl-chart", "freeze", spec, "--check"])).toBe(0);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  });
});

describe("frozenCsv round trip", () => {
  it("keeps the cells and columns a lenient writer loses", () => {
    for (const rows of [
      [{ time: "a\nb", value: "\n" }, { time: "", value: "" }, { time: " pad ", value: '"' }],
      [{ time: "1", "": "stray" }, { time: "2", "": "" }],
      [{ "": "", b: "" }, { "": "x", b: "" }],
      [{ value: "1", "a,b": "#c", 'q"q': "é, –", "line\nbreak": "" }],
    ] as Array<Array<Record<string, string>>>) {
      expectReadsBack(frozenCsv(rows), rows);
    }
  });

  it("puts time, series and value first, then the rest in first-seen order", () => {
    const rows = [{ z: "1", value: "2", time: "3" }, { a: "4", series: "5", z: "6" }] as Array<Record<string, string>>;
    expect(frozenCsv(rows)).toBe("time,series,value,z,a\n3,,2,1,\n,5,,6,4\n");
  });

  it("writes a carriage return in a cell as LF, as the engine's CSV loader reads it", () => {
    expect(frozenCsv([{ time: "a\r\nb\rc", value: "1" }])).toBe('time,value\n"a\nb\nc",1\n');
  });
});
