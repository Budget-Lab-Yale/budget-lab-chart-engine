import { defineConfig } from "vitest/config";

// Pin the test timezone to UTC. The engine's temporal axis uses local-time d3 (timeMonth /
// timeFormat), so interior month ticks shift by the host's DST offset — golden SVG baselines
// generated in one timezone won't match another. UTC is the right reference: production charts
// are rendered in CI (UTC), so UTC baselines match deployed output and are reproducible on every
// host. Set before workers fork so they inherit it; also pinned via test.env as a belt-and-suspenders.
process.env.TZ = "UTC";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Room for a loaded machine: tests that take 3 to 6 s alone have run past 15 s in a full one. The limit
    // is not a speed check. A test that must be fast measures its own time, and a bounded search asserts
    // what the bound gives.
    testTimeout: 60_000,
    // Never write snapshots silently: vitest's default ("new") writes any golden that is missing and
    // passes, so a deleted or misnamed golden looks green locally. With "none" it fails, as in CI.
    // To record a NEW golden on purpose: `npm run goldens:record` (see scripts/goldens.mjs).
    update: "none",
    globalSetup: ["./test/setup/global-build.ts"],
    env: { TZ: "UTC" },
  },
});
