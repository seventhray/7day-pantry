// Better wordings for the translations (shared/wording.ts, gateway/wording.ts, scripts/translate.ts): what is sent, taken,
// counted and put into a language's file.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { addWording, asWording, fits, type Suggested } from "../shared/wording.ts";
import { readPo, wordsOf } from "../scripts/po.ts";

let passed = 0,
  failed = 0;
const check = (name: string, got: unknown, want: unknown = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n        ${JSON.stringify(got)}`}`);
};
const mark = (c: string) => c.repeat(32),
  es = (key: string, text: string | string[], m = "a") => ({ language: "es", key, text, mark: mark(m) });

check(
  "a wording has the same parts as the text",
  [
    fits("Added {n} items to {list}.", ["Una cosa en {list}.", "{n} cosas en {list}."]),
    fits("Added {n} items to {list}.", ["{n} cosa en {list}.", "Muchas cosas en {list}."]),
    fits("Open {name}", "Abrir {nombre}"),
    fits("Open {name}", "{name} abrir"),
  ],
  [true, false, false, true],
);
check(
  "…and is neither empty, nor far longer, nor full of signs nobody sees",
  [fits("Add", " "), fits("Add", "x".repeat(200)), fits("Add", "A\u0007"), fits("Add", 3), fits("Add", [])],
  [false, false, false, false, false],
);
check("what is sent is put in good order", asWording(es("Add", " Añadir ")), es("Add", "Añadir"));
check(
  "…or not taken",
  [
    asWording({ ...es("Add", "Añadir"), language: "../x" }),
    asWording({ ...es("Add", "Añadir"), mark: "me" }),
    asWording({ ...es("", "Añadir") }),
    asWording(null),
  ],
  [null, null, null, null],
);
let all: Suggested[] = [];
for (const w of [es("Add", "Añadir"), es("Add", "Agregar", "b"), es("Add", "Agregar"), es("Add", "Agregar")])
  all = addWording(all, w, "2026-12");
check(
  "a device has one wording for a text, the last one",
  all.map(s => [s.text, s.marks.length]),
  [["Agregar", 2]],
);

// the server's side
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-wording-"));
process.env.LIST_ERRORS = path.join(dir, "errors.json");
const { WORDING_FILE, readWordings, wordingIn } = await import("../gateway/wording.ts");
const server = http.createServer((req, res) => void wordingIn(req, res)).listen(0, "127.0.0.1");
await new Promise(r => server.once("listening", r));
const send = (body: string) =>
  fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { method: "POST", body }).then(r => r.status);
check(
  "the server takes good ones and leaves the others",
  [
    await send(JSON.stringify({ wordings: [es("Send", "Mandar"), es("Open {name}", "Abrir"), es("Add", "Agregar")] })),
    readWordings().map(s => s.text),
    path.dirname(WORDING_FILE) === dir,
    fs.statSync(WORDING_FILE).mode & 0o777,
  ],
  [204, ["Agregar", "Mandar"], true, 0o600],
);
check("…says no to what is none", [await send("{"), await send('{"wordings":1}')], [400, 400]);
check(
  "…and takes only so many from one address",
  await (async () => {
    const many = (from: number) =>
      JSON.stringify({ wordings: Array.from({ length: 50 }, (_, i) => es(`Text ${from + i}`, "Texto")) });
    const said = [];
    for (let i = 0; i < 4; i++) said.push(await send(many(i * 50)));
    return said.at(-1);
  })(),
  429,
);
server.close();
fs.rmSync(dir, { recursive: true, force: true });

// a language's file
const { fill, tidy } = await import("../scripts/translate.ts");
const po = readPo(`# top

msgid ""
msgstr ""
"Language: es\\n"
"Plural-Forms: nplurals=2; plural=(n != 1);\\n"

msgid "Add"
msgstr "Agregar"

msgid "Send"
msgstr ""

msgid "{n} item"
msgid_plural "{n} items"
msgstr[0] ""
msgstr[1] ""

msgid "Open {name}"
msgstr ""
`);
check(
  "translations fill what is missing, and write over nothing",
  [
    fill(po, { Add: "Añadir", Send: "Enviar", "{n} items": ["{n} cosa", "{n} cosas"], "Open {name}": "Abrir" }),
    wordsOf(po),
  ],
  [["Open {name}"], { Add: "Agregar", Send: "Enviar", "{n} items": ["{n} cosa", "{n} cosas"] }],
);
check(
  "a model's answer gets the English's capital, and one that can't be right is refused",
  [
    tidy("Remove", "rimuovi"),
    tidy("Remove", "english: Rimuovi"),
    tidy("Lists are shared.", "Lists are shared."),
    tidy("Restore or delete it first.", "Ripristinala o eliminala"),
    tidy("Sign out", '"Sair" [na tela Família]'),
    tidy("Open {name}", "Abrir {name} {família}"),
    tidy("Magenta", "Magenta"),
    tidy("Try again.", "फिर कोशिश करें।"),
  ],
  ["Rimuovi", null, null, null, null, null, "Magenta", "फिर कोशिश करें।"],
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
