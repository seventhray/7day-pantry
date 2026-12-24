// Going back to the version before (scripts/rollback.sh), and the nightly word about folders that wait to be deleted
// (scripts/backup.sh), in a folder of their own with stand-ins for the database's program, npm and systemd.
//   npm run test:rollback
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
const root = fileURLToPath(new URL("..", import.meta.url)),
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rollback-"));
let passed = 0,
  failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? "  (" + String(extra).slice(0, 500) + ")" : ""}`);
};
const write = (f: string, s: string, mode = 0o644) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, s, { mode });
  },
  read = (f: string) => {
    try {
      return fs.readFileSync(f, "utf8").trim();
    } catch {
      return "none";
    }
  };
try {
  const repo = path.join(dir, "repo"),
    home = path.join(dir, "home"),
    fake = path.join(dir, "fake"),
    state = path.join(home, ".local/state/shopping-list"),
    git = (...a: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], {
        cwd: repo,
        encoding: "utf8",
      }).trim();
  // What each stand-in does is in a file beside it
  write(path.join(fake, "npm"), '#!/bin/bash\n[ ! -e "$FAKE/npm.fails" ]\n', 0o755);
  write(
    path.join(fake, "systemctl"),
    '#!/bin/bash\necho "$*" >> "$FAKE/log"\ncase "$*" in *restart*) if [ -e "$FAKE/restart.fails" ]; then rm "$FAKE/restart.fails"; exit 1; fi;; esac\n',
    0o755,
  );
  write(
    path.join(fake, "mv"),
    '#!/bin/bash\nif [ -e "$FAKE/mv.fails" ] && [ "$1" = web/dist-before ]; then exit 1; fi\nexec /usr/bin/mv "$@"\n',
    0o755,
  );
  fs.mkdirSync(path.join(repo, "scripts"), { recursive: true });
  git("init", "-qb", "main");
  for (const f of ["rollback.sh", "carry.sh"])
    fs.copyFileSync(path.join(root, "scripts", f), path.join(repo, "scripts", f));
  fs.chmodSync(path.join(repo, "scripts/rollback.sh"), 0o755);
  write(path.join(repo, "bin/stdb"), '#!/bin/bash\ncat "$FAKE/answer"\n[ ! -e "$FAKE/stdb.fails" ]\n', 0o755);
  write(path.join(repo, ".gitignore"), "web/\n");
  git("add", "-A");
  git("commit", "-qm", "words");
  const words = git("rev-parse", "--short", "HEAD");
  write(path.join(repo, "shared/home.ts"), "export const RULES = 5;      // 2: 5\n");
  git("add", "-A");
  git("commit", "-qm", "sealed");
  const sealed = git("rev-parse", "--short", "HEAD");
  write(path.join(repo, "shared/home.ts"), "export const RULES = 6;\n");
  git("add", "-A");
  git("commit", "-qm", "newest");
  const newest = git("rev-parse", "--short", "HEAD");
  const go = (to: string, o: { answer?: string; fails?: string[] } = {}) => {
    git("checkout", "-q", "main");
    fs.rmSync(path.join(repo, "web"), { recursive: true, force: true });
    write(path.join(repo, "web/dist/version"), newest);
    write(path.join(repo, "web/dist-before/version"), to);
    write(path.join(state, "before"), to);
    fs.rmSync(path.join(fake, "log"), { force: true });
    write(path.join(fake, "answer"), o.answer ?? "");
    for (const f of ["npm", "mv", "restart", "stdb"]) {
      fs.rmSync(path.join(fake, `${f}.fails`), { force: true });
      if (o.fails?.includes(f)) write(path.join(fake, `${f}.fails`), "");
    }
    const r = spawnSync("scripts/rollback.sh", {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, HOME: home, FAKE: fake, PATH: `${fake}:${process.env.PATH}` },
    });
    return {
      ok: r.status === 0,
      err: r.stderr,
      now: read(path.join(repo, "web/dist/version")),
      before: read(path.join(repo, "web/dist-before/version")),
      note: read(path.join(state, "before")),
      head: git("rev-parse", "--short", "HEAD"),
      log: read(path.join(fake, "log")),
      all: fs.readdirSync(path.join(repo, "web")).sort().join(),
    };
  };
  const kept = (r: ReturnType<typeof go>, to: string) =>
      !r.ok && r.now === newest && r.before === to && r.note === to && r.head === newest,
    table = (n: number) => ` n \n---\n ${n} \n`;
  let r = go(sealed, { answer: table(2) });
  check(
    "not to a version with older rules than some households are on",
    kept(r, sealed) && /2 households are on newer rules/.test(r.err) && !/restart/.test(r.log),
    JSON.stringify(r),
  );
  r = go(sealed, { fails: ["stdb"] });
  check("…nor when the database gives no answer", kept(r, sealed) && /doesn't say/.test(r.err), JSON.stringify(r));
  r = go(sealed, { answer: table(0) });
  check(
    "back to the version before, which all households can be read with",
    r.ok &&
      r.now === sealed &&
      r.head === sealed &&
      r.note === "none" &&
      r.all === "dist" &&
      /restart shopping-gateway/.test(r.log),
    JSON.stringify(r),
  );
  r = go(words, { answer: table(0) });
  check("to one that can't, with no encrypted household", r.ok && r.now === words, JSON.stringify(r));
  r = go(words, { answer: table(3) });
  check("…not with some", kept(r, words) && /there are 3/.test(r.err), JSON.stringify(r));
  r = go(words, { answer: "", fails: ["stdb"] });
  check(
    "…not when the database gives no answer",
    kept(r, words) && /doesn't say/.test(r.err) && !/restart/.test(r.log),
    JSON.stringify(r),
  );
  r = go(words, { answer: "Error 500: no such table at 127.0.0.1:3030\n", fails: ["stdb"] });
  check("…nor when it is an error with a number in it", kept(r, words), JSON.stringify(r));
  r = go(words, { answer: table(0), fails: ["stdb"] });
  check("…nor when it is a number and the program failed", kept(r, words), JSON.stringify(r));
  r = go(sealed, { answer: table(0), fails: ["npm"] });
  check(
    "when its packages can't be installed, the version in use stays",
    kept(r, sealed) && !/restart/.test(r.log),
    JSON.stringify(r),
  );
  r = go(sealed, { answer: table(0), fails: ["mv"] });
  check(
    "when the second rename fails, the app in use is back in its place",
    kept(r, sealed) && !/restart/.test(r.log),
    JSON.stringify(r),
  );
  r = go(sealed, { answer: table(0), fails: ["restart"] });
  check(
    "when the gateway does not start on it, all is as before, and it can be tried again",
    kept(r, sealed) && r.log.split("\n").filter(l => /restart/.test(l)).length === 2,
    JSON.stringify(r),
  );

  // The nightly copy says what waits beside the database
  const data = path.join(dir, "stdb"),
    said = path.join(dir, "said"),
    day = (n: number) => {
      const d = new Date(Date.now() - n * 86_400_000);
      return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-120000`;
    };
  fs.mkdirSync(path.join(data, "replicas"), { recursive: true });
  write(path.join(dir, "keys/id"), "k");
  write(path.join(dir, "notify"), `#!/bin/bash\necho "$*" >> "${said}"\n`, 0o755);
  const copy = () => {
    fs.rmSync(said, { force: true });
    const b = spawnSync("scripts/backup.sh", {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        FAKE: fake,
        PATH: `${fake}:${process.env.PATH}`,
        LIST_DATA: data,
        LIST_KEYS: path.join(dir, "keys"),
        LIST_BACKUP_DIR: path.join(dir, "copies"),
        LIST_NOTIFY: path.join(dir, "notify"),
      },
    });
    return { ok: b.status === 0, said: read(said), err: b.stderr };
  };
  fs.mkdirSync(`${data}.old-${day(1)}`);
  let c = copy();
  check("a folder put aside yesterday is not spoken of yet", c.ok && c.said === "none", JSON.stringify(c));
  fs.mkdirSync(`${data}.bad-${day(5)}`);
  c = copy();
  check(
    "…and one from five days ago is, by name",
    c.ok && c.said.includes(`stdb.bad-${day(5)}`) && !c.said.includes("stdb.old-"),
    JSON.stringify(c),
  );

  // The scripts' own settings: the live server's, unless they are given others
  const live = (env: NodeJS.ProcessEnv) =>
    spawnSync("bash", ["-euc", '. scripts/live.sh; echo "$LIST_DATA $LIST_NOTIFY"; notify title text'], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: home, ...env },
    }).stdout.trim();
  fs.rmSync(said, { force: true });
  check(
    "the scripts take the live server's settings, with ~ as the home folder",
    live({ LIST_NO_UNITS: "1" }) === `/mnt/fast/shopping-list/stdb ${home}/Projects/homelab/bin/notify`,
    live({ LIST_NO_UNITS: "1" }),
  );
  check("…and send nothing when a test says so", !fs.existsSync(said));
  const own = live({ LIST_DATA: data, LIST_NOTIFY: path.join(dir, "notify") });
  check(
    "…but not over what is set, and an alert gets its title and text",
    own === `${data} ${path.join(dir, "notify")}` && read(said).trim() === "title text",
    own,
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
