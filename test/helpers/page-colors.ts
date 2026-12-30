// Colours that need the page to work out, and near ones that do not. Not a test file. Every one passes validation.
// test/color-png.browser.test.ts paints each in the PNG.
export const NEEDS_PAGE: string[] = [
  "var(--x)", "VAR( --x )", "var(--x,)", "var(--x, var(--y))", "var(--x, amber-500)", "var(--x, var(--y, banana))", "var(--x/* a, red */)",
  "rgb(var(--r) 51 51)", "rgb(calc(var(--r) + 4) 51 51)", "rgb(from var(--x) r g b)", "oklch(from var(--x) l c h)",
  "color-mix(in srgb, var(--x), #0000ff)", "url(#p)", 'url("#p")', "URL(#p)",
  // A fallback that is no colour.
  "var(--x, hwb(banana))", "rgb(calc(var(--r, banana) + 4) 51 51)", "var(--x, lab(50% 10))", "color-mix(in srgb, var(--x, rgb(1 2)), blue)", "rgb(from var(--x, lch(red)) r g b)",
];
/** Colours to stand as a fallback, good and bad: test/color-png.browser.test.ts holds the engine's reading of each to Chromium's. */
export const FALLBACK_FORMS: string[] = [
  "red", "yellowgreen", "transparent", "currentcolor", "banana", "#abc", "#abcd", "#ab", "#abcde", "#12345678", "amber-500",
  "hwb(120 10% 20%)", "hwb(120, 10%, 20%)", "hwb(banana)", "hwb(120 10 20)", "lab(50% 10 20)", "lab(red)", "lab(50 10)", "lch(50% 30 120deg)", "lch(50% 30 120px)",
  "oklab(0.5 0.1 0.1 / 50%)", "oklab(0.5 0.1 0.1 / 50% 1)", "oklch(0.5 0.1 20)", "oklch(0.5, 0.1, 20)", "color(display-p3 1 0 0)", "color(1 0 0)", "color(nope 1 0 0)", "color(srgb 1 0)",
  "rgb(1 2 3)", "rgb(1, 2, 3)", "rgb(1 2)", "rgb(1, 2 3)", "rgb(10% 2 3)", "rgb(10%, 2, 3)", "hsl(120 50% 50%)", "hsl(120, 50, 50)", "rgb(none 2 3)", "rgb(1 2 3 / none)",
  "rgb(calc(1 + 2) 3 4)", "rgb(calc(1+ 2) 3 4)", "rgb(calc(1 +2) 3 4)", "rgb(calc(1 2) 3 4)", "rgb(calc(banana + 4) 3 4)", "rgb(calc() 3 4)", "rgb(calc((1 + 2) * 3) 3 4)", "rgb(calc((1 + 2) 3 4)",
  "rgb(calc(1 + 2%) 3 4)", "rgb(calc(1% + 2%) 3 4)", "rgb(calc(2 * 3%) 3 4)", "rgb(calc(2% * 3%) 3 4)", "rgb(calc(6 / 2) 3 4)", "rgb(calc(6 / 2%) 3 4)", "rgb(calc(pi * 10) 3 4)", "rgb(calc(1deg) 3 4)",
  "hsl(calc(20deg + 1turn) 50% 50%)", "hsl(calc(20deg + 1) 50% 50%)", "rgb(min(1, 2) 3 4)", "rgb(max(1, 2, 3) 3 4)", "rgb(max(1, 2%) 3 4)", "rgb(clamp(1, 2, 3) 3 4)", "rgb(clamp(1, 2) 3 4)", "rgb(calc(min(1, 2) + 1) 3 4)",
  "rgb(calc(1 + 2), 3, 4)", "rgb(1 2 3 / calc(1 / 2))", "lab(calc(50% + 1%) 1 2)", "lab(calc(50% + banana) 1 2)", "color(srgb calc(1 / 2) 0 0)",
  "color-mix(in srgb, red, blue)", "color-mix(in srgb, red 20%, blue)", "color-mix(in srgb, 20% red, blue 30%)", "color-mix(in srgb, red 0%, blue 0%)", "color-mix(in srgb, red 120%, blue)", "color-mix(in srgb, red -1%, blue)",
  "color-mix(in nope, red, blue)", "color-mix(in srgb, banana, blue)", "color-mix(in srgb, hwb(red), blue)", "color-mix(in oklch longer hue, red, blue)", "color-mix(in srgb longer hue, red, blue)",
  "color-mix(in lab, rgb(1 2 3) 40%, color-mix(in srgb, red, blue))", "color-mix(in srgb, #286DC0 60%, white)",
  "rgb(from red r g b)", "rgb(from red r g b / 50%)", "rgb(from red r g b / alpha)", "rgb(from red r g)", "rgb(from red h s l)", "rgb(from banana r g b)", "rgb(from hwb(red) r g b)", "rgb(from red, r, g, b)",
  "rgba(from red r g b)", "rgb(from rgb(1 2 3) calc(r + 10) g b)", "rgb(from red calc(r + 10%) g b)", "rgb(from red calc(q + 1) g b)", "hsl(from red h s l)", "hsl(from red calc(h + 20) s l)", "hsl(from red calc(h + 20deg) s l)",
  "hwb(from red h w b)", "lab(from red l a b)", "lch(from red l c h)", "oklab(from red l a b)", "oklch(from red calc(l * 0.8) c h)", "oklch(from red l c q)", "color(from red srgb r g b)", "color(from red xyz x y z)", "color(from red nope r g b)", "color(from red r g b)",
];
/** Each with the sRGB colour the PNG paints. */
export const RESOLVED: Array<[string, string]> = [
  ["#cc3333", "#cc3333"], ["var(--x, #cc3333)", "#cc3333"], ["var(--x, var(--y, #cc3333))", "#cc3333"], ["var(--x, yellowgreen)", "#9acd32"],
  ["rgb(var(--r, 204) 51 51)", "#cc3333"], ["rgb(var(--c, 204, 51, 51))", "#cc3333"], ["rgb(calc(100 + 104) 51 51)", "#cc3333"], ["rgb(from #cc3333 r g b)", "#cc3333"],
  ["oklch(from #cc3333 l c h)", "#cc3333"], ["color-mix(in srgb, #cc3333, #0000ff)", "#661a99"],
  // The chart's own text colour, live and in the PNG.
  ["currentColor", "#4a4a4a"], ["rgb(from currentcolor r g b)", "#4a4a4a"], ["hwb(0 20% 20%)", "#cc3333"],
];
/** Of those, the ones print refuses: a `var()` with a fallback, and a colour that has to be worked out. */
export const FALLBACK: string[] = [
  "var(--x, #cc3333)", "var(--x, var(--y, #cc3333))", "var(--x, yellowgreen)", "rgb(var(--r, 204) 51 51)", "rgb(var(--c, 204, 51, 51))",
];
export const COMPUTED: string[] = [
  "rgb(calc(100 + 104) 51 51)", "rgb(from #cc3333 r g b)", "oklch(from #cc3333 l c h)", "color-mix(in srgb, #cc3333, #0000ff)", "rgb(from currentcolor r g b)",
];
export const EVERYWHERE: string[] = RESOLVED.map(([c]) => c).filter((c) => !FALLBACK.includes(c) && !COMPUTED.includes(c));
