// What the Android shell learns of runs that ended (AkanNativeEnds), on an emulator of API 31 or newer:
//
//   bun scripts/vm/android-ends-check.ts [avd]
//
// The sample asks for no ends, so each stays in the app's record, which a debug build lets this script read. An app that
// stops answering is not among them: only a person ends one on an emulator.
//   an uncaught exception, twice the same      one crash with its frames, counted twice
//   a signal in native code                    a crash with the signal and the frames of the tombstone
//   swiped away, forced to stop, updated       nothing

import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { androidTools } from "../../packages/cli/src/platforms/android.ts";
import type { KeptEnd } from "../../packages/core/src/endRules.ts";

const appId = "com.akanjs.sample";
const sample = resolve(import.meta.dir, "../../examples/sample");
const { adb } = androidTools();
const step = (text: string) => console.info(`\n== ${text}`);
const sh = (...command: string[]) => {
  const p = Bun.spawnSync([adb, "shell", ...command], { timeout: 60_000 });
  return p.stdout.toString().trim();
};
const until = async <T>(what: string, look: () => T | undefined | false, timeoutMs = 30_000): Promise<T> => {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await Bun.sleep(250)) {
    const seen = look();
    if (seen) return seen;
  }
  throw new Error(`no ${what} within ${timeoutMs / 1000} s`);
};
const pid = () => sh("pidof", appId).split(" ")[0] ?? "";
const start = async () => {
  sh("am", "start", "-W", "-n", `${appId}/com.akanjs.runtime.AkanNativeActivity`);
  await until("process", pid);
  await Bun.sleep(3_000);
};
const gone = (before: string) => until("end of the process", () => pid() !== before);
const kept = (): KeptEnd[] => {
  const text = sh("run-as", appId, "cat", "no_backup/akan-native-ends.json");
  return text.startsWith("{") ? (JSON.parse(text) as { ends: KeptEnd[] }).ends : [];
};
const expectEnds = (what: string, expected: [string, RegExp, RegExp, number][]) => {
  const ends = kept();
  for (const { kind, name, count, version, build, stack } of ends)
    console.info(
      `  ${kind} ${name} x${count} in ${version} (${build})\n    ${stack.split("\n").slice(0, 4).join("\n    ")}`,
    );
  const right =
    ends.length === expected.length &&
    expected.every(([kind, name, stack, count], i) => {
      const end = ends[i];
      return (
        end?.kind === kind && name.test(end.name) && stack.test(end.stack) && end.count === count && end.version !== ""
      );
    });
  if (!right) throw new Error(`${what}: not the ends expected`);
};

const avd = process.argv[2];
try {
  step("build, boot and install");
  const cli = ["bun", resolve(import.meta.dir, "../../packages/cli/src/index.ts")];
  const run = Bun.spawn([...cli, "run", "android", "--headless", ...(avd ? ["--avd", avd] : [])], {
    cwd: sample,
    stdout: "pipe",
    stderr: "inherit",
  });
  let output = "";
  const timer = setTimeout(() => run.kill(), 600_000);
  for await (const chunk of run.stdout) {
    output += new TextDecoder().decode(chunk);
    if (/(launched|running) \S+, logs below/.test(output)) break;
  }
  clearTimeout(timer);
  run.kill();
  const built = join(sample, ".akan", "native", "build", "android");
  const apk = join(built, readdirSync(built).find((name) => name.endsWith(".apk")) ?? "");
  const install = (...flags: string[]) => {
    const p = Bun.spawnSync([adb, "install", ...flags, apk], { timeout: 120_000 });
    if (p.exitCode !== 0) throw new Error(`cannot install ${apk}:\n${output}${p.stderr.toString()}`);
  };
  Bun.spawnSync([adb, "uninstall", appId], { timeout: 60_000 });
  install();

  step("an uncaught exception, twice");
  for (let i = 0; i < 2; i++) {
    await start();
    const before = pid();
    sh("am", "crash", appId);
    await gone(before);
  }
  await start();
  expectEnds("exception", [["crash", /Exception$/, /^at android\./, 2]]);

  step("a signal in native code");
  const before = pid();
  sh("run-as", appId, "kill", "-SEGV", before);
  await gone(before);
  await start();
  const exception: [string, RegExp, RegExp, number] = ["crash", /Exception$/, /./, 2];
  const signal: [string, RegExp, RegExp, number] = ["crash", /^SIGSEGV$/, /^at \S+\.so 0x[0-9a-f]+/, 1];
  expectEnds("signal", [exception, signal]);

  step("swiped away, forced to stop, updated");
  sh("input", "keyevent", "KEYCODE_HOME");
  await Bun.sleep(1_500);
  sh("am", "kill", appId);
  await start();
  sh("am", "force-stop", appId);
  await start();
  install("-r");
  await start();
  expectEnds("ends a person or an update makes", [exception, signal]);
  console.info("\nPASS");
} finally {
  Bun.spawnSync([adb, "emu", "kill"], { timeout: 30_000 });
}
