// A household that nobody opens, as people see it: what Household says, the notice on the list, and a device whose
// household the server deleted. The rule itself is tested in keeper.test.ts. Needs the development server.
//   npm run test:unopened
import { execFileSync } from "node:child_process";
import { audit } from "./audit.ts";
import { APP, add, begin, check, db, done, houseOf, menu, phone, root, sleep, tap, text, until } from "./household.ts";

const line = (time: string) => `If no one in this household opens the app for ${time}, the household will be deleted.`,
  /** The numbers in a column. */
  numbers = (q: string) =>
    db(q)
      .split("\n")
      .map(l => l.trim())
      .filter(l => /^\d+$/.test(l))
      .map(Number),
  says = (s: string, what: string) => s.replace(/\s+/g, " ").includes(what);

const ann = await phone("Ann");
await begin(ann, "Ann");
await menu(ann, "Household");
check("a new household hears of 30 days", await until(ann, s => says(s, line("30 days"))), await text(ann));
await tap(ann, "Done");
check("the list doesn't speak of it on the first day", !says(await text(ann), "opens the app"), await text(ann));
for (const x of ["Milk", "Eggs", "Bread", "Rice", "Tea"]) await add(ann, x);
await until(ann, s => s.includes("Tea"));
await sleep(800);
await menu(ann, "Household");
check("…after 5 changes too", await until(ann, s => says(s, line("30 days"))), await text(ann));
await tap(ann, "Done");
await add(ann, "Salt");
await until(ann, s => s.includes("Salt"));
await menu(ann, "Household");
check("…and after the sixth, of 12 months", await until(ann, s => says(s, line("12 months"))), await text(ann));
await ann.evaluate(() =>
  [...document.querySelectorAll("p")].find(p => /opens the app/.test(p.textContent ?? ""))?.scrollIntoView(),
);
await sleep(600); // the sheet has come up
await ann.screenshot({ path: "tests/screens/unopened-1-household.png" });
await tap(ann, "Done");

const h = await houseOf(ann);
db(`UPDATE membership SET joined_at = ${Date.now() - 2 * 86_400_000} WHERE household_id = ${h}`);
await ann.reload();
check("a day later the list says it", await until(ann, s => says(s, line("12 months"))), await text(ann));
await ann.screenshot({ path: "tests/screens/unopened-2-list.png" });
await audit(ann, "the notice", check);
await tap(ann, "Got it");
check("…until it is read", await until(ann, s => !says(s, "opens the app")), await text(ann));
await ann.reload();
await until(ann, s => s.includes("Salt"));
await sleep(500);
check("…and not again", !says(await text(ann), "opens the app"), await text(ann));

// Nobody opens it for a year, and the seven days are over
const over = Date.now() - 1000;
await ann.goto("about:blank");
await sleep(500);
const today = Math.floor(Date.now() / 86_400_000),
  since = numbers("SELECT day FROM unopened_since")[0]!;
db(`UPDATE unopened_since SET day = ${today - 1000}`);
for (const id of numbers(`SELECT account_id FROM membership WHERE household_id = ${h}`))
  db(`UPDATE last_day SET day = ${today - 372} WHERE account_id = ${id}`);
if (numbers(`SELECT household_id FROM household_state WHERE household_id = ${h}`).length)
  db(`UPDATE household_state SET delete_at = ${over}, delete_by = '' WHERE household_id = ${h}`);
else db(`INSERT INTO household_state (household_id, join_off, delete_at, delete_by) VALUES (${h}, false, ${over}, '')`);
const timer = { id: 0, at: { Time: { __timestamp_micros_since_unix_epoch__: 1 } }, household_id: Number(h) };
execFileSync(
  "bin/stdb",
  ["call", "-s", "http://127.0.0.1:3011", "shopping-dev", "end_household", JSON.stringify(timer)],
  { cwd: root, stdio: "ignore" },
);
db(`UPDATE unopened_since SET day = ${since}`);
check("the server has deleted it", numbers(`SELECT id FROM household WHERE id = ${h}`).length === 0);
await ann.goto(APP);
const why =
  "The server deleted your household because no one opened the app for 12 months. Your lists, recipes and meals are still on this device.";
check("the device says why, and that it still has everything", await until(ann, s => says(s, why)), await text(ann));
await ann.screenshot({ path: "tests/screens/unopened-3-deleted.png" });
await audit(ann, "that screen", check);
await tap(ann, "Restore household");
await until(ann, s => s.includes("Save it somewhere"), 15_000);
await tap(ann, "Later");
check(
  "Restore household brings the list back",
  await until(ann, s => s.includes("Milk") && s.includes("Salt") && !says(s, "deleted your household"), 15_000),
  await text(ann),
);
await done();
