import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { exec, execOrThrow } from "../lib/exec.ts";
import { type Device, type Launched, type LaunchOptions, pipeLines, printLine } from "../lib/launch.ts";
import { CliError, dim, log } from "../lib/log.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { ACTIVITY, androidAppId, type AndroidTools, androidTools, assertAndroidLauncher } from "./android.ts";

/** A connected serial as a Device: an emulator's AVD name or the model, and the Android version. */
async function describeSerial(adb: string, serial: string, state: Device["state"]): Promise<Device> {
  const emulator = serial.startsWith("emulator-");
  const online = state === "booted" || state === "connected";
  const run = async (args: string[]) =>
    online ? ((await exec([adb, "-s", serial, ...args], { echo: false })).stdout.split(/\r?\n/)[0]?.trim() ?? "") : "";
  const [avd, release, sdk, model] = await Promise.all([
    emulator ? run(["emu", "avd", "name"]) : "",
    run(["shell", "getprop", "ro.build.version.release"]),
    run(["shell", "getprop", "ro.build.version.sdk"]),
    run(["shell", "getprop", "ro.product.model"]),
  ]);
  return {
    platform: "android",
    id: serial,
    name: avd || model || serial,
    kind: emulator ? "emulator" : "device",
    os: sdk ? `Android ${release} (API ${sdk})` : "",
    state,
  };
}

/** "API 37" from an AVD's ini (target=android-37.0), or "". */
function avdApi(name: string): string {
  const ini = join(process.env.ANDROID_AVD_HOME ?? join(homedir(), ".android", "avd"), `${name}.ini`);
  const target = existsSync(ini) ? /^target=android-(\d+)/m.exec(readFileSync(ini, "utf8"))?.[1] : undefined;
  return target ? `API ${target}` : "";
}

const NO_DEVICE =
  "No Android device to run on. Connect a phone with USB debugging on (`adb devices` lists it), or create an emulator in Android Studio (Device Manager).";

/** Asked before a build that is to be started, which takes far longer than this answer. */
export async function assertAndroidDevice(): Promise<void> {
  if (!(await androidDevices()).length) throw new CliError(NO_DEVICE);
}

/** The emulators set up on this computer; none where only a phone is used and the emulator is not installed. */
async function avdNames({ emulator }: AndroidTools): Promise<string[]> {
  if (!existsSync(emulator)) return [];
  return (await exec([emulator, "-list-avds"], { echo: false })).stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("INFO"));
}

/** Connected devices and emulators, then AVDs that are not running (docs/api.md devices). */
export async function androidDevices(): Promise<Device[]> {
  const tools = androidTools();
  assertAndroidLauncher(tools);
  const rows = (await exec([tools.adb, "devices"], { echo: false })).stdout
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c[0]);
  const running = await Promise.all(
    rows.map(([serial = "", state]) =>
      describeSerial(
        tools.adb,
        serial,
        state === "device"
          ? serial.startsWith("emulator-")
            ? "booted"
            : "connected"
          : state === "unauthorized"
            ? "unauthorized"
            : "offline",
      ),
    ),
  );
  const runningAvds = new Set(running.filter((d) => d.kind === "emulator").map((d) => d.name));
  const stopped = (await avdNames(tools))
    .filter((name) => !runningAvds.has(name))
    .map((name): Device => ({
      platform: "android",
      id: name,
      name,
      kind: "emulator",
      os: avdApi(name),
      state: "shutdown",
    }));
  return [...running, ...stopped];
}

async function onlineDevices(adb: string): Promise<string[]> {
  const out = (await exec([adb, "devices"], { echo: false })).stdout;
  return out
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c[1] === "device")
    .map((c) => c[0]!);
}

/**
 * `akan-native test` starts emulators with -no-window, and run/dev reuse whatever is connected, so the app
 * can end up on an emulator nobody can see. Found by the AVD name (`adb emu avd name`) in the
 * emulator's command line; the window-less build is also a separate `qemu-system-*-headless` binary.
 */
export async function warnIfWindowless(adb: string, serial: string): Promise<void> {
  if (!serial.startsWith("emulator-")) return;
  const avd = (await exec([adb, "-s", serial, "emu", "avd", "name"], { echo: false })).stdout.split(/\r?\n/)[0]?.trim();
  if (!avd) return;
  const ps = (await exec(["ps", "-axo", "command"], { echo: false })).stdout.split("\n");
  const line = ps.find(
    (l) => /qemu-system-\S+/.test(l) && l.split(/\s+/).some((arg, i, all) => arg === avd && all[i - 1] === "-avd"),
  );
  if (!line || !(line.includes(" -no-window") || /qemu-system-\S+-headless /.test(line))) return;
  log.warn(
    `${serial} (${avd}) is running without a window (started by \`akan-native test\` or --headless), so the app will not be visible.`,
  );
  log.info(dim(`To see it: ${adb} -s ${serial} emu kill, then run this again.`));
}

/**
 * The device to use (O4-4): `wanted` is a connected device's serial (`adb devices`: a phone over USB
 * or Wi-Fi, a running emulator) or an AVD name; without it the first connected device, else the
 * first AVD is started.
 */
async function ensureDevice(tools: AndroidTools, wanted: string | undefined, headless: boolean): Promise<string> {
  let devices = await onlineDevices(tools.adb);
  if (wanted && devices.includes(wanted)) devices = [wanted];
  else if (wanted) {
    // An AVD by name: its emulator may already run under another serial.
    const running = [];
    for (const serial of devices.filter((s) => s.startsWith("emulator-"))) {
      const name = (await exec([tools.adb, "-s", serial, "emu", "avd", "name"], { echo: false })).stdout
        .split(/\r?\n/)[0]
        ?.trim();
      if (name === wanted) running.push(serial);
    }
    devices = running;
  }
  if (devices.length === 0) {
    const avds = await avdNames(tools);
    if (wanted && !avds.includes(wanted))
      throw new CliError(
        `no connected Android device with serial ${wanted} and no AVD of that name (adb devices; emulator -list-avds: ${avds.join(", ") || "none"})`,
      );
    const avd = wanted ?? avds[0];
    if (!avd) throw new CliError(NO_DEVICE);
    log.step(`starting emulator ${avd}`);
    const emulatorArgs = [
      "-avd",
      avd,
      "-no-snapshot-save",
      "-no-boot-anim",
      ...(headless ? ["-no-window", "-no-audio"] : []),
    ];
    const before = new Set(
      await exec([tools.adb, "devices"], { echo: false }).then((r) =>
        [...r.stdout.matchAll(/^(emulator-\d+)\s/gm)].map((m) => m[1]!),
      ),
    );
    Bun.spawn([tools.emulator, ...emulatorArgs], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    // Other devices may be online already (adb wait-for-device returns at once): wait for the new
    // emulator's serial, the one whose AVD name is ours.
    const deadline = Date.now() + 180_000;
    for (;;) {
      const serials = [...(await exec([tools.adb, "devices"], { echo: false })).stdout.matchAll(/^(emulator-\d+)\s/gm)]
        .map((m) => m[1]!)
        .filter((s) => !before.has(s));
      let found: string | undefined;
      for (const serial of serials) {
        const name = (await exec([tools.adb, "-s", serial, "emu", "avd", "name"], { echo: false })).stdout
          .split(/\r?\n/)[0]
          ?.trim();
        if (name === avd) found = serial;
      }
      if (found) {
        await execOrThrow([tools.adb, "-s", found, "wait-for-device"], { echo: false });
        devices = [found];
        break;
      }
      if (Date.now() > deadline) throw new CliError(`the emulator ${avd} did not come up in adb devices`);
      await Bun.sleep(1000);
    }
  }
  const serial = devices[0]!;
  if (!headless) await warnIfWindowless(tools.adb, serial);
  const deadline = Date.now() + 180_000;
  while (
    (await exec([tools.adb, "-s", serial, "shell", "getprop", "sys.boot_completed"], { echo: false })).stdout.trim() !==
    "1"
  ) {
    if (Date.now() > deadline) throw new CliError(`${serial} did not finish booting`);
    await Bun.sleep(1000);
  }
  return serial;
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export async function launchAndroid(
  ctx: BuildContext,
  apk: string,
  opts: LaunchOptions & { avd?: string; device?: string; reverse?: number[] },
): Promise<Launched> {
  const tools = androidTools();
  assertAndroidLauncher(tools);
  const serial = await ensureDevice(tools, opts.device ?? opts.avd, opts.headless);
  const adb = [tools.adb, "-s", serial];
  const appId = androidAppId(ctx);
  // akan-native dev --hmr: the device's 127.0.0.1:<port> reaches the Mac's (the dev gateway, lib/hmr.ts).
  // 10.0.2.2 would not do: the page on https://app.localhost may open ws://localhost, not ws://10.0.2.2.
  const reverse = opts.reverse ?? [];
  for (const port of reverse) await execOrThrow([...adb, "reverse", `tcp:${port}`, `tcp:${port}`], { echo: false });
  log.step(`install on ${serial}`);
  await execOrThrow([...adb, "install", "-r", apk], { echo: false });
  await exec([...adb, "logcat", "-c"], { echo: false });

  // AKAN_NATIVE_PUBLIC_X → PUBLIC_X in the akanNativeEnv extra, read by dev builds.
  const overrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(opts.env)) overrides[key.replace(/^AKAN_NATIVE_/, "")] = value;
  const extra = Object.keys(overrides).length ? ` --es akanNativeEnv ${shellQuote(JSON.stringify(overrides))}` : "";
  // -S: stop a running instance first so every launch starts clean.
  await execOrThrow([...adb, "shell", `am start -S -W -n ${appId}/${ACTIVITY}${extra}`], { echo: false });
  let pid = "";
  for (let i = 0; i < 20 && !pid; i++) {
    pid = (await exec([...adb, "shell", "pidof", appId], { echo: false })).stdout.trim();
    if (!pid) await Bun.sleep(250);
  }
  // WV-3: native (AkanNative) and page console (AkanNativeConsole) logs of our process in one stream.
  const logcat = Bun.spawn(
    [
      ...adb,
      "logcat",
      "-v",
      "brief",
      ...(pid ? [`--pid=${pid}`] : []),
      "AkanNative:V",
      "AkanNativeConsole:V",
      "AndroidRuntime:E",
      "*:S",
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const onLine = opts.onLine ?? printLine;
  const logs = Promise.all([pipeLines(logcat.stdout, onLine), pipeLines(logcat.stderr, onLine)]);
  return {
    exited: logcat.exited.then(async (code) => {
      await logs;
      for (const port of reverse) await exec([...adb, "reverse", "--remove", `tcp:${port}`], { echo: false });
      return code;
    }),
    stop: () => logcat.kill("SIGTERM"),
    device: await describeSerial(tools.adb, serial, serial.startsWith("emulator-") ? "booted" : "connected"),
  };
}
