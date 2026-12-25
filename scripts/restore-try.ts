// Uses a restored server as two devices would (scripts/restore-test.sh): one starts an encrypted household and adds an
// item, another joins it and reads the item back. On a scratch copy only.
//   node --import tsx --import ./tests/with-rules.mjs scripts/restore-try.ts <http://127.0.0.1:port>
import { DbConnection } from "../web/src/module_bindings/index.ts";
import { openDisk0 } from "../tests/memory-disk.ts";
import { VIEWS } from "../shared/views.ts";
import { Keeper, wireOf, type Events } from "../shared/keeper.ts";

const url = process.argv[2] ?? "";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || url.endsWith(":3030"))
  throw new Error("a copy on this computer only, and not the live server");
const id = () => crypto.randomUUID().replaceAll("-", ""),
  until = async (what: string, f: () => boolean) => {
    for (const end = Date.now() + 15_000; !f(); await new Promise(r => setTimeout(r, 25)))
      if (Date.now() > end) throw new Error(what);
  };

async function device() {
  const { c, who } = await new Promise<any>((res, rej) =>
    DbConnection.builder()
      .withUri(url.replace("http", "ws"))
      .withDatabaseName("shopping")
      .onConnect((c, who) => res({ c, who: who.toHexString() }))
      .onConnectError((_c, e) => rej(e))
      .build(),
  );
  await new Promise<void>((res, rej) =>
    c
      .subscriptionBuilder()
      .onApplied(() => res())
      .onError(() => rej(new Error("it can't be subscribed to")))
      .subscribe(VIEWS.map(v => `SELECT * FROM ${v}`)),
  );
  const d = { wire: wireOf(c, who), disk: openDisk0(), k: undefined as Keeper | undefined };
  for (const t of ["mySealed", "mySealedKey"])
    for (const w of ["onInsert", "onDelete", "onUpdate"]) c.db[t][w]?.(() => setTimeout(() => void d.k?.sync(), 0));
  return d;
}
const on: Events = {
  changed() {},
  settled() {},
  tell() {},
  broke: e => console.error((e as Error)?.message ?? e),
};

try {
  const one = await device(),
    two = await device(),
    listUid = id(),
    changeId = id();
  one.k = await Keeper.start(one.wire, one.disk, on, {
    name: "Restore",
    label: "",
    home: "Test",
    listUid,
    currency: "USD",
    measures: "us",
  });
  one.k.attach(one.wire);
  await until("the household did not start", () => one.k!.standing === "current");
  const said = await one.k.send(changeId, "addItem", {
    changeId,
    clientAt: Date.now(),
    listUid,
    itemUid: id(),
    name: "Restored",
    qty: 1,
    note: "",
  });
  if (said.refused || said.void) throw new Error(said.refused ?? said.void);
  two.k = await Keeper.join(two.wire, two.disk, on, { code: await one.k.invite(), name: "Second", label: "" });
  two.k.attach(two.wire);
  await until("the second device did not get the item", () =>
    two.k!.home.view("my_items").some(x => x.name === "Restored"),
  );
  console.log("  a new encrypted household: started, changed, and read back by a second device");
  process.exit(0);
} catch (e) {
  console.error(`  ${(e as Error)?.message ?? e}`);
  process.exit(1);
}
