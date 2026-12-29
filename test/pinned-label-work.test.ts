// @vitest-environment jsdom
//
// The checks for labels past a pinned axis end (label-room.ts) measure nothing on a chart that has no such end, and the
// category names only where a label is past a pinned `min`.
import { beforeEach, expect, it, vi } from "vitest";
import * as axes from "../src/engine/axes";
import * as room from "../src/engine/label-room";
import { renderChart } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";

vi.mock("../src/engine/axes", { spy: true });
vi.mock("../src/engine/label-room", { spy: true });
beforeEach(() => vi.clearAllMocks());

const ROWS = [["P", 9], ["Q", 30]].map(([c, v]) => ({ c, v, s: "A" })) as unknown as TidyRow[];
const draw = (orientation: string, extra: object): void => {
  const columns = orientation === "horizontal" ? { category: "c", value: "v", series: "s" } : { x: "c", value: "v", series: "s" };
  renderChart({ chartType: "stacked", title: "t", xAxisType: "categorical", data: "d.csv", orientation, columns, ...extra } as unknown as ChartSpec, ROWS, { document, width: 728, height: 300 });
};
const names = (): number => vi.mocked(axes.rowNames).mock.calls.length + vi.mocked(axes.bandXNames).mock.calls.length;
const edges = (): number => vi.mocked(room.labelsPastEdge).mock.calls.length;

it.each(["vertical", "horizontal"])("%s stacks", (orientation) => {
  for (const extra of [{}, { barStack: { netDisplay: "none" } }, { yAxisPolicy: { tickCount: 4 } }, { yAxisPolicy: { min: 10, max: 50 }, barStack: { netDisplay: "none" } }]) draw(orientation, extra);
  expect([edges(), names()]).toEqual([0, 0]);
  draw(orientation, { yAxisPolicy: { min: 0, max: 50 } });
  expect(edges()).toBeGreaterThan(0);
  expect(names()).toBe(0);
  draw(orientation, { yAxisPolicy: { min: 10, max: 50 } });
  expect(names()).toBeGreaterThan(0);
});

it("only a label at a pinned end is measured", () => {
  const across = vi.fn(() => [0, 50] as [number, number]);
  const label = (value: number): never => ({ kind: "net", cat: "P", value, text: "1", size: 12, bold: 1, anchor: "middle", dx: 0, baseline: 0 }) as never;
  const s = { width: 100, height: 100, domain: [0, 10] as [number, number] };
  const geo = { horizontal: false, across, along: (v: number) => 100 - v * 8 };
  expect(room.labelsPastEdge([label(5), label(99)], geo, { ...s, pinned: { min: 0 } })).toEqual([]);
  expect(across).not.toHaveBeenCalled();
  expect(room.labelsPastEdge([label(5), label(99)], geo, { ...s, pinned: { max: 10 } })).toHaveLength(1);
});
