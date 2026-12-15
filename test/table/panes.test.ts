// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { splitPanes } from "../../src/table/panes";
import type { TableSpec } from "../../src/spec/table-types";

const base: TableSpec = {
  title: "T",
  data: "d",
  stub: [{ label: "row" }],
  header: ["metric"],
  value: "value",
};

const rows = [
  { section: "A", row: "r1", metric: "x", value: "1" },
  { section: "B", row: "r2", metric: "y", value: "2" },
  { section: "A", row: "r3", metric: "x", value: "3" },
  { section: "C", row: "r4", metric: "z", value: "4" },
] as any;

describe("splitPanes", () => {
  it("single-table spec (no pane) yields one untitled pane with all rows", () => {
    const panes = splitPanes(base, rows);
    expect(panes.length).toBe(1);
    expect(panes[0]!.value).toBe("");
    expect(panes[0]!.title).toBe("");
    expect(panes[0]!.rows.length).toBe(rows.length);
  });

  it("groups rows by the pane column in first-seen order", () => {
    const panes = splitPanes({ ...base, pane: "section" }, rows);
    expect(panes.map((p) => p.value)).toEqual(["A", "B", "C"]);
    expect(panes[0]!.rows.map((r: any) => r.row)).toEqual(["r1", "r3"]);
  });

  it("pane_order reorders and filters", () => {
    const panes = splitPanes({ ...base, pane: "section", pane_order: ["C", "A"] }, rows);
    expect(panes.map((p) => p.value)).toEqual(["C", "A"]); // B dropped
  });

  it("pane_titles overrides the subheading; falls back to the value", () => {
    const panes = splitPanes(
      { ...base, pane: "section", pane_titles: { A: "Group Alpha" } },
      rows,
    );
    expect(panes.find((p) => p.value === "A")!.title).toBe("Group Alpha");
    expect(panes.find((p) => p.value === "B")!.title).toBe("B");
  });
});

import { resolveStubHeader, layoutPanes } from "../../src/table/panes";

describe("resolveStubHeader", () => {
  it("string applies to all panes; map keys by pane value; default empty", () => {
    expect(resolveStubHeader({ ...base, stub_header: "X" }, "A")).toBe("X");
    expect(resolveStubHeader({ ...base, stub_header: { A: "Alpha" } }, "A")).toBe("Alpha");
    expect(resolveStubHeader({ ...base, stub_header: { A: "Alpha" } }, "B")).toBe("");
    expect(resolveStubHeader(base, "A")).toBe("");
  });
});

describe("layoutPanes", () => {
  const measureText = (s: string) => (s ?? "").length * 7;
  const rows2 = [
    { section: "A", row: "x", metric: "m", value: "1" },
    { section: "B", row: "a very long row label", metric: "m", value: "2" },
  ] as any;

  it("aligns the stub width across panes", () => {
    const laid = layoutPanes({ ...base, pane: "section" }, rows2, measureText, false);
    expect(laid.length).toBe(2);
    expect(laid[0]!.layout.stubWidth).toBe(laid[1]!.layout.stubWidth);
  });

  it("with fill, aligns the total widths across panes", () => {
    const laid = layoutPanes({ ...base, pane: "section" }, rows2, measureText, true);
    expect(laid[0]!.layout.totalWidth).toBeCloseTo(laid[1]!.layout.totalWidth, 5);
  });

  // pane_column_width (live, not fill): a column takes the widest width it has in any pane, matched
  // by leaf key; a column only one pane has keeps its own width.
  it("with pane_column_width, a shared column takes its widest width across panes", () => {
    const rs = [
      { section: "A", row: "r", metric: "m", value: "1" },
      { section: "A", row: "r", metric: "only", value: "123" },
      { section: "B", row: "r", metric: "m", value: "123456789" },
    ] as any;
    const width = (spec: TableSpec, pane: number, key: string): number => {
      const lp = layoutPanes(spec, rs, measureText, false)[pane]!;
      return lp.layout.colW[lp.model.leaves.findIndex((l) => l.key === key)]!;
    };
    const off: TableSpec = { ...base, pane: "section" };
    const on: TableSpec = { ...off, pane_column_width: true };
    expect(width(off, 0, "m")).toBeLessThan(width(off, 1, "m")); // precondition: they differ
    expect(width(on, 0, "m")).toBe(width(off, 1, "m"));
    expect(width(on, 1, "m")).toBe(width(off, 1, "m"));
    expect(width(on, 0, "only")).toBe(width(off, 0, "only"));
    // colX follows the matched widths.
    const lpA = layoutPanes(on, rs, measureText, false)[0]!;
    expect(lpA.layout.colX[1]).toBe(lpA.layout.colX[0]! + lpA.layout.colW[0]!);
    expect(lpA.layout.totalWidth).toBe(lpA.layout.stubWidth + lpA.layout.colW[0]! + lpA.layout.colW[1]!);
    // The PNG (fill) path is not matched by this option.
    const fillOff = layoutPanes(off, rs, measureText, true).map((l) => l.layout);
    const fillOn = layoutPanes(on, rs, measureText, true).map((l) => l.layout);
    expect(fillOn).toEqual(fillOff);
  });

  // A leaf value repeated under two banners: P holds A/x and B/x, Q only B/x. Matched by leaf.key,
  // Q's B/x ("x") would merge with P's A/x ("x") and miss P's B/x ("x~1"). Matched by header path,
  // B/x takes Q's width in both panes and A/x keeps P's own.
  it("with pane_column_width, a repeated leaf value is matched by its full header path", () => {
    const rs = [
      { section: "P", row: "r", grp: "A", metric: "x", value: "1" },
      { section: "P", row: "r", grp: "B", metric: "x", value: "1" },
      { section: "Q", row: "r", grp: "B", metric: "x", value: "123456789" },
    ] as any;
    const off: TableSpec = { ...base, pane: "section", header: ["grp", "metric"] };
    const on: TableSpec = { ...off, pane_column_width: true };
    const width = (spec: TableSpec, pane: number, path: string[]): number => {
      const lp = layoutPanes(spec, rs, measureText, false)[pane]!;
      const i = lp.model.leaves.findIndex((l) => l.path.join("/") === path.join("/"));
      expect(i).toBeGreaterThanOrEqual(0);
      return lp.layout.colW[i]!;
    };
    expect(width(off, 0, ["B", "x"])).toBeLessThan(width(off, 1, ["B", "x"])); // precondition
    expect(width(on, 0, ["B", "x"])).toBe(width(off, 1, ["B", "x"]));
    expect(width(on, 1, ["B", "x"])).toBe(width(off, 1, ["B", "x"]));
    expect(width(on, 0, ["A", "x"])).toBe(width(off, 0, ["A", "x"]));
  });
});

// ---- pane_subtitles: a line under each pane's title, live and in the PNG ----------------------
//
// Text measurement: getContext is stubbed to null, so every measurer uses the
// `s.length * fontPx * 0.6` fallback (src/table/measure.ts).
import { beforeAll, afterAll } from "vitest";
import { mountTable } from "../../src/table/mount";
import { buildTableExportSvg } from "../../src/embed/export-table-png";
import { validateTableSpec } from "../../src/spec/table-validate";
import type { TidyRow } from "../../src/data/index";
import { TBL } from "../../src/engine/theme";
import { CHART_CSS } from "../../src/embed/styles";

describe("pane_subtitles", () => {
  const realGetContext = HTMLCanvasElement.prototype.getContext;
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
  });
  afterAll(() => {
    HTMLCanvasElement.prototype.getContext = realGetContext;
  });

  const spec: TableSpec = {
    title: "T", data: "d", value: "value",
    stub: [{ label: "row" }], header: ["per"],
    format: { default: { type: "number", decimals: 0 } },
    pane: "pane", pane_order: ["Amount", "Share"],
  };
  const prow = [
    { pane: "Amount", row: "A", per: "2026", value: "1234" },
    { pane: "Share", row: "A", per: "2026", value: "12" },
  ] as unknown as TidyRow[];
  const withSub: TableSpec = { ...spec, pane_subtitles: { Amount: "Thousands of dollars" } };

  const mount = (s: TableSpec, rs: TidyRow[] = prow): HTMLElement => {
    const c = document.createElement("div");
    mountTable(c, { spec: s, rows: rs });
    return c;
  };
  const html = (s: TableSpec, rs: TidyRow[] = prow): string => mount(s, rs).innerHTML;
  const svg = (s: TableSpec, rs: TidyRow[] = prow): string => buildTableExportSvg(s, rs).outerHTML;

  /** The PNG's top-level texts and pane body <svg>s, by y. */
  const y = (el: Element | null | undefined): number => Number(el?.getAttribute("y"));
  const topText = (root: Element, content: string): Element | undefined =>
    Array.from(root.children).find((c) => c.localName === "text" && c.textContent === content);
  const bodies = (root: Element): Element[] => Array.from(root.children).filter((c) => c.localName === "svg");
  const subtitleTexts = (root: Element): Element[] =>
    Array.from(root.querySelectorAll("g.tbl-pane-subtitle > text"));

  it("live: the Amount pane has the subtitle directly after its title, the other pane none", () => {
    const c = mount(withSub);
    const [amount, share] = Array.from(c.querySelectorAll(".tbl-pane"));
    const sub = amount!.querySelector(".tbl-table-pane-subtitle");
    expect(sub?.textContent).toBe("Thousands of dollars");
    expect(sub!.previousElementSibling?.className).toBe("tbl-pane-title");
    expect(sub!.previousElementSibling?.textContent).toBe("Amount");
    expect(sub!.nextElementSibling?.className).toBe("figure-canvas-scroll");
    expect(share!.querySelector(".tbl-table-pane-subtitle")).toBeNull();
  });

  it("PNG: the subtitle sits below the Amount title and above its header", () => {
    const root = buildTableExportSvg(withSub, prow);
    const subs = subtitleTexts(root);
    expect(subs.map((t) => t.textContent)).toEqual(["Thousands of dollars"]);
    const title = topText(root, "Amount")!;
    const [amountBody] = bodies(root);
    expect(y(subs[0])).toBeGreaterThan(y(title));
    expect(y(subs[0])).toBeLessThan(y(amountBody));
    // Figure-subtitle colour and weight, at the pane title's size or smaller.
    expect(subs[0]!.getAttribute("font-weight")).toBe("700");
    expect(subs[0]!.getAttribute("fill")).toBe(TBL.color.muted);
    expect(Number(subs[0]!.getAttribute("font-size"))).toBeLessThan(Number(title.getAttribute("font-size")));
  });

  it("live CSS: the figure subtitle's weight and colour, smaller than the pane title", () => {
    const rule = (sel: string): Record<string, string> => {
      const body = CHART_CSS.match(new RegExp(`\\n${sel.replace(/\./g, "\\.")} \\{([^}]*)\\}`))?.[1] ?? "";
      return Object.fromEntries(body.split(";").map((d) => d.split(":").map((s) => s.trim())).filter((d) => d[1]));
    };
    const sub = rule(".tbl-table-pane-subtitle");
    const fig = rule(".figure-subtitle");
    expect(fig).toMatchObject({ "font-weight": "var(--tw-semi)", color: "var(--tbl-text-muted)", "font-size": "13px" });
    expect(sub["font-weight"]).toBe(fig["font-weight"]);
    expect(sub["color"]).toBe(fig["color"]);
    expect(sub["font-size"]).toBe(fig["font-size"]);
    expect(parseFloat(sub["font-size"]!)).toBeLessThan(parseFloat(rule(".tbl-pane-title")["font-size"]!));
  });

  it("PNG: the pane below, and the frame, move down by the subtitle's height", () => {
    const before = buildTableExportSvg(spec, prow);
    const after = buildTableExportSvg(withSub, prow);
    const sub = subtitleTexts(after)[0]!;
    const rise = y(sub) - y(topText(after, "Amount"));
    expect(rise).toBeGreaterThan(0);
    // The Amount body starts `rise` lower; the Share title and body too; the frame grows by it.
    expect(y(bodies(after)[0]) - y(bodies(before)[0])).toBe(rise);
    expect(y(topText(after, "Share")) - y(topText(before, "Share"))).toBe(rise);
    expect(y(bodies(after)[1]) - y(bodies(before)[1])).toBe(rise);
    expect(Number(after.getAttribute("height")) - Number(before.getAttribute("height"))).toBe(rise);
  });

  it("PNG: a long subtitle wraps to the frame width, every line accounted for", () => {
    const long = "Thousands of dollars, adjusted for inflation to 2026 dollars using the chained CPI-U, "
      + "and rounded to the nearest thousand before the totals were taken";
    const before = buildTableExportSvg(spec, prow);
    const after = buildTableExportSvg({ ...spec, pane_subtitles: { Amount: long } }, prow);
    const subs = subtitleTexts(after);
    expect(subs.length).toBeGreaterThan(1);
    expect(subs.map((t) => t.textContent).join(" ")).toBe(long);
    const width = Number(after.getAttribute("width"));
    const x = Number(subs[0]!.getAttribute("x"));
    const size = Number(subs[0]!.getAttribute("font-size"));
    for (const t of subs) expect(x + (t.textContent ?? "").length * size * 0.6).toBeLessThanOrEqual(width - x);
    const lineStep = y(subs[1]) - y(subs[0]);
    expect(lineStep).toBeGreaterThan(0);
    const grown = y(subs.at(-1)) - y(topText(after, "Amount"));
    expect(y(subs.at(-1))).toBeLessThan(y(bodies(after)[0]));
    expect(y(bodies(after)[1]) - y(bodies(before)[1])).toBe(grown);
  });

  it("rich text \\(x^2\\) renders as math, live and in the PNG", () => {
    const s: TableSpec = { ...spec, pane_subtitles: { Share: "Per \\(x^2\\)" } };
    const live = mount(s).querySelector(".tbl-table-pane-subtitle")!;
    expect(live.querySelector("sup")?.textContent).toBe("2");
    expect(live.querySelector("i")?.textContent).toBe("x");
    expect(live.textContent).toBe("Per x2");
    const [t] = subtitleTexts(buildTableExportSvg(s, prow));
    const tspans = Array.from(t!.querySelectorAll("tspan"));
    // Math italic x, then the superscript 2 at the script size, raised above the baseline.
    expect(tspans.map((ts) => ts.textContent)).toEqual(["Per ", "x", "2"]);
    expect(tspans[1]!.getAttribute("font-style")).toBe("italic");
    expect(Number(tspans[2]!.getAttribute("font-size"))).toBeLessThan(Number(t!.getAttribute("font-size")));
    expect(y(tspans[2])).toBeLessThan(y(tspans[0]));
    expect(t!.textContent).not.toContain("\\(");
  });

  it("absent, empty, or naming a pane not drawn: output unchanged, live and PNG", () => {
    const rs = [...prow, { pane: "Other", row: "A", per: "2026", value: "5" }] as unknown as TidyRow[];
    for (const ps of [{}, { Amount: "" }, { Other: "Dropped by pane_order" }] as Array<Record<string, string>>) {
      const s: TableSpec = { ...spec, pane_subtitles: ps };
      expect(html(s, rs)).toBe(html(spec, rs));
      expect(svg(s, rs)).toBe(svg(spec, rs));
    }
  });

  it("a single-pane table (no pane) draws no subtitle; the text is still validated", () => {
    const { pane: _p, pane_order: _o, ...single } = withSub;
    const { pane_subtitles: _s, ...plain } = single;
    const rs = prow.filter((r) => r.pane === "Amount");
    expect(validateTableSpec(single).errors ?? []).toEqual([]);
    expect(validateTableSpec({ ...plain, pane_titles: { Amount: "x" } }).errors ?? []).toEqual([]);
    // Validated as on a multi-pane table, as pane_titles is: unsupported math is an error.
    const badMath = validateTableSpec({ ...plain, pane_subtitles: { Amount: "\\(\\frac{a}{b}\\)" } });
    expect((badMath.errors ?? []).join("\n")).toMatch(/pane_subtitles\.Amount: unsupported math command\(s\) \\frac/);
    const badType = validateTableSpec({ ...plain, pane_subtitles: { Amount: 3 } } as unknown as TableSpec);
    expect((badType.errors ?? []).join("\n")).toMatch(/\/pane_subtitles\/Amount: must be string/);
    expect(html(single, rs)).toBe(html(plain, rs));
    expect(svg(single, rs)).toBe(svg(plain, rs));
  });

  it("validation: a string map; unsupported math is named", () => {
    expect(validateTableSpec(withSub).errors ?? []).toEqual([]);
    const bad = validateTableSpec({ ...spec, pane_subtitles: { Amount: 3 } } as unknown as TableSpec);
    expect((bad.errors ?? []).join("\n")).toMatch(/\/pane_subtitles\/Amount: must be string/);
    const math = validateTableSpec({ ...spec, pane_subtitles: { Amount: "\\(\\frac{a}{b}\\)" } });
    expect((math.errors ?? []).join("\n")).toMatch(/pane_subtitles\.Amount: unsupported math command\(s\) \\frac/);
  });
});
