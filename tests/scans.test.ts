// A confirmed receipt stays on the phone until the server has all it made (web/src/scans.ts).
import type { ScanDisk } from "../web/src/scans.ts";
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${detail}`}`);
};
Object.assign(globalThis, {
  document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} },
  addEventListener() {},
  removeEventListener() {},
});
const asked: boolean[] = [];
const { keepScans } = await import("../web/src/scans.ts"),
  tick = () => new Promise(r => setTimeout(r, 30));
const kept = new Map<string, any>(),
  waiting = new Set<string>();
let outboxRead = true,
  reads: () => any = () => "off";
let locked = false,
  names: string[] | null = null;
const sent: { type: string; body: any; url: string }[] = [];
let answer: () => any = () => new Response("{}", { status: 503 });
globalThis.fetch = (async (u: any, o: any = {}) => {
  if (o.method === "POST") sent.push({ type: o.headers["content-type"], body: o.body, url: String(u) });
  return answer();
}) as any;
const disk: ScanDisk = {
  scans: async () => [...kept.values()].map(s => structuredClone(s)),
  photo: async () => new ArrayBuffer(8),
  saveScan: async s => {
    kept.set(s.id, structuredClone(s));
  },
  dropScan: async id => {
    kept.delete(id);
  },
};
const open = () =>
  keepScans({
    disk,
    name: `t${Math.random()}`,
    token: () => "",
    household: () => "1",
    sealed: () => locked,
    currency: () => "USD",
    namesFor: () => names,
    broke: e => console.log("broke", e),
    phone: async (_p, _s, now) => {
      asked.push(!!now);
      return reads();
    },
    compose: (raw, _c, said) => ({
      receipt: { lines: raw.lines.map(l => ({ ...l, name: said[l.text]?.name ?? l.text })) } as any,
      open: raw.lines.filter(l => !said[l.text] && l.text !== "KNOWN"),
    }),
    waiting: id => !outboxRead || waiting.has(id),
    changed() {},
  });
const op = (id: string) => ({ reducer: "putOffer", args: { changeId: id, name: "Leeks" } }),
  row = (id: string) => ({
    id,
    at: Date.now(),
    household: "1",
    listUid: "l",
    job: "",
    tries: 1,
    receipt: { lines: [] },
    whole: true,
    error: "",
    review: { storeUid: "s", drafts: [] },
  });
kept.set("a", row("a"));
let s = open();
s.start();
await tick();
check("a receipt under review is there", s.all().length === 1);
waiting.add("c1");
waiting.add("c2");
s.confirm("a", ["c1", "c2"]);
await tick();
check("confirmed, it is kept while its changes wait", s.all()[0]?.applied?.length === 2 && !!kept.get("a")?.applied);
outboxRead = false;
s = open();
s.start();
await tick();
check("…after the app was closed too, and before the waiting changes are read", s.all().length === 1);
outboxRead = true;
waiting.delete("c1");
s.all();
await tick();
check("…and while one of them does", s.all().length === 1);
s.refused(op("other"), "no");
check("a refusal of something else is not its", !s.all()[0]!.refused?.length);
s.refused(op("c2"), "too many offers");
waiting.delete("c2");
s.all();
await tick();
check(
  "a refused change keeps the receipt, with what it was and why",
  s.all()[0]?.refused?.[0]?.why === "too many offers" &&
    kept.get("a").refused[0].op.args.name === "Leeks" &&
    kept.get("a").review.storeUid === "s",
);
waiting.add("c3");
s.confirm("a", ["c3"]);
check("sent again, it waits again", !s.all()[0]!.refused!.length);
waiting.delete("c3");
s.all();
await tick();
check("once the server has everything, it is gone", !s.all().length && !kept.size);
// Read on the phone (as much on the device as possible)
const until = async (f: () => boolean) => {
  for (let i = 0; i < 150 && !f(); i++) await tick();
  return f();
};
reads = () => ({
  raw: {
    lines: [
      { text: "KNOWN", code: "" },
      { text: "NEW ONE", code: "4011" },
    ],
  },
  currency: "USD",
  ms: 1200,
});
answer = () => {
  throw new TypeError("no signal");
};
s = open();
s.start();
await s.add("b", "l", new ArrayBuffer(8));
const b = () => s.all().find(x => x.id === "b");
check(
  "the phone's own reading is there with no signal, waiting only for names",
  (await until(() => b()?.waits === "signal")) && b()!.receipt!.lines.length === 2 && !b()!.whole && b()!.ms === 1200,
);
check(
  "…the server was sent the unknown line's words and number, and nothing else",
  sent.length > 0 &&
    sent.every(
      x => x.type === "application/json" && x.body === JSON.stringify({ lines: [{ text: "NEW ONE", code: "4011" }] }),
    ),
  JSON.stringify(sent),
);
s.drop("b");
await tick();
let step = 0;
sent.length = 0;
answer = () =>
  step++ === 0
    ? new Response(JSON.stringify({ job: "j" }), { status: 202 })
    : new Response(
        JSON.stringify({ state: "done", receipt: { names: { "NEW ONE": { name: "Bananas", item: "Bananas" } } } }),
      );
await s.add("c", "l", new ArrayBuffer(8));
const c = () => s.all().find(x => x.id === "c");
check(
  "the names it answers go to their lines",
  (await until(() => !!c()?.whole)) &&
    c()!
      .receipt!.lines.map((l: any) => l.name)
      .join() === "KNOWN,Bananas",
  JSON.stringify(c()?.receipt),
);
reads = () => ({ raw: { lines: [{ text: "KNOWN", code: "" }] }, currency: "USD", ms: 900 });
sent.length = 0;
await s.add("d", "l", new ArrayBuffer(8));
check(
  "a receipt of known lines asks the server nothing",
  (await until(() => !!s.all().find(x => x.id === "d")?.whole)) && !sent.length,
  JSON.stringify(sent),
);
reads = () => "slow";
answer = () => new Response(JSON.stringify({ job: "k" }), { status: 202 });
sent.length = 0;
await s.add("e", "l", new ArrayBuffer(8));
check(
  "a phone that can't leaves the photo to the server, and says why",
  (await until(() => sent.length > 0)) &&
    sent[0]!.type === "image/jpeg" &&
    s.all().find(x => x.id === "e")?.byServer === "slow",
);
s.drop("e");
// An encrypted household (docs/ENCRYPTION.md): nothing of a receipt is sent unasked
locked = true;
names = null;
sent.length = 0;
const of = (id: string) => s.all().find(x => x.id === id);
reads = () => ({
  raw: {
    lines: [
      { text: "KNOWN", code: "" },
      { text: "NEW ONE", code: "4011" },
    ],
  },
  currency: "USD",
  ms: 900,
});
await s.add("f", "l", new ArrayBuffer(8));
check(
  "encrypted: with naming off, unknown lines keep their words and nothing is sent",
  (await until(() => !!of("f")?.whole)) &&
    !sent.length &&
    of("f")!
      .receipt!.lines.map((l: any) => l.name)
      .join() === "KNOWN,NEW ONE",
  JSON.stringify(sent),
);
names = ["Bananas"];
step = 0;
answer = () =>
  step++ === 0
    ? new Response(JSON.stringify({ job: "j2" }), { status: 202 })
    : new Response(
        JSON.stringify({ state: "done", receipt: { names: { "NEW ONE": { name: "Bananas", item: "Bananas" } } } }),
      );
await s.add("g", "l", new ArrayBuffer(8));
check(
  "…with it on, the line's words and the items it may be are",
  (await until(() => !!of("g")?.whole)) &&
    sent.length === 1 &&
    sent[0]!.body === JSON.stringify({ lines: [{ text: "NEW ONE", code: "4011" }], names: ["Bananas"] }),
  JSON.stringify(sent),
);
for (const why of ["slow", "failed", "nothing"]) {
  reads = () => why;
  sent.length = 0;
  await s.add(`h-${why}`, "l", new ArrayBuffer(8));
  check(
    `…a photo the phone can't read (${why}) waits for a yes, and goes nowhere`,
    (await until(() => !!of(`h-${why}`)?.asks)) &&
      (await tick(), await tick(), !sent.length) &&
      of(`h-${why}`)!.waits !== "turn",
  );
}
s = open();
s.start();
await tick();
await tick();
check("…also after the app is opened again", !!of("h-slow")?.asks && !sent.length);
step = 0;
answer = () =>
  step++ === 0
    ? new Response(JSON.stringify({ job: "j3" }), { status: 202 })
    : new Response(
        JSON.stringify({ state: "done", receipt: { raw: { lines: [{ text: "KNOWN", code: "" }] }, currency: "EUR" } }),
      );
s.allow("h-slow");
check(
  "…a yes sends that one alone, for its rows only",
  (await until(() => !!of("h-slow")?.whole)) &&
    sent.length === 1 &&
    sent[0]!.type === "image/jpeg" &&
    sent[0]!.url.endsWith("?rows=1") &&
    of("h-slow")!.currency === "EUR" &&
    of("h-slow")!.receipt!.lines.length === 1,
  JSON.stringify([sent, of("h-slow")]),
);
check("…and the others still wait", !!of("h-failed")?.asks && !!of("h-nothing")?.asks);
reads = () => "paused";
asked.length = 0;
sent.length = 0;
await s.add("r", "l", new ArrayBuffer(8));
await until(() => !!of("r")?.asks);
reads = () => ({ raw: { lines: [{ text: "KNOWN", code: "" }] }, currency: "USD", ms: 9 });
s.retry("r");
check(
  "asked to try again, the phone reads it, and nothing is sent",
  (await until(() => !!of("r")?.receipt)) && asked.join() === "false,true" && !sent.length,
  `${asked} ${sent.length}`,
);
s.drop("r");
sent.length = 0;
kept.set("older", { ...row("older"), tries: 0, receipt: null, whole: false, review: null, byServer: "fetching" });
s = open();
s.start();
check(
  "a scan saved by an older version, on its way to the server without a yes, asks for one now",
  (await until(() => !!of("older")?.asks)) && (await tick(), await tick(), !sent.length),
  JSON.stringify(sent),
);
s.drop("older");
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
