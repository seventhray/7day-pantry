/**
 * A small in-memory database with the part of SpacetimeDB's module interface that server/src/index.ts uses, so a phone
 * runs the very rules the server runs (docs/ENCRYPTION.md, "The rules run on the phones"). The app's build and the
 * tests put this file in the place of 'spacetimedb/server'.
 *
 * Everything here must come out the same on every phone: rows are always gone through in the order of their primary
 * keys, whatever order they came in, and made-up IDs come from counters that are part of the state.
 */

export class SenderError extends Error {
  override name = "SenderError";
}

// ---- identities and times

/** A phone, by its public ID in hex. */
export class Who {
  readonly hex: string;
  constructor(hex: string) {
    this.hex = hex;
  }
  toHexString() {
    return this.hex;
  }
  isEqual(o: { toHexString(): string }) {
    return o.toHexString() === this.hex;
  }
}
export class Moment {
  readonly microsSinceUnixEpoch: bigint;
  constructor(micros: bigint) {
    this.microsSinceUnixEpoch = micros;
  }
}
export const ScheduleAt = {
  time: (micros: bigint) => ({ tag: "Time", value: new Moment(micros) }),
  interval: (micros: bigint) => ({ tag: "Interval", value: micros }),
};

// ---- column types: t.string().primaryKey() and so on

type Kind = "string" | "bool" | "number" | "bigint" | "identity" | "moment" | "schedule" | "array" | "object";
export class Column {
  kind: Kind;
  of?: Column;
  fields?: Record<string, Column>;
  pk = false;
  only = false;
  auto = false;
  indexed = false;
  fallback: unknown;
  hasFallback = false;
  constructor(kind: Kind, more: Partial<Column> = {}) {
    this.kind = kind;
    Object.assign(this, more);
  }
  private with(more: Partial<Column>) {
    const c = new Column(this.kind);
    return Object.assign(c, this, more);
  }
  primaryKey() {
    return this.with({ pk: true });
  }
  unique() {
    return this.with({ only: true });
  }
  autoInc() {
    return this.with({ auto: true });
  }
  index(_how?: string) {
    return this.with({ indexed: true });
  }
  default(v: unknown) {
    return this.with({ fallback: v, hasFallback: true });
  }
}
const kind = (k: Kind) => () => new Column(k);
export const t = {
  string: kind("string"),
  bool: kind("bool"),
  u8: kind("number"),
  u32: kind("number"),
  i32: kind("number"),
  f64: kind("number"),
  u64: kind("bigint"),
  i64: kind("bigint"),
  identity: kind("identity"),
  timestamp: kind("moment"),
  scheduleAt: kind("schedule"),
  byteArray: kind("object"),
  array: (of: Column | Record<string, Column>) =>
    new Column("array", { of: of instanceof Column ? of : new Column("object", { fields: of }) }),
  object: (_name: string, fields: Record<string, Column>) => new Column("object", { fields }),
};

/** A value as it is written down: JSON has no large numbers, identities or times. */
export function flat(c: Column, v: any): unknown {
  switch (c.kind) {
    case "bigint":
      return String(v);
    case "identity":
      return v.toHexString();
    case "moment":
      return String(v.microsSinceUnixEpoch);
    case "schedule":
      return v;
    case "array":
      return (v as unknown[]).map(x => flat(c.of!, x));
    case "object":
      return c.fields ? Object.fromEntries(Object.entries(c.fields).map(([k, f]) => [k, flat(f, v[k])])) : v;
    default:
      return v;
  }
}
export function unflat(c: Column, v: any): unknown {
  switch (c.kind) {
    case "bigint":
      return BigInt(v);
    case "identity":
      return new Who(String(v));
    case "moment":
      return new Moment(BigInt(v));
    case "array":
      return (v as unknown[]).map(x => unflat(c.of!, x));
    case "object":
      return c.fields ? Object.fromEntries(Object.entries(c.fields).map(([k, f]) => [k, unflat(f, v[k])])) : v;
    default:
      return v;
  }
}

// ---- tables

type Cols = Record<string, Column>;
export type TableDef = { name: string; cols: Cols; rowType: Column; pk: string };
export function table(opts: { name: string }, cols: Cols): TableDef {
  const pk = Object.keys(cols).find(k => cols[k]!.pk);
  if (!pk) throw new Error(`${opts.name} has no primary key`);
  return { name: opts.name, cols, rowType: new Column("object", { fields: cols }), pk };
}

export type Row = Record<string, any>;
/** How a value is told apart in an index, and what order it sorts in. */
const keyOf = (v: any): string | number | bigint => (typeof v === "object" && v ? v.toHexString() : v);
const before = (a: any, b: any) => (a < b ? -1 : a > b ? 1 : 0);
class Bucket {
  rows = new Map<string | number | bigint, Row>();
  private sorted: Row[] | null = null;
  put(k: string | number | bigint, r: Row) {
    if (this.sorted && !this.rows.has(k)) this.sorted = null;
    else if (this.sorted) {
      const i = this.sorted.indexOf(this.rows.get(k)!);
      if (i >= 0) this.sorted[i] = r;
      else this.sorted = null;
    }
    this.rows.set(k, r);
  }
  drop(k: string | number | bigint) {
    if (this.rows.delete(k)) this.sorted = null;
  }
  /** By primary key, so every phone goes through them alike. A copy: the rules delete while they look. */
  list(): Row[] {
    return [...(this.sorted ??= [...this.rows.keys()].sort(before).map(k => this.rows.get(k)!))];
  }
}

/** Two 32-bit halves of a hash of a text, quick and the same everywhere. For telling states apart, not for secrets. */
export function hash2(s: string): [number, number] {
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a >>> 0, b >>> 0];
}

export class Table {
  readonly def: TableDef;
  private db: LocalDb;
  private all = new Bucket();
  private by = new Map<string, Map<string | number | bigint, Bucket>>();
  next = 1n; // for made-up IDs
  [column: string]: any;
  constructor(def: TableDef, db: LocalDb) {
    this.def = def;
    this.db = db;
    for (const [col, c] of Object.entries(def.cols)) {
      if (c.indexed) this.by.set(col, new Map());
      if (c.pk)
        this[col] = {
          find: (v: any) => this.all.rows.get(keyOf(v)) ?? null,
          update: (r: Row) => this.change(r),
          delete: (v: any) => this.remove(keyOf(v)),
        };
      else if (c.only)
        this[col] = {
          find: (v: any) => {
            const k = keyOf(v);
            for (const r of this.all.rows.values()) if (keyOf(r[col]) === k) return r;
            return null;
          },
        };
      else if (c.indexed) this[col] = { filter: (v: any) => this.by.get(col)!.get(keyOf(v))?.list() ?? [] };
    }
  }
  get size() {
    return this.all.rows.size;
  }
  iter(): Row[] {
    return this.all.list();
  }
  count() {
    return BigInt(this.all.rows.size);
  }
  insert(given: Row): Row {
    const r: Row = {};
    for (const [col, c] of Object.entries(this.def.cols)) {
      let v = given[col];
      if (v === undefined) {
        if (!c.hasFallback) throw new Error(`${this.def.name}.${col} is missing`);
        v = c.fallback;
      }
      if (c.auto && !v) {
        v = c.kind === "bigint" ? this.next : Number(this.next);
        const was = this.next;
        this.next++;
        this.db.undo(() => {
          this.next = was;
        });
      }
      // A row that comes with its own number: the next one made here is past it.
      else if (c.auto && BigInt(v as bigint) >= this.next) {
        const was = this.next;
        this.next = BigInt(v as bigint) + 1n;
        this.db.undo(() => {
          this.next = was;
        });
      }
      r[col] = v;
    }
    const k = keyOf(r[this.def.pk]);
    if (this.all.rows.has(k)) throw new Error(`${this.def.name} has that row already`);
    for (const [col, c] of Object.entries(this.def.cols))
      if (c.only && this[col].find(r[col])) throw new Error(`${this.def.name}.${col} is taken`);
    Object.freeze(r);
    this.put(k, r);
    this.db.undo(() => this.take(k));
    return r;
  }
  private change(given: Row): Row {
    const k = keyOf(given[this.def.pk]),
      old = this.all.rows.get(k);
    if (!old) throw new Error(`${this.def.name} has no such row`);
    const r: Row = {};
    for (const col of Object.keys(this.def.cols)) r[col] = given[col] === undefined ? old[col] : given[col];
    Object.freeze(r);
    this.take(k);
    this.put(k, r);
    this.db.undo(() => {
      this.take(k);
      this.put(k, old);
    });
    return r;
  }
  private remove(k: string | number | bigint): boolean {
    const old = this.all.rows.get(k);
    if (!old) return false;
    this.take(k);
    this.db.undo(() => this.put(k, old));
    return true;
  }
  /** The row as it is written down and hashed: its values in the order of the columns. */
  written(r: Row): unknown[] {
    return Object.entries(this.def.cols).map(([col, c]) => flat(c, r[col]));
  }
  private put(k: string | number | bigint, r: Row) {
    this.all.put(k, r);
    this.db.count(this, r, 1);
    for (const [col, m] of this.by) {
      const v = keyOf(r[col]);
      let b = m.get(v);
      if (!b) m.set(v, (b = new Bucket()));
      b.put(k, r);
    }
  }
  private take(k: string | number | bigint) {
    const r = this.all.rows.get(k)!;
    this.all.drop(k);
    this.db.count(this, r, -1);
    for (const [col, m] of this.by) {
      const v = keyOf(r[col]),
        b = m.get(v);
      b?.drop(k);
      if (b && !b.rows.size) m.delete(v);
    }
  }
  /** Rows as they were written down, with columns added since filled in. */
  load(cols: string[], rows: unknown[][], next: string) {
    for (const row of rows) {
      const r: Row = {};
      for (const [col, c] of Object.entries(this.def.cols)) {
        const i = cols.indexOf(col);
        if (i >= 0) r[col] = unflat(c, row[i]);
        else if (c.hasFallback) r[col] = c.fallback;
        else throw new Error(`${this.def.name}.${col} is missing`);
      }
      this.put(keyOf(r[this.def.pk]), Object.freeze(r) as Row);
    }
    if (BigInt(next) > this.next) this.next = BigInt(next);
  }
}

// ---- the database

export class LocalDb {
  tables: Record<string, Table> = {};
  private steps: (() => void)[] | null = null;
  private a = 0;
  private b = 0; // the digest: the sum of every row's hash, so the order rows came in does not matter
  constructor(defs: Record<string, TableDef>) {
    for (const [k, d] of Object.entries(defs)) this.tables[k] = new Table(d, this);
  }
  undo(f: () => void) {
    this.steps?.push(f);
  }
  count(tb: Table, r: Row, by: 1 | -1) {
    const [x, y] = hash2(`${tb.def.name}|${JSON.stringify(tb.written(r))}`);
    this.a = (this.a + by * x) >>> 0;
    this.b = (this.b + by * y) >>> 0;
  }
  get digest() {
    return this.a.toString(16).padStart(8, "0") + this.b.toString(16).padStart(8, "0");
  }
  /** All of f, or none of it. */
  whole<T>(f: () => T): T {
    if (this.steps) return f();
    this.steps = [];
    try {
      return f();
    } catch (e) {
      const steps = this.steps;
      this.steps = null;
      for (let i = steps.length - 1; i >= 0; i--) steps[i]!();
      throw e;
    } finally {
      this.steps = null;
    }
  }
  context(sender: Who, atMs: number): Ctx {
    const ctx: Ctx = {
      onPhone: true,
      db: this.tables,
      sender,
      timestamp: new Moment(BigInt(atMs) * 1000n),
      withTx: f => f(ctx),
    };
    return ctx;
  }
}
export type Ctx = {
  onPhone: true;
  db: Record<string, any>;
  sender: Who;
  timestamp: Moment;
  withTx: <T>(f: (tx: Ctx) => T) => T;
};

// ---- what a module file makes of these

export type Reducer = { made: "reducer"; args: Record<string, Column>; run: (ctx: any, args: any) => void };
export type View = { made: "view"; name: string; run: (ctx: any) => Row[] };
export type Procedure = { made: "procedure"; args: Record<string, Column>; run: (ctx: any, args: any) => unknown };
export function schema(tables: Record<string, TableDef>) {
  return {
    tables,
    reducer: (...a: any[]): Reducer =>
      a.length === 1 ? { made: "reducer", args: {}, run: a[0] } : { made: "reducer", args: a.at(-2), run: a.at(-1) },
    view: (o: { name: string }, _type: unknown, run: (ctx: any) => Row[]): View => ({
      made: "view",
      name: o.name,
      run,
    }),
    procedure: (...a: any[]): Procedure => ({ made: "procedure", args: a[0], run: a.at(-1) }),
    clientConnected: (_f: unknown) => undefined,
    clientDisconnected: (_f: unknown) => undefined,
    init: (_f: unknown) => undefined,
  };
}
