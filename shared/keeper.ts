/**
 * Keeps this phone's encrypted household in step with the others (docs/ENCRYPTION.md): takes the log in, checks it,
 * opens it and applies it; locks and sends this phone's changes; makes snapshots and new keys when it is time. Knows
 * nothing of screens, browsers or storage.
 */
import { FILLING, NO_ROOM } from "./room.ts";
import {
  HOUSEHOLD_CHANGES,
  Home,
  TAKEN,
  NewerRules,
  REACH,
  RULES,
  helloWords,
  tableDefs,
  unflatRow,
  type Change,
  type Phone,
  type Hello,
  type Manifest,
  type Outcome,
  type Said,
} from "./home.ts";
import {
  anchorOf,
  chainOf,
  codeKeys,
  follow,
  halfOf,
  hashBox,
  hex,
  isKey,
  lookupOf,
  markOf,
  newKeys,
  newRing,
  newSecret,
  nextRing,
  openAnchor,
  openFrom,
  openInvite,
  openWith,
  random,
  sealAnchor,
  sealFor,
  sealInvite,
  sealPiece,
  sealTo,
  sign,
  signed,
  since,
  snapshotName,
  unhex,
  type Keys,
  type Lets,
  type Ring,
} from "./seal.ts";
import { V, bound, hashOf } from "./chain.ts";

// ---- what it needs from outside

export type HomeRow = {
  householdId: bigint;
  pub: string;
  log: string;
  rules: number;
  epoch: number;
  seq: number;
  time: number;
  chain: string;
  snap: number;
  manifest: string;
  first: number;
  bytes: number;
  snapEpoch: number;
};
export type ChangeRow = {
  seq: number;
  id: string;
  who: string;
  epoch: number;
  time: number;
  chain: string;
  box: Uint8Array;
  out: string;
};
/** A connection: the server's rows for this phone, and its calls. Errors come as they are said. */
export type Wire = {
  who: string;
  account(): string;
  roster(): string[];
  home(): HomeRow | null;
  tail(): ChangeRow[];
  key(): { epoch: number; box: Uint8Array } | null;
  inviteUntil(): number;
  call(reducer: string, args: Record<string, unknown>): Promise<void>;
  ask(procedure: string, args: Record<string, unknown>): Promise<any>;
};
/** What a phone holds of its household between visits. */
export type Me = {
  home: string;
  keys: Keys;
  ring: Ring;
  log: string;
  /** Logs that were replaced: never gone back to. */ logs: string[];
  /** The phone's first change, until the others have it. */ hello?: {
    name: string;
    label: string;
    by: Hello["by"];
    code?: string;
    start?: Omit<NonNullable<Hello["start"]>, "mark">;
  };
  /** No state older than this is taken: how far the inviter was. */ least?: number;
  /**
   * The snapshot the inviter vouched for, should it be locked with a key from before the invite's (seal.ts,
   * snapshotName).
   */
  base?: string;
  /** The server has this household encrypted: from here on nothing of it is sent in words, whatever the server says. */
  sure?: true;
  /** The invite this device made, or whose box it has seen on the server (Keeper.vet). */ vetted?: string;
  /** The recovery code this device signed in with, until it works again (Keeper.renew). */ code?: string;
  /**
   * The household this one is being put back as (Keeper.again), or, with a hello, the one this phone is going over to
   * (switchTo): its keys are here before the server hears of it.
   */
  next?: Pick<Me, "home" | "keys" | "ring" | "log" | "logs" | "hello" | "least" | "base"> & {
    /** Asked for, and not known yet whether it happened. */ open?: boolean;
  };
};
/** Whether the server did it is not known: only its own lists tell, on a new connection. */
export class Undecided extends Error {}
/**
 * The server refused, or never got the call. Anything else that goes wrong with one may have happened (spacetimedb,
 * lib/errors.ts).
 */
const notDone = (e: unknown) => /^(?:SenderError|InternalError|DisconnectedError)$/.test(String((e as Error)?.name));
/** A change the household's log lost: it is sent again. mine: this phone's own. */
export type Lost = { id: string; r: string; a: Record<string, unknown>; mine: boolean };
export type Saved = {
  me: Me;
  copy: { manifest: Manifest; pieces: Map<string, string> } | null;
  /** Since the copy. */ changes: Change[];
  lost?: Lost[];
};
/** How many of the last changes are kept beside the copy, for a server that lost them. */
export const KEEP_LAST = REACH;
/** Storage. Each call is all or nothing. A copy older than the one there is not written: two tabs share it. */
export type Store = {
  load(): Promise<Saved | null>;
  me(me: Me): Promise<void>;
  changes(list: Change[]): Promise<void>;
  /** The last KEEP_LAST changes in the order they came, whichever log they are of. */ recent(): Promise<Change[]>;
  lost(list: Lost[]): Promise<void>;
  /**
   * whole: nothing of before stays, the changes since the last copy included. more: written with it, in the same step.
   */
  copy(m: Manifest, changed: Map<string, string>, whole: boolean, more?: { me?: Me; lost?: Lost[] }): Promise<void>;
  /** Nothing stays, but for what is given: the start of another household. */ clear(me?: Me): Promise<void>;
};

export type Standing =
  | "starting"
  | "current"
  | "behind"
  | /** Its key has not come yet. */ "no key"
  | "old app"
  | /** This phone's clock and the server's are more than a day apart. */ "clock"
  | /** The server's word does not hold up. */ "stopped"
  | /** Not on the household's list of phones. */ "out";
export type Settled = Outcome & { id: string };
export type Events = {
  changed(): void;
  settled(list: Settled[]): void;
  /** For the person: something they should know. */ tell(
    what: "went back" | "unsure" | "back again" | "unreadable" | "split",
  ): void;
  broke(e: unknown): void;
};

const wait = (n: number) => new Promise<void>(r => setTimeout(r, n));
const id16 = () => hex(random(16));
const big = (v: number) => BigInt(v);
const has = (e: unknown, words: string) => String((e as Error)?.message ?? e).includes(words);
const NOT_LISTED = "this device is no longer in the household";
const OLD_KEY = "has a new key",
  BEHIND = "has moved on",
  OLD_APP = "newest version",
  MISSING = "a part of the snapshot is missing";
/** The server's answer to a device it does not have in the household. */
const NOT_IN = /this device is not in (?:a household yet|that household)/;
/** How long news of what others did may take to get here, on a weak signal. */
const NEWS_MS = 10_000;
/** Whole-state parts: the manifest names each piece's part. */
type Listed = Manifest & {
  epoch: number;
  parts: Record<string, { id: string; epoch: number; /** Of the part's box. */ sha: string }>;
};
type SignedList = { m: string; by: string; sig: string };

/** The module's tables with a household's words, by their names there (server/src/move.ts, MOVES). */
export const MOVED = [
  "list",
  "item",
  "knownItem",
  "store",
  "storeSite",
  "householdRegion",
  "section",
  "sectionIcon",
  "itemOption",
  "purchase",
  "itemPaid",
  "itemRecipe",
  "purchaseDetail",
  "receiptDone",
  "storePrice",
  "recipe",
  "meal",
  "receiptName",
  "alsoCalled",
  "offerPack",
  "listShare",
  "keptFor",
];

/** When a snapshot is due: after so many changes, and sooner where the household takes up a lot of its room. */
export const SNAPSHOT_AFTER = { changes: 300, filling: 20 };
const COPY_AFTER = 100,
  DAY = 24 * 3600 * 1000;

const verifiers = new Map<string, Promise<CryptoKey> | null>();
/** A signature, by the browser's own Ed25519 where it has one: a long log is checked in a moment. */
async function verified(pub: string, sig: string, ...what: (string | number)[]): Promise<boolean> {
  if (!isKey(pub) || !/^[0-9a-f]{128}$/.test(sig)) return false;
  let k = verifiers.get(pub);
  if (k === undefined)
    verifiers.set(
      pub,
      (k =
        globalThis.crypto?.subtle?.importKey("raw", unhex(pub) as BufferSource, "Ed25519", false, ["verify"]) ?? null),
    );
  if (k)
    try {
      return await crypto.subtle.verify(
        "Ed25519",
        await k,
        unhex(sig) as BufferSource,
        bound(V, ...what) as BufferSource,
      );
    } catch {
      verifiers.set(pub, null);
    }
  return signed(pub, sig, ...what);
}

export class Keeper {
  home: Home;
  me: Me;
  standing: Standing = "starting";
  why = "";
  private wire: Wire | null = null;
  private store: Store;
  private on: Events;
  private running: Promise<void> | null = null;
  private again = false;
  private copied = 0; // the number of the copy in storage
  // the server's snapshot, as far as known here
  private listed: { manifest: string; list: Listed; name: string } | null = null;
  private differs = 0;
  private healed = -1; // a number where another phone had something else; the snapshot it was settled by
  private waiters = new Map<string, ((o: Settled) => void)[]>();
  private skew = 0; // this phone's clock less the server's
  private handed = new Set<string>(); // parts the server has said it has: it may have let go of them since
  // putting the household back: the same key and log for as long as it is the same try
  private attempt: { of: string; ring: Ring; log: string } | null = null;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private gone = false;

  constructor(me: Me, home: Home, store: Store, on: Events, copied = 0) {
    this.me = me;
    this.home = home;
    this.store = store;
    this.on = on;
    this.copied = copied;
  }

  /** As it was left on this phone. */
  static async load(store: Store, on: Events): Promise<Keeper | null> {
    const s = await store.load();
    if (!s) return null;
    let home = new Home(s.me.home),
      copied = 0;
    try {
      if (s.copy) {
        const { manifest, pieces } = s.copy;
        home = Home.from(s.me.home, manifest, n => pieces.get(n) ?? "{}");
        copied = manifest.seq;
      }
    } catch (e) {
      if (e instanceof NewerRules) throw e;
      on.broke(e);
      home = new Home(s.me.home);
    }
    const k = new Keeper(s.me, home, store, on, copied);
    k.lost = s.lost ?? [];
    for (const c of s.changes.sort((a, b) => a.seq - b.seq)) if (c.seq === home.seq + 1) home.apply(c);
    return k;
  }
  private static async begin(store: Store, on: Events, me: Me) {
    await store.clear(me);
    await store.me(me);
    return new Keeper(me, new Home(me.home), store, on);
  }
  /** Start a household. The keys are on the phone before the server hears of it. */
  static async start(
    wire: Wire,
    store: Store,
    on: Events,
    h: { name: string; label: string; home: string; listUid: string; currency: string; measures: string },
  ): Promise<Keeper> {
    const ring = newRing(),
      log = id16(),
      k = await Keeper.begin(store, on, {
        home: ring.home,
        keys: newKeys(),
        ring,
        log,
        logs: [],
        hello: {
          name: h.name,
          label: h.label,
          by: "start",
          start: { home: h.home, listUid: h.listUid, currency: h.currency, measures: h.measures },
        },
      });
    await wire.call("startSealed", { home: ring.home, log, rules: RULES });
    return k;
  }
  /** Join with an invite: open its box first, so a code that is wrong or old joins nothing. */
  static async join(
    wire: Wire,
    store: Store,
    on: Events,
    h: { code: string; name: string; label: string },
  ): Promise<Keeper> {
    const { lookup, me } = await Keeper.asked(wire, h),
      k = await Keeper.begin(store, on, me);
    await wire.call("joinSealed", { lookup });
    return k;
  }
  /** What a phone holds of a household it has an invite for, before it is in. */
  private static async asked(
    wire: Wire,
    h: { code: string; name: string; label: string },
  ): Promise<{ lookup: string; me: Me }> {
    const lookup = lookupOf(h.code, "invite");
    let [row] = await wire.ask("findCode", { lookup, recovery: false });
    // The household may be changing its key this very moment: then the invite is locked anew (reopen), and there again
    // a second later.
    for (let i = 0; !row && i < 2; i++) {
      await wait(1500);
      [row] = await wire.ask("findCode", { lookup, recovery: false });
    }
    if (!row) throw new Error("this code has expired. Ask for a new one, or create one on your other device");
    const inv = openInvite(h.code, row.box);
    return {
      lookup,
      me: {
        home: inv.ring.home,
        keys: newKeys(),
        ring: inv.ring,
        log: "",
        logs: [],
        least: inv.seq,
        base: inv.base,
        hello: { name: h.name, label: h.label, by: "invite", code: h.code },
      },
    };
  }
  /**
   * Out of this household and into the one an invite is for, which the server does in one step. The new one's keys are
   * kept beside this one's first: if the answer is lost, the server's word tells which of the two it is
   * (web/src/store.ts), and goOver() goes on from there. Refused, all is as it was. last: nobody else is in this one,
   * and it ends.
   */
  async switchTo(h: { code: string; name: string; label: string }, last: boolean): Promise<void> {
    await this.upToDate();
    const w = this.wire!,
      { lookup, me } = await Keeper.asked(w, h);
    if (me.home === this.me.home) throw new Error("you are already in this household");
    this.me.next = { ...me, open: true };
    await this.keepMe();
    const leave = () =>
      last
        ? { home: this.me.home, id: id16(), rules: 0, epoch: 0, box: new Uint8Array(0) }
        : this.seal(id16(), "leave", {});
    try {
      await this.onTop(() => w.call("switchSealed", { lookup, ...leave() }) as Promise<void>);
    } catch (e) {
      if (!notDone(e)) throw new Undecided(String((e as Error)?.message ?? e));
      delete this.me.next;
      await this.keepMe();
      throw e;
    }
  }
  /** The server says it did not happen. The other keys stay, for should it say otherwise later. */
  async stayed() {
    if (this.me.next) {
      this.me.next.open = false;
      await this.keepMe();
    }
  }
  /** The server has this phone in the household it was going over to: from here on that is the one. */
  static async goOver(store: Store, on: Events, old: Keeper): Promise<Keeper> {
    const { open: _, ...me } = old.me.next!;
    old.end();
    return Keeper.begin(store, on, me);
  }
  /** All of this household, as it is here now, in another place. */
  async keepIn(store: Store): Promise<void> {
    const { m, texts } = this.taken(),
      { next: _, ...me } = this.me;
    await store.copy(m, texts, true, { me });
  }
  /** Sign in with a code from another device of this person's. */
  static async link(wire: Wire, store: Store, on: Events, h: { code: string; label: string }): Promise<Keeper> {
    const lookup = lookupOf(h.code, "device"),
      [row] = await wire.ask("findLink", { lookup });
    if (!row) throw new Error("this code has expired. Create a new one on your other device");
    const l = openInvite(h.code, row.box, "device");
    const k = await Keeper.begin(store, on, {
      home: l.ring.home,
      keys: newKeys(),
      ring: l.ring,
      log: "",
      logs: [],
      least: l.seq,
      base: l.base,
      hello: { name: "", label: h.label, by: "device", code: h.code },
    });
    await wire.call("joinLink", { lookup });
    return k;
  }
  /**
   * What a code is for and who made it, before it is used: an invite for someone new, or a code for another device of
   * theirs.
   */
  static async peek(
    wire: Wire,
    code: string,
  ): Promise<{ from: string; home: string; use: Lets; /** The household's public ID. */ pub: string } | null> {
    for (const use of ["invite", "device"] as const) {
      const lookup = lookupOf(code, use),
        [row] = await (use === "invite"
          ? wire.ask("findCode", { lookup, recovery: false })
          : wire.ask("findLink", { lookup }));
      if (row) {
        const { from, home, ring } = openInvite(code, row.box, use);
        return { from, home, use, pub: ring.home };
      }
    }
    return null;
  }
  /** The household's keys, by a recovery code. */
  private static async codeRing(wire: Wire, code: string): Promise<Ring> {
    const [row] = await wire.ask("findCode", { lookup: lookupOf(code, "recovery"), recovery: true });
    if (!row) throw new Error("this recovery code is invalid");
    // Phones that have only the code's public half made this box: it counts if its key follows from the one there was
    // when the code was made.
    const ring = follow(
      openAnchor(code, row.home, row.anchor),
      null,
      openWith(codeKeys(code, "recovery").box, "recovery", row.home, Number(row.epoch), row.box),
    );
    if (!ring) throw new Error("the server has other keys than this household's");
    return ring;
  }
  /** Sign in with a recovery code. */
  static async recover(wire: Wire, store: Store, on: Events, h: { code: string; label: string }): Promise<Keeper> {
    const lookup = lookupOf(h.code, "recovery"),
      ring = await Keeper.codeRing(wire, h.code);
    const k = await Keeper.begin(store, on, {
      home: ring.home,
      keys: newKeys(),
      ring,
      log: "",
      logs: [],
      hello: { name: "", label: h.label, by: "recovery", code: h.code },
    });
    await wire.call("recoverSealed", { lookup });
    return k;
  }

  /** The household was moved over by another phone: this one's key is in the box for it. null: it has none. */
  static async adopt(wire: Wire, store: Store, on: Events, keys: Keys): Promise<Keeper | null> {
    const h = wire.home(),
      k = wire.key();
    if (!h || !k) return null;
    let ring;
    try {
      ring = openWith(keys.box, "phone", h.pub, k.epoch, k.box);
    } catch {
      return null;
    }
    return Keeper.begin(store, on, { home: h.pub, keys, ring, log: "", logs: [] });
  }
  /**
   * Encrypt a household that is still readable (docs, "Moving a household over"). alike: says what is not the same on
   * this phone as on the server, before anything is given up; '' lets it go on. Until the last call the household is as
   * it was.
   */
  static async move(
    wire: Wire,
    store: Store,
    on: Events,
    o: {
      keys: Keys;
      number: string;
      name: string;
      calendar: string;
      people: { account: string; name: string }[];
      phones: Omit<Phone, "at">[];
      alike(home: Home): string;
      progress(share: number): void;
    },
  ): Promise<Keeper> {
    await wire.call("beginMove", { on: true, more: false });
    try {
      const rows: Record<string, Record<string, unknown>[]> = {},
        tables = [...MOVED, "itemAlias", "done"];
      let step = 0;
      for (const table of tables) {
        const list: Record<string, unknown>[] = (rows[table] = []);
        for (;;) {
          const got = (await wire.ask("moveRows", { table, from: list.length })) as string[];
          if (!got.length) break;
          for (const t of got) {
            const r = JSON.parse(t);
            list.push(table === "done" ? r : unflatRow(tableDefs[table]!, r));
          }
          if (table === "itemAlias" || table === "done") break;
        }
        o.progress((++step / tables.length) * 0.4);
      }
      const ring = newRing(),
        log = id16(),
        { done, ...words } = rows,
        home = Home.moved(ring.home, words, {
          number: o.number,
          name: o.name,
          mark: markOf(ring),
          calendar: o.calendar,
          people: o.people,
          phones: o.phones,
          done: done as { id: string; who: string }[],
        });
      // Time 0, not this phone's: the next stamp is the server's, and a clock that is ahead must not make it look like
      // a step back.
      home.renew({ seq: 1, time: 0, chain: hashOf("moved", ring.home, log), epoch: 1, mark: markOf(ring) });
      const wrong = o.alike(home);
      if (wrong) throw new Error(`the copy is not the same: ${wrong}`);
      const k = await Keeper.begin(store, on, { home: ring.home, keys: o.keys, ring, log, logs: [] });
      k.home = home;
      const { m, texts } = k.taken(),
        many = Object.keys(m.pieces).length + 1;
      let n = 0;
      const { manifest, parts, list, name } = await k.upload(m, ring, texts, null, log, async (id, box) => {
        await wire.call("movePart", { id, box });
        o.progress(0.4 + (++n / many) * 0.6);
        if (n % 50 === 0) await wire.call("beginMove", { on: true, more: true });
      });
      await k.keepCopy(true); // if the answer to the next call is lost, everything is here
      await wire.call("finishMove", {
        home: ring.home,
        log,
        rules: RULES,
        chain: m.chain,
        manifest,
        parts,
        keys: k.boxes(ring, [], []).keys,
      });
      k.listed = { manifest, list, name };
      return k;
    } catch (e) {
      if (wire.home()) throw e;
      await wire.call("beginMove", { on: false, more: false }).catch(() => {});
      await store.clear();
      throw e;
    }
  }

  /**
   * The server does not have this phone's household any more (it was put back from a copy older than the household,
   * say): a new household with everything in it. The old one stays on the phone until the server has the new. The
   * others are invited again.
   */
  static async again(
    wire: Wire,
    store: Store,
    on: Events,
    old: Keeper,
    h: { name: string; label: string },
  ): Promise<Keeper> {
    if (!old.me.next || old.me.next.hello) {
      const ring = newRing();
      old.me.next = { home: ring.home, keys: newKeys(), ring, log: id16(), logs: [id16()] };
      await store.me(old.me);
    }
    const {
      ring,
      keys,
      log,
      logs: [first],
    } = old.me.next;
    if (wire.home()?.pub !== ring.home) await wire.call("startSealed", { home: ring.home, log: first!, rules: RULES });
    for (let i = 0; i < 200 && !(wire.home()?.pub === ring.home && wire.account()); i++) await wait(50);
    const account = wire.account();
    if (wire.home()?.pub !== ring.home || !account) throw new Error("no connection");
    // Everyone gets another account there. Lists of others' alone are not this person's to bring along.
    const rest = Home.from(old.me.home, old.home.manifest(), n => old.home.piece(n).text);
    rest.onlyFor(old.account);
    const mine = rest.db.tables,
      again = (r: Record<string, any>) => ({
        ...r,
        ...("accounts" in r ? { accounts: account } : {}),
        ...("account" in r ? { account, hk: `${r.listUid}|${account}` } : {}),
      });
    const home = Home.moved(
      ring.home,
      Object.fromEntries([...MOVED, "itemAlias"].map(t => [t, mine[t]!.iter().map(again)])),
      {
        number: "1",
        name: old.home.say("name"),
        mark: markOf(ring),
        calendar: "",
        people: [{ account, name: h.name }],
        phones: [{ who: wire.who, account, box: keys.box.pub, sign: keys.sign.pub, label: h.label }],
        done: [],
      },
    );
    home.renew({ seq: 1, time: 0, chain: hashOf("moved", ring.home, log), epoch: 1, mark: markOf(ring) });
    const k = new Keeper({ home: ring.home, keys, ring, log, logs: [first!], sure: true }, home, store, on),
      { m, texts } = k.taken();
    const { manifest, parts, list, name } = await k.upload(m, ring, texts, null, log, (id, box) =>
      wire.call("putPart", { home: ring.home, id, epoch: 1, box }),
    );
    await store.copy(m, texts, true, { me: k.me });
    k.copied = 1; // in one step in the place of the old one: from here on this is the household
    await wire.call("replaceLog", {
      home: ring.home,
      log: first!,
      at: 0n,
      newLog: log,
      seq: 1n,
      chain: m.chain,
      rules: RULES,
      epoch: 1,
      manifest,
      parts,
      ...k.boxes(ring, [], []),
    });
    k.listed = { manifest, list, name };
    return k;
  }

  // ---- in and out of touch

  get attached() {
    return !!this.wire;
  }
  /** A new connection, whose rows are there. */
  attach(wire: Wire) {
    this.wire = wire;
    void this.sync();
  }
  detach() {
    this.wire = null;
    if (this.standing === "current") this.stand("behind");
  }
  /** For good: nothing more is written from here. */
  end() {
    this.gone = true;
    this.detach();
    clearTimeout(this.timer);
  }
  private stand(s: Standing, why = "") {
    if (this.standing === s && this.why === why) return;
    this.standing = s;
    this.why = why;
    this.on.changed();
  }
  /** The household's name for this phone's person. */
  get account() {
    return this.home.phones().find(p => p.sign === this.me.keys.sign.pub)?.account ?? "";
  }
  /** The keys, with the household's own word for which one is in use. */
  private get ring(): Ring {
    return { ...this.me.ring, epoch: this.home.epoch };
  }
  private get now() {
    return Date.now() - this.skew;
  }
  serverNow() {
    return this.now;
  }

  /** Take in what the server has. Called at every update; runs one at a time. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return (this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.catchUp();
        } while (this.again && !this.gone);
      } catch (e) {
        if (e instanceof NewerRules) this.stand("old app");
        else if (has(e, "not one of the household's")) {
          this.stand("stopped", "the server has something that is not from this household");
          this.on.broke(e);
        } else if (this.wire) {
          this.stand("behind");
          void this.failed(e);
        }
      } finally {
        this.running = null;
      }
    })());
  }
  /** The server's answers come before its news of what others did. What a call was made on: where this device was. */
  private get at() {
    return { seq: this.home.seq, epoch: this.home.epoch, log: this.me.log };
  }
  /**
   * The server refused a call because others were first (a new key, another change), and this device had not heard of
   * it. Trying again is no use before it has: a few tries within a second all failed on a slow connection.
   */
  private async heard(e: unknown, on: { seq: number; epoch: number; log: string }) {
    const w = this.wire,
      key = has(e, OLD_KEY),
      end = Date.now() + NEWS_MS;
    await wait(50 + Math.random() * 200); // two that want the same do not keep meeting
    const news = () => {
      const h = w?.home();
      return !h || h.pub !== this.me.home || h.log !== on.log || h.epoch !== on.epoch || (!key && h.seq !== on.seq);
    };
    while (w === this.wire && !this.gone && !news() && Date.now() < end) await wait(50);
    await this.sync();
  }
  /** Make a call that counts only on top of all there is, again when something came between. */
  private async onTop(f: () => Promise<void>): Promise<void> {
    for (let tries = 0; ; tries++) {
      await this.upToDate();
      const on = this.at;
      try {
        return await f();
      } catch (e) {
        if ((!has(e, BEHIND) && !has(e, OLD_KEY)) || tries >= 8) throw e;
        await this.heard(e, on);
      }
    }
  }
  /**
   * What this device does unasked went wrong. Where the server no longer has it in the household, it was taken out, and
   * is about to hear so.
   */
  private async failed(e: unknown) {
    const w = this.wire,
      end = Date.now() + NEWS_MS,
      out = () => w?.home()?.pub !== this.me.home;
    // the app says so where a change meets it; this is tried again as others come
    if (!w || FULL.test(String(e)) || DAY_FULL.test(String(e))) return;
    if (NOT_IN.test(String((e as Error)?.message ?? e))) {
      while (w === this.wire && !this.gone && !out() && Date.now() < end) await wait(50);
      if (w !== this.wire || this.gone) return;
      if (out()) {
        void this.sync();
        return;
      }
    }
    this.on.broke(e);
  }
  private async catchUp() {
    const w = this.wire;
    while (w && w === this.wire && !this.gone) {
      const h = w.home();
      if (!h || h.pub !== this.me.home) return this.stand("out");
      if (!this.me.sure) {
        this.me.sure = true;
        await this.keepMe();
      }
      if (h.rules > RULES) return this.stand("old app");
      if (this.standing === "stopped") return;
      if (h.log !== this.me.log) {
        if (this.me.log && this.me.logs.includes(h.log)) {
          await this.wentBack(h);
          continue;
        }
        if (this.me.log || h.snap) {
          if (!(await this.fetched(h, () => this.takeLog(h)))) return;
          continue;
        }
        this.me.log = h.log;
        await this.keepMe();
      }
      if (h.seq < this.home.seq || (h.seq === this.home.seq && h.chain !== this.home.chain)) {
        await this.wentBack(h);
        continue;
      }
      if (h.seq === this.home.seq) {
        if (!this.keyFits()) return;
        if (this.me.least && h.seq < this.me.least)
          return this.stand("stopped", "the server has an older copy of this household than the invite");
        await this.settled(h);
        return;
      }
      this.stand(this.standing === "starting" ? "starting" : "behind");
      // Nothing here yet, and the changes there are were locked with a key from before this device's: the snapshot
      // under its own is on its way. Read without a key they counted for nothing, and it was at the newest number with
      // an empty household for good.
      if (!this.home.seq && !this.me.ring.keys[this.home.epoch]) {
        if (!h.snap) return this.stand("behind");
        if (!(await this.fetched(h, () => this.takeSnapshot(h)))) return;
        continue;
      }
      // The key of the changes to come can be gone from everyone's ring, once a snapshot under a newer one holds them.
      if (h.first > this.home.seq + 1 || (!this.keyFits() && h.snap > this.home.seq)) {
        if (!(await this.fetched(h, () => this.takeSnapshot(h)))) return;
        continue;
      }
      const tail = w
          .tail()
          .filter(c => c.seq > this.home.seq)
          .sort((a, b) => a.seq - b.seq),
        next =
          tail[0]?.seq === this.home.seq + 1
            ? tail
            : ((await w.ask("sealedChanges", { after: big(this.home.seq) })) as any[])
                .map(rowOf)
                // (one the row does not speak of yet comes with it: ahead of it, the server would look as if it went
                // back)
                .filter(c => c.seq <= h.seq);
      if (!next.length) {
        await wait(50);
        if (w.home()?.seq === h.seq && !(await w.ask("sealedChanges", { after: big(this.home.seq) })).length)
          throw new Error("changes are missing on the server");
        continue;
      }
      if (!(await this.takeIn(next, w))) return;
    }
  }
  /**
   * A snapshot can make way for a newer one while it is being fetched, and its parts go with it. Then the newer one is
   * about to show, and it is looked at again.
   */
  private async replaced(e: unknown, h: HomeRow): Promise<boolean> {
    if (!has(e, MISSING)) return false;
    const w = this.wire,
      end = Date.now() + NEWS_MS,
      same = () => {
        const x = w?.home();
        return !!x && x.log === h.log && x.manifest === h.manifest;
      };
    while (w === this.wire && !this.gone && same() && Date.now() < end) await wait(50);
    return !same();
  }
  private async fetched(h: HomeRow, f: () => Promise<boolean>): Promise<boolean> {
    try {
      return await f();
    } catch (e) {
      if (await this.replaced(e, h)) return true;
      throw e;
    }
  }
  /** Changes in their order, for as long as they follow on what is here. false: stop. */
  private async takeIn(rows: ChangeRow[], w: Wire | null): Promise<boolean> {
    const taken: Change[] = [],
      out: Settled[] = [];
    let go = true;
    for (const row of rows) {
      if (row.seq !== this.home.seq + 1) break;
      if (chainOf(this.home.chain, row) !== row.chain) {
        if (w) {
          await this.keep(taken, out);
          await this.wentBack(w.home()!);
          return true;
        }
        go = false;
        break;
      }
      if (row.time < this.home.time) {
        this.stand("stopped", "the server's times don't add up");
        go = false;
        break;
      }
      if (row.time > this.now + DAY) {
        this.stand("clock");
        go = false;
        break;
      } // looked at again the next time: it is mostly the phone's
      if (row.epoch === this.home.epoch && !this.keyFits()) {
        go = !!w && w.home()!.snap > this.home.seq && taken.length > 0;
        break;
      }
      const c = await this.open(row),
        o = this.home.apply(c);
      taken.push(c);
      out.push({ ...o, id: c.said?.i ?? row.id });
      if (o.fault) this.on.broke(new Error(o.fault));
      if (o.void === "unreadable") this.on.tell("unreadable");
      if (this.waiters.has(c.said?.i ?? row.id)) {
        const d = Date.now() - row.time;
        this.skew = Math.abs(d) > 10_000 ? d : 0;
      } // this phone's own, just now
      this.compare(c);
      if (out.length % 40 === 0) await wait(0); // the screen gets a turn
    }
    await this.keep(taken, out);
    return go;
  }
  private async keep(taken: Change[], out: Settled[]) {
    if (!taken.length || this.gone) return;
    await this.store.changes(taken).catch(e => this.on.broke(e));
    if (this.home.seq - this.copied >= COPY_AFTER) await this.keepCopy();
    this.answer(out);
    this.on.changed();
  }
  private answer(out: Settled[]) {
    for (const o of out) {
      this.waiters.get(o.id)?.forEach(f => f(o));
      this.waiters.delete(o.id);
    }
    if (out.length) this.on.settled(out);
  }
  /** What another phone had, at a number both know. */
  private compare(c: Change) {
    const said = c.said,
      had = said && this.home.at(said.at);
    if (!said || !had || said.by === this.me.keys.sign.pub || said.v !== RULES) return;
    if (said.chain !== had.chain) this.on.tell("split");
    else if (had.digest && said.digest !== had.digest) this.differs = said.at;
  }
  private async open(row: ChangeRow): Promise<Change> {
    let said: Change["said"] = null;
    try {
      const { m, by, sig } = openFrom(this.me.ring, "change", row.id, row.epoch, row.box) as {
        m: string;
        by: string;
        sig: string;
      };
      if (await verified(by, sig, "change", this.me.home, row.epoch, row.id, m))
        said = { ...(JSON.parse(m) as Said), by };
    } catch {
      /* counts for nothing, on every phone alike */
    }
    return {
      seq: row.seq,
      id: row.id,
      who: row.who,
      epoch: row.epoch,
      time: row.time,
      chain: row.chain,
      out: row.out,
      said,
    };
  }

  // ---- keys

  /**
   * Is the key in use here, and the one the household's own log speaks of? Otherwise look for it in the box for this
   * phone.
   */
  private keyFits(): boolean {
    const fits = (r: Ring) => {
      try {
        return markOf(r, this.home.epoch) === this.home.say("mark");
      } catch {
        return false;
      }
    };
    if (!this.home.say("mark") || fits(this.me.ring)) return true; // an empty household has none yet
    const r = this.vouched();
    if (r && fits(r)) {
      this.me.ring = r;
      void this.keepMe();
      return true;
    }
    this.lacks();
    return false;
  }
  /**
   * No key, and whether one will come: the others lock new ones to the phones on the household's list, which a phone is
   * on once its first change is in. Before that, an invite is over with the old key; a recovery code still opens the
   * box made for the new one.
   */
  private lacks() {
    const h = this.me.hello;
    if (!h) {
      // Whoever makes a new key locks it for every phone on the household's list. No box for this one: it is not on it
      // any more.
      const k = this.wire?.key(),
        there = this.wire?.home();
      return there && (k?.epoch ?? 0) < there.epoch && (this.me.ring.epoch < there.epoch || this.me.log !== there.log)
        ? this.stand("out", NOT_LISTED)
        : this.stand("no key");
    }
    if (h.by !== "recovery")
      return this.stand(
        "out",
        h.by === "device"
          ? "the code expired while this device was signing in. Create a new one on your other device"
          : "the invite expired while this device was joining. Ask for a new invite",
      );
    this.stand("behind");
    if (this.asking) return;
    this.asking = true;
    void Keeper.codeRing(this.wire!, h.code!)
      .then(async ring => {
        if (ring.epoch > this.me.ring.epoch) {
          this.me.ring = ring;
          await this.keepMe();
          void this.sync();
        } else this.stand("no key");
      })
      .catch(e => this.stand("out", String((e as Error).message)))
      .finally(() => {
        this.asking = false;
      });
  }
  private asking = false;
  private boxed(): Ring | null {
    const k = this.wire?.key();
    try {
      return k ? openWith(this.me.keys.box, "phone", this.me.home, k.epoch, k.box) : null;
    } catch {
      return null;
    }
  }
  /**
   * The keys in the box for this phone, as far as the household's own keys vouch for them. Anyone could have made the
   * box: the server knows where it goes.
   */
  private vouched(): Ring | null {
    const box = this.boxed();
    return box && box.epoch > this.me.ring.epoch ? follow(anchorOf(this.me.ring), this.me.ring, box) : this.me.ring;
  }

  // ---- snapshots

  private async part(ids: { id: string; sha: string }[], ring: Ring): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>(),
      left = new Map(ids.map(p => [p.id, p.sha]));
    while (left.size) {
      const rows = (await this.wire!.ask("sealedParts", { ids: [...left.keys()] })) as {
        id: string;
        epoch: number;
        box: Uint8Array;
      }[];
      if (!rows.length) throw new Error(`${MISSING} on the server`);
      for (const p of rows) {
        if (hashBox(p.box) !== left.get(p.id)) throw new Error("the snapshot is not one of the household's");
        out.set(p.id, openFrom(ring, "part", p.id, p.epoch, p.box));
        left.delete(p.id);
      }
    }
    return out;
  }
  /**
   * The server's list of what is in its snapshot, if it is the household's own: locked with the newest key, which
   * nobody who left has; or with an older one, and vouched for when the key changed (or by whoever invited this phone).
   * Signed by a phone of the household, in either case.
   */
  private async listOf(h: HomeRow, ring: Ring): Promise<{ list: Listed; by: string; name: string }> {
    const [p] = (await this.wire!.ask("sealedParts", { ids: [h.manifest] })) as {
      id: string;
      epoch: number;
      box: Uint8Array;
    }[];
    if (!p || p.id !== h.manifest) throw new Error(`${MISSING} on the server`);
    const name = snapshotName(h.log, h.snap, p.box),
      good =
        p.epoch === ring.epoch ||
        ring.links.some(l => l.epoch === ring.epoch && l.base === name) ||
        this.me.base === name;
    if (!good) throw new Error("no key: the snapshot is from before the household's key changed");
    const { m, by, sig } = openFrom(ring, "part", p.id, p.epoch, p.box) as SignedList,
      list = JSON.parse(m) as Listed;
    if (!signed(by, sig, "snapshot", this.me.home, h.log, m) || list.seq !== h.snap)
      throw new Error("the snapshot is not one of the household's");
    if (list.rules > RULES) throw new NewerRules();
    return { list, by, name };
  }
  private async fetchHome(
    h: HomeRow,
    ring: Ring,
    reuse: boolean,
  ): Promise<{ home: Home; by: string; list: Listed; name: string }> {
    const { list, by, name } = await this.listOf(h, ring),
      mine = reuse ? this.home.manifest().pieces : {},
      lack = Object.keys(list.pieces).filter(n => mine[n] !== list.pieces[n]),
      texts = await this.part(
        lack.map(n => list.parts[n]!),
        ring,
      );
    const home = Home.from(this.me.home, list, n =>
      lack.includes(n) ? (texts.get(list.parts[n]!.id) as string) : this.home.piece(n).text,
    );
    if (!home.phones().some(p => p.sign === by)) throw new Error("the snapshot is not one of the household's");
    return { home, by, list, name };
  }
  /** Long away, or new: the snapshot, instead of all the changes it holds. Never an older one than what is here. */
  private async takeSnapshot(h: HomeRow): Promise<boolean> {
    if (!h.snap || h.snap < this.home.seq || h.epoch < this.home.epoch) {
      this.stand("stopped", "the server has an older copy of this household");
      return false;
    }
    const ring = this.vouched();
    if (!ring) {
      this.lacks();
      return false;
    }
    let got;
    try {
      got = await this.fetchHome(h, ring, true);
    } catch (e) {
      if (has(e, "no key") || has(e, "tag")) {
        this.lacks();
        return false;
      }
      throw e;
    }
    this.me.ring = ring;
    await this.become(got.home, h, got.list, got.name);
    return true;
  }
  /**
   * What this phone knows of that another state of the household does not have: to be sent there again. Each of its
   * last changes has the log's hash at its number: where the other one has the same hash there, it has the change;
   * where it knows it by its ID, too. What is from before all that the other one remembers (home.ts, REACH) counts as
   * had.
   */
  private async gather(to: Home) {
    const mine = this.me.keys.sign.pub,
      seen = new Set(this.lost.map(l => l.id)),
      accounts = new Set<string>(),
      phones = new Set<string>();
    for (const c of await this.store.recent().catch(() => [] as Change[])) {
      const id = c.said?.i ?? c.id,
        counted = this.home.settled(id);
      // Only what counted here: not what was refused, or passed over as nobody's.
      if (
        !c.said ||
        seen.has(id) ||
        !counted ||
        counted.refused ||
        to.settled(id) ||
        c.seq < to.since ||
        to.at(c.seq)?.chain === c.chain
      )
        continue;
      seen.add(id);
      // A code for another device that was used here, and that the other state knows nothing of: a server put back can
      // have let someone else in by it. A device of that person's from about then, which is not known here, goes. (If
      // it was theirs after all, it signs in again.)
      if (c.said.r === "hello" && c.said.a.by === "device") {
        for (const p of to.phones())
          if (
            p.account === c.said.a.account &&
            Math.abs(Number(p.at) - c.time) < 70 * 60_000 &&
            !this.home.phones().some(q => q.sign === p.sign)
          )
            phones.add(p.who);
        continue;
      }
      if (c.said.r === "rekey") {
        for (const a of c.said.a.accounts as string[]) accounts.add(a);
        for (const p of c.said.a.phones as string[]) phones.add(p);
      } else if (c.said.r === "leave") {
        const p = to.phones().find(p => p.sign === c.said!.by);
        if (p) accounts.add(p.account);
      } else if (c.said.r === "signOut") {
        const p = to.phones().find(p => p.sign === c.said!.by);
        if (p) phones.add(p.who);
      } else if (
        HOUSEHOLD_CHANGES.has(c.said.r) ||
        (c.said.by === mine && ["namePerson", "namePhone", "nameHome"].includes(c.said.r))
      )
        this.lost.push({ id, r: c.said.r, a: c.said.a, mine: c.said.by === mine });
    }
    // Whoever was taken out or left is out again, before anything new is written.
    if (accounts.size || phones.size)
      this.lost.unshift({ id: id16(), r: "out", a: { accounts: [...accounts], phones: [...phones] }, mine: true });
  }
  /** Changes the household lost, once more and in their order: one may be about what another added. */
  private async sendLost() {
    if (this.sending || !this.lost.length) return;
    this.sending = true;
    let not = false;
    try {
      this.on.tell("went back");
      for (const l of [...this.lost]) {
        if (this.gone || !this.wire) return;
        if (l.r === "out") {
          const here = this.home.phones(),
            accounts = (l.a.accounts as string[]).filter(a => a !== this.account && here.some(p => p.account === a)),
            phones = (l.a.phones as string[]).filter(w => w !== this.wire!.who && here.some(p => p.who === w));
          // Only an admin may; another's phone says so to its person, who can tell one.
          if (accounts.length || phones.length)
            try {
              await this.rekey(accounts, phones);
            } catch (e) {
              if (!/only an admin|for 30 days/.test(String((e as Error)?.message))) throw e;
              this.on.tell("back again");
            }
        } else {
          if (!l.mine && !this.home.settled(l.id)) await wait(200); // its author may be sending it too
          if (!this.home.settled(l.id)) not = !!(await this.send(l.id, l.r, l.a)).refused || not;
        }
        this.lost = this.lost.filter(x => x !== l);
        await this.store.lost(this.lost).catch(() => {});
      }
      if (not) this.on.tell("unsure");
    } catch (e) {
      void this.failed(e);
    } finally {
      this.sending = false;
    }
  }
  private async become(home: Home, h: HomeRow, list: Listed, name: string) {
    // Another log of this household: what this phone has from after the two went apart, and that one does not, is sent
    // there again. The same where it is the same log, and not the same up to where this phone was: the server went
    // back, and others went on.
    if (
      this.me.log &&
      (this.me.log !== h.log || (this.home.seq > 0 && home.at(this.home.seq)?.chain !== this.home.chain))
    )
      await this.gather(home);
    this.home = home;
    this.listed = { manifest: h.manifest, list, name };
    this.differs = 0;
    if (this.me.log !== h.log) {
      if (this.me.log) this.me.logs = [...this.me.logs, this.me.log].slice(-50);
      this.me.log = h.log;
    }
    // in one step: half of it would be a phone in one log with the state of another
    await this.keepCopy(true, { me: this.me, lost: this.lost });
    this.answer(
      [...this.waiters.keys()].flatMap(id => {
        const s = home.settled(id);
        return s ? [{ ...s, id }] : [];
      }),
    );
    this.on.changed();
  }
  /**
   * Another phone replaced a log the server had lost part of. Its word for that counts only if it is on this phone's
   * own list.
   */
  private async takeLog(h: HomeRow): Promise<boolean> {
    if (!this.me.log) return this.takeSnapshot(h).then(ok => ok);
    // Its key follows from this phone's own, or, where the two had gone different ways, the phone that signed it is on
    // this one's own list.
    const own = this.boxed() && this.me.ring.epoch < this.boxed()!.epoch ? this.vouched() : null,
      box = own ?? this.boxed();
    if (!box) {
      this.lacks();
      return false;
    }
    // It is taken whatever this phone has: one that put its own state over another's would wipe what came in there
    // since. What is missing in it is sent there again, removals first (gather).
    const { home, by, list, name } = await this.fetchHome(h, box, false);
    if (!box.keys[home.epoch] || markOf(box, home.epoch) !== home.say("mark")) {
      this.stand("stopped", "the server has another copy of this household");
      return false;
    }
    // Made by a phone this one does not have on its list: taken out, as far as it knows, or never in. Then its own word
    // goes, and whoever is on its list takes that, and sends again what is missing.
    if (!own && !this.home.phones().some(p => p.sign === by)) {
      await this.wentBack(h);
      return true;
    }
    this.me.ring = box;
    await this.become(home, h, list, name);
    return true;
  }
  /** Lock the pieces that changed and hand them in, one at a time. The list that names them, signed. */
  private async upload(
    m: Manifest,
    from: Ring,
    texts: Map<string, string>,
    old: Listed | null,
    log: string,
    put: (id: string, box: Uint8Array) => Promise<void>,
  ): Promise<{ manifest: string; parts: string[]; list: Listed; name: string }> {
    const ring = from,
      epoch = from.epoch,
      parts: Listed["parts"] = {};
    for (const [n, hash] of Object.entries(m.pieces)) {
      const had = old?.pieces[n] === hash ? old.parts[n] : undefined;
      if (had?.epoch === epoch) {
        parts[n] = had;
        continue;
      }
      const { id, box } = sealPiece(ring, n, texts.get(n)!);
      if (!this.handed.has(id)) {
        await put(id, box);
        this.handed.add(id);
      }
      parts[n] = { id, epoch, sha: hashBox(box) };
    }
    const list: Listed = { ...m, epoch, parts },
      id = id16(),
      text = JSON.stringify(list);
    const box = sealFor(ring, "part", id, {
      m: text,
      by: this.me.keys.sign.pub,
      sig: sign(this.me.keys.sign, "snapshot", this.me.home, log, text),
    } satisfies SignedList);
    await put(id, box);
    return {
      manifest: id,
      parts: [id, ...Object.values(parts).map(p => p.id)],
      list,
      name: snapshotName(log, m.seq, box),
    };
  }
  /**
   * An upload, and what makes it the household's. The server lets go of parts that two snapshots didn't need, or that
   * waited for a day. A piece that is again what it was then has the ID it had, and this phone took it for handed in.
   */
  private async whole<T>(handIn: () => Promise<T>): Promise<T> {
    try {
      return await handIn();
    } catch (e) {
      if (!has(e, MISSING)) throw e;
      this.handed.clear();
      return handIn();
    }
  }
  private taken() {
    const m = this.home.manifest();
    return { m, texts: new Map(Object.keys(m.pieces).map(n => [n, this.home.piece(n).text])), epoch: this.home.epoch };
  }
  /** Hand in this phone's state as the household's snapshot. */
  async snapshot(): Promise<boolean> {
    const w = this.wire,
      h = w?.home();
    if (
      !w ||
      !h ||
      h.seq !== this.home.seq ||
      h.log !== this.me.log ||
      !this.home.seq ||
      !this.keyFits() ||
      !this.home.phones().some(p => p.sign === this.me.keys.sign.pub)
    )
      return false;
    const { m, texts, epoch } = this.taken();
    // What it hands in has to come back as what it is: a phone whose own copy is damaged damages nobody's.
    if (Home.from(this.me.home, m, n => texts.get(n)!).digest !== m.digest)
      throw new Error("this device's copy is damaged");
    let old = this.listed?.manifest === h.manifest ? this.listed.list : null;
    if (!old && h.snap)
      try {
        old = (await this.listOf(h, this.me.ring)).list;
      } catch {
        /* all of it, then */
      }
    try {
      const { manifest, list, name } = await this.whole(async () => {
        const made = await this.upload(m, { ...this.me.ring, epoch }, texts, old, h.log, (id, box) =>
          w.call("putPart", { home: h.pub, id, epoch, box }),
        );
        await w.call("commitSnapshot", {
          home: h.pub,
          log: h.log,
          base: big(h.snap),
          seq: big(m.seq),
          rules: RULES,
          manifest: made.manifest,
          parts: made.parts,
        });
        return made;
      });
      this.listed = { manifest, list, name };
      this.me.ring = since(this.me.ring, epoch);
      await this.keepMe(); // what older keys opened is not asked for any more
      return true;
    } catch (e) {
      if (has(e, BEHIND)) return false;
      if (has(e, OLD_APP)) this.stand("old app");
      throw e;
    }
  }

  /**
   * The household is full. A snapshot takes the place of the changes before it: true when one was made. Two in a row
   * make no more room than one.
   */
  async makeRoom(): Promise<boolean> {
    const h = this.wire?.home();
    return !!h && h.seq > h.snap && this.snapshot();
  }

  // ---- when something does not match

  /**
   * Another phone came to something else from the same log: build it anew from the server's snapshot and changes, and
   * take that. Once for each snapshot.
   */
  private async heal(h: HomeRow) {
    if (this.healed === h.snap) return;
    this.healed = h.snap;
    const k = new Keeper(
      { ...this.me, logs: [] },
      new Home(this.me.home),
      {
        load: async () => null,
        me: async () => {},
        changes: async () => {},
        recent: async () => [],
        lost: async () => {},
        copy: async () => {},
        clear: async () => {},
      },
      { changed() {}, settled() {}, tell() {}, broke() {} },
    );
    k.wire = this.wire;
    if (h.snap)
      try {
        k.home = (await this.fetchHome(h, this.me.ring, false)).home;
      } catch (e) {
        if (!(await this.replaced(e, h))) throw e;
        this.healed = -1;
        return;
      }
    while (k.home.seq < h.seq) {
      const rows = ((await this.wire!.ask("sealedChanges", { after: big(k.home.seq) })) as any[])
        .map(rowOf)
        .filter(r => r.seq <= h.seq);
      if (!rows.length || !(await k.takeIn(rows, null))) return;
    }
    if (this.home.seq !== h.seq || k.home.chain !== this.home.chain) {
      this.healed = -1;
      return;
    }
    const mine = k.home.digest !== this.home.digest;
    this.on.broke(
      new Error(`two devices differ at a change; ${mine ? "this one was wrong" : "the other one is"} (rules ${RULES})`),
    );
    if (mine) {
      this.home = k.home;
      await this.keepCopy(true);
      this.on.changed();
    }
  }
  /**
   * The server has less than this phone, or something else in the same place: it was put back from an older copy. What
   * it has that is new here is taken in on top, and the whole goes back to it as the start of a new log, with a new
   * key.
   */
  private async wentBack(h: HomeRow) {
    const w = this.wire!,
      me = this.me;
    if (!this.home.phones().some(p => p.sign === me.keys.sign.pub))
      return this.stand("stopped", "the server has an older copy of this household");
    // It heard of a new key and never got it: only a phone that has it can put the household back. If another
    // household's worth of phones went on without this one, there is none to wait for.
    if (!me.ring.keys[this.home.epoch])
      return h.log === me.log || me.logs.includes(h.log) ? this.stand("no key") : this.stand("out", NOT_LISTED);
    const news: Change[] = [],
      way = new Map<number, string>();
    let unsure = false;
    // (A log this one replaced before is back. Who has written in it since sends that again, once this phone's is
    // there: gather.)
    if (h.log === me.log)
      for (let after = h.first - 1; after < h.seq;) {
        const rows = ((await w.ask("sealedChanges", { after: big(after) })) as any[]).map(rowOf);
        if (!rows.length) break;
        for (const r of rows) {
          const mine = this.home.at(r.seq);
          if (mine?.chain === r.chain) {
            way.set(r.seq, r.chain);
            continue;
          } // the same here
          // It has to follow on what was before it, and to have been written there: an old change played back in a new
          // place does neither.
          const before = way.get(r.seq - 1) ?? this.home.at(r.seq - 1)?.chain,
            c = before !== undefined && chainOf(before, r) === r.chain ? await this.open(r) : null;
          if (!c) {
            unsure = true;
            continue;
          }
          way.set(r.seq, r.chain);
          if (
            c.said &&
            c.said.at < r.seq &&
            c.said.at >= r.seq - REACH &&
            (way.get(c.said.at) ?? this.home.at(c.said.at)?.chain) === c.said.chain &&
            !this.home.settled(c.said.i ?? r.id)
          )
            news.push(c);
        }
        after = rows.at(-1)!.seq;
      }
    if (w.home()?.seq !== h.seq || w.home()?.log !== h.log) return; // it moves: look again
    // On a copy: until the server has taken it, this phone is where it was. The same try again has the same key, so its
    // parts are there already.
    const next = Home.from(me.home, this.home.manifest(), n => this.home.piece(n).text),
      of = [h.log, h.seq, h.chain, this.home.seq, this.home.digest].join();
    for (const c of news) if (c.said?.r !== "rekey") next.absorb(c);
    const epoch = Math.max(this.home.epoch, h.epoch) + 1,
      seq = Math.max(this.home.seq, h.seq) + 1;
    if (this.attempt?.of !== of) this.attempt = { of, ring: since(nextRing(this.ring, "", epoch), epoch), log: id16() };
    const { ring, log } = this.attempt;
    next.renew({
      seq,
      time: Math.max(this.home.time, h.time),
      chain: hashOf("replaced", me.log, h.log, log, seq),
      epoch,
      mark: markOf(ring),
    });
    const m = next.manifest(),
      texts = new Map(Object.keys(m.pieces).map(n => [n, next.piece(n).text]));
    let made;
    try {
      made = await this.whole(async () => {
        const x = await this.upload(m, ring, texts, null, log, (id, box) =>
          w.call("putPart", { home: h.pub, id, epoch, box }),
        );
        await w.call("replaceLog", {
          home: h.pub,
          log: h.log,
          at: big(h.seq),
          newLog: log,
          seq: big(seq),
          chain: m.chain,
          rules: RULES,
          epoch,
          manifest: x.manifest,
          parts: x.parts,
          ...this.boxes(ring, [], [], next),
        });
        return x;
      });
    } catch (e) {
      if (!has(e, BEHIND)) throw e;
      return;
    } // another phone did it, or something came in: look again
    this.home = next;
    this.listed = { manifest: made.manifest, list: made.list, name: made.name };
    this.attempt = null;
    this.known.clear();
    me.ring = ring;
    me.logs = [...new Set([...me.logs, me.log, h.log])].slice(-50);
    me.log = log;
    await this.keepCopy(false, { me, lost: this.lost }); // its last changes stay with it: they are this log's past
    this.answer(news.map(c => ({ id: c.said?.i ?? c.id, ...this.home.settled(c.said?.i ?? c.id) })));
    this.on.tell(unsure ? "unsure" : "went back");
    this.on.changed();
  }

  // ---- sending

  private seal(id: string, r: string, a: Record<string, unknown>, own = id, rules = RULES) {
    const m = JSON.stringify({
        v: rules,
        r,
        a,
        at: this.home.seq,
        chain: this.home.chain,
        digest: this.home.digest,
        ...(own === id ? {} : { i: own }),
      } satisfies Said),
      k = this.me.keys.sign,
      epoch = this.home.epoch;
    return {
      home: this.me.home,
      id,
      rules,
      epoch,
      box: sealFor(this.ring, "change", id, { m, by: k.pub, sig: sign(k, "change", this.me.home, epoch, id, m) }),
    };
  }
  private async upToDate() {
    const ok = () => this.standing === "current";
    for (
      let i = 0;
      i < 100 && this.wire && !ok() && !["no key", "old app", "clock", "stopped", "out"].includes(this.standing);
      i++
    ) {
      await this.sync();
      if (!ok()) await wait(50);
    }
    if (!ok()) throw new Error(this.wire ? `not up to date: ${this.standing}` : "no connection");
  }
  /**
   * Send one change, and wait until it is applied here: only then is it known what became of it. The same ID again is
   * harmless.
   */
  async send(
    id: string,
    r: string,
    a: Record<string, unknown>,
    via = "sealChange",
    more: () => Record<string, unknown> = () => ({}),
  ): Promise<Settled> {
    for (let tries = 0, as = id; ; tries++) {
      const known = this.home.settled(id);
      if (known) return { ...known, id };
      if (r !== "hello") await this.upToDate();
      const w = this.wire,
        on = this.at;
      if (!w) throw new Error("no connection");
      // A first change goes under the rules the household is on: only a device on its list can start newer ones, and
      // there may be none left but this. A recovery code was refused after an update, with the only device lost. Once
      // in, this device starts them (due).
      const rules = r === "hello" ? Math.min(RULES, w.home()?.rules ?? RULES) : RULES;
      const back = new Promise<Settled>(r => this.waiters.set(id, [...(this.waiters.get(id) ?? []), r]));
      try {
        await w.call(via, { ...this.seal(as, r, a, id, rules), ...more() });
        void this.sync();
        const o = await Promise.race([back, wait(8000).then(() => null)]);
        if (!o) throw new Error("timeout: the change did not come back");
        // Locked with a key that went out of use on the way, or while the household moved on a long way: once more.
        // The server has that ID already, so the change goes under another, with its own inside.
        if ((o.void === "old key" || o.void === "stale") && tries < 5) {
          as = id16();
          continue;
        }
        return o;
      } catch (e) {
        if (has(e, OLD_APP)) {
          if (rules < RULES && tries < 5) {
            await this.sync();
            await wait(300);
            continue;
          }
          this.stand("old app");
        } // the first: others started newer rules just now
        // The household is still on older rules than this version's: they start from a snapshot (docs, "What makes
        // every phone come out the same").
        if (has(e, BEHIND) && (w.home()?.rules ?? RULES) < RULES && tries < 5) {
          await this.sync();
          if (r !== "hello") await this.snapshot();
          continue;
        }
        if (!has(e, OLD_KEY) || tries >= 5) throw e;
        await this.heard(e, on);
      } finally {
        this.waiters.delete(id);
      }
    }
  }
  /** A change of this phone's own making, or an error. */
  async tell(r: string, a: Record<string, unknown>) {
    const o = await this.send(id16(), r, a);
    if (o.refused || o.void) throw new Error(o.refused ?? "it did not get through");
  }

  /**
   * The keys someone new needs: for the snapshot there is and what came after. Older ones open nothing they are shown.
   */
  private needed(): Ring {
    const h = this.wire?.home(),
      l = this.listed;
    return since(this.ring, h && l?.manifest === h.manifest ? l.list.epoch : 0);
  }
  /** Boxes with a ring for everyone who stays. */
  private boxes(ring: Ring, accounts: string[], phones: string[], home = this.home) {
    return {
      keys: home
        .phones()
        .filter(p => !accounts.includes(p.account) && !phones.includes(p.who))
        .map(p => ({ who: p.who, box: sealTo(p.box, "phone", ring) })),
      recoveries: home
        .recoveries()
        .filter(x => !accounts.includes(x.account))
        .map(x => ({ accountId: BigInt(x.account), half: halfOf(x.box), box: sealTo(x.box, "recovery", ring) })),
    };
  }
  /**
   * The server's snapshot by its name, if it is as this phone knows the household was then: what a new key vouches for.
   * '' if there is none.
   */
  private async standingSnapshot(): Promise<string> {
    for (;;) {
      const h = this.wire?.home();
      if (!h?.snap) return "";
      if (this.listed?.manifest === h.manifest) return this.listed.name;
      try {
        const { list, name } = await this.listOf(h, this.me.ring),
          had = this.home.at(h.snap);
        return had && had.chain === list.chain && (!had.digest || had.digest === list.digest) ? name : "";
      } catch (e) {
        // from before the key in use, and handed in just as that one came: it speaks for the one before
        if (has(e, "no key")) return "";
        if (!(await this.replaced(e, h))) throw e;
      }
    }
  }
  /** What someone new rests on: that one, or, where it can't be vouched for, one made now. */
  private async restOn(): Promise<string> {
    const base = await this.standingSnapshot();
    return base || !this.wire!.home()!.snap ? base : (await this.snapshot()) ? this.listed!.name : "";
  }
  /**
   * A new key for the household, without these people and phones. keepInvite: when the key is new only because a
   * recovery code was used, the invite goes on (home.ts, rekey). Decided anew on every try, as the household is then,
   * and by the rule itself as it is when the change comes.
   */
  async rekey(accounts: string[] = [], phones: string[] = [], keepInvite = false) {
    await this.onTop(async () => {
      // Owed, and another device was first: one more would end the invite that is open by now.
      if (keepInvite && this.due(this.wire!.home()!) !== "key") return;
      if (this.wire!.home()!.rules < RULES) {
        await this.snapshot();
        await this.sync();
      }
      // Looked up first: that can take a moment, and the key has to follow on the one in use after it.
      const seq = this.home.seq,
        base = await this.standingSnapshot();
      if (this.home.seq !== seq) throw new Error(BEHIND);
      const w = this.wire!,
        ring = nextRing(this.ring, base),
        id = id16(),
        roster = w.roster(),
        out = [
          ...new Set([
            ...accounts,
            ...this.home
              .phones()
              .map(p => p.account)
              .filter(a => a !== this.account && !roster.includes(a)),
          ]),
        ];
      if (out.includes(this.account)) throw new Error("this device is no longer in the household");
      const keep =
        keepInvite && !out.length && !phones.length && this.home.say("rekey") === "recovery"
          ? (this.home.invite()?.code ?? "")
          : "";
      const back = new Promise<Settled>(r => this.waiters.set(id, [r]));
      try {
        await w.call("rekey", {
          ...this.seal(id, "rekey", {
            epoch: ring.epoch,
            mark: markOf(ring),
            accounts: out,
            phones,
            ...(keep ? { keep } : {}),
          }),
          seq: big(seq),
          ...this.boxes(ring, out, phones),
          accounts: out.map(BigInt),
          phones,
        });
        void this.sync();
        const o = await Promise.race([back, wait(8000).then(() => null)]);
        if (o?.void === "stale") throw new Error(BEHIND);
        if (!o || o.refused || o.void) throw new Error(o?.refused ?? "timeout: the change did not come back");
        // the state under the new key comes next (due): until then newcomers rest on the one vouched for
        void this.sync();
      } finally {
        this.waiters.delete(id);
      }
    });
  }
  /**
   * The household's invite: the one there is, or a new one. A code whose day is over makes way first, and so does its
   * key.
   */
  async invite(): Promise<string> {
    await this.upToDate();
    let i = this.home.invite();
    // One that is over, or that no admin is known to have let through: a member may have picked its code.
    if (i && (i.until < this.now || (i.code !== this.me.vetted && !this.wire!.inviteUntil()))) {
      await this.rekey();
      i = null;
    }
    if (!i) {
      const code = newSecret("invite");
      await this.tell("invite", { code });
      await this.vet(code);
      i = this.home.invite();
    }
    if (!i) throw new Error("no invite");
    if (this.wire!.inviteUntil() < this.now) await this.offer(i.code);
    return i.code;
  }
  /**
   * The keys in a box for whoever has the code: only while the household shows that code, which may have changed during
   * the wait.
   */
  private async offer(code: string) {
    if (this.home.invite()?.code !== code) return;
    const base = await this.restOn(),
      i = this.home.invite();
    if (i?.code !== code) return;
    await this.wire!.call("offerInvite", {
      until: big(i.until),
      home: this.me.home,
      lookup: lookupOf(code, "invite"),
      box: sealInvite(code, {
        ring: this.needed(),
        base,
        seq: this.home.seq,
        from: this.home.people().find(p => p.account === this.account)?.name ?? "",
        home: this.home.say("name"),
      }),
    });
    await this.vet(code);
  }
  /**
   * The invite whose box this device has seen on the server: one an admin let through, as the server takes boxes from
   * admins alone. Only that one is handed in again after a new key; one a member put in the household's state never is.
   */
  private async vet(code: string) {
    if (this.me.vetted === code) return;
    this.me.vetted = code;
    await this.keepMe();
  }
  /**
   * A code opens nothing from before the key it was made with (seal.ts, follow): the snapshot under that key comes
   * first, so it needs nobody else's help.
   */
  private async covered() {
    for (let i = 0; i < 20; i++) {
      await this.upToDate();
      const h = this.wire?.home();
      if (!h || h.epoch < 2 || h.snapEpoch >= h.epoch) return;
      if (i % 5 === 0) await this.snapshot().catch(() => false);
      await wait(100);
    }
  }
  /** A new recovery code for this phone's person. The one before stops working. */
  async recovery(code = newSecret("recovery"), covered = true): Promise<string> {
    const k = codeKeys(code, "recovery");
    if (covered) await this.covered();
    // The code's public half in the household's state and the box with the keys go in one call: half a new code would
    // end the old one and be none.
    const o = await this.send(id16(), "recoveryKey", { box: k.box.pub, sign: k.sign.pub }, "setSealedRecovery", () => ({
      lookup: lookupOf(code, "recovery"),
      half: halfOf(k.box.pub),
      ring: sealTo(k.box.pub, "recovery", this.ring),
      anchor: sealAnchor(code, this.me.home, anchorOf(this.ring)),
    }));
    if (o.refused || o.void) throw new Error(o.refused ?? "it did not get through");
    return code;
  }
  /**
   * The rules end a recovery code at its use. The device that used it still knows it, and makes it work again: whoever
   * wrote it down would have to write down another after every sign-in. Not when the person has a new one by then.
   */
  private async renew() {
    const code = this.me.code;
    if (!code || this.renewing) return;
    this.renewing = true;
    try {
      if (!this.home.recoveries().some(x => x.account === this.account)) await this.recovery(code, false);
      delete this.me.code;
      await this.keepMe();
    } catch (e) {
      // at once, before the new key, which brings a snapshot with it: so the server still has the day it was made
      this.unrenewed = true;
      void this.failed(e);
    } finally {
      this.renewing = false;
      this.on.changed();
    }
  }
  private renewing = false;
  private unrenewed = false;
  /** The recovery code this device came in with is about to work again: nobody has to be told that there is none. */
  get codeComing() {
    return !!this.me.code && !this.unrenewed;
  }
  async noRecovery() {
    const o = await this.send(id16(), "recoveryKey", { box: "", sign: "" }, "setSealedRecovery", () => ({
      lookup: "",
      half: "",
      ring: new Uint8Array(0),
      anchor: new Uint8Array(0),
    }));
    if (o.refused || o.void) throw new Error(o.refused ?? "it did not get through");
  }
  /** A code by which this person's next device signs in: for ten minutes, once. The one before stops working. */
  async device(): Promise<{ code: string; sign: string }> {
    await this.upToDate();
    // A new key that is owed would end the code as soon as it is made.
    const h = this.wire!.home()!;
    if (this.due({ ...h, time: Math.max(h.time, this.now) }) === "key") {
      await this.rekey();
      await this.upToDate();
    }
    const code = newSecret("device"),
      { pub } = codeKeys(code, "device").sign,
      base = await this.restOn();
    const o = await this.send(id16(), "link", { sign: pub }, "setLink", () => ({
      lookup: lookupOf(code, "device"),
      key: sealInvite(
        code,
        {
          ring: this.needed(),
          base,
          seq: this.home.seq,
          from: this.home.people().find(p => p.account === this.account)?.name ?? "",
          home: this.home.say("name"),
        },
        "device",
      ),
    }));
    if (o.refused || o.void) throw new Error(o.refused ?? "it did not get through");
    return { code, sign: pub };
  }
  /** What has become of a code made here: used, or ended by another one or a new key. */
  deviceCode(sign: string): "open" | "used" | "ended" {
    const l = this.home.links().find(l => l.account === this.account);
    return !l ? "ended" : l.sign === sign ? "open" : l.sign ? "ended" : "used";
  }
  /** That code stops working. */
  async noDevice() {
    const o = await this.send(id16(), "link", { sign: "" }, "setLink", () => ({ lookup: "", key: new Uint8Array(0) }));
    if (o.refused || o.void) throw new Error(o.refused ?? "it did not get through");
  }
  /** This person's other devices, by the household's own list: the server's may have one that never got in. */
  get others(): Phone[] {
    const a = this.account;
    return a ? this.home.phones().filter(p => p.account === a && p.sign !== this.me.keys.sign.pub) : [];
  }
  /**
   * This device alone signs out; its person's others stay, and the next one online makes a new key. Only while there is
   * another one that has the keys, seen on top of the last change there is: this one keeps nothing, and might have been
   * the last that could read the household.
   */
  async signOut() {
    await this.onTop(async () => {
      if (!this.others.length) throw new Error("this is your only device here");
      await this.wire!.call("signOutSealed", { ...this.seal(id16(), "signOut", {}), seq: big(this.home.seq) });
    });
    this.end();
    await this.store.clear();
  }
  /** Leave the household. The next phone online makes a new key. */
  async leave() {
    await this.onTop(() => this.wire!.call("leaveSealed", this.seal(id16(), "leave", {})) as Promise<void>);
    this.end();
    await this.store.clear();
  }

  // ---- what a phone that is up to date does unasked

  private async settled(h: HomeRow) {
    if (!this.home.phones().some(p => p.sign === this.me.keys.sign.pub)) {
      if (this.me.hello && !this.unwanted) this.greet();
      else this.stand("out", this.unwanted);
      return;
    }
    this.stand("current");
    if (this.me.hello || this.me.least) {
      if (this.me.hello?.by === "recovery") this.me.code = this.me.hello.code;
      delete this.me.hello;
      delete this.me.least;
      delete this.me.base;
      await this.keepMe();
    }
    if (this.differs) await this.heal(h);
    if (this.lost.length) void this.sendLost();
    if (this.me.code) void this.renew();
    const what = this.busy ? null : this.due(h),
      soon = what === "offer";
    if (!what || (this.timer && (!soon || this.soon))) return;
    clearTimeout(this.timer);
    this.soon = soon;
    // Phones notice at the same moment: a wait of their own keeps them from all doing it. If two do, the server takes
    // one. A recovery code that was used is put back first (renew), or its owner's other devices would say for a moment
    // that there is none. An invite goes back soon: until it is there, whoever opens it is told that it has expired.
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.chores();
      },
      soon
        ? 50 + Math.random() * 500
        : this.home.say("rekey") === "recovery"
          ? 1200 + Math.random() * 1800
          : 300 + Math.random() * 2500,
    );
  }
  private soon = false;
  private refusedOffer = ""; // the server takes an invite's box from admins alone: this one is for them
  private due(h: HomeRow): "key" | "snapshot" | "offer" | null {
    if (h.rules < RULES) return "snapshot"; // first: nothing else is taken until then
    const i = this.home.invite(),
      roster = this.wire?.roster() ?? [];
    // A code for another device had the key in a box on the server, as an invite has: used or not, a new key follows.
    // Not while an invite is out, which it would end: the key that follows that one does for both. Nor while someone's
    // code is open.
    const links = this.home.links();
    if (!i && links.some(l => l.until + 3600_000 < h.time) && !links.some(l => l.sign && l.until > h.time))
      return "key";
    if (
      this.home.say("rekey") ||
      (i && i.until + 3600_000 < h.time) ||
      (roster.length && this.home.phones().some(p => p.account !== this.account && !roster.includes(p.account)))
    )
      return "key";
    if (i && this.wire && this.wire.inviteUntil() > this.now) void this.vet(i.code).catch(() => {});
    // An invite an admin let through, that the household shows, and the server lost with the key: whoever has its code
    // would be told it has expired.
    if (
      i &&
      i.code === this.me.vetted &&
      i.until > h.time + 60_000 &&
      i.until > this.now + 60_000 &&
      !this.wire?.inviteUntil() &&
      this.refusedOffer !== i.code
    )
      return "offer";
    return h.seq - h.snap >= (h.bytes > FILLING ? SNAPSHOT_AFTER.filling : SNAPSHOT_AFTER.changes) ||
      (h.epoch > 1 && h.snapEpoch < h.epoch)
      ? "snapshot"
      : null;
  }
  private async chores() {
    const h = this.wire?.home();
    if (this.busy || this.gone || !h || this.standing !== "current") return;
    this.busy = true;
    try {
      const what = this.due(h);
      if (what === "key") {
        await this.rekey([], [], true);
        setTimeout(() => void this.sync(), 0);
      } // what the new key asks for next, without waiting for others' news
      else if (what === "offer") {
        const i = this.home.invite();
        if (i)
          await this.offer(i.code).catch(e => {
            if ((e as Error)?.name === "SenderError") this.refusedOffer = i.code;
            else throw e;
          });
      } else if (what) await this.snapshot();
    } catch (e) {
      void this.failed(e);
    } finally {
      this.busy = false;
    }
  }
  /** This phone's first change: who it is, vouched for by the code it came with. */
  private unwanted = "";
  private renumbered = 0;
  private greet() {
    const w = this.wire!,
      h = this.me.hello!,
      k = this.me.keys,
      who = w.who,
      account = w.account();
    if (!account || this.busy) return;
    this.busy = true;
    const a: Hello = {
      box: k.box.pub,
      sign: k.sign.pub,
      account,
      label: h.label,
      name: h.name,
      by: h.by,
      proof: "",
      ...(h.start ? { start: { ...h.start, mark: markOf(this.me.ring, 1) } } : {}),
    };
    if (h.by !== "start") a.proof = sign(codeKeys(h.code!, h.by).sign, ...helloWords(this.me.home, who, a));
    // Not waited for here: the answer comes through sync, which this is a part of.
    void this.send(id16(), "hello", a as unknown as Record<string, unknown>).then(
      async o => {
        // A server put back from an older copy gives out a person's number once more. The next one may be free.
        if (o.refused === TAKEN && h.by === "invite" && this.renumbered++ < 30) {
          try {
            await w.call("leaveSealed", { home: this.me.home, id: id16(), rules: 0, epoch: 0, box: new Uint8Array(0) });
            await w.call("joinSealed", { lookup: lookupOf(h.code!, "invite") });
          } catch (e) {
            this.unwanted = String((e as Error)?.message ?? e);
          }
          this.busy = false;
          void this.sync();
          return;
        }
        this.busy = false;
        if (o.refused) this.unwanted = o.refused;
        void this.sync();
      },
      e => {
        this.busy = false;
        if (this.wire === w) void this.failed(e);
      },
    );
  }

  // ---- storage

  private keepMe() {
    return this.gone ? Promise.resolve() : this.store.me(this.me).catch(e => this.on.broke(e));
  }
  private lost: Lost[] = [];
  private sending = false;
  private known = new Map<string, string>();
  /** The state as it is now, so a start need not go through many changes. Only the pieces that changed are written. */
  async keepCopy(whole = false, more?: { me: Me; lost: Lost[] }) {
    if (this.gone || (!whole && this.copied === this.home.seq)) return;
    const m = this.home.manifest(),
      all = whole || !this.known.size,
      changed = new Map(
        Object.keys(m.pieces)
          .filter(n => all || this.known.get(n) !== m.pieces[n])
          .map(n => [n, this.home.piece(n).text]),
      );
    this.copied = m.seq;
    this.known = new Map(Object.entries(m.pieces));
    await this.store.copy(m, changed, whole, more).catch(e => {
      this.known.clear();
      this.on.broke(e);
    });
  }
}

/** The server's answer when a household has handed in all it may for a day, and when the next one begins there. */
export const DAY_FULL = /reached today's limit/,
  nextDay = (now: number) => (Math.floor(now / 86_400_000) + 1) * 86_400_000;

/** …and when it has no room left. */
export const FULL = new RegExp(NO_ROOM);

/** Calls that carry a lot take longer on a weak signal. */
const LARGE = new Set(["putPart", "movePart", "commitSnapshot", "replaceLog", "finishMove"]);
/** A connection can be dead and look alive: with no answer it is given up on, and the app builds a new one. */
const soon = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<never>((_, no) => {
      t = setTimeout(() => no(new Error("timeout: no answer")), ms);
    }),
  ]).finally(() => clearTimeout(t));
};
const rowOf = (r: any): ChangeRow => ({
  seq: Number(r.seq),
  id: r.id,
  who: r.who,
  epoch: r.epoch,
  time: Number(r.time),
  chain: r.chain,
  box: r.box,
  out: r.out,
});
/** The rows and calls of a SpacetimeDB connection, as a Wire. */
export function wireOf(c: any, who: string): Wire {
  const one = (t: string) => [...c.db[t].iter()][0];
  return {
    who,
    account: () => String(one("myAccount")?.accountId ?? ""),
    roster: () => [...c.db.myPeople.iter()].map((p: any) => String(p.accountId)),
    home: () => {
      const h = one("mySealed");
      return h
        ? {
            ...h,
            seq: Number(h.seq),
            time: Number(h.time),
            snap: Number(h.snap),
            first: Number(h.first),
            bytes: Number(h.bytes),
          }
        : null;
    },
    tail: () => [...c.db.mySealedTail.iter()].map(rowOf),
    key: () => {
      const k = one("mySealedKey");
      return k ? { epoch: k.epoch, box: k.box } : null;
    },
    inviteUntil: () => Number(one("mySealedCodes")?.inviteUntil ?? 0),
    call: (r, a) => soon(c.reducers[r](a), LARGE.has(r) ? 60_000 : 8000),
    ask: (p, a) => soon(c.procedures[p](a), 30_000),
  };
}
