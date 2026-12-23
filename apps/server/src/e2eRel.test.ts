import { execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { it } from "vitest";
const [kind, put] = fs.readFileSync(new URL("./e2eLabel.txt", import.meta.url), "utf8").trim().split(" ") as [string, string];
const repo = path.resolve(import.meta.dirname, "../../.."), log = path.join(os.tmpdir(), "rel.log"), t0 = Date.now();
const env: NodeJS.ProcessEnv = { ...process.env, LANG: "en_US.UTF-8", PATH: `${os.homedir()}/.bun/bin:${process.env.PATH}`, CI: "1", MOBILE_VERSION_POLICY: "appVersion", T3CODE_IOS_PERSONAL_TEAM: "0", EXPO_NO_GIT_STATUS: "1", EXPO_NO_TELEMETRY: "1", APP_VARIANT: "preview", SENTRY_DISABLE_AUTO_UPLOAD: "true" };
for (const k of Object.keys(env)) if (/VITEST|^NODE_ENV$|TOKEN|SECRET/.test(k)) delete env[k];
const send = (name: string, file: string) => { try { execFileSync("curl", ["-sS", "-m", "300", "-T", file, `${put}/${name}`]); } catch (e) { console.log("send failed", String(e).slice(0, 200)); } };
const sh = (cmd: string, cwd = repo) => new Promise<void>((ok, no) => {
  fs.appendFileSync(log, `\n### ${((Date.now() - t0) / 1000) | 0}s ${cmd}\n`);
  execFile("bash", ["-c", `set -o pipefail; ( ${cmd} ) >> ${log} 2>&1`], { cwd, env }, (e) => { send(`${kind}.log`, log); e ? no(new Error(`${cmd.slice(0, 80)}: ${fs.readFileSync(log, "utf8").slice(-3000)}`)) : ok(); });
});
it("release build", { timeout: 55 * 60_000 }, async () => {
  const tick = setInterval(() => send(`${kind}.log`, log), 60_000);
  try {
    await sh("ls -d /Applications/Xcode*.app; sudo -n xcode-select -s /Applications/Xcode_27.1.app/Contents/Developer; xcodebuild -version; xcodebuild -showsdks | grep -i simul; which pod; git rev-parse HEAD");
    const out = path.join(os.tmpdir(), "dd"), common = `-configuration Release -destination 'generic/platform=iOS Simulator' -derivedDataPath ${out} ARCHS=arm64 ONLY_ACTIVE_ARCH=NO`;
    const app = path.join(repo, "apps/mobile-nitro"), src = path.join(repo, "apps/server/src"), dir = path.join(out, "Build/Products/Release-iphonesimulator");
    if (kind === "host") await sh(`mkdir -p ${out}/ShareHost.app && cp ${src}/e2eHost.plist.txt ${out}/ShareHost.app/Info.plist && cp ${src}/e2eShareHost.txt ${out}/ShareHost.swift && xcrun -sdk iphonesimulator swiftc -parse-as-library -swift-version 5 -target arm64-apple-ios18.0-simulator ${out}/ShareHost.swift -o ${out}/ShareHost.app/ShareHost && codesign -s - ${out}/ShareHost.app && tar czf ${out}/host.tgz -C ${out} ShareHost.app`);
    if (kind === "host") { send("host.tgz", path.join(out, "host.tgz")); return; }
    await sh("curl -fsSL https://bun.sh/install | bash");
    await sh("vp run prepare:native", app);
    for (const v of [kind]) {
      if (v === "new") await sh(`cp ${src}/e2eNew.txt ios/ReactNitroShare/ShareViewController.swift; git diff --stat`, app);
      await sh(`xcodebuild -project ios/ReactNitro.xcodeproj -scheme ReactNitro ${common} CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO build`, app);
      const name = fs.readdirSync(dir).find((f) => f.endsWith(".app"))!;
      await sh(`/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' '${name}/Info.plist'; shasum '${name}'/PlugIns/*/*Share*; tar czf ${v}.tgz '${name}'`, dir);
      send(`${v}.tgz`, path.join(dir, `${v}.tgz`));
      console.log("E2E sent", v, ((Date.now() - t0) / 1000) | 0);
    }
  } finally { clearInterval(tick); }
});
