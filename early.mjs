// Temporary measurement for #56559: wait after Send when `git worktree add` ran early.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const repo = process.cwd(), W = mkdtempSync(join(process.env.WT_ROOT ?? tmpdir(), "early-"));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();
const time = (f) => { const s = performance.now(); f(); return Math.round(performance.now() - s); };
const head = git(repo, "rev-parse", "HEAD"), old = git(repo, "rev-parse", "HEAD~40"), workers = process.platform === "darwin" ? "4" : "0";
const none = join(W, "no-hooks");
const hook = join(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"), "hooks", "post-checkout");
writeFileSync(hook, `#!/bin/sh\necho "$1 $2 $3" >> "${W.replaceAll("\\", "/")}/hooks.log"\n`); chmodSync(hook, 0o755);
const early = (name, at) => { git(repo, "-c", `core.hooksPath=${none}`, "-c", `checkout.workers=${workers}`, "worktree", "add", "--detach", join(W, `.ready-${name}`), at); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100); git(join(W, `.ready-${name}`), "update-index", "-q", "--refresh", "--force-write-index"); };
const send = (name) => { const p = join(W, name); git(repo, "branch", name, head); git(repo, "worktree", "move", join(W, `.ready-${name}`), p); const at = git(p, "rev-parse", "HEAD"); if (at !== head) git(p, "read-tree", "-m", "-u", at, head); git(p, "symbolic-ref", "HEAD", `refs/heads/${name}`); return p; };
const rows = { normal: [], same: [], behind: [] }; let bad = 0;
const check = (p, name) => { if (git(p, "status", "--porcelain") !== "" || git(p, "rev-parse", "HEAD") !== head || git(p, "branch", "--show-current") !== name) bad++; };
for (let i = 0; i < 4; i++) {
  rows.normal.push(time(() => git(repo, "-c", `checkout.workers=${workers}`, "worktree", "add", "-b", `n${i}`, join(W, `n${i}`), head)));
  early(`s${i}`, head); let p; rows.same.push(time(() => { p = send(`s${i}`); })); check(p, `s${i}`);
  early(`b${i}`, old); rows.behind.push(time(() => { p = send(`b${i}`); })); check(p, `b${i}`);
  for (const n of [`n${i}`, `s${i}`, `b${i}`]) git(repo, "worktree", "remove", "--force", join(W, n));
}
const index = {}; { early("idx", head); const p = send("idx"); index.refreshMs = time(() => git(p, "update-index", "-q", "--refresh")); index.staleAfter = git(p, "diff-files", "--name-only").split("\n").filter(Boolean).length; }
const mid = (a) => { const x = [...a].sort((p, q) => p - q); return Math.round((x[1] + x[2]) / 2); };
console.log("EARLY " + JSON.stringify({ os: process.platform, git: git(repo, "version"), files: git(repo, "ls-files").split("\n").length, changedInBehind: git(repo, "diff", "--name-only", old, head).split("\n").length, medianMs: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, mid(v)])), rows, bad, index, hooks: existsSync(join(W, "hooks.log")) ? readFileSync(join(W, "hooks.log"), "utf8").trim().split("\n").length : 0 }));
process.exit(bad ? 1 : 0);
