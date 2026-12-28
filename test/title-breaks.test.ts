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
  ["Chinese, Japanese, Korean", /[\u3002\u3042\u4e2d\uac00]/],
  ["emoji", /\u{1f600}/u],
  // Chromium gives the space no line of its own there; nothing is drawn on it.
  ["zero-width space that opens a text, before a joiner, U+200C or a soft hyphen", /^\u200b[\u2060\ufeff\u200d\u200c\u00ad]/],
];

describe("line breaks against Chromium's measured words", () => {
  it("agrees on every word of the classes the rule covers", () => {
    const covered = LIST.filter(({ word }) => !LEFT_OUT.some(([, re]) => re.test(word)));
    expect(covered.length).toBeGreaterThan(48_000);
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
      "Chinese, Japanese, Korean": 695,
      "emoji": 179,
      "zero-width space that opens a text, before a joiner, U+200C or a soft hyphen": 7,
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

describe("signs, symbols, soft hyphens and U+200C the word list does not hold, as Chromium broke them", () => {
  it.each([
    ["a sign holds to the number beside it, unless both characters are Latin-1", {
      "1)\u20ac2": "", "a)\u20acz": "2", "12.)\u20ac2": "", "1))\u20ac2": "3", "1)\u00a32": "2", "1/\u22122": "", "1/\u00b02": "2",
      "\u20ac(5": "", "\u20ac(.5": "", "\u20ac(b": "1", "\u00a3(5": "1", "%\u201e5": "", "%\u00bf5": "1", "\u20b9$5": "1", "5\u20ac": "", "\u20ac5": "",
    }],
    ["a mark breaks before a symbol or letter outside ASCII", {
      "a/\u00a7z": "2", "a!\u00a7z": "2", "a}\u00e9z": "2", "a|\u00e9z": "2", "a|\u00a0z": "2", "a;\u00a7z": "", "a)\u00a7z": "", "a-\u00a7z": "2", "-\u00a7z": "", "\u2013&z": "",
    }],
    ["no line starts with a bar, except between two ASCII characters", { "a\u2013|z": "", "a\u00ad|z": "", "a-|z": "2" }],
    ["an accent or U+200C goes with the character before it", {
      "a!\u200cbz": "3", "a!\u0301bz": "3", "a-\u200cbz": "3", "-\u200cbz": "", "a-\u200c2z": "", "a\u200cbz": "", "1/\u200c2": "", "a/\u200c2": "3",
      "1)\u200c\u00a32": "", "a\u05d0\u200c\u2010z": "", "a-\u0301z": "3", "a\u20ac\ufe0fz": "",
    }],
    ["a zero-width space breaks after itself but not before U+3000", { "a\u200b\u3000z": "3", "a\u200bbz": "2" }],
  ])("%s", (_name, words) => {
    for (const [word, breaks] of Object.entries(words)) expect([word, breaksOf(word)]).toEqual([word, breaks]);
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

  it("shows a hyphen where a line ends at a soft hyphen, and nowhere else", () => {
    expect(wrapText("inter\u00adnational", FONT, px(9))).toEqual(["inter\u00ad-", "national"]);
    expect(wrapText("inter\u00adnational", FONT, px(40))).toEqual(["inter\u00adnational"]);
    expect(wrapText("a inter\u00ad national\u00ad", FONT, px(9))).toEqual(["a inter\u00ad-", "national\u00ad"]);
    const linked = parseInlineLinks("[inter\u00adnational](https://x.org) law");
    expect(wrapRuns(linked, FONT, px(9))[0]).toEqual([{ text: "inter\u00ad-", href: "https://x.org" }]);
  });

  it("the hyphen must fit, and the text after it may fit where the hyphen does not", () => {
    const width = (s: string): number => s.replace(/\u00ad/g, "").length;
    expect(breakLines("aa bbb\u00adccc", 6, width)).toEqual(["aa", "bbb\u00adccc"]);
    expect(breakLines("aa bbb\u00adccc", 7, width)).toEqual(["aa bbb\u00ad-", "ccc"]);
    const narrow = (s: string): number => [...s].reduce((w, c) => w + (c === "\u00ad" ? 0 : c === "i" ? 0.2 : 1), 0);
    expect(breakLines("aa bbb\u00adi d", 6.5, narrow)).toEqual(["aa bbb\u00adi", "d"]);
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
  it("shows a hyphen where a line ends at a soft hyphen", () => {
    const m = (s: string): number => s.replace(/\u00ad/g, "").length;
    expect(wrapRichLines("inter\u00adnational", 9, m)).toEqual(["inter\u00ad-", "national"]);
    expect(wrapRichLines("aa bbb\u00adccc", 6, m)).toEqual(["aa", "bbb\u00adccc"]);
    expect(wrapRichLines("aa inter\u00ad national", 9, m)).toEqual(["aa inter\u00ad-", "national"]);
    expect(wrapRichLines("inter\u00adnational", 40, m)).toEqual(["inter\u00adnational"]);
    const notes = footnoteListLines([{ marker: "1", text: "inter\u00adnational" }], { maxWidth: 9, measure: m, space: 1, markerWidth: () => 1 });
    expect(notes.map((l) => l.text)).toEqual([" inter\u00ad-", "national"]);
  });
  it("breaks text with math only at its spaces", () => {
    expect(wrapRichLines("long-term \\(x\\)", 6, () => 99)).toEqual(["long-term", "\\(x\\)"]);
  });
});
