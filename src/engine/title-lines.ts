// Where a line of text breaks when it is wrapped by measurement: every wrapped text of the PNG export
// that the live card draws as HTML (embed/figure-chrome.ts, embed/export-png.ts), and a long section
// header over horizontal panes (marks/category-band.ts), live and exported.
//
// The rule says where Chromium ends a line under `white-space: normal` with the default `overflow-wrap`
// and `word-break`. The print port uses the same one, so a change here is a change there. It is held to
// Chromium's own breaks on the measured words of test/fixtures/title-breaks-chromium.txt
// (test/title-breaks.test.ts), and to a live card by test/hpane-title-breaks.browser.test.ts. Not
// covered: emoji, and Chinese, Japanese or Korean text.
import { timelineTextWidth } from "./timeline-text";

/** The white space HTML collapses, where a line breaks and the space is dropped. Not the no-break or
 *  fixed-width spaces, which `\s` includes. */
const SPACES = /[ \t\n\r]+/;

const NOBREAK = /[\u00a0\u202f\u2007\u2011]/;
const JOINER = /[\u2060\ufeff\u200d]/;
/** Drawn as part of the character before them: the zero-width non-joiner, accents that combine with a
 *  letter, and the variation selectors. */
const ATTACHED = /[\u200c\u0300-\u036f\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f]/;
const FIXED = /[\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]/;
const QUOTES = "\"'\\u2018\\u2019\\u201c\\u201d\\u00ab\\u00bb\\u2039\\u203a";
const OPENING = /[(\[{\u00a1\u00bf\u201a\u201e]/;
const QUOTE = new RegExp(`[${QUOTES}]`);
const BRACKET = /[([{<]/;
const BEFORE_BRACKET = /[!"#%&)*+,.:;=>\\\]|}~]/;
/** Signs written against a number: currency, percent and degree signs, primes, plus and minus. */
const SIGN = /[$%+\\\u00a2-\u00a5\u00b0\u00b1\u2030-\u2037\u20a0-\u20cf\u2103\u2109\u2116\u2212\u2213]/;
const DASH = /[\u2010\u2012\u2013]/;
/** No line starts with these. */
const NOT_FIRST = new RegExp(`[)\\]}!,./:;?\\u2024-\\u2027\\u203c\\u2044\\-\\u2010\\u2012\\u2013${QUOTES}]`);
const LETTER = /[A-Za-z]/;
/** Letters and symbols outside ASCII, where no step before has taken the character. Chinese, Japanese
 *  and Korean text, and emoji, are not in it. */
const OTHER = /[\u00a2-\u2e7f]/;
const HEBREW = /[\u05d0-\u05ea\u05ef-\u05f2]/;
const DIGIT = /[0-9]/;
/** A number up to and with the mark after it: `1,234.`, `12)`. */
const NUMBER_END = /[0-9][0-9,.:;/]*[)\]}]?$/;
/** The line and paragraph separators, which a pasted text can hold. A line may end after one but need
 *  not: under `white-space: normal` Chromium draws text that fits on one line, the separator as wide
 *  as a space. */
const SEPARATOR = /[\u2028\u2029]/;
export const SOFT_HYPHEN = "\u00ad";
const ZWSP = "\u200b";
const EM_DASH = "\u2014";

/** Whether a line may end between `word[i]` and `word[i + 1]`, inside a word. The first test that
 *  applies decides. Chromium breaks two ASCII characters by a table of its own and any other pair by
 *  the Unicode rules, so some tests ask which it is (`ascii`). */
function mayBreak(word: string, i: number): boolean {
  const next = word[i + 1]!;
  if (SEPARATOR.test(word[i]!)) return next !== "\u3000";
  if (SEPARATOR.test(next) || next === ZWSP) return false;
  if (word[i] === ZWSP) return next !== "\u3000";
  if (FIXED.test(next)) return false;
  if (JOINER.test(word[i]!) || JOINER.test(next) || ATTACHED.test(next) || next === SOFT_HYPHEN) return false;
  // What is attached to a character breaks as that character does, by the Unicode rules. With none to
  // attach to it is a letter.
  const base = (k: number): number => {
    let j = k;
    while (j >= 0 && (ATTACHED.test(word[j]!) || (j < k && word[j] === "\u200d"))) j--;
    return j < 0 || word[j] === ZWSP || SEPARATOR.test(word[j]!) ? k : j;
  };
  const at = base(i);
  const c = word[at]!;
  if (JOINER.test(c)) return false;
  const prev = at > 0 ? word[base(at - 1)] : undefined;
  const ascii = at === i && c < "\u0080" && next < "\u0080";
  if (ascii && BEFORE_BRACKET.test(c) && BRACKET.test(next)) return true;
  // Behind a Hebrew letter a dash holds all but another Hebrew letter; a hyphen-minus does not.
  if (DASH.test(c) && prev !== undefined && HEBREW.test(prev)) return HEBREW.test(next);
  if (next === EM_DASH) return c !== EM_DASH && !OPENING.test(c) && !QUOTE.test(c) && !NOBREAK.test(c);
  if (c === SOFT_HYPHEN) return !NOT_FIRST.test(next) && next !== "|";
  if (!ascii && (SIGN.test(next) || OPENING.test(next))) {
    // A sign holds to its number, except between two Latin-1 characters: `1)|£2` but `1)€2`.
    const latin = at === i && c < "\u0100" && next < "\u0100";
    if (SIGN.test(c)) return latin || !(OPENING.test(next) && /^[.,:;]?[0-9]/.test(word.slice(i + 2)));
    if (/[)\]},.:;/]/.test(c)) return latin || OPENING.test(next) || !NUMBER_END.test(word.slice(0, at + 1));
    return /[!?|\-\u2010\u2012-\u2014\u2026]/.test(c) || FIXED.test(c);
  }
  if (!ascii && next === "|") return false;
  const opensWord = prev === undefined || prev === ZWSP || NOBREAK.test(prev) || SEPARATOR.test(prev);
  if (c === "-" && at === i) {
    // Before a digit it is a minus sign unless it follows an ASCII letter or digit.
    if (DIGIT.test(next)) return i > 0 && (DIGIT.test(word[i - 1]!) || LETTER.test(word[i - 1]!));
    if (/[-"']/.test(next)) return true;
    if (NOT_FIRST.test(next) || next === "$") return false;
    return !OTHER.test(next) || NOBREAK.test(next) || (!opensWord && prev !== "-" && prev !== "?");
  }
  if (c === "-" && DIGIT.test(next)) return false;
  if (c === "-" || DASH.test(c)) return !NOT_FIRST.test(next) && (!opensWord || DIGIT.test(next) || NOBREAK.test(next));
  if (ascii && c === "?" && next === "-") return true;
  if (c === EM_DASH || c === "?" || c === "\u2026") return !NOT_FIRST.test(next) && !NOBREAK.test(next);
  if (FIXED.test(c)) return !NOT_FIRST.test(next);
  if (ascii || NOT_FIRST.test(next)) return false;
  // `!`, `}`, `|` and `/` before what is not ASCII, or with something attached.
  const known = next < "\u0080" || OTHER.test(next);
  if (c === "|") return known || NOBREAK.test(next);
  if (c === "!" || c === "}") return known && !NOBREAK.test(next);
  if (c === "/") return known && !NOBREAK.test(next) && !HEBREW.test(next) && !(DIGIT.test(next) && NUMBER_END.test(word.slice(0, at + 1)));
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

/** Whether a line that ends with `piece` shows a hyphen: at a soft hyphen, which draws nothing inside a
 *  line. Figtree has no U+2010, so Chromium draws a hyphen-minus. */
export const endsSoft = (piece: string): boolean => piece.endsWith(SOFT_HYPHEN);
export const HYPHEN = "-";

/** Pieces `0` to `count - 1` in lines, `[first, last]` each, filled greedily as a browser fills them.
 *  `fits(a, b)`: whether pieces `a` to `b` fit as one line, with the hyphen drawn where the line ends at
 *  a soft one. `soft(k)`: whether it does after piece `k`; the pieces after may still fit where that
 *  hyphen does not. A piece too wide for any line has one of its own. */
export function fillLines(
  count: number, fits: (a: number, b: number) => boolean, soft: (k: number) => boolean,
): Array<[number, number]> {
  const lines: Array<[number, number]> = [];
  for (let a = 0; a < count;) {
    let end = a;
    for (let b = a + 1; b < count; b++) {
      if (fits(a, b)) end = b;
      else if (!soft(b)) break;
    }
    lines.push([a, end]);
    a = end + 1;
  }
  return lines;
}

/** `text` in lines no wider than `maxWidth` by `width`. A piece wider than that has a line of its own
 *  and runs past it. White space alone has no lines. */
export function breakLines(text: string, maxWidth: number, width: (s: string) => number, held?: HeldSpans): string[] {
  const pieces = textPieces(text, held);
  const soft = (k: number): boolean => k < pieces.length - 1 && endsSoft(text.slice(0, pieces[k]!.end));
  const line = (a: number, b: number): string =>
    pieces.slice(a, b + 1).map(({ start, end, space }, i) => (i > 0 && space ? " " : "") + text.slice(start, end)).join("")
    + (soft(b) ? HYPHEN : "");
  return fillLines(pieces.length, (a, b) => width(line(a, b)) <= maxWidth, soft).map(([a, b]) => line(a, b));
}

/** `breakLines` for a heading in Figtree at `size` px and `weight`. Text that fits is returned whole, exactly as
 *  written. Widths come from the committed Figtree advance table rather than canvas `measureText`:
 *  whether a pane title wraps decides the grid's geometry, so it must not depend on the measuring
 *  backend. */
export function titleLines(text: string, maxWidth: number, size: number, weight: 500 | 700 = 700): string[] {
  // The table gives a character it lacks a letter's width; these draw nothing.
  const width = (s: string): number => timelineTextWidth(s.replace(/[\u200b\u200c\u2060\ufeff]/g, ""), size, weight);
  if (width(text) <= maxWidth) return [text];
  const lines = breakLines(text, maxWidth, width);
  return lines.length ? lines : [text];
}

/** Whether a pane title draws as nothing: none, or only the white space HTML collapses. */
export const isBlankTitle = (text: string | null | undefined): boolean => !/[^ \t\r\n\f]/.test(text ?? "");
