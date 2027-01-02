// Drives one app on a running emulator and records what a long press in a table does.
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { SHOWCASE_ENVIRONMENTS } from "../scripts/mobile-showcase-environment.ts";
import { issuePairingCredential, startShowcaseEnvironments } from "../scripts/mobile-showcase.ts";

const [app, variant, apk] = process.argv.slice(2) as [string, string, string];
const out = path.resolve(process.env.OUT ?? "device-out", `${app}-${variant}`);
fs.mkdirSync(out, { recursive: true });
const nitro = app === "nitro";
const pkg = nitro ? "com.t3tools.nitrotrial" : "com.t3tools.t3code.dev";
const scheme = nitro ? "t3nitro" : "t3code-dev";
const port = 8081;
const children: cp.ChildProcess[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (line: string) => {
  console.log(line);
  fs.appendFileSync(path.join(out, "log.txt"), `${line}\n`);
};
const adb = (...args: string[]) =>
  cp.spawnSync("adb", args, { maxBuffer: 1 << 28, encoding: "utf8" }).stdout ?? "";
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const open = (url: string) =>
  log(adb("shell", `am start -W -a android.intent.action.VIEW -d ${quote(url)} ${pkg}`).trim());
let step = 0;
const shot = (name: string) => {
  const png = cp.spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 28 }).stdout;
  fs.writeFileSync(path.join(out, `${String(++step).padStart(2, "0")}-${name}.png`), png);
};
interface Node {
  readonly text: string;
  readonly desc: string;
  readonly cls: string;
  readonly pkg: string;
  readonly focused: boolean;
  readonly box: readonly [number, number, number, number];
}
const unescape = (value: string) =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&#10;", "\n")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
const dump = (name?: string): Node[] => {
  adb("shell", "rm -f /sdcard/ui.xml; uiautomator dump --windows /sdcard/ui.xml || uiautomator dump /sdcard/ui.xml");
  const xml = adb("exec-out", "cat", "/sdcard/ui.xml");
  if (name) fs.writeFileSync(path.join(out, `${String(step).padStart(2, "0")}-${name}.xml`), xml);
  return [...xml.matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const attr = (key: string) => unescape(tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? "");
    const box = (attr("bounds").match(/-?\d+/g) ?? []).map(Number);
    return {
      text: attr("text"),
      desc: attr("content-desc"),
      cls: attr("class"),
      pkg: attr("package"),
      focused: attr("focused") === "true",
      box: box as unknown as Node["box"],
    };
  });
};
const has = (node: Node, text: string | RegExp) =>
  typeof text === "string"
    ? node.text === text || node.desc === text
    : text.test(node.text) || text.test(node.desc);
const find = async (text: string | RegExp, seconds = 20, name?: string) => {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const hits = dump(name).filter((node) => has(node, text) && node.box[2] > node.box[0]);
    if (hits.length > 0)
      return hits.sort((a, b) => (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) - (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]))[0]!;
    if (Date.now() > end) return null;
    await sleep(700);
  }
};
const center = ({ box }: Node) => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2].map(Math.round) as [number, number];
const tap = (x: number, y: number) => adb("shell", `input tap ${x} ${y}`);
const press = (x: number, y: number) => adb("shell", `input swipe ${x} ${y} ${x} ${y} 900`);
const results: Record<string, unknown> = {};
const record = (name: string, value: unknown) => {
  results[name] = value;
  log(`RESULT ${name}: ${JSON.stringify(value)}`);
};
/** The selection handles are popup windows of their own. */
const handleBoxes = () =>
  [...adb("shell", "dumpsys window windows").matchAll(/Window #\d+ Window\{\S+ \S+ (PopupWindow:\S+)\}[\s\S]*?(?=Window #|$)/g)]
    .map(([block, name]) => ({ name, frame: block.match(/ frame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/)?.slice(1).map(Number) }))
    .flatMap(({ frame }) => (frame && frame[2]! - frame[0]! < 200 && frame[3]! - frame[1]! < 200 ? [frame] : []))
    .sort((a, b) => a[0]! - b[0]!);
/** Everything a floating menu could show: short texts that were not there before the press. */
const menuAfter = (before: Node[], after: Node[]) => {
  const old = new Set(before.flatMap((node) => [node.text, node.desc]));
  return [...new Set(after.flatMap((node) => [node.text, node.desc]).filter((text) => text && !old.has(text)))];
};

try {
  const root = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? "/tmp", "table-"));
  const [environment] = await startShowcaseEnvironments(root, (server) => children.push(server), [SHOWCASE_ENVIRONMENTS[0]]);
  if (!environment) throw new Error("No environment");
  log(`server ${environment.port} ${environment.environmentId}`);
  const metroLog = fs.openSync(path.join(out, "bundler.txt"), "w");
  children.push(
    cp.spawn("vp", nitro ? ["run", "start"] : ["exec", "expo", "start", "--dev-client", "--port", String(port)], {
      cwd: path.resolve("apps", nitro ? "mobile-nitro" : "mobile"),
      stdio: ["ignore", metroLog, metroLog],
      env: { ...process.env, APP_VARIANT: "development", CI: "1" },
    }),
  );
  for (let i = 0; i < 120; i++) {
    if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) break;
    await sleep(1000);
  }
  adb("logcat", "-c");
  adb("shell", "settings put secure show_ime_with_hard_keyboard 0");
  log(cp.spawnSync("adb", ["install", "-r", "-g", apk], { encoding: "utf8" }).stdout);
  adb("reverse", `tcp:${port}`, `tcp:${port}`);
  if (nitro) {
    const activity = adb("shell", `cmd package resolve-activity --brief ${pkg}`).trim().split("\n").at(-1)!;
    log(adb("shell", `am start -W -n ${activity} --es NitroUIDevServerURL http://127.0.0.1:${port}`));
  } else {
    open(`${scheme}://expo-development-client/?url=${encodeURIComponent(`http://127.0.0.1:${port}?disableOnboarding=1`)}&disableOnboarding=1&disableFab=1&disableAutoLaunch=1`);
  }
  for (let i = 0; i < 40; i++) {
    await sleep(6000);
    const texts = dump().filter((node) => node.pkg === pkg && (node.text || node.desc));
    if (texts.length > 3 && !texts.some((node) => /bundling|loading from/i.test(node.text))) break;
  }
  shot("launched");
  dump("launched");
  const credential = await issuePairingCredential(environment.baseDir);
  const pairing = `http://10.0.2.2:${environment.port}/#token=${credential}`;
  open(`${scheme}://connections/new?pairingUrl=${encodeURIComponent(pairing)}&autoConnect=1`);
  await sleep(6000);
  shot("pairing");
  const add = nitro ? await find(/^Add environment$/i, 20, "pairing") : null;
  if (add) tap(...center(add));
  await sleep(10000);
  shot("paired");
  open(`${scheme}://threads/${environment.environmentId}/remote-command-center`);
  const paragraph = await find(/normal paragraph follows/, 60, "thread");
  await sleep(2000);
  shot("thread");
  dump("thread");
  if (!paragraph) throw new Error("The thread did not open.");

  adb("shell", "rm -f /sdcard/run.mp4");
  children.push(cp.spawn("adb", ["shell", "screenrecord", "--time-limit", "180", "--bit-rate", "6000000", "/sdcard/run.mp4"], { stdio: "ignore" }));
  await sleep(1500);

  // Cells are real views in one client and rows in the other, so aim by the row when needed.
  const target = async (cell: RegExp, row: RegExp, share: number, last: boolean) => {
    const node = last
      ? (dump().filter((item) => has(item, cell)).sort((a, b) => a.box[1] - b.box[1]).at(-1) ?? null)
      : ((await find(cell, 3)) ?? (await find(row, 10)));
    if (!node) throw new Error(`No target for ${cell}`);
    const [left, top, right, bottom] = node.box;
    const wide = node.text.length + node.desc.length > 45;
    return [Math.round(left + (wide ? (right - left) * share : Math.min(35, (right - left) / 2))), Math.round((top + bottom) / 2)] as const;
  };
  const scenario = async (name: string, cell: RegExp, row: RegExp, share: number, action: string | null, settle = 6000, last = false) => {
    const before = dump();
    const at = await target(cell, row, share, last);
    press(...at);
    await sleep(1500);
    shot(name);
    const after = dump(name);
    record(`${name} menu`, menuAfter(before, after));
    if (action) {
      let item = await find(action, 2);
      if (!item) {
        const more = await find(/^More options$/, 2);
        if (more) {
          tap(...center(more));
          await sleep(900);
          shot(`${name}-more`);
          record(`${name} more`, menuAfter(before, dump(`${name}-more`)));
          item = await find(action, 2);
        }
      }
      if (item) {
        tap(...center(item));
        await sleep(1200);
        shot(`${name}-after`);
        record(`${name} clipboard preview`, menuAfter(before, dump(`${name}-after`)));
      } else {
        record(`${name} action missing`, action);
        adb("shell", "input keyevent KEYCODE_BACK");
        await sleep(1000);
        if (!(await find(/normal paragraph follows/, 5))) throw new Error("Back left the thread");
      }
    }
    await sleep(settle);
    return at;
  };
  // A hardware keyboard can extend a selection backwards past where it began, so that its start lies after its end.
  const backwards = async (name: string, x: number, y: number, how: "keyboard" | "drag") => {
    if (how === "keyboard") press(x, y);
    else {
      // Long press, then drag left over the word before without lifting.
      adb("shell", `input motionevent DOWN ${x} ${y}; sleep 1; for i in 1 2 3 4 5 6 7 8; do input motionevent MOVE $((${x} - i * 22)) ${y}; done; input motionevent UP $((${x} - 176)) ${y}`);
    }
    await sleep(1500);
    shot(`${name}-word`);
    // Shift+Home jumps over the start. Word by word, the selection would end when it gets there.
    if (how === "keyboard") {
      // The emulator's own keyboard, so that Shift counts as held.
      for (const event of ["KEY_LEFTSHIFT:1", "KEY_HOME:1", "KEY_HOME:0", "KEY_LEFTSHIFT:0"]) {
        log(adb("emu", "event", "send", `EV_KEY:${event}`).trim());
        await sleep(150);
      }
    }
    await sleep(1500);
    shot(`${name}-backwards`);
    const cite = await find("Cite", 3, `${name}-backwards`);
    record(`${name} cite offered`, cite !== null);
    if (cite) tap(...center(cite));
    await sleep(2500);
    shot(`${name}-cited`);
    record(`${name} composer`, dump(`${name}-cited`).map((node) => node.text).filter((text) => /t3-citation/.test(text)));
    open(`${scheme}://threads/${environment.environmentId}/remote-command-center`);
    if (!(await find(/normal paragraph follows/, 20))) throw new Error("The thread did not open again.");
    await sleep(1500);
  };
  if (process.env.ONLY === "math") {
    const reopen = async () => {
      open(`${scheme}://threads/${environment.environmentId}/remote-command-center`);
      if (!(await find(/normal paragraph follows/, 20))) throw new Error("The thread did not open again.");
      await sleep(2000);
    };
    let on = false;
    for (let attempt = 0; attempt < 3 && !on; attempt++) {
      open(`${scheme}://settings/appearance`);
      await sleep(3000);
      let last = -1;
      for (let i = 0; i < 10; i++) {
        const row = await find(/^Render math$/, 1, "settings");
        const y = row && row.box[3] < 2150 ? center(row)[1] : -1;
        // Tap only once the row has stopped moving.
        if (y > 0 && y === last) break;
        last = y;
        if (y < 0) adb("shell", "input swipe 540 1700 540 1000 600");
        await sleep(1500);
      }
      if (last < 0) throw new Error("No Render math setting");
      tap(960, last);
      await sleep(1500);
      shot("math-on");
      await reopen();
      on = !dump().some((node) => /Energy is \$/.test(node.text));
    }
    shot("math-thread");
    dump("math-thread");
    if (!on) throw new Error("Formulas are not drawn");
    const table = (await find(/^Formula$/, 5))!;
    const energy = (await find(/^Energy is/, 5, "energy"))!;
    record("nodes", { table, energy });
    for (const [name, x, y] of [["math-paragraph", energy.box[0] + 230, energy.box[3] - 30]] as const) {
      for (const action of ["Copy", "Copy as Markdown", "Cite"]) {
        const before = dump();
        press(x, y);
        await sleep(1500);
        shot(name);
        record(`${name} menu`, menuAfter(before, dump(name)));
        let item = await find(action, 1);
        if (!item) {
          const more = await find(/^More options$/, 1);
          if (more) tap(...center(more));
          await sleep(900);
          item = await find(action, 1);
        }
        if (!item) {
          record(`${name} ${action} missing`, true);
          await reopen();
          continue;
        }
        tap(...center(item));
        await sleep(1200);
        shot(`${name}-${action.replaceAll(" ", "-")}`);
        const after = dump(`${name}-${action.replaceAll(" ", "-")}`);
        record(`${name} ${action}`, [...after.filter((node) => node.pkg === "com.android.systemui").map((node) => node.text), ...after.map((node) => node.text).filter((text) => /t3-citation/.test(text))].filter(Boolean));
        record(`${name} ${action} alert`, after.some((node) => /Unable to locate/.test(node.text)));
        await sleep(5500);
        const ok = await find(/^OK$/, 1);
        if (ok) tap(...center(ok));
        await sleep(800);
        await reopen();
      }
    }
    throw new Error("ONLY");
  }
  if (process.env.ONLY === "backwards") {
    const [x, y] = await target(/^Selects words inside one cell$/, /Selects words inside one cell/, 0.41, false);
    await backwards("cell-drag", x, y, "drag");
    await backwards("cell-keyboard", x, y, "keyboard");
    const below = (await find(/normal paragraph follows/, 5))!;
    await backwards("paragraph-keyboard", below.box[0] + 330, below.box[1] + 28, "keyboard");
    throw new Error("ONLY");
  }
  await scenario("cell", /^Selects words inside one cell$/, /Selects words inside one cell/, 0.3, "Copy");
  // This cell is cut off by the edge of the message: the press lands on its first word.
  await scenario("cut-off", /^See docs first$/, /See docs first/, 0.828, "Copy");
  if (!nitro) {
    const cell = (await find(/^See docs first$/, 5))!;
    press(cell.box[0] + 115, center(cell)[1]);
    await sleep(1500);
    shot("cell-link");
    dump("cell-link");
    adb("shell", "input keyevent KEYCODE_BACK");
    await sleep(1500);
  }
  if (!nitro && variant === "fixed") {
    // Presses in the blank space around the text: left of it, above it, and beside a short word.
    for (const [name, text, at] of [
      ["beside-left", /^Selects words inside one cell$/, (b: number[]) => [b[0]! - 12, (b[1]! + b[3]!) / 2]],
      ["beside-above", /^Selects words inside one cell$/, (b: number[]) => [b[0]! + 330, b[1]! - 12]],
      ["beside-below", /^Keeps the handles in place$/, (b: number[]) => [b[0]! + 60, b[3]! + 12]],
    ] as const) {
      const node = (await find(text, 5))!;
      const [x, y] = at(node.box as number[]).map(Math.round) as [number, number];
      press(x, y);
      await sleep(1500);
      shot(name);
      const copy = await find("Copy", 3, name);
      record(`${name} menu`, dump(name).map((n) => n.text).filter((t) => /^(Cite|Copy|Copy as Markdown|Share)$/.test(t)));
      record(`${name} handles`, handleBoxes());
      if (copy) tap(...center(copy));
      await sleep(1200);
      shot(`${name}-copied`);
      record(`${name} clipboard`, dump(`${name}-copied`).filter((n) => n.pkg === "com.android.systemui").map((n) => n.text).filter(Boolean));
      await sleep(6500);
    }
  }
  if (!nitro) await scenario("table", /^Mobile$/, /Selects words inside one cell/, 0.06, "Copy table");
  if (!nitro && variant === "fixed") await scenario("table-markdown", /^Mobile$/, /Selects words inside one cell/, 0.06, "Copy table as Markdown");
  if (variant === "fixed") {
    // Drag the end handle, which hangs below the end of the selected word, across the cell.
    const cell = (await find(/^Selects words inside one cell$/, 3)) ?? null;
    const from = await scenario("drag-start", /^Selects words inside one cell$/, /Selects words inside one cell/, 0.3, null, 500);
    const handles = handleBoxes();
    record("handles", handles);
    const end = handles.at(-1);
    if (end) {
      const x = Math.round((end[0] + end[2]) / 2);
      const y = Math.round((end[1] + end[3]) / 2);
      adb("shell", `input swipe ${x} ${y} ${x + 230} ${y} 1200`);
      await sleep(1500);
      shot("dragged");
      const copy = await find("Copy", 3, "dragged");
      if (copy) tap(...center(copy));
      await sleep(1200);
      shot("dragged-copied");
      record("dragged clipboard", dump("dragged-copied").map((node) => node.text).filter((text) => /Selects/.test(text)));
      await sleep(6000);
    }
    record("cell node", [cell?.box, from]);
    await scenario("cite", /^Selects words inside one cell$/, /Selects words inside one cell/, 0.3, "Cite");
    adb("shell", "input keyevent KEYCODE_BACK");
    await sleep(1500);
    shot("cite-closed");
  }
  if (!nitro) {
    // The next paragraph is "See docs first" too: long-press its link.
    const above = (await find(/normal paragraph follows/, 5))!;
    press(above.box[0] + 150, center(above)[1] + 82);
    await sleep(1500);
    shot("paragraph-link");
    adb("shell", "input keyevent KEYCODE_BACK");
    await sleep(1500);
  }
  if (nitro) {
    for (const [name, at] of [["formula-cell", /E = mc.*Third/], ["formula-paragraph", /^A normal.*Energy is/s]] as const) {
      const node = (await find(at, 10, name))!;
      record(`${name} node`, node);
      const x = name === "formula-cell" ? 300 : node.box[0] + 230;
      // One node holds all paragraphs, and the formula is in the last.
      const y = name === "formula-cell" ? center(node)[1] : node.box[3] - 30;
      for (const action of [/^Copy as Markdown$/i, /^Cite$/]) {
        const before = dump();
        press(x, y);
        await sleep(1500);
        shot(name);
        record(`${name} menu`, menuAfter(before, dump(name)));
        let item = await find(action, 2);
        if (!item) {
          const more = await find(/^More options$/, 2);
          if (more) tap(...center(more));
          await sleep(900);
          shot(`${name}-more`);
          item = await find(action, 2, `${name}-more`);
        }
        if (!item) throw new Error(`${name} offers no ${action}`);
        tap(...center(item));
        await sleep(1500);
        shot(`${name}-after`);
        record(`${name} ${action} result`, menuAfter(before, dump(`${name}-after`)));
        await sleep(6000);
        open(`${scheme}://threads/${environment.environmentId}/remote-command-center`);
        if (!(await find(/normal paragraph follows/, 20))) throw new Error("The thread did not open again.");
        await sleep(1500);
      }
    }
  }
  if (nitro) {
    // A tap on a cell's image opens it, a long press on it selects nothing, and one on the words beside it does.
    const row = (await find(/Fourth/, 10, "image-row"))!;
    record("image row", row);
    for (const name of ["image-tap", "image-hold"]) {
      const before = dump();
      (name === "image-tap" ? tap : press)(290, center(row)[1]);
      await sleep(3500);
      shot(name);
      record(`${name} result`, menuAfter(before, dump(name)));
      record(`${name} opened`, !dump().some((node) => /normal paragraph follows/.test(node.text)));
      adb("shell", "input keyevent KEYCODE_BACK");
      await sleep(1500);
      if (!(await find(/normal paragraph follows/, 5))) throw new Error(`Back after ${name} left the thread`);
    }
    const before = dump();
    press(370, center(row)[1]);
    await sleep(1500);
    shot("image-words");
    record("image-words menu", menuAfter(before, dump("image-words")));
    const copy = await find("Copy", 3);
    if (copy) tap(...center(copy));
    await sleep(1200);
    shot("image-words-copied");
    record("image-words clipboard", dump("image-words-copied").filter((node) => node.pkg === "com.android.systemui").map((node) => node.text).filter(Boolean));
    await sleep(6000);
  }
  const at = await scenario("scroll", /^Mobile$/, /Selects words inside one cell/, 0.06, null);
  adb("shell", `input swipe 900 ${at[1] + 90} 250 ${at[1] + 90} 500`);
  await sleep(1500);
  shot("scrolled-sideways");
  dump("scrolled-sideways");
  const plain = (await find(/normal paragraph follows/, 5))!;
  tap(...center(plain));
  await sleep(1200);
  shot("cleared");
  press(...center(plain));
  await sleep(1200);
  shot("paragraph");
  dump("paragraph");
  tap(...center(plain));
  await sleep(1200);
  // The table is still scrolled: a press must land on the word shown there, and stay there.
  press(500, at[1]);
  await sleep(1500);
  shot("scrolled-cell");
  dump("scrolled-cell");
  const copyScrolled = await find("Copy", 3);
  if (copyScrolled) tap(...center(copyScrolled));
  await sleep(1200);
  shot("scrolled-cell-copied");
  record("scrolled cell clipboard", dump("scrolled-cell-copied").filter((node) => node.pkg === "com.android.systemui").map((node) => node.text).filter(Boolean));
} catch (error) {
  if (!(error instanceof Error && error.message === "ONLY")) {
  log(`FAILED ${error instanceof Error ? error.stack : String(error)}`);
  shot("failed");
  dump("failed");
  process.exitCode = 1;
  }
} finally {
  adb("shell", "pkill -INT screenrecord");
  await sleep(2500);
  adb("pull", "/sdcard/run.mp4", path.join(out, "run.mp4"));
  const logcat = adb("logcat", "-d");
  fs.writeFileSync(path.join(out, "logcat.txt"), logcat);
  record("crash", /FATAL EXCEPTION|Fatal signal/.test(logcat));
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(), 3000);
}
