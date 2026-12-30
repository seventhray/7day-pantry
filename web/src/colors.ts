import { w } from "./words.ts";
// The app's colors from three choices: a color theme, a brightness and an accent, which can be any color at all.
// Vibrant is the look the app came with: neutral greys and full colors. "muted" is warmer and calmer, and "faded" goes
// further that way: weak colors and softer text. Material tints the greys with the accent, as Android's own apps do.
// Green and blue (new, saving) lean toward the accent in all four. Whatever is picked, text keeps 4.5:1 on what is
// behind it: an accent too light or too dark for the page is moved just far enough, keeping its hue.

/**
 * On the screen "muted" is called Default and "faded" is called Muted. The names here are the ones devices have saved,
 * so they stay.
 */
export type ColorTheme = "vibrant" | "muted" | "faded" | "material";
export type Brightness = "light" | "dark" | "black";
export type Shades = {
  bg: string;
  "bg-2": string;
  surface: string;
  ink: string;
  "ink-2": string;
  muted: string;
  line: string;
  "control-line": string;
  accent: string;
  "on-accent": string;
  /** What a button is filled with: the accent, a little closer to the page. */ "accent-fill": string;
  danger: string;
  fresh: string;
  live: string;
  /**
   * The logo's pomegranate: here and now (the field in use, today, Undo). Not for words: it has 3:1, as a line or a
   * mark needs.
   */
  focus: string;
  /** The edge of a checkbox or a field: all there is to see of an empty one, so 3:1. */ edge: string;
  /** A faint ground of the green, with the words that read on it. */ "fresh-soft": string;
  "fresh-ink": string;
  /** The pomegranate as words: on the page, and on the undo bar, which has the page's colors the other way round. */
  "focus-ink": string;
  "focus-undo": string;
};

type Rgb = [number, number, number]; // 0 to 1
const hexOf = (c: Rgb) =>
  `#${c
    .map(v =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const rgbOf = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Lightness (0 to 1), strength and hue, as the eye takes them (OKLCH). */
type Lch = { l: number; c: number; h: number };
export function lchOf(hex: string): Lch {
  const [r, g, b] = rgbOf(hex).map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    q = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, q), h: Math.atan2(q, a) };
}
/** The color as a screen can show it: too strong for its lightness, it is made weaker, never another hue. */
export function hexFrom({ l, c, h }: Lch): string {
  const at = (c: number): Rgb => {
    const a = c * Math.cos(h),
      b = c * Math.sin(h),
      x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
      y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
      z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
      4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
      -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
      -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
    ];
  };
  const fits = (v: Rgb) => v.every(x => x >= -0.0005 && x <= 1.0005);
  let lo = 0,
    hi = c;
  if (!fits(at(c))) {
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (fits(at(mid))) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  return hexOf(at(c).map(v => gamma(Math.max(0, v))) as Rgb);
}
const luminance = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
export const mix = (a: string, b: string, part: number) => {
  const y = rgbOf(b);
  return hexOf(rgbOf(a).map((v, i) => v * part + y[i]! * (1 - part)) as Rgb);
};

/** The color itself where it reads on all of these, else the nearest lightness of it that does. */
export function readable(hex: string, on: string[], dark: boolean, least = 4.5): string {
  const ok = (x: string) => on.every(b => contrast(x, b) >= least);
  if (ok(hex)) return hex;
  const c = lchOf(hex);
  for (let i = 1; i <= 200; i++) {
    const l = c.l + (dark ? 1 : -1) * i * 0.005;
    if (l < 0 || l > 1) break;
    const x = hexFrom({ ...c, l });
    if (ok(x)) return x;
  }
  return dark ? "#ffffff" : "#000000";
}

type Greys = Omit<
  Shades,
  "accent" | "on-accent" | "accent-fill" | "focus" | "edge" | "fresh-soft" | "fresh-ink" | "focus-ink" | "focus-undo"
>;
// The logo's pomegranate, for here and now (it takes the orange's place): the logo's own on light pages, a lighter one
// on dark ones, in "muted" another than in the rest, each well apart from the red of its look.
const PINK = { light: "#d11a6b", dark: "#f67fa3", muted: "#f96195" },
  FADED_PINK = { light: "#b85a80", dark: "#cd7b95" };
const VIBRANT: Record<Brightness, Greys> = {
  light: {
    bg: "#ffffff",
    "bg-2": "#f4f5f7",
    surface: "#ffffff",
    ink: "#1a1d23",
    "ink-2": "#4a5059",
    muted: "#6b7078",
    line: "#e6e8ed",
    "control-line": "#d4d7de",
    danger: "#c0392b",
    fresh: "#4b7c00",
    live: "#2a5cf0",
  },
  dark: {
    bg: "#181a1f",
    "bg-2": "#1f2127",
    surface: "#23262d",
    ink: "#eef0f3",
    "ink-2": "#b4b8c2",
    muted: "#9a9fab",
    line: "#30333b",
    "control-line": "#3a3e47",
    danger: "#e5534b",
    fresh: "#a4d454",
    live: "#64a0f0",
  },
  black: {
    bg: "#000000",
    "bg-2": "#101115",
    surface: "#0c0d10",
    ink: "#eef0f3",
    "ink-2": "#b4b8c2",
    muted: "#9a9fab",
    line: "#24262c",
    "control-line": "#3a3e47",
    danger: "#e5534b",
    fresh: "#a4d454",
    live: "#64a0f0",
  },
};
/** Warm paper by day, charcoal by night, with a brick red and a sage green. */
const MUTED: Record<Brightness, Greys> = {
  light: {
    bg: "#fcf8f1",
    "bg-2": "#f4efe6",
    surface: "#fffdf9",
    ink: "#29242c",
    "ink-2": "#4e4853",
    muted: "#666069",
    line: "#ded7cf",
    "control-line": "#cbc3ba",
    danger: "#a33b38",
    fresh: "#526b3e",
    live: "#4c689f",
  },
  dark: {
    bg: "#19191c",
    "bg-2": "#1f1f23",
    surface: "#232327",
    ink: "#f7f3fa",
    "ink-2": "#d3ced8",
    muted: "#bbb5c3",
    line: "#423f48",
    "control-line": "#47464c",
    danger: "#ef9891",
    fresh: "#acc88c",
    live: "#93add6",
  },
  black: {
    bg: "#000000",
    "bg-2": "#101012",
    surface: "#0c0c0e",
    ink: "#e9e7e2",
    "ink-2": "#c2bfc3",
    muted: "#a5a2a8",
    line: "#27262a",
    "control-line": "#3d3c42",
    danger: "#ef9891",
    fresh: "#acc88c",
    live: "#93add6",
  },
};
/** "muted" with less of everything: greyer colors, and words nearer to the page, as near as reading allows. */
const FADED: Record<Brightness, Greys> = {
  light: {
    bg: "#f3f2ef",
    "bg-2": "#ebe9e5",
    surface: "#f9f8f6",
    ink: "#3d3b40",
    "ink-2": "#535057",
    muted: "#625f66",
    line: "#dddad6",
    "control-line": "#cbc7c2",
    danger: "#8b4f4c",
    fresh: "#58664d",
    live: "#566582",
  },
  dark: {
    bg: "#202022",
    "bg-2": "#252528",
    surface: "#28282b",
    ink: "#d3d0cb",
    "ink-2": "#bbb8bb",
    muted: "#a9a6ab",
    line: "#39383c",
    "control-line": "#48474c",
    danger: "#d6a5a0",
    fresh: "#b0bfa1",
    live: "#a5b3c9",
  },
  black: {
    bg: "#000000",
    "bg-2": "#101012",
    surface: "#0c0c0e",
    ink: "#c9c6c1",
    "ink-2": "#aeabaf",
    muted: "#99969b",
    line: "#27262a",
    "control-line": "#3d3c42",
    danger: "#d6a5a0",
    fresh: "#b0bfa1",
    live: "#a5b3c9",
  },
};
/** Material's greys: each a lightness, and how much of the accent's hue is in it. */
const TINTS: Record<Brightness, Record<Exclude<keyof Greys, "danger" | "fresh" | "live">, [number, number]>> = {
  light: {
    bg: [0.985, 0.008],
    "bg-2": [0.935, 0.024],
    surface: [0.957, 0.018],
    ink: [0.23, 0.015],
    "ink-2": [0.41, 0.03],
    muted: [0.49, 0.03],
    line: [0.895, 0.022],
    "control-line": [0.8, 0.035],
  },
  dark: {
    bg: [0.19, 0.024],
    "bg-2": [0.235, 0.036],
    surface: [0.262, 0.044],
    ink: [0.92, 0.012],
    "ink-2": [0.8, 0.025],
    muted: [0.72, 0.028],
    line: [0.32, 0.026],
    "control-line": [0.42, 0.034],
  },
  black: {
    bg: [0, 0],
    "bg-2": [0.195, 0.032],
    surface: [0.18, 0.032],
    ink: [0.92, 0.012],
    "ink-2": [0.8, 0.025],
    muted: [0.72, 0.028],
    line: [0.28, 0.026],
    "control-line": [0.42, 0.034],
  },
};

/**
 * An accent: its shades for light and for dark pages. quiet: those for "muted" and "faded", where they are not worked
 * out. own: one of the person's, used as it is.
 */
export type Accent = { light: string; dark: string; quiet?: { light: string; dark: string }; own?: boolean };
/**
 * Accent colors. light is the shade on light pages (text and fills, white text on fills); dark the shade on dark pages
 * (text and fills, dark text on fills). Each keeps 4.5:1 both ways, and shades() sees to it in every theme.
 */
export const ACCENTS: Record<string, Accent & { label: string }> = {
  // quiet: the app's own violet
  violet: { label: w("Violet"), light: "#6342bd", dark: "#b9a2eb", quiet: { light: "#5c4299", dark: "#bea9e3" } },
  olive: { label: w("Olive"), light: "#556b2f", dark: "#a9c27e" },
  magenta: { label: w("Magenta"), light: "#b0005f", dark: "#ff85bd" },
  orange: { label: w("Orange"), light: "#9a4700", dark: "#ff9a3d" },
  blue: { label: w("Cherenkov blue"), light: "#1e3ba8", dark: "#a9c4ff" },
  green: { label: w("Green"), light: "#00703c", dark: "#6fdc9c" },
  slate: { label: w("Slate"), light: "#3d4a57", dark: "#a8b5c2" },
};
/**
 * A color with a meaning, in the accent's company: its hue leans up to 12 degrees toward the accent's, and beside a
 * grey accent it is weaker. Never further, or green would be read as blue. Straight across the circle it leans neither
 * way, so nothing jumps while an accent is dragged past there. The red keeps its hue and the pomegranate stays as it
 * is: the two are 25 degrees apart, and a violet accent pulled the red to the pink.
 */
const LEAN = (12 * Math.PI) / 180;
function beside(hex: string, accent: Lch, lean = LEAN): string {
  const x = lchOf(hex),
    much = Math.min(1, accent.c / 0.08);
  return hexFrom({ l: x.l, c: x.c * (0.65 + 0.35 * much), h: x.h + lean * much * Math.sin(accent.h - x.h) });
}

/** Every shade the stylesheet uses. */
export function shades(theme: ColorTheme, bright: Brightness, accent: Accent): Shades {
  const dark = bright !== "light",
    faded = theme === "faded",
    quiet = (theme === "muted" || faded) && !accent.own,
    given = quiet && accent.quiet ? accent.quiet : accent,
    picked = dark ? given.dark : given.light,
    lch = lchOf(picked);
  let greys: Greys;
  if (theme === "material") {
    const much = Math.min(1, lch.c / 0.12),
      of = VIBRANT[bright],
      t = Object.fromEntries(
        Object.entries(TINTS[bright]).map(([k, [l, c]]) => [k, hexFrom({ l, c: c * much, h: lch.h })]),
      ) as unknown as Greys;
    greys = { ...of, ...t };
  } else greys = (faded ? FADED : theme === "muted" ? MUTED : VIBRANT)[bright];
  greys = {
    ...greys,
    danger: beside(greys.danger, lch, 0),
    fresh: beside(greys.fresh, lch),
    live: beside(greys.live, lch),
  };
  const behind = [greys.bg, greys.surface, greys["bg-2"]],
    text = (hex: string) => readable(hex, behind, dark);
  // The accent is also text on its own faint tint (style/theme.css, --accent-soft), so it reads there too.
  const wanted = quiet && !accent.quiet ? hexFrom({ ...lch, l: lch.l - (dark ? 0 : 0.03), c: lch.c * 0.75 }) : picked;
  const w = lchOf(wanted);
  let a = readable(faded && quiet ? hexFrom({ ...w, c: w.c * 0.5 }) : wanted, [greys.bg, greys.surface], dark);
  for (let i = 0; i < 40 && contrast(a, mix(a, greys.bg, 0.13)) < 4.5; i++) {
    const x = lchOf(a);
    a = hexFrom({ ...x, l: Math.min(1, Math.max(0, x.l + (dark ? 0.01 : -0.01))) });
  }
  const pale = theme === "muted" ? PINK.muted : PINK.dark,
    pink = faded ? FADED_PINK : { light: PINK.light, dark: pale },
    focus = readable(dark ? pink.dark : pink.light, behind, dark, 3.1),
    undo = dark ? pink.light : pink.dark;
  const on = dark ? (bright === "black" ? "#000000" : greys.bg) : "#ffffff";
  // As close to the page as its words allow
  let part = 0.78;
  while (part < 1 && contrast(on, mix(a, greys.bg, part)) < 4.5) part += 0.02;
  const muted = text(greys.muted),
    fresh = text(greys.fresh);
  const freshSoft = mix(fresh, greys.surface, dark ? 0.16 : 0.12);
  return {
    ...greys,
    "ink-2": text(greys["ink-2"]),
    muted,
    danger: text(greys.danger),
    fresh,
    live: text(greys.live),
    focus,
    edge: readable(greys["control-line"], behind, dark, 3.2),
    "fresh-soft": freshSoft,
    "fresh-ink": readable(fresh, [freshSoft], dark),
    "focus-ink": text(focus),
    "focus-undo": readable(undo, [greys.ink], !dark),
    accent: a,
    "on-accent": on,
    "accent-fill": part < 1 ? mix(a, greys.bg, part) : a,
  };
}

/** Hue (0 to 360), strength and brightness (0 to 1): what the picker's slider and square stand for. */
export type Hsv = { h: number; s: number; v: number };
export function hsvOf(hex: string): Hsv {
  const [r, g, b] = rgbOf(hex),
    v = Math.max(r, g, b),
    d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: v ? d / v : 0, v };
}
export const hexOfHsv = ({ h, s, v }: Hsv) =>
  hexOf(
    [5, 3, 1].map(n => {
      const k = (n + h / 60) % 6;
      return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    }) as Rgb,
  );

/** A color someone typed: a hex code, short or long, with # or not, or RGB numbers. null when it is neither. */
export function readColor(s: string): string | null {
  const t = s.trim().toLowerCase(),
    hex = t.match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (hex) return `#${hex[1]!.length === 3 ? [...hex[1]!].map(c => c + c).join("") : hex[1]}`;
  const n = t
    .match(/^(?:rgba?)?\s*\(?\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)?$/)
    ?.slice(1, 4)
    .map(Number);
  return n && n.every(v => v <= 255) ? `#${n.map(v => v.toString(16).padStart(2, "0")).join("")}` : null;
}
export const asRgb = (hex: string) =>
  rgbOf(hex)
    .map(v => Math.round(v * 255))
    .join(", ");
