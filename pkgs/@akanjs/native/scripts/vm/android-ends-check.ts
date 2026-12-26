// What the Android shell learns of runs that ended (AkanNativeEnds), on an emulator of API 31 or newer:
//
//   bun scripts/vm/android-ends-check.ts [avd]
//
// The sample asks for no ends, so each stays in the app's record, which a debug build lets this script read. An app that
// stops answering is not among them: only a person ends one on an emulator.
//   an uncaught exception, twice the same      one crash with its frames, counted twice
//   a signal in native code, then an update    a crash with the signal and the frames of the tombstone
//   swiped away, forced to stop, updated       nothing
//   the page's own process crashes             a page's end, and the app runs on
//   a page asks                                all three, once; what it sent is not told to a later page
// An emulator that already runs is used, and left on.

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

/** One command to the running app's page, over the WebView's inspector; a crash answers nothing. */
const inspect = async (method: string, params = {}): Promise<unknown> => {
  const forward = Bun.spawnSync([adb, "forward", "tcp:0", `localabstract:webview_devtools_remote_${pid()}`]);
  const port = forward.stdout.toString().trim();
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { webSocketDebuggerUrl: string }[];
  const socket = new WebSocket(pages[0]?.webSocketDebuggerUrl ?? "");
  const { promise, resolve: done, reject } = Promise.withResolvers<string>();
  socket.onmessage = ({ data }) => String(data).startsWith('{"id":1,') && done(String(data));
  socket.onerror = () => reject(new Error(`the inspector on port ${port} does not answer`));
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
  const answer = await Promise.race([promise, Bun.sleep(5_000).then(() => "{}")]);
  socket.close();
  Bun.spawnSync([adb, "forward", "--remove", `tcp:${port}`]);
  return (JSON.parse(answer) as { result?: unknown }).result;
};
/** What `$host.<method>` answers the page. */
const ask = async (method: "ends" | "endsSent", args = {}) => {
  const request = JSON.stringify({ v: 1, plugin: "$host", method, args });
  const send = `(rt) => rt.transport.send({ ...${request}, id: ++rt.nextId }).then(JSON.stringify)`;
  const expression = `(${send})(__AKAN_NATIVE__.__runtime)`;
  const { result } = (await inspect("Runtime.evaluate", { expression, awaitPromise: true })) as {
    result: { value: string };
  };
  return JSON.parse(result.value) as { ok: boolean; result: { ends: KeptEnd[] } };
};

const avd = process.argv[2];
const running = Bun.spawnSync([adb, "devices"], { timeout: 60_000 }).stdout.toString().includes("emulator-");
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
    //? By its number: under the package's name `am` may pick the page's process, which belongs to it as well.
    sh("am", "crash", before);
    await gone(before);
  }
  await start();
  expectEnds("exception", [["crash", /Exception$/, /^at android\./, 2]]);

  step("a signal in native code, and an update before the next start");
  const before = pid();
  sh("run-as", appId, "kill", "-SEGV", before);
  await gone(before);
  install("-r");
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

  step("the page's own process crashes");
  await inspect("Page.crash");
  await until("record of it", () => kept().length === 3);
  await Bun.sleep(3_000);
  expectEnds("page", [exception, signal, ["page", /^PageProcessEnded$/, /^\(crashed\)$/, 1]]);

  step("a page asks");
  const { ends } = (await ask("ends")).result;
  if (
    ends.map(({ name, count }) => `${name} x${count}`).join() !==
    kept()
      .map((e) => `${e.name} x${e.count}`)
      .join()
  )
    throw new Error(`the page was told of ${JSON.stringify(ends)}`);
  if ((await ask("ends")).result.ends.length) throw new Error("the page was told twice");
  await ask("endsSent", { at: ends.map(({ at }) => at) });
  await until("mark of what was sent", () => kept().every(({ sentAt }) => sentAt));
  sh("am", "force-stop", appId);
  await start();
  if ((await ask("ends")).result.ends.length) throw new Error("a later page was told of what had been sent");
  console.info("  all three, once");
  console.info("\nPASS");
} finally {
  if (!running) Bun.spawnSync([adb, "emu", "kill"], { timeout: 30_000 });
}
