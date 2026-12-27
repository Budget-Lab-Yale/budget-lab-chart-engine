// @vitest-environment jsdom
// The live mount lays a timeline out again when the web font arrives, if that moves anything.
import { describe, it, expect, afterEach, vi } from "vitest";

let k = 1; // how much wider than the estimate the page's current font draws
vi.mock("../src/engine/timeline-text", async (orig) => {
  const m = await orig<typeof import("../src/engine/timeline-text")>();
  return { ...m, timelineRealWidth: (s: string, z: number, w: 500 | 700) => m.timelineTextWidth(s, z, w) * k };
});
const { mountChart } = await import("../src/engine/render-live");

const SPEC = { chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv" };
const ROWS = [{ time: "2001", label: "Policy takes effect" }, { time: "2020", label: "Program ends" }];
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Mounts with fonts that arrive on `arrive()`, drawing `after` times as wide as the estimate then. */
function mount(before: number, after: number) {
  k = before;
  let arrive!: () => void;
  const ready = new Promise<void>((r) => { arrive = () => { k = after; r(); }; });
  const load = vi.fn((_font: string, _text: string) => ready);
  Object.defineProperty(document, "fonts", { configurable: true, value: { load, ready } });
  const host = document.createElement("div");
  document.body.append(host);
  const phases: string[] = [];
  const destroy = mountChart(host, { spec: SPEC, rows: ROWS, width: 728, onRender: (c: { phase: string }) => { phases.push(c.phase); } } as unknown as Parameters<typeof mountChart>[1]);
  return { host, phases, load, destroy, arrive: async () => { arrive(); await flush(); await flush(); }, x: () => host.querySelector(".tbl-timeline-marker")!.getAttribute("cx") };
}
afterEach(() => { document.body.replaceChildren(); delete (document as { fonts?: unknown }).fonts; });

describe("a timeline drawn before its web font", () => {
  it("is redrawn once, as a resize, when the font moves its layout", async () => {
    const m = mount(1.5, 1);
    await flush();
    const first = m.x();
    expect(m.phases).toEqual(["mount"]);
    await m.arrive();
    expect(m.x()).not.toBe(first);
    expect(m.phases).toEqual(["mount", "resize"]);
    expect(m.load.mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/^500 .*Figtree/), expect.stringMatching(/^700 .*Figtree/)]);
    expect(new Set(m.load.mock.calls[0]![1])).toEqual(new Set("Policy takes effectProgram ends20012020"));
  });
  it("is left alone when the font moves nothing", async () => {
    const m = mount(1, 1);
    await flush();
    const svg = m.host.querySelector("svg.tbl-timeline");
    await m.arrive();
    expect(m.host.querySelector("svg.tbl-timeline")).toBe(svg);
    expect(m.phases).toEqual(["mount"]);
  });
  it("is left alone once destroyed", async () => {
    const m = mount(1.5, 1);
    await flush();
    m.destroy();
    await m.arrive();
    expect(m.phases).toEqual(["mount"]);
  });
});
