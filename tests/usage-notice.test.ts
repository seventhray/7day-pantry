// The notice about the daily totals (LIST_USAGE_FROM), as people see it: once, and only those who were here before.
// Needs the development server.
//   npm run test:usage-notice
import { audit } from "./audit.ts";
import { APP, add, begin, check, done, phone, sleep, tap, text, until } from "./household.ts";

const DAY = 86_400_000,
  day = (at: number) => new Date(at).toISOString().slice(0, 10),
  says = (s: string) => /Starting .* the server counts households/.test(s);
const ann = await phone("Ann");
// The page as a server gives it that has set this day
let from = "";
await ann.setRequestInterception(true);
ann.on("request", r => {
  if (r.resourceType() !== "document" || !from) return void r.continue();
  void fetch(r.url())
    .then(x => x.text())
    .then(html =>
      r.respond({
        contentType: "text/html",
        body: html.replace("</title>", `</title><meta name="usage-from" content="${from}">`),
      }),
    );
});
const reload = async (at: number) => {
  from = day(at);
  await ann.goto(APP);
  await until(ann, s => s.includes("Milk"));
  await sleep(500);
  return text(ann);
};

await begin(ann, "Ann");
await add(ann, "Milk");
await sleep(500);
check("a server that keeps no totals says nothing", !says(await text(ann)), await text(ann));
check("someone who came after that day isn't told", !says(await reload(Date.now() - 2 * DAY)), await text(ann));
check("someone who came on that day is", says(await reload(Date.now())), await text(ann));
check("…and someone who was here before", says(await reload(Date.now() + 7 * DAY)), await text(ann));
await ann.screenshot({ path: "tests/screens/usage-notice.png" });
await audit(ann, "the notice", check);
await tap(ann, "Got it");
check("…until it is read", await until(ann, s => !says(s)), await text(ann));
check("…and not again", !says(await reload(Date.now() + 7 * DAY)), await text(ann));
await done();
