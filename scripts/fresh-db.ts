// Carries accounts and locked boxes from one database into a new, empty one (docs/ENCRYPTION.md, "Moving a household
// over", step 5), and compares every row after. Refuses while any household is still readable. Prints counts, never
// contents. Run by scripts/fresh-db.sh.
//   node scripts/fresh-db.ts <old url> <new url> <cli.toml with the owner's sign-in>
import crypto from "node:crypto";
import fs from "node:fs";
import { LEFT, TABLES, WORDS } from "./fresh-tables.ts";

const [from, to, cli] = process.argv.slice(2) as [string, string, string],
  DB = process.env.LIST_DB ?? "shopping";
const token = fs.readFileSync(cli, "utf8").match(/^spacetimedb_token\s*=\s*"([^"]+)"/m)![1]!,
  auth = { authorization: `Bearer ${token}` };
type Answer = { schema: { elements: { name: { some: string }; algebraic_type: any }[] }; rows: unknown[][] };
async function sql(url: string, q: string): Promise<Answer> {
  const r = await fetch(`${url}/v1/database/${DB}/sql`, { method: "POST", headers: auth, body: q });
  if (!r.ok) throw new Error(`${q.slice(0, 60)}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as Answer[])[0]!;
}
async function call(name: string, args: unknown) {
  const r = await fetch(`${to}/v1/database/${DB}/call/${name}`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${name}: ${r.status} ${(await r.text()).slice(0, 300)}`);
}

const camel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
/** A value as loadRows takes it, by the type the server says its column has. */
function tagged(type: any, v: any): unknown {
  if ("U64" in type || "I64" in type) return { n: String(v) };
  if ("Array" in type) return { b: Array.isArray(v) ? Buffer.from(v).toString("hex") : String(v).replace(/^0x/, "") };
  const el = type.Product?.elements?.[0]?.name?.some,
    inner = Array.isArray(v) ? v[0] : (v?.[el] ?? v);
  if (el === "__identity__") return { i: String(inner).replace(/^0x/, "") };
  if (el === "__timestamp_micros_since_unix_epoch__") return { t: String(inner) };
  if (type.Product) throw new Error(`a column of a kind not known here: ${el}`);
  return v;
}
const read = async (url: string, tb: string) => {
  const a = await sql(url, `SELECT * FROM ${tb}`),
    cols = a.schema.elements.map(e => [camel(e.name.some), e.algebraic_type] as const);
  return a.rows.map(r => JSON.stringify(Object.fromEntries(cols.map(([n, t], i) => [n, tagged(t, r[i])])))).sort();
};

const views = (await sql(from, "SELECT view_name FROM st_view")).rows.map(r => String(r[0]));
const known = new Set([...TABLES, ...WORDS, ...Object.keys(LEFT), ...views]),
  odd = (await sql(from, "SELECT table_name, table_type FROM st_table")).rows.filter(
    ([n, t]) => !/system/i.test(JSON.stringify(t)) && !String(n).startsWith("st_") && !known.has(String(n)),
  );
if (odd.length)
  throw new Error(`nobody has said what becomes of ${odd.map(r => r[0]).join(", ")}: scripts/fresh-tables.ts`);
for (const tb of WORDS) {
  const n = (await sql(from, `SELECT * FROM ${tb}`)).rows.length;
  if (n) throw new Error(`${tb} still has ${n} rows: a household is not encrypted yet`);
}
const homes = await read(from, "household"),
  locked = await read(from, "sealed_home");
if (homes.length !== locked.length) throw new Error(`${homes.length - locked.length} households are not encrypted yet`);
// The highest number given out, also to rows deleted since: the server's own count, when it is higher than any row's.
const given = new Map(
  (await sql(from, "SELECT sequence_name, allocated FROM st_sequence")).rows.map(r => [String(r[0]), Number(r[1])]),
);
const most = async (tb: string) =>
  (await sql(from, `SELECT id FROM ${tb}`)).rows.reduce(
    (a, r) => Math.max(a, Number(r[0])),
    given.get(`${tb}_id_seq`) ?? 0,
  );
await call("load_start", [
  await most("household"),
  await most("account"),
  await most("membership"),
  await most("feedback"),
]);
/**
 * The longest box, in hex, that goes in one call: the server takes no request over 2 MB. (LIST_PIECE: a smaller one,
 * for the test.)
 */
const PIECE = Number(process.env.LIST_PIECE) || 800_000;
const sum = (rows: string[]) => crypto.createHash("sha256").update(rows.join("\n")).digest("hex");
for (const tb of TABLES) {
  const rows = await read(from, tb);
  let part: string[] = [],
    size = 0,
    split = 0;
  const send = async () => {
    if (part.length) await call("load_rows", [camel(tb), part]);
    part = [];
    size = 0;
  };
  for (const r of rows) {
    const box = r.length > PIECE ? (JSON.parse(r) as { key: string; box: { b: string } }) : null;
    if (!box?.box) {
      part.push(r);
      if ((size += r.length) > 1_000_000) await send();
      continue;
    }
    // Longer than one call may be: the row with the start of its box, and the rest after it.
    split++;
    await call("load_rows", [camel(tb), [JSON.stringify({ ...box, box: { b: box.box.b.slice(0, PIECE) } })]]);
    for (let at = PIECE; at < box.box.b.length; at += PIECE)
      await call("load_box", [camel(tb), box.key, box.box.b.slice(at, at + PIECE)]);
  }
  await send();
  const there = await read(to, tb);
  if (sum(rows) !== sum(there))
    throw new Error(`${tb}: ${rows.length} rows went, ${there.length} arrived, and they are not the same`);
  console.log(`  ${tb}: ${rows.length}${split ? `, ${split} of them in pieces` : ""}`);
}
await call("load_done", []);
console.log("every row is the same in the new database");
