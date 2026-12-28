// @vitest-environment jsdom
// The line-break rule every wrapped text of the PNG shares (engine/title-lines.ts), against the breaks
// Chromium made in the measured word list, and the chrome's wrapping built on it.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { breakLines, textPieces } from "../src/engine/title-lines";
import { wrapRuns, wrapText } from "../src/embed/figure-chrome";
import { parseInlineLinks } from "../src/spec/rich-text";
import { resolveTitleText, titleLabelSpans } from "../src/spec/title";
import { footnoteListLines, keyListLines, wrapRichLines } from "../src/table/layout";

const LIST = readFileSync("test/fixtures/title-breaks-chromium.txt", "utf8")
  .split(/\r?\n/).filter((l) => l[0] === '"')
  .map((l) => { const [word, breaks] = l.split("\t"); return { word: JSON.parse(word!) as string, breaks: breaks! }; });
/** Characters before each break, as the list writes them. */
const breaksOf = (word: string): string => textPieces(word).slice(1).map((p) => p.start).join(",");

/** The characters the rule leaves out, first match first. */
const LEFT_OUT: Array<[string, RegExp]> = [
  ["soft hyphen", /\u00ad/],
  ["zero-width non-joiner", /\u200c/],
  ["Chinese, Japanese, Korean", /[\u3002\u3042\u4e2d\uac00]/],
  ["emoji", /\u{1f600}/u],
  ["sign or opening mark outside ASCII", /[\u00a2\u00a3\u00a5\u20ac\u00b0\u00b1\u2030\u2032\u2033\u2212\u00a1\u00bf\u201a\u201e]/],
  ["symbol after a slash", /\/[^\x00-\x7f]/],
  ["zero-width space beside U+3000 or a joiner", /\u200b[\u3000\u2060\ufeff\u200d]/],
];

describe("line breaks against Chromium's measured words", () => {
  it("agrees on every word of the classes the rule covers", () => {
    const covered = LIST.filter(({ word }) => !LEFT_OUT.some(([, re]) => re.test(word)));
    expect(covered.length).toBeGreaterThan(39_900);
    expect(covered.filter(({ word, breaks }) => breaksOf(word) !== breaks)).toEqual([]);
  });

  it("differs on a known number of words of each class it leaves out", () => {
    const wrong: Record<string, number> = {};
    for (const { word, breaks } of LIST) {
      if (breaksOf(word) === breaks) continue;
      const cls = LEFT_OUT.find(([, re]) => re.test(word))?.[0] ?? "covered";
      wrong[cls] = (wrong[cls] ?? 0) + 1;
    }
    expect(wrong).toEqual({
      "soft hyphen": 1262,
      "zero-width non-joiner": 417,
      "Chinese, Japanese, Korean": 680,
      "emoji": 175,
      "sign or opening mark outside ASCII": 393,
      "symbol after a slash": 34,
      "zero-width space beside U+3000 or a joiner": 4,
    });
  });
});

describe("spaces the word list does not hold, as Chromium broke them", () => {
  it("U+1680 breaks as the fixed-width spaces do", () => {
    for (const next of ["b", "2", "(", ")", ",", "-", "\u2014", "\u00a0", "\u2060"]) {
      expect(breaksOf(`a\u1680${next}z`)).toBe(breaksOf(`a\u2009${next}z`));
    }
    expect(breaksOf("a\u1680bz")).toBe("2");
  });
  it("a line may end after a line or paragraph separator, whatever follows but U+3000", () => {
    for (const c of ["\u2028", "\u2029"]) {
      for (const next of ["b", ")", ",", "'", "\u2060", "\u200b"]) expect(breaksOf(`a${c}${next}`)).toBe("2");
      expect(breaksOf(`a-${c}b`)).toBe("3");
      expect(breaksOf(`a${c}\u3000`)).toBe("");
    }
  });
});

describe("rules the word list holds few words of, as Chromium broke them", () => {
  it("no line ends before a soft hyphen, except after a zero-width space or a separator", () => {
    for (const c of "-\u2010\u2012\u2013\u2014?\u2026/!)%\u2009") expect(breaksOf(`a${c}\u00ad`)).not.toContain("2");
    for (const c of "\u200b\u2028\u2029") expect(breaksOf(`a${c}\u00ad`)).toBe("2");
  });
  it("a dash or hyphen opens a word after a separator, and not after U+1680", () => {
    for (const dash of "-\u2010\u2012\u2013") {
      for (const c of "\u2028\u2029") expect(breaksOf(`a${c}${dash}\u00e9`)).toBe("2");
      expect(breaksOf(`a\u1680${dash}\u00e9`)).toBe("3");
    }
  });
  it("a dash behind a Hebrew letter holds what follows unless that is Hebrew; a hyphen-minus does not", () => {
    for (const next of ["b", "2", "(", "%", "\u00e9", "\u2014"]) {
      for (const dash of "\u2010\u2012\u2013") expect(breaksOf(`a\u05d0${dash}${next}`)).not.toContain("3");
    }
    for (const dash of "-\u2010\u2012\u2013") expect(breaksOf(`a\u05d0${dash}\u05d1`)).toBe("3");
    expect(breaksOf("a\u05d0-b")).toBe("3");
  });
});

// jsdom has no canvas: measureText counts 8px a character.
const FONT = "500 11px sans-serif";
const px = (chars: number): number => chars * 8;
const flat = (s: string, w: number): string[] => wrapRuns(parseInlineLinks(s), FONT, w).map((l) => l.map((r) => r.text).join(""));

describe("the chrome's wrapped text", () => {
  it("breaks after a hyphen and a dash, and not at a no-break space", () => {
    expect(wrapText("long-term rates", FONT, px(6))).toEqual(["long-", "term", "rates"]);
    expect(wrapText("2026\u20132035 and on", FONT, px(6))).toEqual(["2026\u2013", "2035", "and on"]);
    expect(wrapText("over 5\u00a0percent", FONT, px(9))).toEqual(["over", "5\u00a0percent"]);
  });

  it("draws text that fits as one line, its white space as single spaces", () => {
    expect(wrapText(" a\u00a0b  long-term ", FONT, px(40))).toEqual(["a b long-term"]);
    expect(wrapText("", FONT, px(4))).toEqual([""]);
  });

  it("breaks at a line or paragraph separator only when the text does not fit", () => {
    for (const c of ["\u2028", "\u2029"]) {
      expect(wrapText(`aaaa${c}bbbb`, FONT, px(20))).toEqual(["aaaa bbbb"]);
      expect(wrapText(`aaaa${c}bbbb`, FONT, px(6))).toEqual([`aaaa${c}`, "bbbb"]);
    }
  });

  it("breaks a linked text where it breaks the same text without links", () => {
    const plain = "See the long-term tables, 2026\u20132035, at 5\u00a0percent (or why?not)";
    const linked = "See the [long-term tables](https://x.org), 2026\u2013[2035](https://y.org), at 5\u00a0percent (or [why?not](https://z.org))";
    for (let n = 4; n < 70; n++) expect(flat(linked, px(n))).toEqual(wrapText(plain, FONT, px(n)));
    expect(wrapRuns(parseInlineLinks("[long-term x](https://x.org)"), FONT, px(10))).toEqual([
      [{ text: "long-term", href: "https://x.org" }], [{ text: "x", href: "https://x.org" }],
    ]);
  });

  it("breaks a title selector's label only at its spaces", () => {
    const spec = {
      title: "A pre-tax rate for {who}", title_selectors: { who: { default: "a", options: [{ id: "a", label: "low-income homes" }] } },
    } as unknown as Parameters<typeof resolveTitleText>[0];
    const title = resolveTitleText(spec);
    const held = titleLabelSpans(spec);
    expect(held.map(([a, b]) => title.slice(a, b))).toEqual(["low-income homes"]);
    expect(wrapText(title, FONT, px(6), held)).toEqual(["A pre-", "tax", "rate", "for", "low-income", "homes"]);
    expect(wrapText(title, FONT, px(6))).toContain("low-");
  });

  it("fills lines of any text to the width, losing nothing", () => {
    const text = "Households\u2014all of them\u2014pay 5%(est.) more; why?(because) tax-and-transfer";
    for (let n = 3; n < 40; n++) {
      const lines = breakLines(text, n, (s) => s.length);
      expect(lines.join("").replace(/ /g, "")).toBe(text.replace(/ /g, ""));
      for (const l of lines) if (l.length > n) expect(textPieces(l)).toHaveLength(1);
    }
  });
});

describe("table text the PNG wraps and the page leaves to the browser", () => {
  const measure = (s: string): number => s.length;
  it("breaks after a hyphen in a pane subtitle, a footnote and the notes key", () => {
    expect(wrapRichLines("long-term rates", 6, measure)).toEqual(["long-", "term", "rates"]);
    expect(footnoteListLines([{ marker: "1", text: "long-term rates" }], { maxWidth: 8, measure, space: 1, markerWidth: () => 1 }))
      .toEqual([{ marker: "1", text: " long-" }, { text: "term" }, { text: "rates" }]);
    const key = keyListLines([{ mark: "x", text: "aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb" }], measure, 80);
    expect(key.lines.map((l) => l.text)).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaa-", "bbbbbbbbbbbbbbbbbbbbbbbb"]);
  });
  it("breaks text with math only at its spaces", () => {
    expect(wrapRichLines("long-term \\(x\\)", 6, () => 99)).toEqual(["long-term", "\\(x\\)"]);
  });
});
