# budget-lab-chart-engine

The Budget Lab chart engine: a config-driven, Style-Guide-themed engine for building
interactive charts that are tested and locked before release, then embedded in publications.

Extracted and generalized from the AI Labor Market Tracker's renderer (Observable Plot + D3).
This repo is **the tool**; chart content lives in a separate archive repo (`budget-lab-charts`)
that pins a version of this engine.

> Status: line, grouped/stacked bar, and small-multiples chart types, with interactive
> crosshair/legend, axis titles, PNG/SVG export, schema validation, and a
> `validate`/`render`/`serve`/`snapshot` CLI — implemented and tested. Distributed via git tag
> (see Install). The figure-number eyebrow is supplied at embed time, not in the chart spec.

## What's here

| Path | Purpose |
|---|---|
| `CONFIG-SPEC.md` | The figure config specification — every `chart.yaml` / `table.yaml` field the engine accepts (mirrors `src/spec/`). The source of truth that consuming repos vendor as their author-facing config reference. |
| `src/engine/` | Pure, framework-free chart engine: `spec + data + theme → SVG`. Headless-safe. |
| `src/data/` | Data loading + normalization to one tidy long format (local CSV, remote URL/JSON). |
| `src/spec/` | `ChartSpec` type + ajv schema + validation (one chart = one spec). |
| `src/theme/` | `tokens.ts`, **generated** from the Style-Guide `palette/colors.json` (single source of truth). |
| `src/embed/` | Web component + iframe page (shared versioned engine bundle) + standalone/PNG/SVG export. |
| `src/cli/` | `tbl-chart` CLI: `validate`, `freeze`, `render`, `serve`, `snapshot` (implemented); `new`, `catalog` (planned). |
| `src/snapshot/` | Headless-Chromium PNG render + pixel-diff harness (the visual locking gate). |
| `scripts/` | `sync-theme.mjs` (colors.json → tokens.ts), `gen-assets.mjs` (logo/font → assets.ts), `build.mjs` (esbuild). |
| `style-guide/` | Vendored Style-Guide build inputs only: `logos/` (logo SVG/PNG) + `palette/` (colors.json/css). The full Style-Guide (chart-type specs, conventions, etc.) lives in `Budget-Lab-Yale/Style-Guide`. |

## Toolchain

Node + TypeScript, esbuild (build), vitest (tests), ajv (schema), Playwright (snapshots — added
with the snapshot harness). Observable Plot + D3 are vendored under `src/engine/vendor/` and
shipped as part of the engine bundle (zero runtime npm deps in the browser output).

## Install (as a dependency)

Distributed by **git tag** — no registry / `write:packages` needed. The `prepare` script
builds `dist/` on install (the committed `tokens.ts` + vendored Plot/D3 mean no extra setup
is required):

```sh
npm install github:Budget-Lab-Yale/budget-lab-chart-engine#v1.0.0
```

The archive repo (`budget-lab-charts`) pins a specific tag this way.

```js
import { renderChart } from "budget-lab-chart-engine";          // pure engine (browser-safe)
import { validateChart } from "budget-lab-chart-engine/spec";    // ajv validation (Node)
import { loadData }     from "budget-lab-chart-engine/data";      // CSV/remote → tidy rows (Node)
```

## Use (CLI)

```sh
tbl-chart validate <chart.yaml>            # structural + cross-ref + CSV checks
tbl-chart freeze   <chart.yaml> [--check]  # frozen CSV of a remote source, for the print port
tbl-chart render   <chart.yaml> -o out.html # self-contained interactive chart
tbl-chart assets   -o <dir>                 # the shared runtime + stylesheet (see below)
tbl-chart serve    [dir] [--port 5173]      # local review gallery of every chart.yaml under dir
tbl-chart snapshot <chart.yaml> [--update]  # headless-Chromium PNG vs baseline (visual lock)
```

`serve` listens on `127.0.0.1` only. Its pages carry the full data of every spec under `dir`,
unpublished figures included, so opening it to other machines is opt-in: `--host 0.0.0.0` (or a
specific interface address).

### Shared assets vs self-contained pages

`render` inlines the runtime, CSS, and font, making each page a single ~1.65 MB file that works
from disk, as an email attachment, or behind any host. For a **site** of many figures that is the
wrong trade: every page carries an identical copy of the same ~1.65 MB, and a reader viewing an
article with N embedded figures downloads all N.

Publish one shared copy instead:

```sh
tbl-chart assets -o _site/embed/v1 --json     # {"version":"1.10.0","runtime":…,"styles":…}
tbl-chart render chart.yaml -o _site/col/fig/index.html --assets-base ../../embed/v1
```

A page then drops from ~1.65 MB to ~29 KB (~3.9 KB gzipped), against one shared ~980 KB runtime
(~345 KB gzipped) and ~122 KB stylesheet (~54 KB gzipped) per engine version. Rendering is
pixel-identical either way — the modes differ only in where the bytes live.

Two rules the caller must honour:

- **`--assets-base` must be relative.** An absolute URL is rejected: it would break pages opened
  from `file://` (how thumbnail screenshotters load them) and pages served under a prefix such as
  `/pr-preview/pr-42/`.
- **Asset filenames carry the engine version, so keep old versions published** until no page
  references them. Changing what an asset contains requires a version bump.

The font stays a base64 `@font-face` inside the shared stylesheet rather than becoming a third
file. Fonts are fetched in CORS mode and a `file://` page has a null origin, so a separate font
file is blocked there and the page would quietly fall back to a system face.

## Develop

```sh
npm install
npm run sync-theme       # regenerate src/theme/tokens.ts + TOKENS_CSS from style-guide/palette (or pass an upstream colors.json path)
npm run typecheck
npm test                 # vitest (browser-free)
npm run build
npm run snapshot:selftest # Chromium determinism check (requires `npx playwright install chromium`)
```

## Releasing

Bump `version` in `package.json`, commit, then tag and push:

```sh
git tag vX.Y.Z && git push origin vX.Y.Z
```

Consumers install that tag; the `prepare` script rebuilds `dist/` from the tagged sources.
