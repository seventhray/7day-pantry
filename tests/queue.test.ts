// The reading queues and their reader process (gateway/queue.ts, reader.ts), with a stand-in for the model that answers
// when told.
//   npx tsx tests/queue.test.ts
import { fileURLToPath } from "node:url";
import http from "node:http";

let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + extra + ")" : ""}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f()) return true;
    await sleep(20);
  }
  return f();
};

const open: http.ServerResponse[] = [];
let hungUp = 0;
const model = http.createServer((req, res) => {
  req.resume();
  open.push(res);
  res.on("close", () => {
    if (!res.writableEnded) hungUp++;
  });
});
await new Promise<void>(r => model.listen(8895, "127.0.0.1", () => r()));
process.env.LIST_LLM = "http://127.0.0.1:8895/v1";
process.env.LIST_OCR = "";
process.env.SECRET_TOKEN = "not for the reader";
const answer = () => {
  const res = open.pop()!;
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ kind: "list", items: ["Milk"], recipe: {} }) } }],
    }),
  );
};
const { Queue, HOUSEHOLD_JOBS } = await import("../gateway/queue.ts");
type Task = import("../gateway/reader.ts").Task;

const picture = (): Task => ({ kind: "picture", image: new Uint8Array([0xff, 0xd8, 1]) });
const file = (text: string, name = "a.txt"): Task => ({ kind: "file", body: Buffer.from(text), name });
const counted: string[] = [];
let added = 0;
const q = new Queue({
  name: "test pictures",
  timeoutMs: 3000,
  maxWaiting: 4,
  perHour: 7,
  added: () => added++,
  done: (kind, waited, took, ok) => counted.push(`${kind} ${ok} ${waited >= 0 && took >= 0}`),
});
const put = (phone: string, hh: string, t: Task) => {
  const no = q.enter(hh);
  return no ?? q.add(phone, hh, t);
};
const state = (id: string, phone: string) => q.get(id, phone)?.state;

const a = put("ann", "1", picture()),
  b = put("bob", "1", picture()),
  c = put("cat", "2", picture());
check(
  "one is read, the rest wait in order",
  (await until(() => open.length === 1)) && state(a, "ann") === "reading" && q.ahead(b) === 1 && q.ahead(c) === 2,
  `${state(a, "ann")} ${q.ahead(b)} ${q.ahead(c)}`,
);
check(
  "another phone can't see or cancel a job",
  q.get(a, "cat") === null && !q.cancel(a, "cat") && state(a, "ann") === "reading",
);
const d = put("ann", "1", picture());
check(
  `a household has at most ${HOUSEHOLD_JOBS} in line, and another still gets in`,
  d.length === 16 && put("bob", "1", picture()) === "household" && q.enter("3") === null,
  d,
);
check("a full line is refused, and an upload on its way holds a place", put("dan", "4", picture()) === "busy");
q.leave("3");
answer();
check(
  "an answer comes back, and the next is read",
  (await until(() => state(a, "ann") === "done" && state(b, "bob") === "reading")) &&
    JSON.parse(q.get(a, "ann")!.json!).items[0].text === "Milk",
);
await until(() => open.length === 1);
q.cancel(b, "bob");
open.pop();
check(
  "cancelling one being read stops it at the model, and the next starts",
  (await until(() => hungUp === 1 && state(c, "cat") === "reading")) && state(b, "bob") === undefined,
  `hung up ${hungUp}, ${state(c, "cat")}`,
);
q.cancel(d, "ann");
await until(() => open.length === 1);
check(
  "one that takes too long fails, and says why",
  (await until(() => state(c, "cat") === "failed", 6000)) && q.get(c, "cat")!.why === "slow",
);
open.length = 0;
const e = put("eve", "5", picture());
check("…and the line goes on after it", await until(() => open.length === 1));
answer();
check("…with an answer", await until(() => state(e, "eve") === "done"));

check(
  "what was read is counted, a job that was cancelled as no failure",
  added >= 4 && counted.length >= 2 && counted.every(c => /^picture (?:true|false) true$/.test(c)) && counted.at(-1) === "picture true true", // prettier-ignore
  `${added} ${counted.join()}`,
);

// A receipt is read and kept with nobody asking; a picture whose phone went away is not
open.length = 0;
const l = new Queue({ name: "test lasting", timeoutMs: 3000, maxWaiting: 9, perHour: 30 });
const add2 = (hh: string, lasting: boolean) => {
  l.enter(hh);
  return l.add("ann", hh, picture(), lasting);
};
const first = add2("1", false),
  left = add2("1", false),
  stays = add2("1", true);
await until(() => open.length === 1);
const realNow = Date.now;
Date.now = () => realNow() + 4 * 60_000;
answer();
check(
  "after four minutes without a question, a receipt is still read, and a picture is not",
  (await until(() => open.length === 1)) && l.get(left, "ann") === null && l.get(stays, "ann")?.state === "reading",
  `${l.get(left, "ann")?.state} ${l.get(stays, "ann")?.state}`,
);
answer();
await l.get(stays, "ann")!.finished;
Date.now = () => realNow() + 20 * 3600_000;
(l as any).sweep();
check("…its answer waits a day", l.get(stays, "ann")?.state === "done" && l.get(first, "ann") === null);
Date.now = () => realNow() + 30 * 3600_000;
(l as any).sweep();
check("…and no longer", l.get(stays, "ann") === null);
Date.now = realNow;
const many: string[] = [];
for (let i = 0; i < 14; i++) {
  const id = add2("2", true);
  many.push(id);
  await until(() => open.length === 1);
  answer();
  await l.get(id, "ann")!.finished;
}
check(
  "a household has at most 12 waiting for it, the newest",
  many.filter(id => l.get(id, "ann")).length === 12 && !!l.get(many[13], "ann") && l.get(many[0], "ann") === null,
  String(many.filter(id => l.get(id, "ann")).length),
);

// Files, and one that breaks its reader
const f = new Queue({ name: "test files", timeoutMs: 1500, maxWaiting: 5, perHour: 3 });
const add = (t: Task) => {
  const no = f.enter("1");
  return no ?? f.add("ann", "1", t);
};
const one = add(file("Milk\nEggs"));
await f.get(one, "ann")!.finished;
check("a file is read", JSON.parse(f.get(one, "ann")!.json!).items.length === 2);
const bad = add({ kind: "file", body: null as unknown as Uint8Array, name: "x" });
await f.get(bad, "ann")!.finished;
check("a file that can't be read fails alone", f.get(bad, "ann")!.why === "broken");
const link = add({ kind: "link", url: "https://127.0.0.1/recipe" });
await f.get(link, "ann")!.finished;
check(
  "a link into the home network is refused",
  /private network/.test(f.get(link, "ann")!.json ?? ""),
  f.get(link, "ann")!.json,
);
check("a household's hourly limit", add(file("Milk")) === "hourly");

// What the reader may touch
const { fork } = await import("node:child_process"),
  fs = await import("node:fs"),
  os = await import("node:os"),
  path = await import("node:path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-reader-")),
  secret = path.join(dir, "secret.txt");
fs.writeFileSync(secret, "x");
const root = fileURLToPath(new URL("..", import.meta.url)),
  probe = path.join(root, "tests", "fixtures", "reader-probe.ts");
const seen = await new Promise<any>(res =>
  fork(probe, [secret], { env: {}, execArgv: ["--permission", `--allow-fs-read=${root}`] }).on("message", res),
);
fs.rmSync(dir, { recursive: true });
check(
  "under the reader's permissions, no file outside the project opens, nothing is written, and no program starts",
  seen.read === false && seen.write === false && seen.run === false && seen.own === true,
  JSON.stringify(seen),
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
