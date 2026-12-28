// Where a line of heading text breaks when it is wrapped by measurement: a horizontal pane's title in
// the PNG export (embed/export-png.ts) and a long section header over horizontal panes
// (marks/category-band.ts). The breaks are the ones Chromium makes in a live `.figure-pane-title--hpane`
// (`white-space: normal`, default `overflow-wrap` and `word-break`), measured character by character;
// test/hpane-title-breaks.browser.test.ts holds the two together.
import { timelineTextWidth } from "./timeline-text";

/** The white space HTML collapses, where a line breaks and the space is dropped. Not the no-break
 *  spaces, which `\s` includes. */
const SPACES = /[ \t\n\r\f]+/;
/** A line may break after these, which stay at its end: hyphen-minus, hyphen, figure dash, en dash, em
 *  dash, question mark, ellipsis, zero-width space and the fixed-width spaces that are not no-break. */
const BREAK_AFTER = /[-\u2010\u2012-\u2014?\u2026\u200b\u2000-\u2006\u2008-\u200a\u3000]/;
/** No line starts with these: closing marks, quotes, hyphens and no-break spaces. */
const NO_BREAK_BEFORE = /[!"'),./:;?\]|}\u201c\u201d\u2018\u2019\u2010-\u2013\u2026\u00a0\u202f\u2007\u2060\ufeff]/;
/** The letters outside ASCII that a line may start with after a slash or an exclamation mark. Before an
 *  ASCII letter neither one breaks, and a slash keeps a Hebrew letter with it. */
const OTHER_LETTER = /[^\x00-\x7f]/;
const LETTER = /\p{L}/u;
const HEBREW = /\p{Script=Hebrew}/u;
const NO_BREAK_SPACE = /[\u00a0\u202f\u2007]/;

/** Whether a line may break between `word[i]` and `word[i + 1]`, inside a word. */
function breaksAfter(word: string, i: number): boolean {
  const c = word[i]!;
  const next = word[i + 1]!;
  const prev = word[i - 1];
  if (c === "\u200b") return true;
  // An em dash opens a line as well as closing one, but two stay together.
  if (next === "\u2014") return c !== "\u2014" && !/[("'\u201c\u2018\u2019\u201d[{]/.test(c) && !NO_BREAK_SPACE.test(c);
  if (c === "/" || c === "!") {
    if (c === "!" && /[([{<]/.test(next)) return true;
    return OTHER_LETTER.test(next) && LETTER.test(next) && !(c === "/" && HEBREW.test(next));
  }
  // A hyphen-minus, alone of these, breaks before a straight quote.
  if (c === "-" && /["']/.test(next)) return true;
  if (!BREAK_AFTER.test(c) || NO_BREAK_BEFORE.test(next)) return false;
  // A hyphen-minus before a digit is a minus sign unless it follows an ASCII letter or digit.
  if (c === "-") return next !== "$" && !(/[0-9]/.test(next) && !/[A-Za-z0-9]/.test(prev ?? ""));
  if (next === "-") return c === "?";
  // A hyphen or dash that opens a word stays with the letter after it.
  if (/[\u2010\u2012\u2013]/.test(c) && (prev === undefined || NO_BREAK_SPACE.test(prev))) return /[0-9]/.test(next);
  return true;
}

function pieces(word: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < word.length - 1; i++) {
    if (!breaksAfter(word, i)) continue;
    out.push(word.slice(start, i + 1));
    start = i + 1;
  }
  out.push(word.slice(start));
  return out;
}

/** `text` in lines no wider than `maxWidth` (Figtree 700 at `size` px), filled greedily as a browser
 *  fills them. A piece with no break in it runs past the line rather than being split. Text that fits
 *  is returned whole, exactly as written. */
export function titleLines(text: string, maxWidth: number, size: number): string[] {
  const width = (s: string): number => timelineTextWidth(s, size, 700);
  if (width(text) <= maxWidth) return [text];
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(SPACES).filter(Boolean)) {
    pieces(word).forEach((piece, k) => {
      // The first piece of a word follows a space; a later one continues the word.
      const trial = line ? `${line}${k === 0 ? " " : ""}${piece}` : piece;
      if (line && width(trial) > maxWidth) {
        lines.push(line);
        line = piece;
      } else {
        line = trial;
      }
    });
  }
  if (line) lines.push(line);
  return lines.length ? lines : [text];
}

/** Whether a pane title draws as nothing: none, or only the white space HTML collapses. */
export const isBlankTitle = (text: string | null | undefined): boolean => !/[^ \t\r\n\f]/.test(text ?? "");
