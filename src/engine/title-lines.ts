// Where a line of text breaks when it is wrapped by measurement: every wrapped text of the PNG export
// that the live card draws as HTML (embed/figure-chrome.ts, embed/export-png.ts), and a long section
// header over horizontal panes (marks/category-band.ts), live and exported.
//
// The rule says where Chromium ends a line under `white-space: normal` with the default `overflow-wrap`
// and `word-break`. The print port uses the same one, so a change here is a change there. It is held to
// Chromium's own breaks on the measured words of test/fixtures/title-breaks-chromium.txt
// (test/title-breaks.test.ts), and to a live card by test/hpane-title-breaks.browser.test.ts. Not
// covered: soft hyphens, signs outside ASCII beside a mark, emoji, and Chinese, Japanese or Korean text.
import { timelineTextWidth } from "./timeline-text";

/** The white space HTML collapses, where a line breaks and the space is dropped. Not the no-break or
 *  fixed-width spaces, which `\s` includes. */
const SPACES = /[ \t\n\r]+/;

const NOBREAK = /[\u00a0\u202f\u2007\u2011]/;
const JOINER = /[\u2060\ufeff\u200d]/;
const FIXED = /[\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]/;
const QUOTES = "\"'\\u2018\\u2019\\u201c\\u201d\\u00ab\\u00bb\\u2039\\u203a";
const OPENING_OR_QUOTE = new RegExp(`[(\\[{${QUOTES}]`);
const BRACKET = /[([{<]/;
const BEFORE_BRACKET = /[!"#%&)*+,.:;=>\\\]|}~]/;
const DASH = /[\u2010\u2012\u2013]/;
/** No line starts with these. */
const NOT_FIRST = new RegExp(`[)\\]}!,./:;?\\u2026\\-\\u2010\\u2012\\u2013${QUOTES}]`);
const LETTER = /[A-Za-z]/;
const OTHER_LETTER = /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u1fff]/;
const HEBREW = /[\u05d0-\u05ea\u05ef-\u05f2]/;
const DIGIT = /[0-9]/;
/** The line and paragraph separators, which a pasted text can hold. A line may end after one but need
 *  not: under `white-space: normal` Chromium draws text that fits on one line, the separator as wide
 *  as a space. */
const SEPARATOR = /[\u2028\u2029]/;
const SOFT_HYPHEN = "\u00ad";
const ZWSP = "\u200b";
const EM_DASH = "\u2014";

/** Whether a line may end between `word[i]` and `word[i + 1]`, inside a word. The first test that
 *  applies decides. */
function mayBreak(word: string, i: number): boolean {
  const c = word[i]!;
  const next = word[i + 1]!;
  const prev = word[i - 1];
  if (SEPARATOR.test(c)) return next !== "\u3000";
  if (SEPARATOR.test(next) || next === ZWSP) return false;
  if (c === ZWSP) return true;
  if (FIXED.test(next)) return false;
  if (JOINER.test(c) || JOINER.test(next) || next === "\u200c" || next === SOFT_HYPHEN) return false;
  if (BEFORE_BRACKET.test(c) && BRACKET.test(next)) return true;
  // Behind a Hebrew letter a dash holds all but another Hebrew letter; a hyphen-minus does not.
  if (DASH.test(c) && prev !== undefined && HEBREW.test(prev)) return HEBREW.test(next);
  if (next === EM_DASH) return c !== EM_DASH && !OPENING_OR_QUOTE.test(c) && !NOBREAK.test(c);
  const opensWord = prev === undefined || prev === ZWSP || NOBREAK.test(prev) || SEPARATOR.test(prev);
  if (c === "-") {
    // Before a digit it is a minus sign unless it follows an ASCII letter or digit.
    if (DIGIT.test(next)) return prev !== undefined && (DIGIT.test(prev) || LETTER.test(prev));
    if (OTHER_LETTER.test(next)) return !opensWord && prev !== "-" && prev !== "?";
    if (/[-"']/.test(next)) return true;
    return next !== "$" && !NOT_FIRST.test(next);
  }
  if (DASH.test(c)) return !NOT_FIRST.test(next) && !(opensWord && (LETTER.test(next) || OTHER_LETTER.test(next)));
  if (c === "?" && next === "-") return true;
  if (c === EM_DASH || c === "?" || c === "\u2026") return !NOT_FIRST.test(next) && !NOBREAK.test(next);
  if (FIXED.test(c)) return !NOT_FIRST.test(next);
  if (c === "/") return OTHER_LETTER.test(next) && !HEBREW.test(next);
  if (c === "!") return OTHER_LETTER.test(next);
  return false;
}

/** A stretch of text no line breaks inside: `text.slice(start, end)`. `space` when white space stood
 *  before it, which draws as one space unless the piece starts its line. */
export interface TextPiece { start: number; end: number; space: boolean }

/** Stretches of a text, `[start, end)`, inside which only white space breaks a line. */
export type HeldSpans = ReadonlyArray<readonly [number, number]>;

/** `text` cut at every place a line may end. */
export function textPieces(text: string, held: HeldSpans = []): TextPiece[] {
  const isHeld = (k: number): boolean => held.some(([a, b]) => k > a && k < b);
  const out: TextPiece[] = [];
  let at = 0;
  for (const part of text.split(/([ \t\n\r]+)/)) {
    if (part && !SPACES.test(part)) {
      let start = 0;
      for (let i = 0; i < part.length; i++) {
        if (i < part.length - 1 && (!mayBreak(part, i) || isHeld(at + i + 1))) continue;
        out.push({ start: at + start, end: at + i + 1, space: start === 0 && out.length > 0 });
        start = i + 1;
      }
    }
    at += part.length;
  }
  return out;
}

/** `text` in lines no wider than `maxWidth` by `width`, filled greedily as a browser fills them. A
 *  piece wider than that has a line of its own and runs past it. White space alone has no lines. */
export function breakLines(text: string, maxWidth: number, width: (s: string) => number, held?: HeldSpans): string[] {
  const lines: string[] = [];
  let line = "";
  for (const { start, end, space } of textPieces(text, held)) {
    const piece = text.slice(start, end);
    const trial = line ? `${line}${space ? " " : ""}${piece}` : piece;
    if (line && width(trial) > maxWidth) {
      lines.push(line);
      line = piece;
    } else {
      line = trial;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** `breakLines` for a heading in Figtree 700 at `size` px. Text that fits is returned whole, exactly as
 *  written. Widths come from the committed Figtree advance table rather than canvas `measureText`:
 *  whether a pane title wraps decides the grid's geometry, so it must not depend on the measuring
 *  backend. */
export function titleLines(text: string, maxWidth: number, size: number): string[] {
  const width = (s: string): number => timelineTextWidth(s, size, 700);
  if (width(text) <= maxWidth) return [text];
  const lines = breakLines(text, maxWidth, width);
  return lines.length ? lines : [text];
}

/** Whether a pane title draws as nothing: none, or only the white space HTML collapses. */
export const isBlankTitle = (text: string | null | undefined): boolean => !/[^ \t\r\n\f]/.test(text ?? "");
