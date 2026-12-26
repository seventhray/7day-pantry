// The server's language model and the shared list of receipt names. It reads the lines no device could name, once each: the
// answer is kept, and a person's name for the line takes its place. And it reviews what people corrected: is the name a
// product that the printed words can be, and is it nobody's private matter? Without a model, a line keeps its printed
// words, and a name that isn't common grocery words waits until three devices sent it.
import type { IncomingMessage, ServerResponse } from "node:http";
import { asName, asPrinted, lineKey, namesOf, type Line, type Printed } from "../shared/shared-names.ts";
import { saidBy } from "../shared/product-words.ts";
import { textKey } from "../shared/receipt-ocr.ts";
import { NOT_HERE } from "./extras.ts";
import { json, readBody } from "./http.ts";
import { changeNames, mayAsk, mayRead, readNames } from "./names.ts";
import { LLM, LLM_MODEL } from "./settings.ts";
import { meter } from "./work.ts";

/** One question, answered in the shape of schema. null when there is no answer. */
async function ask(system: string, user: string, schema: object, max: number): Promise<unknown> {
  const r = await fetch(LLM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({
      model: LLM_MODEL,
      temperature: 0,
      max_tokens: max,
      cache_prompt: true,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_schema", json_schema: { name: "answer", schema } },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  }).catch(() => null);
  if (!r?.ok) return null;
  try {
    return JSON.parse((await r.json()).choices[0].message.content);
  } catch {
    return null;
  }
}
const numbered = (all: string[]) => all.map((s, i) => `${i + 1}. ${s}`).join("\n"),
  exactly = (n: number, items: object) => ({ type: "array", minItems: n, maxItems: n, items });

const READ = `These are lines of a store receipt, shortened as printed: letters are left out, words are cut off, letters can be misread, and a brand's or the store's initials may come first. For each line, in the order given, answer with a short plain name of the product, as a shopper would write it on a list: 1 to 4 words, in the language of the receipt, no sizes, no store brand. If only a brand is printed, name what that brand is best known for ("Lunch meat" for OSCAR MAYER). Answer "" when you can't tell, or when the line is no product.`;
/** What lines are, in their order, "" where it can't tell. */
export async function readLines(store: string, lines: string[]): Promise<string[] | null> {
  const said = await ask(
    READ,
    `Store: ${store || "unknown"}\n${numbered(lines)}`,
    exactly(lines.length, { type: "string", maxLength: 40 }),
    20 * lines.length + 20,
  );
  return Array.isArray(said) && said.length === lines.length ? said.map(asName) : null;
}

const JUDGE = `Shoppers have named a line of a store receipt. The line is shortened, as printed: letters are left out, words are cut off, and a brand's or the store's initials may come first. Answer in this order:
- reads: the line written out in full, as well as you can, with the brand if you know it.
- names: for each name, in the order given:
  - fits: true when a shopper could write this name for that line. A brand alone, the kind of product alone, or a short form fits ("Milk", "Whole milk" and "Great Value milk" all fit GV WHL MLK GAL). False for a different product, or for words that are no product.
  - personal: true when the name says whose it is, names a person, tells something private, or is rude or a joke.`;
export type Verdict = { fits: boolean; personal: boolean };
/** The model's word on each name of a line, in their order. */
export async function judge(l: Pick<Line, "store" | "text">, names: string[]): Promise<Verdict[] | null> {
  const verdict = {
      type: "object",
      properties: { fits: { type: "boolean" }, personal: { type: "boolean" } },
      required: ["fits", "personal"],
    },
    said = (await ask(
      JUDGE,
      `Store: ${l.store || "unknown"}\nPrinted: ${l.text}\nNames:\n${numbered(names)}`,
      {
        type: "object",
        properties: { reads: { type: "string", maxLength: 80 }, names: exactly(names.length, verdict) },
        required: ["reads", "names"],
      },
      40 * names.length + 80,
    )) as { names?: Verdict[] } | null;
  return said?.names?.length === names.length ? said.names : null;
}

const AT_ONCE = 12, // lines in one question
  WAITING = 4; // questions
let turn: Promise<unknown> = Promise.resolve(),
  waiting = 0;
const added = meter.line("names", () => waiting);
/** One question at a time: the model is slow, and others use it too. */
const inTurn = <T>(kind: "names" | "reviews", f: () => Promise<T>): Promise<T> => {
  waiting++;
  added();
  const asked = Date.now(),
    mine = turn
      .then(async () => {
        const began = Date.now();
        let ok = false;
        try {
          const said = await f();
          ok = !!said;
          return said;
        } finally {
          meter.did(kind, began - asked, Date.now() - began, ok);
        }
      })
      .finally(() => waiting--);
  turn = mine.catch(() => {});
  return mine;
};
/** What lines are that a device couldn't name. No sign-in is asked, as with corrections. */
export async function namesRead(req: IncomingMessage, res: ServerResponse) {
  if (!LLM) return json(res, 404, NOT_HERE);
  let sent: unknown;
  try {
    sent = (JSON.parse((await readBody(req, 16 * 1024)).toString("utf8")) as { lines?: unknown } | null)?.lines;
  } catch {
    return json(res, 400, { error: "bad request" });
  }
  if (!Array.isArray(sent) || sent.length > AT_ONCE) return json(res, 400, { error: "bad request" });
  const lines = sent.map(asPrinted);
  if (!mayAsk(req, lines.length)) return json(res, 429, { error: "later" });
  /** What the list has by now: a name people gave, or what the model said before. */
  const had = () => {
    const kept = new Map(readNames().lines.map(l => [lineKey(l), l]));
    return (p: Printed) => {
      const l = kept.get(lineKey(p));
      return l && (namesOf(l)[0]?.[0] ?? l.guess?.name);
    };
  };
  const news = () => {
    const known = had();
    return [...new Map(lines.flatMap(p => (p && known(p) === undefined ? [[lineKey(p), p]] : []))).values()];
  };
  const unread = news().length;
  if (unread) {
    if (waiting >= WAITING) return json(res, 503, { error: "later" });
    if (!mayRead(req, unread)) return json(res, 429, { error: "later" });
    const ok = await inTurn("names", async () => {
      const open = news();
      if (!open.length) return true; // read for someone else meanwhile
      const said = await readLines(
        open[0]!.store,
        open.map(p => p.text),
      );
      if (!said) return false;
      const month = new Date().toISOString().slice(0, 7);
      changeNames((all, never) => {
        open.forEach((p, i) => {
          // The printed words once more are no answer, and a word that nothing printed can be short for is a guess.
          const ok = !never.has(said[i]!.toLowerCase()) && textKey(said[i]!) !== p.text && saidBy(p.text, said[i]!),
            name = ok ? said[i]! : "";
          all.set(lineKey(p), { names: [], ...all.get(lineKey(p)), ...p, guess: { name, month } });
        });
        return true;
      });
      return true;
    });
    if (!ok) return json(res, 503, { error: "later" });
  }
  const known = had(),
    all = lines.filter(p => p).length;
  meter.asked(all, all - unread);
  json(res, 200, { names: lines.map(p => (p && known(p)) || "") });
}

let busy = false;
/**
 * Look at the lines with a new name, at most so many: a line takes it some seconds. All of a line's names are looked at
 * again, and what the model itself read it as: a name that fits takes the place of that. How many lines it did.
 */
export async function reviewNames(of = judge, most = 50): Promise<number> {
  if (busy) return 0;
  busy = true;
  let done = 0,
    silent = 0;
  try {
    const news = readNames().lines.filter(l => l.names.some(n => n.fits === undefined));
    for (const l of news.slice(0, most)) {
      const guess = l.guess?.name,
        names = [...l.names.map(n => n.name), ...(guess ? [guess] : [])],
        said = await inTurn("reviews", () => of(l, names));
      if (!said) {
        if (++silent < 3) continue;
        break; // it is down, or busy: at the next go
      }
      changeNames(lines => {
        const now = lines.get(lineKey(l));
        if (!now) return false;
        const on = (name: string) => said[names.indexOf(name)];
        // What is private goes at once, however many sent it.
        now.names = now.names.filter(n => !on(n.name)?.personal);
        for (const n of now.names) n.fits = on(n.name)?.fits ?? n.fits;
        if (now.names.some(n => n.fits)) delete now.guess;
        else if (now.guess && on(now.guess.name)?.fits === false) now.guess.name = "";
        if (!now.names.length && !now.guess) lines.delete(lineKey(l));
        return true;
      });
      done++;
    }
  } finally {
    busy = false;
  }
  return done;
}
/** Every hour, if there is anything new. */
export function startReviews() {
  if (!LLM) return;
  setInterval(() => void reviewNames().catch(e => console.error("names:", e)), 3600_000).unref();
}
