// Shared SVG "chrome" for self-contained figure exports (charts and tables): the
// title (+ logo), subtitle, notes, and source line that frame a figure body. Extracted from
// export-png.ts so the chart and table PNG exporters draw identical chrome and cannot drift.
//
// Pure — no canvas, no async, no external resources. The body (chart or table) is positioned
// between the top chrome and the bottom chrome by the caller, using the offsets returned here.

import { TBL } from "../engine/theme.js";
import { LOGO_DATA_URL, FIGTREE_FONT_FACE, LOGO_ASPECT } from "./assets.js";
import { parseInlineLinks, isPlainText } from "../spec/rich-text.js";
import type { TextRun } from "../spec/rich-text.js";
import { breakLines, endsSoft, fillLines, HYPHEN, textPieces } from "../engine/title-lines.js";
import type { HeldSpans } from "../engine/title-lines.js";

/** A run as the EXPORT draws it: the parser's run plus the bold flag the "Source: " prefix needs.
 *  `bold` is presentation, so it stays out of the shared spec-side type. */
export type ChromeRun = TextRun & { bold?: boolean };

/** Wrap one chrome string, taking the ORIGINAL `wrapText` path whenever it holds no link.
 *
 *  That branch is the byte-identical guarantee, not an optimization: every spec written before this
 *  feature parses to a single plain run, so it wraps through exactly the code it always did, and
 *  `composeBottomChrome` then draws it through exactly the branch it always did. `linked` is what
 *  the caller keys that decision off. */
function wrapChrome(
  s: string,
  font: string,
  maxWidth: number,
  prefix?: string,
): { lines: ChromeRun[][]; linked: boolean } {
  const runs = parseInlineLinks(s);
  if (isPlainText(runs)) {
    return {
      lines: wrapText(`${prefix ?? ""}${s}`, font, maxWidth).map((l) => [{ text: l }]),
      linked: false,
    };
  }
  const withPrefix: ChromeRun[] = prefix ? [{ text: prefix, bold: true }, ...runs] : runs;
  return { lines: wrapRuns(withPrefix, font, maxWidth), linked: true };
}

export const SVG_NS = "http://www.w3.org/2000/svg";
export const XLINK_NS = "http://www.w3.org/1999/xlink";

// Layout tokens — match the AI Labor Market Tracker export exactly.
export const W = 1000;
export const H = 750;
export const MARGIN = 40; // outer padding (all sides)
export const INNER_W = W - MARGIN * 2; // 920
export const LOGO_W = 150;
export const LOGO_H = LOGO_W / LOGO_ASPECT; // 37.5 (logo viewBox is 216×54 = 4:1)
export const LOGO_BASELINE_FRAC = 0.87; // wordmark baseline within the logo box
export const SCALE = 2;

// Typography weights (matching styles.ts Figtree weight scale).
export const W_BODY = 500;
export const W_SEMI = 700;
export const W_BOLD = 800;

export const FONT = TBL.font;
export const NAVY = TBL.color.navy;
export const MUTED = TBL.color.muted;
export const BODY = TBL.color.text;
export const AXIS = TBL.color.axis;
export const HEADING = TBL.color.heading;

// ---------------------------------------------------------------------------
// SVG helpers
// ---------------------------------------------------------------------------

export function svgEl(
  doc: Document,
  name: string,
  attrs: Record<string, string | number> = {},
): SVGElement {
  const el = doc.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export function textEl(
  doc: Document,
  x: number,
  y: number,
  str: string,
  opts: { size: number; weight?: number; fill?: string; anchor?: string },
): SVGElement {
  const { size, weight = 400, fill = HEADING, anchor = "start" } = opts;
  const t = svgEl(doc, "text", {
    x,
    y,
    fill,
    "font-family": FONT,
    "font-size": size,
    "font-weight": weight,
    "text-anchor": anchor,
  });
  t.textContent = str;
  return t;
}

// ---------------------------------------------------------------------------
// Text measurement — uses a canvas for accurate width
// ---------------------------------------------------------------------------

let _measureCtx: CanvasRenderingContext2D | null = null;

export function measureText(text: string, font: string): number {
  if (!_measureCtx) {
    const canvas = document.createElement("canvas");
    _measureCtx = canvas.getContext("2d");
  }
  if (!_measureCtx) return text.length * 8; // fallback
  _measureCtx.font = font;
  return _measureCtx.measureText(text).width;
}

/** `wrapText`'s greedy fill, carrying each word's styling.
 *
 *  Three properties are load-bearing and easy to lose:
 *   - **adjacency.** A run boundary is not a word boundary. `[CES](url).` is ONE word whose last
 *     character is unlinked, and treating the two runs as separate words puts a space before the
 *     full stop. So words are built by walking the runs and breaking only on real whitespace; a
 *     word may carry several differently-styled segments.
 *   - **measurement.** The concatenated visible trial line is measured, exactly as `wrapText` does,
 *     never a sum of per-segment widths — summing drops the kerning across a boundary and moves
 *     wrap points, which would resize a content-height frame.
 *   - **exactness.** The returned segments' text concatenates to the visible line, separators
 *     included, so the drawing step adds nothing of its own.
 *
 *  Lines break where `wrapText` breaks them (engine/title-lines.ts), a link's ends included: a run
 *  boundary neither adds a break nor removes one. Callers still take the plain path for link-free
 *  text; this is the belt to its braces. */
export function wrapRuns(runs: ChromeRun[], font: string, maxWidth: number): ChromeRun[][] {
  /** An unbreakable stretch, as its styled segments; `space`: white space stood before it. */
  interface Unit { segs: Array<{ run: ChromeRun; text: string }>; space: boolean }
  const visible = (us: Unit[]): string =>
    us.map((u, i) => (i > 0 && u.space ? " " : "") + u.segs.map((sg) => sg.text).join("")).join("");

  // The words, for text that fits on one line: that line is drawn exactly as it was before lines
  // could break inside a word.
  const words: Unit[] = [];
  let word: Unit["segs"] = [];
  const endWord = (): void => { if (word.length) { words.push({ segs: word, space: true }); word = []; } };
  for (const run of runs) {
    for (const part of run.text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) endWord();
      else word.push({ run, text: part });
    }
  }
  endWord();

  let lines: Unit[][] = [words];
  if (measureText(visible(words), font) > maxWidth) {
    const text = runs.map((run) => run.text).join("");
    const units = textPieces(text).map(({ start, end, space }): Unit => {
      const segs: Unit["segs"] = [];
      let at = 0;
      for (const run of runs) {
        const part = run.text.slice(Math.max(0, start - at), Math.max(0, end - at));
        if (part) segs.push({ run, text: part });
        at += run.text.length;
      }
      return { segs, space };
    });
    const soft = (k: number): boolean => k < units.length - 1 && endsSoft(units[k]!.segs.at(-1)!.text);
    const line = (a: number, b: number): Unit[] => {
      const us = units.slice(a, b + 1);
      if (!soft(b)) return us;
      const { segs, space } = us.pop()!;
      const { run, text: end } = segs.at(-1)!;
      return [...us, { segs: [...segs.slice(0, -1), { run, text: end + HYPHEN }], space }];
    };
    lines = fillLines(units.length, (a, b) => measureText(visible(line(a, b)), font) <= maxWidth, soft)
      .map(([a, b]) => line(a, b));
  }

  // Flatten to segments, folding each separating space into the segment that follows it, so the
  // drawer concatenates and never has to reason about where a space belongs. The pieces of one word
  // and one run are drawn as one segment.
  return (lines.length ? lines : [[]]).map((ln) => {
    const out: ChromeRun[] = [];
    let last: ChromeRun | undefined;
    ln.forEach((u, i) => u.segs.forEach(({ run, text }, j) => {
      const joins = i > 0 && j === 0;
      if (joins && !u.space && last === run) out[out.length - 1]!.text += text;
      else out.push({ ...run, text: joins && u.space ? ` ${text}` : text });
      last = run;
    }));
    return out;
  });
}

/** `text` in lines no wider than `maxWidth`, broken where the live card's own lines break
 *  (engine/title-lines.ts). A piece with no break in it runs past the width. Text that fits is one
 *  line, any white space in it (a no-break space included) drawn as one space. Inside a `held`
 *  stretch only white space breaks. */
export function wrapText(text: string, font: string, maxWidth: number, held?: HeldSpans): string[] {
  const s = String(text || "");
  const oneLine = s.split(/\s+/).filter(Boolean).join(" ");
  const width = (l: string): number => measureText(l, font);
  if (width(oneLine) <= maxWidth) return [oneLine];
  const lines = breakLines(s, maxWidth, width, held);
  return lines.length ? lines : [oneLine];
}

export function drawLines(
  doc: Document,
  root: SVGElement,
  lines: string[],
  x: number,
  firstBaseline: number,
  lineHeight: number,
  opt: { size: number; weight?: number; fill?: string; anchor?: string },
): number {
  let by = firstBaseline;
  for (const line of lines) {
    root.appendChild(textEl(doc, x, by, line, opt));
    by += lineHeight;
  }
  return lines.length ? by - lineHeight : firstBaseline;
}

// ---------------------------------------------------------------------------
// Root + defs (background + font-face) — shared scaffold for an export SVG.
// ---------------------------------------------------------------------------

/**
 * Create the export root <svg> with the @font-face <style> in <defs> and a white background
 * rect (returned so the caller can patch its height if the frame extends). The body is drawn
 * between top and bottom chrome by the caller.
 */
export function createExportRoot(
  doc: Document,
  width: number,
  height: number,
): { root: SVGSVGElement; bgRect: SVGElement } {
  const root = svgEl(doc, "svg", {
    xmlns: SVG_NS,
    "xmlns:xlink": XLINK_NS,
    width,
    height,
  }) as SVGSVGElement;

  const defs = svgEl(doc, "defs");
  const style = svgEl(doc, "style");
  style.textContent = FIGTREE_FONT_FACE;
  defs.appendChild(style);
  root.appendChild(defs);

  const bgRect = svgEl(doc, "rect", { x: 0, y: 0, width, height, fill: "#FFFFFF" });
  root.appendChild(bgRect);

  return { root, bgRect };
}

// ---------------------------------------------------------------------------
// Top chrome: title (+ logo) and subtitle.
// ---------------------------------------------------------------------------

/** Gap between the title column and the logo beside it. */
const TITLE_LOGO_GAP = 24;
const TITLE_FONT = `${W_BOLD} 22px ${FONT}`;

/**
 * Whether `title` fits in the column the side-by-side layout leaves it beside the logo
 * (`width − 2·MARGIN − LOGO_W − TITLE_LOGO_GAP`: 66px in a 320px frame, 386px at 640, 1026px at
 * 1280). A piece of the title with no break in it that is wider than that column runs under the logo. A caller-given export frame takes the logo row (`composeTopChrome`'s `logoRow`) when
 * this is false.
 */
export function titleFitsBesideLogo(title: string, width: number, held?: HeldSpans): boolean {
  const col = width - MARGIN * 2 - LOGO_W - TITLE_LOGO_GAP;
  return wrapText(title, TITLE_FONT, col, held).every((line) => measureText(line, TITLE_FONT) <= col);
}

/**
 * Draw the title (wrapped, navy, bold), the right-flush logo, and the optional subtitle into
 * `root`. Returns the y cursor at the last drawn baseline (the caller adds its own gap before
 * the body / legend). `width` is the full frame width (logo is flush to its right margin).
 */
export function composeTopChrome(
  doc: Document,
  root: SVGElement,
  opts: {
    title: string; subtitle?: string; width?: number; logoRow?: boolean; topPad?: number;
    /** Where the title's selected option labels stand (spec/title.ts titleLabelSpans): only their white
     *  space breaks a line. */
    titleHeld?: HeldSpans;
  },
): number {
  const width = opts.width ?? W;
  const innerW = width - MARGIN * 2;
  const title = opts.title ?? "";
  const subtitle = opts.subtitle ?? "";

  // Title (+ logo): title first line baseline at MARGIN + 22, the logo beside its first line. With
  // `logoRow` (a vertical timeline's portrait frame, Ruling 50) the logo keeps that position on a row
  // of its own and the title starts below it at the full inner width: beside the logo, a 360px frame
  // leaves the title a 106px column, narrower than ordinary 22px words, which then ran into the logo.
  const logoBaseline = (opts.topPad ?? MARGIN) + 22;
  const logoY = logoBaseline - LOGO_H * LOGO_BASELINE_FRAC;
  const titleFirstBaseline = opts.logoRow ? Math.ceil(logoY + LOGO_H) + 10 + 22 : logoBaseline;
  const titleLines = wrapText(title, TITLE_FONT, opts.logoRow ? innerW : innerW - LOGO_W - TITLE_LOGO_GAP, opts.titleHeld);
  let cursor = drawLines(doc, root, titleLines, MARGIN, titleFirstBaseline, 28, {
    size: 22,
    weight: W_BOLD,
    fill: NAVY,
  });

  // Logo: right edge flush with the content-right bound; baseline shared with the title's first
  // line (or, with `logoRow`, where that line would be). Set both href and xlink:href so it
  // rasterizes across browsers. Always drawn: a spec's `chrome.logo: false` and
  // MountOptions.screenChrome.logo are live-only, and a download keeps the logo.
  const logoEl = svgEl(doc, "image", {
    x: width - MARGIN - LOGO_W,
    y: logoY,
    width: LOGO_W,
    height: LOGO_H,
    href: LOGO_DATA_URL,
  });
  logoEl.setAttributeNS(XLINK_NS, "href", LOGO_DATA_URL);
  root.appendChild(logoEl);

  if (subtitle) {
    cursor = drawLines(doc, root, wrapText(subtitle, `${W_SEMI} 14px ${FONT}`, innerW), MARGIN, cursor + 24, 19, {
      size: 14,
      weight: W_SEMI,
      fill: MUTED,
    });
  }
  return cursor;
}

// ---------------------------------------------------------------------------
// Bottom chrome: note + source.
// ---------------------------------------------------------------------------

/**
 * The vertical space the bottom chrome (note + source) will occupy below the body, so the
 * caller can reserve it. Mirrors the drawing logic in `composeBottomChrome`. Does NOT include
 * the x-axis title (chart-specific) — that is reserved by the chart exporter separately.
 */
const SOURCE_PREFIX = "Source: ";

/** A wrapped line's visible text — the plain path's lines hold exactly one run. */
const plainOf = (line: ChromeRun[]): string => line.map((r) => r.text).join(" ");

/** Draw wrapped runs as SVG text: one <text> per line, one <tspan> per run.
 *
 *  SVG, not HTML — HTML injected into an SVG lands in the XHTML namespace and does not rasterise,
 *  so a link here is drawn as underlined text and is deliberately NOT an <a>: a raster PNG cannot
 *  carry a link target, and an <a> would imply otherwise. Consecutive tspans without `x` flow
 *  naturally, which the bold "Source: " prefix already relied on. */
function drawRunLines(doc: Document, root: SVGElement, lines: ChromeRun[][], top: number): number {
  lines.forEach((line, i) => {
    const g = svgEl(doc, "text", {
      x: MARGIN,
      y: top + i * 15,
      fill: MUTED,
      "font-family": FONT,
      "font-size": 11,
      "font-weight": W_BODY,
      "text-anchor": "start",
    });
    line.forEach((run) => {
      const t = svgEl(doc, "tspan", {
        ...(run.bold ? { "font-weight": W_SEMI } : {}),
        ...(run.href ? { "text-decoration": "underline" } : {}),
      });
      t.textContent = run.text;
      g.appendChild(t);
    });
    root.appendChild(g);
  });
  return top + (lines.length - 1) * 15;
}

/** Wrap the note: as one paragraph, or — when the caller passes its hard-break segments
 *  (`noteLines`, tables only) — each segment wrapped on its own and the lines concatenated. */
function wrapNote(
  note: string,
  noteLines: string[] | undefined,
  font: string,
  innerW: number,
): { lines: ChromeRun[][]; linked: boolean } | null {
  if (!note) return null;
  if (!noteLines || noteLines.length < 2) return wrapChrome(note, font, innerW);
  const parts = noteLines.map((seg) => wrapChrome(seg, font, innerW));
  return { lines: parts.flatMap((p) => p.lines), linked: parts.some((p) => p.linked) };
}

export function bottomChromeHeight(
  opts: { note?: string; noteLines?: string[]; source?: string; width?: number },
): number {
  const width = opts.width ?? W;
  const innerW = width - MARGIN * 2;
  const note = opts.note ?? "";
  const source = opts.source ?? "";
  const font = `${W_BODY} 11px ${FONT}`;
  const noteLines = wrapNote(note, opts.noteLines, font, innerW)?.lines ?? [];
  const sourceLines = source ? wrapChrome(source, font, innerW, SOURCE_PREFIX).lines : [];
  let bottomH = 0;
  if (noteLines.length) bottomH += 18 + (noteLines.length - 1) * 15;
  if (sourceLines.length) bottomH += (note ? 15 : 18) + (sourceLines.length - 1) * 15;
  bottomH += MARGIN - 15; // bottom padding
  return bottomH;
}

/**
 * Draw the note (wrapped) and the "Source: …" line starting at baseline cursor `by` (the bottom
 * of the body). Returns the final baseline used.
 */
export function composeBottomChrome(
  doc: Document,
  root: SVGElement,
  by: number,
  opts: { note?: string; noteLines?: string[]; source?: string; width?: number },
): number {
  const width = opts.width ?? W;
  const innerW = width - MARGIN * 2;
  const note = opts.note ?? "";
  const source = opts.source ?? "";
  const font = `${W_BODY} 11px ${FONT}`;
  const noteWrap = wrapNote(note, opts.noteLines, font, innerW);

  if (noteWrap?.lines.length) {
    if (noteWrap.linked) {
      by = drawRunLines(doc, root, noteWrap.lines, by + 18);
    } else {
      by = drawLines(doc, root, noteWrap.lines.map(plainOf), MARGIN, by + 18, 15, {
        size: 11, weight: W_BODY, fill: MUTED,
      });
    }
  }
  if (source) {
    by += note ? 15 : 18;
    // The "Source: " prefix stays bold on the first line; the rest of that line and every
    // continuation line are regular weight.
    const { lines, linked } = wrapChrome(source, font, innerW, SOURCE_PREFIX);
    if (linked) {
      drawRunLines(doc, root, lines, by);
    } else {
      lines.map(plainOf).forEach((ln, i) => {
        const g = svgEl(doc, "text", {
          x: MARGIN,
          y: by + i * 15,
          fill: MUTED,
          "font-family": FONT,
          "font-size": 11,
          "font-weight": W_BODY,
          "text-anchor": "start",
        });
        if (i === 0 && ln.startsWith(SOURCE_PREFIX)) {
          const pfx = svgEl(doc, "tspan", { "font-weight": W_SEMI });
          pfx.textContent = SOURCE_PREFIX;
          g.appendChild(pfx);
          g.appendChild(doc.createTextNode(ln.slice(SOURCE_PREFIX.length)));
        } else {
          g.textContent = ln;
        }
        root.appendChild(g);
      });
    }
    by += (lines.length - 1) * 15;
  }
  return by;
}
