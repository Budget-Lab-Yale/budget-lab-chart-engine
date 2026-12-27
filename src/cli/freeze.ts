// `tbl-chart freeze`: a frozen copy of a remote source, for the LaTeX print port. LuaLaTeX cannot
// fetch a URL, and print does not re-implement the engine's JSON reading or `data.map`, so it reads
// `data.frozen.csv` beside the chart and `data.frozen.json`, which says where the copy came from.
//
// The file names and the sidecar's keys are a contract with the print port: do not rename them.
// The engine never draws from the copy. The web chart keeps loading from the URL.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../data/load";
import { csvColumns, quoteCsvField } from "../data/csv-browser";
import { ownValue } from "../spec/own-key";
import { validateSpec } from "../spec/validate";
import { validateTableSpec } from "../spec/table-validate";
import { isTableSpec } from "./table-detect";
import { loadSpecAndRows } from "./load-spec";
import type { ChartSpec } from "../spec/types";
import type { TidyRow } from "../data/index";

export const FROZEN_CSV = "data.frozen.csv";
export const FROZEN_SIDECAR = "data.frozen.json";

/** `data.frozen.json` for a `url` source. */
export interface FrozenSidecar {
  url: string;
  /** ISO 8601, UTC. */
  fetched_at: string;
  /** Hex, of data.frozen.csv's bytes. */
  sha256: string;
  rows: number;
  /** `<package version> (<commit>)`. */
  engine: string;
}

export interface FreezeResult {
  exitCode: number;
  message: string;
}

/** The URL a spec's data comes from, or null when print can read the source itself (a CSV file). */
function sourceUrl(spec: unknown): string | null {
  const data = (spec as { data?: unknown } | null)?.data;
  if (typeof data !== "object" || data === null || !("url" in data)) return null;
  return String(data.url);
}

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** CRLF and a lone CR become LF, as parseCsv reads them: a cell from JSON that kept its CR would come
 *  back different through the engine's loader. */
const lf = (s: string): string => s.replace(/\r\n?/g, "\n");

/** Whether UTF-8 holds `s` unchanged: half of a surrogate pair, which JSON can escape, becomes U+FFFD. */
const survivesUtf8 = (s: string): boolean => Buffer.from(s, "utf8").toString("utf8") === s;
const NOT_UTF8 = "the text has half of a surrogate pair, which UTF-8 cannot hold";

/**
 * The rows as the bytes of `data.frozen.csv`: `time`, `series` and `value` first, where present, then
 * the other columns in first-seen order.
 *
 * Unlike `rowsToCsv` (the reader's download), two things parseCsv would drop are written as `""`: a
 * blank column name, and the cells of a row that is blank throughout.
 *
 * Throws when the bytes do not read back to the same rows: a cell or column name UTF-8 cannot hold, or
 * a JSON field name with spaces at its ends, which parseCsv trims. Rows are numbered as validation
 * numbers them, the first being row 2. A cell the source record does not have is written, and compared, as
 * empty.
 */
export function frozenCsv(rows: TidyRow[]): Buffer {
  const columns = csvColumns(rows);
  const cells = rows.map((row) => columns.map((c) => lf(ownValue(row, c) ?? "")));
  for (const c of columns) if (!survivesUtf8(c)) throw new Error(`column ${JSON.stringify(c)}: ${NOT_UTF8}`);
  cells.forEach((r, i) => {
    const bad = r.findIndex((c) => !survivesUtf8(c));
    if (bad >= 0) throw new Error(`row ${i + 2}: ${columns[bad]}: ${NOT_UTF8}`);
  });
  const header = columns.map((c) => (c === "" ? '""' : quoteCsvField(c))).join(",");
  const lines = cells.map((r) => (r.every((c) => c === "") ? r.map(() => '""') : r.map(quoteCsvField)).join(","));
  const bytes = Buffer.from([header, ...lines].join("\n") + "\n", "utf8");

  const back = parseCsv(bytes.toString("utf8"));
  const same =
    back.length === cells.length &&
    back.every((row, i) => Object.keys(row).length === columns.length && columns.every((c, j) => ownValue(row, c) === cells[i]![j]));
  if (!same) throw new Error("the rows do not read back from CSV unchanged (check the source's column names)");
  return bytes;
}

/** This engine's version and commit. The commit is the checkout's, or for an engine npm installed from
 *  git, the one npm recorded beside it; `unknown` when neither is there. */
async function engineId(): Promise<string> {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string };
  let commit: string | undefined;
  try {
    if (existsSync(join(root, ".git"))) {
      commit = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } else {
      const lock = JSON.parse(await readFile(join(root, "..", ".package-lock.json"), "utf8")) as {
        packages?: Record<string, { resolved?: string }>;
      };
      commit = /#([0-9a-f]{40})$/.exec(lock.packages?.[`node_modules/${basename(root)}`]?.resolved ?? "")?.[1];
    }
  } catch {
    // No git, or no install record: the version alone still identifies a release.
  }
  return `${version} (${commit || "unknown"})`;
}

/** Whether an object in `json`, valid JSON, names one of its own top-level keys twice. JSON.parse keeps the
 *  last value and says nothing; print refuses the file. Keys are compared as read, escapes decoded. */
function repeatsKey(json: string): boolean {
  const seen = new Set<string>();
  let depth = 0;
  // Strings are taken whole, so a brace or a key-like text inside one is never looked at.
  for (const [token, colon] of json.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}[\]]/g)) {
    if (token === "{" || token === "[") depth++;
    else if (token === "}" || token === "]") depth--;
    else if (colon && depth === 1) {
      const key = JSON.parse(token.slice(0, -colon.length)) as string;
      if (seen.has(key)) return true;
      seen.add(key);
    }
  }
  return false;
}

/**
 * What is wrong with the frozen copy in `dir`, or null when there is nothing to freeze or the copy and
 * its sidecar agree with each other and with the spec's URL. Never fetches, so it cannot say whether the
 * remote data has changed since. Never throws: `validate` must not fail because of a file the web chart
 * does not use.
 */
export async function frozenCopyProblem(spec: unknown, dir: string): Promise<string | null> {
  const url = sourceUrl(spec);
  if (url === null) return null;

  /** The file's bytes, or what is wrong with it. */
  const read = async (name: string): Promise<Buffer | string> => {
    try {
      return await readFile(join(dir, name));
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT" ? `there is no ${name}` : `${name} cannot be read`;
    }
  };
  const csv = await read(FROZEN_CSV);
  if (typeof csv === "string") return csv;
  const sidecarText = await read(FROZEN_SIDECAR);
  if (typeof sidecarText === "string") return sidecarText;

  let sidecar: Partial<FrozenSidecar> | null;
  try {
    const json = sidecarText.toString("utf8");
    sidecar = JSON.parse(json) as Partial<FrozenSidecar> | null;
    if (repeatsKey(json)) throw new Error("a key twice");
  } catch {
    return `${FROZEN_SIDECAR} is not valid JSON`;
  }
  if (sidecar?.url !== url) return `${FROZEN_SIDECAR} is for a different url than the spec's`;
  if (sidecar.sha256 !== sha256(csv)) return `${FROZEN_CSV} does not match the sha256 in ${FROZEN_SIDECAR}`;
  return null;
}

/** `validate`'s warning for a spec that needs a frozen copy and has none, or a stale one. */
export async function frozenCopyWarnings(spec: unknown, specPath: string): Promise<string[]> {
  const problem = await frozenCopyProblem(spec, dirname(specPath));
  return problem === null
    ? []
    : [`print needs a frozen copy of data.url, and ${problem}; run \`tbl-chart freeze ${basename(specPath)}\` (the web chart does not use it)`];
}

/** Replace both files or neither. Both are written under temporary names first; if the sidecar then
 *  cannot be replaced, the CSV that was there is put back (or the new one removed, if there was none). */
async function writeCopy(dir: string, csv: Buffer, sidecar: FrozenSidecar): Promise<void> {
  const csvPath = join(dir, FROZEN_CSV);
  const sidecarPath = join(dir, FROZEN_SIDECAR);
  const [newCsv, newSidecar, oldCsv] = [`${csvPath}.new`, `${sidecarPath}.new`, `${csvPath}.old`].map(
    (p) => `${p}.${process.pid}.tmp`,
  ) as [string, string, string];
  try {
    await writeFile(newCsv, csv);
    await writeFile(newSidecar, JSON.stringify(sidecar, null, 2) + "\n", "utf8");
    const hadCsv = existsSync(csvPath);
    if (hadCsv) await copyFile(csvPath, oldCsv);

    await rename(newCsv, csvPath);
    try {
      await rename(newSidecar, sidecarPath);
    } catch (err) {
      try {
        if (hadCsv) await rename(oldCsv, csvPath);
        else await rm(csvPath);
      } catch {
        throw new Error(
          `${(err as Error).message}; ${FROZEN_CSV} is new and could not be put back, so ${FROZEN_SIDECAR} is stale: freeze again`,
        );
      }
      throw err;
    }
  } finally {
    // A leftover temporary file is harmless, and must not hide the error above.
    for (const p of [newCsv, newSidecar, oldCsv]) await rm(p, { force: true }).catch(() => {});
  }
}

/** Run `tbl-chart freeze <spec>`, or with `check`, report on the copy without fetching or writing. */
export async function freezeSpec(spec: unknown, absSpecPath: string, opts: { check?: boolean } = {}): Promise<FreezeResult> {
  const dir = dirname(absSpecPath);
  const fail = (errors: string[]): FreezeResult => ({
    exitCode: 1,
    message: errors.map((e) => `${absSpecPath}: ${e}`).join("\n"),
  });

  const structural = isTableSpec(spec) ? validateTableSpec(spec) : validateSpec(spec);
  if (!structural.valid) return fail(structural.errors);
  const url = sourceUrl(spec);
  if (url === null) return { exitCode: 0, message: `${absSpecPath}: nothing to freeze` };

  if (opts.check) {
    const problem = await frozenCopyProblem(spec as ChartSpec, dir);
    if (problem !== null) return fail([`frozen copy missing or stale: ${problem}`]);
    return {
      exitCode: 0,
      message:
        `OK: ${absSpecPath}: ${FROZEN_CSV} and ${FROZEN_SIDECAR} agree. ` +
        `Whether ${url} has changed since cannot be checked without fetching it.`,
    };
  }

  // The full load, data validation included: a copy of data the chart refuses is no use to print, and
  // must not replace a good one.
  const loaded = await loadSpecAndRows(spec, dir);
  if (!loaded.ok) return fail(loaded.errors);
  const fetchedAt = new Date().toISOString();
  if (loaded.rows.length === 0) return fail([`${url} has no rows`]);

  try {
    const csv = frozenCsv(loaded.rows);
    await writeCopy(dir, csv, {
      url,
      fetched_at: fetchedAt,
      sha256: sha256(csv),
      rows: loaded.rows.length,
      engine: await engineId(),
    });
  } catch (err) {
    return fail([`cannot freeze the data: ${(err as Error).message}`]);
  }
  return { exitCode: 0, message: `Wrote ${FROZEN_CSV} (${loaded.rows.length} rows) and ${FROZEN_SIDECAR} to ${dir}` };
}
