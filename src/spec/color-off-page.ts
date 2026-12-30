// What the PNG export and print make of a colour the page draws, and the warnings of it. Apart from ./color-ref and
// ./color-fields, which validate.ts reads, so that ./css-color stays out of the validator's bundle.
import { colorFields } from "./color-fields";
import { cssLower, cssTrim, isCssColor, isNamedColor, isPaletteName, withoutComments } from "./color-ref";
import { readCssFunction } from "./css-color";
import type { ChartSpec } from "./types";

/** `v` with each `var()` as its fallback, which is what it comes to where no page defines the property; null where one
 *  has none, or where a `url()` is left. In lower case and without comments. */
function withFallbacks(v: string): string | null {
  let out = "";
  let from = 0;
  for (;;) {
    const at = /(?<![\w-])(var|url)\(/.exec(v.slice(from));
    if (!at) return out + v.slice(from);
    if (at[1] === "url") return null;
    const open = from + at.index + at[0].length;
    const { comma, end } = argsEnd(v, open);
    const fallback = end < 0 || comma < 0 ? null : withFallbacks(v.slice(comma + 1, end));
    if (fallback == null) return null;
    out += v.slice(from, from + at.index) + fallback;
    from = end + 1;
  }
}

/** Where the brackets opened just before `open` close, and their first comma; -1 for neither. */
function argsEnd(v: string, open: number): { comma: number; end: number } {
  let comma = -1;
  for (let depth = 1, i = open; i < v.length; i++) {
    if (v[i] === "(") depth++;
    else if (v[i] === ")" && --depth === 0) return { comma, end: i };
    else if (v[i] === "," && depth === 1 && comma < 0) comma = i;
  }
  return { comma, end: -1 };
}

/** `v` cut at its commas outside brackets. */
function commaParts(v: string): string[] {
  const { comma } = argsEnd(v, 0);
  return comma < 0 ? [v] : [v.slice(0, comma), ...commaParts(v.slice(comma + 1))];
}

type Kind = "number" | "percent" | "angle";
const SAMPLE: Record<Kind, string> = { number: "0", percent: "0%", angle: "0deg" };
/** The math functions whose value is of the kind of their arguments, with the least and most they take. */
const MATH: Record<string, [least: number, most: number]> = { calc: [1, 1], min: [1, Infinity], max: [1, Infinity], clamp: [3, 3], abs: [1, 1], mod: [2, 2], rem: [2, 2] };
const MATH_CALL = new RegExp(`(?<![\\w-])(${Object.keys(MATH).join("|")})\\(`);
const WS = "[ \\t\\n\\r\\f]";
const TOKEN = new RegExp(`(${WS}*)(?:([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?)(%|deg|grad|rad|turn)?(?![\\w%.-])|([a-z]+)(?![\\w(-])|([()+*/-]))`, "y");

/** What kind of value the sum `v` comes to, or null for one that is not CSS. `names`: the channels it may use. */
function sumKind(v: string, names: ReadonlySet<string>): Kind | null {
  let at = 0;
  const peek = (): RegExpExecArray | null => {
    TOKEN.lastIndex = at;
    return TOKEN.exec(v);
  };
  const operator = (ops: string): string | null => {
    // A sum's sign has white space on both sides; without it, it belongs to the number after it.
    const m = new RegExp(ops === "+-" ? `${WS}+([+-])(?=${WS})` : `${WS}*([*/])`, "y");
    m.lastIndex = at;
    const got = m.exec(v);
    if (got) at = m.lastIndex;
    return got && got[1]!;
  };
  const value = (): Kind | null => {
    const m = peek();
    if (!m) return null;
    at = TOKEN.lastIndex;
    if (m[3]) return m[3] === "%" ? "percent" : "angle";
    if (m[2]) return "number";
    if (m[4]) return names.has(m[4]) || ["pi", "e", "infinity", "nan"].includes(m[4]) ? "number" : null;
    if (m[5] !== "(") return null;
    const inner = sum();
    const close = peek();
    if (close?.[5] !== ")") return null;
    at = TOKEN.lastIndex;
    return inner;
  };
  const product = (): Kind | null => {
    let kind = value();
    for (let op = kind && operator("*/"); op; op = kind && operator("*/")) {
      const by = value();
      kind = by === "number" ? kind : op === "*" && kind === "number" ? by : null;
    }
    return kind;
  };
  const sum = (): Kind | null => {
    let kind = product();
    while (kind && operator("+-")) if (product() !== kind) kind = null;
    return kind;
  };
  const kind = sum();
  return cssTrim(v.slice(at)) === "" ? kind : null;
}

/** `v` with each math function as a plain value of its kind, innermost first; null where one is not CSS. */
function withoutMath(v: string, names: ReadonlySet<string>): string | null {
  for (;;) {
    let at = -1;
    let call = "";
    let open = 0;
    // The last call opened holds no other.
    for (let from = 0; ; ) {
      const m = MATH_CALL.exec(v.slice(from));
      if (!m) break;
      [at, call] = [from + m.index, m[1]!];
      open = from = at + m[0].length;
    }
    if (at < 0) return v;
    const { end } = argsEnd(v, open);
    if (end < 0) return null;
    const args = commaParts(v.slice(open, end));
    const [kind, ...rest] = args.map((a) => sumKind(a, names));
    const [least, most] = MATH[call]!;
    if (!kind || rest.some((k) => k !== kind) || args.length < least || args.length > most) return null;
    v = v.slice(0, at) + SAMPLE[kind] + v.slice(end + 1);
  }
}

const NO_NAMES: ReadonlySet<string> = new Set();
const MIX_IN = new RegExp(`^in${WS}+(?:(?:srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|lab|oklab|xyz|xyz-d50|xyz-d65)|(?:hsl|hwb|lch|oklch)(?:${WS}+(?:shorter|longer|increasing|decreasing)${WS}+hue)?)$`);

/** Whether a browser paints `v`, a colour in lower case, without comments, `var()` or `url()`. */
function paintable(v: string): boolean {
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v) || isNamedColor(v)) return true;
  const [, name, body] = /^([a-z-]+)\(([^]*)\)$/.exec(v) ?? [];
  if (name == null || body == null || argsEnd(v, name.length + 1).end !== v.length - 1) return false;
  if (name === "color-mix") {
    const [method, ...colors] = commaParts(body).map(cssTrim);
    if (colors.length !== 2 || !MIX_IN.test(method!)) return false;
    const shares = colors.map((c) => {
      const plain = withoutMath(c, NO_NAMES);
      const share = /(?:^|[ \t\n\r\f)])([+-]?(?:\d+(?:\.\d+)?|\.\d+))%$/.exec(c) ?? /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))%(?=[ \t\n\r\f])/.exec(c);
      const color = share ? cssTrim(c.startsWith(share[0]) ? c.slice(share[0].length) : c.slice(0, c.length - share[1]!.length - 1)) : c;
      return plain == null || !paintable(color) || color === "none" ? NaN : share ? Number(share[1]) : null;
    });
    return shares.every((s) => s == null || (s >= 0 && s <= 100)) && !(shares[0] === 0 && shares[1] === 0);
  }
  const from = new RegExp(`^${WS}*from${WS}+`).exec(body);
  if (!from) {
    const plain = withoutMath(v, NO_NAMES);
    return plain != null && readCssFunction(plain) != null;
  }
  // A relative colour: the one it starts from, then its channels, which may name that one's.
  const rest = body.slice(from[0].length);
  const first = /^[a-z-]+\(/.exec(rest);
  const cut = first ? argsEnd(rest, first[0].length).end + 1 : rest.search(new RegExp(WS));
  if (cut <= 0 || rest.slice(0, cut) === "none" || !paintable(rest.slice(0, cut)) || rest.includes(",", cut)) return false;
  const names = new Set([...(name === "color" ? "rgbxyz" : name.replace(/^ok/, "").replace(/^(rgb|hsl)a$/, "$1")), "alpha"]);
  const channels = withoutMath(rest.slice(cut), names);
  if (channels == null) return false;
  const plain = channels.replace(/(?<![\w-])[a-z]+(?![\w-])/g, (w) => (names.has(w) ? "0" : w));
  return readCssFunction(`${name}(${plain})`) != null;
}

/** What the PNG export and print make of a colour validation accepts, where it is not what the page shows:
 *  - `page`: a `url()`, or a `var()` whose fallbacks do not give a colour. The PNG is an image of its own, without the
 *    page's stylesheet or gradients, and paints it as the chart's text colour or not at all. Print refuses it.
 *  - `fallback`: any other `var()`. The PNG paints the fallback; print refuses it.
 *  - `computed`: `color-mix()`, a function inside a colour (`calc()`) and a relative colour. The PNG paints what the page
 *    does; print refuses it. `currentColor` is not one: print draws it, as the chart's text colour.
 *  Null for a colour all three draw. */
export function colorLostOffPage(value: string): "page" | "fallback" | "computed" | null {
  if (isPaletteName(value) || !isCssColor(value)) return null;
  const v = cssTrim(cssLower(withoutComments(value)));
  const resolved = withFallbacks(v);
  if (resolved !== v) return resolved != null && paintable(cssTrim(resolved)) ? "fallback" : "page";
  const body = /^([a-z-]+)\(([^]*)\)$/.exec(v);
  return body && (body[1] === "color-mix" || body[2]!.includes("(") || /^\s*from\s/.test(body[2]!)) ? "computed" : null;
}

const OFF_PAGE = {
  page:
    "cannot be resolved in the PNG export or in print, which do not have the page's stylesheet: the PNG draws it in the " +
    "chart's text color or not at all",
  fallback: "draws its fallback in the PNG export, though the page may draw something else, and print cannot draw it",
  computed: "cannot be drawn in print yet, which does not work out color-mix(), calc() or a relative color",
};

/** The warning for a colour the PNG or print does not draw as the page does, or null. `where` as in `colorRefError`. */
export function colorOffPageWarning(where: string, value: unknown): string | null {
  const lost = typeof value === "string" ? colorLostOffPage(value) : null;
  return lost && `${where}: ${JSON.stringify(value)} ${OFF_PAGE[lost]}. Use a palette name, a hex or rgb()`;
}

/** A warning for each colour that the PNG export or print does not draw as the page does. */
export const colorWarnings = (spec: ChartSpec): string[] =>
  colorFields(spec).flatMap(([where, value]) => colorOffPageWarning(where, value) ?? []);
