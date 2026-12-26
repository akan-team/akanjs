import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/api.ts";
import { BOOLEAN_FLAGS, buildOptionsFromArgs, cli } from "../src/commands/build.ts";
import { AkanNativeError } from "../src/lib/api-task.ts";
import { parseArgs } from "../src/lib/args.ts";
import { ENV_TYPES_FILE } from "../src/lib/env.ts";
import { iosSigningFromEnv } from "../src/lib/iossigning.ts";
import { CliError, isTerminal, TERMINAL_LOG, withLogSink } from "../src/lib/log.ts";
import { androidSigningFromEnv } from "../src/platforms/android.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-adapter-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const CONFIG = join(import.meta.dir, "..", "src", "config.ts");

function app(name: string, tsconfig = false): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "web"), { recursive: true });
  writeFileSync(join(dir, "web", "index.html"), "<!doctype html><html><head></head><body>hi</body></html>");
  writeFileSync(
    join(dir, "akan-native.config.ts"),
    `import { defineConfig } from ${JSON.stringify(CONFIG)};
export default defineConfig({ app: { id: "com.akanjs.adapter", name: "Adapter", version: "1.0.0" }, web: { dir: "web" } });
`,
  );
  if (tsconfig) writeFileSync(join(dir, "tsconfig.json"), "{}");
  return dir;
}

const quietly = <T>(fn: () => Promise<T>): Promise<T> => withLogSink(undefined, fn);

async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("the command line as an adapter of the API", () => {
  test("the AKAN_NATIVE_IOS_* variables become ios.signing; an unknown distribution is left out", () => {
    expect(iosSigningFromEnv({})).toEqual({});
    expect(
      iosSigningFromEnv({
        AKAN_NATIVE_IOS_IDENTITY: "Apple Development: A",
        AKAN_NATIVE_IOS_PROFILE: "/p/app.mobileprovision",
        AKAN_NATIVE_IOS_WIDGETS_PROFILE: "/p/widgets.mobileprovision",
        AKAN_NATIVE_IOS_TEAM: "TEAM123456",
        AKAN_NATIVE_IOS_DISTRIBUTION: "ad-hoc",
      }),
    ).toEqual({
      identity: "Apple Development: A",
      provisioningProfile: "/p/app.mobileprovision",
      widgetsProvisioningProfile: "/p/widgets.mobileprovision",
      teamId: "TEAM123456",
      distribution: "ad-hoc",
    });
    expect(iosSigningFromEnv({ AKAN_NATIVE_IOS_DISTRIBUTION: "enterprise" })).toEqual({});
  });

  test("the AKAN_NATIVE_ANDROID_* variables become android.signing only with a keystore", () => {
    expect(androidSigningFromEnv({ AKAN_NATIVE_ANDROID_KEY_ALIAS: "upload" })).toBeUndefined();
    expect(
      androidSigningFromEnv({
        AKAN_NATIVE_ANDROID_KEYSTORE: "/k/upload.jks",
        AKAN_NATIVE_ANDROID_KEY_ALIAS: "upload",
        AKAN_NATIVE_ANDROID_KEYSTORE_PASSWORD: "store",
      }),
    ).toMatchObject({ keystore: "/k/upload.jks", alias: "upload", storePassword: "store" });
  });

  test("a call given TERMINAL_LOG keeps the terminal; any other sink, or none, takes the log away from it", () => {
    expect(withLogSink(TERMINAL_LOG, isTerminal)).toBe(true);
    expect(withLogSink(() => {}, isTerminal)).toBe(false);
    expect(withLogSink(undefined, isTerminal)).toBe(false);
  });

  test("an API failure reaches the command line as the error it wraps, exit code included", async () => {
    const cause = new CliError("--aab is for android", 2);
    expect(await cli(Promise.reject(new AkanNativeError("INTERNAL", "wrapped", { cause }))).catch((e) => e)).toBe(
      cause,
    );
    const bare = await cli(Promise.reject(new AkanNativeError("DEVICE_FAILED", "no device"))).catch((e) => e);
    expect(bare).toBeInstanceOf(CliError);
    expect((bare as CliError).message).toBe("no device");
    const other = new TypeError("not from the API");
    expect(await cli(Promise.reject(other)).catch((e) => e)).toBe(other);
    expect(await cli(Promise.resolve(7))).toBe(7);
  });

  test("argv and env become API options: profile, mode, build number, android key, env types in the app folder", async () => {
    const dir = app("options", true);
    const args = parseArgs(["android", "--app", dir, "--aab", "--build", "42", "--skip-web-build"], BOOLEAN_FLAGS);
    const options = await withEnv(
      {
        AKAN_NATIVE_ANDROID_KEYSTORE: "/k/upload.jks",
        AKAN_NATIVE_ANDROID_KEY_ALIAS: "upload",
        AKAN_NATIVE_ANDROID_KEYSTORE_PASSWORD: "store",
      },
      () => quietly(() => buildOptionsFromArgs(args, { mode: "production", profile: "release" })),
    );
    expect(options.profile).toBe("release");
    expect(options.mode).toBe("production");
    expect(options.task).toMatchObject({ appDir: dir, platform: "android", skipWebBuild: true, log: TERMINAL_LOG });
    expect(options.task.config.app).toMatchObject({ id: "com.akanjs.adapter", build: 42 });
    expect(options.targets).toEqual({
      android: { bundle: true, signing: expect.objectContaining({ keystore: "/k/upload.jks", alias: "upload" }) },
    });
    expect(existsSync(join(dir, ENV_TYPES_FILE))).toBe(true);

    const debug = await quietly(() =>
      buildOptionsFromArgs(parseArgs(["web", "--app", dir, "--debug", "--mode", "staging"], BOOLEAN_FLAGS), {
        mode: "production",
        profile: "release",
      }),
    );
    expect(debug).toMatchObject({ profile: "debug", mode: "staging", targets: {} });
    expect(debug.task.config.app?.build).toBeUndefined();

    const sandboxed = await quietly(() =>
      buildOptionsFromArgs(parseArgs(["macos", "--app", dir, "--sandbox"], BOOLEAN_FLAGS), {
        mode: "development",
        profile: "debug",
      }),
    );
    expect(sandboxed.targets).toEqual({ macos: { sandbox: true } });
  });

  test("a command line's own mistakes are refused with exit code 2 before any build", async () => {
    const dir = app("refused");
    const refusal = (argv: string[]) =>
      quietly(() =>
        buildOptionsFromArgs(parseArgs([...argv, "--app", dir], BOOLEAN_FLAGS), {
          mode: "production",
          profile: "release",
        }),
      ).catch((e) => e as CliError);
    expect(await refusal(["nowhere"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["web", "--release", "--debug"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["web", "--build", "0"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["ios", "--aab"])).toMatchObject({ exitCode: 2, message: "--aab is for android" });
    expect(await refusal(["web", "--installer"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["linux", "--package", "rpm"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["macos", "--package", "deb"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["linux", "--package", "pkg"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["web", "--package", "pkg"])).toMatchObject({ exitCode: 2 });
    expect(await refusal(["linux", "--sandbox"])).toMatchObject({ exitCode: 2 });
  });

  test("run() serves the web build where it is told, and hands the build over before it launches", async () => {
    const dir = app("served");
    const order: string[] = [];
    const args = parseArgs(["web", "--app", dir], BOOLEAN_FLAGS);
    const options = await quietly(() => buildOptionsFromArgs(args, { mode: "development", profile: "debug" }));
    let url = "";
    const running = await run({
      ...options.task,
      log: undefined,
      outDir: join(root, "served-out"),
      port: 0,
      hostname: "127.0.0.1",
      onBuilt: (built) => order.push(`built ${built.platform}`),
      onReady: (ready) => {
        url = ready;
        order.push("ready");
      },
    });
    try {
      expect(order).toEqual(["built web", "ready"]);
      expect(running.appId).toBeUndefined();
      expect(new URL(url).hostname).toBe("127.0.0.1");
      expect(await (await fetch(url)).text()).toContain("hi");
    } finally {
      await running.stop();
    }
  });
});
