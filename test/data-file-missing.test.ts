// A data file that is not there, or is a folder, is reported in the print port's words, which name the file; any
// other failure to load keeps its cause.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runValidate } from "../src/cli/index";

const SPECS = {
  chart: (data: string) => `chartType: line\ntitle: T\nxAxisType: numeric\ndata: ${data}\n`,
  "chart, data.file": (data: string) => `chartType: line\ntitle: T\nxAxisType: numeric\ndata: { file: ${data} }\n`,
  table: (data: string) => `title: T\ndata: ${data}\nstub: [row]\nheader: [col]\nvalue: v\n`,
};

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "tbl-missing-"));
  await mkdir(join(dir, "folder.csv"));
  await writeFile(join(dir, "torn.csv"), 'a,b\n"x,1\n');
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe.each(Object.entries(SPECS))("%s", (_name, spec) => {
  const validate = async (data: string) => {
    const path = join(dir, "spec.yaml");
    await writeFile(path, spec(data));
    const { exitCode, message } = await runValidate(path);
    expect(exitCode).toBe(1);
    expect(message.startsWith(`${path}: `)).toBe(true);
    return message.slice(path.length + 2);
  };

  it("a missing data file is named", async () => {
    expect(await validate("gone.csv")).toBe(`cannot find the data file ${join(dir, "gone.csv")}`);
    expect(await validate("no-folder/gone.csv")).toBe(`cannot find the data file ${join(dir, "no-folder", "gone.csv")}`);
  });

  it("a folder is reported as a missing file is", async () => {
    expect(await validate("folder.csv")).toBe(`cannot find the data file ${join(dir, "folder.csv")}`);
    expect(await validate("folder.csv/")).toBe(`cannot find the data file ${join(dir, "folder.csv")}`);
  });

  it("a file that is there and cannot be read is not called missing", async () => {
    expect(await validate("torn.csv")).toMatch(/^data load failed: .*no closing quote/);
  });
});
