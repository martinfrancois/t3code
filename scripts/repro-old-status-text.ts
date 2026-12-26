#!/usr/bin/env node
/**
 * Reproduces the old status text that stays under the new one in an Android thread row (#66036).
 *
 *   node scripts/repro-old-status-text.ts --without-fix   # finds it: exits 10
 *   node scripts/repro-old-status-text.ts                 # with the fix: exits 0
 *
 * Needs one booted Android tablet or unfolded foldable, so the list stays next to the chat, with the
 * dev client installed (`vp run mobile:install android`). Pick a device with ANDROID_SERIAL. Starts
 * its own server and Metro and uses the free replay agent. Any other exit code is a failed run.
 */
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date -- Host-side emulator automation uses Node subprocess and timing APIs directly.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

import { SHOWCASE_ENVIRONMENTS } from "./mobile-showcase-environment.ts";
import {
  issuePairingCredential,
  reserveAvailablePort,
  startShowcaseEnvironments,
  waitForPort,
} from "./mobile-showcase.ts";

const WITHOUT_FIX = NodeProcess.argv.includes("--without-fix");
const ROUNDS = 6;
const TITLES = ["Speed up the build", "Fix the login page", "Tidy the changelog", "Add a theme"];
const PACKAGE = "com.t3tools.t3code.dev";
const STATUS = /^(Connecting|Queued|Done|now|Working( \S+)*|\d+[smhd])$/;
const ROOT = NodePath.resolve(import.meta.dirname, "..");
const OUT = NodePath.join(
  ROOT,
  "artifacts/mobile-e2e/old-status-text",
  WITHOUT_FIX ? "without-fix" : "fix",
);

const children: NodeChildProcess.ChildProcess[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args: string[]) => {
  const run = NodeChildProcess.spawnSync("adb", args, { maxBuffer: 1 << 28 });
  if (run.error) throw run.error;
  return run.stdout;
};
const open = (url: string) =>
  adb("shell", `am start -W -a android.intent.action.VIEW -d '${url}' ${PACKAGE}`);
const screenshot = (name: string) => {
  const png = adb("exec-out", "screencap", "-p");
  // On a foldable, screencap prints a warning before the image.
  const start = Math.max(0, png.indexOf("\x89PNG", 0, "latin1"));
  NodeFS.writeFileSync(NodePath.join(OUT, `${name}.png`), png.subarray(start));
};

interface ScreenText {
  readonly text: string;
  readonly box: readonly number[];
}
/** Every text on screen. Android gives no dump while something animates, so this tries again. */
async function readScreen(): Promise<ScreenText[]> {
  for (let attempt = 0; attempt < 8; attempt++) {
    adb("shell", "rm -f /sdcard/repro.xml; uiautomator dump /sdcard/repro.xml");
    const xml = adb("exec-out", "cat", "/sdcard/repro.xml").toString();
    const texts = [...xml.matchAll(/<node [^>]*>/g)].flatMap(([node]) => {
      const text = / text="([^"]+)"/.exec(node)?.[1];
      const box = / bounds="([^"]+)"/.exec(node)?.[1]?.match(/-?\d+/g)?.map(Number);
      return text && box && node.includes(`package="${PACKAGE}"`) ? [{ text, box }] : [];
    });
    if (texts.length > 0) return texts;
    await sleep(1000);
  }
  return [];
}
/** The screen, once the list next to the chat shows every thread. */
async function readRows(): Promise<ScreenText[]> {
  const texts = await readScreen();
  const missing = TITLES.filter((title) => !texts.some(({ text }) => text === title));
  if (missing.length > 0) throw new Error(`The thread list does not show ${missing.join(", ")}.`);
  return texts;
}
/** How often a row lost its opacity since the log was cleared. */
const drops = () =>
  adb("logcat", "-d", "-s", "ReactNativeJS").toString().split("repro: row lost its opacity")
    .length - 1;

/** Pairs of status texts drawn over each other. */
function overlaps(texts: ReadonlyArray<ScreenText>): string[] {
  const statuses = texts.filter(({ text }) => STATUS.test(text));
  return statuses.flatMap((a, index) =>
    statuses.slice(index + 1).flatMap((b) => {
      const [left, top, right, bottom] = a.box as [number, number, number, number];
      const [left2, top2, right2, bottom2] = b.box as [number, number, number, number];
      const apart = left >= right2 || left2 >= right || top >= bottom2 || top2 >= bottom;
      return apart ? [] : [`"${a.text}" and "${b.text}" at y=${top}`];
    }),
  );
}

async function setUp() {
  NodeFS.mkdirSync(OUT, { recursive: true });
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "old-status-text-"));
  const showcase = SHOWCASE_ENVIRONMENTS[0];
  const userdata = NodePath.join(root, "environments", showcase.id, "userdata");
  NodeFS.mkdirSync(userdata, { recursive: true });
  const replay = {
    driver: "acpRegistry",
    displayName: "Replay (dev)",
    config: {
      source: "local",
      commandPath: NodeProcess.execPath,
      commandArgs: [NodePath.join(ROOT, "apps/server/scripts/dev-replay-agent.ts")],
    },
  };
  NodeFS.writeFileSync(
    NodePath.join(userdata, "settings.json"),
    JSON.stringify({ providerInstances: { devReplay: replay } }),
  );
  const [server] = await startShowcaseEnvironments(root, (child) => children.push(child), [
    showcase,
  ]);
  if (!server) throw new Error("The server did not start.");
  const { baseDir, environmentId, port } = server;

  const metroPort = await reserveAvailablePort();
  const metroLog = NodeFS.openSync(NodePath.join(OUT, "metro.log"), "w");
  children.push(
    NodeChildProcess.spawn(
      "vp",
      // --clear: Metro caches the values of EXPO_PUBLIC variables.
      ["exec", "expo", "start", "--dev-client", "--clear", "--port", String(metroPort)],
      {
        cwd: NodePath.join(ROOT, "apps/mobile"),
        stdio: ["ignore", metroLog, metroLog],
        env: {
          ...NodeProcess.env,
          APP_VARIANT: "development",
          CI: "1",
          EXPO_PUBLIC_REPRO_DROP_OPACITY: "1",
          EXPO_PUBLIC_REPRO_WITHOUT_FIX: WITHOUT_FIX ? "1" : "0",
        },
      },
    ),
  );
  await waitForPort(metroPort, "Metro", 180_000);

  if (!adb("shell", `pm path ${PACKAGE}`).toString().trim())
    throw new Error("T3 Code Dev is not installed: run `vp run mobile:install android` first.");
  adb("shell", `am force-stop ${PACKAGE}`);
  adb("reverse", `tcp:${metroPort}`, `tcp:${metroPort}`);
  adb("reverse", `tcp:${port}`, `tcp:${port}`);
  const flags = "disableOnboarding=1&disableFab=1&disableAutoLaunch=1";
  const bundle = encodeURIComponent(`http://127.0.0.1:${metroPort}?disableOnboarding=1`);
  open(`t3code-dev://expo-development-client/?url=${bundle}&${flags}`);
  for (let attempt = 0; attempt < 40; attempt++) {
    const texts = await readScreen();
    if (texts.length > 3 && !texts.some(({ text }) => /bundling|loading from/i.test(text))) break;
    await sleep(5000);
  }
  const token = await issuePairingCredential(baseDir);
  const pairing = encodeURIComponent(`http://127.0.0.1:${port}/#token=${token}`);
  open(`t3code-dev://connections/new?pairingUrl=${pairing}&autoConnect=1`);
  await sleep(15_000);

  const cli = (...args: string[]) =>
    new Promise<string>((resolve, reject) => {
      NodeChildProcess.execFile(
        "node",
        ["apps/server/src/bin.ts", "thread", ...args, "--base-dir", baseDir],
        { cwd: ROOT, env: { ...NodeProcess.env, NO_COLOR: "1" } },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
    });
  const workspace = NodePath.join(baseDir, "workspace");
  const project = NodePath.join(workspace, NodeFS.readdirSync(workspace)[0]!);
  const threads: string[] = [];
  for (const title of TITLES) {
    const model = ["--provider", "devReplay", "--model", "slow-turn"];
    const output = await cli("start", project, "Start", "--title", title, ...model, "--json");
    threads.push(JSON.parse(output.slice(output.indexOf("{"))).threadId);
  }
  const show = (thread: string) => open(`t3code-dev://threads/${environmentId}/${thread}`);
  const send = (thread: string) => cli("send", thread, "One more change");
  // Until every thread has ended its first turn.
  await sleep(40_000);
  show(threads.at(-1)!);
  await sleep(5000);
  await readRows();
  screenshot("00-ready");
  return { threads, show, send };
}

async function reproduce({ threads, show, send }: Awaited<ReturnType<typeof setUp>>) {
  for (let round = 1; round <= ROUNDS; round++) {
    const thread = threads[(round - 1) % threads.length]!;
    const name = String(round).padStart(2, "0");
    adb("logcat", "-c");
    // The row is dimmed while its thread works in the background, and loses its opacity every 4 s.
    await send(thread);
    await sleep(10_000);
    screenshot(`${name}-working`);
    // Opening the thread clears the row, and it stays open until the 24 s turn has ended.
    show(thread);
    await sleep(25_000);
    const before = overlaps(await readRows());
    await sleep(3000);
    const stuck = overlaps(await readRows()).filter((pair) => before.includes(pair));
    screenshot(`${name}-done`);
    const count = drops();
    console.log(
      `Round ${round}: the row lost its opacity ${count} times, ${stuck.join("; ") || "no overlap"}`,
    );
    if (count === 0) throw new Error("No working row was on screen, so nothing was tested.");
    if (stuck.length > 0) return true;
  }
  return false;
}

try {
  const stuck = await reproduce(await setUp());
  console.log(`${stuck ? "Old status text stayed on screen" : "No old status text"}. See ${OUT}`);
  process.exitCode = stuck ? 10 : 0;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  screenshot("failed");
} finally {
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => NodeProcess.exit(), 3000);
}
