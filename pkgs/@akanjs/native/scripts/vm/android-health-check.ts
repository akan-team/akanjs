// What the health plugin answers on an emulator, with data of a second app in Health Connect:
//
//   bun scripts/vm/android-health-check.ts
//
//   weights, with the app in front         both apps' come
//   the same, after the person left it     NOT_ALLOWED, and both again once they are back
//   the question, left with the Home key   answered, once they are back
//   the app in a work profile              UNSUPPORTED, as Health Connect serves none
//
// It needs an emulator that runs, of Android 14 or newer: ANDROID_SERIAL names one of several. What it writes there goes
// with its two apps.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "../../packages/cli/src/api.ts";
import { defineConfig } from "../../packages/cli/src/config.ts";
import { androidTools } from "../../packages/cli/src/platforms/android.ts";
import { until } from "./harness.ts";

const { adb } = androidTools();
const run = (command: string[], timeout = 120_000) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([adb, ...command], { timeout });
  const said = `${stdout}${stderr}`.trim();
  if (exitCode !== 0) throw new Error(`adb ${command.join(" ")} failed:\n${said}`);
  return said;
};
const sh = (...command: string[]) => run(["shell", ...command]);
const step = (text: string) => console.info(`\n== ${text}`);
const expectSame = (what: string, seen: unknown, expected: unknown) => {
  if (!Bun.deepEquals(seen, expected))
    throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(expected)}`);
  console.info(`  ${what}: ${JSON.stringify(seen)}`);
};

const work = mkdtempSync(join(tmpdir(), "akan-native-health-"));
const plugin = resolve(import.meta.dir, "../../plugins/health/src/index.ts");
await Bun.write(
  join(work, "page.ts"),
  `import { health } from ${JSON.stringify(plugin)};\nObject.assign(globalThis, { health });\n`,
);
const page = await Bun.build({ entrypoints: [join(work, "page.ts")], target: "browser" });
await Bun.write(join(work, "app/web/page.js"), page.outputs[0] ?? "");
await Bun.write(
  join(work, "app/web/index.html"),
  `<!doctype html><title>health</title><script type="module" src="page.js"></script>`,
);

class PhoneApp {
  constructor(
    readonly id: string,
    readonly user = "0",
  ) {}

  async install() {
    const { artifacts } = await build({
      appDir: join(work, "app"),
      config: defineConfig({
        app: { id: this.id, name: this.id.split(".").at(-1) ?? "", version: "1.0.0" },
        web: { dir: "web" },
        plugins: ["health"],
        health: { read: ["weight"], write: ["weight"], page: "/privacy" },
      }),
      platform: "android",
      profile: "debug",
      outDir: join(work, this.id),
      envFiles: false,
    });
    this.remove();
    run(["install", artifacts.find(({ kind }) => kind === "apk")?.path ?? ""]);
    this.#allow();
  }

  remove() {
    Bun.spawnSync([adb, "uninstall", this.id], { timeout: 60_000 });
  }

  of(user: string) {
    sh("pm", "install-existing", "--user", user, this.id);
    const there = new PhoneApp(this.id, user);
    there.#allow();
    return there;
  }

  #allow() {
    for (const kind of ["READ_WEIGHT", "WRITE_WEIGHT"])
      sh("pm", "grant", "--user", this.user, this.id, `android.permission.health.${kind}`);
  }

  async start() {
    sh("am", "start", "-W", "--user", this.user, "-n", `${this.id}/com.akanjs.runtime.AkanNativeActivity`);
    await until("page", () =>
      this.#evaluate("typeof health").then(
        (type) => type === "object",
        () => false,
      ),
    );
  }

  #pid() {
    const line = sh("ps", "-A", "-o", "PID,USER,NAME")
      .split("\n")
      .map((process) => process.trim().split(/\s+/))
      .find(([, owner = "", name]) => name === this.id && owner.startsWith(`u${this.user}_`));
    return line?.[0] ?? "";
  }

  async #evaluate(expression: string): Promise<unknown> {
    const port = run(["forward", "tcp:0", `localabstract:webview_devtools_remote_${this.#pid()}`]);
    try {
      const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { webSocketDebuggerUrl: string }[];
      const socket = new WebSocket(pages[0]?.webSocketDebuggerUrl ?? "");
      const { promise, resolve: done, reject } = Promise.withResolvers<string>();
      socket.onmessage = ({ data }) => String(data).startsWith('{"id":1,') && done(String(data));
      socket.onerror = () => reject(new Error(`the inspector on port ${port} does not answer`));
      const params = { expression, awaitPromise: true, returnByValue: true };
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
      const answer = await Promise.race([promise, Bun.sleep(100_000).then(() => "{}")]);
      socket.close();
      return (JSON.parse(answer) as { result?: { result?: { value?: unknown } } }).result?.result?.value;
    } finally {
      run(["forward", "--remove", `tcp:${port}`]);
    }
  }

  /** The answer, or the code it was refused with. */
  async call<T>(expression: string): Promise<T> {
    return (await this.#evaluate(`(async () => ${expression})().catch((error) => error.code ?? String(error))`)) as T;
  }

  /** The kilograms it finds, or the code it was refused with. */
  async weights(): Promise<number[] | string> {
    const read = `await health.readSamples({ type: "weight", from: 0, to: Date.now() })`;
    return await this.call(`(${read}).samples.map(({ kg }) => kg).sort()`);
  }
}

const weigh = (key: string, kg: number) =>
  `await health.writeSamples({ type: "weight", samples: [{ key: "${key}", start: Date.now() - 60_000, kg: ${kg} }] })`;
const [mine, other] = [new PhoneApp("com.akanjs.healthcheck"), new PhoneApp("com.akanjs.healthother")];
let profile = "";
try {
  step("build and install");
  await mine.install();
  await other.install();
  await other.start();
  await other.call(weigh("other", 70));

  step("weights, with the app in front");
  await mine.start();
  await mine.call(weigh("mine", 60));
  expectSame("both apps' weights", await mine.weights(), [60, 70]);

  step("the same, after the person left it");
  sh("input", "keyevent", "KEYCODE_HOME");
  await Bun.sleep(7_000);
  expectSame("the same call", await mine.weights(), "NOT_ALLOWED");
  await mine.start();
  expectSame("back in front", await mine.weights(), [60, 70]);

  step("the question, left with the Home key");
  sh("pm", "revoke", mine.id, "android.permission.health.READ_WEIGHT");
  await mine.start();
  await mine.call(`void health.requestAccess().then(() => { globalThis.isAnswered = true; })`);
  await until("the question", () =>
    /healthconnect|health\.connect|healthfitness/i.test(sh("dumpsys", "activity", "top")),
  );
  sh("input", "keyevent", "KEYCODE_HOME");
  await Bun.sleep(1_000);
  await mine.start();
  expectSame("answered", await until("answer", () => mine.call("globalThis.isAnswered")), true);

  step("the app in a work profile");
  profile = /id (\d+)/.exec(sh("pm", "create-user", "--profileOf", "0", "--managed", "akan-health"))?.[1] ?? "";
  sh("am", "start-user", "-w", profile);
  const atWork = mine.of(profile);
  await atWork.start();
  expectSame("isSupported", await atWork.call(`await health.isSupported("readDaily")`), false);
  expectSame("a read", await atWork.weights(), "UNSUPPORTED");

  console.info("\nandroid-health-check: passed");
} finally {
  if (profile) sh("pm", "remove-user", profile);
  mine.remove();
  other.remove();
}
