// @ts-nocheck -- throwaway Windows packaging check
import * as CP from "node:child_process";
import * as FS from "node:fs";
import * as Module from "node:module";
import * as Net from "node:net";
import * as OS from "node:os";
import * as P from "node:path";
import { it } from "vite-plus/test";
const LABEL = FS.readFileSync(P.join(import.meta.dirname, "e2eLabel.txt"), "utf8").trim();
const repo = P.join(import.meta.dirname, "../../.."), T = "C:\\e2etmp";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (s) => FS.writeSync(1, `E2E ${LABEL} ${s}\n`);
const png = async (name, buf) => { const s = buf.toString("base64"), n = Math.ceil(s.length / 3000); for (let i = 0; i < n; i++) { FS.writeSync(1, `E2EPNG ${LABEL}-${name} ${i} ${n} ${s.slice(i * 3000, (i + 1) * 3000)}\n`); if (i % 20 === 19) await sleep(20); } };
const env0 = (extra = {}) => { const env = { ...process.env, T3CODE_TELEMETRY_ENABLED: "false", DO_NOT_TRACK: "1", TEMP: T, TMP: T, ...extra }; for (const k of Object.keys(env)) if (!(k in extra) && /^(VITEST|NODE_ENV$|NODE_OPTIONS$|NODE_V8|NODE_COMPILE|TEST$|ELECTRON_RUN_AS_NODE$|T3CODE_(PORT|HOST|HOME)$)/.test(k)) delete env[k]; return env; };
const run = (name, cmd, extra = {}) => new Promise((res) => { const t = Date.now(), log = `${T}\\${name}.log`, fd = FS.openSync(log, "w"); CP.spawn(cmd, { shell: true, cwd: repo, env: env0(extra), stdio: ["ignore", fd, fd] }).once("exit", (code) => { FS.closeSync(fd); out(`${name}: exit ${code} in ${Math.round((Date.now() - t) / 1000)} s`); res({ code, text: FS.readFileSync(log, "utf8").replace(/\x1b\[[0-9;]*m/g, "") }); }); });
const port = () => new Promise((res) => { const s = Net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const kill = async (c) => { CP.spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"]); await sleep(1500); };
const count = (t, re) => (t.match(re) ?? []).length;
const walk = (dir, re, depth = 6) => { const hits = []; const go = (d, n) => { let es = []; try { es = FS.readdirSync(d, { withFileTypes: true }); } catch {} for (const e of es) { const p = P.join(d, e.name); if (re.test(p)) hits.push(p); else if (e.isDirectory() && n > 0 && e.name !== "node_modules") go(p, n - 1); } }; go(dir, depth); return hits; };
/** Active cache files: hard links onto the packaged ones, or files Node wrote itself. */
const links = (tmp, resources) => { const pre = P.join(resources, "server-compile-cache"), ids = new Set(FS.existsSync(pre) ? FS.readdirSync(pre).map((f) => FS.statSync(P.join(pre, f), { bigint: true }).ino) : []); const root = P.join(tmp, "t3code/compile-cache/server"); let linked = 0, own = 0; if (!FS.existsSync(root)) return "cache folder missing"; for (const f of FS.readdirSync(root, { recursive: true })) { const s = FS.statSync(P.join(root, String(f)), { bigint: true }); if (s.isFile()) ids.has(s.ino) ? linked++ : own++; } return { linked, own }; };

async function direct(name, exe, resources) {
  const root = `C:\\s-${name}`; FS.mkdirSync(`${root}\\t`, { recursive: true });
  const p = await port(), log = `${root}\\out.log`, fd = FS.openSync(log, "w"), t = Date.now(), archive = FS.existsSync(P.join(resources, "server.asar")) ? "server.asar" : "app.asar";
  const c = CP.spawn(exe, ["--require", P.join(resources, "app.asar/apps/desktop/dist-electron/compileCache.cjs"), P.join(resources, archive, "apps/server/dist/bin.mjs"), "--base-dir", `${root}\\h`, "--host", "127.0.0.1", "--port", String(p), "--no-browser"], { cwd: root, env: env0({ ELECTRON_RUN_AS_NODE: "1", NODE_DEBUG_NATIVE: "COMPILE_CACHE", TEMP: `${root}\\t`, TMP: `${root}\\t` }), stdio: ["ignore", fd, fd] });
  let ok = false; for (let i = 0; i < 480 && c.exitCode === null; i++) { try { if ((await fetch(`http://127.0.0.1:${p}/.well-known/t3/environment`)).ok) { ok = true; break; } } catch {} await sleep(250); }
  const ms = Date.now() - t; await sleep(3000); const l = links(`${root}\\t`, resources); await kill(c); const text = FS.readFileSync(log, "utf8");
  out(`${name} server from ${archive} answered=${ok} after ${ms} ms, cache accepted=${count(text, /was accepted/g)} rejected=${count(text, /was rejected/g)} notInitialized=${count(text, /was not initialized/g)} files=${JSON.stringify(l)}`);
  for (const s of text.split("\n").filter((s) => /was (accepted|rejected|not initialized)/.test(s) && /[\\/](binCli|server)-[^\\/]*\.mjs/.test(s)).slice(0, 8)) out(`${name} ${s.trim().slice(0, 400)}`);
  if (!ok) out(`${name} log ${text.slice(-2500)}`);
}

async function boot(name, exe, resources) {
  const root = `C:\\a-${name}`, ud = `${root}\\h\\userdata`; for (const d of [ud, `${root}\\t`, `${root}\\r`, `${root}\\l`]) FS.mkdirSync(d, { recursive: true });
  FS.copyFileSync(P.join(repo, "scripts/fixtures/desktop-launch/statev2.sqlite"), `${ud}\\statev2.sqlite`);
  let log = ""; const t = Date.now(), c = CP.spawn(exe, ["--remote-debugging-port=0"], { cwd: P.dirname(exe), env: env0({ TEMP: `${root}\\t`, TMP: `${root}\\t`, T3CODE_HOME: `${root}\\h`, APPDATA: `${root}\\r`, LOCALAPPDATA: `${root}\\l`, T3CODE_DISABLE_AUTO_UPDATE: "true" }) }); c.stdout.on("data", (d) => (log += d)); c.stderr.on("data", (d) => (log += d));
  try {
    let ws; for (let i = 0; i < 480 && !ws; i++) { ws = /DevTools listening on (ws:\S+)/.exec(log)?.[1]; await sleep(250); } if (!ws) throw new Error(`no debugging port ${log.slice(-2000)}`);
    const b = await Module.createRequire(P.join(repo, "apps/desktop/package.json"))("playwright-core").chromium.connectOverCDP(ws), ctx = b.contexts()[0], page = ctx.pages()[0] ?? (await ctx.waitForEvent("page", { timeout: 120_000 }));
    try { const row = page.locator("li[data-thread-item]", { hasText: "Release launch check" }); await row.waitFor({ timeout: 120_000 }); await row.click({ timeout: 15_000 }); await page.getByText("The release opens and shows this thread.").waitFor({ timeout: 60_000 }); out(`${name} app shows the seeded thread after ${Date.now() - t} ms, ${await page.evaluate(() => navigator.userAgent)}`); }
    catch (e) { out(`${name} app STOPPED ${String(e).slice(0, 700)} page: ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 500)}`); }
    await sleep(2000); await png(`${name}-app`, await page.screenshot());
    const st = JSON.parse(FS.readFileSync(`${ud}\\server-runtime.json`, "utf8")), a = await fetch(`${st.origin}/.well-known/t3/environment`); out(`${name} app's server ${a.status} ${(await a.text()).slice(0, 300)}`);
    out(`${name} app cache files ${JSON.stringify(links(`${root}\\t`, resources))}`); await b.close().catch(() => {});
  } finally { await kill(c); }
}

it("packages on Windows", async () => {
  FS.mkdirSync(T, { recursive: true });
  out(`os ${OS.version()} ${OS.release()} ${process.arch} node ${process.version} checkout ${CP.execSync("git log -1 --format=%H", { cwd: repo }).toString().trim()}`);
  const r = await run("package", "vp run dist:desktop:win:x64", { T3CODE_DESKTOP_KEEP_STAGE: "true", T3CODE_DESKTOP_VERBOSE: "true", CSC_IDENTITY_AUTO_DISCOVERY: "false" });
  const dist = P.join(repo, "apps/server/dist"); for (const f of FS.readdirSync(dist).filter((f) => /^(server|binCli)-.*\.mjs$/.test(f))) out(`dist ${f} ${FS.statSync(P.join(dist, f)).size} bytes, exports layerApplication=${/export\s*\{[^}]*\blayerApplication\b[^}]*\}/.test(FS.readFileSync(P.join(dist, f), "utf8"))}`);
  const all = r.text.split(/\r?\n/); for (const l of new Set(all.filter((l) => /Ambiguous|server-compile-cache\]|compile cache generation|expected at most|key format|Missing bundled/.test(l)).map((l) => l.trim().slice(0, 500)).slice(0, 12))) out(`log: ${l}`);
  if (r.code !== 0) for (const l of all.slice(-40)) out(`tail | ${l.slice(0, 400)}`);
  const un = walk(T, /[\\/]win-unpacked$/)[0]; if (!un) { out("no win-unpacked found"); return; }
  const res = P.join(un, "resources"), mf = P.join(res, "server-compile-cache/manifest.json");
  out(`packed app ${un}, prepared cache manifest ${FS.existsSync(mf)}`);
  if (!FS.existsSync(mf)) { out("done, stopped at the cache step"); return; }
  const m = JSON.parse(FS.readFileSync(mf, "utf8")); out(`prepared cache runtime ${m.runtime}, ${m.entries.length} entries, on disk ${m.entries.filter((e) => FS.existsSync(P.join(res, "server-compile-cache", e.file))).length}, entries named ${m.entries.map((e) => e.module).filter((x) => /\/(server|binCli)-/.test(x)).join(" ")}`);
  const exe = P.join(un, FS.readdirSync(un).find((f) => /^T3 Code.*\.exe$/i.test(f)));
  const part = async (n, f) => { try { await f(); } catch (e) { out(`${n} STOPPED ${String(e.stack ?? e).slice(0, 1500)}`); } };
  await part("direct", () => direct("unpacked", exe, res));
  await part("nocache", async () => { const h = P.join(res, "server-compile-cache"); FS.renameSync(h, `${h}-off`); try { await direct("unpacked-without-cache", exe, res); } finally { FS.renameSync(`${h}-off`, h); } });
  await part("boot", () => boot("unpacked", exe, res));
  const setup = FS.readdirSync(P.dirname(un)).filter((f) => f.endsWith(".exe")); out(`installers next to it: ${setup.join(", ") || "none"}`);
  if (setup[0]) await part("installer", async () => {
    const i = CP.spawnSync(P.join(P.dirname(un), setup[0]), ["/S", "/D=C:\\t3inst"], { env: env0(), timeout: 300_000 }); out(`installer ${FS.statSync(P.join(P.dirname(un), setup[0])).size} bytes, silent install exit ${i.status}`);
    const app = walk("C:\\t3inst", /T3 Code[^\\/]*\.exe$/i, 2).find((f) => !/uninstall/i.test(f)); if (!app) throw new Error(`nothing installed: ${FS.existsSync("C:\\t3inst") ? FS.readdirSync("C:\\t3inst") : "no folder"}`);
    await direct("installed", app, P.join(P.dirname(app), "resources")); await boot("installed", app, P.join(P.dirname(app), "resources"));
  });
  out("done");
}, 40 * 60_000);
