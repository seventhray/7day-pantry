// The five stores the browser tests shop at. A new household starts with none, so the tests add them.
import type { Page } from "puppeteer-core";
import type { DbConnection } from "../web/src/module_bindings/index.ts";
import { asPhone } from "./phones.ts";

const FIVE: [name: string, kind: string][] = [
  ["Aldi", "aldi"],
  ["Walmart", "walmart"],
  ["BJ's", "bjs"],
  ["Sam's Club", "samsclub"],
  ["Amazon", "amazon"],
];
/** Added as the connection's phone would, in order. */
export async function addFive(conn: DbConnection) {
  for (const [name, kind] of FIVE)
    await (conn.reducers as any).addStore({
      changeId: "five" + crypto.randomUUID().slice(0, 12),
      clientAt: BigInt(Date.now()),
      storeUid: crypto.randomUUID().replace(/-/g, "").slice(0, 16),
      name,
      kind,
    });
}
/** For the household of a phone in the browser. */
export async function addFiveFor(p: Page) {
  const me = await asPhone(p);
  await addFive(me as unknown as DbConnection);
  me.disconnect();
}
