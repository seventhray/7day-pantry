// A household whose room on the server is used up: it says so once, everything small goes on, deleting
// makes room, and then what waited goes. Needs npm run dev.
//   npm run test:full
import { fileURLToPath } from "node:url";
import { HOME_MAX } from "../shared/room.ts";
import {
  APP,
  add,
  begin,
  check,
  db,
  done,
  houseOf,
  inviteFrom,
  phone,
  put,
  root,
  sleep,
  tap,
  text,
  until,
} from "./household.ts";

const pam = await phone("Pam"),
  sam = await phone("Sam");
await begin(pam, "Pam");
await add(pam, "Papaya");
const invite = await inviteFrom(pam);
await sam.goto(`${APP}/join#${invite}`);
await put(sam, "input[autocomplete=given-name]", "Sam");
await tap(sam, "Join");
check("two are in the household", await until(sam, s => s.includes("last four characters"), 15_000));
await tap(sam, "Later");
await until(sam, s => s.includes("Papaya"));
const S = (js: string) => pam.evaluate(`import("/src/store.ts").then(async S => { ${js} })`),
  recipe = (name: string, big = 0) =>
    JSON.stringify({
      name,
      source: "",
      servings: "",
      tags: "",
      ingredients: "1 egg",
      steps: "Cook it. " + "Stir. ".repeat(big),
      notes: "",
    });
await S(`await S.saveRecipes([${recipe("Old soup")}, ${recipe("Old pie")}])`);
await tap(sam, "Recipes");
check(
  "(their recipes)",
  await until(sam, s => s.includes("Old soup") && s.includes("Old pie"), 10_000),
  await text(sam),
);
const hid = await houseOf(pam),
  bytes = () => Number(/(\d+)\s*$/.exec(db(`SELECT bytes FROM sealed_home WHERE household_id = ${hid}`).trim())?.[1]);
// Uploads that never came to an end take up all the room
await pam.evaluate(
  `import("/@fs${root}shared/keeper.ts").then(m => { const P = m.Keeper.prototype, send = P.send, take = P.snapshot; window.__asked = {}; window.__shots = 0; P.send = function (id, op, args) { window.__k = this; window.__asked[op] = (window.__asked[op] ?? 0) + 1; return send.call(this, id, op, args); }; P.snapshot = function () { window.__shots++; return take.call(this); }; })`,
);
await add(pam, "Quince");
await until(pam, s => s.includes("Quince"));
await sleep(500);
await pam.evaluate(async () => {
  const k = (window as any).__k;
  for (let i = 0; i < 8; i++)
    await k.wire.call("putPart", {
      home: k.me.home,
      id: i.toString(16).repeat(32),
      epoch: k.wire.home().epoch,
      box: new Uint8Array(4 * 1024 * 1024),
    });
});
check("(the household is full)", bytes() > HOME_MAX, bytes());
await S(
  `window.__done = 0; void S.saveRecipes([${recipe("New stew", 40)}, ${recipe("New tart", 40)}], p => { window.__p = p; }).then(() => { window.__done = 1; })`,
);
check(
  "in a full household it says so",
  await until(pam, s => s.includes("Your household has no storage left."), 10_000),
  await text(pam),
);
await pam.screenshot({ path: fileURLToPath(new URL("./screens/full-1.png", import.meta.url)) });
await sleep(700);
check(
  "…saving recipes comes to an end, and they are kept to be sent",
  await pam.evaluate(() => (window as any).__done === 1 && (window as any).__p.queued === 2),
  JSON.stringify(await pam.evaluate(() => (window as any).__p)),
);
await add(pam, "Radish");
await tap(sam, "Plan");
check("…the lists go on", await until(sam, s => s.includes("Radish"), 8000), await text(sam));
const asked = () =>
    pam.evaluate(() => JSON.stringify([(window as any).__asked.putRecipes ?? 0, (window as any).__shots])),
  n = await asked();
await sleep(11_000);
check(
  "…and the server is not asked again and again",
  (await asked()) === n && JSON.parse(n)[0] === 0,
  `${n} ${await asked()}`,
);
check("…someone can still be kept out", (await S(`return S.setJoining(false)`)) === "", await text(pam));
check(
  "…and another device opens the household as before",
  !!(await sam.reload()) && (await until(sam, s => s.includes("Radish"), 10_000)),
  await text(sam),
);
check("(still full, and it still says so)", bytes() > HOME_MAX && /no storage left/.test(await text(pam)), bytes());
// The uploads are a day old now: the next snapshot takes them away
db(`UPDATE sealed_part SET at = 0 WHERE household_id = ${hid}`);
await S(`const r = window.__k.home.view("my_recipes").find(r => r.name === "Old soup"); S.deleteRecipe(r)`);
check(
  "deleting a recipe makes room, and what waited goes",
  (await until(pam, s => !/no storage left/.test(s), 15_000)) && bytes() < HOME_MAX / 2,
  `${bytes()} ${await text(pam)}`,
);
await tap(sam, "Recipes");
check(
  "…to the others too",
  await until(sam, s => s.includes("New stew") && s.includes("New tart") && !s.includes("Old soup"), 12_000),
  await text(sam),
);
await done();
