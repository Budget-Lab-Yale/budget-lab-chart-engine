// The CSS Color 4 functions d3.color does not read (hwb, lab, lch, oklab, oklch, color, and the rgb and hsl forms it
// refuses: `none`, a hue with a unit, fractional or mixed channels) to sRGB, by the
// specification's own sample code (w3.org/TR/css-color-4, sections 10 and 18). Parsed and computed: no DOM.
import { cssLower, cssTrim, withoutComments } from "../spec/color-ref";

type Vec = [number, number, number];
type Matrix = [Vec, Vec, Vec];

const mul = (m: Matrix, [x, y, z]: Vec): Vec => m.map((r) => r[0] * x + r[1] * y + r[2] * z) as Vec;
/** `f` of a channel's size, its sign kept: a colour outside its space's gamut has channels under 0. */
const signed = (f: (v: number) => number) => (v: number): number => Math.sign(v) * f(Math.abs(v));

const XYZ_TO_SRGB: Matrix = [
  [12831 / 3959, -329 / 214, -1974 / 3959],
  [-851781 / 878810, 1648619 / 878810, 36519 / 878810],
  [705 / 12673, -2585 / 12673, 705 / 667],
];
const D50_TO_D65: Matrix = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];
const OKLAB_TO_LMS: Matrix = [
  [1, 0.3963377773761749, 0.2158037573099136],
  [1, -0.1055613458156586, -0.0638541728258133],
  [1, -0.0894841775298119, -1.2914855480194092],
];
const LMS_TO_XYZ: Matrix = [
  [1.2268798758459243, -0.5578149944602171, 0.2813910456659647],
  [-0.0405757452148008, 1.112286803280317, -0.0717110580655164],
  [-0.0763729366746601, -0.4214933324022432, 1.5869240198367816],
];
const D50: Vec = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

/** `v` as the single-precision number a browser holds it in: infinite where that is too large for one. */
const single = Math.fround;

const srgbToLinear = signed((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const linearToSrgb = signed((v) => (v > 0.0031308 ? 1.055 * v ** (1 / 2.4) - 0.055 : 12.92 * v));
const REC_A = 1.09929682680944;
const REC_B = 0.018053968510807;

/** The RGB spaces of `color()` but sRGB's own: a channel to linear light, and linear light to XYZ. */
const RGB_SPACES: Record<string, { linear: (v: number) => number; toXyz: Matrix; d50?: true }> = {
  "display-p3": {
    linear: srgbToLinear,
    toXyz: [
      [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
      [35783 / 156275, 247089 / 357200, 198249 / 2500400],
      [0, 32229 / 714400, 5220557 / 5000800],
    ],
  },
  "a98-rgb": {
    linear: signed((v) => v ** (563 / 256)),
    toXyz: [
      [573536 / 994567, 263643 / 1420810, 187206 / 994567],
      [591459 / 1989134, 6239551 / 9945670, 374412 / 4972835],
      [53769 / 1989134, 351524 / 4972835, 4929758 / 4972835],
    ],
  },
  "prophoto-rgb": {
    linear: signed((v) => (v <= 16 / 512 ? v / 16 : v ** 1.8)),
    toXyz: [
      [0.7977666449006423, 0.13518129740053308, 0.0313477341283922],
      [0.2880748288194013, 0.711835234241873, 0.00008993693872564],
      [0, 0, 0.8251046025104602],
    ],
    d50: true,
  },
  rec2020: {
    linear: signed((v) => (v < REC_B * 4.5 ? v / 4.5 : ((v + REC_A - 1) / REC_A) ** (1 / 0.45))),
    toXyz: [
      [63426534 / 99577255, 20160776 / 139408157, 47086771 / 278816314],
      [26158966 / 99577255, 472592308 / 697040785, 8267143 / 139408157],
      [0, 19567812 / 697040785, 295819943 / 278816314],
    ],
  },
};

const fromXyz = (xyz: Vec): Vec => mul(XYZ_TO_SRGB, xyz).map(linearToSrgb) as Vec;
const fromXyz50 = (xyz: Vec): Vec => fromXyz(mul(D50_TO_D65, xyz));

function fromLab(L: number, a: number, b: number): Vec {
  const k = 24389 / 27;
  const e = 216 / 24389;
  const fy = (L + 16) / 116;
  const cube = (f: number): number => (f ** 3 > e ? f ** 3 : (116 * f - 16) / k);
  const xyz: Vec = [cube(fy + a / 500), L > k * e ? fy ** 3 : L / k, cube(fy - b / 200)];
  return fromXyz50(xyz.map((v, i) => v * D50[i]!) as Vec);
}

const fromOklab = (L: number, a: number, b: number): Vec =>
  fromXyz(mul(LMS_TO_XYZ, mul(OKLAB_TO_LMS, [L, a, b]).map((v) => single(v ** 3)) as Vec));

function fromHwb(h: number, w: number, b: number): Vec {
  if (w + b >= 1) return [w / (w + b), w / (w + b), w / (w + b)];
  const hue = (n: number): number => {
    const k = (n + h / 30) % 12;
    return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [0, 8, 4].map((n) => hue(n) * (1 - w - b) + w) as Vec;
}

function fromHsl(h: number, s: number, l: number): Vec {
  const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  }) as Vec;
}

function fromSpace(space: string, v: Vec): Vec | null {
  if (space === "srgb") return v;
  if (space === "srgb-linear") return v.map(linearToSrgb) as Vec;
  if (space === "xyz" || space === "xyz-d65") return fromXyz(v);
  if (space === "xyz-d50") return fromXyz50(v);
  const s = Object.hasOwn(RGB_SPACES, space) ? RGB_SPACES[space]! : null;
  return s && (s.d50 ? fromXyz50 : fromXyz)(mul(s.toXyz, v.map((c) => single(s.linear(c))) as Vec));
}

const TURN: Record<string, number> = { "": 1, deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

/** A number with its unit ("" for none), or `none`, which is 0. */
interface Arg {
  v: number;
  unit: string;
  none?: true;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The most a CSS number holds. A larger one (`1e999`) is cut to it, as a browser cuts it. */
const MOST = 3.4028234663852886e38;

/** The arguments in `body`, which stand apart by whitespace or by where one must end; null for anything else. */
function argsOf(body: string): Arg[] | null {
  const out: Arg[] = [];
  // A unit runs on through digits and hyphens, as CSS reads it: `120deg20%` is one bad unit, not two channels.
  const re = /[ \t\n\r\f]*(?:(none)(?![a-z0-9_-])|([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(%|(?:-?[a-z_\u0080-\uffff]|--)[\w\u0080-\uffff-]*)?)/y;
  const s = cssTrim(body);
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (!m) return null;
    out.push(m[1] ? { v: 0, unit: "", none: true } : { v: clamp(Number(m[2]), -MOST, MOST), unit: m[3] ?? "" });
  }
  return out;
}

/** The channels and alpha of an `rgb()` or `hsl()` in the comma form: no `none`, rgb channels all numbers or all
 *  percentages, hsl's last two percentages. Null for anything else. */
function commaArgs(name: string, body: string): { channels: Arg[]; alpha: Arg[] } | null {
  const parts = body.split(",").map(argsOf);
  if (parts.length < 3 || parts.length > 4 || parts.some((p) => p?.length !== 1 || p[0]!.none)) return null;
  const all = parts.map((p) => p![0]!);
  const channels = all.slice(0, 3);
  const [x, y, z] = channels as [Arg, Arg, Arg];
  if (y.unit !== z.unit || (name === "rgb" ? x.unit !== y.unit : y.unit !== "%")) return null;
  return { channels, alpha: all.length > 3 ? [all[3]!] : [{ v: 1, unit: "" }] };
}

/** The hsl() Chromium holds to 100%, as it does every comma form: its name in lower case, numbers with no `+` and no exponent,
 *  percentages, the alpha a plain number right before the bracket, no comment. Any other keeps a saturation or
 *  lightness past 100, and its channels are cut instead. */
const PLAIN_HSL = /^[ \t\n\r\f]*hsla?\([ \t\n\r\f]*-?(?:\d+(?:\.\d+)?|\.\d+)(?:deg|grad|rad|turn)?(?:[ \t\n\r\f]+-?(?:\d+(?:\.\d+)?|\.\d+)%){2}[ \t\n\r\f]*(?:\/[ \t\n\r\f]*-?(?:\d+(?:\.\d+)?|\.\d+))?\)[ \t\n\r\f]*$/;

/** `color`, an `rgb()`, `hsl()` (or their `a` names), `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` or `color()`, as sRGB channels (0 to 255) and alpha. A
 *  colour sRGB does not have is cut channel by channel, as a browser paints it on an sRGB screen. Null for any other
 *  value, a relative colour (`from`) and one with a function inside (`var()`, `calc()`) included. */
export function readCssFunction(color: string): { r: number; g: number; b: number; opacity: number } | null {
  const v = cssTrim(cssLower(withoutComments(color)));
  const [, name, body] = /^(rgb(?=a?\()|hsl(?=a?\()|(?:hwb|lab|lch|oklab|oklch|color)(?=\())a?\(([^()]*)\)$/.exec(v) ?? [];
  if (name == null || body == null) return null;
  const halves = body.split("/");
  if (halves.length > 2) return null;
  let space = "";
  const legacy = (name === "rgb" || name === "hsl") && body.includes(",") ? commaArgs(name, body) : undefined;
  if (legacy === null) return null;
  const channels = legacy ? legacy.channels : argsOf(name === "color" ? halves[0]!.replace(/^[ \t\n\r\f]*([a-z][a-z0-9-]*)(?=[ \t\n\r\f])/, (_m, s: string) => ((space = s), "")) : halves[0]!);
  const alpha = legacy ? legacy.alpha : halves.length > 1 ? argsOf(halves[1]!) : [{ v: 1, unit: "" }];
  if (channels?.length !== 3 || alpha?.length !== 1) return null;

  // A number, or a percentage of `whole`.
  let ok = true;
  const num = (a: Arg, whole: number): number => {
    if (a.unit !== "" && a.unit !== "%") ok = false;
    return a.unit === "%" ? (a.v / 100) * whole : a.v;
  };
  const angle = (a: Arg): number => {
    if (!Object.hasOwn(TURN, a.unit)) ok = false;
    return (((a.v * (TURN[a.unit] ?? 1)) % 360) + 360) % 360;
  };
  const polar = (c: number, h: number): [number, number] => [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  const [x, y, z] = channels as [Arg, Arg, Arg];
  let rgb: Vec | null;
  if (name === "rgb") rgb = [num(x, 255) / 255, num(y, 255) / 255, num(z, 255) / 255];
  else if (name === "hsl") {
    const most = legacy || (/^[^(A-Z]*[(]/.test(color) && PLAIN_HSL.test(cssLower(color))) ? 100 : Infinity;
    rgb = fromHsl(angle(x), clamp(num(y, 100), 0, most) / 100, clamp(num(z, 100), 0, most) / 100);
  }
  else if (name === "hwb") rgb = fromHwb(angle(x), Math.max(0, num(y, 100)) / 100, Math.max(0, num(z, 100)) / 100);
  else if (name === "lab") rgb = fromLab(clamp(num(x, 100), 0, 100), num(y, 125), num(z, 125));
  else if (name === "lch") rgb = fromLab(clamp(num(x, 100), 0, 100), ...polar(Math.max(0, num(y, 150)), angle(z)));
  else if (name === "oklab") rgb = fromOklab(clamp(num(x, 1), 0, 1), num(y, 0.4), num(z, 0.4));
  else if (name === "oklch") rgb = fromOklab(clamp(num(x, 1), 0, 1), ...polar(Math.max(0, num(y, 0.4)), angle(z)));
  else rgb = fromSpace(space, [num(x, 1), num(y, 1), num(z, 1)]);
  const opacity = clamp(num(alpha[0]!, 1), 0, 1);
  if (!ok || !rgb) return null;
  // Past single precision Chromium paints white.
  const [r, g, b] = (rgb.every(Number.isFinite) ? rgb : [1, 1, 1]).map((c) => clamp(c * 255, 0, 255)) as Vec;
  return { r, g, b, opacity };
}
