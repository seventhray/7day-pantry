// Which sections a wide screen shows in its second column (web/src/columns.ts).
//   npx tsx tests/columns.test.ts
import { split } from "../web/src/columns.ts";

let passed = 0,
  failed = 0;
const is = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${JSON.stringify(got)}, not ${JSON.stringify(want)})`}`);
};
const parts = (s: string) => [...s.matchAll(/(\w)(\d+)/g)].map(m => ({ id: m[1]!, items: Number(m[2]) }));
const at = (s: string) => split(parts(s), "plan", null).at;

is("nothing, and one section", [at(""), at("a9")], [0, 1]);
is("two sections, one each", at("a1b20"), 1);
is("a long one first", at("a9b2c2d2"), 1);
is("a long one last", at("a2b2c2d9"), 3);
is("the first is the longer one of two that are as even", at("a2b2c2"), 2);
is("headings take room too", at("a4b1c1d1"), 1);

const first = split(parts("a4b1c1d2e2"), "plan", null),
  after = (s: string, view = "plan") => split(parts(s), view, first).second.join("");
is("as even as it goes", first.second.join(""), "cde");
is("checked off, the rest stay in their columns", [after("a4b1c1d1"), split(parts("a1b1c1d2e2"), "plan", first).at], ["cde", 2]); // prettier-ignore
is("…also when the second's first section is done", split(parts("a4b1d2e2"), "plan", first).at, 2);
is("…and what is bought goes on at the end", split(parts("a3b1c1d2e2z1"), "plan", first).at, 2);
is("with a column empty, it is made anew", [after("a4b1"), after("c1d2e2")], ["b", "e"]);
is("…and with items added", after("a4b1c1d2e9"), "e");
is("…and for another list", after("a4b1c1d1", "shop"), "bcd");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
