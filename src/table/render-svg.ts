// Pure SVG renderer for the table BODY (header tiers + group/data rows). The title/source/logo
// chrome is composed separately by the PNG export (Task 12); this produces only the gridded
// table content so the same geometry (from `layoutTable`) backs both the HTML and PNG paths.
//
// All wrapping (leaf-header lines, group notes) and all heights come from `layoutTable`; this
// module only draws what the layout measured, so the two cannot disagree.
//
// Fully deterministic: no Date/random, attributes set in a fixed order. Takes the target
// `document` via opts so it works under jsdom (tests) and in the browser (export).
import type { TableModel } from "./model";
import { isBoldStyle, isItalicStyle } from "./model";
import type { TableLayout, CellRect, FootnoteLine, KeyList } from "./layout";
import { columnAlignOf } from "./layout";
import type { ColumnAlign } from "../spec/table-types";
import {
  INDENT_STEP,
  FOOTNOTE_TOP_GAP,
  FOOTNOTE_LINE_HEIGHT,
  FOOTNOTE_MARKER_SIZE,
  FOOTNOTE_MARKER_RISE,
  FOOTNOTE_LIST_WEIGHT,
  HEADER_LINE_HEIGHT,
  SUBLABEL_LINE,
  GROUP_NOTE_GAP,
  GROUP_NOTE_LINE_HEIGHT,
  STUB_LINE_HEIGHT,
  ROW_PAD_TOP,
  breakLineCount,
  isTreeTopParent,
  footnoteListLines,
} from "./layout";
import type { TableSpec } from "../spec/table-types";
import { TBL } from "../engine/theme";
import { tokens } from "../theme/tokens";
import { collapseSpace, hasMath, hasBreak, renderRichSvgText, richToPlain, richWidth, splitBreaks, type LineNeighbours } from "./richtext";
import { CELL_UNDERLINE, cellFillOf, cellSignOnFill } from "./cell-styles";
import { KEY_GAP, KEY_LINE, KEY_ROW_GAP, KEY_SAMPLE_TEXT, KEY_SWATCH, KEY_SWATCH_DROP, keyFillOf } from "./notes-key";
import { ownValue } from "../spec/own-key";

const SVG_NS = "http://www.w3.org/2000/svg";

// Type sizes mirror layout.ts so text fits the rects it computed.
const HEADER_FONT = TBL.size.legend; // 12
const BODY_FONT = 13; // matches layout bodyFontPx + HTML td/th
const SUBLABEL_FONT = TBL.size.annotation; // 11
const NOTE_FONT = TBL.size.annotation; // 11
const PAD_X = 8; // half of layout.padX — inset from a cell edge
const LEAF_BOTTOM_PAD = 7; // gap from the leaf label's last line down to the sublabel / header rule
const SUBLABEL_BOTTOM_PAD = 6; // gap from the sublabel baseline to the header→body rule
const RICH_BODY_LINE = BODY_FONT + 3; // renderRichSvgText's line height at the body size
// A group label's text, and a row tree's top-level parent drawn as one (label and values).
const GROUP_LABEL = { weight: 700, fill: TBL.color.heading };
// Body text, and a row tree's nested parent: heavier than body, lighter than a group label. Live the
// same three steps are --tw-body / --tw-semi / --tw-bold (500 / 700 / 800).
const BODY_WEIGHT = 400;
const TREE_NESTED_WEIGHT = 600;
// A `row_styles` bold row, as emphasis draws bold.
const BOLD_WEIGHT = 700;

type Measure = (s: string, fontPx: number, weight: number) => number;
type TextOpts = { anchor: "start" | "middle" | "end"; weight: number; fill: string; size: number; cls?: string; italic?: boolean; beside?: LineNeighbours };

/** The SVG element and text emitters shared by the table body and the footnote list. */
function svgTextKit(doc: Document, measure: Measure) {
  const el = (name: string, attrs: Record<string, string | number> = {}): SVGElement => {
    const node = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const text = (x: number, y: number, str: string, o: TextOpts): SVGElement => {
    const attrs: Record<string, string | number> = {
      x,
      y,
      "text-anchor": o.anchor,
      "font-family": TBL.font,
      "font-size": o.size,
      "font-weight": o.weight,
      fill: o.fill,
    };
    if (o.italic) attrs["font-style"] = "italic";
    if (o.cls) attrs.class = o.cls;
    const t = el("text", attrs);
    t.textContent = str;
    return t;
  };
  // Rich-aware single-line text: routes strings with math markup through the rich emitter
  // (tspans + stacked sub/super), otherwise the plain `text()` above — so non-math output is
  // byte-identical to before. `italic` sets the root font-style (used for group notes).
  const drawText = (x: number, y: number, str: string, o: TextOpts): SVGElement => {
    // A hard break routes through the rich emitter too (it lays the segments on separate lines),
    // so a `\\` in a context without a pre-wrapped line array (banner, group label, corner) renders
    // as a break instead of a literal backslash pair. The layout reserves the height of those lines.
    if (!hasMath(str) && !hasBreak(str)) return text(x, y, collapseSpace(str, o.beside), o);
    const rich = renderRichSvgText(doc, str, {
      x, baselineY: y, anchor: o.anchor, fontFamily: TBL.font, fontSize: o.size, weight: o.weight, fill: o.fill, measure,
      ...(o.cls ? { cls: o.cls } : {}), ...(o.beside ? { beside: o.beside } : {}),
    });
    if (o.italic) rich.setAttribute("font-style", "italic");
    return rich;
  };
  return { el, drawText };
}

/** How a footnote marker is drawn: `size` px, its baseline `rise` px above the line's. The rise is
 *  explicit only: no `baseline-shift`, which Chromium applies on top of it when rasterising. */
type MarkerGeometry = { size: number; rise: number };
// A cell's marker, as the live `.tbl-table sup` (0.7em, vertical-align: super) under the 13 px body:
// Blink raises `super` by a third of the parent's size plus 1 px.
const CELL_MARKER: MarkerGeometry = { size: BODY_FONT * 0.7, rise: BODY_FONT / 3 + 1 };
// The footnote list's marker, as the live list's <sup> (see layout.ts).
const LIST_MARKER: MarkerGeometry = { size: FOOTNOTE_MARKER_SIZE, rise: FOOTNOTE_MARKER_RISE };
// A column header's or the corner's marker (header_footnotes, corner_footnote): `.tbl-table sup`
// under the 12 px header, by the cell marker's rule.
const HEADER_MARKER: MarkerGeometry = { size: HEADER_FONT * 0.7, rise: HEADER_FONT / 3 + 1 };

/** A footnote marker as a superscript <tspan>, shared by the cells and the footnote list. With `at`
 *  it is placed on that line (x optional, so it can continue the text): its y is the line's
 *  baseline less the rise. Without it, it continues the text and rises by dy, so nothing may follow
 *  it in that <text>. */
function markerTspan(doc: Document, marker: string, g: MarkerGeometry, at?: { x?: number; y: number }): SVGElement {
  const ts = doc.createElementNS(SVG_NS, "tspan");
  ts.setAttribute("class", "tbl-table-fn-marker");
  if (at?.x != null) ts.setAttribute("x", String(at.x));
  if (at) ts.setAttribute("y", String(at.y - g.rise));
  ts.setAttribute("font-size", String(g.size));
  if (!at) ts.setAttribute("dy", String(-g.rise));
  ts.textContent = marker;
  return ts;
}

/** A heading marker (header_footnotes, row_footnotes, corner_footnote) after the label `target`
 *  drew. `drawn` is that <text>'s last line and `baseline` its first line's baseline. After plain
 *  text the marker continues the text, rising by dy, and the text anchor places label and marker as
 *  one run. After rich text (math or a `\\`), which places every tspan itself, the marker is placed
 *  right of the last line's measured width and, when centred or right-aligned, that line moves left
 *  by half or all of the marker's width, so label and marker align as one run, as they do live. */
function appendHeadingMarker(
  doc: Document,
  target: SVGElement,
  marker: string,
  g: MarkerGeometry,
  at: { drawn: string; x: number; anchor: "start" | "middle" | "end"; baseline: number; weight: number; size: number },
  measure: Measure,
): void {
  let place: { x: number; y: number } | undefined;
  if (hasMath(at.drawn) || hasBreak(at.drawn)) {
    const segs = splitBreaks(at.drawn);
    const w = richWidth(segs[segs.length - 1]!, at.size, at.weight, measure, true);
    const markW = measure(marker, g.size, at.weight);
    const shift = at.anchor === "middle" ? markW / 2 : at.anchor === "end" ? markW : 0;
    const start = (at.anchor === "middle" ? at.x - w / 2 : at.anchor === "end" ? at.x - w : at.x) - shift;
    // renderRichSvgText's line height is the font size + 3.
    const lineY = at.baseline + (segs.length - 1) * (at.size + 3);
    place = { x: start + w, y: lineY };
    if (shift) {
      // The last line's tspans (scripts sit within half a line of its baseline), and the <text>'s
      // own x when that line is its first.
      for (const ts of Array.from(target.children)) {
        if (Math.abs(Number(ts.getAttribute("y")) - lineY) < (at.size + 3) / 2) {
          ts.setAttribute("x", String(Number(ts.getAttribute("x")) - shift));
        }
      }
      if (segs.length === 1) target.setAttribute("x", String(Number(target.getAttribute("x")) - shift));
    }
  }
  target.appendChild(markerTspan(doc, marker, g, place));
}

/** The footnote list as SVG: one <text> per line of `lines` (footnoteListLines), the first
 *  baseline at `firstBaselineY`, `lineHeight` apart, math rendered. A footnote's first line leads
 *  with its marker as a superscript and the text follows on the line's baseline, as the live list
 *  draws `<sup>marker</sup> text`. Shared by the single-pane table body and the multi-pane export,
 *  so both draw a footnote the same way. */
export function renderFootnoteLinesSvg(
  doc: Document,
  lines: FootnoteLine[],
  opts: { x: number; firstBaselineY: number; lineHeight: number; measure: Measure },
): SVGElement[] {
  const { el, drawText } = svgTextKit(doc, opts.measure);
  const o: TextOpts = { anchor: "start", weight: FOOTNOTE_LIST_WEIGHT, fill: TBL.color.muted, size: NOTE_FONT };
  return lines.map((ln, i) => {
    const y = opts.firstBaselineY + i * opts.lineHeight;
    if (ln.marker == null) return drawText(opts.x, y, ln.text, o);
    const marker = markerTspan(doc, ln.marker, LIST_MARKER, { y });
    if (hasMath(ln.text)) {
      // The rich text places every tspan absolutely: start it where the marker ends.
      const markerW = opts.measure(ln.marker, LIST_MARKER.size, o.weight);
      const t = drawText(opts.x + markerW, y, ln.text, { ...o, beside: { lead: true } });
      t.setAttribute("x", String(opts.x));
      t.insertBefore(marker, t.firstChild);
      return t;
    }
    const t = drawText(opts.x, y, "", o);
    t.appendChild(marker);
    if (ln.text) {
      const rest = el("tspan", { y });
      rest.textContent = ln.text;
      t.appendChild(rest);
    }
    return t;
  });
}

/** The notes key as SVG, at the footnote list's type, as the live grid (fillNotesKeyHtml) draws
 *  it: a key column `key.columnWidth` wide at `x` holding each entry's sample centred in it (a mark
 *  in body ink, a style's "123" in that style, a fill's swatch), then the text in the list's ink at
 *  one left edge KEY_GAP right of the column. The first baseline at `firstBaselineY`, lines KEY_LINE
 *  apart and entries KEY_ROW_GAP further apart; a wrapped entry's sample is centred on its lines.
 *  Shared by the single-pane table body and the multi-pane export. */
export function renderKeyLinesSvg(
  doc: Document,
  key: KeyList,
  opts: { x: number; firstBaselineY: number; measure: Measure },
): SVGElement[] {
  const { el, drawText } = svgTextKit(doc, opts.measure);
  const o: TextOpts = { anchor: "start", weight: FOOTNOTE_LIST_WEIGHT, fill: TBL.color.muted, size: NOTE_FONT };
  const cx = opts.x + key.columnWidth / 2;
  const textX = opts.x + key.columnWidth + KEY_GAP;
  // Each line's baseline: KEY_LINE per line before it, KEY_ROW_GAP per entry started before it.
  const ys: number[] = [];
  let y = opts.firstBaselineY - KEY_LINE;
  key.lines.forEach((ln, i) => {
    y += KEY_LINE + (ln.entry != null && i > 0 ? KEY_ROW_GAP : 0);
    ys.push(y);
  });
  return key.lines.flatMap((ln, i) => {
    const out: SVGElement[] = [];
    const e = ln.entry;
    if (e != null) {
      // The entry's lines run to the next entry's first line; its sample sits on their middle.
      let n = 1;
      while (i + n < key.lines.length && key.lines[i + n]!.entry == null) n++;
      const sy = ys[i]! + ((n - 1) * KEY_LINE) / 2;
      const fill = keyFillOf(e);
      if (fill != null) {
        out.push(el("rect", {
          class: "tbl-table-key-swatch", x: cx - KEY_SWATCH / 2, y: sy + KEY_SWATCH_DROP - KEY_SWATCH, width: KEY_SWATCH, height: KEY_SWATCH, fill,
        }));
      } else if ("mark" in e) {
        out.push(drawText(cx, sy, e.mark, { ...o, anchor: "middle", fill: TBL.color.text, cls: "tbl-table-key-mark" }));
      } else {
        out.push(drawText(cx, sy, KEY_SAMPLE_TEXT, {
          ...o, anchor: "middle", fill: TBL.color.text, cls: "tbl-table-key-style", ...(e.style === "italic" ? { italic: true } : {}),
        }));
        if (e.style === "underline") {
          const ly = sy + CELL_UNDERLINE.offset + CELL_UNDERLINE.thickness / 2;
          const w = opts.measure(KEY_SAMPLE_TEXT, NOTE_FONT, o.weight);
          out.push(el("line", {
            class: "tbl-table-key-underline", x1: cx - w / 2, y1: ly, x2: cx + w / 2, y2: ly,
            stroke: TBL.color.text, "stroke-width": CELL_UNDERLINE.thickness,
          }));
        }
      }
    }
    if (ln.text) out.push(drawText(textX, ys[i]!, ln.text, { ...o, cls: "tbl-table-key-text" }));
    return out;
  });
}

// Sign coloring (no dedicated structural token; use brand green/red categorical bases).
const SIGN_POS = tokens.categorical[3]!.base; // green
const SIGN_NEG = tokens.categorical[4]!.base; // red

export function renderTableSvg(
  model: TableModel,
  layout: TableLayout,
  opts: { document: Document; spec?: TableSpec; measure?: (s: string, fontPx: number, weight: number) => number },
): SVGSVGElement {
  const doc = opts.document;
  const spec = opts.spec;
  // Text measurer for placing rich (math) runs. Only used on strings that contain math markup;
  // plain text never reaches it. Falls back to the SSR char-estimate when not supplied (tests).
  const measure = opts.measure ?? ((s: string, fontPx: number) => s.length * fontPx * 0.6);
  const headerTierRules = spec?.header_tier_rules === true; // default: no inter-tier rules
  const spannerRules = spec?.spanner_rules !== false; // default: draw flanking rules

  const { el, drawText } = svgTextKit(doc, measure);
  // Multi-line text. With no math on any line it emits the original single <text> + per-line
  // <tspan> (byte-identical to before); if any line has math, each line becomes its own rich
  // <text> at the same baseline so the math renders correctly. `beside.trail`: a marker follows the
  // last line. The layout's lines are already as drawn.
  const drawLines = (
    lines: string[],
    x: number,
    firstBaselineY: number,
    lineHeight: number,
    o: { anchor: "start" | "middle" | "end"; weight: number; fill: string; size: number; italic?: boolean; beside?: LineNeighbours },
  ): SVGElement[] => {
    if (!lines.some(hasMath)) {
      const t = el("text", {
        x, y: firstBaselineY, "text-anchor": o.anchor,
        "font-family": TBL.font, "font-size": o.size, "font-weight": o.weight, fill: o.fill,
        ...(o.italic ? { "font-style": "italic" } : {}),
      });
      lines.forEach((ln, li) => {
        const ts = el("tspan", { x, dy: li === 0 ? 0 : lineHeight });
        ts.textContent = ln;
        t.appendChild(ts);
      });
      return [t];
    }
    return lines.map((ln, li) => drawText(x, firstBaselineY + li * lineHeight, ln, { ...o, beside: li === lines.length - 1 ? o.beside : undefined }));
  };
  // Rule helpers — three weights mirroring the HTML (border-collapse) hierarchy:
  //   strong (#999) header→body separator; group (#E5E5E5) divider above a row group;
  //   row    (#F0F0F0) the light gridline between data rows.
  const rule = (x1: number, y1: number, x2: number, y2: number, stroke: string): SVGElement =>
    el("line", { x1, y1, x2, y2, stroke, "stroke-width": 1 });
  const ruleStrong = (x1: number, y1: number, x2: number, y2: number) =>
    rule(x1, y1, x2, y2, TBL.color.axisStroke);
  const ruleGroup = (x1: number, y1: number, x2: number, y2: number) =>
    rule(x1, y1, x2, y2, TBL.color.border);
  const ruleRow = (x1: number, y1: number, x2: number, y2: number) =>
    rule(x1, y1, x2, y2, TBL.color.gridline);
  // A cell's footnote marker: a superscript tspan on the cell's last line. `drawn` is the string the
  // target <text> was drawn from and `baseline` that text's first baseline. After plain text the
  // marker continues the text, rising by dy, as it always has. After rich text (math or a `\\`) the
  // last tspan may be a script with its own y, and a stacked script is as wide as its wider half,
  // so the marker is placed explicitly: right of the last line's measured width, risen from its
  // baseline.
  const appendFootnoteMarker = (
    target: SVGElement, marker: string,
    at: { drawn: string; x: number; anchor: "start" | "middle" | "end"; baseline: number; weight: number },
  ): void => {
    let place: { x: number; y: number } | undefined;
    if (hasMath(at.drawn) || hasBreak(at.drawn)) {
      const segs = splitBreaks(at.drawn);
      const w = richWidth(segs[segs.length - 1]!, BODY_FONT, at.weight, measure, true);
      const start = at.anchor === "middle" ? at.x - w / 2 : at.anchor === "end" ? at.x - w : at.x;
      place = { x: start + w, y: at.baseline + (segs.length - 1) * RICH_BODY_LINE };
    }
    target.appendChild(markerTspan(doc, marker, CELL_MARKER, place));
  };
  // cell_style_column `underline`: a line under each line of `str` (a `\\` starts a new one, as drawn),
  // the figure's measured width, not its footnote marker's, as the live span (render-html.ts).
  // `marker` is the footnote marker that follows `str`: on plain text it continues the text's anchored
  // chunk (appendFootnoteMarker), so a centred or end-anchored figure sits left of `x` by its share of
  // the marker's width; after rich text the marker is placed on its own and moves nothing.
  const underlineText = (
    str: string, x: number, anchor: "start" | "middle" | "end", baseline: number, weight: number, stroke: string,
    marker?: string,
  ): SVGElement[] =>
    splitBreaks(str).flatMap((seg, si, segs) => {
      const w = richWidth(seg, BODY_FONT, weight, measure, marker != null && si === segs.length - 1);
      if (w <= 0) return [];
      const wm = marker != null && !hasMath(str) && !hasBreak(str) ? measure(marker, CELL_MARKER.size, weight) : 0;
      const x1 = anchor === "middle" ? x - (w + wm) / 2 : anchor === "end" ? x - w - wm : x;
      const y = baseline + si * RICH_BODY_LINE + CELL_UNDERLINE.offset + CELL_UNDERLINE.thickness / 2;
      return [el("line", {
        class: "tbl-table-cell-underline", x1, y1: y, x2: x1 + w, y2: y, stroke, "stroke-width": CELL_UNDERLINE.thickness,
      })];
    });
  // Hairline rule in the lighter border tone, used for the inline flanking rules on banner cells.
  const spannerLine = (x1: number, y1: number, x2: number, y2: number): SVGElement =>
    rule(x1, y1, x2, y2, TBL.color.border);

  const svg = el("svg", {
    xmlns: SVG_NS,
    width: layout.totalWidth,
    height: layout.totalHeight,
    viewBox: `0 0 ${layout.totalWidth} ${layout.totalHeight}`,
  }) as SVGSVGElement;

  // Stub wrapping / clipping. A non-wrapping stub is normally sized to fit its longest label, so it
  // only needs clipping when a fixed stub_width is set narrower than a label — clip to the column.
  const stubWrap = spec?.stub_wrap === true && spec?.stub_nowrap !== true;
  const clipStub = !stubWrap && spec?.stub_width != null;
  if (clipStub) {
    const defs = el("defs");
    const cp = el("clipPath", { id: "tbl-stub-clip" });
    cp.appendChild(el("rect", { x: 0, y: 0, width: layout.stubWidth, height: layout.totalHeight }));
    defs.appendChild(cp);
    svg.appendChild(defs);
  }

  // ---- Header ----
  const headerG = el("g", { class: "tbl-table-header" });
  const hasSublabel = model.leaves.some((l) => l.sublabel != null);
  // All leaf labels share one bottom baseline (HTML vertical-align:bottom), so multi-line labels
  // grow upward into the taller leaf tier without disturbing the row of column labels. A sublabel
  // with a `\\` break makes every sublabel block that many lines deep (layout.sublabelLines).
  const sublabelLines = layout.sublabelLines ?? 1;
  const leafLabelBottom = layout.headerHeight - (hasSublabel ? SUBLABEL_LINE * sublabelLines : 0) - LEAF_BOTTOM_PAD;
  const sublabelBaseline = layout.headerHeight - SUBLABEL_BOTTOM_PAD - (sublabelLines - 1) * SUBLABEL_LINE;

  for (const tier of layout.header) {
    for (const entry of tier) {
      const { cell, rect } = entry;
      // Subtle bg rect behind each header cell (also the rowspan-detection hook for tests).
      headerG.appendChild(
        el("rect", {
          class: "tbl-table-header-bg",
          x: rect.x,
          y: rect.y,
          width: rect.w,
          height: rect.h,
          fill: "none",
        }),
      );
      const cx = rect.x + rect.w / 2;
      const isLeaf = cell.leafKey != null;

      if (isLeaf) {
        // Leaf label, bottom-aligned. Over a text column it left-aligns to match the cells;
        // otherwise it is centered.
        const leaf = model.leaves.find((l) => l.key === cell.leafKey);
        const isTextCol = leaf?.isText === true;
        const align = leaf ? columnAlignOf(spec, leaf.lastValue) : undefined;
        const { x: hx, anchor } = align
          ? alignedX(rect, align)
          : { x: isTextCol ? rect.x + PAD_X : cx, anchor: isTextCol ? ("start" as const) : ("middle" as const) };
        const lines = entry.lines ?? [cell.text];
        const headMarker = leaf ? ownValue(spec?.header_footnotes, leaf.lastValue) : undefined;
        const beside = { trail: !!headMarker };
        if (lines.length > 1) {
          const firstBaseline = leafLabelBottom - (lines.length - 1) * HEADER_LINE_HEIGHT;
          for (const el2 of drawLines(lines, hx, firstBaseline, HEADER_LINE_HEIGHT, {
            anchor, weight: 700, fill: TBL.color.heading, size: HEADER_FONT, beside,
          })) headerG.appendChild(el2);
        } else {
          headerG.appendChild(
            drawText(hx, leafLabelBottom, lines[0] ?? "", {
              anchor,
              weight: 700,
              fill: TBL.color.heading,
              size: HEADER_FONT,
              beside,
            }),
          );
        }
        // header_footnotes: the marker follows the label's last line (the bottom line).
        if (headMarker) {
          appendHeadingMarker(doc, headerG.lastChild as SVGElement, headMarker, HEADER_MARKER, {
            drawn: lines[lines.length - 1] ?? "", x: hx, anchor, baseline: leafLabelBottom, weight: 700, size: HEADER_FONT,
          }, measure);
        }
        if (leaf?.sublabel != null) {
          headerG.appendChild(
            drawText(hx, sublabelBaseline, leaf.sublabel, {
              anchor,
              weight: 400,
              fill: TBL.color.muted,
              size: SUBLABEL_FONT,
              cls: "tbl-table-sublabel",
            }),
          );
        }
      } else {
        // Banner / upper-tier cell: vertically centered in its rect. A `\\` label centres its
        // block of lines (the layout gave the tier a header line per extra line).
        const bannerLines = breakLineCount(cell.text);
        const by = rect.y + rect.h / 2 + HEADER_FONT / 3 - ((bannerLines - 1) * HEADER_LINE_HEIGHT) / 2;
        headerG.appendChild(
          drawText(cx, by, cell.text, {
            anchor: "middle",
            weight: 700,
            fill: TBL.color.heading,
            size: HEADER_FONT,
          }),
        );
        // Banner cells (colSpan > 1) get horizontal rules flanking the centered label, extending
        // to the cell's edges, to show the columns they govern. Disabled when spanner_rules:false.
        if (cell.colSpan > 1 && spannerRules) {
          const ruleY = rect.y + rect.h / 2;
          const { half: halfText, minRule } = bannerRuleHalf(cell.text, rect, measure);
          // Never inverted: with no room beside the label (the banner fit can size a cell to exactly
          // label + gaps) there is no rule; a live flex rule with no room shrinks to nothing too.
          if (rect.w / 2 - halfText - PAD_X >= minRule) {
            headerG.appendChild(spannerLine(rect.x + PAD_X, ruleY, cx - halfText, ruleY));
            headerG.appendChild(spannerLine(cx + halfText, ruleY, rect.x + rect.w - PAD_X, ruleY));
          }
        }
      }
    }
  }
  // Stub corner label (stub_header), left-aligned and bottom-aligned with the leaf headers, then
  // its corner_footnote marker (drawn alone when there is no label).
  const cornerMarker = spec?.corner_footnote;
  if (layout.cornerLines) {
    // Wrapped to a set stub_width (layout.cornerLines): drawn as a wrapped leaf label is, the last
    // line on the leaf labels' baseline and the marker after it.
    const lines = layout.cornerLines;
    for (const el2 of drawLines(lines, PAD_X, leafLabelBottom - (lines.length - 1) * HEADER_LINE_HEIGHT, HEADER_LINE_HEIGHT, {
      anchor: "start", weight: 700, fill: TBL.color.heading, size: HEADER_FONT, beside: { trail: !!cornerMarker },
    })) headerG.appendChild(el2);
    if (cornerMarker) {
      appendHeadingMarker(doc, headerG.lastChild as SVGElement, cornerMarker, HEADER_MARKER, {
        drawn: lines[lines.length - 1]!, x: PAD_X, anchor: "start", baseline: leafLabelBottom, weight: 700, size: HEADER_FONT,
      }, measure);
    }
  } else if (model.stubHeader || cornerMarker) {
    const cornerLines = breakLineCount(model.stubHeader);
    const cornerTop = leafLabelBottom - (cornerLines - 1) * HEADER_LINE_HEIGHT;
    const corner = drawText(PAD_X, cornerTop, model.stubHeader, {
      anchor: "start",
      weight: 700,
      fill: TBL.color.heading,
      size: HEADER_FONT,
      beside: { trail: !!cornerMarker },
    });
    if (cornerMarker) {
      appendHeadingMarker(doc, corner, cornerMarker, HEADER_MARKER, {
        drawn: model.stubHeader, x: PAD_X, anchor: "start", baseline: cornerTop, weight: 700, size: HEADER_FONT,
      }, measure);
    }
    headerG.appendChild(corner);
  }
  // Inter-tier rules are OFF by default; drawn (in the medium border tone) only when
  // header_tier_rules is enabled, at the actual tier boundaries.
  const tiers = model.headerRows.length;
  if (headerTierRules) {
    for (let t = 1; t < tiers; t++) {
      headerG.appendChild(ruleGroup(0, layout.tierY[t]!, layout.totalWidth, layout.tierY[t]!));
    }
  }
  // The header→body rule always stays and spans the FULL width (x=0 → totalWidth), so it crosses
  // the stub corner continuously (bug #4).
  headerG.appendChild(ruleStrong(0, layout.headerHeight, layout.totalWidth, layout.headerHeight));
  svg.appendChild(headerG);

  // ---- Body ----
  const bodyG = el("g", { class: "tbl-table-body" });
  layout.rows.forEach((entry, idx) => {
    if ("group" in entry) {
      const { group, rect, noteLines, topGap, isFirst } = entry;
      const labelExtra = ((entry.labelLines ?? 1) - 1) * STUB_LINE_HEIGHT; // `\\` lines in the label
      const g = el("g", { class: "tbl-table-group" });
      // Divider above the group (medium border tone); the first group has no rule (HTML).
      if (!isFirst) g.appendChild(ruleGroup(0, rect.y, layout.totalWidth, rect.y));
      const x = PAD_X + group.level * INDENT_STEP;
      const labelBaseline = rect.y + topGap + BODY_FONT;
      // Collapsible parity: a small caret glyph before the group label (right-pointing when the
      // group exported collapsed, down-pointing when expanded), mirroring the live table's caret.
      // Only for collapsible specs, so non-collapsible export output is byte-identical. The label
      // shifts right by a fixed slot regardless of caret orientation; group rows span the full
      // table width, so the shift can never clip the label.
      let labelX = x;
      if (spec?.collapsible) {
        const cy = labelBaseline - BODY_FONT / 3; // optical midline of the label text
        const d = group.collapsed
          ? `M ${x} ${cy - 4} L ${x + 5} ${cy} L ${x} ${cy + 4} Z` // right-pointing (collapsed)
          : `M ${x} ${cy - 2.5} L ${x + 8} ${cy - 2.5} L ${x + 4} ${cy + 2.5} Z`; // down-pointing (expanded)
        g.appendChild(el("path", { class: "tbl-table-caret", d, fill: TBL.color.heading }));
        labelX = x + 13;
      }
      g.appendChild(
        drawText(labelX, labelBaseline, group.label, {
          anchor: "start",
          weight: GROUP_LABEL.weight,
          fill: GROUP_LABEL.fill,
          size: BODY_FONT,
        }),
      );
      // Group note: italic + muted, wrapped onto its own line(s) below the label.
      noteLines.forEach((ln, li) => {
        g.appendChild(
          drawText(x, labelBaseline + labelExtra + GROUP_NOTE_GAP + NOTE_FONT + li * GROUP_NOTE_LINE_HEIGHT, ln, {
            anchor: "start",
            weight: 400,
            fill: TBL.color.muted,
            size: NOTE_FONT,
            italic: true,
          }),
        );
      });
      bodyG.appendChild(g);
      return;
    }

    const { row, rect, cellRects } = entry;
    const rg = el("g", { class: "tbl-table-row" });
    // A row tree's top-level parent sits below a group heading's top gap (live: its cells' padding-top),
    // so its content centres in the rest of the row. Every other row centres in the whole row.
    const midY = entry.topGap == null
      ? rect.y + rect.h / 2
      : rect.y + (entry.topGap - ROW_PAD_TOP) + (rect.h - (entry.topGap - ROW_PAD_TOP)) / 2;
    const baseY = midY + BODY_FONT / 3;
    // Row-tree structure (stub_depth), label and values alike: a top-level parent as a group label,
    // a nested parent semibold; leaves, memos and every row outside a tree in body text.
    const topParent = isTreeTopParent(row);
    const rowWeight = isBoldStyle(row) ? BOLD_WEIGHT
      : topParent ? GROUP_LABEL.weight : row.tree?.parent ? TREE_NESTED_WEIGHT : BODY_WEIGHT;
    // row_styles italic, label and values alike (absent otherwise, so unstyled rows draw as before).
    const italic = isItalicStyle(row) ? { italic: true } : {};
    const rowFill = topParent ? GROUP_LABEL.fill : TBL.color.text;
    // Whole-row emphasis (emphasis_rows) drives the stub weight — NOT emphasis_column, which stays
    // per-cell and never reaches row.emphasis (see model.ts). This is a deliberate behavior change
    // from the old `row.cells.some(c => c.emphasis)` heuristic, which also bolded the stub for a
    // column-only emphasis with no row-level highlight to match.
    const stubWeight = row.emphasis ? 700 : rowWeight;
    const stubX = PAD_X + row.level * INDENT_STEP;

    // Highlight rect behind the stub cell, matching the value-cell emph rects, drawn BEFORE the
    // stub text so the text paints on top.
    if (row.emphasis) {
      rg.appendChild(
        el("rect", {
          class: "tbl-table-cell-emph",
          x: 0,
          y: rect.y,
          width: rect.w,
          height: rect.h,
          fill: TBL.color.bgSubtle,
        }),
      );
    }

    // Stub label, left-aligned, indented by level. Wrapped onto multiple lines when the layout
    // wrapped it (stub_wrap); otherwise a single line, clipped to the column when capped.
    // row_footnotes (keyed by the raw label): the marker follows the label's last line.
    const stubLines = entry.stubLines;
    const rowMarker = ownValue(spec?.row_footnotes, row.stubPath[row.stubPath.length - 1] ?? "");
    if (stubLines && stubLines.length > 1) {
      const blockH = (stubLines.length - 1) * STUB_LINE_HEIGHT;
      const firstBaseline = midY - blockH / 2 + BODY_FONT / 3;
      for (const el2 of drawLines(stubLines, stubX, firstBaseline, STUB_LINE_HEIGHT, {
        anchor: "start", weight: stubWeight, fill: rowFill, size: BODY_FONT, ...italic, beside: { trail: !!rowMarker },
      })) rg.appendChild(el2);
      if (rowMarker) {
        appendHeadingMarker(doc, rg.lastChild as SVGElement, rowMarker, CELL_MARKER, {
          drawn: stubLines[stubLines.length - 1]!, x: stubX, anchor: "start", weight: stubWeight, size: BODY_FONT,
          baseline: firstBaseline + blockH,
        }, measure);
      }
    } else {
      const st = drawText(stubX, baseY, row.label, {
        anchor: "start",
        weight: stubWeight,
        fill: rowFill,
        size: BODY_FONT,
        ...italic,
        beside: { trail: !!rowMarker },
      });
      if (rowMarker) {
        appendHeadingMarker(doc, st, rowMarker, CELL_MARKER, {
          drawn: row.label, x: stubX, anchor: "start", baseline: baseY, weight: stubWeight, size: BODY_FONT,
        }, measure);
      }
      if (clipStub) st.setAttribute("clip-path", "url(#tbl-stub-clip)");
      rg.appendChild(st);
    }

    // One cell per leaf: numeric cells centered; text cells left-aligned (and wrapped when the
    // layout wrapped them to the column width).
    row.cells.forEach((cell, i) => {
      const cr = cellRects[i] as CellRect;
      const cg = el("g", { class: "tbl-table-cell" });
      if (cell.emphasis) {
        cg.appendChild(
          el("rect", {
            class: "tbl-table-cell-emph",
            x: cr.x,
            y: cr.y,
            width: cr.w,
            height: cr.h,
            fill: TBL.color.bgSubtle,
          }),
        );
      }
      // cell_style_column: a fill over any emphasis tint (as live), italic beside row_styles italic.
      const cellFill = cellFillOf(cell.styles);
      if (cellFill != null) {
        cg.appendChild(el("rect", { class: "tbl-table-cell-fill", x: cr.x, y: cr.y, width: cr.w, height: cr.h, fill: cellFill }));
      }
      const cellItalic = cell.styles?.includes("italic") ? { italic: true } : italic;
      const underline = cell.styles?.includes("underline") === true;
      // On a fill, the sign colour is the darker tier that holds 4.5:1 there (cell-styles.ts).
      const fill = cellSignOnFill(cell.styles, cell.signClass)
        ?? (cell.signClass === "pos" ? SIGN_POS : cell.signClass === "neg" ? SIGN_NEG : rowFill);
      const weight = cell.emphasis ? 700 : rowWeight;
      const cellLines = entry.cellLines?.[i];
      const beside = { trail: cell.footnote != null };
      const align = columnAlignOf(spec, model.leaves[i]!.lastValue);
      if (cell.isText) {
        const { x: tx, anchor } = align ? alignedX(cr, align) : { x: cr.x + PAD_X, anchor: "start" as const };
        const drawn: SVGElement[] = [];
        const lines: SVGElement[] = []; // underlines, drawn after the text
        if (cellLines && cellLines.length > 1) {
          const blockH = (cellLines.length - 1) * STUB_LINE_HEIGHT;
          const firstBaseline = midY - blockH / 2 + BODY_FONT / 3;
          drawn.push(...drawLines(cellLines, tx, firstBaseline, STUB_LINE_HEIGHT, {
            anchor, weight, fill: rowFill, size: BODY_FONT, ...cellItalic, beside,
          }));
          if (underline) {
            cellLines.forEach((ln, li) => lines.push(...underlineText(
              ln, tx, anchor, firstBaseline + li * STUB_LINE_HEIGHT, weight, rowFill,
              li === cellLines.length - 1 ? cell.footnote : undefined,
            )));
          }
        } else {
          drawn.push(drawText(tx, baseY, cell.text, { anchor, weight, fill: rowFill, size: BODY_FONT, ...cellItalic, beside }));
          if (underline) lines.push(...underlineText(cell.text, tx, anchor, baseY, weight, rowFill, cell.footnote));
        }
        // The marker follows the cell's last drawn line, as the live <sup> follows its text.
        if (cell.footnote != null) {
          const multi = cellLines != null && cellLines.length > 1;
          const blockH = multi ? (cellLines.length - 1) * STUB_LINE_HEIGHT : 0;
          appendFootnoteMarker(drawn[drawn.length - 1]!, cell.footnote, multi
            ? { drawn: cellLines[cellLines.length - 1]!, x: tx, anchor, weight, baseline: midY + blockH / 2 + BODY_FONT / 3 }
            : { drawn: cell.text, x: tx, anchor, weight, baseline: baseY });
        }
        for (const d of [...drawn, ...lines]) cg.appendChild(d);
        rg.appendChild(cg);
        return;
      }
      const num = align ? alignedX(cr, align) : { x: cr.x + cr.w / 2, anchor: "middle" as const };
      if (cellLines && cellLines.length > 1) {
        // column_wrap wrapped the figure (it has a space, as `$ 12,345` does): one line a line, as
        // live, and the marker after the last.
        const blockH = (cellLines.length - 1) * STUB_LINE_HEIGHT;
        const firstBaseline = midY - blockH / 2 + BODY_FONT / 3;
        const drawn = drawLines(cellLines, num.x, firstBaseline, STUB_LINE_HEIGHT, {
          anchor: num.anchor, weight, fill, size: BODY_FONT, ...cellItalic, beside,
        });
        if (cell.footnote != null) {
          appendFootnoteMarker(drawn[drawn.length - 1]!, cell.footnote, {
            drawn: cellLines[cellLines.length - 1]!, x: num.x, anchor: num.anchor, weight, baseline: midY + blockH / 2 + BODY_FONT / 3,
          });
        }
        for (const d of drawn) cg.appendChild(d);
        if (underline) {
          cellLines.forEach((ln, li) => {
            for (const u of underlineText(ln, num.x, num.anchor, firstBaseline + li * STUB_LINE_HEIGHT, weight, fill,
              li === cellLines.length - 1 ? cell.footnote : undefined)) cg.appendChild(u);
          });
        }
        rg.appendChild(cg);
        return;
      }
      const t = drawText(num.x, baseY, cell.text, {
        anchor: num.anchor,
        weight,
        fill,
        size: BODY_FONT,
        ...cellItalic,
        beside,
      });
      if (cell.footnote != null) {
        appendFootnoteMarker(t, cell.footnote, { drawn: cell.text, x: num.x, anchor: num.anchor, weight, baseline: baseY });
      }
      cg.appendChild(t);
      if (underline) for (const ln of underlineText(cell.text, num.x, num.anchor, baseY, weight, fill, cell.footnote)) cg.appendChild(ln);
      rg.appendChild(cg);
    });

    // A row tree's top-level parent: the group divider above it (over its cells, as the live border
    // paints over cell backgrounds), except as the first body row.
    if (entry.topGap != null && !entry.isFirst) rg.appendChild(ruleGroup(0, rect.y, layout.totalWidth, rect.y));

    // Row separator: the light gridline between data rows. Suppressed when the next entry is a
    // group or a ruled tree top parent — it draws its own (medium) divider, so the boundary shows a
    // single rule.
    const next = layout.rows[idx + 1];
    const nextIsGroup = next != null && ("group" in next || next.topGap != null);
    if (!nextIsGroup) {
      rg.appendChild(ruleRow(0, rect.y + rect.h, layout.totalWidth, rect.y + rect.h));
    }
    bodyG.appendChild(rg);
  });
  svg.appendChild(bodyG);

  // ---- Notes key (above the footnotes; reserved by the layout only when it has entries) ----
  if (layout.key) {
    const keyTop = layout.totalHeight - layout.footnotesHeight - layout.key.height;
    const kg = el("g", { class: "tbl-table-key" });
    for (const t of renderKeyLinesSvg(doc, layout.key, {
      x: PAD_X, firstBaselineY: keyTop + FOOTNOTE_TOP_GAP + NOTE_FONT, measure,
    })) kg.appendChild(t);
    svg.appendChild(kg);
  }

  // ---- Footnotes (listed below the table body, per spec §8) ----
  if (model.footnotes.length > 0) {
    const bodyBottom = layout.totalHeight - layout.footnotesHeight;
    const fg = el("g", { class: "tbl-table-footnotes" });
    const lines = layout.footnoteLines ?? footnoteListLines(model.footnotes);
    for (const t of renderFootnoteLinesSvg(doc, lines, {
      x: PAD_X, firstBaselineY: bodyBottom + FOOTNOTE_TOP_GAP + NOTE_FONT, lineHeight: FOOTNOTE_LINE_HEIGHT, measure,
    })) fg.appendChild(t);
    svg.appendChild(fg);
  }

  return svg;
}

/** Text x + anchor for a column_align value inside a cell rect (insets match the HTML padding). */
function alignedX(r: CellRect, align: ColumnAlign): { x: number; anchor: "start" | "middle" | "end" } {
  if (align === "left") return { x: r.x + PAD_X, anchor: "start" };
  if (align === "right") return { x: r.x + r.w - PAD_X, anchor: "end" };
  return { x: r.x + r.w / 2, anchor: "middle" };
}

// Shortest flanking rule worth drawing (px); anything shorter is dropped rather than drawn as a dot.
const MIN_RULE = 1;

/** Half the width the flanking rules leave clear around a banner label (label half-width + gap).
 *
 *  The rules were placed by a 7 px/char estimate over the raw string. That estimate is kept where it
 *  draws a sound rule, so those banners are unchanged; the label's measured width is used instead
 *  when the label has a `\\` break (the estimate counted every line, and the break token), or
 *  when the estimate is wrong enough to break the rule: it leaves the rule no room (the rule would
 *  run backwards, x1 > x2) or it puts the rule's inner end inside the label (it would cross the text). */
function bannerRuleHalf(label: string, rect: CellRect, measure: Measure): { half: number; minRule: number } {
  const measured = richWidth(label, HEADER_FONT, 700, measure);
  const estimatedHalf = (collapseSpace(richToPlain(label)).length * 7) / 2 + PAD_X;
  const room = rect.w / 2 - PAD_X; // from the cell centre to the rule's outer end
  const estimateSound = !hasBreak(label) && estimatedHalf <= room && estimatedHalf >= measured / 2;
  // A sound estimate draws exactly the rule it always drew; a measured one drops a sub-pixel rule.
  return estimateSound ? { half: estimatedHalf, minRule: 0 } : { half: measured / 2 + PAD_X, minRule: MIN_RULE };
}
