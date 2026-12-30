// Colors (web/src/colors.ts): whatever theme, brightness and accent is picked, the text reads.
import {
  ACCENTS,
  hexOfHsv,
  hsvOf,
  contrast,
  lchOf,
  hexFrom,
  mix,
  readColor,
  shades,
  asRgb,
  type Accent,
  type Brightness,
  type ColorTheme,
} from "../web/src/colors.ts";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
const PRESETS: [string, Accent][] = Object.entries(ACCENTS);
const own = [
  "#ffff00",
  "#ffffff",
  "#000000",
  "#808080",
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#00ffff",
  "#ff00ff",
  "#123456",
  "#fedcba",
  "#7f7f00",
];
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 150; i++)
  own.push(
    `#${Math.floor(rnd() * 0xffffff)
      .toString(16)
      .padStart(6, "0")}`,
  );
const all: [string, Accent][] = [
  ...PRESETS,
  ...own.map(h => [h, { light: h, dark: h, own: true }] as [string, Accent]),
];
for (const theme of ["vibrant", "muted", "faded", "material"] as ColorTheme[])
  for (const bright of ["light", "dark", "black"] as Brightness[]) {
    const bad: string[] = [];
    for (const [name, accent] of all) {
      const s = shades(theme, bright, accent);
      for (const on of ["bg", "bg-2", "surface"] as const)
        if (contrast(s.edge, s[on]) < 3)
          bad.push(`${name}: a checkbox's edge on ${on} ${contrast(s.edge, s[on]).toFixed(2)}`);
      for (const [words, on] of [
        ["fresh-ink", "fresh-soft"],
        ["focus-ink", "surface"],
        ["focus-undo", "ink"],
      ] as const)
        if (contrast(s[words], s[on]) < 4.5)
          bad.push(`${name}: ${words} on ${on} ${contrast(s[words], s[on]).toFixed(2)}`);
      for (const text of ["ink", "ink-2", "muted", "danger", "fresh", "live"] as const)
        for (const on of ["bg", "bg-2", "surface"] as const)
          if (contrast(s[text], s[on]) < 4.5)
            bad.push(`${name}: ${text} on ${on} ${contrast(s[text], s[on]).toFixed(2)}`);
      for (const on of ["bg", "surface"] as const)
        if (contrast(s.accent, s[on]) < 4.5)
          bad.push(`${name}: accent on ${on} ${contrast(s.accent, s[on]).toFixed(2)}`);
      for (const on of ["bg", "bg-2", "surface"] as const)
        if (contrast(s.focus, s[on]) < 3)
          bad.push(`${name}: the pomegranate on ${on} ${contrast(s.focus, s[on]).toFixed(2)}`);
      for (const words of ["bg", "on-accent"] as const)
        if (contrast(s[words], s.fresh) < 4.5)
          bad.push(`${name}: ${words} on the green ${contrast(s[words], s.fresh).toFixed(2)}`);
      if (contrast(s["on-accent"], s.accent) < 4.5)
        bad.push(`${name}: words on the accent ${contrast(s["on-accent"], s.accent).toFixed(2)}`);
      if (contrast(s["on-accent"], s["accent-fill"]) < 4.49)
        bad.push(`${name}: words on a button ${contrast(s["on-accent"], s["accent-fill"]).toFixed(2)}`);
      if (contrast(s.accent, mix(s.accent, s.bg, 0.13)) < 4.49)
        bad.push(`${name}: accent on its tint ${contrast(s.accent, mix(s.accent, s.bg, 0.13)).toFixed(2)}`);
    }
    check(
      `${theme}, ${bright}: all text reads, with ${all.length} accents`,
      !bad.length,
      `${bad.length}: ${bad.slice(0, 6).join("; ")}`,
    );
  }
for (const [name, a] of PRESETS)
  check(
    `vibrant ${name} is as it was`,
    shades("vibrant", "light", a).accent === a.light && shades("vibrant", "dark", a).accent === a.dark,
    `${shades("vibrant", "light", a).accent} ${shades("vibrant", "dark", a).accent}`,
  );
const mine = shades("vibrant", "light", { light: "#ffee00", dark: "#ffee00" });
check(
  "a yellow too light for white is darkened, and still yellow",
  mine.accent !== "#ffee00" && Math.abs(lchOf(mine.accent).h - lchOf("#ffee00").h) < 0.12,
  mine.accent,
);
check(
  "…and is used as it is on black",
  shades("vibrant", "black", { light: "#ffee00", dark: "#ffee00" }).accent === "#ffee00",
);
check(
  "Black is black",
  (["vibrant", "muted", "faded", "material"] as const).every(
    t => shades(t, "black", { light: "#6a3bd6", dark: "#b49ae6" }).bg === "#000000",
  ),
);
const v = shades("vibrant", "light", { light: "#1e3ba8", dark: "#a9c4ff" }),
  m = shades("muted", "light", { light: "#1e3ba8", dark: "#a9c4ff" }),
  t = shades("material", "light", { light: "#1e3ba8", dark: "#a9c4ff" });
check(
  "Muted has a weaker accent, Material has the accent in its greys",
  lchOf(m.accent).c < lchOf(v.accent).c * 0.8 && lchOf(t.surface).c > 0.01 && lchOf(v.surface).c < 0.001,
);
{
  const violet = ACCENTS.violet!;
  check(
    "Muted has the app's own violet",
    shades("muted", "light", violet).accent === "#5c4299" && shades("muted", "dark", violet).accent === "#bea9e3",
  );
}
{
  const c = (t: ColorTheme, b: Brightness, k: "accent" | "danger" | "fresh" | "live" | "focus") =>
      lchOf(shades(t, b, ACCENTS.violet!)[k]).c,
    ink = (t: ColorTheme, b: Brightness) => {
      const x = shades(t, b, ACCENTS.violet!);
      return contrast(x.ink, x.surface);
    };
  check(
    "Faded has weaker colors than Muted all through, and softer text",
    (["light", "dark", "black"] as const).every(
      b =>
        (["accent", "danger", "fresh", "live", "focus"] as const).every(
          k => c("faded", b, k) < c("muted", b, k) * 0.8,
        ) && ink("faded", b) < ink("muted", b) * 0.9,
    ),
  );
}
check(
  "…and a color of one's own as it was picked",
  shades("muted", "light", { light: "#a03050", dark: "#a03050", own: true }).accent === "#a03050",
);
{
  // The colors with a meaning stay what they are beside any accent: pomegranate, red, green and blue, in that order and
  // apart
  const deg = (h: string) => ((lchOf(h).h * 180) / Math.PI + 360) % 360,
    off = (a: string, b: string) => Math.abs(((deg(a) - deg(b) + 540) % 360) - 180),
    bad: string[] = [],
    near: number[] = [];
  for (const theme of ["vibrant", "muted", "faded", "material"] as const)
    for (const b of ["light", "dark"] as const) {
      const plain = shades(theme, b, { light: "#777777", dark: "#777777" });
      for (let h = 0; h < 360; h += 5) {
        const a = hexFrom({ l: b === "light" ? 0.48 : 0.77, c: 0.12, h: (h * Math.PI) / 180 }),
          s = shades(theme, b, { light: a, dark: a });
        for (const k of ["danger", "focus", "fresh", "live"] as const)
          if (off(s[k], plain[k]) > 15) bad.push(`${theme} ${b} ${h}: ${k} turned ${off(s[k], plain[k]).toFixed(0)}`);
        const of = [s.focus, s.danger, s.fresh, s.live];
        for (let i = 0; i < 4; i++) near.push(off(of[i]!, of[(i + 1) % 4]!));
      }
    }
  check(
    "the colors with a meaning stay near their own hue beside any accent, and apart from each other",
    !bad.length && Math.min(...near) > 14,
    `${Math.min(...near).toFixed(1)} ${bad.slice(0, 5).join("; ")}`,
  );
  const blue = shades("vibrant", "light", { light: "#1e3ba8", dark: "#a9c4ff" }),
    brown = shades("vibrant", "light", { light: "#9a4700", dark: "#ff9a3d" });
  check(
    "…so a green beside blue is not the green beside orange",
    blue.fresh !== brown.fresh && deg(blue.fresh) > deg(brown.fresh),
    `${blue.fresh} ${brown.fresh}`,
  );
}
{
  // Pomegranate (here and now) beside red (delete, wrong): never closer than orange and red were on dark pages, 0.099
  const at = (h: string) => {
      const x = lchOf(h);
      return [x.l, x.c * Math.cos(x.h), x.c * Math.sin(x.h)];
    },
    close: string[] = [];
  for (const theme of ["vibrant", "muted", "faded", "material"] as const)
    for (const b of ["light", "dark", "black"] as const)
      for (const [name, accent] of all) {
        const s = shades(theme, b, accent),
          d = Math.hypot(...at(s.focus).map((v, i) => v - at(s.danger)[i]!));
        if (d < 0.099) close.push(`${theme} ${b} ${name}: ${s.focus} ${s.danger} ${d.toFixed(3)}`);
      }
  check(
    "the pomegranate is not taken for the red, with any accent",
    !close.length,
    `${close.length}: ${close.slice(0, 5).join("; ")}`,
  );
}
check("…and is the logo's own on light pages", shades("muted", "light", ACCENTS.violet!).focus === "#d11a6b");
check(
  "colors survive the trip there and back",
  own.every(h => {
    const b = hexFrom(lchOf(h));
    return [1, 3, 5].every(i => Math.abs(parseInt(h.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 2);
  }),
);
for (const [s, want] of [
  ["#6a3bd6", "#6a3bd6"],
  ["6A3BD6", "#6a3bd6"],
  ["#abc", "#aabbcc"],
  ["rgb(106, 59, 214)", "#6a3bd6"],
  ["106,59,214", "#6a3bd6"],
  ["106 59 214", "#6a3bd6"],
  ["rgba(106, 59, 214, 0.5)", "#6a3bd6"],
  ["300, 0, 0", null],
  ["#12345", null],
  ["violet", null],
  ["", null],
] as const)
  check(`"${s}" is ${want ?? "no color"}`, readColor(s) === want, String(readColor(s)));
check(
  "the picker's square and slider lead back to the same color",
  own.every(h => hexOfHsv(hsvOf(h)) === h),
  own
    .filter(h => hexOfHsv(hsvOf(h)) !== h)
    .slice(0, 5)
    .join(),
);
check("and back as RGB", asRgb("#6a3bd6") === "106, 59, 214");
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
