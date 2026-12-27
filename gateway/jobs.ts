import type { ServerResponse, IncomingMessage } from "node:http";
import { storeCurrency, CURRENCIES } from "../shared/money.ts";
import { clean, codesOf } from "../shared/receipt-names.ts";
import { scriptFor } from "../shared/reader-files.ts";
import { domainOf } from "../shared/stores.ts";
import { sql, sender, identityOf } from "./database.ts";
import { has, NOT_HERE } from "./extras.ts";
import { json, readBody, urlOf, raw } from "./http.ts";
import { fileIsImage } from "./imports.ts";
import { Queue, type Refusal } from "./queue.ts";
import type { Task } from "./reader.ts";
import type { HouseholdNames } from "./receipts.ts";
import { PICTURES } from "./settings.ts";
import { meter } from "./work.ts";

// What people send to be read: receipt photos and screenshots, and files, pasted text and recipe links. The reading
// happens in other processes (queue.ts, reader.ts), one line for pictures and one for the rest, so a receipt never
// holds up an import and neither holds up the list. A picture or a file is a job: the phone hands it in and asks for
// the answer, or cancels it with DELETE; Cloudflare holds no request long enough for a hard receipt. Text and links are
// quick and answered at once. Everything stays in memory, is dropped once read, and answers are kept ten minutes, for
// the phone that sent them only. A receipt is read even if its phone has gone away, and its answer kept a day or until
// the phone has it; the photo never is.
const pictures: Queue = new Queue({
  name: "pictures",
  timeoutMs: 345_000,
  maxWaiting: 12,
  perHour: PICTURES,
  added: meter.line("pictures", () => pictures.length),
  done: (kind, waited, took, ok) => meter.did(kind === "picture" ? "pictures" : "receipts", waited, took, ok),
});

const files = new Queue({ name: "files", timeoutMs: 60_000, maxWaiting: 12, perHour: 90 });

const MAX_RECEIPT = 4 * 1024 * 1024;

const REFUSED: Record<Refusal, [number, string]> = {
  busy: [503, "Busy. Try again in a few minutes."],
  household: [429, "Several are being read already. Try again soon."],
  hourly: [429, "Too many this hour. Try again later."],
};

/**
 * Take in what a phone sends and put it in line: its place is held while it uploads, and given back when it is refused,
 * or when read gives null (it belongs in the other line).
 */
async function takeIn(
  q: Queue,
  who: { id: string; hh: string },
  res: ServerResponse,
  read: () => Promise<Task | [number, string] | null>,
  lasting = false,
): Promise<string | null> {
  const no = q.enter(who.hh);
  if (no) {
    json(res, REFUSED[no][0], { error: REFUSED[no][1] });
    return null;
  }
  let task: Task | [number, string] | null;
  try {
    task = await read();
  } catch (e) {
    q.leave(who.hh);
    throw e;
  }
  if (!task) {
    q.leave(who.hh);
    return null;
  }
  if (Array.isArray(task)) {
    q.leave(who.hh);
    json(res, task[0], { error: task[1] });
    return null;
  }
  return q.add(who.id, who.hh, task, lasting);
}

/** What the household calls things, sent along with its receipt: the reader has no way into the database. */
async function namesOf(hh: string): Promise<HouseholdNames> {
  const names = new Set<string>();
  for (const [n] of await sql(`SELECT name FROM item WHERE household_id = ${hh}`)) names.add(String(n));
  const known = (await sql(`SELECT name, count, hk FROM known_item WHERE household_id = ${hh}`)).sort(
    (a, b) => Number(b[1]) - Number(a[1]),
  );
  for (const [n] of known) {
    if (names.size >= 400) break;
    names.add(String(n));
  }
  const storeName = new Map(
      (await sql(`SELECT uid, name FROM store WHERE household_id = ${hh}`)).map(r => [String(r[0]), String(r[1])]),
    ),
    stores = [...storeName.values()];
  const byKey = new Map(known.map(([n, , hk]) => [String(hk).split(":").slice(1).join(":"), String(n)]));
  const codes = codesOf(
    (await sql(`SELECT code, key, store_uid FROM store_price WHERE household_id = ${hh}`)).flatMap(
      ([code, key, at]) => {
        const item = byKey.get(String(key));
        return item ? [{ code: String(code ?? ""), store: storeName.get(String(at)) ?? "", item }] : [];
      },
    ),
  );
  const [region] = await sql(`SELECT currency FROM household_region WHERE household_id = ${hh}`),
    home = String(region?.[0] ?? "") || "USD",
    money = new Map<string, string>();
  const sites = new Map(
    (await sql(`SELECT store_uid, site, currency FROM store_site WHERE household_id = ${hh}`)).map(r => [
      String(r[0]),
      r,
    ]),
  );
  for (const [uid, name, kind] of await sql(`SELECT uid, name, kind FROM store WHERE household_id = ${hh}`)) {
    const w = sites.get(String(uid)),
      c = storeCurrency(String(w?.[2] ?? ""), domainOf({ kind: String(kind), site: String(w?.[1] ?? "") }), home);
    if (c !== home) money.set(String(name), c);
  }
  const printed = new Map(
    (await sql(`SELECT text, name FROM receipt_name WHERE household_id = ${hh}`)).map(([t, n]) => [
      String(t),
      String(n),
    ]),
  );
  // Other names an item goes by: a line may say any of them.
  const also = new Map<string, string>();
  for (const [n, target] of await sql(`SELECT name, target FROM also_called WHERE household_id = ${hh}`)) {
    const main = byKey.get(String(target));
    if (main) {
      also.set(String(n).toLowerCase(), main);
      names.add(String(n));
      names.add(main);
    }
  }
  return { names: [...names], also, stores, codes, printed, currency: home, money };
}

/** All a phone of an encrypted household sends along with a photo: the currency it counts in. */
function withoutNames(req: IncomingMessage): HouseholdNames {
  const c = String(req.headers["x-currency"] ?? "");
  return {
    names: [],
    stores: [],
    codes: new Map(),
    printed: new Map(),
    also: new Map(),
    currency: CURRENCIES.includes(c) ? c : "USD",
    money: new Map(),
  };
}

/** "uk-UA,uk;q=0.9,en;q=0.8" */
const scriptOf = (req: IncomingMessage) =>
  scriptFor(
    String(req.headers["accept-language"] ?? "")
      .split(",", 10)
      .map(l => l.split(";")[0]!.trim()),
  );

export async function receiptStart(req: IncomingMessage, res: ServerResponse) {
  const who = await sender(req, res);
  if (!who) return;
  const job = await takeIn(
    pictures,
    who,
    res,
    async () => {
      // Versions before 1.2.0 asked here what the lines of a receipt are.
      if (/^application\/json/.test(req.headers["content-type"] ?? "")) return [404, NOT_HERE.error];
      if (!has.receipts) return [404, NOT_HERE.error];
      let image: Buffer;
      try {
        image = await readBody(req, MAX_RECEIPT);
      } catch {
        return [413, "That photo is too big."];
      }
      if (image.length < 1000 || image[0] !== 0xff || image[1] !== 0xd8) return [400, "That isn't a JPEG photo."];
      if (urlOf(req).searchParams.get("rows") === "1")
        return { kind: "rows", image, household: { ...withoutNames(req), script: scriptOf(req) } };
      return { kind: "receipt", image, household: { ...(await namesOf(who.hh)), script: scriptOf(req) } };
    },
    true,
  ); // it is read while the app is used for something else, or closed
  if (job) json(res, 202, { job });
}

/** Nothing an import reads is kept: the phone saves what the person chooses. */
export async function importStart(req: IncomingMessage, res: ServerResponse) {
  const who = await sender(req, res);
  if (!who) return;
  const q = urlOf(req).searchParams,
    type = q.get("type") ?? "",
    name = (q.get("name") ?? "").slice(0, 200);
  if (type !== "text" && type !== "link" && type !== "file") return json(res, 400, { error: "bad request" });
  // Files are read on the device; only a picture comes here.
  const max = type === "file" ? 8 * 1024 * 1024 : type === "text" ? 1024 * 1024 : 4096;
  let picture: Buffer | null = null;
  const job = await takeIn(files, who, res, async () => {
    let body: Buffer;
    try {
      body = await readBody(req, max);
    } catch {
      return [413, type === "file" ? "File too large. The maximum size is 8 MB." : "That's too much text at once."];
    }
    if (type === "link") return { kind: "link", url: body.toString("utf8") };
    if (type === "file" && fileIsImage(body)) {
      if (!has.pictures) return [404, NOT_HERE.error];
      if (body.length > 8 * 1024 * 1024) return [413, "That picture is too big."];
      picture = body;
      return null; // it goes in the pictures' line, below
    }
    return { kind: "file", body, name: type === "text" ? "" : name };
  });
  if (picture) {
    const pj = await takeIn(pictures, who, res, async () => ({ kind: "picture", image: picture! }));
    if (pj) json(res, 202, { job: pj });
    return;
  }
  if (!job) return;
  if (type === "file") return json(res, 202, { job });
  // Text and links: the request waits for the answer. A phone that hangs up cancels it.
  res.on("close", () => {
    if (!res.writableEnded) files.cancel(job, who.id);
  });
  const j = files.get(job, who.id)!;
  await j.finished;
  if (res.destroyed) return;
  if (j.state === "done") raw(res, j.json!);
  else
    json(res, 200, {
      items: [],
      recipes: [],
      note:
        type === "link"
          ? "That page could not be read. Copy the recipe's text and paste it instead."
          : "Couldn't read that text.",
    });
}

const FAILED = {
  receipt: {
    slow: "This receipt took too long to read. A long receipt reads faster in two photos, top half and bottom half.",
    broken: "The receipt could not be read. Try a sharper, flatter photo in good light.",
  },
  picture: { slow: "Took too long. Try again.", broken: "Couldn't read it. Try a sharper picture." },
  file: { slow: "Took too long. Try a smaller file.", broken: "Couldn't read that file." },
};

/** GET asks how a job is doing: waiting (and how many are ahead), reading, done or failed. DELETE cancels it. */
export async function jobRequest(req: IncomingMessage, res: ServerResponse, what: "receipt" | "import", id: string) {
  const phone = await identityOf(req.headers.authorization);
  const q = phone && pictures.get(id, phone) ? pictures : files,
    j = phone ? q.get(id, phone) : null;
  if (!phone || !j) return json(res, 404, { error: `no such ${what}` });
  if (req.method === "DELETE") {
    q.cancel(id, phone);
    return json(res, 200, { state: "cancelled" });
  }
  if (j.state === "done") return raw(res, `{"state":"done","${what === "receipt" ? "receipt" : "result"}":${j.json}}`);
  if (j.state === "failed")
    return json(res, 200, {
      state: "failed",
      error:
        FAILED[what === "receipt" ? "receipt" : q === pictures ? "picture" : "file"][
          j.why === "slow" ? "slow" : "broken"
        ],
    });
  json(res, 200, j.state === "waiting" ? { state: "waiting", ahead: q.ahead(id) } : { state: "reading" });
}
