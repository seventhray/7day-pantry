// The extras that come as containers, as docs/SELF-HOSTING.md says to turn them on: product search, and receipts read on
// the server. Under a name of its own, so a server that runs here is left alone. Search engines may turn a test away, so
// what they find isn't checked.
//   npm run test:container-extras      needs Docker or Podman with Compose. COMPOSE=<command> if it isn't "docker compose"
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL, SCRIPTS, scriptFiles, type Script } from "../shared/reader-files.ts";

const PORT = 4282,
  APP = `http://localhost:${PORT}`,
  root = fileURLToPath(new URL("..", import.meta.url)),
  compose = process.env.COMPOSE ?? "docker compose";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + String(extra).slice(0, 500) + ")" : ""}`);
};
const run = (what: string, extras = "search,receipts", input?: Buffer) =>
  execSync(`${compose} -p pantry-extras-test ${what}`, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, LIST_PORT: String(PORT), COMPOSE_PROFILES: extras },
    input: input ?? "",
    stdio: ["pipe", "pipe", process.env.LOUD ? "inherit" : "pipe"],
    maxBuffer: 1 << 26,
  });
/** What a program in one of the containers says; its error, if it fails. */
const inside = (service: string, program: string, code: string, input?: Buffer) => {
  try {
    return run(`exec -T ${service} ${program} '${code}'`, undefined, input).trim();
  } catch (e) {
    return `failed: ${(e as { stderr?: string }).stderr || e}`;
  }
};
process.on("exit", () => {
  try {
    run("down -v");
  } catch (e) {
    console.log(String(e));
  }
});
/** The extras the app is told it lacks; null while the server doesn't answer. */
async function without(ms = 60_000): Promise<string[] | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    const page = await fetch(APP).then(
      r => (r.ok ? r.text() : ""),
      () => "",
    );
    if (page) return (/<meta name="without" content="([^"]*)"/.exec(page)?.[1] ?? "").split(" ").filter(Boolean);
  }
  return null;
}

run("build");
run("up -d");
const lacks = await without();
check(
  "with both extras the app shows them",
  !!lacks && !["search", "receipts", "reader"].some(e => lacks.includes(e)),
  lacks ?? run("logs"),
);
check("…and hides what needs a language model", !!lacks?.includes("pictures"), lacks);
{
  const sizes = await Promise.all(
    [...Object.values(MODEL), ...Object.keys(SCRIPTS).map(s => scriptFiles(s as Script).read)].map(f =>
      fetch(`${APP}/ocr-models/${f}`).then(async r => (r.ok ? (await r.arrayBuffer()).byteLength : 0)),
    ),
  );
  check(
    "a device can fetch what it needs to read receipts itself",
    sizes.every(n => n > 100_000),
    sizes,
  );
}
const asking = (url: string, more = "") =>
  `const parts = []; process.stdin.on("data", d => parts.push(d)).on("end", async () => { const r = await fetch("${url}"${more}); console.log(r.status + " " + await r.text()); })`;
let read = "";
for (let i = 0; i < 40 && !read.startsWith("200"); i++) {
  read = inside(
    "pantry",
    "node -e",
    asking("http://receipts:8897/ocr", ', { method: "POST", body: Buffer.concat(parts) }'),
    fs.readFileSync(path.join(root, "tests/fixtures/receipt.jpg")),
  );
  if (!read.startsWith("200")) await sleep(500);
}
const lines = read.startsWith("200")
  ? (JSON.parse(read.slice(4)).lines as { text: string; tilt?: number; high?: number }[])
  : [];
check("the server reads a receipt", lines.length > 10 && lines.some(l => /\d+\.\d\d/.test(l.text)), read);
check(
  "…and says which way each line runs",
  lines.filter(l => Math.abs(l.tilt ?? 1) < 0.5 && (l.high ?? 0) > 5).length > lines.length / 2,
  read,
);
for (const [script, photo, wants] of [
  ["cyrillic", "receipt-ru.jpg", ["МОЛОКО", "495,79"]],
  ["arabic", "receipt-ar.jpg", ["خبز أبيض", "70.70"]],
  ["ml", "receipt-ml.jpg", ["മട്ട അരി", "930.50"]],
] as const) {
  const own = inside(
    "pantry",
    "node -e",
    asking(`http://receipts:8897/ocr?script=${script}`, ', { method: "POST", body: Buffer.concat(parts) }'),
    fs.readFileSync(path.join(root, "tests/fixtures", photo)),
  );
  // the answer spells other letters as \u041c: only its reading as JSON has them
  const says = own.startsWith("200") ? JSON.stringify(JSON.parse(own.slice(4))) : own;
  check(
    `…and one in ${script} letters`,
    wants.every(w => says.includes(w)),
    says,
  );
}
let found = "";
for (let i = 0; i < 40 && !found.startsWith("200"); i++) {
  found = inside("pantry", "node -e", asking("http://search:8080/search?format=json&q=milk"));
  if (!found.startsWith("200")) await sleep(500);
}
check(
  "the search answers the server",
  found.startsWith("200") && Array.isArray(JSON.parse(found.slice(4)).results),
  found,
);
if (found.startsWith("200")) console.log(`      (${JSON.parse(found.slice(4)).results.length} results)`);

const out = `import socket; socket.setdefaulttimeout(4); s = socket.create_connection(("1.1.1.1", 443)); print("out")`;
check("the receipt reader has no way to the internet", !/^out/.test(inside("receipts", "python -c", out)));
for (const [service, program, code] of [
  ["pantry", "node -e", 'console.log(process.getuid(), require("fs").existsSync("/x"))'],
  ["search", "python3 -c", "import os; print(os.getuid())"],
  ["receipts", "python -c", "import os; print(os.getuid())"],
] as const)
  check(`${service} doesn't run as root`, Number(inside(service, program, code).split(" ")[0]) > 0);
check(
  "nothing but the app has a port on this computer",
  run("ps --format '{{.Service}} {{.Ports}}'")
    .trim()
    .split("\n")
    .every(l => /:/.test(l) === l.startsWith("pantry")),
  run("ps"),
);
let health = "";
for (let i = 0; i < 90 && health !== "healthy"; i++) {
  health = /"Health":"(\w*)"/.exec(run("ps pantry --format json"))?.[1] ?? "";
  if (health !== "healthy") await sleep(500);
}
check("the app says it is healthy", health === "healthy", health);

run("up -d", "search");
const less = await without();
check("without the reader the app hides it", !!less?.includes("receipts") && !less.includes("search"), less);
check("a device still has what it needs to read them", !!less && !less.includes("reader"), less);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
