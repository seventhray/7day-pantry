/**
 * A household as its phones hold it (docs/ENCRYPTION.md): the server's rules over a database in memory, fed by the
 * household's log of changes in its order. Whatever is not in the log must not matter here, or phones would come to
 * differ.
 */
import * as all from "./rules.mjs";
import {
  LocalDb,
  SenderError,
  Who,
  flat,
  hash2,
  t,
  table,
  unflat,
  type Column,
  type Ctx,
  type Procedure,
  type Reducer,
  type Row,
  type Table,
  type TableDef,
  type View,
} from "./local-db.ts";
import { FIRST_CHAIN, checkLetters, codeKeys, isKey, isSecret, signed } from "./seal.ts";
import { outOf } from "./chain.ts";

const rules = all as unknown as Record<string, unknown>;
/**
 * Raised with every change to the rules that makes something come out differently: tests/home.test.ts holds a log to
 * its outcome.
 */
// 2, 2026-12-23: another device of a person's, and signing one out. 3, the same day: a store's price stays with the
// store; weight is not volume. 4: a second note joins the first. 5: an invite outlasts a new key made for a recovery
// code, and nothing else. 6, 2026-12-24: a price with no size. 7, 2026-12-23: the recipes an item is for is not
// multiplied by a weight, unless it was typed for a pound. 8: a section's icon, and lists can be deleted.
// 10: a list shared with some of the household
export const RULES = 10;
/** Every household is number 1 on its own phones. */
const HOME = 1n,
  READER = new Who("00");
const DAY = 24 * 3600 * 1000,
  INVITE_MS = DAY,
  GRACE_MS = 3600 * 1000;
/** How long a code for another device works. */
export const DEVICE_MS = 10 * 60 * 1000;

// ---- what only the phones know: names, whose keys are whose, and which changes are done

const person = table({ name: "person" }, { account: t.string().primaryKey(), name: t.string() });
const phone = table(
  { name: "phone" },
  {
    who: t.string().primaryKey(),
    account: t.string().index("btree"),
    box: t.string(),
    sign: t.string().index("btree"),
    label: t.string(),
    at: t.u64(),
  },
);
const recovery = table(
  { name: "recovery" },
  { account: t.string().primaryKey(), box: t.string(), sign: t.string(), at: t.u64() },
);
const invite = table({ name: "invite" }, { code: t.string().primaryKey(), until: t.u64() });
/**
 * A code by which a person's device lets in another of theirs: its public half, '' once it is used or taken back. The
 * row stays until there is a new key, as the server had a box with this one.
 */
const link = table({ name: "link" }, { account: t.string().primaryKey(), sign: t.string(), until: t.u64() });
const about = table({ name: "about" }, { key: t.string().primaryKey(), value: t.string() });
/** Changes already in the state, by ID, with what became of them: a change sent or replayed twice counts once. */
const done = table(
  { name: "done" },
  { id: t.string().primaryKey(), who: t.string().index("btree"), seq: t.u64(), no: t.string() },
);
const OWN: Record<string, TableDef> = { person, phone, recovery, invite, link, about, done };
export type Phone = { who: string; account: string; box: string; sign: string; label: string; at: bigint };

const tidy = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const put = (tb: Table, pk: string, row: Row) => {
  if (tb[pk].find(row[pk])) tb[pk].update(row);
  else tb.insert(row);
};
const say = (ctx: Ctx, key: string, value: string) => {
  if (value) put(ctx.db.about, "key", { key, value });
  else ctx.db.about.key.delete(key);
};
const nameOf = (name: unknown, most: number) => {
  const n = tidy(name);
  if (!n || n.length > most) throw new SenderError(`a name is 1 to ${most} characters`);
  return n;
};
const ms = (ctx: Ctx) => ctx.timestamp.microsSinceUnixEpoch / 1000n;

/** Take phones, or whole people, off the household's list. What was locked to them is not locked to them again. */
function out(ctx: Ctx, accounts: string[], phones: string[]) {
  const drop = (p: Phone) => {
    ctx.db.phone.who.delete(p.who);
    ctx.db.member.identity.delete(new Who(p.who));
  };
  for (const a of accounts) {
    for (const p of ctx.db.phone.account.filter(a)) drop(p);
    ctx.db.recovery.account.delete(a);
    ctx.db.person.account.delete(a);
    all.leaveLists(ctx, HOME, a);
    const l = ctx.db.link.account.find(a);
    if (l) ctx.db.link.account.update({ ...l, sign: "" });
  }
  for (const w of phones) {
    const p = ctx.db.phone.who.find(w);
    if (p) drop(p);
  }
}
/** Something a key was given to is out of use: the next phone online makes a new one (keeper.ts). */
/**
 * Why there has to be a new key. Someone who left is the reason that counts: they know the invite's code, and it ends
 * with the key.
 */
const needsKey = (ctx: Ctx, why: "left" | "recovery") => {
  if (ctx.db.about.key.find("rekey")?.value !== "left") say(ctx, "rekey", why);
};

type From = { who: string; account: string };
/** Changes only an encrypted household has. */
const OWN_CHANGES: Record<string, { args: Record<string, Column>; run: (ctx: Ctx, a: any, from: From) => void }> = {
  nameHome: { args: { name: t.string() }, run: (ctx, { name }) => say(ctx, "name", nameOf(name, 40)) },
  namePerson: {
    args: { name: t.string() },
    run: (ctx, { name }, from) => put(ctx.db.person, "account", { account: from.account, name: nameOf(name, 40) }),
  },
  namePhone: {
    args: { label: t.string() },
    run: (ctx, { label }, from) => {
      ctx.db.phone.who.update({ ...ctx.db.phone.who.find(from.who), label: tidy(label).slice(0, 30) });
    },
  },
  /** The keys of this person's recovery code, or '' for none. */
  recoveryKey: {
    args: { box: t.string(), sign: t.string() },
    run: (ctx, { box, sign }, from) => {
      if (box && !(isKey(box) && isKey(sign))) throw new SenderError("a bad key");
      if (ctx.db.recovery.account.find(from.account)) needsKey(ctx, "recovery");
      if (box) put(ctx.db.recovery, "account", { account: from.account, box, sign, at: ms(ctx) });
      else ctx.db.recovery.account.delete(from.account);
    },
  },
  /** One invite at a time. The code is here for every phone of the household to show. */
  invite: {
    args: { code: t.string() },
    run: (ctx, { code }) => {
      if (!isSecret(code, "invite")) throw new SenderError("a bad code");
      if (ctx.db.invite.size) throw new SenderError("there is an invite already");
      ctx.db.invite.insert({ code, until: ms(ctx) + BigInt(INVITE_MS) });
    },
  },
  /** A code for another device of this person's, by its public half; '' takes it back. One at a time. */
  link: {
    args: { sign: t.string() },
    run: (ctx, { sign }, from) => {
      if (sign && !isKey(sign)) throw new SenderError("a bad key");
      const old = ctx.db.link.account.find(from.account);
      if (!sign && !old) return;
      put(ctx.db.link, "account", {
        account: from.account,
        sign,
        until: sign ? ms(ctx) + BigInt(DEVICE_MS) : old.until,
      });
    },
  },
  /** This device alone goes: its person has others. */
  signOut: {
    args: {},
    run: (ctx, _a, from) => {
      if (ctx.db.phone.account.filter(from.account).length < 2) throw new SenderError("this is your only device here");
      out(ctx, [], [from.who]);
      needsKey(ctx, "left");
    },
  },
  /**
   * New keys, and who is out. mark is the new key's hash: a phone takes no other for it. keep: the invite's code, when
   * the key is new only because a recovery code was used. Then the invite somebody may have been sent goes on, with its
   * own end; in every other case it ends with the key.
   */
  rekey: {
    args: {
      epoch: t.u32(),
      mark: t.string(),
      accounts: t.array(t.string()),
      phones: t.array(t.string()),
      keep: t.string().default(""),
    },
    run: (ctx, { epoch, mark, accounts, phones, keep }) => {
      if (epoch !== epochOf(ctx.db) + 1 || !isKey(mark)) throw new SenderError("a bad key");
      const stays =
        !!keep &&
        ctx.db.about.key.find("rekey")?.value === "recovery" &&
        !accounts.length &&
        !phones.length &&
        ctx.db.invite.iter()[0]?.code === keep;
      out(ctx, accounts, phones);
      if (!stays) for (const i of ctx.db.invite.iter()) ctx.db.invite.code.delete(i.code);
      for (const l of ctx.db.link.iter()) ctx.db.link.account.delete(l.account);
      say(ctx, "epoch", String(epoch));
      say(ctx, "mark", mark);
      say(ctx, "rekey", "");
    },
  },
  /** This person leaves, with their phones. */
  leave: {
    args: {},
    run: (ctx, _a, from) => {
      out(ctx, [from.account], []);
      needsKey(ctx, "left");
    },
  },
  /**
   * The secret in the calendar's address, or ''. While there is one, phones hand in the plan's days and names in words.
   */
  calendar: {
    args: { token: t.string() },
    run: (ctx, { token }) => {
      if (token && !/^[A-Za-z0-9_-]{32}$/.test(token)) throw new SenderError("a bad calendar link");
      say(ctx, "calendar", token);
    },
  },
};
const epochOf = (db: Record<string, any>) => Number(db.about.key.find("epoch")?.value ?? 1);

/**
 * A phone's first change. It is signed by the phone itself, and vouched for: by nobody in an empty household, which it
 * starts; by the invite, for a new person; by a person's recovery code, or a code from another device of theirs, for
 * them.
 */
export const TAKEN = "this person is here already";
export type Hello = {
  box: string;
  sign: string;
  account: string;
  label: string;
  name: string;
  by: "start" | "invite" | "recovery" | "device";
  proof: string;
  start?: { home: string; listUid: string; currency: string; measures: string; mark: string };
};
export const helloWords = (home: string, who: string, h: Pick<Hello, "box" | "sign" | "account" | "by">) => [
  "hello",
  home,
  h.by,
  who,
  h.account,
  h.box,
  h.sign,
];
function hello(ctx: Ctx, home: string, who: string, by: string, h: Hello) {
  if (!isKey(h.box) || !isKey(h.sign) || h.sign !== by || !/^\d{1,20}$/.test(h.account))
    throw new SenderError("a bad key");
  // A phone that lost its keys comes in again, by a recovery code or a new invite: it gets a new line in the place of
  // its old one.
  const old = ctx.db.phone.who.find(who);
  if (
    (old && !(h.by === "invite" || ((h.by === "recovery" || h.by === "device") && old.account === h.account))) ||
    ctx.db.phone.sign.filter(h.sign).length
  )
    throw new SenderError("this phone is here already");
  const vouched = (pub: string | undefined) => !!pub && signed(pub, h.proof, ...helloWords(home, who, h));
  if (h.by === "start") {
    if (ctx.db.phone.size || !h.start || !isKey(h.start.mark))
      throw new SenderError("this household has people already");
    say(ctx, "epoch", "1");
    say(ctx, "mark", h.start.mark);
    say(ctx, "name", nameOf(h.start.home, 40));
  } else if (h.by === "invite") {
    const i = ctx.db.invite.iter()[0];
    if (!i || i.until + BigInt(GRACE_MS) < ms(ctx) || !vouched(codeKeys(i.code, "invite").sign.pub))
      throw new SenderError("this invite has ended");
    if (ctx.db.person.account.find(h.account)) throw new SenderError(TAKEN);
  } else if (h.by === "device") {
    const l = ctx.db.link.account.find(h.account);
    if (!l || l.until + BigInt(GRACE_MS) < ms(ctx) || !vouched(l.sign) || !ctx.db.person.account.find(h.account))
      throw new SenderError("this code has ended");
    ctx.db.link.account.update({ ...l, sign: "" }); // once
  } else {
    if (!vouched(ctx.db.recovery.account.find(h.account)?.sign)) throw new SenderError("this recovery code was used");
    ctx.db.recovery.account.delete(h.account);
    needsKey(ctx, "recovery");
  }
  if (h.by === "start" || h.by === "invite")
    put(ctx.db.person, "account", { account: h.account, name: nameOf(h.name, 40) });
  if (old) ctx.db.phone.who.delete(who);
  ctx.db.phone.insert({
    who,
    account: h.account,
    box: h.box,
    sign: h.sign,
    label: tidy(h.label).slice(0, 30),
    at: ms(ctx),
  });
}

// ---- the household's own changes

/**
 * What the module lets a household change: all it takes with a change ID, and two without. Accounts, joining and roles
 * are the server's.
 */
export const HOUSEHOLD_CHANGES: ReadonlySet<string> = new Set([
  ...Object.entries(rules)
    .filter(([, r]) => (r as Reducer)?.made === "reducer" && "changeId" in (r as Reducer).args)
    .map(([n]) => n),
  "setRegion",
  "seedDefaults",
]);
export const ONLY_HERE: ReadonlySet<string> = new Set([...Object.keys(OWN_CHANGES), "hello"]);

/** A change as its phone signed it: what to do, how far the phone was, and what it had there. */
export type Said = {
  v: number;
  r: string;
  a: Record<string, unknown>;
  at: number;
  chain: string;
  digest: string;
  /** The change's own ID, where it is not the log's: sent once more after it had counted for nothing. */ i?: string;
};
export type Change = {
  seq: number;
  id: string;
  /** The server's word for who sent it: only a hello is held to it. */ who: string;
  epoch: number;
  time: number;
  chain: string;
  /** The server's word that this is a new key, and who went for it (outOf). */ out?: string;
  /** null: it did not open. by: the key that signed it. */ said: (Said & { by: string }) | null;
};
/**
 * refused: the rules did not want it. void: it counts for nothing, on every phone alike. again: it was applied before.
 */
export type Outcome = {
  refused?: string;
  void?: "unreadable" | "old key" | "stranger" | "stale" | "unknown";
  again?: true;
  /** The rules broke, not the change. */ fault?: string;
  /** Whose change it was. */ who?: string;
};
/** This build is older than the household's: it has to be started again before it can go on. */
export class NewerRules extends Error {
  override name = "NewerRules";
}

/** JSON's plain numbers and lists as the rules take them. */
function taken(c: Column, v: unknown): unknown {
  if (c.kind === "bigint") {
    if (!(typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && /^\d{1,20}$/.test(v)))
      throw new SenderError("a bad change");
    return BigInt(typeof v === "number" ? Math.max(0, Math.trunc(v)) : (v as string));
  }
  if (c.kind === "array") {
    if (!Array.isArray(v)) throw new SenderError("a bad change");
    return v.map(x => taken(c.of!, x));
  }
  if (c.kind === "object" && c.fields) {
    if (!v || typeof v !== "object") throw new SenderError("a bad change");
    return Object.fromEntries(Object.entries(c.fields).map(([k, f]) => [k, taken(f, (v as Row)[k])]));
  }
  if (typeof v !== (c.kind === "bool" ? "boolean" : c.kind) || (typeof v === "number" && !Number.isFinite(v)))
    throw new SenderError("a bad change");
  return v;
}

// ---- snapshots: the state in pieces, each only sent again when something in it changed

/**
 * Big tables in many pieces, by a hash of the key, or by running number where rows only ever come at the end. The rest
 * is one piece.
 */
const SPLIT: Record<string, number | "run"> = {
  recipe: 64,
  known_item: 16,
  store_price: 16,
  receipt_name: 8,
  purchase: "run",
  purchase_detail: "run",
};
const pieceOf = (def: TableDef, r: Row): string => {
  const how = SPLIT[def.name],
    k = r[def.pk];
  return how === undefined
    ? "small"
    : how === "run"
      ? `${def.name}:${(Number(k as bigint) / 500) | 0}`
      : `${def.name}:${hash2(String(k?.toHexString?.() ?? k))[0] % how}`;
};
type Piece = Record<string, { cols: string[]; rows: unknown[][] }>;
export type Manifest = {
  rules: number;
  seq: number;
  time: number;
  chain: string;
  digest: string;
  next: Record<string, string>;
  /** Each piece's hash. */ pieces: Record<string, string>;
  /**
   * The log's hash at the numbers before, one after the other: where two logs of one household went apart can be told
   * by them.
   */
  past?: {
    from: number;
    chains: string;
  };
};

/** How far back a change may refer, and a phone can compare. */
export const REACH = 500;
const DONE_EACH = 8,
  NOT_KNOWN = "0".repeat(64);

export class Home {
  readonly db: LocalDb;
  readonly id: string;
  seq = 0;
  time = 0;
  chain = FIRST_CHAIN;
  private past = new Map<number, { digest: string; chain: string }>();
  private pieces = new Map<string, Map<string, Set<Row>>>();
  // pieces as last written, until something in them changes
  private written = new Map<string, { text: string; hash: string }>();

  /** id: the household's public ID. */
  constructor(id: string) {
    this.id = id;
    this.db = new LocalDb({ ...all.tables, ...OWN });
    const count = this.db.count.bind(this.db);
    // Which rows are in which piece is kept as they come and go, so writing one goes through its rows alone.
    this.db.count = (tb, r, by) => {
      count(tb, r, by);
      const p = pieceOf(tb.def, r);
      let m = this.pieces.get(p);
      if (!m) this.pieces.set(p, (m = new Map()));
      let s = m.get(tb.def.name);
      if (!s) m.set(tb.def.name, (s = new Set()));
      if (by > 0) s.add(r);
      else {
        s.delete(r);
        if (!s.size) m.delete(tb.def.name);
        if (!m.size) this.pieces.delete(p);
      }
      this.written.delete(p);
    };
    this.db.tables.member!.insert({
      identity: READER,
      householdId: HOME,
      name: "",
      joinedAt: this.db.context(READER, 0).timestamp,
    });
    this.remember();
  }
  private remember() {
    this.past.set(this.seq, { digest: this.db.digest, chain: this.chain });
    this.past.delete(this.seq - REACH - 100);
  }
  get digest() {
    return this.db.digest;
  }
  /** What it was at an earlier number, as far back as it knows. */
  at(seq: number) {
    return this.past.get(seq);
  }
  get epoch() {
    return epochOf(this.db.tables);
  }

  /** The next change in the log. What it can't do, it does on no phone. */
  apply(c: Change): Outcome {
    if (c.seq !== this.seq + 1) throw new Error(`change ${c.seq} after ${this.seq}`);
    if (c.said && c.said.v > RULES) throw new NewerRules();
    const o = this.run(c);
    this.seq = c.seq;
    this.time = c.time;
    this.chain = c.chain;
    this.remember();
    return o;
  }
  /**
   * One that belongs to a log the server lost, or that this one replaced: taken in on top (keeper.ts, "a server gone
   * back").
   */
  absorb(c: Change): Outcome {
    const o = this.run({ ...c, seq: this.seq, epoch: this.epoch }, true);
    this.remember();
    return o;
  }

  /** The start of a new log, in the place of one the server lost part of. */
  renew(n: { seq: number; time: number; chain: string; epoch: number; mark: string }) {
    const ctx = this.db.context(READER, n.time);
    this.db.whole(() => {
      say(ctx, "epoch", String(n.epoch));
      say(ctx, "mark", n.mark);
      say(ctx, "rekey", "");
      for (const i of ctx.db.invite.iter()) ctx.db.invite.code.delete(i.code);
      for (const l of ctx.db.link.iter()) ctx.db.link.account.delete(l.account);
    });
    this.seq = n.seq;
    this.time = n.time;
    this.chain = n.chain;
    this.remember(); // what came before stays known: it is this log's past now
  }

  private run({ seq, id: sent, who, epoch, time, said, out }: Change, late = false): Outcome {
    const db = this.db.tables,
      id = said?.i && /^[A-Za-z0-9_-]{8,64}$/.test(said.i) ? said.i : sent;
    if (epoch !== this.epoch) return { void: "old key" };
    if (!said) return { void: "unreadable" };
    if (!late && (said.at >= seq || said.at < seq - REACH)) return { void: "stale" };
    const mine: Phone | undefined = db.phone!.sign.filter(said.by)[0];
    if (!mine && said.r !== "hello") return { void: "stranger" };
    const from: From = mine ? { who: mine.who, account: mine.account } : { who, account: "" };
    // New keys are for the list of phones their maker saw: with anything in between, it has to look again.
    if (said.r === "rekey" && said.at !== seq - 1) return { void: "stale" };
    // Who may take whom out is for the server to say: it can't look into a change, so one that came as an ordinary one
    // is none.
    if (said.r === "rekey" && out !== outOf((said.a.accounts ?? []) as string[], (said.a.phones ?? []) as string[]))
      return { void: "unknown" };
    const known = db.done!.id.find(id);
    if (known) return { again: true, who: from.who, ...(known.no ? { refused: known.no } : {}) };
    const own = Object.hasOwn(OWN_CHANGES, said.r) ? OWN_CHANGES[said.r] : undefined,
      rule = HOUSEHOLD_CHANGES.has(said.r) ? (rules[said.r] as Reducer) : undefined;
    const sender = new Who(from.who),
      ctx = this.db.context(sender, time);
    let o: Outcome = { who: from.who },
      wrong = "";
    // What time alone does, first and by itself: bought items leave after a day. A fault in it must not refuse what
    // someone did.
    if (mine)
      try {
        this.db.whole(() => all.ping.run(this.db.context(READER, time), {}));
      } catch (e) {
        wrong = `at the hour: ${e instanceof Error ? e.message : e}`;
      }
    try {
      this.db.whole(() => {
        const asked = said.r === "hello" ? (said.a as unknown as Hello) : null;
        if (!asked && !own && !rule) throw new SenderError("this change is not known");
        if (asked) {
          hello(ctx, this.id, who, said.by, asked);
          from.account = asked.account;
        }
        // The sender, by the name it has now.
        const name = db.person!.account.find(from.account)?.name ?? "",
          m = ctx.db.member.identity.find(sender);
        if (!m) ctx.db.member.insert({ identity: sender, householdId: HOME, name, joinedAt: ctx.timestamp });
        else if (m.name !== name) ctx.db.member.identity.update({ ...m, name });
        if (asked?.start) {
          (rules.addList as Reducer).run(ctx, {
            changeId: id,
            clientAt: ms(ctx),
            listUid: asked.start.listUid,
            name: "Groceries",
          });
          (rules.seedDefaults as Reducer).run(ctx, {});
          (rules.setRegion as Reducer).run(ctx, { currency: asked.start.currency, measures: asked.start.measures });
        }
        if (asked) return;
        const args = Object.fromEntries(
          Object.entries(own?.args ?? rule!.args).map(([k, c]) => [
            k,
            own && said.a[k] === undefined && c.hasFallback ? c.fallback : taken(c, said.a[k]),
          ]),
        );
        if (own) own.run(ctx, args, from);
        else rule!.run(ctx, args);
      });
    } catch (e) {
      if (e instanceof NewerRules) throw e;
      const sent = (e as Error)?.name === "SenderError";
      o = {
        ...o,
        refused: sent ? (e as Error).message : "the app could not do that",
        ...(sent ? {} : { fault: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }),
      };
    }
    if (wrong && !o.fault) o.fault = wrong;
    // Known from now on: for as long as the log could bring it again, and each phone's last few for good, as it may ask
    // after them much later.
    db.done!.insert({ id, who: from.who, seq: BigInt(seq), no: o.refused ?? "" });
    if (seq % 50 === 0) {
      const each = new Map<string, number>();
      for (const d of db.done!.iter().sort((a, b) => Number(b.seq - a.seq))) {
        const n = each.get(d.who) ?? 0;
        each.set(d.who, n + 1);
        if (n >= DONE_EACH && Number(d.seq) < seq - REACH) db.done!.id.delete(d.id);
      }
    }
    return o;
  }
  /** What became of a change: undefined when it is not known here. */
  settled(id: string): { refused?: string } | undefined {
    const d = this.db.tables.done!.id.find(id);
    return d ? (d.no ? { refused: d.no } : {}) : undefined;
  }

  // ---- who is here

  phones(): Phone[] {
    return this.db.tables.phone!.iter() as Phone[];
  }
  people(): { account: string; name: string }[] {
    return this.db.tables.person!.iter() as { account: string; name: string }[];
  }
  recoveries(): { account: string; box: string; at: bigint }[] {
    return this.db.tables.recovery!.iter() as { account: string; box: string; at: bigint }[];
  }
  say(key: "name" | "mark" | "rekey" | "calendar"): string {
    return this.db.tables.about!.key.find(key)?.value ?? "";
  }
  invite(): { code: string; until: number } | null {
    const i = this.db.tables.invite!.iter()[0];
    return i ? { code: i.code, until: Number(i.until) } : null;
  }
  /** Codes for other devices, with those used or taken back: sign ''. */
  links(): { account: string; sign: string; until: number }[] {
    return this.db.tables.link!.iter().map(l => ({ account: l.account, sign: l.sign, until: Number(l.until) }));
  }
  /**
   * Twelve letters that are the same on two phones with the same list of phones and the same key. The tests compare
   * them; the app doesn't show them.
   */
  check() {
    return checkLetters(
      this.id,
      this.epoch,
      this.say("mark"),
      ...this.phones().flatMap(p => [p.who, p.account, p.box, p.sign]),
    );
  }

  // ---- what the screens read

  /** Without what is not this member's: lists the others keep to themselves. */
  onlyFor(account: string) {
    const ctx = this.db.context(READER, this.time);
    this.db.whole(() => {
      for (const p of this.people()) if (p.account !== account) all.leaveLists(ctx, HOME, p.account);
    });
  }
  /** A view of the module, as this member sees it: my_items, my_stores. */
  view(name: string, account = ""): Row[] {
    const v = views.get(name);
    if (!v) throw new Error(`no view ${name}`);
    return v.run({ ...this.db.context(READER, Date.now()), viewer: account });
  }
  call(name: "recipeTexts" | "itemHistory", args: Record<string, unknown>, account = ""): Row[] {
    const ctx = { ...this.db.context(READER, Date.now()), viewer: account };
    return (rules[name] as Procedure).run(ctx, args) as Row[];
  }

  // ---- to and from pieces

  /**
   * Every piece by its name, and what holds them together. A piece's hash says whether it changed since it was last
   * sent.
   */
  manifest(): Manifest {
    return {
      rules: RULES,
      seq: this.seq,
      time: this.time,
      chain: this.chain,
      digest: this.db.digest,
      next: Object.fromEntries(
        Object.values(this.db.tables)
          .filter(x => x.next > 1n)
          .map(x => [x.def.name, String(x.next)]),
      ),
      pieces: Object.fromEntries([...this.pieces.keys()].sort().map(p => [p, this.piece(p).hash])),
      past: this.chains(),
    };
  }
  /** (There are gaps, where a log that replaced another went on past both their numbers.) */
  private chains() {
    const from = this.since;
    return {
      from,
      chains: Array.from({ length: this.seq - from + 1 }, (_, i) => this.past.get(from + i)?.chain || NOT_KNOWN).join(
        "",
      ),
    };
  }
  /** The first number it knows the log's hash at. */
  get since() {
    let first = this.seq;
    for (const [n, p] of this.past) if (n < first && p.chain) first = n;
    return first;
  }
  piece(name: string): { text: string; hash: string } {
    let w = this.written.get(name);
    if (w) return w;
    const made: Piece = {};
    for (const [tb, rows] of [...(this.pieces.get(name) ?? [])].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const x = byName(this.db, tb)!,
        key = (r: Row) => {
          const k = r[x.def.pk];
          return k?.toHexString?.() ?? k;
        };
      made[tb] = {
        cols: Object.keys(x.def.cols),
        rows: [...rows]
          .sort((a, b) => {
            const p = key(a),
              q = key(b);
            return p < q ? -1 : p > q ? 1 : 0;
          })
          .map(r => x.written(r)),
      };
    }
    const text = JSON.stringify(made);
    this.written.set(
      name,
      (w = {
        text,
        hash: hash2(text)
          .map(n => n.toString(16).padStart(8, "0"))
          .join(""),
      }),
    );
    return w;
  }
  static from(id: string, m: Manifest, piece: (name: string) => string): Home {
    if (m.rules > RULES) throw new NewerRules();
    const h = new Home(id),
      db = h.db.tables;
    db.member!.identity.delete(READER); // the snapshot has that row too
    for (const name of Object.keys(m.pieces))
      for (const [tb, { cols, rows }] of Object.entries(JSON.parse(piece(name)) as Piece))
        byName(h.db, tb)?.load(cols, rows, "1");
    for (const x of Object.values(db)) if (m.next[x.def.name]) x.next = BigInt(m.next[x.def.name]!);
    h.seq = m.seq;
    h.time = m.time;
    h.chain = m.chain;
    h.past.clear();
    // (Their digests are not known any more: "" is compared with nothing.)
    if (m.past && m.past.chains.length % 64 === 0)
      for (let i = 0; i * 64 < m.past.chains.length; i++) {
        const chain = m.past.chains.slice(i * 64, i * 64 + 64);
        if (chain !== NOT_KNOWN) h.past.set(m.past.from + i, { digest: "", chain });
      }
    h.remember();
    if (m.rules === RULES && h.digest !== m.digest) throw new Error("the snapshot is damaged");
    return h;
  }

  /**
   * A household's readable rows, as the server hands them over when it moves (docs, "Moving a household over"): by the
   * module's name of the table. Its number becomes 1, also where it is part of a key.
   */
  static moved(
    id: string,
    rows: Record<string, Row[]>,
    from: {
      number: string;
      name: string;
      mark: string;
      calendar: string;
      people: { account: string; name: string }[];
      phones: Omit<Phone, "at">[];
      done: { id: string; who: string }[];
    },
  ): Home {
    const h = new Home(id),
      db = h.db.tables;
    h.db.whole(() => {
      for (const [key, list] of Object.entries(rows)) {
        const x = db[key];
        if (!x) throw new Error(`no table ${key}`);
        for (const r of list)
          x.insert({
            ...r,
            ...("householdId" in r ? { householdId: HOME } : {}),
            ...("hk" in r ? { hk: String(r.hk).replace(new RegExp(`^${from.number}:`), `${HOME}:`) } : {}),
          });
      }
      for (const p of from.people) db.person!.insert(p);
      for (const p of from.phones) db.phone!.insert({ ...p, at: 0n });
      for (const d of from.done) db.done!.insert({ ...d, seq: 0n, no: "" });
      const ctx = h.db.context(READER, 0);
      for (const [k, v] of [
        ["name", from.name || "Home"],
        ["epoch", "1"],
        ["mark", from.mark],
        ["calendar", from.calendar],
      ] as const)
        say(ctx, k, v);
    });
    h.past.clear();
    h.remember();
    return h;
  }
}
const views = new Map(
  Object.values(rules)
    .filter((x): x is View => (x as View)?.made === "view")
    .map(v => [v.name, v]),
);
const byName = (db: LocalDb, name: string) => Object.values(db.tables).find(x => x.def.name === name);
/** A row of the module's table by its columns, as JSON takes it, and back. */
export const flatRow = (def: TableDef, r: Row) =>
  Object.fromEntries(Object.entries(def.cols).map(([k, c]) => [k, flat(c, r[k])]));
export const unflatRow = (def: TableDef, r: Row) =>
  Object.fromEntries(
    Object.entries(def.cols)
      .filter(([k]) => r[k] !== undefined)
      .map(([k, c]) => [k, unflat(c, r[k])]),
  );
export const tableDefs = all.tables;
