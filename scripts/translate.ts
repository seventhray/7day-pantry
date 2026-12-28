// Fills in what a language's file (web/src/languages/*.po) lacks. What is there is never written over, so a wording that
// somebody improved stays.
//   node scripts/translate.ts it pl             a language model translates (LIST_LLM: any server that speaks OpenAI's way)
//   node scripts/translate.ts it --lacks        the texts it has none for, as JSON
//   node scripts/translate.ts it --from <file>  takes translations from a JSON file: { "English": "…", "{n} items": ["…", "…"] }
// A new language is started with node scripts/words.ts --new it, and is in the app once web/src/languages.ts has it.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fits } from "../shared/wording.ts";
import { formOf, formsOf, keyOf, readPo, writePo, type Entry, type Po } from "./po.ts";
import { fileOf, upToDate } from "./words.ts";

type Said = Record<string, string | string[]>;
const open = (l: string): Po => upToDate(readPo(readFileSync(fileOf(l), "utf8"))),
  lacks = (po: Po) => po.entries.filter(e => e.says.some(s => !s) || e.flags.includes("fuzzy"));
/** Puts translations where there are none, and says which of them couldn't be. */
export function fill(po: Po, said: Said): string[] {
  const { count } = formsOf(po.head),
    refused: string[] = [];
  for (const e of lacks(po)) {
    const key = keyOf(e);
    if (!Object.hasOwn(said, key)) continue;
    const text = [said[key]!].flat().map(s => String(s).trim()),
      plural = e.many !== undefined;
    if (text.length !== (plural ? count : 1) || !fits(key, plural ? text : text[0])) {
      refused.push(key);
      continue;
    }
    // A space at an end is there for what comes after it
    e.says = text.map(s => key.match(/^\s*/)![0] + s + key.match(/\s*$/)![0]);
    e.flags = e.flags.filter(f => f !== "fuzzy");
  }
  return refused;
}

const LLM = process.env.LIST_LLM ?? "",
  MODEL = process.env.LIST_LLM_MODEL ?? "qwen3.6-35b-a3b",
  AT_ONCE = 20,
  SIDE_BY_SIDE = 4;
async function ask(system: string, user: string, schema: object): Promise<unknown> {
  const r = await fetch(LLM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_schema", json_schema: { name: "texts", strict: true, schema } },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!r.ok) throw new Error(`the language model says ${r.status}`);
  const a = (await r.json()) as { choices: { message: { content: string } }[] };
  return JSON.parse(a.choices[0]!.message.content);
}
/** Words that have to be the same in every text. */
const TERMS = [
  "household", "shopping list", "item", "store", "section (of a store)", "recipe", "ingredient", "meal plan", "receipt (from a store)",
  "recovery code", "invite code", "device", "backup", "sign out", "to scan", "to sync", "server", "encrypted", "Settings (the screen)", "price per unit",
]; // prettier-ignore

/** Without the word that says which meaning is meant. */
const plainOf = (e: Entry) => e.many ?? e.id;
/**
 * A model's answer as a text of the app: with a capital and a mark at the end where the English has them. null is for one
 * that can't be right: the English again, or with a word of the question in front.
 */
export function tidy(english: string, said: string): string | null {
  const s = said.trim(),
    end = /[.?!…:]["”»]?$/,
    words = english.replace(/\{\w+\}|7day Pantry/g, "").match(/\p{Ll}{3,}/gu) ?? [];
  if (!s || /^(?:english|translation|one|others?|forms?|for \d[^:]*)\b\s*:?/i.test(s)) return null;
  if (words.length > 2 && s === english.trim()) return null;
  if (/[[\]"]/.test(s) && !/[[\]"]/.test(english)) return null;
  if (/[{}]/.test(s.replace(/\{\w+\}/g, ""))) return null;
  if (end.test(english.trim()) && !/[.?!…:।。？！：؟。]["”»]?$/.test(s)) return null;
  return /^\p{Lu}/u.test(english) && /^\p{Ll}/u.test(s) ? s[0]!.toLocaleUpperCase() + s.slice(1) : s;
}
/** The app's own names that a text speaks of: "Use Merge to make two items one." Sentences begin with a capital too. */
export function namesIn(text: string, po: Po): Entry[] {
  const found = po.entries
    .filter(e => {
      const s = plainOf(e);
      if (s === text || e.many !== undefined || !/^\p{Lu}[\p{L} ]{2,30}$/u.test(s) || s.split(" ").length > 5)
        return false;
      const at = text.search(new RegExp(`(?<![\\p{L}{])${s}(?![\\p{L}}])`, "u"));
      return at >= 0 && (s.includes(" ") || !/(?:^|[.?!:\n]\s*)$/.test(text.slice(0, at)));
    })
    .sort((a, b) => plainOf(b).length - plainOf(a).length);
  return found.filter((e, i) => !found.slice(0, i).some(o => plainOf(o).includes(plainOf(e))));
}

/** The line at the top of a language's file with its words for these. A better word there counts from the next run on. */
const KEPT = "X-Words";

async function translate(l: string) {
  const po = open(l),
    name = new Intl.DisplayNames("en", { type: "language" }).of(l) ?? l,
    { count } = formsOf(po.head),
    form = formOf(po.head),
    numbers = Array.from({ length: count }, (_, i) => Array.from({ length: 200 }, (_, n) => n).filter(n => form(n) === i).slice(0, 4).join(", ")), // prettier-ignore
    list = (n: number) => ({ type: "array", minItems: n, maxItems: n, items: { type: "string" } });
  const system = `You translate the texts of 7day Pantry, an app for shopping lists, recipes, meal plans and prices that a family shares, from American English into ${name}. Write as a good app in ${name} does: short, natural, everyday words, the usual names for buttons and settings, and the polite or familiar form that apps for everyone use, the same in every text. A button stays a short command. Keep every part in braces, such as {name}, exactly as it is, and put it where the grammar needs it. Keep "7day Pantry" and names of other products. What is deleted, encrypted, shared or can't be undone must say exactly what the English says: "in 7 days" is after 7 days, not within them.`;
  const had = Object.fromEntries((po.head[KEPT] ?? "").split("; ").map(t => t.split(" = "))) as Record<string, string>,
    unsaid = TERMS.filter(t => !had[t]),
    terms = unsaid.length
      ? ((await ask(
          system,
          `Which word will the app use in ${name} for each of these English ones, everywhere? Answer with an object: the English as the key, the ${name} word as its value.\n${unsaid.join("\n")}`,
          {
            type: "object",
            required: unsaid,
            properties: Object.fromEntries(unsaid.map(t => [t, { type: "string" }])),
          },
        )) as Record<string, string>)
      : {},
    glossary = TERMS.map(t => `${t}: ${had[t] ?? terms[t]}`).join("\n"),
    waiting = lacks(po);
  po.head[KEPT] = TERMS.map(t => `${t} = ${(had[t] ?? terms[t]!).replace(/;.*/, "")}`).join("; ");
  console.log(`${name}: ${waiting.length} texts\n${glossary}`);
  const base = `${system}\n\nThe words to use:\n${glossary}`,
    /** Begins each answer, so that none can land beside another text. */
    label = (e: Entry, i: number) => `${i + 1} ${plainOf(e).replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/ +/g, " ").trim().slice(0, 40).trim()}`, // prettier-ignore
    of = (e: Entry) =>
      [
        e.ctx ? `the meaning is: ${e.ctx}` : "",
        ...e.notes,
        ...namesIn(plainOf(e), po).map(n => `"${plainOf(n)}" in it is the name of a button or page: ${n.says[0]}`),
        e.many === undefined ? `on the screen ${e.at.map(a => a.replace(/^.*\/|\.tsx?$/g, "")).join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("; "),
    english = (e: Entry) =>
      JSON.stringify(e.many === undefined ? e.id : { [`for ${numbers[0]}`]: e.id, "for others": e.many }),
    forms = numbers.map(n => `for ${n}`),
    text = { type: "string" },
    said = async (some: Entry[], more: string) => {
      const out = (await ask(
        base,
        `Translate each text into ${name}. In brackets is what to know about it. Where the English differs by number, give each form: with 1 the singular.${more}\n\n${some.map((e, i) => `${label(e, i)}: ${english(e)} [${of(e)}]`).join("\n")}`,
        {
          type: "object",
          required: some.map(label),
          properties: Object.fromEntries(
            some.map((e, i) => [
              label(e, i),
              e.many === undefined
                ? text
                : { type: "object", required: forms, properties: Object.fromEntries(forms.map(f => [f, text])) },
            ]),
          ),
        },
      )) as Record<string, string | Record<string, string>>;
      return Object.fromEntries(
        some.flatMap((e, i) => {
          const s = [out[label(e, i)]!].flatMap(a => (typeof a === "string" ? [a] : forms.map(f => a[f]!)));
          const good = s.map((a, k) => tidy(e.many === undefined || k ? plainOf(e) : e.id, a));
          return good.every(a => a !== null) ? [[keyOf(e), e.many === undefined ? good[0]! : (good as string[])]] : [];
        }),
      );
    },
    /** Those of them that say something else than the English, by a second look at both. */
    wrong = async (some: Entry[]) => {
      const pairs = some.map(
          (e, i) => `${i + 1}. ${english(e)} => ${JSON.stringify(e.says.length > 1 ? e.says : e.says[0])}`,
        ),
        { wrong: out } = (await ask(
          base,
          `Compare each translation with its English. Which are wrong? Wrong is: it says something else, leaves something out or adds something, is of another text, has English words that ${name} has its own for, or has a plural where the singular belongs. A matter of taste isn't wrong. Answer with their numbers, or with none.\n${pairs.join("\n")}`,
          {
            type: "object",
            required: ["wrong"],
            properties: { wrong: { type: "array", maxItems: some.length, items: { type: "integer" } } },
          },
        )) as { wrong: number[] };
      return some.filter((_, i) => out.includes(i + 1));
    };
  let done = 0;
  const some = async (batch: Entry[]) => {
    let left = batch;
    for (let again = 0; left.length && again < 3; again++) {
      const more = again ? " Keep the parts in braces as they are, and stay about as long as the English." : "",
        tell = (e: unknown) => (console.log(`  ${name}: ${e}`), undefined);
      fill(po, (await said(left, more).catch(tell)) ?? {});
      const there = left.filter(e => e.says.every(Boolean)),
        bad = again < 2 && there.length ? ((await wrong(there).catch(tell)) ?? []) : [];
      for (const e of bad) e.says = e.says.map(() => "");
      left = left.filter(e => e.says.some(s => !s));
    }
    writeFileSync(fileOf(l), writePo(po));
    console.log(`${name}: ${(done += batch.length)} of ${waiting.length}`);
  };
  // Texts that name a button come after the buttons
  const naming = new Set(waiting.filter(e => namesIn(plainOf(e), po).length));
  for (const round of [waiting.filter(e => !naming.has(e)), [...naming]]) {
    const batches = Array.from({ length: Math.ceil(round.length / AT_ONCE) }, (_, i) =>
      round.slice(i * AT_ONCE, (i + 1) * AT_ONCE),
    );
    const work = async () => {
      for (let b; (b = batches.shift());) await some(b);
    };
    await Promise.all(Array.from({ length: SIDE_BY_SIDE }, work));
  }
  for (const e of lacks(po)) console.log(`  not translated: ${keyOf(e)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2),
    at = args.findIndex(a => a.startsWith("--")),
    languages = at < 0 ? args : args.slice(0, at),
    [what, file] = at < 0 ? [] : args.slice(at);
  if (!languages.length) throw new Error("say which: node scripts/translate.ts it");
  for (const l of languages) {
    if (what === "--lacks")
      console.log(
        JSON.stringify(
          lacks(open(l)).map(e => (e.many === undefined ? keyOf(e) : [e.id, keyOf(e)])),
          null,
          1,
        ),
      );
    else if (what === "--from") {
      const po = open(l),
        refused = fill(po, JSON.parse(readFileSync(file!, "utf8")) as Said);
      writeFileSync(fileOf(l), writePo(po));
      for (const k of refused) console.log(`  doesn't fit: ${k}`);
      console.log(`${l}: ${lacks(po).length} left`);
    } else if (!LLM) throw new Error("LIST_LLM isn't set");
    else await translate(l);
  }
}
