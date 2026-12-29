/// <reference path="./po.d.ts" />
// The languages of the app. This is the one list of them: the screen to pick one, the service worker's files and the tests go by it.
// docs/WRITING.md says how to add one.
import type { Speech } from "../../shared/speech.ts";
import { MADE_UP } from "./which-language.ts";
import type { Forms, Words } from "./words.ts";

type Own = {
  /** In the language itself, as people look for it. */ name: string;
  /** Of the countries where most of those who grew up with it live, up to three, by the variety the app has. */ flags: string;
  texts: () => Promise<{ default: Words; form: Forms }>;
  /** Its words for amounts, foods and times (shared/speech.ts). Without them the app reads those in English. */
  speech?: () => Promise<{ speech: Speech }>;
};
export const OTHERS = {
  es: {
    flags: "🇪🇸🇲🇽🇨🇴",
    name: "Español",
    texts: () => import("./languages/es.po"),
    speech: () => import("./languages/es.ts"),
  },
  fr: {
    flags: "🇫🇷🇨🇦🇧🇪",
    name: "Français",
    texts: () => import("./languages/fr.po"),
    speech: () => import("./languages/fr.ts"),
  },
  de: {
    flags: "🇩🇪🇦🇹🇨🇭",
    name: "Deutsch",
    texts: () => import("./languages/de.po"),
    speech: () => import("./languages/de.ts"),
  },
  it: {
    flags: "🇮🇹🇨🇭",
    name: "Italiano",
    texts: () => import("./languages/it.po"),
    speech: () => import("./languages/it.ts"),
  },
  "pt-BR": {
    flags: "🇧🇷",
    name: "Português (Brasil)",
    texts: () => import("./languages/pt-BR.po"),
    speech: () => import("./languages/pt-BR.ts"),
  },
  nl: {
    flags: "🇳🇱🇧🇪",
    name: "Nederlands",
    texts: () => import("./languages/nl.po"),
    speech: () => import("./languages/nl.ts"),
  },
  pl: {
    flags: "🇵🇱",
    name: "Polski",
    texts: () => import("./languages/pl.po"),
    speech: () => import("./languages/pl.ts"),
  },
  tr: {
    flags: "🇹🇷",
    name: "Türkçe",
    texts: () => import("./languages/tr.po"),
    speech: () => import("./languages/tr.ts"),
  },
  id: {
    flags: "🇮🇩",
    name: "Bahasa Indonesia",
    texts: () => import("./languages/id.po"),
    speech: () => import("./languages/id.ts"),
  },
  vi: {
    flags: "🇻🇳",
    name: "Tiếng Việt",
    texts: () => import("./languages/vi.po"),
    speech: () => import("./languages/vi.ts"),
  },
  ja: {
    flags: "🇯🇵",
    name: "日本語",
    texts: () => import("./languages/ja.po"),
    speech: () => import("./languages/ja.ts"),
  },
  ko: {
    flags: "🇰🇷",
    name: "한국어",
    texts: () => import("./languages/ko.po"),
    speech: () => import("./languages/ko.ts"),
  },
  ar: {
    flags: "🇸🇦🇪🇬🇦🇪",
    name: "العربية",
    texts: () => import("./languages/ar.po"),
    speech: () => import("./languages/ar.ts"),
  },
  hi: {
    flags: "🇮🇳",
    name: "हिन्दी",
    texts: () => import("./languages/hi.po"),
    speech: () => import("./languages/hi.ts"),
  },
  ml: {
    flags: "🇮🇳",
    name: "മലയാളം",
    texts: () => import("./languages/ml.po"),
    speech: () => import("./languages/ml.ts"),
  },
} satisfies Record<string, Own>;

export type Language = "en" | keyof typeof OTHERS;
export const LANGUAGES = [
  { code: "en" as Language, flags: "🇺🇸🇬🇧🇨🇦", name: "English" },
  ...Object.entries<Own>(OTHERS).map(([code, { flags, name }]) => ({ code: code as Language, flags, name })),
];
export const ownOf = (l: string): Own | undefined =>
  l === MADE_UP
    ? { name: l, flags: "", texts: () => import(/* @vite-ignore */ `/src/languages/${MADE_UP}.po?import`) }
    : (OTHERS as Record<string, Own>)[l];
