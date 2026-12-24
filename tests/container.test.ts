// The container, as README.md and docs/SELF-HOSTING.md say to use it: built, started, a household on it, a backup, and
// the backup put into an empty volume. Under a name of its own, so a server that runs here is left alone.
//   npm run test:container      needs Docker or Podman with Compose. COMPOSE=<command> if it isn't "docker compose"
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 4287;
process.env.LIST_APP = `http://localhost:${PORT}`;
const { add, begin, check, done, phone, root, sleep, text, until } = await import("./household.ts");
const compose = process.env.COMPOSE ?? "docker compose",
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "list-container-")),
  backup = path.join(dir, "backup.tar");
const run = (what: string) =>
  execSync(`${compose} -p pantry-test ${what}`, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, LIST_PORT: String(PORT) },
    stdio: ["inherit", "pipe", "inherit"],
  });
const up = async () => {
  run("up -d");
  for (let i = 0; i < 300; i++) {
    const r = await fetch(process.env.LIST_APP!).catch(() => null);
    if (r?.ok) return true;
    await sleep(200);
  }
  return false;
};
process.on("exit", () => {
  try {
    run("down -v");
  } catch {
    /* it said why */
  }
  for (const f of strays) fs.rmSync(f, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
});

// What somebody may have lying in the folder, and what must never be in an image
const strays = ["backup.tar", "pantry.tar.zst", ".env.old", "notes.txt", "gateway/copy.tgz"]
  .map(f => path.join(root, f))
  .filter(f => !fs.existsSync(f));
for (const f of strays) fs.writeFileSync(f, "not for the image");
run("build");
{
  const files = run("run --rm -T pantry find /app -not -path '*/node_modules/*' -type f").split("\n");
  check(
    "the image has the server",
    files.includes("/app/gateway/main.ts") && files.includes("/app/web/dist/index.html"),
  );
  check(
    "…and nothing that only lies in the folder",
    strays.length > 0 && !files.some(f => strays.some(s => f.endsWith("/" + path.basename(s)))),
    files.filter(f => /tar|tgz|env|notes/.test(f)).join(),
  );
  check(
    "…no tests, no notes, no history",
    !files.some(f => /^\/app\/(tests|docs|deploy|private|\.git|\.data)\//.test(f)),
  );
}
run("down -v");

check("it starts", await up());
const ann = await phone("Ann");
await begin(ann, "Ann");
await add(ann, "Milk");
check("a household starts, and takes an item", await until(ann, s => s.includes("Milk")), await text(ann));
await sleep(1000);

run("stop");
run(`run --rm -T pantry tar -c -C /data . > "${backup}"`);
check("a backup is made", fs.statSync(backup).size > 10_000, fs.statSync(backup).size);
run("start");
await sleep(500);
run("down -v");
run(`run --rm -T pantry tar -x -C /data < "${backup}"`);
check("with the backup in an empty volume it starts", await up());
await add(ann, "Bread");
await ann.reload();
check(
  "…with the household and what was on its list",
  await until(ann, s => s.includes("Milk") && s.includes("Bread") && !/offline|connect/i.test(s), 15_000),
  await text(ann),
);
const ben = await phone("Ben");
check("…and others can start one", (await begin(ben, "Ben"), await until(ben, s => /Groceries/.test(s))));
await done();
