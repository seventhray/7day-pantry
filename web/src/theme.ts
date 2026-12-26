// The look of the app on this phone: the reader app's interface (cool neutral greys, Inter, serif titles, bordered
// cards) with the seventhray accents. Violet for actions by default; a few status colors that each mean one thing. Kept
// in localStorage and applied to <html> before the first render, so the app never flashes the wrong colors.

import { ACCENTS, shades, type Brightness, type ColorTheme, type Shades } from "./colors.ts";
export { ACCENTS };

export type Theme = {
  /** Brightness: Black is a true black page, for screens that turn such pixels off. */
  mode: "system" | Brightness;
  /**
   * One of four (colors.ts, which has the names on the screen). "muted" is the app's own look, Default; before,
   * "vibrant" was.
   */
  theme: ColorTheme;
  /**
   * One of ACCENTS by its name, or a color of the person's own as #rrggbb; own is the last such one, kept while another
   * is in use.
   */
  accent: string;
  own: string;
  /** Percent of the phone's own text size, in steps of 5. */
  text: number;
  /** The list's items: spacious shows each one's details on lines of their own, compact one line an item. */
  rows: "spacious" | "compact";
  /** Keep the screen on while shopping and reading a recipe (until then also "always", which is a yes). */
  screen: "yes" | "no";
};

// Accents an earlier version offered, kept for phones that saved them.
const RENAMED: Record<string, string> = { rose: "magenta" };

/** The smallest and largest text size, in percent. Earlier versions kept "normal" and "large". */
export const TEXT_MIN = 70,
  TEXT_MAX = 200,
  TEXT_STEP = 5;
const textOf = (v: unknown) =>
  v === "large"
    ? 120
    : typeof v === "number" && Number.isFinite(v)
      ? Math.min(TEXT_MAX, Math.max(TEXT_MIN, Math.round(v / TEXT_STEP) * TEXT_STEP))
      : 100;

const KEY = "list.theme";
const DEFAULT: Theme = {
  mode: "system",
  theme: "muted",
  accent: "violet",
  own: "",
  text: 100,
  rows: "spacious",
  screen: "yes",
};

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/.test(v);
export function loadTheme(): Theme {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const accent = RENAMED[t.accent] ?? t.accent;
    return {
      mode: ["light", "dark", "black"].includes(t.mode) ? t.mode : "system",
      theme: ["muted", "vibrant", "faded", "material"].includes(t.theme) ? t.theme : DEFAULT.theme,
      accent: Object.hasOwn(ACCENTS, accent) || isHex(accent) ? accent : DEFAULT.accent,
      own: isHex(t.own) ? t.own : "",
      text: textOf(t.text),
      rows: t.rows === "compact" ? "compact" : "spacious",
      screen: t.screen === "no" ? "no" : "yes",
    };
  } catch {
    return DEFAULT;
  }
}

export function saveTheme(t: Theme) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* private mode: this visit only */
  }
  applyTheme(t);
}

/**
 * The text size the app runs with until it is started again. One picked in Appearance is saved at once and shown
 * in its sample; a page that resizes under the finger is disorienting, so "Restart to apply" puts it in place.
 */
export const RUNNING_TEXT = loadTheme().text;

const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

/** The brightness in use now: System follows the phone. */
export const brightNow = (t: Theme): Brightness =>
  t.mode !== "system" ? t.mode : darkQuery?.matches ? "dark" : "light";
export function shadesOf(t: Theme, bright = brightNow(t)): Shades {
  return shades(
    t.theme,
    bright,
    ACCENTS[t.accent] ?? (isHex(t.accent) ? { light: t.accent, dark: t.accent, own: true } : ACCENTS[DEFAULT.accent]!),
  );
}

export function applyTheme(t: Theme = loadTheme()) {
  const root = document.documentElement,
    bright = brightNow(t),
    dark = bright !== "light",
    colors = shadesOf(t, bright);
  root.dataset.mode = dark ? "dark" : "light";
  // Samsung's browser darkens pages by itself where the device is dark, a picked Light too: only light tells it not to.
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute("content", t.mode === "system" ? "light dark" : dark ? "dark" : "only light");
  root.style.setProperty("--text", String(RUNNING_TEXT / 100));
  const phone = applePhoneText();
  if (phone) root.style.setProperty("--phone", `${phone}px`);
  fit();
  root.dataset.rows = t.rows;
  for (const [k, v] of Object.entries(colors)) root.style.setProperty(`--${k}`, v);
  // The bar color of the phone's browser: the page's own background.
  const bar = colors.bg;
  // For the next start: index.html paints the page this color before the app is there, so it never flashes white.
  try {
    localStorage.setItem(
      "list.bars",
      JSON.stringify({ light: shadesOf(t, "light").bg, dark: shadesOf(t, "dark").bg, black: shadesOf(t, "black").bg }),
    );
  } catch {
    /* private mode */
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bar);
  const link = document.getElementById("manifest") as HTMLLinkElement | null;
  if (link) {
    const u = new URL(link.href, location.href);
    u.searchParams.set("mode", dark ? "dark" : "light");
    u.searchParams.set("bg", bar.slice(1));
    if (u.href !== link.href) link.href = u.pathname + u.search;
  }
}

// Following the phone's setting means following its changes too.
darkQuery?.addEventListener?.("change", () => {
  if (loadTheme().mode === "system") applyTheme();
});

/**
 * An iPhone's own text size in pixels, 17 at the usual one; 0 on other phones, whose size a percentage follows by
 * itself.
 */
function applePhoneText(): number {
  if (
    typeof CSS === "undefined" ||
    !CSS.supports("(font: -apple-system-body) and (-webkit-touch-callout: none)") ||
    !document.body
  )
    return 0;
  const px = measured("-apple-system-body");
  return px >= 8 && px <= 80 ? px : 0;
}
function measured(font: string): number {
  const probe = document.createElement("span");
  probe.style.font = font;
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.textContent = "x";
  document.body.appendChild(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return px;
}
/** The text's size in pixels if this percentage were picked: the same sum as :root's font-size in style/theme.css. */
export const textPxAt = (percent: number) =>
  Math.min(40, Math.max(12, ((applePhoneText() || (measured("medium sans-serif") || 16) * 1.0625) * percent) / 100));

/** The text's size on the screen now, in pixels, and the layout's unit (style/theme.css, --u) that goes with it. */
export const textPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 17;
export const unitPx = (text = textPx()) => 0.5 + text / 34;

/**
 * How the layout fits the text: "tight" when the screen is under 18 letters-high wide (390 px at 17 px is 23), so what
 * sits side by side goes one under the other (style/tight.css). Counted from both, so a small phone and a large text size are
 * the same case.
 */
export const fitOf = (text: number) => (innerWidth / text < 18 ? "tight" : "usual");
/** Wide enough for two columns, each about as wide as a phone (style/wide.css). */
export const isWide = (text = textPx()) => innerWidth / text >= 44;
function fit() {
  document.documentElement.dataset.fit = fitOf(textPx());
  document.documentElement.toggleAttribute("data-wide", isWide());
}
addEventListener("resize", fit);
// The phone's own text size may have changed while the app was away.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && applePhoneText()) {
    applyTheme();
    dispatchEvent(new Event("resize"));
  }
});
