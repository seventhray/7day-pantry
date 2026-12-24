// Asking SpacetimeDB: whose token this is, and rows read as the database's owner.
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { json } from "./http.ts";
import { OWNER_FILE, STDB, DB } from "./settings.ts";

export const TOKEN_PATH = "/v1/identity/websocket-token";

const ownerToken = () =>
  (fs.readFileSync(OWNER_FILE, "utf8").match(/^spacetimedb_token\s*=\s*"([^"]+)"/m) ?? [])[1] ?? "";

/** The identity of a phone's saved token, once SpacetimeDB has accepted the token; null otherwise. */
export async function identityOf(auth: string | undefined): Promise<string | null> {
  if (typeof auth !== "string" || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)) return null;
  const r = await fetch(new URL(TOKEN_PATH, STDB), { method: "POST", headers: { authorization: auth } }).catch(
    () => null,
  );
  if (!r?.ok) return null;
  try {
    const hex = JSON.parse(Buffer.from(auth.split(".")[1], "base64url").toString()).hex_identity;
    return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
  } catch {
    return null;
  }
}

/** Rows of a query, read as the database owner. Only called with values checked against strict patterns. */
export async function sql(query: string): Promise<unknown[][]> {
  const r = await fetch(new URL(`/v1/database/${DB}/sql`, STDB), {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken()}` },
    body: query,
  });
  if (!r.ok) throw new Error(`sql ${r.status}`);
  return ((await r.json()) as { rows?: unknown[][] }[])[0]?.rows ?? [];
}

/** The phone and its household, or null once refused. */
export async function sender(req: IncomingMessage, res: ServerResponse): Promise<{ id: string; hh: string } | null> {
  const id = await identityOf(req.headers.authorization);
  if (!id) {
    json(res, 401, { error: "not signed in" });
    return null;
  }
  const [m] = await sql(`SELECT household_id FROM member WHERE identity = 0x${id}`);
  if (!m) {
    json(res, 403, { error: "this device is not in a household" });
    return null;
  }
  return { id, hh: String(m[0]).replace(/\D/g, "") };
}
