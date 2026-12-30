// Colours that need the page to work out, and near ones that do not. Not a test file. Every one passes validation.
// test/color-png.browser.test.ts paints each in the PNG.
export const NEEDS_PAGE: string[] = [
  "var(--x)", "VAR( --x )", "var(--x,)", "var(--x, var(--y))", "var(--x, amber-500)", "var(--x, var(--y, banana))", "var(--x/* a, red */)",
  "rgb(var(--r) 51 51)", "rgb(calc(var(--r) + 4) 51 51)", "rgb(from var(--x) r g b)", "oklch(from var(--x) l c h)",
  "color-mix(in srgb, var(--x), #0000ff)", "url(#p)", 'url("#p")', "URL(#p)",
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
