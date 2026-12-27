// The languages' files (web/src/languages/*.po): gettext's format, which Weblate, Poedit and the other translation tools
// read. The build makes a script of each (web/vite.config.ts), and scripts/words.ts writes in what the code says.
import type { Forms, Words } from "../web/src/words.ts";

/** One text. id is its English, and many the English for more than one, of a text about a number. */
export type Entry = {
  /** Which meaning, where the English has two: "section" of "section/Household". */ ctx?: string;
  id: string;
  many?: string;
  /** The translation, or one for each plural form of the language. "" is none yet. */ says: string[];
  /** What a translator should know. */ notes: string[];
  /** The files it is in. */ at: string[];
  flags: string[];
};
export type Po = { /** The comment at the top. */ top: string[]; head: Record<string, string>; entries: Entry[] };

/** The name the app looks a text up by (web/src/words.ts). */
export const keyOf = (e: Entry) => (e.ctx ? `${e.ctx}/` : "") + (e.many ?? e.id);

const unquoted = (s: string): string => {
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(s.trim());
  if (!m) throw new Error(`not a quoted text: ${s.slice(0, 80)}`);
  return m[1]!.replace(/\\(.)/g, (_, c: string) => ({ n: "\n", t: "\t", r: "\r" })[c] ?? c);
};
const escaped = (s: string) =>
  `"${s.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`;
/** A text of several lines is written as several. */
const quoted = (s: string) => {
  const lines = s.match(/[^\n]*\n|[^\n]+$/g) ?? [""];
  return lines.length > 1 ? ['""', ...lines.map(escaped)].join("\n") : escaped(s);
};

export function readPo(text: string): Po {
  const top: string[] = [],
    entries: Entry[] = [];
  let head: Record<string, string> | undefined;
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const e: Entry = { id: "", says: [], notes: [], at: [], flags: [] },
      comments: string[] = [];
    let has = false,
      add: (s: string) => void = () => {};
    for (const line of block.split("\n")) {
      if (!line.trim() || line.startsWith("#~")) continue; // a text no longer used
      if (line.startsWith("#. ")) e.notes.push(line.slice(3));
      else if (line.startsWith("#: ")) e.at.push(...line.slice(3).split(" ").filter(Boolean));
      else if (line.startsWith("#, "))
        e.flags.push(
          ...line
            .slice(3)
            .split(",")
            .map(f => f.trim()),
        );
      else if (line.startsWith("#")) comments.push(line.replace(/^# ?/, ""));
      else if (line.startsWith('"')) add(unquoted(line));
      else {
        const m = /^(msgctxt|msgid_plural|msgid|msgstr(?:\[(\d+)\])?)\s+(".*")$/.exec(line);
        if (!m) throw new Error(`line not understood: ${line.slice(0, 80)}`);
        const [, what, n, said] = m;
        has = true;
        if (what === "msgctxt") add = s => (e.ctx = (e.ctx ?? "") + s);
        else if (what === "msgid") add = s => (e.id += s);
        else if (what === "msgid_plural") add = s => (e.many = (e.many ?? "") + s);
        else add = s => (e.says[Number(n ?? 0)] = (e.says[Number(n ?? 0)] ?? "") + s);
        add(unquoted(said!));
      }
    }
    if (!head) top.push(...comments);
    if (!has) continue;
    if (!head && !e.id) {
      head = Object.fromEntries(
        (e.says[0] ?? "")
          .split("\n")
          .filter(l => l.includes(":"))
          .map(l => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]),
      );
    } else entries.push(e);
  }
  return { top, head: head ?? {}, entries };
}

export function writePo({ top, head, entries }: Po): string {
  const first = [
    ...top.map(l => `# ${l}`.trimEnd()),
    'msgid ""',
    `msgstr ${quoted(
      Object.entries(head)
        .map(([k, v]) => `${k}: ${v}\n`)
        .join(""),
    )}`,
  ];
  return `${[
    first.join("\n"),
    ...entries.map(e =>
      [
        ...e.notes.map(n => `#. ${n}`),
        ...e.at.map(f => `#: ${f}`),
        ...(e.flags.length ? [`#, ${e.flags.join(", ")}`] : []),
        ...(e.ctx ? [`msgctxt ${quoted(e.ctx)}`] : []),
        `msgid ${quoted(e.id)}`,
        ...(e.many === undefined
          ? [`msgstr ${quoted(e.says[0] ?? "")}`]
          : [`msgid_plural ${quoted(e.many)}`, ...e.says.map((s, i) => `msgstr[${i}] ${quoted(s)}`)]),
      ].join("\n"),
    ),
  ].join("\n\n")}\n`;
}

/** The language's plural rule, from the file: how many forms it has, and which of them a number takes. */
export function formsOf(head: Record<string, string>): { count: number; rule: string } {
  const m = /^nplurals\s*=\s*(\d+)\s*;\s*plural\s*=\s*([-n\d\s()?:!=<>&|%+*/]+?)\s*;?$/.exec(
    head["Plural-Forms"] ?? "",
  );
  if (!m) throw new Error(`Plural-Forms not understood: ${head["Plural-Forms"]}`);
  return { count: Number(m[1]), rule: m[2]! };
}
/** The rule is written in C, which JavaScript reads the same way. */
export const formOf = (head: Record<string, string>): Forms =>
  new Function("n", `return Number(${formsOf(head).rule})`) as Forms;

/** Is it translated? One marked fuzzy waits for a person: its English changed, or its translator wasn't sure. */
const done = (e: Entry, count: number) =>
  !e.flags.includes("fuzzy") && (e.many === undefined ? !!e.says[0] : e.says.length === count && e.says.every(Boolean));

/** The texts as the app wants them. What isn't translated yet is left out, and is shown in English. */
export function wordsOf(po: Po): Words {
  const { count } = formsOf(po.head);
  return Object.fromEntries(
    po.entries.filter(e => done(e, count)).map(e => [keyOf(e), e.many === undefined ? e.says[0]! : e.says]),
  );
}
/** The file as a script, for the build. */
export const scriptOf = (text: string) => {
  const po = readPo(text);
  return `export default ${JSON.stringify(wordsOf(po))};\nexport const form = n => Number(${formsOf(po.head).rule});\n`;
};
